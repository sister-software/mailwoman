// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Manifest schemas, `STAGE_COMPLETE.json` commit markers, and PMTiles metadata derivation stamps.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;

use hrt_core::fs::{atomic_write_bytes, digest_parts, format_sha256, update_path_fingerprint};
use hrt_pmtiles::Reader;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::pipeline::ExtraSource;

/// Schema version stamped into `cells-index.json`, `STAGE_COMPLETE.json`, and `cells-manifest.json`.
pub const CELLS_SCHEMA_VERSION: u32 = 1;
const DERIVATION_DOMAIN: &str = "hrt-cells-v1";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CellPartitionEntry {
	pub cell_key: String,
	pub tile_id: u64,
	pub hilbert_hex: String,
	pub x: u32,
	pub y: u32,
	pub file: String,
	pub sha256: String,
	pub features: u64,
	pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CellsIndex {
	pub schema_version: u32,
	pub cell_zoom: u8,
	pub bounds: [f64; 4],
	pub global_file: String,
	pub global_sha256: String,
	pub global_features: u64,
	pub global_bytes: u64,
	pub cells: Vec<CellPartitionEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StageComplete {
	pub schema_version: u32,
	pub cell_key: String,
	pub derivation_digest: String,
	pub record_digest: String,
	pub archive_file: String,
	pub tiles: u64,
	pub bytes: u64,
	pub upload_needed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CellsManifest {
	pub schema_version: u32,
	pub cell_zoom: u8,
	pub min_zoom: u8,
	pub max_zoom: u8,
	pub tile_type: String,
	pub overview: String,
	pub bounds: [f64; 4],
	pub center: [f64; 3],
	pub vector_layers: serde_json::Value,
	pub cells: BTreeMap<String, String>,
}

pub fn extra_sources_fingerprint(extra_sources: &[ExtraSource]) -> io::Result<String> {
	let mut hasher = Sha256::new();
	for source in extra_sources {
		update_path_fingerprint(&mut hasher, &source.name, &source.path)?;
	}
	Ok(format_sha256(hasher))
}

pub fn compute_derivation_digest(parts: &[&str]) -> String {
	digest_parts(DERIVATION_DOMAIN, parts)
}

/// Inserts `"hrt:derivation_digest":"<digest>"` into a PMTiles metadata JSON object string.
pub fn stamp_metadata_derivation(metadata_json: &str, digest: &str) -> io::Result<String> {
	let mut value: serde_json::Value = serde_json::from_str(metadata_json).map_err(io::Error::other)?;
	let Some(obj) = value.as_object_mut() else {
		return Err(io::Error::other("profile metadata is not a JSON object"));
	};
	obj.insert(
		"hrt:derivation_digest".to_owned(),
		serde_json::Value::String(digest.to_owned()),
	);
	serde_json::to_string(&value).map_err(io::Error::other)
}

/// Reads the `"hrt:derivation_digest"` stamp from a PMTiles archive's header and metadata in milliseconds.
pub fn read_archive_derivation_digest(archive_path: &Path) -> io::Result<Option<String>> {
	if !archive_path.exists() {
		return Ok(None);
	}
	let reader = Reader::open(archive_path)?;
	let metadata_bytes = reader.metadata()?;
	let value: serde_json::Value = serde_json::from_slice(&metadata_bytes).map_err(io::Error::other)?;
	Ok(value
		.get("hrt:derivation_digest")
		.and_then(|v| v.as_str())
		.map(str::to_owned))
}

pub fn read_stage_complete(path: &Path) -> Option<StageComplete> {
	let bytes = fs::read(path).ok()?;
	serde_json::from_slice(&bytes).ok()
}

pub fn write_stage_complete(path: &Path, marker: &StageComplete) -> io::Result<()> {
	let bytes = serde_json::to_vec_pretty(marker).map_err(io::Error::other)?;
	atomic_write_bytes(path, &bytes)
}
