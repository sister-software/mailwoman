// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Incremental, input-cached per-cell PMTiles builder (`hrt build-cells`).

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use hrt_core::fs::atomic_write_bytes;
use hrt_core::geo::cell_bounds_wgs84;
use hrt_profile::Profile;

use crate::cells::format::replay_hcf_file;
use crate::cells::manifest::{
	compute_derivation_digest, extra_sources_fingerprint, read_archive_derivation_digest, read_stage_complete,
	stamp_metadata_derivation, write_stage_complete, CellsIndex, CellsManifest, StageComplete, CELLS_SCHEMA_VERSION,
};
use crate::pipeline::{build_scoped_from_stream, ExtraSource, PipelineOptions, TileScope};
use crate::record::archive_record_digest;

/// Summary printed and returned by [`build_cells`].
#[derive(Clone, Debug, Default)]
pub struct CellBuildSummary {
	pub overview_cache_hit: bool,
	pub overview_upload_needed: bool,
	pub cells_total: usize,
	pub cache_hits: usize,
	pub rebuilt: usize,
	pub upload_needed: usize,
	pub upload_skipped: usize,
}

/// Builds a two-tier cell-cached tileset (`z0-z6.pmtiles` + `cells/<h6>-<sha8>.pmtiles` + `cells-manifest.json`) from
/// a pre-extracted `cells_dir`, skipping unchanged cells via `STAGE_COMPLETE.json` and PMTiles metadata derivation
/// stamps and skipping uploads when semantic `hrt record` digests match.
#[allow(clippy::too_many_arguments)]
pub fn build_cells(
	cells_dir: &Path,
	out_dir: &Path,
	profile: &impl Profile,
	extra_sources: &[ExtraSource],
	pipeline_options: PipelineOptions,
	selected_cells: Option<&HashSet<String>>,
	profile_fingerprint: &str,
	force: bool,
) -> io::Result<CellBuildSummary> {
	let index_bytes = fs::read(cells_dir.join("cells-index.json"))?;
	let index: CellsIndex = serde_json::from_slice(&index_bytes).map_err(io::Error::other)?;
	let cell_zoom = index.cell_zoom;
	let max_zoom = profile.max_zoom();

	fs::create_dir_all(out_dir.join("cells"))?;
	fs::create_dir_all(out_dir.join("state"))?;

	let extras_fp = extra_sources_fingerprint(extra_sources)?;
	let layers_fp = profile.layers().join(",");
	let gzip_fp = format!("gzip={}", pipeline_options.gzip_level);

	let mut summary = CellBuildSummary::default();

	// 1. Overview archive: z0..=cell_zoom
	let overview_filename = format!("z0-z{cell_zoom}.pmtiles");
	let overview_path = out_dir.join(&overview_filename);
	let overview_state_path = out_dir.join("state").join("overview.STAGE_COMPLETE.json");
	let all_cell_shas: String = index
		.cells
		.iter()
		.map(|c| format!("{}:{}", c.cell_key, c.sha256))
		.collect::<Vec<_>>()
		.join(",");
	let overview_derivation = compute_derivation_digest(&[
		"overview",
		&index.global_sha256,
		&all_cell_shas,
		&extras_fp,
		&layers_fp,
		&gzip_fp,
		profile_fingerprint,
	]);

	let prev_overview = read_stage_complete(&overview_state_path);
	let overview_fresh = !force
		&& prev_overview
			.as_ref()
			.is_some_and(|m| m.derivation_digest == overview_derivation)
		&& read_archive_derivation_digest(&overview_path)?.as_deref() == Some(overview_derivation.as_str());

	if overview_fresh {
		summary.overview_cache_hit = true;
		summary.overview_upload_needed = false;
	} else {
		let scratch = tempfile::tempdir_in(out_dir)?;
		let stamped_meta = stamp_metadata_derivation(&profile.metadata(), &overview_derivation)?;
		let global_path = cells_dir.join(&index.global_file);
		let cell_paths: Vec<PathBuf> = index.cells.iter().map(|c| cells_dir.join(&c.file)).collect();
		build_scoped_from_stream(
			|emit| {
				replay_hcf_file(&global_path, emit)?;
				for path in &cell_paths {
					replay_hcf_file(path, emit)?;
				}
				Ok(())
			},
			Some(index.bounds),
			extra_sources,
			&overview_path,
			scratch.path(),
			profile,
			pipeline_options,
			TileScope {
				min_zoom: 0,
				max_zoom: cell_zoom,
				cell: None,
			},
			Some(&stamped_meta),
		)?;
		let (tiles, record_digest) = archive_record_digest(&overview_path)?;
		let bytes = fs::metadata(&overview_path)?.len();
		let upload_needed = prev_overview
			.as_ref()
			.is_none_or(|prev| prev.record_digest != record_digest);
		summary.overview_upload_needed = upload_needed;
		write_stage_complete(
			&overview_state_path,
			&StageComplete {
				schema_version: CELLS_SCHEMA_VERSION,
				cell_key: "overview".to_owned(),
				derivation_digest: overview_derivation,
				record_digest,
				archive_file: overview_filename.clone(),
				tiles,
				bytes,
				upload_needed,
			},
		)?;
	}

	// 2. Per-cell high-zoom archives: (cell_zoom + 1)..=max_zoom
	let mut manifest_cells: BTreeMap<String, String> = BTreeMap::new();
	if let Ok(existing_bytes) = fs::read(out_dir.join("cells-manifest.json")) {
		if let Ok(existing) = serde_json::from_slice::<CellsManifest>(&existing_bytes) {
			manifest_cells = existing.cells;
		}
	}

	let global_path = cells_dir.join(&index.global_file);
	for cell in &index.cells {
		if let Some(selected) = selected_cells {
			if !selected.contains(&cell.cell_key) && !selected.contains(&cell.hilbert_hex) {
				continue;
			}
		}
		summary.cells_total += 1;
		let cell_derivation = compute_derivation_digest(&[
			&cell.cell_key,
			&cell.sha256,
			&index.global_sha256,
			&extras_fp,
			&layers_fp,
			&gzip_fp,
			profile_fingerprint,
		]);
		let state_path = out_dir
			.join("state")
			.join(format!("{}.STAGE_COMPLETE.json", cell.hilbert_hex));
		let prev = read_stage_complete(&state_path);
		let prev_archive = prev.as_ref().map(|m| out_dir.join(&m.archive_file));
		let is_fresh = !force
			&& prev.as_ref().is_some_and(|m| m.derivation_digest == cell_derivation)
			&& prev_archive.as_deref().is_some_and(|p| {
				read_archive_derivation_digest(p).ok().flatten().as_deref() == Some(cell_derivation.as_str())
			});

		if is_fresh {
			let prev_marker = prev.unwrap();
			summary.cache_hits += 1;
			summary.upload_skipped += 1;
			if prev_marker.tiles > 0 {
				manifest_cells.insert(cell.cell_key.clone(), prev_marker.archive_file.clone());
			}
			continue;
		}

		summary.rebuilt += 1;
		let scratch = tempfile::tempdir_in(out_dir)?;
		let tmp_archive = scratch.path().join(format!("{}.pmtiles", cell.hilbert_hex));
		let stamped_meta = stamp_metadata_derivation(&profile.metadata(), &cell_derivation)?;
		let cell_path = cells_dir.join(&cell.file);
		let cell_bounds = cell_bounds_wgs84(cell_zoom, cell.x, cell.y);

		build_scoped_from_stream(
			|emit| {
				replay_hcf_file(&global_path, emit)?;
				replay_hcf_file(&cell_path, emit)?;
				Ok(())
			},
			Some(cell_bounds),
			extra_sources,
			&tmp_archive,
			scratch.path(),
			profile,
			pipeline_options,
			TileScope {
				min_zoom: cell_zoom + 1,
				max_zoom,
				cell: Some((cell_zoom, cell.x, cell.y)),
			},
			Some(&stamped_meta),
		)?;

		let (tiles, record_digest) = archive_record_digest(&tmp_archive)?;
		let sha8 = &record_digest[..8];
		let rel_archive = format!("cells/{}-{sha8}.pmtiles", cell.hilbert_hex);
		let final_archive = out_dir.join(&rel_archive);

		let upload_needed = prev
			.as_ref()
			.is_none_or(|m| m.record_digest != record_digest || !final_archive.exists());
		if upload_needed {
			summary.upload_needed += 1;
		} else {
			summary.upload_skipped += 1;
		}

		if let Some(prev_marker) = &prev {
			if prev_marker.archive_file != rel_archive {
				let _ = fs::remove_file(out_dir.join(&prev_marker.archive_file));
			}
		}
		if tiles > 0 {
			fs::rename(&tmp_archive, &final_archive)?;
			manifest_cells.insert(cell.cell_key.clone(), rel_archive.clone());
		} else {
			manifest_cells.remove(&cell.cell_key);
		}
		let bytes = if tiles > 0 {
			fs::metadata(&final_archive)?.len()
		} else {
			0
		};
		write_stage_complete(
			&state_path,
			&StageComplete {
				schema_version: CELLS_SCHEMA_VERSION,
				cell_key: cell.cell_key.clone(),
				derivation_digest: cell_derivation,
				record_digest,
				archive_file: rel_archive,
				tiles,
				bytes,
				upload_needed,
			},
		)?;
	}

	let meta_val: serde_json::Value = serde_json::from_str(&profile.metadata()).map_err(io::Error::other)?;
	let vector_layers = meta_val
		.get("vector_layers")
		.cloned()
		.unwrap_or_else(|| serde_json::Value::Array(Vec::new()));
	let center_lon = (index.bounds[0] + index.bounds[2]) * 0.5;
	let center_lat = (index.bounds[1] + index.bounds[3]) * 0.5;
	let manifest = CellsManifest {
		schema_version: CELLS_SCHEMA_VERSION,
		cell_zoom,
		min_zoom: 0,
		max_zoom,
		tile_type: "mvt".to_owned(),
		overview: overview_filename,
		bounds: index.bounds,
		center: [center_lon, center_lat, f64::from(cell_zoom)],
		vector_layers,
		cells: manifest_cells,
	};
	let manifest_json = serde_json::to_vec_pretty(&manifest).map_err(io::Error::other)?;
	atomic_write_bytes(&out_dir.join("cells-manifest.json"), &manifest_json)?;

	eprintln!(
		"build-cells summary: overview={} cells_total={} cache_hits={} rebuilt={} upload_needed={} upload_skipped={}",
		if summary.overview_cache_hit { "hit" } else { "rebuilt" },
		summary.cells_total,
		summary.cache_hits,
		summary.rebuilt,
		summary.upload_needed,
		summary.upload_skipped,
	);
	Ok(summary)
}

#[cfg(test)]
mod tests {
	use geo_types::{Coord, Geometry, LineString};
	use hrt_osm::coords::{world_x, world_y};
	use hrt_osm::reader::OSM_SOURCE;
	use hrt_osm::{ElementKind, NodeStore, SourceFeature, Tags};
	use hrt_pmtiles::{tile_id, zoom_base};

	use super::*;
	use crate::basemap_profile::BasemapProfile;
	use crate::cells::format::{encode_source_feature, write_hcf_file};
	use crate::cells::manifest::CellPartitionEntry;

	#[test]
	fn build_cells_hits_cache_on_repeat_and_rebuilds_only_modified_cell() {
		let dir = tempfile::tempdir().unwrap();
		let cells_dir = dir.path().join("cells-in");
		let out_dir = dir.path().join("tiles-out");
		fs::create_dir_all(cells_dir.join("cells")).unwrap();

		let empty_nodes = NodeStore::default();
		let make_road = |id: i64, lon: f64, lat: f64, name: &str| {
			let tags = Tags(vec![
				("highway".into(), "residential".into()),
				("name".into(), name.into()),
			]);
			let line = Geometry::LineString(LineString::from(vec![
				Coord {
					x: world_x(lon),
					y: world_y(lat),
				},
				Coord {
					x: world_x(lon + 0.01),
					y: world_y(lat + 0.01),
				},
			]));
			let sf = SourceFeature::from_resolved(
				id,
				ElementKind::Way,
				OSM_SOURCE,
				&tags,
				Vec::new(),
				true,
				false,
				line.clone(),
				&empty_nodes,
			);
			encode_source_feature(&sf, &line).unwrap()
		};

		// Two distinct z6 cells: London (6/31/21) and Tokyo (6/56/25).
		let london_rec = make_road(100, -0.12, 51.50, "Strand");
		let tokyo_rec = make_road(200, 139.70, 35.66, "Meiji Dori");

		let (g_sha, g_bytes) = write_hcf_file(&cells_dir.join("global.hcf.zst"), &[]).unwrap();
		let l_tid = tile_id(6, 31, 21);
		let t_tid = tile_id(6, 56, 25);
		let base = zoom_base(6);
		let l_hex = format!("{:06x}", l_tid - base);
		let t_hex = format!("{:06x}", t_tid - base);
		let (l_sha, l_bytes) =
			write_hcf_file(&cells_dir.join(format!("cells/{l_hex}.hcf.zst")), &[london_rec]).unwrap();
		let (t_sha, t_bytes) = write_hcf_file(&cells_dir.join(format!("cells/{t_hex}.hcf.zst")), &[tokyo_rec]).unwrap();

		let mut index = CellsIndex {
			schema_version: CELLS_SCHEMA_VERSION,
			cell_zoom: 6,
			bounds: [-1.0, 34.0, 141.0, 53.0],
			global_file: "global.hcf.zst".into(),
			global_sha256: g_sha,
			global_features: 0,
			global_bytes: g_bytes,
			cells: vec![
				CellPartitionEntry {
					cell_key: "6/31/21".into(),
					tile_id: l_tid,
					hilbert_hex: l_hex.clone(),
					x: 31,
					y: 21,
					file: format!("cells/{l_hex}.hcf.zst"),
					sha256: l_sha,
					features: 1,
					bytes: l_bytes,
				},
				CellPartitionEntry {
					cell_key: "6/56/25".into(),
					tile_id: t_tid,
					hilbert_hex: t_hex.clone(),
					x: 56,
					y: 25,
					file: format!("cells/{t_hex}.hcf.zst"),
					sha256: t_sha,
					features: 1,
					bytes: t_bytes,
				},
			],
		};
		atomic_write_bytes(
			&cells_dir.join("cells-index.json"),
			&serde_json::to_vec_pretty(&index).unwrap(),
		)
		.unwrap();

		let profile = BasemapProfile::new(&["roads"], None).unwrap();
		let opts = PipelineOptions::default();

		// Run 1: cold build builds overview + both cells.
		let s1 = build_cells(&cells_dir, &out_dir, &profile, &[], opts, None, "test-fp", false).unwrap();
		assert!(!s1.overview_cache_hit);
		assert_eq!(s1.cells_total, 2);
		assert_eq!(s1.rebuilt, 2);
		assert_eq!(s1.cache_hits, 0);
		assert_eq!(s1.upload_needed, 2);

		// Run 2: unchanged inputs -> 100% cache hits and zero uploads.
		let s2 = build_cells(&cells_dir, &out_dir, &profile, &[], opts, None, "test-fp", false).unwrap();
		assert!(s2.overview_cache_hit);
		assert_eq!(s2.cells_total, 2);
		assert_eq!(s2.cache_hits, 2);
		assert_eq!(s2.rebuilt, 0);
		assert_eq!(s2.upload_needed, 0);
		assert_eq!(s2.upload_skipped, 2);

		// Run 3: edit only London cell -> Tokyo hits cache, only London rebuilds and needs upload.
		let london_rec_v2 = make_road(100, -0.12, 51.50, "Whitehall");
		let (l_sha_v2, l_bytes_v2) =
			write_hcf_file(&cells_dir.join(format!("cells/{l_hex}.hcf.zst")), &[london_rec_v2]).unwrap();
		index.cells[0].sha256 = l_sha_v2;
		index.cells[0].bytes = l_bytes_v2;
		atomic_write_bytes(
			&cells_dir.join("cells-index.json"),
			&serde_json::to_vec_pretty(&index).unwrap(),
		)
		.unwrap();

		let s3 = build_cells(&cells_dir, &out_dir, &profile, &[], opts, None, "test-fp", false).unwrap();
		assert_eq!(s3.cells_total, 2);
		assert_eq!(s3.cache_hits, 1);
		assert_eq!(s3.rebuilt, 1);
		assert_eq!(s3.upload_needed, 1);
		assert_eq!(s3.upload_skipped, 1);
	}
}
