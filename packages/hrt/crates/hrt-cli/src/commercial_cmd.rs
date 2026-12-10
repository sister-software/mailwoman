// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI handler for `hrt commercial-analyze`: links Overture public-facing venues to building footprints, clusters
//! commercial corridors into softened ground polygons, and assigns distinct warm palette indices to touching roofs.
//!
//! Inputs are partitioned into coarse `z9` Hilbert cells with a 200 m overlap halo via `hrt_sort::Sorter`, so each cell
//! runs with its own local tangent-plane metric projection and bounded memory even on planet-scale Overture snapshots.

use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::Path;
use std::sync::Mutex;

use geo_types::{Geometry, Polygon};
use hrt_osm::coords::{world_lat, world_x, world_y};
use hrt_pmtiles::tile_id;
use hrt_profile::commercial::{
	analyze_commercial_areas, classify_commercial_venue, BuildingInput, CommercialArea, CommercialConfig,
	CommercialParquetWriter, CommercialReport, CommercialVenueKind, VenueInput,
};
use hrt_profile::parse::{parse_double_or_null, parse_int_or_null};
use hrt_sort::Sorter;

/// Zoom level defining spatial cells for independent local-metric commercial analysis (~50–78 km per side).
const COMMERCIAL_CELL_ZOOM: u8 = 9;
/// Overlap halo around each cell border so storefront corridors and snaps near tile boundaries stay intact.
const HALO_METERS: f64 = 200.0;

const ITEM_BUILDING_CONTEXT: u8 = 0;
const ITEM_BUILDING_HOME: u8 = 1;
const ITEM_VENUE: u8 = 2;

fn world_to_lon_lat(x: f64, y: f64) -> [f64; 2] {
	[x * 360.0 - 180.0, world_lat(y)]
}

fn polygon_to_wgs_rings(poly: &Polygon<f64>) -> (Vec<Vec<[f64; 2]>>, [f64; 4]) {
	let mut bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
	let mut convert = |coords: &[geo_types::Coord<f64>]| -> Vec<[f64; 2]> {
		coords
			.iter()
			.map(|c| {
				let pt = world_to_lon_lat(c.x, c.y);
				bbox[0] = bbox[0].min(pt[0]);
				bbox[1] = bbox[1].min(pt[1]);
				bbox[2] = bbox[2].max(pt[0]);
				bbox[3] = bbox[3].max(pt[1]);
				pt
			})
			.collect()
	};
	let mut rings = vec![convert(&poly.exterior().0)];
	for hole in poly.interiors() {
		rings.push(convert(&hole.0));
	}
	(rings, bbox)
}

fn cell_coord(lon: f64, lat: f64) -> (u32, u32) {
	let scale = f64::from(1u32 << COMMERCIAL_CELL_ZOOM);
	let last = f64::from((1u32 << COMMERCIAL_CELL_ZOOM) - 1);
	let x = (world_x(lon) * scale).floor().clamp(0.0, last) as u32;
	let y = (world_y(lat) * scale).floor().clamp(0.0, last) as u32;
	(x, y)
}

fn cells_with_halo([west, south, east, north]: [f64; 4]) -> Vec<(u32, u32)> {
	let mid_lat = ((south + north) * 0.5).clamp(-85.0, 85.0);
	let halo_world = HALO_METERS / (40_075_016.686 * mid_lat.to_radians().cos().max(0.05));
	let scale = f64::from(1u32 << COMMERCIAL_CELL_ZOOM);
	let last = f64::from((1u32 << COMMERCIAL_CELL_ZOOM) - 1);
	let tile = |value: f64| (value * scale).floor().clamp(0.0, last) as u32;
	let (x0, x1) = (tile(world_x(west) - halo_world), tile(world_x(east) + halo_world));
	let (y0, y1) = (tile(world_y(north) - halo_world), tile(world_y(south) + halo_world));
	let mut cells = Vec::new();
	for y in y0..=y1 {
		for x in x0..=x1 {
			cells.push((x, y));
		}
	}
	cells
}

fn write_str(out: &mut Vec<u8>, s: &str) {
	out.extend_from_slice(&(s.len() as u32).to_le_bytes());
	out.extend_from_slice(s.as_bytes());
}

fn write_opt_str(out: &mut Vec<u8>, opt: Option<&str>) {
	match opt {
		Some(s) => {
			out.push(1);
			write_str(out, s);
		}
		None => out.push(0),
	}
}

fn write_opt_f64(out: &mut Vec<u8>, opt: Option<f64>) {
	match opt {
		Some(v) => {
			out.push(1);
			out.extend_from_slice(&v.to_le_bytes());
		}
		None => out.push(0),
	}
}

fn write_opt_i32(out: &mut Vec<u8>, opt: Option<i32>) {
	match opt {
		Some(v) => {
			out.push(1);
			out.extend_from_slice(&v.to_le_bytes());
		}
		None => out.push(0),
	}
}

struct Cursor<'a>(&'a [u8]);

impl Cursor<'_> {
	fn take(&mut self, len: usize) -> io::Result<&[u8]> {
		if self.0.len() < len {
			return Err(io::Error::new(
				io::ErrorKind::UnexpectedEof,
				"truncated commercial cell record",
			));
		}
		let (head, rest) = self.0.split_at(len);
		self.0 = rest;
		Ok(head)
	}

	fn u8(&mut self) -> io::Result<u8> {
		Ok(self.take(1)?[0])
	}

	fn u32(&mut self) -> io::Result<u32> {
		Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
	}

	fn i32(&mut self) -> io::Result<i32> {
		Ok(i32::from_le_bytes(self.take(4)?.try_into().unwrap()))
	}

	fn f64(&mut self) -> io::Result<f64> {
		Ok(f64::from_le_bytes(self.take(8)?.try_into().unwrap()))
	}

	fn str(&mut self) -> io::Result<String> {
		let len = self.u32()? as usize;
		String::from_utf8(self.take(len)?.to_vec()).map_err(io::Error::other)
	}

	fn opt_str(&mut self) -> io::Result<Option<String>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.str()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}

	fn opt_f64(&mut self) -> io::Result<Option<f64>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.f64()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}

	fn opt_i32(&mut self) -> io::Result<Option<i32>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.i32()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}
}

fn encode_building(home: bool, b: &BuildingInput) -> Vec<u8> {
	let mut out = Vec::with_capacity(256);
	out.push(if home {
		ITEM_BUILDING_HOME
	} else {
		ITEM_BUILDING_CONTEXT
	});
	write_str(&mut out, &b.id);
	out.extend_from_slice(&(b.rings.len() as u32).to_le_bytes());
	for ring in &b.rings {
		out.extend_from_slice(&(ring.len() as u32).to_le_bytes());
		for [lon, lat] in ring {
			out.extend_from_slice(&lon.to_le_bytes());
			out.extend_from_slice(&lat.to_le_bytes());
		}
	}
	for coord in b.bbox {
		out.extend_from_slice(&coord.to_le_bytes());
	}
	out.push(u8::from(b.is_part));
	out.push(u8::from(b.has_parts));
	write_opt_str(&mut out, b.building_id.as_deref());
	write_opt_str(&mut out, b.class.as_deref());
	write_opt_str(&mut out, b.subtype.as_deref());
	write_opt_f64(&mut out, b.height);
	write_opt_f64(&mut out, b.min_height);
	write_opt_i32(&mut out, b.num_floors);
	write_opt_str(&mut out, b.facade_color.as_deref());
	write_opt_str(&mut out, b.facade_material.as_deref());
	write_opt_str(&mut out, b.roof_color.as_deref());
	write_opt_str(&mut out, b.roof_material.as_deref());
	write_opt_str(&mut out, b.roof_shape.as_deref());
	write_opt_f64(&mut out, b.roof_height);
	write_opt_str(&mut out, b.roof_orientation.as_deref());
	write_opt_str(&mut out, b.source_dataset.as_deref());
	out.extend_from_slice(&(b.sources.len() as u32).to_le_bytes());
	for (ds, rid) in &b.sources {
		write_str(&mut out, ds);
		write_str(&mut out, rid);
	}
	out
}

fn encode_venue(v: &VenueInput) -> Vec<u8> {
	let mut out = Vec::with_capacity(96);
	out.push(ITEM_VENUE);
	write_str(&mut out, &v.id);
	write_opt_str(&mut out, v.name.as_deref());
	write_str(&mut out, &v.category);
	out.push(match v.kind {
		CommercialVenueKind::Dining => 0,
		CommercialVenueKind::Retail => 1,
		CommercialVenueKind::Entertainment => 2,
	});
	out.push(u8::from(v.is_mall_anchor));
	out.extend_from_slice(&v.confidence.to_le_bytes());
	out.extend_from_slice(&v.lon.to_le_bytes());
	out.extend_from_slice(&v.lat.to_le_bytes());
	out
}

enum CellItem {
	Building { home: bool, building: Box<BuildingInput> },
	Venue(VenueInput),
}

fn decode_item(bytes: &[u8]) -> io::Result<CellItem> {
	let mut c = Cursor(bytes);
	match c.u8()? {
		kind @ (ITEM_BUILDING_CONTEXT | ITEM_BUILDING_HOME) => {
			let id = c.str()?;
			let ring_count = c.u32()? as usize;
			let mut rings = Vec::with_capacity(ring_count);
			for _ in 0..ring_count {
				let pt_count = c.u32()? as usize;
				let mut ring = Vec::with_capacity(pt_count);
				for _ in 0..pt_count {
					ring.push([c.f64()?, c.f64()?]);
				}
				rings.push(ring);
			}
			let bbox = [c.f64()?, c.f64()?, c.f64()?, c.f64()?];
			let is_part = c.u8()? != 0;
			let has_parts = c.u8()? != 0;
			let building_id = c.opt_str()?;
			let class = c.opt_str()?;
			let subtype = c.opt_str()?;
			let height = c.opt_f64()?;
			let min_height = c.opt_f64()?;
			let num_floors = c.opt_i32()?;
			let facade_color = c.opt_str()?;
			let facade_material = c.opt_str()?;
			let roof_color = c.opt_str()?;
			let roof_material = c.opt_str()?;
			let roof_shape = c.opt_str()?;
			let roof_height = c.opt_f64()?;
			let roof_orientation = c.opt_str()?;
			let source_dataset = c.opt_str()?;
			let src_count = c.u32()? as usize;
			let mut sources = Vec::with_capacity(src_count);
			for _ in 0..src_count {
				sources.push((c.str()?, c.str()?));
			}
			Ok(CellItem::Building {
				home: kind == ITEM_BUILDING_HOME,
				building: Box::new(BuildingInput {
					id,
					rings,
					bbox,
					is_part,
					has_parts,
					building_id,
					class,
					subtype,
					height,
					min_height,
					num_floors,
					facade_color,
					facade_material,
					roof_color,
					roof_material,
					roof_shape,
					roof_height,
					roof_orientation,
					source_dataset,
					sources,
				}),
			})
		}
		ITEM_VENUE => {
			let id = c.str()?;
			let name = c.opt_str()?;
			let category = c.str()?;
			let kind = match c.u8()? {
				0 => CommercialVenueKind::Dining,
				1 => CommercialVenueKind::Retail,
				2 => CommercialVenueKind::Entertainment,
				other => return Err(io::Error::other(format!("invalid venue kind {other}"))),
			};
			let is_mall_anchor = c.u8()? != 0;
			let confidence = c.f64()?;
			let lon = c.f64()?;
			let lat = c.f64()?;
			Ok(CellItem::Venue(VenueInput {
				id,
				name,
				category,
				kind,
				is_mall_anchor,
				confidence,
				lon,
				lat,
			}))
		}
		other => Err(io::Error::other(format!("unknown commercial cell item tag {other}"))),
	}
}

/// Runs the open-data commercial area analysis per coarse `z9` Hilbert cell with a 200 m overlap halo, writing
/// `<out_dir>/commercial-areas.parquet` and `<out_dir>/theme=buildings/type={building,building_part}/data.parquet`.
pub fn run(
	buildings_path: &Path,
	places_path: &Path,
	out_dir: &Path,
	bounds: Option<[f64; 4]>,
) -> io::Result<CommercialReport> {
	let config = CommercialConfig::default();
	let scratch = tempfile::tempdir()?;
	// z9 Hilbert tile IDs span 87,381..=349,524; shifting by 12 gives ~65 monotonic spatial partitions so finished
	// partitions free scratch disk early while hrt-sort bounds open merge descriptors.
	let sorter = Sorter::with_key_partition_shift(scratch.path(), 128 << 20, 12);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<_>> = (0..=threads).map(|_| Mutex::new(sorter.writer())).collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let total_home_buildings = std::sync::atomic::AtomicUsize::new(0);
	let total_qualifying_venues = std::sync::atomic::AtomicUsize::new(0);

	hrt_sources::overture::read(buildings_path, bounds, |record| {
		let tags = &record.tags;
		let is_part = tags.get("type") == Some("building_part");
		let id = tags
			.get("id")
			.map(str::to_owned)
			.unwrap_or_else(|| format!("b-{}", record.id));
		let sources: Vec<(String, String)> = tags
			.0
			.iter()
			.filter_map(|(k, v)| k.strip_prefix("sources:").map(|ds| (ds.to_owned(), v.clone())))
			.collect();
		let push_poly = |poly: &Polygon<f64>, suffix: usize| {
			let (rings, bbox) = polygon_to_wgs_rings(poly);
			if rings.first().is_none_or(|r| r.len() < 4) {
				return;
			}
			let row_id = if suffix == 0 {
				id.clone()
			} else {
				format!("{id}#{suffix}")
			};
			let building = BuildingInput {
				id: row_id,
				rings,
				bbox,
				is_part,
				has_parts: tags.get("has_parts") == Some("true"),
				building_id: tags.get("building_id").map(str::to_owned),
				class: tags.get("class").map(str::to_owned),
				subtype: tags.get("subtype").map(str::to_owned),
				height: parse_double_or_null(tags.get("height")),
				min_height: parse_double_or_null(tags.get("min_height")),
				num_floors: parse_int_or_null(tags.get("num_floors")),
				facade_color: tags.get("facade_color").map(str::to_owned),
				facade_material: tags.get("facade_material").map(str::to_owned),
				roof_color: tags.get("roof_color").map(str::to_owned),
				roof_material: tags.get("roof_material").map(str::to_owned),
				roof_shape: tags.get("roof_shape").map(str::to_owned),
				roof_height: parse_double_or_null(tags.get("roof_height")),
				roof_orientation: tags.get("roof_orientation").map(str::to_owned),
				source_dataset: tags.get("source_dataset").map(str::to_owned),
				sources: sources.clone(),
			};
			let home = cell_coord((bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5);
			let cells = cells_with_halo(bbox);
			let home_bytes = encode_building(true, &building);
			let context_bytes = (cells.len() > 1).then(|| encode_building(false, &building));
			total_home_buildings.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
			let slot = rayon::current_thread_index().map_or(threads, |index| index.min(threads));
			let mut writer = writers[slot].lock().unwrap();
			for (cx, cy) in cells {
				let bytes = if (cx, cy) == home {
					home_bytes.as_slice()
				} else {
					context_bytes.as_deref().unwrap_or(home_bytes.as_slice())
				};
				if let Err(error) = writer.add(tile_id(COMMERCIAL_CELL_ZOOM, cx, cy), bytes) {
					failure.lock().unwrap().get_or_insert(error);
				}
			}
		};
		match &record.geometry {
			Geometry::Polygon(poly) => push_poly(poly, 0),
			Geometry::MultiPolygon(multi) => {
				for (i, poly) in multi.0.iter().enumerate() {
					push_poly(poly, i);
				}
			}
			_ => {}
		}
	})?;

	hrt_sources::overture::read(places_path, bounds, |record| {
		let Geometry::Point(pt) = record.geometry else {
			return;
		};
		let tags = &record.tags;
		let category = tags
			.get("category")
			.or_else(|| tags.get("categories.primary"))
			.or_else(|| tags.get("taxonomy.primary"))
			.or_else(|| tags.get("basic_category"));
		let status = tags.get("operating_status");
		let confidence = parse_double_or_null(tags.get("confidence"));
		let Some(class) = classify_commercial_venue(category, status, confidence, config.min_confidence) else {
			return;
		};
		let [lon, lat] = world_to_lon_lat(pt.x(), pt.y());
		let venue = VenueInput {
			id: tags
				.get("id")
				.or_else(|| tags.get("gers_id"))
				.map(str::to_owned)
				.unwrap_or_else(|| format!("v-{}", record.id)),
			name: tags
				.get("name")
				.or_else(|| tags.get("names.primary"))
				.map(str::to_owned),
			category: category.unwrap_or("").to_owned(),
			kind: class.kind,
			is_mall_anchor: class.is_mall_anchor,
			confidence: confidence.unwrap_or(0.85),
			lon,
			lat,
		};
		total_qualifying_venues.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
		let bytes = encode_venue(&venue);
		let slot = rayon::current_thread_index().map_or(threads, |index| index.min(threads));
		let mut writer = writers[slot].lock().unwrap();
		for (cx, cy) in cells_with_halo([lon, lat, lon, lat]) {
			if let Err(error) = writer.add(tile_id(COMMERCIAL_CELL_ZOOM, cx, cy), &bytes) {
				failure.lock().unwrap().get_or_insert(error);
			}
		}
	})?;

	for writer in writers {
		writer.into_inner().unwrap().finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}

	let mut out_writer = CommercialParquetWriter::new(out_dir)?;
	let mut report = CommercialReport {
		buildings_total: total_home_buildings.into_inner(),
		qualifying_venues: total_qualifying_venues.into_inner(),
		..CommercialReport::default()
	};
	let mut category_summary: BTreeMap<&'static str, usize> = BTreeMap::new();
	let mut next_cluster_id: i32 = 1;
	let mut cells_processed: usize = 0;

	let mut flush_cell = |cell_tid: u64,
	                      buildings: &mut Vec<BuildingInput>,
	                      is_home: &mut Vec<bool>,
	                      venues: &mut Vec<VenueInput>|
	 -> io::Result<()> {
		if !is_home.iter().any(|&h| h) {
			buildings.clear();
			is_home.clear();
			venues.clear();
			return Ok(());
		}
		cells_processed += 1;
		let (_, cx, cy) = hrt_pmtiles::tile_id_to_zxy(cell_tid);
		let mut analysis = analyze_commercial_areas(buildings, venues, &config);

		// Keep only areas whose midpoint lies in this cell and assign globally unique cluster IDs.
		let mut cluster_remap: HashMap<i32, i32> = HashMap::new();
		let mut home_areas: Vec<CommercialArea> = Vec::new();
		for mut area in analysis.areas {
			let mid = cell_coord((area.bbox[0] + area.bbox[2]) * 0.5, (area.bbox[1] + area.bbox[3]) * 0.5);
			let global_id = next_cluster_id;
			next_cluster_id += 1;
			cluster_remap.insert(area.cluster_id, global_id);
			if mid == (cx, cy) {
				area.cluster_id = global_id;
				*category_summary.entry(area.dominant_category).or_insert(0) += 1;
				home_areas.push(area);
			}
		}
		for (i, enrichment) in analysis.enrichments.iter_mut().enumerate() {
			if let Some(local_cid) = enrichment.cluster_id {
				if let Some(&global_cid) = cluster_remap.get(&local_cid) {
					enrichment.cluster_id = Some(global_cid);
				}
			}
			if is_home[i] && !enrichment.suppressed {
				if enrichment.venue_count > 0 {
					report.seed_buildings += 1;
				}
				if enrichment.cluster_id.is_some() {
					report.clustered_buildings += 1;
				}
			}
		}
		report.clusters_found += home_areas.len();
		report.contained_matches += analysis.report.contained_matches;
		report.snapped_matches += analysis.report.snapped_matches;
		report.ambiguous_venues += analysis.report.ambiguous_venues;
		report.unmatched_venues += analysis.report.unmatched_venues;
		report.adjacent_pairs += analysis.report.adjacent_pairs;
		report.adjacent_tint_collisions += analysis.report.adjacent_tint_collisions;

		out_writer.write_areas(&home_areas)?;
		out_writer.write_buildings_filtered(buildings, &analysis.enrichments, is_home)?;

		buildings.clear();
		is_home.clear();
		venues.clear();
		Ok(())
	};

	let mut current_cell: Option<u64> = None;
	let mut cell_buildings: Vec<BuildingInput> = Vec::new();
	let mut cell_is_home: Vec<bool> = Vec::new();
	let mut cell_venues: Vec<VenueInput> = Vec::new();

	for entry in sorter.merge()? {
		let (cell_tid, bytes) = entry?;
		if current_cell != Some(cell_tid) {
			if let Some(prev) = current_cell {
				flush_cell(prev, &mut cell_buildings, &mut cell_is_home, &mut cell_venues)?;
			}
			current_cell = Some(cell_tid);
		}
		match decode_item(&bytes)? {
			CellItem::Building { home, building } => {
				cell_buildings.push(*building);
				cell_is_home.push(home);
			}
			CellItem::Venue(venue) => cell_venues.push(venue),
		}
	}
	if let Some(prev) = current_cell {
		flush_cell(prev, &mut cell_buildings, &mut cell_is_home, &mut cell_venues)?;
	}
	out_writer.finish()?;

	eprintln!(
		"commercial analysis ({cells_processed} z{COMMERCIAL_CELL_ZOOM} cells): {} buildings, {} qualifying venues ({} contained, {} snapped, {} ambiguous, {} unmatched)",
		report.buildings_total,
		report.qualifying_venues,
		report.contained_matches,
		report.snapped_matches,
		report.ambiguous_venues,
		report.unmatched_venues,
	);
	eprintln!(
		"clusters: {} areas ({category_summary:?}), {} seed buildings, {} clustered buildings, {} adjacent pairs, {} tint collisions",
		report.clusters_found,
		report.seed_buildings,
		report.clustered_buildings,
		report.adjacent_pairs,
		report.adjacent_tint_collisions,
	);
	Ok(report)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn building_and_venue_cell_records_round_trip() {
		let building = BuildingInput {
			id: "b-1".into(),
			rings: vec![vec![
				[-0.128, 51.508],
				[-0.127, 51.508],
				[-0.127, 51.509],
				[-0.128, 51.508],
			]],
			bbox: [-0.128, 51.508, -0.127, 51.509],
			is_part: false,
			has_parts: false,
			building_id: None,
			class: Some("commercial".into()),
			subtype: None,
			height: Some(18.5),
			min_height: None,
			num_floors: Some(5),
			facade_color: Some("#ccbbaa".into()),
			facade_material: Some("brick".into()),
			roof_color: None,
			roof_material: None,
			roof_shape: Some("gabled".into()),
			roof_height: Some(3.0),
			roof_orientation: Some("along".into()),
			source_dataset: Some("OpenStreetMap".into()),
			sources: vec![("OpenStreetMap".into(), "w99@1".into())],
		};
		match decode_item(&encode_building(true, &building)).unwrap() {
			CellItem::Building { home, building: got } => {
				assert!(home);
				assert_eq!(got.id, "b-1");
				assert_eq!(got.roof_orientation.as_deref(), Some("along"));
				assert_eq!(got.sources, vec![("OpenStreetMap".into(), "w99@1".into())]);
			}
			CellItem::Venue(_) => panic!("expected building"),
		}

		let venue = VenueInput {
			id: "v-1".into(),
			name: Some("Coffee".into()),
			category: "coffee_shop".into(),
			kind: CommercialVenueKind::Dining,
			is_mall_anchor: false,
			confidence: 0.92,
			lon: -0.1275,
			lat: 51.5085,
		};
		match decode_item(&encode_venue(&venue)).unwrap() {
			CellItem::Venue(got) => {
				assert_eq!(got.id, "v-1");
				assert_eq!(got.kind, CommercialVenueKind::Dining);
				assert!((got.confidence - 0.92).abs() < 1e-12);
			}
			CellItem::Building { .. } => panic!("expected venue"),
		}
	}

	#[test]
	fn halo_spans_adjacent_z9_cells_across_cell_boundary() {
		// z9 tile x=256 boundary lies at lon = 0.0° (Greenwich).
		let cells = cells_with_halo([-0.0005, 51.5, 0.0005, 51.5005]);
		assert!(cells.iter().any(|(x, _)| *x == 255));
		assert!(cells.iter().any(|(x, _)| *x == 256));
	}
}
