// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Single-pass OpenStreetMap `pass1` + `pass2` extractor into ZSTD-1 compressed Hilbert cell partitions.

use std::fs;
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use hrt_core::fs::atomic_write_bytes;
use hrt_core::geo::world_bbox_of;
use hrt_osm::coords::{world_x, world_y};
use hrt_osm::{pass1, pass2};
use hrt_pmtiles::{tile_id, tile_id_to_zxy, zoom_base};
use hrt_profile::layers::{boundaries, roads};
use hrt_sort::Sorter;

use crate::cells::format::{encode_source_feature, write_hcf_file};
use crate::cells::manifest::{CellPartitionEntry, CellsIndex, CELLS_SCHEMA_VERSION};
use crate::pipeline::input_bounds;

/// Features intersecting more than this many coarse cells go into `global.hcf.zst` instead of duplicating per cell.
const GLOBAL_CELL_SPAN_LIMIT: u64 = 4;
const GLOBAL_SORT_KEY: u64 = u64::MAX;

/// Runs `pass1` and `pass2` once over `input_pbf` and writes ZSTD-1 compressed `HCF1` partitions per `cell_zoom`
/// Hilbert land cell plus `global.hcf.zst` and `cells-index.json`.
pub fn extract_cells(
	input_pbf: &Path,
	cells_dir: &Path,
	cell_zoom: u8,
	bounds_override: Option<[f64; 4]>,
	chunk_bytes: usize,
) -> io::Result<CellsIndex> {
	let started = Instant::now();
	fs::create_dir_all(cells_dir.join("cells"))?;

	let pbf_bounds = match bounds_override {
		Some(b) => Some(b),
		None => input_bounds(input_pbf)?,
	};
	let world_filter =
		pbf_bounds.map(|[west, south, east, north]| [world_x(west), world_y(north), world_x(east), world_y(south)]);

	let state = pass1(input_pbf, |relation| {
		roads::keep_relation(relation) || boundaries::admin_record(relation).is_some()
	})?;

	let scratch = tempfile::tempdir_in(cells_dir)?;
	let sorter = Sorter::new(scratch.path(), chunk_bytes);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<_>> = (0..=threads).map(|_| Mutex::new(sorter.writer())).collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let total_features = AtomicU64::new(0);

	let scale = f64::from(1u32 << cell_zoom);
	let last = f64::from((1u32 << cell_zoom) - 1);
	let margin = 1.0 / (scale * 16.0);

	pass2(input_pbf, &state, |source| {
		let Ok(geom) = source.world_geometry() else {
			return;
		};
		let Some(bbox) = world_bbox_of(&geom) else {
			return;
		};
		if let Some([min_x, min_y, max_x, max_y]) = world_filter {
			if bbox[2] < min_x || bbox[0] > max_x || bbox[3] < min_y || bbox[1] > max_y {
				return;
			}
		}
		let Some(encoded) = encode_source_feature(source, &geom) else {
			return;
		};
		let x0 = ((bbox[0] - margin) * scale).floor().clamp(0.0, last) as u32;
		let x1 = ((bbox[2] + margin) * scale).floor().clamp(0.0, last) as u32;
		let y0 = ((bbox[1] - margin) * scale).floor().clamp(0.0, last) as u32;
		let y1 = ((bbox[3] + margin) * scale).floor().clamp(0.0, last) as u32;
		let span = u64::from(x1 - x0 + 1) * u64::from(y1 - y0 + 1);

		let slot = rayon::current_thread_index().map_or(threads, |i| i.min(threads));
		let mut writer = writers[slot].lock().unwrap();
		if span > GLOBAL_CELL_SPAN_LIMIT {
			if let Err(error) = writer.add(GLOBAL_SORT_KEY, &encoded) {
				failure.lock().unwrap().get_or_insert(error);
			}
		} else {
			for y in y0..=y1 {
				for x in x0..=x1 {
					let key = tile_id(cell_zoom, x, y);
					if let Err(error) = writer.add(key, &encoded) {
						failure.lock().unwrap().get_or_insert(error);
					}
				}
			}
		}
		total_features.fetch_add(1, Ordering::Relaxed);
	})?;
	drop(state);

	for writer in writers {
		writer.into_inner().unwrap().finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}

	let base_id = zoom_base(cell_zoom);
	let mut cells = Vec::new();
	let mut global_records: Vec<Vec<u8>> = Vec::new();
	let mut current_key: Option<u64> = None;
	let mut batch: Vec<Vec<u8>> = Vec::new();

	let flush_cell = |key: u64,
	                  records: &mut Vec<Vec<u8>>,
	                  cells: &mut Vec<CellPartitionEntry>,
	                  global_records: &mut Vec<Vec<u8>>|
	 -> io::Result<()> {
		if records.is_empty() {
			return Ok(());
		}
		if key == GLOBAL_SORT_KEY {
			global_records.append(records);
			return Ok(());
		}
		let (z, cx, cy) = tile_id_to_zxy(key);
		let hilbert = key - base_id;
		let hilbert_hex = format!("{hilbert:06x}");
		let rel = format!("cells/{hilbert_hex}.hcf.zst");
		let path = cells_dir.join(&rel);
		let (sha256, bytes) = write_hcf_file(&path, records)?;
		cells.push(CellPartitionEntry {
			cell_key: format!("{z}/{cx}/{cy}"),
			tile_id: key,
			hilbert_hex,
			x: cx,
			y: cy,
			file: rel,
			sha256,
			features: records.len() as u64,
			bytes,
		});
		records.clear();
		Ok(())
	};

	for item in sorter.merge()? {
		let (key, bytes) = item?;
		if current_key != Some(key) {
			if let Some(prev) = current_key {
				flush_cell(prev, &mut batch, &mut cells, &mut global_records)?;
			}
			current_key = Some(key);
		}
		batch.push(bytes);
	}
	if let Some(prev) = current_key {
		flush_cell(prev, &mut batch, &mut cells, &mut global_records)?;
	}

	let global_rel = "global.hcf.zst".to_owned();
	let (global_sha256, global_bytes) = write_hcf_file(&cells_dir.join(&global_rel), &global_records)?;
	let bounds = pbf_bounds.unwrap_or([-180.0, -85.051_128_78, 180.0, 85.051_128_78]);

	let index = CellsIndex {
		schema_version: CELLS_SCHEMA_VERSION,
		cell_zoom,
		bounds,
		global_file: global_rel,
		global_sha256,
		global_features: global_records.len() as u64,
		global_bytes,
		cells,
	};
	let index_json = serde_json::to_vec_pretty(&index).map_err(io::Error::other)?;
	atomic_write_bytes(&cells_dir.join("cells-index.json"), &index_json)?;

	eprintln!(
		"extract-cells (z{cell_zoom}): {} features -> {} cells + {} global features ({} bytes) in {:.2}s",
		total_features.load(Ordering::Relaxed),
		index.cells.len(),
		index.global_features,
		index.global_bytes + index.cells.iter().map(|c| c.bytes).sum::<u64>(),
		started.elapsed().as_secs_f64(),
	);
	Ok(index)
}
