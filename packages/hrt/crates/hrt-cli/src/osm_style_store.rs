// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Compact disk-backed OSM building-style tag table (`OBS1`) with a tiny in-memory block index.
//!
//! Replaces an unbounded `HashMap<(char, i64), Tags>` during `hrt building-tiles` so planet-scale builds (~600M OSM
//! buildings and building parts) keep only ~47 MiB of block-first-key metadata in RAM and serve lock-free concurrent
//! lookups across rayon worker threads via positional `FileExt::read_exact_at`.

use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::os::unix::fs::FileExt;

use hrt_osm::Tags;
use hrt_sort::Sorter;

/// Entries packed into one sequential disk block (~2–4 KiB per block, one page read per lookup).
const BLOCK_LEN: usize = 256;

/// Packs `('w' | 'r', osm_id)` into a sortable `u64` key (`ways` sort before `relations`).
pub fn pack_key(kind: char, id: i64) -> Option<u64> {
	if id < 0 {
		return None;
	}
	let kind_bit = match kind {
		'w' => 0u64,
		'r' => 1u64,
		_ => return None,
	};
	Some((kind_bit << 63) | (id as u64))
}

fn encode_varint(mut value: u64, out: &mut Vec<u8>) {
	while value >= 0x80 {
		out.push((value as u8) | 0x80);
		value >>= 7;
	}
	out.push(value as u8);
}

fn decode_varint(bytes: &[u8], pos: &mut usize) -> io::Result<u64> {
	let mut result = 0u64;
	let mut shift = 0u32;
	loop {
		let Some(&byte) = bytes.get(*pos) else {
			return Err(io::Error::new(
				io::ErrorKind::UnexpectedEof,
				"truncated varint in OBS1 block",
			));
		};
		*pos += 1;
		result |= u64::from(byte & 0x7f) << shift;
		if byte < 0x80 {
			return Ok(result);
		}
		shift += 7;
		if shift >= 64 {
			return Err(io::Error::new(
				io::ErrorKind::InvalidData,
				"overflowing varint in OBS1 block",
			));
		}
	}
}

/// Encodes only the tags whose keys belong to `style_keys` (up to 255 keys) into a compact payload.
pub fn encode_style_tags(tags: &Tags, style_keys: &[&str]) -> Vec<u8> {
	let mut kept: Vec<(u8, &str)> = Vec::new();
	for (key, value) in &tags.0 {
		if let Some(index) = style_keys.iter().position(|candidate| *candidate == key.as_str()) {
			if let Ok(key_idx) = u8::try_from(index) {
				kept.push((key_idx, value.as_str()));
			}
		}
	}
	let count = kept.len().min(u8::MAX as usize);
	let mut out = Vec::with_capacity(1 + count * 8);
	out.push(count as u8);
	for (key_idx, value) in kept.into_iter().take(count) {
		out.push(key_idx);
		encode_varint(value.len() as u64, &mut out);
		out.extend_from_slice(value.as_bytes());
	}
	out
}

/// Decodes a compact tag payload back into `Tags` using `style_keys`.
fn decode_style_tags(bytes: &[u8], style_keys: &[&str]) -> io::Result<Tags> {
	let mut pos = 0usize;
	let Some(&count) = bytes.first() else {
		return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "empty OBS1 tag payload"));
	};
	pos += 1;
	let mut out = Vec::with_capacity(usize::from(count));
	for _ in 0..count {
		let Some(&key_idx) = bytes.get(pos) else {
			return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "truncated OBS1 tag key"));
		};
		pos += 1;
		let len = decode_varint(bytes, &mut pos)? as usize;
		let Some(val_bytes) = bytes.get(pos..pos + len) else {
			return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "truncated OBS1 tag value"));
		};
		pos += len;
		let key = style_keys
			.get(usize::from(key_idx))
			.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid OBS1 style key index"))?;
		let value =
			String::from_utf8(val_bytes.to_vec()).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
		out.push(((*key).to_owned(), value));
	}
	Ok(Tags(out))
}

/// Disk-backed sorted delta-varint OSM building-style tag lookup table.
pub struct OsmStyleStore {
	file: Option<File>,
	block_first_keys: Box<[u64]>,
	block_offsets: Box<[u64]>,
	block_lengths: Box<[u32]>,
	len: u64,
}

impl Default for OsmStyleStore {
	fn default() -> Self {
		Self {
			file: None,
			block_first_keys: Box::new([]),
			block_offsets: Box::new([]),
			block_lengths: Box::new([]),
			len: 0,
		}
	}
}

impl OsmStyleStore {
	/// Builds an `OBS1` lookup store on `file` from a `Sorter` holding `(pack_key(kind, id), encode_style_tags(...))`.
	pub fn build_from_sorter(sorter: Sorter, file: File) -> io::Result<Self> {
		let mut writer = BufWriter::new(file);
		let mut block_first_keys = Vec::new();
		let mut block_offsets = Vec::new();
		let mut block_lengths = Vec::new();
		let mut offset = 0u64;
		let mut total_entries = 0u64;

		let mut block_entries: Vec<(u64, Vec<u8>)> = Vec::with_capacity(BLOCK_LEN);
		let mut block_buf = Vec::with_capacity(4096);

		let flush_block = |entries: &mut Vec<(u64, Vec<u8>)>,
		                   buf: &mut Vec<u8>,
		                   writer: &mut BufWriter<File>,
		                   offset: &mut u64,
		                   first_keys: &mut Vec<u64>,
		                   offsets: &mut Vec<u64>,
		                   lengths: &mut Vec<u32>|
		 -> io::Result<()> {
			if entries.is_empty() {
				return Ok(());
			}
			buf.clear();
			let first = entries[0].0;
			buf.extend_from_slice(&(entries.len() as u16).to_le_bytes());
			let mut prev = first;
			for (index, (key, payload)) in entries.iter().enumerate() {
				if index > 0 {
					encode_varint(key - prev, buf);
					prev = *key;
				}
				encode_varint(payload.len() as u64, buf);
				buf.extend_from_slice(payload);
			}
			writer.write_all(buf)?;
			first_keys.push(first);
			offsets.push(*offset);
			lengths.push(u32::try_from(buf.len()).map_err(io::Error::other)?);
			*offset += buf.len() as u64;
			entries.clear();
			Ok(())
		};

		let mut pending: Option<(u64, Vec<u8>)> = None;
		for item in sorter.merge()? {
			let (key, payload) = item?;
			if let Some((prev_key, prev_payload)) = pending.replace((key, payload)) {
				if prev_key == key {
					continue;
				}
				total_entries += 1;
				block_entries.push((prev_key, prev_payload));
				if block_entries.len() == BLOCK_LEN {
					flush_block(
						&mut block_entries,
						&mut block_buf,
						&mut writer,
						&mut offset,
						&mut block_first_keys,
						&mut block_offsets,
						&mut block_lengths,
					)?;
				}
			}
		}
		if let Some((last_key, last_payload)) = pending {
			total_entries += 1;
			block_entries.push((last_key, last_payload));
		}
		flush_block(
			&mut block_entries,
			&mut block_buf,
			&mut writer,
			&mut offset,
			&mut block_first_keys,
			&mut block_offsets,
			&mut block_lengths,
		)?;

		let file = writer.into_inner().map_err(io::IntoInnerError::into_error)?;
		Ok(Self {
			file: Some(file),
			block_first_keys: block_first_keys.into_boxed_slice(),
			block_offsets: block_offsets.into_boxed_slice(),
			block_lengths: block_lengths.into_boxed_slice(),
			len: total_entries,
		})
	}

	/// Number of distinct OSM buildings stored.
	pub fn len(&self) -> u64 {
		self.len
	}

	/// Looks up the style tags for `(kind, id)` with zero locking across threads.
	pub fn get(&self, kind: char, id: i64, style_keys: &[&str]) -> io::Result<Option<Tags>> {
		let Some(file) = self.file.as_ref() else {
			return Ok(None);
		};
		let Some(target) = pack_key(kind, id) else {
			return Ok(None);
		};
		let block_index = match self.block_first_keys.binary_search(&target) {
			Ok(index) => index,
			Err(0) => return Ok(None),
			Err(insert) => insert - 1,
		};
		let block_len = self.block_lengths[block_index] as usize;
		let mut buf = vec![0u8; block_len];
		file.read_exact_at(&mut buf, self.block_offsets[block_index])?;
		if buf.len() < 2 {
			return Err(io::Error::new(
				io::ErrorKind::UnexpectedEof,
				"truncated OBS1 block header",
			));
		}
		let count = u16::from_le_bytes([buf[0], buf[1]]) as usize;
		let mut pos = 2usize;
		let mut current = self.block_first_keys[block_index];
		for index in 0..count {
			if index > 0 {
				let delta = decode_varint(&buf, &mut pos)?;
				current = current.wrapping_add(delta);
			}
			let payload_len = decode_varint(&buf, &mut pos)? as usize;
			let Some(payload) = buf.get(pos..pos + payload_len) else {
				return Err(io::Error::new(
					io::ErrorKind::UnexpectedEof,
					"truncated OBS1 block entry",
				));
			};
			pos += payload_len;
			if current == target {
				return Ok(Some(decode_style_tags(payload, style_keys)?));
			}
			if current > target {
				return Ok(None);
			}
		}
		Ok(None)
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const TEST_KEYS: &[&str] = &["building", "building:levels", "building:material", "roof:shape"];

	#[test]
	fn store_builds_from_sorter_and_looks_up_across_blocks() {
		let dir = tempfile::tempdir().unwrap();
		let sorter = Sorter::new(dir.path(), 1 << 20);
		let mut writer = sorter.writer();
		// Write 600 ways and 10 relations out of order to span 3 blocks and exercise both kinds.
		for id in (1..=600i64).rev() {
			let tags = Tags(vec![
				("building".into(), "yes".into()),
				("building:levels".into(), format!("{}", id % 9 + 1)),
				("ignored_tag".into(), "drop".into()),
			]);
			writer
				.add(pack_key('w', id).unwrap(), &encode_style_tags(&tags, TEST_KEYS))
				.unwrap();
		}
		for id in 1..=10i64 {
			let tags = Tags(vec![
				("building".into(), "apartments".into()),
				("roof:shape".into(), "gabled".into()),
			]);
			writer
				.add(pack_key('r', id).unwrap(), &encode_style_tags(&tags, TEST_KEYS))
				.unwrap();
		}
		writer.finish().unwrap();

		let store = OsmStyleStore::build_from_sorter(sorter, tempfile::tempfile_in(dir.path()).unwrap()).unwrap();
		assert_eq!(store.len(), 610);
		assert_eq!(
			store.get('w', 1, TEST_KEYS).unwrap(),
			Some(Tags(vec![
				("building".into(), "yes".into()),
				("building:levels".into(), "2".into()),
			]))
		);
		assert_eq!(
			store.get('w', 512, TEST_KEYS).unwrap(),
			Some(Tags(vec![
				("building".into(), "yes".into()),
				("building:levels".into(), "9".into()),
			]))
		);
		assert_eq!(
			store.get('r', 7, TEST_KEYS).unwrap(),
			Some(Tags(vec![
				("building".into(), "apartments".into()),
				("roof:shape".into(), "gabled".into()),
			]))
		);
		assert_eq!(store.get('w', 999, TEST_KEYS).unwrap(), None);
		assert_eq!(store.get('r', 11, TEST_KEYS).unwrap(), None);
	}
}
