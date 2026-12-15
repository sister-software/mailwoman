// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI entry point for `hrt canopy-plan`: selects Option A2 Meta/WRI 1 m CHM Bing `z9` quadkeys covering
//! `GHS_SMOD` populated cells plus optional bounding boxes and intersects them against Meta/WRI `tiles.geojson`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use hrt_sources::canopy::{
	bing_z9_quadkeys_for_bounds, parse_meta_chm_tiles_index, tile_to_quadkey, META_CHM_S3_BASE_URL,
};
use hrt_sources::http_cache::fetch_to_cache;

use crate::ghsl::read_smod_populated_quadkey_masks;

fn parse_bounds(text: &str) -> Option<[f64; 4]> {
	let parts: Vec<f64> = text.split(',').filter_map(|p| p.trim().parse::<f64>().ok()).collect();
	if parts.len() != 4 || parts[0] >= parts[2] || parts[1] >= parts[3] {
		return None;
	}
	Some([parts[0], parts[1], parts[2], parts[3]])
}

fn z12_masks_for_bounds(bounds: [f64; 4]) -> BTreeMap<String, u64> {
	let [west, south, east, north] = bounds;
	let n12 = f64::from(1u32 << 12);
	let max_t12 = (1i64 << 12) - 1;
	let lon_to_t12 = |lon: f64| -> u32 { (((lon + 180.0) / 360.0 * n12).floor() as i64).clamp(0, max_t12) as u32 };
	let lat_to_t12 = |lat: f64| -> u32 {
		let rad = lat.clamp(-85.051_128_779_806_59, 85.051_128_779_806_59).to_radians();
		(((1.0 - (rad.tan() + 1.0 / rad.cos()).ln() / std::f64::consts::PI) * 0.5 * n12).floor() as i64)
			.clamp(0, max_t12) as u32
	};
	let tx0 = lon_to_t12(west);
	let tx1 = lon_to_t12(east - 1e-12);
	let ty0 = lat_to_t12(north);
	let ty1 = lat_to_t12(south + 1e-12);
	let mut out: BTreeMap<String, u64> = BTreeMap::new();
	for ty in ty0..=ty1 {
		let qy = ty >> 3;
		let sub_y = ty & 7;
		for tx in tx0..=tx1 {
			let qx = tx >> 3;
			let sub_x = tx & 7;
			let qk = tile_to_quadkey(qx, qy, 9);
			*out.entry(qk).or_insert(0) |= 1u64 << (sub_y * 8 + sub_x);
		}
	}
	out
}

/// Runs `hrt canopy-plan <smod.tif> <output-quadkeys.txt> [cache=<dir>] [min-smod=<11..30>] [pad-deg=<deg>]
/// [full-quadkeys] [bounds=<w,s,e,n>] [extra-bbox=<w,s,e,n>]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.len() < 2 {
		eprintln!(
			"usage: hrt canopy-plan <smod.tif> <output-quadkeys.txt> [cache=<dir>] [min-smod=<11..30>] [pad-deg=<deg>] [full-quadkeys] [bounds=<w,s,e,n>] [extra-bbox=<w,s,e,n>]"
		);
		return ExitCode::FAILURE;
	}

	let smod_path = PathBuf::from(&args[0]);
	let output_path = PathBuf::from(&args[1]);
	let mut cache_dir = output_path.parent().unwrap_or_else(|| Path::new(".")).join("chm-cache");
	let mut min_smod: i16 = 30;
	let mut pad_deg: f64 = 0.0;
	let mut full_quadkeys = false;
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
		} else if let Some(val) = option.strip_prefix("pad-deg=") {
			match val.parse::<f64>() {
				Ok(v) if (0.0..=1.0).contains(&v) => pad_deg = v,
				_ => {
					eprintln!("pad-deg must be in 0..1, got {val}");
					return ExitCode::FAILURE;
				}
			}
		} else if option == "full-quadkeys" {
			full_quadkeys = true;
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

	let smod_masks = match read_smod_populated_quadkey_masks(&smod_path, min_smod, pad_deg) {
		Ok(map) => map,
		Err(err) => {
			eprintln!("failed reading GHS_SMOD {}: {err}", smod_path.display());
			return ExitCode::FAILURE;
		}
	};

	let mut selected: BTreeMap<String, u64> = smod_masks
		.iter()
		.filter(|(qk, _)| available.contains(*qk))
		.map(|(qk, &mask)| (qk.clone(), if full_quadkeys { u64::MAX } else { mask }))
		.collect();

	let mut extra_added = 0usize;
	for bbox in &extra_bboxes {
		for (qk, mask) in z12_masks_for_bounds(*bbox) {
			if !available.contains(&qk) {
				continue;
			}
			let applied = if full_quadkeys { u64::MAX } else { mask };
			selected
				.entry(qk)
				.and_modify(|prev| *prev |= applied)
				.or_insert_with(|| {
					extra_added += 1;
					applied
				});
		}
	}

	if let Some(bounds) = filter_bounds {
		let allowed: BTreeSet<String> = bing_z9_quadkeys_for_bounds(bounds).into_iter().collect();
		selected.retain(|qk, _| allowed.contains(qk));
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
	let mut total_z12: u64 = 0;
	let mut total_row_bands: u64 = 0;
	for (qk, &mask) in &selected {
		total_z12 += u64::from(mask.count_ones());
		for ry in 0..8u32 {
			if ((mask >> (ry * 8)) & 0xFF) != 0 {
				total_row_bands += 1;
			}
		}
		let write_res = if full_quadkeys {
			writeln!(writer, "{qk}")
		} else {
			writeln!(writer, "{qk}\t{mask:016x}")
		};
		if let Err(err) = write_res {
			eprintln!("failed writing {}: {err}", output_path.display());
			return ExitCode::FAILURE;
		}
	}
	if let Err(err) = writer.flush() {
		eprintln!("failed flushing {}: {err}", output_path.display());
		return ExitCode::FAILURE;
	}

	let area_pct = if selected.is_empty() {
		0.0
	} else {
		(total_z12 as f64) * 100.0 / (selected.len() as f64 * 64.0)
	};
	let band_pct = if selected.is_empty() {
		0.0
	} else {
		(total_row_bands as f64) * 100.0 / (selected.len() as f64 * 8.0)
	};
	eprintln!(
		"canopy-plan: meta_available={}, smod_populated(class>={min_smod})={}, extra_added={}, selected_z9={}, selected_z12={} ({area_pct:.1}% area, {band_pct:.1}% row-bands) -> {} in {:.2?}",
		available.len(),
		smod_masks.len(),
		extra_added,
		selected.len(),
		total_z12,
		output_path.display(),
		started.elapsed()
	);
	ExitCode::SUCCESS
}
