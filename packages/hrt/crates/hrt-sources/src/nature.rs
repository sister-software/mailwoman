// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Extraction of vector nature inputs from GeoTIFF rasters into GeoParquet files that `hrt` consumes natively:
//! - Individual treetop points (`pm:treetops` schema: `geometry`, `height`, `crown_diameter`, `bbox`) from 1 m canopy
//!   height models (Meta/WRI Global Canopy Height COGs).
//! - Simplified landcover polygons (`geometry`, `class`, `bbox`) from 10 m ESA WorldCover rasters.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs::File;
use std::io;
use std::path::Path;
use std::sync::Arc;

use arrow_array::builder::{BinaryBuilder, Float64Builder, StringBuilder};
use arrow_array::{ArrayRef, RecordBatch, StructArray};
use arrow_schema::{DataType, Field, Fields, Schema};
use parquet::arrow::ArrowWriter;
use parquet::basic::Compression;
use parquet::file::properties::WriterProperties;

use crate::geotiff::RasterWindow;
use crate::wkb::{encode_wkb_point, encode_wkb_polygon};

/// One detected individual tree crown peak from a canopy-height raster.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Treetop {
	pub lon: f64,
	pub lat: f64,
	pub height: f64,
	pub crown_diameter: f64,
}

/// One polygonized landcover patch from an ESA WorldCover raster.
#[derive(Clone, Debug)]
pub struct LandcoverPatch {
	pub class: &'static str,
	/// Exterior ring followed by any hole rings, each closed in WGS84 `[lon, lat]`.
	pub rings: Vec<Vec<[f64; 2]>>,
	pub bbox: [f64; 4],
}

/// Detects local canopy maxima from a 1 m canopy-height window and enforces `min_spacing_m` between accepted peaks.
pub fn extract_treetops(window: &RasterWindow, min_height: u8, min_spacing_m: f64) -> Vec<Treetop> {
	let w = window.width;
	let h = window.height;
	if w < 3 || h < 3 {
		return Vec::new();
	}
	let m_per_px = window.meters_per_pixel().max(0.1);
	let min_height = min_height.max(1);

	// Step 1: collect all 3x3 local maxima (excluding border pixels and invalid nodata >= 150 m).
	let mut candidates: Vec<(u8, u16, usize, usize)> = Vec::new();
	for y in 1..h - 1 {
		for x in 1..w - 1 {
			let v = window.get(x, y);
			if v < min_height || v >= 150 {
				continue;
			}
			let mut is_max = true;
			let mut sum = 0u16;
			'nbr: for dy in -1i32..=1 {
				for dx in -1i32..=1 {
					let nv = window.get((x as i32 + dx) as usize, (y as i32 + dy) as usize);
					if nv < 150 {
						sum += u16::from(nv);
						if nv > v {
							is_max = false;
							break 'nbr;
						}
					}
				}
			}
			if is_max {
				candidates.push((v, sum, x, y));
			}
		}
	}

	// Taller, denser canopy peaks claim space first; deterministic tie-breaking by pixel position.
	candidates.sort_unstable_by(|a, b| {
		b.0.cmp(&a.0)
			.then_with(|| b.1.cmp(&a.1))
			.then_with(|| a.3.cmp(&b.3))
			.then_with(|| a.2.cmp(&b.2))
	});

	// Step 2: greedy minimum-spacing suppression via a uniform spatial hash grid.
	let spacing_px = (min_spacing_m / m_per_px).max(1.0);
	let spacing_px_sq = spacing_px * spacing_px;
	let cell_px = spacing_px.ceil() as usize;
	let grid_w = w.div_ceil(cell_px);
	let grid_h = h.div_ceil(cell_px);
	let mut grid: Vec<Vec<(usize, usize)>> = vec![Vec::new(); grid_w * grid_h];

	let max_crown_px = (6.0 / m_per_px).ceil() as usize;
	let mut out = Vec::new();

	for (height_u8, _, x, y) in candidates {
		let gx = x / cell_px;
		let gy = y / cell_px;
		let mut too_close = false;
		let ny0 = gy.saturating_sub(1);
		let ny1 = (gy + 1).min(grid_h - 1);
		let nx0 = gx.saturating_sub(1);
		let nx1 = (gx + 1).min(grid_w - 1);
		'check: for ny in ny0..=ny1 {
			for nx in nx0..=nx1 {
				for &(ox, oy) in &grid[ny * grid_w + nx] {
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
		grid[gy * grid_w + gx].push((x, y));

		let height = f64::from(height_u8);
		let half_threshold = (height * 0.5).max(2.0);
		let mut radius_sum = 0.0;
		for (dx, dy) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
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
			radius_sum += step as f64 * m_per_px;
		}
		let measured_diameter = (radius_sum / 4.0) * 2.0;
		let allometric_diameter = (height * 0.6).clamp(3.0, 12.0);
		let crown_diameter = ((measured_diameter + allometric_diameter) * 0.5).clamp(3.0, 12.0);

		let (lon, lat) = window.pixel_center_lon_lat(x, y);
		out.push(Treetop {
			lon,
			lat,
			height,
			crown_diameter: (crown_diameter * 10.0).round() / 10.0,
		});
	}
	out
}

/// Maps an ESA WorldCover 10 m pixel value to its canonical `landcover` class, skipping built-up (`50`) and water (`80`).
pub fn worldcover_class(code: u8) -> Option<&'static str> {
	match code {
		10 => Some("forest"),
		20 => Some("scrub"),
		30 | 100 => Some("grassland"),
		40 => Some("farmland"),
		60 => Some("barren"),
		70 => Some("glacier"),
		90 => Some("wetland"),
		95 => Some("mangrove"),
		_ => None,
	}
}

/// Signed area of a grid-coordinate ring (screen coordinates: +x right, +y down).
/// Clockwise outer rings around foreground pixels have positive area; counter-clockwise holes have negative area.
fn signed_ring_area(ring: &[(i32, i32)]) -> i64 {
	let mut area2 = 0i64;
	for pair in ring.windows(2) {
		area2 += i64::from(pair[0].0) * i64::from(pair[1].1) - i64::from(pair[1].0) * i64::from(pair[0].1);
	}
	area2
}

fn perp_distance_sq(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
	let dx = b.0 - a.0;
	let dy = b.1 - a.1;
	let len_sq = dx * dx + dy * dy;
	if len_sq == 0.0 {
		return (p.0 - a.0).powi(2) + (p.1 - a.1).powi(2);
	}
	let t = (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len_sq).clamp(0.0, 1.0);
	let px = a.0 + t * dx;
	let py = a.1 + t * dy;
	(p.0 - px).powi(2) + (p.1 - py).powi(2)
}

fn dp_indices(pts: &[(f64, f64)], first: usize, last: usize, tol_sq: f64, keep: &mut [bool]) {
	if last <= first + 1 {
		return;
	}
	let mut max_d = 0.0;
	let mut max_i = first;
	let a = pts[first];
	let b = pts[last];
	for (i, &p) in pts.iter().enumerate().take(last).skip(first + 1) {
		let d = perp_distance_sq(p, a, b);
		if d > max_d {
			max_d = d;
			max_i = i;
		}
	}
	if max_d > tol_sq {
		keep[max_i] = true;
		dp_indices(pts, first, max_i, tol_sq, keep);
		dp_indices(pts, max_i, last, tol_sq, keep);
	}
}

/// Simplifies a closed grid ring in pixel units so 10 m stair-steps become smooth natural boundaries.
fn simplify_closed_ring(ring: &[(i32, i32)], tolerance_px: f64) -> Vec<(f64, f64)> {
	// First drop collinear consecutive vertices.
	let mut dedup: Vec<(f64, f64)> = Vec::with_capacity(ring.len());
	let open = if ring.first() == ring.last() && ring.len() > 1 {
		&ring[..ring.len() - 1]
	} else {
		ring
	};
	let n = open.len();
	if n < 3 {
		return Vec::new();
	}
	for i in 0..n {
		let prev = open[(i + n - 1) % n];
		let curr = open[i];
		let next = open[(i + 1) % n];
		let cross = (curr.0 - prev.0) * (next.1 - curr.1) - (curr.1 - prev.1) * (next.0 - curr.0);
		if cross != 0 {
			dedup.push((f64::from(curr.0), f64::from(curr.1)));
		}
	}
	if dedup.len() < 3 {
		return Vec::new();
	}
	if tolerance_px <= 0.0 {
		dedup.push(dedup[0]);
		return dedup;
	}
	// Close and simplify from the point farthest from dedup[0] so the closing vertex stays sharp.
	let anchor = dedup[0];
	let split = dedup
		.iter()
		.enumerate()
		.skip(1)
		.max_by(|(_, a), (_, b)| {
			let da = (a.0 - anchor.0).powi(2) + (a.1 - anchor.1).powi(2);
			let db = (b.0 - anchor.0).powi(2) + (b.1 - anchor.1).powi(2);
			da.total_cmp(&db)
		})
		.map_or(1, |(idx, _)| idx);

	dedup.push(dedup[0]);
	let mut keep = vec![false; dedup.len()];
	keep[0] = true;
	keep[split] = true;
	keep[dedup.len() - 1] = true;
	let tol_sq = tolerance_px * tolerance_px;
	dp_indices(&dedup, 0, split, tol_sq, &mut keep);
	dp_indices(&dedup, split, dedup.len() - 1, tol_sq, &mut keep);

	let simplified: Vec<(f64, f64)> = dedup
		.iter()
		.enumerate()
		.filter_map(|(i, &p)| keep[i].then_some(p))
		.collect();
	if simplified.len() < 4 {
		dedup
	} else {
		simplified
	}
}

/// Polygonizes contiguous ESA WorldCover 10 m nature patches of at least `min_pixels` pixels.
pub fn extract_worldcover(window: &RasterWindow, min_pixels: usize, simplify_px: f64) -> Vec<LandcoverPatch> {
	let w = window.width;
	let h = window.height;
	if w == 0 || h == 0 {
		return Vec::new();
	}
	let mut visited = vec![false; w * h];
	let mut queue: VecDeque<(usize, usize)> = VecDeque::new();
	let mut patches = Vec::new();

	for start_y in 0..h {
		for start_x in 0..w {
			let start_idx = start_y * w + start_x;
			if visited[start_idx] {
				continue;
			}
			visited[start_idx] = true;
			let code = window.get(start_x, start_y);
			let Some(class) = worldcover_class(code) else {
				continue;
			};

			// 4-connected flood fill for pixels mapping to the same canonical class.
			let mut component: Vec<(usize, usize)> = Vec::new();
			queue.push_back((start_x, start_y));
			while let Some((x, y)) = queue.pop_front() {
				component.push((x, y));
				let neighbors = [
					(x.wrapping_sub(1), y, x > 0),
					(x + 1, y, x + 1 < w),
					(x, y.wrapping_sub(1), y > 0),
					(x, y + 1, y + 1 < h),
				];
				for (nx, ny, ok) in neighbors {
					if !ok {
						continue;
					}
					let nidx = ny * w + nx;
					if !visited[nidx] && worldcover_class(window.get(nx, ny)) == Some(class) {
						visited[nidx] = true;
						queue.push_back((nx, ny));
					}
				}
			}

			if component.len() < min_pixels {
				continue;
			}

			// Mark component in a tight local bounding box for fast neighbor lookups during boundary tracing.
			let mut min_x = w;
			let mut max_x = 0;
			let mut min_y = h;
			let mut max_y = 0;
			for &(x, y) in &component {
				min_x = min_x.min(x);
				max_x = max_x.max(x);
				min_y = min_y.min(y);
				max_y = max_y.max(y);
			}
			let bw = max_x - min_x + 1;
			let bh = max_y - min_y + 1;
			let mut mask = vec![false; bw * bh];
			for &(x, y) in &component {
				mask[(y - min_y) * bw + (x - min_x)] = true;
			}
			let has = |x: i32, y: i32| -> bool {
				if x < min_x as i32 || x > max_x as i32 || y < min_y as i32 || y > max_y as i32 {
					return false;
				}
				mask[(y as usize - min_y) * bw + (x as usize - min_x)]
			};

			// Emit directed boundary edges keeping foreground on the right (clockwise in screen y-down coords).
			let mut outgoing: HashMap<(i32, i32), Vec<(i32, i32)>> = HashMap::new();
			for &(x, y) in &component {
				let xi = x as i32;
				let yi = y as i32;
				if !has(xi, yi - 1) {
					outgoing.entry((xi, yi)).or_default().push((xi + 1, yi));
				}
				if !has(xi + 1, yi) {
					outgoing.entry((xi + 1, yi)).or_default().push((xi + 1, yi + 1));
				}
				if !has(xi, yi + 1) {
					outgoing.entry((xi + 1, yi + 1)).or_default().push((xi, yi + 1));
				}
				if !has(xi - 1, yi) {
					outgoing.entry((xi, yi + 1)).or_default().push((xi, yi));
				}
			}

			// Trace closed loops; at degree-2 pinch vertices prefer turning right (staying on the same face).
			let mut outer_rings: Vec<Vec<(i32, i32)>> = Vec::new();
			let mut hole_rings: Vec<Vec<(i32, i32)>> = Vec::new();
			let mut starts: Vec<(i32, i32)> = outgoing.keys().copied().collect();
			starts.sort_unstable();

			for start in starts {
				loop {
					let next_first = match outgoing.get_mut(&start) {
						Some(list) if !list.is_empty() => list.pop().unwrap(),
						_ => break,
					};
					let mut ring = vec![start, next_first];
					let mut prev = start;
					let mut curr = next_first;
					while curr != start {
						let Some(choices) = outgoing.get_mut(&curr) else {
							break;
						};
						if choices.is_empty() {
							break;
						}
						let pick = if choices.len() == 1 {
							choices.pop().unwrap()
						} else {
							// Incoming direction vector (dx, dy); right turn in screen coords is (-dy, dx).
							let dx = curr.0 - prev.0;
							let dy = curr.1 - prev.1;
							let right_dir = (-dy, dx);
							let idx = choices
								.iter()
								.position(|&cand| (cand.0 - curr.0, cand.1 - curr.1) == right_dir)
								.unwrap_or(0);
							choices.swap_remove(idx)
						};
						ring.push(pick);
						prev = curr;
						curr = pick;
					}
					if ring.len() >= 4 && ring.first() == ring.last() {
						if signed_ring_area(&ring) > 0 {
							outer_rings.push(ring);
						} else {
							hole_rings.push(ring);
						}
					}
				}
			}

			if outer_rings.is_empty() {
				continue;
			}
			// A 4-connected component has one exterior ring (plus optional interior holes).
			outer_rings.sort_by_key(|r| std::cmp::Reverse(signed_ring_area(r)));
			let mut wgs_rings: Vec<Vec<[f64; 2]>> = Vec::with_capacity(1 + hole_rings.len());
			let mut bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];

			for (ring_idx, raw_ring) in std::iter::once(&outer_rings[0]).chain(hole_rings.iter()).enumerate() {
				let simplified = simplify_closed_ring(raw_ring, simplify_px);
				if simplified.len() < 4 {
					if ring_idx == 0 {
						wgs_rings.clear();
						break;
					}
					continue;
				}
				let mut coords = Vec::with_capacity(simplified.len());
				for (gx, gy) in simplified {
					let (lon, lat) = window.grid_to_lon_lat(gx, gy);
					bbox[0] = bbox[0].min(lon);
					bbox[1] = bbox[1].min(lat);
					bbox[2] = bbox[2].max(lon);
					bbox[3] = bbox[3].max(lat);
					coords.push([lon, lat]);
				}
				wgs_rings.push(coords);
			}

			if !wgs_rings.is_empty() {
				patches.push(LandcoverPatch {
					class,
					rings: wgs_rings,
					bbox,
				});
			}
		}
	}

	patches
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

/// Maximum rows per Arrow `RecordBatch` when writing GeoParquet nature extracts.
const PARQUET_BATCH_ROWS: usize = 65_536;
/// Maximum accumulated WKB bytes per Arrow `RecordBatch` before flushing early.
/// Keeps Arrow `BinaryArray` offsets well below `i32::MAX` (2 GiB) on dense 36k×36k ESA WorldCover tiles.
const PARQUET_BATCH_MAX_WKB_BYTES: usize = 256 << 20;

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

/// Writes polygonized ESA WorldCover patches to a ZSTD-compressed GeoParquet file readable by `hrt-sources::overture::read`.
///
/// Streams patches in bounded Arrow `RecordBatch` chunks so dense 36k×36k tiles with several million polygons never
/// overflow `BinaryArray`'s 32-bit byte-offset limit.
pub fn write_worldcover_parquet(path: &Path, patches: &[LandcoverPatch]) -> io::Result<()> {
	write_worldcover_parquet_batched(path, patches, PARQUET_BATCH_ROWS, PARQUET_BATCH_MAX_WKB_BYTES)
}

fn write_worldcover_parquet_batched(
	path: &Path,
	patches: &[LandcoverPatch],
	max_rows: usize,
	max_wkb_bytes: usize,
) -> io::Result<()> {
	let schema = Arc::new(Schema::new(vec![
		Field::new("geometry", DataType::Binary, false),
		Field::new("class", DataType::Utf8, false),
		Field::new("bbox", DataType::Struct(bbox_fields()), false),
	]));

	let props = WriterProperties::builder()
		.set_compression(Compression::ZSTD(Default::default()))
		.build();
	let file = File::create(path)?;
	let mut writer = ArrowWriter::try_new(file, schema.clone(), Some(props)).map_err(io::Error::other)?;

	if patches.is_empty() {
		let batch = RecordBatch::new_empty(schema);
		writer.write(&batch).map_err(io::Error::other)?;
		writer.close().map_err(io::Error::other)?;
		return Ok(());
	}

	let cap = patches.len().min(max_rows);
	let mut geom = BinaryBuilder::with_capacity(cap, cap.saturating_mul(256).min(max_wkb_bytes));
	let mut class = StringBuilder::with_capacity(cap, cap.saturating_mul(10));
	let mut boxes = Vec::with_capacity(cap);
	let mut wkb_bytes = 0usize;

	let flush = |writer: &mut ArrowWriter<File>,
	             geom: &mut BinaryBuilder,
	             class: &mut StringBuilder,
	             boxes: &mut Vec<[f64; 4]>,
	             wkb_bytes: &mut usize|
	 -> io::Result<()> {
		if boxes.is_empty() {
			return Ok(());
		}
		let batch = RecordBatch::try_new(
			schema.clone(),
			vec![
				Arc::new(geom.finish()),
				Arc::new(class.finish()),
				build_bbox_array(boxes),
			],
		)
		.map_err(io::Error::other)?;
		writer.write(&batch).map_err(io::Error::other)?;
		boxes.clear();
		*wkb_bytes = 0;
		Ok(())
	};

	for patch in patches {
		let wkb = encode_wkb_polygon(&patch.rings);
		if !boxes.is_empty() && (boxes.len() >= max_rows || wkb_bytes.saturating_add(wkb.len()) > max_wkb_bytes) {
			flush(&mut writer, &mut geom, &mut class, &mut boxes, &mut wkb_bytes)?;
		}
		wkb_bytes = wkb_bytes.saturating_add(wkb.len());
		geom.append_value(&wkb);
		class.append_value(patch.class);
		boxes.push(patch.bbox);
	}
	flush(&mut writer, &mut geom, &mut class, &mut boxes, &mut wkb_bytes)?;
	writer.close().map_err(io::Error::other)?;
	Ok(())
}

/// Summarizes class counts for logging.
pub fn patch_class_counts(patches: &[LandcoverPatch]) -> BTreeMap<&'static str, usize> {
	let mut counts = BTreeMap::new();
	for patch in patches {
		*counts.entry(patch.class).or_insert(0) += 1;
	}
	counts
}

#[cfg(test)]
mod tests {
	use crate::geotiff::Crs;
	use crate::overture;

	use super::*;

	#[test]
	fn treetop_detector_finds_separated_peaks_and_round_trips_parquet() {
		let w = 24usize;
		let h = 24usize;
		let mut pixels = vec![0u8; w * h];
		// Two distinct 20 m and 14 m tree crowns separated by 10 pixels (~10 m).
		let add_tree = |pixels: &mut [u8], cx: i32, cy: i32, peak: i32| {
			for dy in -3..=3 {
				for dx in -3..=3 {
					let dist = ((dx * dx + dy * dy) as f64).sqrt();
					let val = (peak as f64 - dist * 3.0).max(0.0) as u8;
					let idx = (cy + dy) as usize * w + (cx + dx) as usize;
					pixels[idx] = pixels[idx].max(val);
				}
			}
		};
		add_tree(&mut pixels, 6, 6, 20);
		add_tree(&mut pixels, 16, 16, 14);
		// A tiny 2 m bush below min_height=3 should be ignored.
		pixels[20 * w + 6] = 2;

		let window = RasterWindow::new(
			w,
			h,
			0,
			0,
			Crs::Epsg3857,
			1.1943,
			1.1943,
			-8_234_000.0,
			4_963_000.0,
			pixels,
		);
		let trees = extract_treetops(&window, 3, 4.0);
		assert_eq!(trees.len(), 2);
		assert_eq!(trees[0].height, 20.0);
		assert_eq!(trees[1].height, 14.0);

		let dir = tempfile::tempdir().unwrap();
		let parquet = dir.path().join("treetops.parquet");
		write_treetops_parquet(&parquet, &trees).unwrap();

		let read_back = std::sync::Mutex::new(Vec::new());
		overture::read(&parquet, None, |rec| read_back.lock().unwrap().push(rec)).unwrap();
		let read_back = read_back.into_inner().unwrap();
		assert_eq!(read_back.len(), 2);
		assert!(read_back.iter().any(|rec| rec.tags.get("height") == Some("20.0")));
	}

	#[test]
	fn worldcover_polygonizer_traces_outer_ring_and_hole_and_skips_built_up() {
		let w = 10usize;
		let h = 10usize;
		let mut pixels = vec![50u8; w * h]; // built-up background (skipped)
									  // 6x6 forest block with a 2x2 grassland clearing hole in the center.
		for y in 2..8 {
			for x in 2..8 {
				pixels[y * w + x] = 10;
			}
		}
		for y in 4..6 {
			for x in 4..6 {
				pixels[y * w + x] = 30;
			}
		}
		let window = RasterWindow::new(w, h, 0, 0, Crs::Epsg4326, 0.0001, 0.0001, -73.97, 40.67, pixels);
		let patches = extract_worldcover(&window, 4, 0.0);
		let counts = patch_class_counts(&patches);
		assert_eq!(counts.get("forest"), Some(&1));
		assert_eq!(counts.get("grassland"), Some(&1));
		let forest = patches.iter().find(|p| p.class == "forest").unwrap();
		assert_eq!(forest.rings.len(), 2); // exterior + 1 hole

		let dir = tempfile::tempdir().unwrap();
		let parquet = dir.path().join("worldcover.parquet");
		write_worldcover_parquet(&parquet, &patches).unwrap();

		let read_back = std::sync::Mutex::new(Vec::new());
		overture::read(&parquet, None, |rec| read_back.lock().unwrap().push(rec)).unwrap();
		assert_eq!(read_back.into_inner().unwrap().len(), 2);

		let multi_batch = dir.path().join("worldcover-multi-batch.parquet");
		write_worldcover_parquet_batched(&multi_batch, &patches, 1, 1).unwrap();
		let multi_read = std::sync::Mutex::new(Vec::new());
		overture::read(&multi_batch, None, |rec| multi_read.lock().unwrap().push(rec)).unwrap();
		assert_eq!(multi_read.into_inner().unwrap().len(), 2);

		let empty = dir.path().join("worldcover-empty.parquet");
		write_worldcover_parquet(&empty, &[]).unwrap();
		let empty_read = std::sync::Mutex::new(Vec::new());
		overture::read(&empty, None, |rec| empty_read.lock().unwrap().push(rec)).unwrap();
		assert_eq!(empty_read.into_inner().unwrap().len(), 0);
	}
}
