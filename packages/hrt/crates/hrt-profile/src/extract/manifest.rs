// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Provenance manifest (`staging-manifest.json`) for `hrt extract` staging directories.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;
use std::process::Command;

use chrono::{DateTime, SecondsFormat, Utc};
use hrt_osm::{HeaderMetadata, Pass2Counts};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::extract::writer::{CountrySummary, PartitionStats, WriteSummary};

/// Manifest format version written to `staging-manifest.json`.
pub const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Input file provenance recorded in `staging-manifest.json`.
#[derive(Clone, Debug, Serialize)]
pub struct InputProvenance {
	pub filename: String,
	pub path: String,
	pub bytes: u64,
	pub sha256: String,
	pub pbf_header: PbfHeaderProvenance,
}

/// PBF header fields recorded in `staging-manifest.json`.
#[derive(Clone, Debug, Default, Serialize)]
pub struct PbfHeaderProvenance {
	pub bounds: Option<[f64; 4]>,
	pub replication_timestamp: Option<i64>,
	pub snapshot_date: Option<String>,
	pub replication_sequence_number: Option<i64>,
	pub replication_base_url: Option<String>,
	pub writing_program: Option<String>,
	pub source: Option<String>,
}

impl From<Option<HeaderMetadata>> for PbfHeaderProvenance {
	fn from(meta: Option<HeaderMetadata>) -> Self {
		let Some(meta) = meta else {
			return PbfHeaderProvenance::default();
		};
		let snapshot_date = meta
			.osmosis_replication_timestamp
			.and_then(|ts| DateTime::<Utc>::from_timestamp(ts, 0))
			.map(|dt| dt.to_rfc3339_opts(SecondsFormat::Secs, true));
		PbfHeaderProvenance {
			bounds: meta.bounds,
			replication_timestamp: meta.osmosis_replication_timestamp,
			snapshot_date,
			replication_sequence_number: meta.osmosis_replication_sequence_number,
			replication_base_url: meta.osmosis_replication_base_url,
			writing_program: meta.writing_program,
			source: meta.source,
		}
	}
}

/// Optional country-coder border file provenance.
#[derive(Clone, Debug, Serialize)]
pub struct BordersProvenance {
	pub filename: String,
	pub bytes: u64,
	pub sha256: String,
}

/// Extraction options recorded in `staging-manifest.json`.
#[derive(Clone, Debug, Serialize)]
pub struct ExtractOptionsProvenance {
	pub flush_rows: usize,
	pub row_group_rows: usize,
	pub compression: String,
	pub tiles_output: Option<String>,
}

/// Pass 2 element counts recorded in `staging-manifest.json`.
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Pass2Summary {
	pub tagged_nodes: u64,
	pub ways: u64,
	pub multipolygons: u64,
	pub skipped_missing_geometry: u64,
}

impl Pass2Summary {
	pub fn from_counts(counts: &Pass2Counts, skipped_missing_geometry: u64) -> Self {
		Pass2Summary {
			tagged_nodes: counts.tagged_nodes,
			ways: counts.ways,
			multipolygons: counts.multipolygons,
			skipped_missing_geometry,
		}
	}
}

/// Complete provenance and partition inventory written to `<staging-dir>/staging-manifest.json`.
#[derive(Clone, Debug, Serialize)]
pub struct StagingManifest {
	pub schema_version: u32,
	pub tool: &'static str,
	pub tool_version: &'static str,
	pub git_commit: Option<String>,
	pub generated_at: String,
	pub input: InputProvenance,
	pub borders: Option<BordersProvenance>,
	pub options: ExtractOptionsProvenance,
	pub pass2: Pass2Summary,
	pub totals: PartitionStats,
	pub by_kind: BTreeMap<String, PartitionStats>,
	pub by_country: BTreeMap<String, CountrySummary>,
	pub transforms: Vec<String>,
}

impl StagingManifest {
	/// Builds a manifest from input/borders metadata, pass 2 counts, and the completed writer summary.
	#[allow(clippy::too_many_arguments)]
	pub fn build(
		input_path: &Path,
		input_bytes: u64,
		input_sha256: String,
		header: Option<HeaderMetadata>,
		borders: Option<BordersProvenance>,
		options: ExtractOptionsProvenance,
		pass2: Pass2Summary,
		summary: WriteSummary,
	) -> Self {
		let filename = input_path
			.file_name()
			.map(|name| name.to_string_lossy().into_owned())
			.unwrap_or_default();
		let generated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
		StagingManifest {
			schema_version: MANIFEST_SCHEMA_VERSION,
			tool: "hrt extract",
			tool_version: env!("CARGO_PKG_VERSION"),
			git_commit: detect_git_commit(),
			generated_at,
			input: InputProvenance {
				filename,
				path: input_path.display().to_string(),
				bytes: input_bytes,
				sha256: input_sha256,
				pbf_header: header.into(),
			},
			borders,
			options,
			pass2,
			totals: summary.totals,
			by_kind: summary.by_kind,
			by_country: summary.by_country,
			transforms: vec![
				"single-pass hrt-osm pass1+pass2 raw OSM extraction (no JS/TS string normalization)".to_owned(),
				"partitioned Hive layout kind=<address|road|poi|place|feature>/country=<cc>/part-*.parquet".to_owned(),
				"ZSTD-compressed Parquet with H3 v4 resolution-9 cell index".to_owned(),
			],
		}
	}

	/// Writes `staging-manifest.json` atomically inside `staging_dir`.
	pub fn write_to(&self, staging_dir: &Path) -> io::Result<()> {
		fs::create_dir_all(staging_dir)?;
		let final_path = staging_dir.join("staging-manifest.json");
		let tmp_path = staging_dir.join(".staging-manifest.json.tmp");
		let json = serde_json::to_string_pretty(self).map_err(io::Error::other)?;
		fs::write(&tmp_path, format!("{json}\n"))?;
		fs::rename(&tmp_path, &final_path)?;
		Ok(())
	}
}

/// Streams a file with a 256 KiB buffer and returns `(byte_len, lowercase_hex_sha256)`.
pub fn sha256_file(path: &Path) -> io::Result<(u64, String)> {
	let mut file = File::open(path)?;
	let mut hasher = Sha256::new();
	let mut buf = vec![0u8; 256 * 1024];
	let mut total = 0u64;
	loop {
		let read = file.read(&mut buf)?;
		if read == 0 {
			break;
		}
		hasher.update(&buf[..read]);
		total += read as u64;
	}
	let digest = hasher.finalize();
	let mut hex = String::with_capacity(digest.len() * 2);
	for byte in digest {
		use std::fmt::Write;
		let _ = write!(&mut hex, "{byte:02x}");
	}
	Ok((total, hex))
}

/// Computes `BordersProvenance` for a `borders.json` file.
pub fn borders_provenance(path: &Path) -> io::Result<BordersProvenance> {
	let (bytes, sha256) = sha256_file(path)?;
	let filename = path
		.file_name()
		.map(|name| name.to_string_lossy().into_owned())
		.unwrap_or_default();
	Ok(BordersProvenance {
		filename,
		bytes,
		sha256,
	})
}

fn detect_git_commit() -> Option<String> {
	if let Some(commit) = option_env!("HRT_GIT_COMMIT").filter(|s| !s.is_empty()) {
		return Some(commit.to_owned());
	}
	let output = Command::new("git").args(["rev-parse", "HEAD"]).output().ok()?;
	if !output.status.success() {
		return None;
	}
	let text = String::from_utf8(output.stdout).ok()?;
	let trimmed = text.trim();
	(!trimmed.is_empty()).then(|| trimmed.to_owned())
}
