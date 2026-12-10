// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Raw Hilbert-range splicing of two PMTiles v3 archives without decompressing or recompressing tile bodies.

use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

use crate::directory::Entry;
use crate::reader::Reader;
use crate::tile_id::cell_hilbert_intervals;
use crate::writer::{ArchiveSummary, Writer, WriterOptions};

/// Counts reported by [`splice_archives`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpliceSummary {
	/// Tiles copied directly from the base archive without recompression.
	pub base_tiles_kept: u64,
	/// Tiles written from the patch archive.
	pub patch_tiles_written: u64,
	/// Tiles dropped from the base archive because they fell inside a replaced cell or matched a patch tile id.
	pub base_tiles_replaced: u64,
	/// Written archive summary.
	pub archive: ArchiveSummary,
}

fn merge_intervals(mut intervals: Vec<(u64, u64)>) -> Vec<(u64, u64)> {
	intervals.sort_unstable();
	let mut merged: Vec<(u64, u64)> = Vec::with_capacity(intervals.len());
	for (start, end) in intervals {
		if start >= end {
			continue;
		}
		if let Some(last) = merged.last_mut() {
			if start <= last.1 {
				last.1 = last.1.max(end);
				continue;
			}
		}
		merged.push((start, end));
	}
	merged
}

struct IntervalCursor<'a> {
	intervals: &'a [(u64, u64)],
	pos: usize,
}

impl<'a> IntervalCursor<'a> {
	fn new(intervals: &'a [(u64, u64)]) -> Self {
		Self { intervals, pos: 0 }
	}

	fn contains(&mut self, tile_id: u64) -> bool {
		while self.pos < self.intervals.len() && self.intervals[self.pos].1 <= tile_id {
			self.pos += 1;
		}
		self.pos < self.intervals.len() && tile_id >= self.intervals[self.pos].0 && tile_id < self.intervals[self.pos].1
	}
}

struct EntryStream<'a> {
	reader: &'a Reader,
	entries: Vec<Entry>,
	index: usize,
	run_offset: u64,
	cached_entry: Option<usize>,
	cached_body: Vec<u8>,
}

impl<'a> EntryStream<'a> {
	fn new(reader: &'a Reader) -> io::Result<Self> {
		let entries = reader.entries()?;
		Ok(Self {
			reader,
			entries,
			index: 0,
			run_offset: 0,
			cached_entry: None,
			cached_body: Vec::new(),
		})
	}

	fn peek_id(&self) -> Option<u64> {
		self.entries
			.get(self.index)
			.map(|entry| entry.tile_id + self.run_offset)
	}

	fn skip_one(&mut self) {
		if let Some(entry) = self.entries.get(self.index) {
			self.run_offset += 1;
			if self.run_offset >= u64::from(entry.run_length) {
				self.index += 1;
				self.run_offset = 0;
			}
		}
	}

	fn next_tile(&mut self) -> io::Result<Option<(u64, &[u8])>> {
		let Some(entry) = self.entries.get(self.index) else {
			return Ok(None);
		};
		let tid = entry.tile_id + self.run_offset;
		if self.cached_entry != Some(self.index) {
			self.cached_body = self.reader.tile_body(entry)?;
			self.cached_entry = Some(self.index);
		}
		self.run_offset += 1;
		if self.run_offset >= u64::from(entry.run_length) {
			self.index += 1;
			self.run_offset = 0;
		}
		Ok(Some((tid, self.cached_body.as_slice())))
	}
}

/// Splices `patch_path` over `base_path`, writing a new PMTiles v3 archive atomically to `output_path`.
///
/// Outside `replace_cells` and any tile id present in `patch_path`, raw compressed tile bytes are copied straight from
/// `base_path` without decompressing or recompressing them. Inside `replace_cells`, every base tile (including stale
/// tiles absent from `patch_path`) is removed and replaced by the patch archive's tiles.
pub fn splice_archives(
	base_path: &Path,
	patch_path: &Path,
	output_path: &Path,
	replace_cells: &[(u8, u32, u32)],
	metadata_override: Option<&[u8]>,
) -> io::Result<SpliceSummary> {
	let base = Reader::open(base_path)?;
	let patch = Reader::open(patch_path)?;

	if base.header.tile_compression != patch.header.tile_compression {
		return Err(io::Error::new(
			io::ErrorKind::InvalidInput,
			format!(
				"tile compression mismatch: base is {:?}, patch is {:?}",
				base.header.tile_compression, patch.header.tile_compression
			),
		));
	}
	if base.header.tile_type != patch.header.tile_type {
		return Err(io::Error::new(
			io::ErrorKind::InvalidInput,
			format!(
				"tile type mismatch: base is {:?}, patch is {:?}",
				base.header.tile_type, patch.header.tile_type
			),
		));
	}

	let max_zoom = base.header.max_zoom.max(patch.header.max_zoom);
	let mut raw_intervals = Vec::new();
	for &(z, x, y) in replace_cells {
		raw_intervals.extend(cell_hilbert_intervals(z, x, y, max_zoom));
	}
	let merged_intervals = merge_intervals(raw_intervals);
	let mut excluded = IntervalCursor::new(&merged_intervals);

	let bounds = [
		base.header.min_lon.min(patch.header.min_lon),
		base.header.min_lat.min(patch.header.min_lat),
		base.header.max_lon.max(patch.header.max_lon),
		base.header.max_lat.max(patch.header.max_lat),
	];
	let options = WriterOptions {
		tile_type: base.header.tile_type,
		tile_compression: base.header.tile_compression,
		bounds,
		center: (base.header.center_zoom, base.header.center_lon, base.header.center_lat),
		zoom_range: Some((base.header.min_zoom.min(patch.header.min_zoom), max_zoom)),
		dedupe_max_length: 4_096,
	};

	let metadata = match metadata_override {
		Some(bytes) => bytes.to_vec(),
		None => base.metadata()?,
	};

	let parent = output_path.parent().unwrap_or_else(|| Path::new("."));
	std::fs::create_dir_all(parent)?;
	let tmp_path = parent.join(format!(
		".{}.splice-{}.tmp",
		output_path.file_name().and_then(|s| s.to_str()).unwrap_or("archive"),
		std::process::id()
	));

	let scratch = tempfile::tempfile_in(parent)?;
	let mut writer = Writer::new(options, scratch);
	let mut base_stream = EntryStream::new(&base)?;
	let mut patch_stream = EntryStream::new(&patch)?;

	let mut base_tiles_kept = 0u64;
	let mut patch_tiles_written = 0u64;
	let mut base_tiles_replaced = 0u64;

	loop {
		match (base_stream.peek_id(), patch_stream.peek_id()) {
			(Some(b_id), Some(p_id)) => {
				if excluded.contains(b_id) {
					base_stream.skip_one();
					base_tiles_replaced += 1;
				} else if b_id < p_id {
					let (tid, body) = base_stream.next_tile()?.unwrap();
					writer.add_tile(tid, body)?;
					base_tiles_kept += 1;
				} else if p_id < b_id {
					let (tid, body) = patch_stream.next_tile()?.unwrap();
					writer.add_tile(tid, body)?;
					patch_tiles_written += 1;
				} else {
					base_stream.skip_one();
					base_tiles_replaced += 1;
					let (tid, body) = patch_stream.next_tile()?.unwrap();
					writer.add_tile(tid, body)?;
					patch_tiles_written += 1;
				}
			}
			(Some(b_id), None) => {
				if excluded.contains(b_id) {
					base_stream.skip_one();
					base_tiles_replaced += 1;
				} else {
					let (tid, body) = base_stream.next_tile()?.unwrap();
					writer.add_tile(tid, body)?;
					base_tiles_kept += 1;
				}
			}
			(None, Some(_)) => {
				let (tid, body) = patch_stream.next_tile()?.unwrap();
				writer.add_tile(tid, body)?;
				patch_tiles_written += 1;
			}
			(None, None) => break,
		}
	}

	let out_file = File::create(&tmp_path)?;
	let mut buffered = BufWriter::with_capacity(1 << 20, out_file);
	let archive = writer.finish(&metadata, &mut buffered)?;
	buffered.flush()?;
	drop(buffered);
	drop(base_stream);
	drop(patch_stream);
	drop(base);
	drop(patch);

	std::fs::rename(&tmp_path, output_path)?;

	Ok(SpliceSummary {
		base_tiles_kept,
		patch_tiles_written,
		base_tiles_replaced,
		archive,
	})
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::header::Compression;
	use crate::tile_id;

	fn write_test_archive(path: &Path, tiles: &[(u64, Vec<u8>)], metadata: &[u8]) {
		let mut sorted = tiles.to_vec();
		sorted.sort_by_key(|(id, _)| *id);
		let options = WriterOptions {
			tile_compression: Compression::None,
			..WriterOptions::default()
		};
		let mut writer = Writer::new(options, tempfile::tempfile().unwrap());
		for (id, body) in &sorted {
			writer.add_tile(*id, body).unwrap();
		}
		let mut out = BufWriter::new(File::create(path).unwrap());
		writer.finish(metadata, &mut out).unwrap();
	}

	fn read_all_tiles(path: &Path) -> Vec<(u64, Vec<u8>)> {
		let reader = Reader::open(path).unwrap();
		let mut out = Vec::new();
		for entry in reader.entries().unwrap() {
			let body = reader.tile_body(&entry).unwrap();
			for offset in 0..u64::from(entry.run_length) {
				out.push((entry.tile_id + offset, body.clone()));
			}
		}
		out
	}

	#[test]
	fn splice_replaces_cell_descendants_drops_stale_tiles_and_preserves_neighbors() {
		let dir = tempfile::tempdir().unwrap();
		let base_path = dir.path().join("base.pmtiles");
		let patch_path = dir.path().join("patch.pmtiles");
		let out_path = dir.path().join("out.pmtiles");

		// Cell (z=1, x=0, y=0) has z=2 descendants (0,0), (0,1), (1,0), (1,1).
		// Neighbor cell (z=1, x=1, y=0) has z=2 descendant (2,0).
		write_test_archive(
			&base_path,
			&[
				(tile_id(1, 0, 0), b"old-parent".to_vec()),
				(tile_id(2, 0, 0), b"old-child-kept-in-patch".to_vec()),
				(tile_id(2, 1, 1), b"stale-child-removed".to_vec()),
				(tile_id(2, 2, 0), b"neighbor-unchanged".to_vec()),
			],
			br#"{"name":"base"}"#,
		);
		write_test_archive(
			&patch_path,
			&[
				(tile_id(1, 0, 0), b"new-parent".to_vec()),
				(tile_id(2, 0, 0), b"new-child".to_vec()),
				(tile_id(2, 0, 1), b"added-child".to_vec()),
			],
			br#"{"name":"patch"}"#,
		);

		let summary = splice_archives(&base_path, &patch_path, &out_path, &[(1, 0, 0)], None).unwrap();
		assert_eq!(summary.base_tiles_kept, 1);
		assert_eq!(summary.patch_tiles_written, 3);
		assert_eq!(summary.base_tiles_replaced, 3);

		let got = read_all_tiles(&out_path);
		assert_eq!(
			got,
			vec![
				(tile_id(1, 0, 0), b"new-parent".to_vec()),
				(tile_id(2, 0, 0), b"new-child".to_vec()),
				(tile_id(2, 0, 1), b"added-child".to_vec()),
				(tile_id(2, 2, 0), b"neighbor-unchanged".to_vec()),
			]
		);
		assert_eq!(
			Reader::open(&out_path).unwrap().metadata().unwrap(),
			br#"{"name":"base"}"#
		);
	}

	#[test]
	fn splice_works_in_place_when_output_equals_base() {
		let dir = tempfile::tempdir().unwrap();
		let archive = dir.path().join("live.pmtiles");
		let patch = dir.path().join("patch.pmtiles");
		write_test_archive(&archive, &[(tile_id(2, 0, 0), b"v1".to_vec())], b"{}");
		write_test_archive(&patch, &[(tile_id(2, 0, 0), b"v2".to_vec())], b"{}");

		splice_archives(&archive, &patch, &archive, &[], Some(br#"{"v":2}"#)).unwrap();
		assert_eq!(read_all_tiles(&archive), vec![(tile_id(2, 0, 0), b"v2".to_vec())]);
		assert_eq!(Reader::open(&archive).unwrap().metadata().unwrap(), br#"{"v":2}"#);
	}
}
