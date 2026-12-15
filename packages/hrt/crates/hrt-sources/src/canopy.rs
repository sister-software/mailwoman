// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Meta/WRI 1 m Global Canopy Height Model (CHM) treetop detection, streaming strip-band extraction, height-adaptive
//! non-maximum suppression, Bing z9 quadkey resolution, and GeoParquet export (`treetops.parquet` +
//! `chm_coverage.parquet`).

use std::collections::{BTreeSet, HashMap};
use std::fs::File;
use std::io::{self, Cursor};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use arrow_array::builder::{BinaryBuilder, Float64Builder, StringBuilder};
use arrow_array::{ArrayRef, RecordBatch, StructArray};
use arrow_schema::{DataType, Field, Fields, Schema};
use parquet::arrow::ArrowWriter;
use parquet::basic::Compression;
use parquet::file::properties::WriterProperties;

use crate::geotiff::{for_each_strip_band, parse_header, Crs, GeoTiffHeader, RasterWindow};
use crate::http_cache::{fetch_range_bytes, fetch_to_cache};
use crate::wkb::{encode_wkb_point, encode_wkb_polygon};

/// Public anonymous S3 root for the Meta/WRI 1 m Global Canopy Height Model (`CC BY 4.0`).
pub const META_CHM_S3_BASE_URL: &str =
	"https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float";

/// Upper bound on height-adaptive NMS spacing in meters.
pub const MAX_ADAPTIVE_SPACING_METERS: f64 = 12.0;
/// Maximum canopy crown diameter in meters (accommodating mature coalescing forest giants).
const MAX_CROWN_DIAMETER_METERS: f64 = 18.0;
/// Maximum rows per Arrow `RecordBatch` when writing GeoParquet treetops.
const PARQUET_BATCH_ROWS: usize = 65_536;
/// Target peak working memory per streaming band (1 u8 raw + 1 f32 smoothed = 5 bytes/px).
const MAX_BAND_WORKING_BYTES: usize = 160 << 20;
/// Prefix byte size fetched in one HTTP `Range` request to parse a Meta/WRI BigTIFF header and its 65,536 strip
/// offsets/counts (~1.05 MB on `65536x65536` row-striped COGs).
const REMOTE_BIGTIFF_HEADER_BYTES: u64 = 1_200_000;
const METERS_PER_DEGREE_LAT: f64 = 111_320.0;

/// One detected individual tree crown peak from a canopy-height raster.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Treetop {
	pub lon: f64,
	pub lat: f64,
	pub height: f64,
	pub crown_diameter: f64,
}

/// Result of streaming treetop extraction from a single CHM GeoTIFF.
#[derive(Clone, Debug)]
pub struct ExtractedCanopy {
	pub treetops: Vec<Treetop>,
	pub covered: Option<[f64; 4]>,
	pub width: u32,
	pub height: u32,
	pub meters_per_pixel: f64,
}

type GeoNmsGrid = HashMap<(i64, i64), Vec<(f64, f64, f64)>>;

/// Exact WGS84 footprint of a processed CHM raster or clipped region, emitted into `chm_coverage.parquet` so the
/// client suppresses procedural scatter inside covered areas (including 0-tree clearings).
#[derive(Clone, Debug, PartialEq)]
pub struct ChmCoverageFootprint {
	pub quadkey: String,
	/// `[west, south, east, north]` in WGS84 degrees.
	pub bbox: [f64; 4],
}

/// Height-adaptive minimum separation in meters: preserves 4 m urban street-tree spacing while letting 25–40 m
/// forest crowns separate naturally at 7.5–12 m.
#[inline]
pub fn adaptive_spacing_meters(height: f64, base_min_spacing_m: f64) -> f64 {
	let floor = base_min_spacing_m.clamp(1.0, MAX_ADAPTIVE_SPACING_METERS);
	(height * 0.30).clamp(floor, MAX_ADAPTIVE_SPACING_METERS)
}

/// Separable 5-tap Gaussian smoothing (`[1, 4, 6, 4, 1] / 16`, sigma ~ 1.0 px) in `f32` to break flat integer `u8`
/// canopy plateaus and eliminate NW-corner peak bias, skipping all-zero rows untouched by any valid canopy pixel.
fn smooth_canopy_f32(window: &RasterWindow, row_nonzero: &[bool]) -> Vec<f32> {
	let w = window.width;
	let h = window.height;
	let len = w * h;
	let mut horiz = vec![0.0f32; len];
	let mut out = vec![0.0f32; len];

	let sample = |x: usize, y: usize| -> f32 {
		let v = window.get(x, y);
		if v >= 150 {
			0.0
		} else {
			f32::from(v)
		}
	};

	for (y, &active) in row_nonzero.iter().enumerate().take(h) {
		if !active {
			continue;
		}
		let row = y * w;
		for x in 0..w {
			let xm2 = x.saturating_sub(2);
			let xm1 = x.saturating_sub(1);
			let xp1 = (x + 1).min(w - 1);
			let xp2 = (x + 2).min(w - 1);
			let s = sample(xm2, y) + 4.0 * sample(xm1, y) + 6.0 * sample(x, y) + 4.0 * sample(xp1, y) + sample(xp2, y);
			horiz[row + x] = s * (1.0 / 16.0);
		}
	}

	for y in 0..h {
		let y_lo = y.saturating_sub(2);
		let y_hi = (y + 2).min(h - 1);
		if !(y_lo..=y_hi).any(|ry| row_nonzero[ry]) {
			continue;
		}
		let ym2 = y.saturating_sub(2) * w;
		let ym1 = y.saturating_sub(1) * w;
		let y0 = y * w;
		let yp1 = (y + 1).min(h - 1) * w;
		let yp2 = (y + 2).min(h - 1) * w;
		for x in 0..w {
			let s = horiz[ym2 + x] + 4.0 * horiz[ym1 + x] + 6.0 * horiz[y0 + x] + 4.0 * horiz[yp1 + x] + horiz[yp2 + x];
			out[y0 + x] = s * (1.0 / 16.0);
		}
	}
	out
}

/// Detects local canopy maxima inside a raster window, restricting emitted peaks to global pixel rectangle
/// `[core_x0, core_x1) x [core_y0, core_y1)` and partitioning results into NMS-safe interior trees vs border trees
/// within `border_px` of any core edge.
#[allow(clippy::too_many_arguments)]
fn extract_treetops_in_box_partitioned(
	window: &RasterWindow,
	min_height: u8,
	min_spacing_m: f64,
	core_x0: u32,
	core_x1: u32,
	core_y0: u32,
	core_y1: u32,
	border_px: u32,
	interior: &mut Vec<Treetop>,
	border: &mut Vec<Treetop>,
) {
	let w = window.width;
	let h = window.height;
	if w < 3 || h < 3 || core_x0 >= core_x1 || core_y0 >= core_y1 {
		return;
	}
	let m_per_px = window.meters_per_pixel().max(0.1);
	let min_height = min_height.max(1);
	let mut row_nonzero = vec![false; h];
	let mut any_valid = false;
	for (y, flag) in row_nonzero.iter_mut().enumerate() {
		let slice = &window.pixels[y * w..(y + 1) * w];
		if slice.iter().any(|&v| v > 0 && v < 150) {
			*flag = true;
			any_valid = true;
		}
	}
	if !any_valid {
		return;
	}
	let smoothed = smooth_canopy_f32(window, &row_nonzero);

	// Step 1: collect all 3x3 smoothed local maxima over valid raw canopy pixels.
	let mut candidates: Vec<(f32, u8, usize, usize)> = Vec::new();
	for (y, &active) in row_nonzero.iter().enumerate().take(h - 1).skip(1) {
		if !active {
			continue;
		}
		let row = y * w;
		for x in 1..w - 1 {
			let raw = window.get(x, y);
			if raw < min_height || raw >= 150 {
				continue;
			}
			let sv = smoothed[row + x];
			let mut is_max = true;
			'nbr: for dy in -1i32..=1 {
				let nrow = ((y as i32 + dy) as usize) * w;
				for dx in -1i32..=1 {
					if dx == 0 && dy == 0 {
						continue;
					}
					let nx = (x as i32 + dx) as usize;
					let nsv = smoothed[nrow + nx];
					if nsv > sv {
						is_max = false;
						break 'nbr;
					}
				}
			}
			if is_max {
				candidates.push((sv, raw, x, y));
			}
		}
	}

	// Taller, more prominent crowns claim space first; deterministic tie-breaking by pixel position.
	candidates.sort_unstable_by(|a, b| {
		b.0.total_cmp(&a.0)
			.then_with(|| b.1.cmp(&a.1))
			.then_with(|| a.3.cmp(&b.3))
			.then_with(|| a.2.cmp(&b.2))
	});

	// Step 2: height-adaptive greedy NMS using a uniform spatial grid sized to the max possible radius.
	let max_spacing_m = adaptive_spacing_meters(150.0, min_spacing_m);
	let cell_px = (max_spacing_m / m_per_px).ceil().max(1.0) as usize;
	let grid_w = w.div_ceil(cell_px);
	let grid_h = h.div_ceil(cell_px);
	let mut grid: Vec<Vec<(usize, usize, f64)>> = vec![Vec::new(); grid_w * grid_h];

	let max_crown_px = ((MAX_CROWN_DIAMETER_METERS * 0.5) / m_per_px).ceil() as usize;
	let inner_x0 = core_x0.saturating_add(border_px);
	let inner_x1 = core_x1.saturating_sub(border_px);
	let inner_y0 = core_y0.saturating_add(border_px);
	let inner_y1 = core_y1.saturating_sub(border_px);

	for (_, height_u8, x, y) in candidates {
		let gx = x / cell_px;
		let gy = y / cell_px;
		let ny0 = gy.saturating_sub(1);
		let ny1 = (gy + 1).min(grid_h - 1);
		let nx0 = gx.saturating_sub(1);
		let nx1 = (gx + 1).min(grid_w - 1);
		let mut too_close = false;
		'check: for ny in ny0..=ny1 {
			for nx in nx0..=nx1 {
				for &(ox, oy, spacing_px_sq) in &grid[ny * grid_w + nx] {
					let dx = x as f64 - ox as f64;
					let dy = y as f64 - oy as f64;
					if dx * dx + dy * dy < spacing_px_sq {
						too_close = true;
						break 'check;
					}
				}
			}
		}
		if too_close {
			continue;
		}

		let height = f64::from(height_u8);
		let spacing_px = (adaptive_spacing_meters(height, min_spacing_m) / m_per_px).max(1.0);
		grid[gy * grid_w + gx].push((x, y, spacing_px * spacing_px));

		let global_x = window.x0 + x as u32;
		let global_y = window.y0 + y as u32;
		if global_x < core_x0 || global_x >= core_x1 || global_y < core_y0 || global_y >= core_y1 {
			continue;
		}

		let half_threshold = (height * 0.5).max(2.0);
		let mut radius_sum = 0.0;
		const DIRS: [(i32, i32, f64); 8] = [
			(1, 0, 1.0),
			(-1, 0, 1.0),
			(0, 1, 1.0),
			(0, -1, 1.0),
			(1, 1, std::f64::consts::SQRT_2),
			(-1, 1, std::f64::consts::SQRT_2),
			(1, -1, std::f64::consts::SQRT_2),
			(-1, -1, std::f64::consts::SQRT_2),
		];
		for (dx, dy, step_scale) in DIRS {
			let mut step = 1usize;
			while step <= max_crown_px {
				let nx = x as i32 + dx * step as i32;
				let ny = y as i32 + dy * step as i32;
				if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
					break;
				}
				let nv = window.get(nx as usize, ny as usize);
				if nv >= 150 || f64::from(nv) < half_threshold {
					break;
				}
				step += 1;
			}
			radius_sum += (step as f64 * step_scale * m_per_px).min(MAX_CROWN_DIAMETER_METERS * 0.5);
		}
		let measured_diameter = (radius_sum / DIRS.len() as f64) * 2.0;
		let allometric_diameter = (height * 0.55).clamp(3.0, MAX_CROWN_DIAMETER_METERS);
		let crown_diameter = ((measured_diameter + allometric_diameter) * 0.5).clamp(3.0, MAX_CROWN_DIAMETER_METERS);

		let (lon, lat) = window.pixel_center_lon_lat(x, y);
		let tree = Treetop {
			lon,
			lat,
			height,
			crown_diameter: (crown_diameter * 10.0).round() / 10.0,
		};
		let is_interior = border_px == 0
			|| (global_x >= inner_x0 && global_x < inner_x1 && global_y >= inner_y0 && global_y < inner_y1);
		if is_interior {
			interior.push(tree);
		} else {
			border.push(tree);
		}
	}
}

/// Detects individual tree crown peaks from a 1 m canopy-height window using 5x5 Gaussian plateau smoothing and
/// height-adaptive NMS spacing (`clamp(height * 0.30, min_spacing_m, 12.0)`).
pub fn extract_treetops(window: &RasterWindow, min_height: u8, min_spacing_m: f64) -> Vec<Treetop> {
	let x0 = window.x0;
	let x1 = x0.saturating_add(window.width as u32);
	let y0 = window.y0;
	let y1 = y0.saturating_add(window.height as u32);
	let mut out = Vec::new();
	let mut border = Vec::new();
	extract_treetops_in_box_partitioned(
		window,
		min_height,
		min_spacing_m,
		x0,
		x1,
		y0,
		y1,
		0,
		&mut out,
		&mut border,
	);
	out
}

/// Deduplicates treetops across strip-band or quadkey borders using a uniform geographic spatial grid with
/// height-adaptive NMS spacing, keeping taller peaks first.
pub fn dedupe_treetops(mut treetops: Vec<Treetop>, min_spacing_m: f64) -> Vec<Treetop> {
	if treetops.len() <= 1 {
		return treetops;
	}
	treetops.sort_unstable_by(|a, b| {
		b.height
			.total_cmp(&a.height)
			.then_with(|| b.crown_diameter.total_cmp(&a.crown_diameter))
			.then_with(|| a.lat.total_cmp(&b.lat))
			.then_with(|| a.lon.total_cmp(&b.lon))
	});

	let max_spacing_m = adaptive_spacing_meters(150.0, min_spacing_m);
	let cell_deg_lat = max_spacing_m / METERS_PER_DEGREE_LAT;
	// Use a conservative longitude cell size valid up to 80 deg latitude.
	let mut grid: GeoNmsGrid = HashMap::new();
	let mut kept = Vec::with_capacity(treetops.len());

	for tree in treetops {
		let cos_lat = tree.lat.to_radians().cos().max(0.05);
		let m_per_deg_lon = METERS_PER_DEGREE_LAT * cos_lat;
		let cell_deg_lon = max_spacing_m / m_per_deg_lon;
		let gx = (tree.lon / cell_deg_lon).floor() as i64;
		let gy = (tree.lat / cell_deg_lat).floor() as i64;

		let mut too_close = false;
		'search: for dy in -1..=1 {
			for dx in -1..=1 {
				if let Some(bucket) = grid.get(&(gx + dx, gy + dy)) {
					for &(ox, oy, spacing_sq) in bucket {
						let d_lon_m = (tree.lon - ox) * m_per_deg_lon;
						let d_lat_m = (tree.lat - oy) * METERS_PER_DEGREE_LAT;
						if d_lon_m * d_lon_m + d_lat_m * d_lat_m < spacing_sq {
							too_close = true;
							break 'search;
						}
					}
				}
			}
		}
		if too_close {
			continue;
		}
		let spacing = adaptive_spacing_meters(tree.height, min_spacing_m);
		grid.entry((gx, gy))
			.or_default()
			.push((tree.lon, tree.lat, spacing * spacing));
		kept.push(tree);
	}
	kept
}

/// Streams a 1 m CHM GeoTIFF in memory-bounded horizontal strip bands (< 256 MB RAM even for 65,536x65,536 Meta
/// quadkeys), returning deduplicated treetops plus the raster's clipped WGS84 footprint.
pub fn extract_treetops_streaming(
	path: &Path,
	bounds: Option<[f64; 4]>,
	min_height: u8,
	min_spacing_m: f64,
) -> io::Result<ExtractedCanopy> {
	let mut file = File::open(path)?;
	let header = parse_header(&mut file)?;
	let (x0, y0, x1, y1) = header.bounds_to_pixel_rect(bounds);
	if x0 >= x1 || y0 >= y1 {
		return Ok(ExtractedCanopy {
			treetops: Vec::new(),
			covered: None,
			width: 0,
			height: 0,
			meters_per_pixel: header.meters_per_pixel_at_rect(0, 0, header.width, header.height),
		});
	}
	let win_w = (x1 - x0) as usize;
	let win_h = y1 - y0;
	let m_per_px = header.meters_per_pixel_at_rect(x0, y0, x1, y1).max(0.1);
	let max_spacing_m = adaptive_spacing_meters(150.0, min_spacing_m);
	let halo_rows = (max_spacing_m / m_per_px).ceil() as u32 + 4;
	// 5 bytes/px (u8 raw + f32 smoothed); keep each band under MAX_BAND_WORKING_BYTES.
	let max_rows_for_ram = (MAX_BAND_WORKING_BYTES / (win_w.max(1) * 5)).saturating_sub((halo_rows * 2) as usize);
	let band_rows = (max_rows_for_ram as u32).clamp(256, 2048);

	let border_px = (max_spacing_m / m_per_px).ceil() as u32 + 2;
	let mut interior_trees = Vec::new();
	let mut border_trees = Vec::new();
	for_each_strip_band(&mut file, bounds, band_rows, halo_rows, |window, core_y0, core_y1| {
		extract_treetops_in_box_partitioned(
			&window,
			min_height,
			min_spacing_m,
			x0,
			x1,
			core_y0,
			core_y1,
			border_px,
			&mut interior_trees,
			&mut border_trees,
		);
		Ok(())
	})?;

	let mut deduped = interior_trees;
	deduped.extend(dedupe_treetops(border_trees, min_spacing_m));
	let full = header.wgs84_bounds();
	let covered = match bounds {
		Some([w, s, e, n]) => {
			let cw = full[0].max(w);
			let cs = full[1].max(s);
			let ce = full[2].min(e);
			let cn = full[3].min(n);
			(cw < ce && cs < cn).then_some([cw, cs, ce, cn])
		}
		None => Some(full),
	};
	Ok(ExtractedCanopy {
		treetops: deduped,
		covered,
		width: win_w as u32,
		height: win_h,
		meters_per_pixel: m_per_px,
	})
}

/// Converts a Slippy/Bing tile `(x, y, zoom)` to its Microsoft Bing quadkey string.
pub fn tile_to_quadkey(x: u32, y: u32, zoom: u8) -> String {
	let mut key = String::with_capacity(usize::from(zoom));
	for i in (1..=zoom).rev() {
		let mask = 1u32 << (i - 1);
		let mut digit = 0u8;
		if (x & mask) != 0 {
			digit += 1;
		}
		if (y & mask) != 0 {
			digit += 2;
		}
		key.push(char::from(b'0' + digit));
	}
	key
}

/// Decodes a Microsoft Bing quadkey string back to `(x, y, zoom)`.
pub fn quadkey_to_tile(quadkey: &str) -> Option<(u32, u32, u8)> {
	if quadkey.is_empty() || quadkey.len() > 24 {
		return None;
	}
	let mut x = 0u32;
	let mut y = 0u32;
	let zoom = quadkey.len() as u8;
	for (idx, b) in quadkey.bytes().enumerate() {
		let bit = 1u32 << (quadkey.len() - 1 - idx);
		match b {
			b'0' => {}
			b'1' => x |= bit,
			b'2' => y |= bit,
			b'3' => {
				x |= bit;
				y |= bit;
			}
			_ => return None,
		}
	}
	Some((x, y, zoom))
}

/// Returns the WGS84 `[west, south, east, north]` bounding box of a Bing quadkey.
pub fn quadkey_bounds_wgs84(quadkey: &str) -> Option<[f64; 4]> {
	let (x, y, zoom) = quadkey_to_tile(quadkey)?;
	let n = f64::from(1u32 << zoom);
	let west = f64::from(x) / n * 360.0 - 180.0;
	let east = f64::from(x + 1) / n * 360.0 - 180.0;
	let tile_y_to_lat = |ty: f64| -> f64 { (std::f64::consts::PI * (1.0 - 2.0 * ty / n)).sinh().atan().to_degrees() };
	let north = tile_y_to_lat(f64::from(y));
	let south = tile_y_to_lat(f64::from(y + 1));
	Some([west, south, east, north])
}

/// Returns all Bing `z9` quadkeys overlapping `[west, south, east, north]` WGS84 degrees.
pub fn bing_z9_quadkeys_for_bounds(bounds: [f64; 4]) -> Vec<String> {
	let [west, south, east, north] = bounds;
	let zoom = 9u8;
	let n = f64::from(1u32 << zoom);
	let lon_to_x = |lon: f64| -> i64 { ((lon + 180.0) / 360.0 * n).floor() as i64 };
	let lat_to_y = |lat: f64| -> i64 {
		let rad = lat.clamp(-85.051_128_779_806_59, 85.051_128_779_806_59).to_radians();
		((1.0 - (rad.tan() + 1.0 / rad.cos()).ln() / std::f64::consts::PI) * 0.5 * n).floor() as i64
	};
	let max_tile = (1i64 << zoom) - 1;
	let tx0 = lon_to_x(west).clamp(0, max_tile) as u32;
	let tx1 = lon_to_x(east - 1e-12).clamp(0, max_tile) as u32;
	let ty0 = lat_to_y(north).clamp(0, max_tile) as u32;
	let ty1 = lat_to_y(south + 1e-12).clamp(0, max_tile) as u32;

	let mut out = Vec::new();
	for ty in ty0..=ty1 {
		for tx in tx0..=tx1 {
			out.push(tile_to_quadkey(tx, ty, zoom));
		}
	}
	out
}

/// Parses the Meta/WRI `tiles.geojson` index into the set of available `z9` quadkey strings.
pub fn parse_meta_chm_tiles_index(path: &Path) -> io::Result<BTreeSet<String>> {
	let file = File::open(path)?;
	let root: serde_json::Value = serde_json::from_reader(io::BufReader::new(file))
		.map_err(|err| io::Error::new(io::ErrorKind::InvalidData, format!("invalid tiles.geojson: {err}")))?;
	let features = root
		.get("features")
		.and_then(|v| v.as_array())
		.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "tiles.geojson missing features array"))?;
	let mut quadkeys = BTreeSet::new();
	for feature in features {
		if let Some(tile) = feature
			.get("properties")
			.and_then(|p| p.get("tile"))
			.and_then(|t| t.as_str())
		{
			quadkeys.insert(tile.to_owned());
		}
	}
	Ok(quadkeys)
}

/// Summary returned by [`fetch_and_extract_chm_region`].
#[derive(Clone, Debug)]
pub struct ChmRegionSummary {
	pub quadkeys: Vec<String>,
	pub treetops: Vec<Treetop>,
	pub footprints: Vec<ChmCoverageFootprint>,
	pub cached_files: Vec<PathBuf>,
}

/// Resolves Meta/WRI 1 m CHM quadkeys overlapping `bounds`, downloads missing GeoTIFFs anonymously into `cache_dir`,
/// streams strip-band treetop extraction, and deduplicates across quadkey borders.
pub fn fetch_and_extract_chm_region(
	bounds: [f64; 4],
	cache_dir: &Path,
	min_height: u8,
	min_spacing_m: f64,
) -> io::Result<ChmRegionSummary> {
	let index_path = fetch_to_cache(
		&format!("{META_CHM_S3_BASE_URL}/tiles.geojson"),
		&cache_dir.join("tiles.geojson"),
	)?;
	let available = parse_meta_chm_tiles_index(&index_path)?;
	let candidates = bing_z9_quadkeys_for_bounds(bounds);
	let matched: Vec<String> = candidates.into_iter().filter(|qk| available.contains(qk)).collect();

	let mut all_trees = Vec::new();
	let mut footprints = Vec::new();
	let mut cached_files = Vec::new();

	for qk in &matched {
		let tif_url = format!("{META_CHM_S3_BASE_URL}/chm/{qk}.tif");
		let tif_path = cache_dir.join("chm").join(format!("{qk}.tif"));
		eprintln!("chm-region: fetching {qk} -> {}", tif_path.display());
		fetch_to_cache(&tif_url, &tif_path)?;
		let extracted = extract_treetops_streaming(&tif_path, Some(bounds), min_height, min_spacing_m)?;
		eprintln!(
			"chm-region: {qk} ({}x{} px, {:.2} m/px) -> {} treetops",
			extracted.width,
			extracted.height,
			extracted.meters_per_pixel,
			extracted.treetops.len()
		);
		all_trees.extend(extracted.treetops);
		if let Some(bbox) = extracted.covered {
			footprints.push(ChmCoverageFootprint {
				quadkey: qk.clone(),
				bbox,
			});
		}
		cached_files.push(tif_path);
	}

	let treetops = dedupe_treetops(all_trees, min_spacing_m);
	Ok(ChmRegionSummary {
		quadkeys: matched,
		treetops,
		footprints,
		cached_files,
	})
}

/// One planned `z9` CHM quadkey paired with an `8x8` bitmask of `z12` sub-tiles to extract (`bit = ry * 8 + cx`,
/// where `ry = 0..8` runs north-to-south and `cx = 0..8` runs west-to-east). `u64::MAX` extracts the full quadkey.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuadkeyPlanEntry {
	pub quadkey: String,
	pub z12_mask: u64,
}

/// Parses one non-comment line from a `canopy-plan` file (`<quadkey>` or `<quadkey>\t<16-hex-z12-mask>`).
pub fn parse_quadkey_plan_line(line: &str) -> io::Result<Option<QuadkeyPlanEntry>> {
	let trimmed = line.trim();
	if trimmed.is_empty() || trimmed.starts_with('#') {
		return Ok(None);
	}
	let mut parts = trimmed.split_whitespace();
	let Some(qk) = parts.next() else {
		return Ok(None);
	};
	let mask = match parts.next() {
		Some(hex) => {
			let cleaned = hex.strip_prefix("0x").or_else(|| hex.strip_prefix("0X")).unwrap_or(hex);
			u64::from_str_radix(cleaned, 16).map_err(|err| {
				io::Error::new(
					io::ErrorKind::InvalidData,
					format!("invalid z12 hex mask '{hex}' for quadkey {qk}: {err}"),
				)
			})?
		}
		None => u64::MAX,
	};
	Ok(Some(QuadkeyPlanEntry {
		quadkey: qk.to_owned(),
		z12_mask: mask,
	}))
}

/// Splits an 8-bit `z12` row bitmask into contiguous `[cx0, cx1)` horizontal column runs.
pub fn mask_horizontal_runs(row_bits: u8) -> Vec<(u32, u32)> {
	let mut runs = Vec::new();
	let mut cx = 0u32;
	while cx < 8 {
		if (row_bits & (1u8 << cx)) == 0 {
			cx += 1;
			continue;
		}
		let start = cx;
		while cx < 8 && (row_bits & (1u8 << cx)) != 0 {
			cx += 1;
		}
		runs.push((start, cx));
	}
	runs
}

/// Computes the WGS84 `[west, south, east, north]` bounding box of `z12` sub-tile rectangle `[sub_x0..sub_x1) x
/// [sub_y0..sub_y1)` inside a Bing `z9` quadkey.
pub fn z12_subtile_bounds_wgs84(quadkey: &str, sub_x0: u32, sub_y0: u32, sub_x1: u32, sub_y1: u32) -> Option<[f64; 4]> {
	let (qx, qy, zoom) = quadkey_to_tile(quadkey)?;
	let sub_zoom = zoom.checked_add(3)?;
	let n = f64::from(1u32 << sub_zoom);
	let x0 = qx * 8 + sub_x0.min(8);
	let x1 = qx * 8 + sub_x1.min(8);
	let y0 = qy * 8 + sub_y0.min(8);
	let y1 = qy * 8 + sub_y1.min(8);
	if x0 >= x1 || y0 >= y1 {
		return None;
	}
	let west = f64::from(x0) / n * 360.0 - 180.0;
	let east = f64::from(x1) / n * 360.0 - 180.0;
	let tile_y_to_lat = |ty: f64| -> f64 { (std::f64::consts::PI * (1.0 - 2.0 * ty / n)).sinh().atan().to_degrees() };
	let north = tile_y_to_lat(f64::from(y0));
	let south = tile_y_to_lat(f64::from(y1));
	Some([west, south, east, north])
}

fn pixel_rect_wgs84_bounds(header: &GeoTiffHeader, x0: u32, y0: u32, x1: u32, y1: u32) -> [f64; 4] {
	let min_x = header.origin_x + f64::from(x0) * header.scale_x;
	let max_x = header.origin_x + f64::from(x1) * header.scale_x;
	let max_y = header.origin_y - f64::from(y0) * header.scale_y;
	let min_y = header.origin_y - f64::from(y1) * header.scale_y;
	match header.crs {
		Crs::Epsg4326 => [min_x, min_y, max_x, max_y],
		Crs::Epsg3857 => {
			let (west, south) = crate::geotiff::epsg3857_to_lon_lat(min_x, min_y);
			let (east, north) = crate::geotiff::epsg3857_to_lon_lat(max_x, max_y);
			[west, south, east, north]
		}
	}
}

fn clip_bbox(bbox: [f64; 4], clip: Option<[f64; 4]>) -> Option<[f64; 4]> {
	let out = match clip {
		Some([w, s, e, n]) => [bbox[0].max(w), bbox[1].max(s), bbox[2].min(e), bbox[3].min(n)],
		None => bbox,
	};
	(out[0] < out[2] && out[1] < out[3]).then_some(out)
}

fn plan_entry_footprints(entry: &QuadkeyPlanEntry, clip_bounds: Option<[f64; 4]>) -> Vec<ChmCoverageFootprint> {
	let mut out = Vec::new();
	if entry.z12_mask == u64::MAX {
		if let Some(bbox) = quadkey_bounds_wgs84(&entry.quadkey).and_then(|b| clip_bbox(b, clip_bounds)) {
			out.push(ChmCoverageFootprint {
				quadkey: entry.quadkey.clone(),
				bbox,
			});
		}
		return out;
	}
	for ry in 0..8u32 {
		let row_bits = ((entry.z12_mask >> (ry * 8)) & 0xFF) as u8;
		for (cx0, cx1) in mask_horizontal_runs(row_bits) {
			if let Some(bbox) =
				z12_subtile_bounds_wgs84(&entry.quadkey, cx0, ry, cx1, ry + 1).and_then(|b| clip_bbox(b, clip_bounds))
			{
				out.push(ChmCoverageFootprint {
					quadkey: entry.quadkey.clone(),
					bbox,
				});
			}
		}
	}
	out
}

struct ExtractedMaskedCanopy {
	treetops: Vec<Treetop>,
	footprints: Vec<ChmCoverageFootprint>,
	bytes_fetched: u64,
	subtiles: u32,
	meters_per_pixel: f64,
}

/// Streams only the `z12` sub-tile row bands set in `z12_mask` directly from a remote row-striped Meta/WRI CHM
/// BigTIFF using HTTP `Range` requests (no full `.tif` download or local disk churn). Returns `Ok(None)` when the
/// remote TIFF cannot be range-streamed (e.g. header exceeds `REMOTE_BIGTIFF_HEADER_BYTES` or tiled layout).
fn try_extract_remote_masked(
	url: &str,
	quadkey: &str,
	z12_mask: u64,
	clip_bounds: Option<[f64; 4]>,
	min_height: u8,
	min_spacing_m: f64,
) -> io::Result<Option<ExtractedMaskedCanopy>> {
	if z12_mask == 0 {
		return Ok(Some(ExtractedMaskedCanopy {
			treetops: Vec::new(),
			footprints: Vec::new(),
			bytes_fetched: 0,
			subtiles: 0,
			meters_per_pixel: 1.0,
		}));
	}

	let hdr_bytes = fetch_range_bytes(url, 0, REMOTE_BIGTIFF_HEADER_BYTES - 1)?;
	let mut bytes_fetched = hdr_bytes.len() as u64;
	let mut cursor = Cursor::new(hdr_bytes.as_slice());
	let header = match parse_header(&mut cursor) {
		Ok(h) if h.is_striped() => h,
		Ok(_) => return Ok(None),
		Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
		Err(err) => return Err(err),
	};

	let (clip_x0, clip_y0, clip_x1, clip_y1) = header.bounds_to_pixel_rect(clip_bounds);
	if clip_x0 >= clip_x1 || clip_y0 >= clip_y1 {
		return Ok(Some(ExtractedMaskedCanopy {
			treetops: Vec::new(),
			footprints: Vec::new(),
			bytes_fetched,
			subtiles: 0,
			meters_per_pixel: header.meters_per_pixel_at_rect(0, 0, header.width, header.height),
		}));
	}

	let m_per_px = header
		.meters_per_pixel_at_rect(clip_x0, clip_y0, clip_x1, clip_y1)
		.max(0.1);
	let max_spacing_m = adaptive_spacing_meters(150.0, min_spacing_m);
	let halo_px = (max_spacing_m / m_per_px).ceil() as u32 + 4;
	let border_px = (max_spacing_m / m_per_px).ceil() as u32 + 2;

	let mut interior_trees = Vec::new();
	let mut border_trees = Vec::new();
	let mut footprints = Vec::new();

	for ry in 0..8u32 {
		let row_bits = ((z12_mask >> (ry * 8)) & 0xFF) as u8;
		if row_bits == 0 {
			continue;
		}
		let band_y0 = ((u64::from(ry) * u64::from(header.height)) / 8) as u32;
		let band_y1 = ((u64::from(ry + 1) * u64::from(header.height)) / 8) as u32;
		let y0 = band_y0.max(clip_y0);
		let y1 = band_y1.min(clip_y1);
		if y0 >= y1 {
			continue;
		}

		let mut core_runs: Vec<(u32, u32)> = Vec::new();
		let mut read_runs: Vec<(u32, u32)> = Vec::new();
		for (cx0, cx1) in mask_horizontal_runs(row_bits) {
			let rx0 = (((u64::from(cx0) * u64::from(header.width)) / 8) as u32).max(clip_x0);
			let rx1 = (((u64::from(cx1) * u64::from(header.width)) / 8) as u32).min(clip_x1);
			if rx0 >= rx1 {
				continue;
			}
			footprints.push(ChmCoverageFootprint {
				quadkey: quadkey.to_owned(),
				bbox: pixel_rect_wgs84_bounds(&header, rx0, y0, rx1, y1),
			});
			core_runs.push((rx0, rx1));
			read_runs.push((
				rx0.saturating_sub(halo_px),
				rx1.saturating_add(halo_px).min(header.width),
			));
		}
		if core_runs.is_empty() {
			continue;
		}

		let max_run_w = read_runs.iter().map(|&(x0, x1)| (x1 - x0) as usize).max().unwrap_or(1);
		let max_rows_for_ram = (MAX_BAND_WORKING_BYTES / (max_run_w * 5)).saturating_sub((halo_px * 2) as usize);
		let step = (max_rows_for_ram as u32).clamp(256, 2048);

		let mut core_y0 = y0;
		while core_y0 < y1 {
			let core_y1 = core_y0.saturating_add(step).min(y1);
			let read_y0 = core_y0.saturating_sub(halo_px);
			let read_y1 = core_y1.saturating_add(halo_px).min(header.height);
			if let Some((byte_start, byte_end)) = header.strip_byte_range(read_y0, read_y1) {
				let range_bytes = fetch_range_bytes(url, byte_start, byte_end)?;
				bytes_fetched = bytes_fetched.saturating_add(range_bytes.len() as u64);
				let windows =
					header.decode_striped_spans_from_slice(&range_bytes, byte_start, read_y0, read_y1, &read_runs)?;
				for (window, &(cx0, cx1)) in windows.iter().zip(&core_runs) {
					extract_treetops_in_box_partitioned(
						window,
						min_height,
						min_spacing_m,
						cx0,
						cx1,
						core_y0,
						core_y1,
						border_px,
						&mut interior_trees,
						&mut border_trees,
					);
				}
			}
			core_y0 = core_y1;
		}
	}

	interior_trees.extend(dedupe_treetops(border_trees, min_spacing_m));
	Ok(Some(ExtractedMaskedCanopy {
		treetops: interior_trees,
		footprints,
		bytes_fetched,
		subtiles: z12_mask.count_ones(),
		meters_per_pixel: m_per_px,
	}))
}

/// Options for memory-bounded, per-quadkey streaming CHM extraction.
#[derive(Clone, Debug)]
pub struct StreamChmOptions {
	/// Optional geographic clip bounds `[west, south, east, north]`.
	pub clip_bounds: Option<[f64; 4]>,
	/// Minimum canopy height in meters (`>= 1`).
	pub min_height: u8,
	/// Base minimum treetop separation in meters.
	pub min_spacing_m: f64,
	/// Number of quadkeys extracted concurrently.
	pub jobs: usize,
	/// Delete each downloaded `.tif` right after its Parquet part is written to bound disk usage.
	pub delete_tifs: bool,
}

/// Summary returned by [`stream_extract_chm_quadkeys`] and [`stream_extract_chm_plan`].
#[derive(Clone, Debug)]
pub struct StreamChmSummary {
	pub quadkeys_total: usize,
	pub quadkeys_skipped_existing: usize,
	pub quadkeys_extracted: usize,
	pub total_treetops: usize,
	pub treetops_dir: PathBuf,
	pub coverage_path: PathBuf,
}

/// Extracts a list of `z9` quadkeys (with optional per-quadkey `8x8` `z12` sub-tile masks) independently into
/// `output_dir/treetops/qk-<quadkey>.parquet` and writes `output_dir/chm_coverage.parquet`, streaming masked tiles
/// over HTTP `Range` requests with crash-safe resume.
pub fn stream_extract_chm_plan(
	entries: &[QuadkeyPlanEntry],
	output_dir: &Path,
	cache_dir: &Path,
	options: &StreamChmOptions,
) -> io::Result<StreamChmSummary> {
	use rayon::prelude::*;
	use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
	use std::sync::Mutex;

	let treetops_dir = output_dir.join("treetops");
	std::fs::create_dir_all(&treetops_dir)?;
	let chm_cache = cache_dir.join("chm");
	std::fs::create_dir_all(&chm_cache)?;

	let skipped = AtomicUsize::new(0);
	let extracted_count = AtomicUsize::new(0);
	let total_trees = AtomicUsize::new(0);
	let total_bytes = AtomicU64::new(0);
	let footprints: Mutex<Vec<ChmCoverageFootprint>> = Mutex::new(Vec::with_capacity(entries.len()));

	let worker = |entry: &QuadkeyPlanEntry| -> io::Result<()> {
		let qk = &entry.quadkey;
		let part_path = treetops_dir.join(format!("qk-{qk}.parquet"));
		if part_path.is_file() && std::fs::metadata(&part_path).map(|m| m.len() > 0).unwrap_or(false) {
			footprints
				.lock()
				.unwrap()
				.extend(plan_entry_footprints(entry, options.clip_bounds));
			skipped.fetch_add(1, Ordering::Relaxed);
			return Ok(());
		}

		let tif_url = format!("{META_CHM_S3_BASE_URL}/chm/{qk}.tif");
		let tif_path = chm_cache.join(format!("{qk}.tif"));

		let (treetops, qk_footprints, desc) = if !tif_path.is_file() && entry.z12_mask != u64::MAX {
			if let Some(masked) = try_extract_remote_masked(
				&tif_url,
				qk,
				entry.z12_mask,
				options.clip_bounds,
				options.min_height,
				options.min_spacing_m,
			)? {
				total_bytes.fetch_add(masked.bytes_fetched, Ordering::Relaxed);
				let mb = masked.bytes_fetched as f64 / (1024.0 * 1024.0);
				let d = format!(
					"{}/64 z12, {:.1} MB range, {:.2} m/px",
					masked.subtiles, mb, masked.meters_per_pixel
				);
				(masked.treetops, masked.footprints, d)
			} else {
				fetch_to_cache(&tif_url, &tif_path)?;
				let extracted = extract_treetops_streaming(
					&tif_path,
					options.clip_bounds,
					options.min_height,
					options.min_spacing_m,
				)?;
				let fps = extracted
					.covered
					.map(|bbox| {
						vec![ChmCoverageFootprint {
							quadkey: qk.clone(),
							bbox,
						}]
					})
					.unwrap_or_default();
				let d = format!(
					"{}x{} px, {:.2} m/px",
					extracted.width, extracted.height, extracted.meters_per_pixel
				);
				if options.delete_tifs {
					let _ = std::fs::remove_file(&tif_path);
				}
				(extracted.treetops, fps, d)
			}
		} else {
			fetch_to_cache(&tif_url, &tif_path)?;
			let extracted = extract_treetops_streaming(
				&tif_path,
				options.clip_bounds,
				options.min_height,
				options.min_spacing_m,
			)?;
			let fps = extracted
				.covered
				.map(|bbox| {
					vec![ChmCoverageFootprint {
						quadkey: qk.clone(),
						bbox,
					}]
				})
				.unwrap_or_default();
			let d = format!(
				"{}x{} px, {:.2} m/px",
				extracted.width, extracted.height, extracted.meters_per_pixel
			);
			if options.delete_tifs {
				let _ = std::fs::remove_file(&tif_path);
			}
			(extracted.treetops, fps, d)
		};

		let tmp_part = treetops_dir.join(format!(".qk-{qk}.parquet.tmp"));
		write_treetops_parquet(&tmp_part, &treetops)?;
		std::fs::rename(&tmp_part, &part_path)?;

		let n_trees = treetops.len();
		total_trees.fetch_add(n_trees, Ordering::Relaxed);
		let done = extracted_count.fetch_add(1, Ordering::Relaxed) + 1;
		eprintln!(
			"chm-stream [{done}/{}]: {qk} ({desc}) -> {n_trees} treetops",
			entries.len(),
		);
		if !qk_footprints.is_empty() {
			footprints.lock().unwrap().extend(qk_footprints);
		}
		Ok(())
	};

	let jobs = options.jobs.max(1);
	if jobs == 1 {
		for entry in entries {
			worker(entry)?;
		}
	} else {
		let pool = rayon::ThreadPoolBuilder::new()
			.num_threads(jobs)
			.build()
			.map_err(io::Error::other)?;
		pool.install(|| entries.par_iter().try_for_each(worker))?;
	}

	let mut fps = footprints.into_inner().unwrap();
	fps.sort_unstable_by(|a, b| {
		a.quadkey
			.cmp(&b.quadkey)
			.then_with(|| a.bbox[0].total_cmp(&b.bbox[0]))
			.then_with(|| a.bbox[1].total_cmp(&b.bbox[1]))
	});
	let coverage_path = output_dir.join("chm_coverage.parquet");
	let tmp_cov = output_dir.join(".chm_coverage.parquet.tmp");
	write_coverage_parquet(&tmp_cov, &fps)?;
	std::fs::rename(&tmp_cov, &coverage_path)?;

	let fetched_gb = total_bytes.load(Ordering::Relaxed) as f64 / (1024.0 * 1024.0 * 1024.0);
	if fetched_gb > 0.0 {
		eprintln!("chm-stream: fetched {fetched_gb:.2} GiB total over HTTP Range");
	}

	Ok(StreamChmSummary {
		quadkeys_total: entries.len(),
		quadkeys_skipped_existing: skipped.load(Ordering::Relaxed),
		quadkeys_extracted: extracted_count.load(Ordering::Relaxed),
		total_treetops: total_trees.load(Ordering::Relaxed),
		treetops_dir,
		coverage_path,
	})
}

/// Extracts each Meta/WRI 1 m CHM quadkey independently into `output_dir/treetops/qk-<quadkey>.parquet` and writes
/// `output_dir/chm_coverage.parquet`, bounding peak RSS below 512 MB per worker and supporting crash-safe resume.
pub fn stream_extract_chm_quadkeys(
	quadkeys: &[String],
	output_dir: &Path,
	cache_dir: &Path,
	options: &StreamChmOptions,
) -> io::Result<StreamChmSummary> {
	let entries: Vec<QuadkeyPlanEntry> = quadkeys
		.iter()
		.map(|qk| QuadkeyPlanEntry {
			quadkey: qk.clone(),
			z12_mask: u64::MAX,
		})
		.collect();
	stream_extract_chm_plan(&entries, output_dir, cache_dir, options)
}

fn bbox_fields() -> Fields {
	Fields::from(vec![
		Field::new("xmin", DataType::Float64, false),
		Field::new("ymin", DataType::Float64, false),
		Field::new("xmax", DataType::Float64, false),
		Field::new("ymax", DataType::Float64, false),
	])
}

fn build_bbox_array(boxes: &[[f64; 4]]) -> ArrayRef {
	let mut xmin = Float64Builder::with_capacity(boxes.len());
	let mut ymin = Float64Builder::with_capacity(boxes.len());
	let mut xmax = Float64Builder::with_capacity(boxes.len());
	let mut ymax = Float64Builder::with_capacity(boxes.len());
	for b in boxes {
		xmin.append_value(b[0]);
		ymin.append_value(b[1]);
		xmax.append_value(b[2]);
		ymax.append_value(b[3]);
	}
	let cols: Vec<ArrayRef> = vec![
		Arc::new(xmin.finish()),
		Arc::new(ymin.finish()),
		Arc::new(xmax.finish()),
		Arc::new(ymax.finish()),
	];
	Arc::new(StructArray::new(bbox_fields(), cols, None))
}

/// Writes detected treetops to a ZSTD-compressed GeoParquet file readable by `hrt-sources::overture::read`.
pub fn write_treetops_parquet(path: &Path, treetops: &[Treetop]) -> io::Result<()> {
	let schema = Arc::new(Schema::new(vec![
		Field::new("geometry", DataType::Binary, false),
		Field::new("height", DataType::Float64, false),
		Field::new("crown_diameter", DataType::Float64, false),
		Field::new("bbox", DataType::Struct(bbox_fields()), false),
	]));

	let props = WriterProperties::builder()
		.set_compression(Compression::ZSTD(Default::default()))
		.build();
	let file = File::create(path)?;
	let mut writer = ArrowWriter::try_new(file, schema.clone(), Some(props)).map_err(io::Error::other)?;

	if treetops.is_empty() {
		let batch = RecordBatch::new_empty(schema);
		writer.write(&batch).map_err(io::Error::other)?;
	} else {
		for chunk in treetops.chunks(PARQUET_BATCH_ROWS) {
			let mut geom = BinaryBuilder::with_capacity(chunk.len(), chunk.len() * 21);
			let mut height = Float64Builder::with_capacity(chunk.len());
			let mut crown = Float64Builder::with_capacity(chunk.len());
			let mut boxes = Vec::with_capacity(chunk.len());
			for tree in chunk {
				geom.append_value(encode_wkb_point(tree.lon, tree.lat));
				height.append_value(tree.height);
				crown.append_value(tree.crown_diameter);
				boxes.push([tree.lon, tree.lat, tree.lon, tree.lat]);
			}
			let batch = RecordBatch::try_new(
				schema.clone(),
				vec![
					Arc::new(geom.finish()),
					Arc::new(height.finish()),
					Arc::new(crown.finish()),
					build_bbox_array(&boxes),
				],
			)
			.map_err(io::Error::other)?;
			writer.write(&batch).map_err(io::Error::other)?;
		}
	}
	writer.close().map_err(io::Error::other)?;
	Ok(())
}

/// Writes CHM coverage footprint polygons to a ZSTD-compressed GeoParquet file readable by `hrt-sources::overture::read`.
pub fn write_coverage_parquet(path: &Path, footprints: &[ChmCoverageFootprint]) -> io::Result<()> {
	let schema = Arc::new(Schema::new(vec![
		Field::new("geometry", DataType::Binary, false),
		Field::new("quadkey", DataType::Utf8, false),
		Field::new("bbox", DataType::Struct(bbox_fields()), false),
	]));
	let props = WriterProperties::builder()
		.set_compression(Compression::ZSTD(Default::default()))
		.build();
	let file = File::create(path)?;
	let mut writer = ArrowWriter::try_new(file, schema.clone(), Some(props)).map_err(io::Error::other)?;

	if footprints.is_empty() {
		let batch = RecordBatch::new_empty(schema);
		writer.write(&batch).map_err(io::Error::other)?;
		writer.close().map_err(io::Error::other)?;
		return Ok(());
	}

	let mut geom = BinaryBuilder::with_capacity(footprints.len(), footprints.len() * 93);
	let mut quadkey = StringBuilder::with_capacity(footprints.len(), footprints.len() * 10);
	let mut boxes = Vec::with_capacity(footprints.len());
	for fp in footprints {
		let [w, s, e, n] = fp.bbox;
		let ring = vec![[w, s], [e, s], [e, n], [w, n], [w, s]];
		geom.append_value(encode_wkb_polygon(&[ring]));
		quadkey.append_value(&fp.quadkey);
		boxes.push(fp.bbox);
	}
	let batch = RecordBatch::try_new(
		schema,
		vec![
			Arc::new(geom.finish()),
			Arc::new(quadkey.finish()),
			build_bbox_array(&boxes),
		],
	)
	.map_err(io::Error::other)?;
	writer.write(&batch).map_err(io::Error::other)?;
	writer.close().map_err(io::Error::other)?;
	Ok(())
}

#[cfg(test)]
mod tests {
	use crate::geotiff::Crs;
	use crate::overture;

	use super::*;

	#[test]
	fn gaussian_smoothing_centers_flat_integer_plateau_instead_of_nw_corner() {
		let w = 21usize;
		let h = 21usize;
		let mut pixels = vec![0u8; w * h];
		// Flat 5x5 plateau of height 22 centered at (10, 10) surrounded by a 16 m skirt.
		for y in 7..=13 {
			for x in 7..=13 {
				pixels[y * w + x] = if (8..=12).contains(&x) && (8..=12).contains(&y) {
					22
				} else {
					16
				};
			}
		}
		let window = RasterWindow::new(w, h, 0, 0, Crs::Epsg3857, 1.0, 1.0, 0.0, 100.0, pixels);
		let trees = extract_treetops(&window, 3, 4.0);
		assert_eq!(trees.len(), 1);
		let (expected_lon, expected_lat) = window.pixel_center_lon_lat(10, 10);
		assert!((trees[0].lon - expected_lon).abs() < 1e-7);
		assert!((trees[0].lat - expected_lat).abs() < 1e-7);
		assert_eq!(trees[0].height, 22.0);
	}

	#[test]
	fn adaptive_spacing_separates_tall_canopy_more_widely_than_street_trees() {
		assert!((adaptive_spacing_meters(8.0, 4.0) - 4.0).abs() < 1e-9);
		assert!((adaptive_spacing_meters(30.0, 4.0) - 9.0).abs() < 1e-9);
		assert!((adaptive_spacing_meters(50.0, 4.0) - 12.0).abs() < 1e-9);
	}

	#[test]
	fn bing_z9_quadkey_resolves_prospect_park_and_coverage_parquet_round_trips() {
		let qks = bing_z9_quadkeys_for_bounds([-73.98, 40.65, -73.95, 40.68]);
		assert_eq!(qks, vec!["032010110"]);
		assert_eq!(quadkey_to_tile("032010110"), Some((150, 192, 9)));
		let bbox = quadkey_bounds_wgs84("032010110").unwrap();
		assert!(bbox[0] < -73.98 && bbox[2] > -73.95 && bbox[1] < 40.65 && bbox[3] > 40.68);

		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("chm_coverage.parquet");
		write_coverage_parquet(
			&path,
			&[ChmCoverageFootprint {
				quadkey: "032010110".into(),
				bbox: [-74.06, 40.62, -73.92, 40.76],
			}],
		)
		.unwrap();
		let read_back = std::sync::Mutex::new(Vec::new());
		overture::read(&path, None, |rec| read_back.lock().unwrap().push(rec)).unwrap();
		let read_back = read_back.into_inner().unwrap();
		assert_eq!(read_back.len(), 1);
		assert_eq!(read_back[0].tags.get("quadkey"), Some("032010110"));
	}

	#[test]
	fn parses_quadkey_plan_lines_and_splits_horizontal_z12_runs() {
		assert_eq!(
			parse_quadkey_plan_line("032010110").unwrap(),
			Some(QuadkeyPlanEntry {
				quadkey: "032010110".into(),
				z12_mask: u64::MAX,
			})
		);
		assert_eq!(
			parse_quadkey_plan_line("032010110\t00000000000000d3").unwrap(),
			Some(QuadkeyPlanEntry {
				quadkey: "032010110".into(),
				z12_mask: 0xd3,
			})
		);
		assert_eq!(parse_quadkey_plan_line("   # comment ").unwrap(), None);
		assert_eq!(mask_horizontal_runs(0b1101_0011), vec![(0, 2), (4, 5), (6, 8)]);
		assert_eq!(mask_horizontal_runs(0), Vec::<(u32, u32)>::new());

		let full = quadkey_bounds_wgs84("032010110").unwrap();
		let span = z12_subtile_bounds_wgs84("032010110", 0, 0, 8, 8).unwrap();
		for i in 0..4 {
			assert!((full[i] - span[i]).abs() < 1e-9);
		}
	}

	#[test]
	fn partitioned_band_extraction_matches_single_window_extraction() {
		let w = 64usize;
		let h = 64usize;
		let mut pixels = vec![0u8; w * h];
		for &(px, py, ht) in &[(12usize, 12usize, 18u8), (30, 31, 24), (32, 34, 16), (48, 50, 20)] {
			for dy in -2i32..=2 {
				for dx in -2i32..=2 {
					let x = (px as i32 + dx) as usize;
					let y = (py as i32 + dy) as usize;
					let falloff = (dx.abs() + dy.abs()) as u8 * 2;
					pixels[y * w + x] = pixels[y * w + x].max(ht.saturating_sub(falloff));
				}
			}
		}
		let full_win = RasterWindow::new(w, h, 0, 0, Crs::Epsg3857, 1.0, 1.0, 0.0, 100.0, pixels.clone());
		let expected = extract_treetops(&full_win, 3, 4.0);

		let mut interior = Vec::new();
		let mut border = Vec::new();
		// Split vertically at row 32 with a 16 px halo and 14 px border zone.
		let top_win = RasterWindow::new(
			w,
			48,
			0,
			0,
			Crs::Epsg3857,
			1.0,
			1.0,
			0.0,
			100.0,
			pixels[0..48 * w].to_vec(),
		);
		let bot_win = RasterWindow::new(
			w,
			48,
			0,
			16,
			Crs::Epsg3857,
			1.0,
			1.0,
			0.0,
			100.0,
			pixels[16 * w..64 * w].to_vec(),
		);
		extract_treetops_in_box_partitioned(&top_win, 3, 4.0, 0, 64, 0, 32, 14, &mut interior, &mut border);
		extract_treetops_in_box_partitioned(&bot_win, 3, 4.0, 0, 64, 32, 64, 14, &mut interior, &mut border);
		interior.extend(dedupe_treetops(border, 4.0));
		assert_eq!(interior.len(), expected.len());
	}
}
