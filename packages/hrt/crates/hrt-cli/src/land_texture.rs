// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI entry point for `hrt land-texture`: builds a unified `z0–z11` WebP `land-texture.v1.pmtiles` biome raster.

use std::fs::{self, File};
use std::io::BufWriter;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

use hrt_core::process::peak_rss_kib;
use hrt_pmtiles::{tile_id, Compression, TileType, Writer, WriterOptions};
use hrt_sources::land_texture::{build_land_texture_pyramid, LandTextureConfig, TILE_SIZE};
use rayon::prelude::*;

fn parse_bounds(text: &str) -> Result<[f64; 4], String> {
	let parts: Vec<f64> = text.split(',').filter_map(|p| p.trim().parse::<f64>().ok()).collect();
	if parts.len() != 4 || parts[0] >= parts[2] || parts[1] >= parts[3] {
		return Err(format!("invalid bounds '{text}'; expected west,south,east,north"));
	}
	Ok([parts[0], parts[1], parts[2], parts[3]])
}

/// Runs `hrt land-texture <bounds> <output.pmtiles> [worldcover=<dir>] [canopy=<dir>] [cache=<dir>] [quality=<1..100>]
/// [min-zoom=<0..11>] [max-zoom=<0..11>]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.len() < 2 {
		eprintln!(
			"usage: hrt land-texture <west,south,east,north> <output.pmtiles> [worldcover=<dir>] [canopy=<dir>] [cache=<dir>] [quality=<1..100>] [min-zoom=<0..11>] [max-zoom=<0..11>]"
		);
		return ExitCode::FAILURE;
	}

	let bounds = match parse_bounds(&args[0]) {
		Ok(b) => b,
		Err(msg) => {
			eprintln!("{msg}");
			return ExitCode::FAILURE;
		}
	};
	let output = PathBuf::from(&args[1]);
	let mut worldcover_dir: Option<PathBuf> = None;
	let mut canopy_dir: Option<PathBuf> = None;
	let mut cache_dir = output
		.parent()
		.unwrap_or_else(|| std::path::Path::new("."))
		.join("land-texture-cache");
	let mut quality: f32 = 84.0;
	let mut min_zoom: u8 = 0;
	let mut max_zoom: u8 = 11;

	for option in &args[2..] {
		if let Some(val) = option.strip_prefix("worldcover=") {
			worldcover_dir = Some(PathBuf::from(val));
		} else if let Some(val) = option.strip_prefix("canopy=") {
			canopy_dir = Some(PathBuf::from(val));
		} else if let Some(val) = option.strip_prefix("cache=") {
			cache_dir = PathBuf::from(val);
		} else if let Some(val) = option.strip_prefix("quality=") {
			match val.parse::<f32>() {
				Ok(q) if (1.0..=100.0).contains(&q) => quality = q,
				_ => {
					eprintln!("quality must be 1..100, got {val}");
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(val) = option.strip_prefix("min-zoom=") {
			match val.parse::<u8>() {
				Ok(z) if z <= 12 => min_zoom = z,
				_ => {
					eprintln!("min-zoom must be 0..12, got {val}");
					return ExitCode::FAILURE;
				}
			}
		} else if let Some(val) = option.strip_prefix("max-zoom=") {
			match val.parse::<u8>() {
				Ok(z) if z <= 12 => max_zoom = z,
				_ => {
					eprintln!("max-zoom must be 0..12, got {val}");
					return ExitCode::FAILURE;
				}
			}
		} else {
			eprintln!("unrecognized option: {option}");
			return ExitCode::FAILURE;
		}
	}

	if min_zoom > max_zoom {
		eprintln!("min-zoom ({min_zoom}) must not exceed max-zoom ({max_zoom})");
		return ExitCode::FAILURE;
	}

	let started = Instant::now();
	let config = LandTextureConfig {
		bounds,
		min_zoom,
		max_zoom,
		worldcover_dir,
		canopy_dir,
		cache_dir,
	};

	let (tiles, stats) = match build_land_texture_pyramid(&config) {
		Ok(result) => result,
		Err(err) => {
			eprintln!("land-texture synthesis failed: {err}");
			return ExitCode::FAILURE;
		}
	};

	// Encode all tiles to lossy WebP in parallel, then sort by Hilbert PMTiles tile_id.
	let mut encoded: Vec<(u64, u8, Vec<u8>)> = tiles
		.into_par_iter()
		.map(|tile| {
			let id = tile_id(tile.z, tile.x, tile.y);
			let encoder = webp::Encoder::from_rgb(&tile.rgb, TILE_SIZE as u32, TILE_SIZE as u32);
			let bytes = encoder.encode(quality).to_vec();
			(id, tile.z, bytes)
		})
		.collect();
	encoded.sort_unstable_by_key(|(id, _, _)| *id);

	if let Some(parent) = output.parent() {
		if let Err(err) = fs::create_dir_all(parent) {
			eprintln!("failed creating output directory: {err}");
			return ExitCode::FAILURE;
		}
	}

	let scratch = match tempfile::tempfile() {
		Ok(f) => f,
		Err(err) => {
			eprintln!("failed creating PMTiles scratch file: {err}");
			return ExitCode::FAILURE;
		}
	};
	let center_lon = (bounds[0] + bounds[2]) * 0.5;
	let center_lat = (bounds[1] + bounds[3]) * 0.5;
	let options = WriterOptions {
		tile_type: TileType::Webp,
		tile_compression: Compression::None,
		bounds,
		center: (max_zoom.min(10), center_lon, center_lat),
		zoom_range: Some((min_zoom, max_zoom)),
		dedupe_max_length: 8_192,
	};
	let mut writer = Writer::new(options, scratch);

	let mut z_max_sizes: Vec<usize> = Vec::new();
	let mut all_sizes: Vec<usize> = Vec::with_capacity(encoded.len());
	for (tile_id, z, bytes) in &encoded {
		if let Err(err) = writer.add_tile(*tile_id, bytes) {
			eprintln!("failed adding tile {tile_id}: {err}");
			return ExitCode::FAILURE;
		}
		all_sizes.push(bytes.len());
		if *z == max_zoom {
			z_max_sizes.push(bytes.len());
		}
	}

	let metadata = serde_json::json!({
		"name": "land-texture.v1",
		"description": "Mailwoman unified z0-z11 albedo-only biome raster (ESA WorldCover 10m + Canopy Height + NASA Blue Marble NG + Copernicus DEM GLO-30 slope hue)",
		"format": "webp",
		"type": "baselayer",
		"attribution": "ESA WorldCover 10m (CC BY 4.0); Meta/WRI CHM (CC BY 4.0); Copernicus DEM GLO-30; NASA Blue Marble NG",
	});
	let metadata_bytes = serde_json::to_vec(&metadata).expect("valid JSON metadata");

	let out_file = match File::create(&output) {
		Ok(f) => f,
		Err(err) => {
			eprintln!("failed creating {}: {err}", output.display());
			return ExitCode::FAILURE;
		}
	};
	let mut out_writer = BufWriter::new(out_file);
	let summary = match writer.finish(&metadata_bytes, &mut out_writer) {
		Ok(s) => s,
		Err(err) => {
			eprintln!("failed writing PMTiles archive: {err}");
			return ExitCode::FAILURE;
		}
	};

	all_sizes.sort_unstable();
	z_max_sizes.sort_unstable();
	let pct = |sorted: &[usize], p: f64| -> f64 {
		if sorted.is_empty() {
			return 0.0;
		}
		let idx = ((sorted.len() - 1) as f64 * p).round() as usize;
		sorted[idx] as f64 / 1024.0
	};
	let avg_kb = if all_sizes.is_empty() {
		0.0
	} else {
		all_sizes.iter().sum::<usize>() as f64 / all_sizes.len() as f64 / 1024.0
	};

	eprintln!(
		"wrote {} ({} bytes, {:.2} s): tiles={} (z{}: {}/{}, skipped_ocean={}), avg={:.2} KB, z{} p50={:.2} KB p95={:.2} KB max={:.2} KB, OKLab L=[{:.3}, {:.3}]",
		output.display(),
		summary.archive_length,
		started.elapsed().as_secs_f64(),
		stats.total_emitted_tiles,
		max_zoom,
		stats.emitted_z_max_tiles,
		stats.total_z_max_candidates,
		stats.skipped_ocean_tiles,
		avg_kb,
		max_zoom,
		pct(&z_max_sizes, 0.50),
		pct(&z_max_sizes, 0.95),
		pct(&z_max_sizes, 1.00),
		stats.min_oklab_l,
		stats.max_oklab_l,
	);
	if let Some(rss_kib) = peak_rss_kib() {
		eprintln!("peak rss: {rss_kib} KiB");
	}
	ExitCode::SUCCESS
}
