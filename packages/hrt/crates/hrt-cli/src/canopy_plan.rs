// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI entry point for `hrt canopy-plan`: selects Option A2 Meta/WRI 1 m CHM Bing `z9` quadkeys covering
//! `GHS_SMOD` populated cells plus optional bounding boxes and intersects them against Meta/WRI `tiles.geojson`.

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use hrt_sources::canopy::{bing_z9_quadkeys_for_bounds, parse_meta_chm_tiles_index, META_CHM_S3_BASE_URL};
use hrt_sources::http_cache::fetch_to_cache;

use crate::ghsl::read_smod_populated_quadkeys;

fn parse_bounds(text: &str) -> Option<[f64; 4]> {
	let parts: Vec<f64> = text.split(',').filter_map(|p| p.trim().parse::<f64>().ok()).collect();
	if parts.len() != 4 || parts[0] >= parts[2] || parts[1] >= parts[3] {
		return None;
	}
	Some([parts[0], parts[1], parts[2], parts[3]])
}

/// Runs `hrt canopy-plan <smod.tif> <output-quadkeys.txt> [cache=<dir>] [min-smod=<11..30>] [bounds=<w,s,e,n>]
/// [extra-bbox=<w,s,e,n>]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.len() < 2 {
		eprintln!(
			"usage: hrt canopy-plan <smod.tif> <output-quadkeys.txt> [cache=<dir>] [min-smod=<11..30>] [bounds=<w,s,e,n>] [extra-bbox=<w,s,e,n>]"
		);
		return ExitCode::FAILURE;
	}

	let smod_path = PathBuf::from(&args[0]);
	let output_path = PathBuf::from(&args[1]);
	let mut cache_dir = output_path.parent().unwrap_or_else(|| Path::new(".")).join("chm-cache");
	let mut min_smod: i16 = 12;
	let mut filter_bounds: Option<[f64; 4]> = None;
	let mut extra_bboxes: Vec<[f64; 4]> = Vec::new();

	for option in &args[2..] {
		if let Some(val) = option.strip_prefix("cache=") {
			cache_dir = PathBuf::from(val);
		} else if let Some(val) = option.strip_prefix("min-smod=") {
			match val.parse::<i16>() {
				Ok(v) if (11..=30).contains(&v) => min_smod = v,
				_ => {
					eprintln!("min-smod must be 11..30, got {val}");
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(val) = option.strip_prefix("bounds=") {
			let Some(b) = parse_bounds(val) else {
				eprintln!("invalid bounds: {val}");
				return ExitCode::FAILURE;
			};
			filter_bounds = Some(b);
		} else if let Some(val) = option.strip_prefix("extra-bbox=") {
			let Some(b) = parse_bounds(val) else {
				eprintln!("invalid extra-bbox: {val}");
				return ExitCode::FAILURE;
			};
			extra_bboxes.push(b);
		} else {
			eprintln!("unrecognized canopy-plan option: {option}");
			return ExitCode::FAILURE;
		}
	}

	let started = Instant::now();
	let index_path = match fetch_to_cache(
		&format!("{META_CHM_S3_BASE_URL}/tiles.geojson"),
		&cache_dir.join("tiles.geojson"),
	) {
		Ok(p) => p,
		Err(err) => {
			eprintln!("failed fetching Meta/WRI tiles.geojson: {err}");
			return ExitCode::FAILURE;
		}
	};
	let available = match parse_meta_chm_tiles_index(&index_path) {
		Ok(set) => set,
		Err(err) => {
			eprintln!("failed parsing tiles.geojson: {err}");
			return ExitCode::FAILURE;
		}
	};

	let smod_qks = match read_smod_populated_quadkeys(&smod_path, min_smod) {
		Ok(set) => set,
		Err(err) => {
			eprintln!("failed reading GHS_SMOD {}: {err}", smod_path.display());
			return ExitCode::FAILURE;
		}
	};

	let mut selected: BTreeSet<String> = smod_qks.intersection(&available).cloned().collect();
	let mut extra_added = 0usize;
	for bbox in &extra_bboxes {
		for qk in bing_z9_quadkeys_for_bounds(*bbox) {
			if available.contains(&qk) && selected.insert(qk) {
				extra_added += 1;
			}
		}
	}

	if let Some(bounds) = filter_bounds {
		let allowed: BTreeSet<String> = bing_z9_quadkeys_for_bounds(bounds).into_iter().collect();
		selected.retain(|qk| allowed.contains(qk));
	}

	if let Some(parent) = output_path.parent() {
		if let Err(err) = fs::create_dir_all(parent) {
			eprintln!("failed creating {}: {err}", parent.display());
			return ExitCode::FAILURE;
		}
	}
	let file = match File::create(&output_path) {
		Ok(f) => f,
		Err(err) => {
			eprintln!("failed creating {}: {err}", output_path.display());
			return ExitCode::FAILURE;
		}
	};
	let mut writer = BufWriter::new(file);
	for qk in &selected {
		if let Err(err) = writeln!(writer, "{qk}") {
			eprintln!("failed writing {}: {err}", output_path.display());
			return ExitCode::FAILURE;
		}
	}
	if let Err(err) = writer.flush() {
		eprintln!("failed flushing {}: {err}", output_path.display());
		return ExitCode::FAILURE;
	}

	eprintln!(
		"canopy-plan: meta_available={}, smod_populated(class>={min_smod})={}, extra_added={}, selected={} -> {} in {:.2?}",
		available.len(),
		smod_qks.len(),
		extra_added,
		selected.len(),
		output_path.display(),
		started.elapsed()
	);
	ExitCode::SUCCESS
}
