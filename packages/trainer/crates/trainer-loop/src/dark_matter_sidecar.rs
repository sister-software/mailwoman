// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Compact binary/positional-read dark-matter sidecar (`DMSB1`) for training-time coordinate and
//! physical-morphology lookups keyed by `(source, canonical_source_id)`.
//!
//! Layout (little-endian):
//! - 32-byte header:
//!   - `0..8`:   magic `b"DMSB1\0\0\0"`
//!   - `8..12`:  version `u32` (`1`)
//!   - `12..16`: `morph_dim: u32` (`8`)
//!   - `16..24`: `record_count: u64`
//!   - `24..32`: `reserved: [u8; 8]` (zeros)
//! - `record_count` sorted 32-byte records (ordered ascending by `key: u64`):
//!   - `0..8`:   `key: u64` = FNV-1a 64-bit of `source + "\0" + canonical_id`
//!   - `8..12`:  `lat: f32` (WGS84 latitude in degrees, or `NaN` when absent)
//!   - `12..16`: `lon: f32` (WGS84 longitude in degrees, or `NaN` when absent)
//!   - `16..32`: `morph: [i16; 8]` quantized to `[0, 10000]` for `[0.0, 1.0]`, with `-1` marking a missing channel.
//!
//! At 32 bytes per record, 40M rows occupy ~1.19 GiB on disk and support $O(\log N)$ binary search
//! directly via kernel page-cache positional reads with zero JSON parsing and negligible heap RSS.

use crate::{fail, Result};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

/// 8-byte file magic identifying a `DMSB1` dark-matter sidecar.
pub const DMSB1_MAGIC: &[u8; 8] = b"DMSB1\0\0\0";

/// Current `DMSB1` binary schema version.
pub const DMSB1_VERSION: u32 = 1;

/// Fixed 32-byte header width.
pub const DMSB1_HEADER_BYTES: usize = 32;

/// Number of orthogonal within-country physical-morphology channels stored per record.
pub const K_MORPH: usize = 8;

/// Fixed 32-byte record width (`8 + 4 + 4 + 8 * 2`).
pub const DMSB1_RECORD_BYTES: usize = 16 + K_MORPH * 2;

/// Quantization scale mapping `[0.0, 1.0]` morphology values into `[0, 10000]`.
pub const MORPH_SCALE: f32 = 10_000.0;

/// Sentinel `i16` value indicating an unobserved / missing morphology channel.
pub const MORPH_MISSING_I16: i16 = -1;

/// Ordered channel names matching the 8 physical-morphology slots (strictly orthogonal to `outcome_head`).
pub const MORPH_CHANNEL_NAMES: [&str; K_MORPH] = [
	"settlement_density_q",
	"built_up_q",
	"urban_core_p",
	"suburban_p",
	"rural_p",
	"uninhabited_p",
	"local_addr_density_q",
	"log_pop_q",
];

const FNV1A_64_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV1A_64_PRIME: u64 = 0x0000_0100_0000_01b3;

/// Deterministic 64-bit FNV-1a hash of `source + "\0" + canonical_id`.
///
/// Matches `hashSourceKey` in `packages/mailwoman/tools/training/dark-matter/build-sidecar.run.ts` bit for bit.
pub fn hash_source_key(source: &str, canonical_id: &str) -> u64 {
	let mut h = FNV1A_64_OFFSET_BASIS;
	for &b in source.as_bytes() {
		h ^= u64::from(b);
		h = h.wrapping_mul(FNV1A_64_PRIME);
	}
	h ^= 0u64;
	h = h.wrapping_mul(FNV1A_64_PRIME);
	for &b in canonical_id.as_bytes() {
		h ^= u64::from(b);
		h = h.wrapping_mul(FNV1A_64_PRIME);
	}
	h
}

/// Quantizes a `[0.0, 1.0]` morphology value into `[0, 10000]`, returning `-1` for non-finite or negative inputs.
pub fn quantize_morph_channel(value: f32) -> i16 {
	if !value.is_finite() || value < 0.0 {
		MORPH_MISSING_I16
	} else {
		(value.clamp(0.0, 1.0) * MORPH_SCALE).round() as i16
	}
}

/// Dequantizes a stored `i16` morphology slot back into `[0.0, 1.0]`, returning `f32::NAN` for missing (`< 0`).
pub fn dequantize_morph_channel(raw: i16) -> f32 {
	if raw < 0 {
		f32::NAN
	} else {
		(f32::from(raw) / MORPH_SCALE).clamp(0.0, 1.0)
	}
}

/// One decoded dark-matter sidecar record.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DarkMatterRecord {
	pub key: u64,
	pub lat: f32,
	pub lon: f32,
	pub morph: [f32; K_MORPH],
}

impl DarkMatterRecord {
	/// Constructs a record keyed by `(source, canonical_id)`.
	pub fn from_source_key(source: &str, canonical_id: &str, lat: f32, lon: f32, morph: [f32; K_MORPH]) -> Self {
		Self {
			key: hash_source_key(source, canonical_id),
			lat,
			lon,
			morph,
		}
	}

	/// Returns `true` when `lat` and `lon` are finite and within WGS84 bounds.
	pub fn has_coords(&self) -> bool {
		self.lat.is_finite()
			&& self.lon.is_finite()
			&& (-90.0..=90.0).contains(&self.lat)
			&& (-180.0..=180.0).contains(&self.lon)
	}

	/// Returns a per-channel validity mask (`true` where the morphology channel is finite and in `[0.0, 1.0]`).
	pub fn morph_valid_mask(&self) -> [bool; K_MORPH] {
		self.morph.map(|v| v.is_finite() && (0.0..=1.0).contains(&v))
	}

	fn encode_into(&self, buf: &mut [u8; DMSB1_RECORD_BYTES]) {
		buf[0..8].copy_from_slice(&self.key.to_le_bytes());
		buf[8..12].copy_from_slice(&self.lat.to_le_bytes());
		buf[12..16].copy_from_slice(&self.lon.to_le_bytes());
		for (i, &v) in self.morph.iter().enumerate() {
			let q = quantize_morph_channel(v);
			let start = 16 + i * 2;
			buf[start..start + 2].copy_from_slice(&q.to_le_bytes());
		}
	}

	fn decode_from(buf: &[u8; DMSB1_RECORD_BYTES]) -> Self {
		let key = u64::from_le_bytes(buf[0..8].try_into().expect("8-byte key"));
		let lat = f32::from_le_bytes(buf[8..12].try_into().expect("4-byte lat"));
		let lon = f32::from_le_bytes(buf[12..16].try_into().expect("4-byte lon"));
		let mut morph = [f32::NAN; K_MORPH];
		for (i, slot) in morph.iter_mut().enumerate() {
			let start = 16 + i * 2;
			let raw = i16::from_le_bytes(buf[start..start + 2].try_into().expect("2-byte morph"));
			*slot = dequantize_morph_channel(raw);
		}
		Self { key, lat, lon, morph }
	}
}

/// Writes `records` sorted ascending by `key` (deduplicated by `key`) to `path` in `DMSB1` binary format.
pub fn write_sidecar(path: &Path, records: &[DarkMatterRecord]) -> Result<usize> {
	let mut sorted = records.to_vec();
	sorted.sort_by_key(|r| r.key);
	sorted.dedup_by_key(|r| r.key);

	if let Some(parent) = path.parent() {
		if !parent.as_os_str().is_empty() {
			std::fs::create_dir_all(parent)?;
		}
	}
	let file = File::create(path).map_err(|e| fail!("{}: {e}", path.display()))?;
	let mut writer = BufWriter::new(file);

	let mut header = [0u8; DMSB1_HEADER_BYTES];
	header[0..8].copy_from_slice(DMSB1_MAGIC);
	header[8..12].copy_from_slice(&DMSB1_VERSION.to_le_bytes());
	header[12..16].copy_from_slice(&(K_MORPH as u32).to_le_bytes());
	header[16..24].copy_from_slice(&(sorted.len() as u64).to_le_bytes());
	writer.write_all(&header)?;

	let mut rec_buf = [0u8; DMSB1_RECORD_BYTES];
	for rec in &sorted {
		rec.encode_into(&mut rec_buf);
		writer.write_all(&rec_buf)?;
	}
	writer.flush()?;
	Ok(sorted.len())
}

enum SidecarBacking {
	#[cfg(unix)]
	File(File),
	Memory(Vec<u8>),
}

/// Read-only `DMSB1` dark-matter sidecar supporting $O(\log N)$ binary search lookups.
pub struct DarkMatterSidecar {
	backing: SidecarBacking,
	record_count: u64,
	morph_dim: u32,
}

impl DarkMatterSidecar {
	/// Opens a `DMSB1` sidecar file and validates its header and byte length.
	pub fn open(path: &Path) -> Result<Self> {
		#[cfg(unix)]
		{
			use std::os::unix::fs::FileExt;
			let file = File::open(path).map_err(|e| fail!("{}: {e}", path.display()))?;
			let byte_len = file.metadata()?.len();
			if byte_len < DMSB1_HEADER_BYTES as u64 {
				return Err(fail!(
					"{}: DMSB1 file truncated ({byte_len} bytes < {DMSB1_HEADER_BYTES}-byte header)",
					path.display()
				));
			}
			let mut header = [0u8; DMSB1_HEADER_BYTES];
			file.read_exact_at(&mut header, 0)?;
			let (record_count, morph_dim) = parse_header(&header, byte_len, &path.display().to_string())?;
			Ok(Self {
				backing: SidecarBacking::File(file),
				record_count,
				morph_dim,
			})
		}
		#[cfg(not(unix))]
		{
			let bytes = std::fs::read(path).map_err(|e| fail!("{}: {e}", path.display()))?;
			Self::from_bytes(bytes)
		}
	}

	/// Opens a `DMSB1` sidecar from an in-memory byte buffer.
	pub fn from_bytes(bytes: Vec<u8>) -> Result<Self> {
		let byte_len = bytes.len() as u64;
		if byte_len < DMSB1_HEADER_BYTES as u64 {
			return Err(fail!(
				"DMSB1 buffer truncated ({byte_len} bytes < {DMSB1_HEADER_BYTES}-byte header)"
			));
		}
		let header: [u8; DMSB1_HEADER_BYTES] = bytes[0..DMSB1_HEADER_BYTES].try_into().expect("header length");
		let (record_count, morph_dim) = parse_header(&header, byte_len, "<memory>")?;
		Ok(Self {
			backing: SidecarBacking::Memory(bytes),
			record_count,
			morph_dim,
		})
	}

	/// Number of indexed records in the sidecar.
	pub fn len(&self) -> usize {
		self.record_count as usize
	}

	/// Returns `true` when the sidecar holds zero records.
	pub fn is_empty(&self) -> bool {
		self.record_count == 0
	}

	/// Number of morphology channels stored per record.
	pub fn morph_dim(&self) -> usize {
		self.morph_dim as usize
	}

	fn read_record_at(&self, index: u64) -> Option<DarkMatterRecord> {
		let offset = (DMSB1_HEADER_BYTES as u64).checked_add(index.checked_mul(DMSB1_RECORD_BYTES as u64)?)?;
		let mut buf = [0u8; DMSB1_RECORD_BYTES];
		match &self.backing {
			#[cfg(unix)]
			SidecarBacking::File(file) => {
				use std::os::unix::fs::FileExt;
				file.read_exact_at(&mut buf, offset).ok()?;
			}
			SidecarBacking::Memory(bytes) => {
				let start = offset as usize;
				let end = start + DMSB1_RECORD_BYTES;
				buf.copy_from_slice(bytes.get(start..end)?);
			}
		}
		Some(DarkMatterRecord::decode_from(&buf))
	}

	fn read_key_at(&self, index: u64) -> Option<u64> {
		let offset = (DMSB1_HEADER_BYTES as u64).checked_add(index.checked_mul(DMSB1_RECORD_BYTES as u64)?)?;
		let mut key_buf = [0u8; 8];
		match &self.backing {
			#[cfg(unix)]
			SidecarBacking::File(file) => {
				use std::os::unix::fs::FileExt;
				file.read_exact_at(&mut key_buf, offset).ok()?;
			}
			SidecarBacking::Memory(bytes) => {
				let start = offset as usize;
				key_buf.copy_from_slice(bytes.get(start..start + 8)?);
			}
		}
		Some(u64::from_le_bytes(key_buf))
	}

	/// Looks up a precomputed `key` via $O(\log N)$ binary search.
	pub fn lookup_key(&self, target_key: u64) -> Option<DarkMatterRecord> {
		let mut lo = 0u64;
		let mut hi = self.record_count;
		while lo < hi {
			let mid = lo + (hi - lo) / 2;
			let key = self.read_key_at(mid)?;
			match key.cmp(&target_key) {
				std::cmp::Ordering::Less => lo = mid + 1,
				std::cmp::Ordering::Greater => hi = mid,
				std::cmp::Ordering::Equal => return self.read_record_at(mid),
			}
		}
		None
	}

	/// Looks up `(source, canonical_id)` in $O(\log N)$ time.
	pub fn lookup(&self, source: &str, canonical_id: &str) -> Option<DarkMatterRecord> {
		self.lookup_key(hash_source_key(source, canonical_id))
	}
}

fn parse_header(header: &[u8; DMSB1_HEADER_BYTES], byte_len: u64, label: &str) -> Result<(u64, u32)> {
	if &header[0..8] != DMSB1_MAGIC {
		return Err(fail!("{label}: invalid DMSB1 magic {:?}", &header[0..8]));
	}
	let version = u32::from_le_bytes(header[8..12].try_into().expect("version"));
	if version != DMSB1_VERSION {
		return Err(fail!(
			"{label}: unsupported DMSB1 version {version} (expected {DMSB1_VERSION})"
		));
	}
	let morph_dim = u32::from_le_bytes(header[12..16].try_into().expect("morph_dim"));
	if morph_dim as usize != K_MORPH {
		return Err(fail!(
			"{label}: unsupported DMSB1 morph_dim {morph_dim} (expected {K_MORPH})"
		));
	}
	let record_count = u64::from_le_bytes(header[16..24].try_into().expect("record_count"));
	let expected_bytes = (DMSB1_HEADER_BYTES as u64)
		.checked_add(
			record_count
				.checked_mul(DMSB1_RECORD_BYTES as u64)
				.ok_or_else(|| fail!("{label}: DMSB1 record_count overflow ({record_count})"))?,
		)
		.ok_or_else(|| fail!("{label}: DMSB1 byte length overflow"))?;
	if byte_len != expected_bytes {
		return Err(fail!(
			"{label}: DMSB1 byte length mismatch: file has {byte_len} bytes, header declares {record_count} records ({expected_bytes} bytes)"
		));
	}
	Ok((record_count, morph_dim))
}

#[cfg(test)]
mod tests {
	use super::*;
	use tempfile::tempdir;

	#[test]
	fn hash_source_key_is_deterministic_and_matches_fnv1a64_vectors() {
		// Golden vectors shared with `packages/mailwoman/tools/training/dark-matter/build-sidecar.test.ts`.
		assert_eq!(hash_source_key("", ""), 0xaf63_bd4c_8601_b7df);
		assert_eq!(
			hash_source_key("wof-admin", "wof-admin-1209294969-default-with-country"),
			hash_source_key("wof-admin", "wof-admin-1209294969-default-with-country")
		);
		// NUL separator prevents prefix collision between ("a", "bc") and ("ab", "c").
		assert_ne!(hash_source_key("a", "bc"), hash_source_key("ab", "c"));
		// Exact FNV-1a 64-bit check computed independently for "ban\0ban-75101_0001".
		let mut expected = FNV1A_64_OFFSET_BASIS;
		for &b in b"ban\0ban-75101_0001" {
			expected ^= u64::from(b);
			expected = expected.wrapping_mul(FNV1A_64_PRIME);
		}
		assert_eq!(hash_source_key("ban", "ban-75101_0001"), expected);
		assert_eq!(expected, 0x4a32_c128_afa4_6988);
		// Multi-byte UTF-8 check for "wof-admin\0東京".
		let mut utf8_expected = FNV1A_64_OFFSET_BASIS;
		for &b in "wof-admin\0東京".as_bytes() {
			utf8_expected ^= u64::from(b);
			utf8_expected = utf8_expected.wrapping_mul(FNV1A_64_PRIME);
		}
		assert_eq!(hash_source_key("wof-admin", "東京"), utf8_expected);
		assert_eq!(utf8_expected, 0x715b_fe33_a9d5_a729);
	}

	#[test]
	fn roundtrip_sorted_lookup_and_miss_behavior() {
		let dir = tempdir().unwrap();
		let path = dir.path().join("dark-matter.dmsb1");

		let r1 = DarkMatterRecord::from_source_key(
			"wof-admin",
			"wof-admin-101736545",
			48.8566,
			2.3522,
			[0.95, 0.92, 0.88, 0.10, 0.02, 0.0, 0.99, 0.97],
		);
		let r2 = DarkMatterRecord::from_source_key(
			"ban",
			"ban-75101_0001",
			48.8606,
			2.3376,
			[0.91, 0.87, 0.80, 0.15, 0.05, f32::NAN, 0.94, f32::NAN],
		);
		let r3 = DarkMatterRecord::from_source_key(
			"geonames-features",
			"geonames-features-2994701-v",
			43.6047,
			1.4442,
			[0.50, 0.40, 0.0, 0.25, 0.75, 0.0, f32::NAN, 0.65],
		);

		// Intentionally pass unsorted + duplicate entry to verify sort & dedup on write.
		let written = write_sidecar(&path, &[r3, r1, r2, r1]).expect("write DMSB1");
		assert_eq!(written, 3);
		assert_eq!(
			std::fs::metadata(&path).unwrap().len() as usize,
			DMSB1_HEADER_BYTES + 3 * DMSB1_RECORD_BYTES
		);

		let sidecar = DarkMatterSidecar::open(&path).expect("open DMSB1");
		assert_eq!(sidecar.len(), 3);
		assert!(!sidecar.is_empty());
		assert_eq!(sidecar.morph_dim(), K_MORPH);

		let got1 = sidecar.lookup("wof-admin", "wof-admin-101736545").expect("hit r1");
		assert_eq!(got1.key, r1.key);
		assert!((got1.lat - 48.8566).abs() < 1e-4);
		assert!((got1.lon - 2.3522).abs() < 1e-4);
		assert!(got1.has_coords());
		for (got, want) in got1.morph.iter().zip(r1.morph.iter()) {
			assert!((got - want).abs() <= 1e-4, "morph mismatch: {got} vs {want}");
		}

		let got2 = sidecar.lookup("ban", "ban-75101_0001").expect("hit r2");
		assert!(got2.morph[5].is_nan(), "missing morph slot must decode as NaN");
		assert!(got2.morph[7].is_nan(), "missing morph slot must decode as NaN");
		assert_eq!(
			got2.morph_valid_mask(),
			[true, true, true, true, true, false, true, false]
		);

		let got3 = sidecar
			.lookup("geonames-features", "geonames-features-2994701-v")
			.expect("hit r3");
		assert!((got3.morph[4] - 0.75).abs() <= 1e-4);

		// Miss checks.
		assert!(sidecar.lookup("ban", "ban-nonexistent").is_none());
		assert!(sidecar.lookup("other-source", "wof-admin-101736545").is_none());
	}

	#[test]
	fn empty_and_corrupt_sidecars_handled_cleanly() {
		let dir = tempdir().unwrap();
		let empty_path = dir.path().join("empty.dmsb1");
		assert_eq!(write_sidecar(&empty_path, &[]).unwrap(), 0);
		let empty = DarkMatterSidecar::open(&empty_path).unwrap();
		assert!(empty.is_empty());
		assert!(empty.lookup("ban", "anything").is_none());

		let bad_magic = dir.path().join("bad.dmsb1");
		std::fs::write(&bad_magic, vec![0u8; DMSB1_HEADER_BYTES]).unwrap();
		assert!(DarkMatterSidecar::open(&bad_magic).is_err());

		let truncated = dir.path().join("trunc.dmsb1");
		let mut bytes = std::fs::read(&empty_path).unwrap();
		bytes[16..24].copy_from_slice(&1u64.to_le_bytes()); // claim 1 record with 0 record bytes
		std::fs::write(&truncated, bytes).unwrap();
		assert!(DarkMatterSidecar::open(&truncated).is_err());
	}
}
