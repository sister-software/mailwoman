// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `hrt building-tiles`: an archive of compact building tiles across coarse z12/z13 tiers and full-detail z14 tiles,
//! from a synced Overture `theme=buildings/` directory. `hrt_profile::building_buffers` describes the tile body.
//!
//! The build runs in three phases:
//! 1. With an OpenStreetMap file, it reads the tags of every building and building part, keyed by way or relation id,
//!    and every road line, indexed by the z14 tiles within [`MARGIN_METERS`] of it.
//! 2. It reads the Overture rows. Each row joins the OpenStreetMap tags of the element its `sources:OpenStreetMap` tag
//!    names, as `osm:<key>` tags, and goes to the sort under the z14 tile of each of its polygons. A row also goes, as
//!    context, to every other tile within [`MARGIN_METERS`] of it, so a wall on a tile edge sees its neighbors.
//! 3. For each z14 tile, it draws every footprint and road surface onto a grid of one cell per meter, unifies
//!    multi-part assembly colors and classifies each building's walls with `hrt_profile::facade_plan`, writes the z14
//!    records, and emits simplified coarse records into z12 and z13 tiles in ascending PMTiles order.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use geo_types::{Coord, Geometry, LineString, MultiPolygon, Polygon};
use hrt_facade::{FacadeInput, FacadeStyle, NeighborFacts, Outline, RoofType};
use hrt_osm::{ElementKind, Tags};
use hrt_pmtiles::{Compression, TileType, Writer, WriterOptions};
use hrt_profile::building_buffers::{
	building_draft, coarse_records_in_z14_tile, district_cell_byte, draft_records, home_tile, pack_optional_color,
	quantize_polygon, tile_body, unit_meters, BuildingDraft, CoarseTier, RoofShape, RoofSpec, COMMERCIAL_TINT_BIT,
	EXTENT, STYLE_BYTES, TILE_ZOOM, UNRESOLVED_STYLE,
};
use hrt_profile::facade_plan::{
	compute_facade_plan, fill_cells, highway_block_range, stamp_road, surface_highway_type, Bitmap, FacadeClass,
	FacadePlan, Neighborhood,
};
use hrt_sort::Sorter;
use rayon::prelude::*;

use crate::osm_style_store::{encode_style_tags, pack_key, OsmStyleStore};

/// How far around a tile, in meters, the grid reaches for neighbor footprints and road surfaces. It covers Arnis's
/// 8 m street setback, its 2-cell party test and a road's widest half-width of 8 m.
pub const MARGIN_METERS: f64 = 24.0;
/// z14 tiles processed and gzipped together on rayon's threads before their bodies are written in tile order.
const TILES_PER_BATCH: usize = 512;
/// Coarse z12/z13 tiles sorted and gzipped together on rayon's threads before appending to the archive.
const COARSE_TILES_PER_BATCH: usize = 512;
/// Minimum interval between progress lines emitted during the z14 tile merge and encode pass.
const PROGRESS_INTERVAL: Duration = Duration::from_secs(60);
/// The OpenStreetMap keys a building keeps for style resolution.
const OSM_STYLE_KEYS: &[&str] = &[
	"building",
	"building:part",
	"building:levels",
	"building:min_level",
	"building:colour",
	"building:material",
	"building:architecture",
	"building:use",
	"roof:shape",
	"roof:colour",
	"roof:material",
	"roof:levels",
	"roof:height",
	"roof:angle",
	"roof:direction",
	"roof:orientation",
	"height",
	"min_height",
	"start_date",
	"construction_date",
	"historic",
	"heritage",
	"tourism",
	"wikidata",
	"amenity",
	"shop",
	"office",
	"name",
];
/// The OpenStreetMap keys a road keeps for its surface width.
const OSM_ROAD_KEYS: &[&str] = &[
	"highway",
	"construction",
	"area",
	"indoor",
	"aeroway",
	"man_made",
	"level",
	"tunnel",
	"lanes",
	"width",
];

/// Per-zoom tile, record, and gzipped-body byte counts written to the archive.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ZoomStats {
	pub zoom: u8,
	pub tiles: u64,
	pub records: u64,
	pub body_bytes: u64,
}

/// What a build wrote.
#[derive(Default)]
pub struct Report {
	pub rows: u64,
	pub osm_buildings: u64,
	pub osm_roads: u64,
	pub joined: u64,
	pub records: u64,
	pub tiles: u64,
	pub coarse_records: u64,
	pub coarse_tiles: u64,
	pub by_zoom: Vec<ZoomStats>,
	pub archive_bytes: u64,
	/// Exterior edges by class: street, rear, party, open.
	pub edges: [u64; 4],
	pub attached: u64,
	pub enclosed: u64,
}

/// A road line in world coordinates with its surface half-width in meters.
struct RoadLine {
	points: Vec<[f64; 2]>,
	half_width: i32,
}

/// Tag byte identifying a road-mask record inside the z14 external sorter (`0` and `1` are context/home buildings).
const RECORD_KIND_ROAD: u8 = 2;

/// Encodes one road polyline for streaming through the z14 external sorter.
fn encode_road(half_width: i32, points: &[[f64; 2]]) -> Vec<u8> {
	let mut out = Vec::with_capacity(1 + 4 + 4 + points.len() * 16);
	out.push(RECORD_KIND_ROAD);
	out.extend_from_slice(&half_width.to_le_bytes());
	out.extend_from_slice(&(points.len() as u32).to_le_bytes());
	for [x, y] in points {
		out.extend_from_slice(&x.to_le_bytes());
		out.extend_from_slice(&y.to_le_bytes());
	}
	out
}

fn decode_road(bytes: &[u8]) -> io::Result<RoadLine> {
	let mut reader = Reader(bytes);
	let kind = reader.take(1)?[0];
	if kind != RECORD_KIND_ROAD {
		return Err(io::Error::other(format!("expected road record kind 2, got {kind}")));
	}
	let half_width = i32::from_le_bytes(reader.take(4)?.try_into().unwrap());
	let point_count = reader.u32()? as usize;
	let mut points = Vec::with_capacity(point_count);
	for _ in 0..point_count {
		points.push([reader.f64()?, reader.f64()?]);
	}
	Ok(RoadLine { points, half_width })
}

enum SortedTileItem {
	Building(SortedRow),
	Road(RoadLine),
}

fn decode_item(bytes: &[u8]) -> io::Result<SortedTileItem> {
	match bytes.first().copied() {
		Some(0 | 1) => Ok(SortedTileItem::Building(decode_row(bytes)?)),
		Some(RECORD_KIND_ROAD) => Ok(SortedTileItem::Road(decode_road(bytes)?)),
		other => Err(io::Error::other(format!("unknown sorted tile item tag: {other:?}"))),
	}
}

/// The z14 tiles whose square, widened by `margin` world units, meets the world-coordinate box.
fn tiles_near([min_x, min_y, max_x, max_y]: [f64; 4], margin: f64) -> impl Iterator<Item = (u32, u32)> {
	let scale = f64::from(1u32 << TILE_ZOOM);
	let last = f64::from((1u32 << TILE_ZOOM) - 1);
	let tile = |value: f64| (value * scale).floor().clamp(0.0, last) as u32;
	let (x0, x1) = (tile(min_x - margin), tile(max_x + margin));
	let (y0, y1) = (tile(min_y - margin), tile(max_y + margin));
	(y0..=y1).flat_map(move |y| (x0..=x1).map(move |x| (x, y)))
}

/// `MARGIN_METERS` in world units at world row `y`.
fn margin_world(y: f64) -> f64 {
	let latitude = hrt_osm::coords::world_lat(y);
	MARGIN_METERS / (40_075_016.686 * latitude.to_radians().cos())
}

fn bounds_of(points: impl Iterator<Item = Coord>) -> [f64; 4] {
	points.fold(
		[f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
		|[a, b, c, d], p| [a.min(p.x), b.min(p.y), c.max(p.x), d.max(p.y)],
	)
}

/// Whether a world-coordinate box meets `bounds` in degrees, widened by the margin.
fn meets(box_: [f64; 4], bounds: Option<[f64; 4]>) -> bool {
	let Some([west, south, east, north]) = bounds else {
		return true;
	};
	let margin = margin_world((box_[1] + box_[3]) / 2.0);
	let (x0, x1) = (
		hrt_osm::coords::world_x(west) - margin,
		hrt_osm::coords::world_x(east) + margin,
	);
	let (y0, y1) = (
		hrt_osm::coords::world_y(north) - margin,
		hrt_osm::coords::world_y(south) + margin,
	);
	box_[0] <= x1 && box_[2] >= x0 && box_[1] <= y1 && box_[3] >= y0
}

/// Streams OpenStreetMap building style tags into a disk-backed [`OsmStyleStore`] and streams road polylines
/// directly into `z14_sorter` so `Pass1` (`NodeStore`) drops before Overture ingestion and global heap maps stay
/// bounded at planet scale.
fn ingest_osm(
	path: &Path,
	bounds: Option<[f64; 4]>,
	scratch: &Path,
	z14_sorter: &Sorter,
) -> io::Result<(OsmStyleStore, u64)> {
	let tag_scratch = tempfile::tempdir_in(scratch)?;
	let tag_sorter = Sorter::new(tag_scratch.path(), 128 << 20);
	let threads = rayon::current_num_threads();
	let osm_roads = std::sync::atomic::AtomicU64::new(0);
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	{
		let state = hrt_osm::reader::pass1(path, |_| false)?;
		let tag_writers: Vec<Mutex<_>> = (0..=threads).map(|_| Mutex::new(tag_sorter.writer())).collect();
		let z14_writers: Vec<Mutex<_>> = (0..=threads).map(|_| Mutex::new(z14_sorter.writer())).collect();
		hrt_osm::reader::pass2(path, &state, |feature| {
			let tag = |key: &str| feature.tags.get(key).map(str::to_owned);
			let kind = match feature.kind {
				ElementKind::Way => 'w',
				ElementKind::Relation => 'r',
				_ => return,
			};
			let slot = rayon::current_thread_index().map_or(threads, |index| index.min(threads));
			if feature.tags.get("building").is_some() || feature.tags.get("building:part").is_some() {
				let in_bounds = match bounds {
					None => true,
					Some([west, south, east, north]) => match feature.representative_lon_lat_and_bbox() {
						Ok((_, [w, s, e, n])) => {
							const MARGIN_DEG: f64 = 0.002;
							w <= east + MARGIN_DEG
								&& e >= west - MARGIN_DEG
								&& s <= north + MARGIN_DEG
								&& n >= south - MARGIN_DEG
						}
						Err(_) => true,
					},
				};
				if in_bounds {
					if let Some(key) = pack_key(kind, feature.id) {
						let payload = encode_style_tags(feature.tags, OSM_STYLE_KEYS);
						let mut writer = tag_writers[slot].lock().unwrap();
						if let Err(error) = writer.add(key, &payload) {
							failure.lock().unwrap().get_or_insert(error);
						}
					}
				}
			}
			if kind != 'w' || !feature.can_be_line() {
				return;
			}
			let Some(highway) = surface_highway_type(&tag) else {
				return;
			};
			let Ok(line) = feature.line() else {
				return;
			};
			let box_ = bounds_of(line.0.iter().copied());
			if !meets(box_, bounds) {
				return;
			}
			let road_tags = |key: &str| {
				OSM_ROAD_KEYS
					.contains(&key)
					.then(|| feature.tags.get(key).map(str::to_owned))
					.flatten()
			};
			let points: Vec<[f64; 2]> = line.0.iter().map(|point| [point.x, point.y]).collect();
			let half_width = highway_block_range(&highway, &road_tags);
			let encoded = encode_road(half_width, &points);
			osm_roads.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
			let mut writer = z14_writers[slot].lock().unwrap();
			for (x, y) in tiles_near(box_, margin_world((box_[1] + box_[3]) / 2.0)) {
				if let Err(error) = writer.add(hrt_pmtiles::tile_id(TILE_ZOOM, x, y), &encoded) {
					failure.lock().unwrap().get_or_insert(error);
				}
			}
		})?;
		for writer in tag_writers {
			writer.into_inner().unwrap().finish()?;
		}
		for writer in z14_writers {
			writer.into_inner().unwrap().finish()?;
		}
		// `state` (`NodeStore`) drops here before the style store merges or Overture rows are read.
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}
	let style_store = OsmStyleStore::build_from_sorter(tag_sorter, tempfile::tempfile_in(scratch)?)?;
	Ok((style_store, osm_roads.into_inner()))
}

/// The `(kind, id)` an Overture `sources:OpenStreetMap` record id names, such as `w783697382@1`.
fn osm_element(record_id: &str) -> Option<(char, i64)> {
	let kind = record_id.chars().next()?;
	let id = record_id[1..].split('@').next()?.parse().ok()?;
	matches!(kind, 'w' | 'r').then_some((kind, id))
}

/// A row as the sort stores it: whether this tile is its home, its tags and its polygons in world coordinates.
struct SortedRow {
	home: bool,
	id: i64,
	tags: Tags,
	polygons: Vec<Polygon>,
}

fn write_text(out: &mut Vec<u8>, text: &str) {
	out.extend_from_slice(&(text.len() as u32).to_le_bytes());
	out.extend_from_slice(text.as_bytes());
}

fn encode_row(home: bool, id: i64, tags: &Tags, polygons: &[Polygon]) -> Vec<u8> {
	let mut out = vec![u8::from(home)];
	out.extend_from_slice(&id.to_le_bytes());
	out.extend_from_slice(&(tags.0.len() as u32).to_le_bytes());
	for (key, value) in &tags.0 {
		write_text(&mut out, key);
		write_text(&mut out, value);
	}
	out.extend_from_slice(&(polygons.len() as u32).to_le_bytes());
	for polygon in polygons {
		let rings: Vec<&LineString> = std::iter::once(polygon.exterior()).chain(polygon.interiors()).collect();
		out.extend_from_slice(&(rings.len() as u32).to_le_bytes());
		for ring in rings {
			out.extend_from_slice(&(ring.0.len() as u32).to_le_bytes());
			for point in &ring.0 {
				out.extend_from_slice(&point.x.to_le_bytes());
				out.extend_from_slice(&point.y.to_le_bytes());
			}
		}
	}
	out
}

/// A cursor over a sorted row's bytes.
struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
	fn take(&mut self, count: usize) -> io::Result<&[u8]> {
		if self.0.len() < count {
			return Err(io::Error::other("a sorted building row ends early"));
		}
		let (head, rest) = self.0.split_at(count);
		self.0 = rest;
		Ok(head)
	}

	fn u32(&mut self) -> io::Result<u32> {
		Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
	}

	fn f64(&mut self) -> io::Result<f64> {
		Ok(f64::from_le_bytes(self.take(8)?.try_into().unwrap()))
	}

	fn text(&mut self) -> io::Result<String> {
		let length = self.u32()? as usize;
		String::from_utf8(self.take(length)?.to_vec()).map_err(io::Error::other)
	}
}

fn decode_row(bytes: &[u8]) -> io::Result<SortedRow> {
	let mut reader = Reader(bytes);
	let home = reader.take(1)?[0] == 1;
	let id = i64::from_le_bytes(reader.take(8)?.try_into().unwrap());
	let tag_count = reader.u32()?;
	let mut tags = Vec::with_capacity(tag_count as usize);
	for _ in 0..tag_count {
		tags.push((reader.text()?, reader.text()?));
	}
	let polygon_count = reader.u32()?;
	let mut polygons = Vec::with_capacity(polygon_count as usize);
	for _ in 0..polygon_count {
		let ring_count = reader.u32()?;
		let mut rings = Vec::with_capacity(ring_count as usize);
		for _ in 0..ring_count {
			let point_count = reader.u32()?;
			let mut points = Vec::with_capacity(point_count as usize);
			for _ in 0..point_count {
				points.push(Coord {
					x: reader.f64()?,
					y: reader.f64()?,
				});
			}
			rings.push(LineString(points));
		}
		let mut rings = rings.into_iter();
		let exterior = rings.next().unwrap_or_else(|| LineString(Vec::new()));
		polygons.push(Polygon::new(exterior, rings.collect()));
	}
	Ok(SortedRow {
		home,
		id,
		tags: Tags(tags),
		polygons,
	})
}

/// A ring in tile units as grid cells of one meter.
fn cells(ring: &[[i16; 2]], unit: f64) -> Vec<(i32, i32)> {
	ring.iter()
		.map(|[x, y]| {
			(
				(f64::from(*x) * unit).round() as i32,
				(f64::from(*y) * unit).round() as i32,
			)
		})
		.collect()
}

/// The tags Arnis reads for a building: the Overture row's columns as `hrt_facade::overture_tags` maps them, with the
/// joined OpenStreetMap tags (`osm:<key>`) taking precedence, as Arnis reads a mapped way's own tags.
fn facade_tags(tags: &Tags) -> hrt_facade::Tags {
	let number = |key: &str| tags.get(key).and_then(|text| text.parse::<f64>().ok());
	let mut out = hrt_facade::overture_tags(
		tags.get("subtype"),
		tags.get("class"),
		number("height").filter(|_| !ignores_overture_height(tags)),
		number("num_floors").map(|floors| floors as i32),
		number("min_height"),
		tags.get("roof_shape"),
		tags.get("roof_material"),
		tags.get("roof_orientation"),
		number("roof_height"),
		tags.get("facade_color"),
		tags.get("roof_color"),
		tags.get("facade_material"),
		true,
	);
	if tags.get("type") == Some("building_part") {
		out.insert("building:part".to_owned(), "yes".to_owned());
	}
	for (key, value) in &tags.0 {
		if let Some(osm_key) = key.strip_prefix("osm:") {
			out.insert(osm_key.to_owned(), value.clone());
		}
	}
	out
}

/// Whether a building's Overture height is set aside for the style's inferred height: a garage, carport or shed that
/// OpenStreetMap gives no height or level count of its own.
///
/// Overture takes these classes' heights from USGS Lidar, which over a small outbuilding often measures the trees
/// above it. In Detroit's 2026-10-21.0 rows, 12,812 of 70,164 garages stand 12 m or taller, and USGS Lidar supplied
/// the height of 12,807 of those.
fn ignores_overture_height(tags: &Tags) -> bool {
	matches!(tags.get("class"), Some("garage" | "garages" | "carport" | "shed"))
		&& ["osm:height", "osm:building:levels"]
			.iter()
			.all(|key| tags.get(key).is_none())
}

/// The seed Arnis would give the building: its OpenStreetMap way, or relation's first outer ring, or else its GERS id.
fn facade_seed(tags: &Tags) -> u64 {
	match tags.get("sources:OpenStreetMap").and_then(osm_element) {
		Some(('w', id)) => hrt_facade::seed_for_osm_way(id as u64),
		Some((_, id)) => hrt_facade::seed_for_relation_ring(id as u64, 0),
		None => hrt_facade::seed_for_overture_id(tags.get("id").unwrap_or_default()),
	}
}

/// A resolved style as the record's style bytes, described at `hrt_profile::building_buffers::STYLE_BYTES`.
fn style_bytes(style: &FacadeStyle) -> [u8; STYLE_BYTES] {
	let meters = |value: i32| value.clamp(0, 254) as u8;
	let flags = [
		style.has_windows,
		style.has_parapet,
		style.use_horizontal_windows,
		style.use_accent_lines,
		style.use_accent_roof_line,
		style.is_tall_building,
		style.use_vertical_accent,
		style.generate_roof,
	]
	.iter()
	.enumerate()
	.fold(0u8, |flags, (bit, set)| flags | u8::from(*set) << bit);
	[
		style.wall.index(),
		style.trim.index(),
		style.accent.index(),
		style.glass.index(),
		style.spandrel.index(),
		style.base_course.map_or(UNRESOLVED_STYLE, |block| block.index()),
		style.shop_frame.index(),
		style.roof_block.unwrap_or(style.roof_cover.base).index(),
		style.category as u8,
		style.window_archetype as u8,
		style.ground as u8,
		meters(style.bays.window),
		meters(style.bays.pier),
		meters(style.bays.corner),
		meters(style.floor_cycle),
		flags,
	]
}

/// A compass bearing from a `roof:direction` value, as Arnis's `parse_roof_direction_degrees` reads one.
fn roof_direction_degrees(value: &str) -> Option<f64> {
	let degrees = match value.trim().to_ascii_lowercase().as_str() {
		"n" | "north" => 0.0,
		"ne" => 45.0,
		"e" | "east" => 90.0,
		"se" => 135.0,
		"s" | "south" => 180.0,
		"sw" => 225.0,
		"w" | "west" => 270.0,
		"nw" => 315.0,
		other => other.parse::<f64>().ok()?,
	};
	degrees.is_finite().then(|| degrees.rem_euclid(360.0))
}

/// The roof a resolved style draws, with the tags Arnis's `generate_roof` reads: `roof:height` for the rise,
/// `roof:levels` for a mansard's steep band and `roof:direction` for a skillion. A skillion without a direction falls
/// across the footprint's narrower axis, toward the side a seeded coin picks, as Arnis's `generate_skillion_roof` does.
fn roof_spec(style: &FacadeStyle, group: &StyleGroup, exterior: &[(i32, i32)]) -> RoofSpec {
	let shape = if style.generate_roof {
		match style.roof_type {
			RoofType::Gabled => RoofShape::Gabled,
			RoofType::Hipped => RoofShape::Hipped,
			RoofType::HalfHipped => RoofShape::HalfHipped,
			RoofType::Gambrel => RoofShape::Gambrel,
			RoofType::Round => RoofShape::Round,
			RoofType::Mansard => RoofShape::Mansard,
			RoofType::Skillion => RoofShape::Skillion,
			RoofType::Pyramidal => RoofShape::Pyramidal,
			RoofType::Dome => RoofShape::Dome,
			RoofType::Cone => RoofShape::Cone,
			RoofType::Onion => RoofShape::Onion,
			RoofType::Flat => RoofShape::Flat,
		}
	} else {
		RoofShape::Flat
	};
	let tag = |key: &str| group.tags.get(key).map(String::as_str);
	let skillion_bearing = tag("roof:direction")
		.and_then(roof_direction_degrees)
		.unwrap_or_else(|| {
			let (min_x, max_x) = exterior
				.iter()
				.fold((i32::MAX, i32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
			let (min_z, max_z) = exterior
				.iter()
				.fold((i32::MAX, i32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
			let flip = rand::Rng::random_bool(
				&mut hrt_facade::rng::element_rng(group.element_id ^ 0x5C11_1104_D129_0000),
				0.5,
			);
			match (max_x - min_x <= max_z - min_z, flip) {
				(true, true) => 270.0,
				(true, false) => 90.0,
				(false, true) => 0.0,
				(false, false) => 180.0,
			}
		});
	RoofSpec {
		shape,
		stated_rise: tag("roof:height").and_then(|text| text.trim().trim_end_matches('m').trim().parse().ok()),
		steep: style.category == hrt_facade::BuildingCategory::Religious,
		skillion_bearing,
		mansard_steep: tag("roof:levels")
			.and_then(|text| text.trim().parse::<f64>().ok())
			.map_or(4.0, |levels| (levels * 3.0).round().clamp(3.0, 6.0)),
	}
}

/// The longitude and latitude of a polygon's bounding-box center.
fn center(polygon: &Polygon) -> (f64, f64) {
	let box_ = bounds_of(polygon.exterior().0.iter().copied());
	(
		(box_[0] + box_[2]) / 2.0 * 360.0 - 180.0,
		hrt_osm::coords::world_lat((box_[1] + box_[3]) / 2.0),
	)
}

/// The facade tags a part without a material or color of its own takes from a masonry building, as Arnis's
/// `inherit_masonry_facade_tags` gives them.
const FACADE_KEYS: [&str; 5] = [
	"building:material",
	"building:facade:material",
	"facade:material",
	"building:colour",
	"colour",
];

/// Whether a building's facade is masonry: brick, stone, plaster, render or concrete, as Arnis tests it.
fn masonry(tags: &hrt_facade::Tags) -> bool {
	tags.get("building:material")
		.or_else(|| tags.get("building:facade:material"))
		.is_some_and(|material| {
			let normalized: String = material
				.chars()
				.filter(|c| !c.is_whitespace() && *c != '_' && *c != '-')
				.flat_map(char::to_lowercase)
				.collect();
			matches!(
				normalized.as_str(),
				"brick"
					| "bricks" | "stone"
					| "naturalstone"
					| "limestone" | "sandstone"
					| "marble" | "granite"
					| "plaster" | "stucco"
					| "render" | "concrete"
			)
		})
}

/// What a building's style resolution shares with the rest of its group.
struct StyleGroup {
	/// The group seed: a part's carries its building's style hint, year and housing mark.
	seed: u64,
	element_id: u64,
	tags: hrt_facade::Tags,
	/// Where the district cell is taken: the building's center, so every part shares one district.
	district_center: (f64, f64),
	/// Unified fallback district byte (commercial tint or 128 m palette cell) shared by every part in the assembly.
	district: u8,
	/// Inherited parent facade color when a part carries none of its own.
	wall_color: Option<u32>,
	/// Inherited parent roof color when a part carries none of its own.
	roof_color: Option<u32>,
}

/// Reads an optional `commercial_tint` (0..=5) packed with [`COMMERCIAL_TINT_BIT`].
fn commercial_tint_byte(tags: &Tags) -> Option<u8> {
	tags.get("commercial_tint")
		.and_then(|text| text.parse::<u8>().ok())
		.filter(|&tint| tint <= 5)
		.map(|tint| COMMERCIAL_TINT_BIT | tint)
}

/// The style group of a building, or of a part whose building is among `rows`, as Arnis's `osm_parser` groups the
/// parts of a building under its outline.
fn style_group(row: &SortedRow, polygon: &Polygon, rows: &[SortedRow], by_id: &HashMap<&str, usize>) -> StyleGroup {
	let mut tags = facade_tags(&row.tags);
	let element_id = facade_seed(&row.tags);
	let parent = (row.tags.get("type") == Some("building_part"))
		.then(|| row.tags.get("building_id"))
		.flatten()
		.and_then(|id| by_id.get(id))
		.map(|&index| &rows[index]);
	let Some(parent) = parent else {
		let district_center = center(polygon);
		let district =
			commercial_tint_byte(&row.tags).unwrap_or_else(|| district_cell_byte(district_center.0, district_center.1));
		return StyleGroup {
			seed: element_id,
			element_id,
			tags,
			district_center,
			district,
			wall_color: None,
			roof_color: None,
		};
	};
	let outline = facade_tags(&parent.tags);
	let mut hint = hrt_facade::seed::building_style_hint(&outline);
	if hint == hrt_facade::StyleHint::None {
		hint = hrt_facade::seed::building_style_hint(&tags);
	}
	let seed = hrt_facade::part_group_seed(
		facade_seed(&parent.tags),
		hint,
		hrt_facade::seed::year_for_parts(&outline),
		hrt_facade::seed::is_housing_type(&outline),
	);
	if masonry(&outline) && !FACADE_KEYS.iter().any(|key| tags.contains_key(*key)) {
		for key in FACADE_KEYS {
			if let Some(value) = outline.get(key) {
				tags.insert(key.to_owned(), value.clone());
			}
		}
	}
	let district_center = parent.polygons.first().map_or_else(|| center(polygon), center);
	let district = commercial_tint_byte(&parent.tags)
		.or_else(|| commercial_tint_byte(&row.tags))
		.unwrap_or_else(|| district_cell_byte(district_center.0, district_center.1));
	let wall_color = pack_optional_color(
		parent
			.tags
			.get("facade_color")
			.or_else(|| parent.tags.get("osm:building:colour")),
	);
	let roof_color = pack_optional_color(
		parent
			.tags
			.get("roof_color")
			.or_else(|| parent.tags.get("osm:roof:colour")),
	);
	StyleGroup {
		seed,
		element_id,
		tags,
		district_center,
		district,
		wall_color,
		roof_color,
	}
}

/// Resolves a draft's style from its first polygon's exterior and facade plan, and applies it.
fn resolve_style(
	draft: &mut BuildingDraft,
	group: &StyleGroup,
	exterior: &[(i32, i32)],
	fill: usize,
	plan: &FacadePlan,
) {
	let Some(first) = draft.polygons.first() else {
		return;
	};
	let (lon, lat) = center(first);
	let mut nodes = exterior.to_vec();
	nodes.push(exterior[0]);
	let style = hrt_facade::resolve(&FacadeInput {
		seed: group.seed,
		element_id: group.element_id,
		tags: &group.tags,
		outline: Outline { nodes, cells: fill },
		lon,
		lat,
		district_cell: hrt_facade::district_cell(group.district_center.0, group.district_center.1),
		relation_levels: None,
		neighbors: Some(NeighborFacts {
			attached: plan.attached,
			enclosed: plan.enclosed,
			has_any_street: plan.has_any_street,
			street_corner: plan.corner.is_some(),
		}),
		has_mapped_entrance: false,
	});
	let inferred = (!draft.has_height())
		.then(|| style.inferred_height.map(f64::from))
		.flatten();
	draft.apply_style(style_bytes(&style), inferred, roof_spec(&style, group, exterior));
}

/// What one tile's processing wrote.
#[derive(Default)]
struct TileOutput {
	records: Vec<Vec<u8>>,
	coarse: Vec<(u64, Vec<u8>)>,
	edges: [u64; 4],
	attached: u64,
	enclosed: u64,
}

/// Classifies and writes the home buildings of tile `(tx, ty)` among the rows the sort gave it, and emits simplified
/// coarse-tier records for every polygon whose z14 home tile is `(tx, ty)`.
fn process_tile(
	(tx, ty): (u32, u32),
	rows: &[SortedRow],
	tile_roads: &[RoadLine],
	coarse_tiers: &[CoarseTier],
) -> TileOutput {
	let tile_id = hrt_pmtiles::tile_id(TILE_ZOOM, tx, ty);
	let unit = unit_meters(ty);
	let nodes = hrt_osm::NodeStore::default();
	let drafts: Vec<_> = rows
		.iter()
		.map(|row| {
			let feature = hrt_osm::SourceFeature::fixed(
				row.id,
				ElementKind::Other,
				("overture_buildings", ""),
				&row.tags,
				Geometry::MultiPolygon(MultiPolygon(row.polygons.clone())),
				&nodes,
			);
			building_draft(&hrt_profile::Input::new(&feature))
		})
		.collect();
	// Each polygon's exterior in grid cells, with its row's group.
	let mut exteriors: Vec<(i64, Vec<(i32, i32)>)> = Vec::new();
	for draft in drafts.iter().flatten() {
		for polygon in &draft.polygons {
			if let Some(rings) = quantize_polygon(polygon, (tx, ty)) {
				exteriors.push((draft.group, cells(&rings[0], unit)));
			}
		}
	}
	let margin = MARGIN_METERS.ceil() as i32;
	let side = (EXTENT * unit).ceil() as i32;
	let (mut min, mut max) = ((-margin, -margin), (side + margin, side + margin));
	for (_, ring) in &exteriors {
		for &(x, z) in ring {
			min = (min.0.min(x - margin), min.1.min(z - margin));
			max = (max.0.max(x + margin), max.1.max(z + margin));
		}
	}
	let mut footprints = Bitmap::new(min, max);
	let mut own: HashMap<i64, HashSet<(i32, i32)>> = HashMap::new();
	for (group, ring) in &exteriors {
		let fill = fill_cells(ring);
		for &(x, z) in &fill {
			footprints.set(x, z);
		}
		own.entry(*group).or_default().extend(fill);
	}
	let mut roads = Bitmap::new(min, max);
	let scale = f64::from(1u32 << TILE_ZOOM);
	for road in tile_roads {
		let points: Vec<(i32, i32)> = road
			.points
			.iter()
			.map(|[x, y]| {
				(
					((x * scale - f64::from(tx)) * EXTENT * unit).round() as i32,
					((y * scale - f64::from(ty)) * EXTENT * unit).round() as i32,
				)
			})
			.collect();
		stamp_road(&mut roads, &points, road.half_width);
	}
	let near = Neighborhood {
		footprints: &footprints,
		roads: &roads,
	};
	let empty = HashSet::new();
	// Every row in the tile, home or context, by GERS id, so a part finds its building.
	let by_id: HashMap<&str, usize> = rows
		.iter()
		.enumerate()
		.filter_map(|(index, row)| Some((row.tags.get("id")?, index)))
		.collect();
	let mut output = TileOutput::default();
	for (row, draft) in rows.iter().zip(drafts) {
		let (true, Some(mut draft)) = (row.home, draft) else {
			continue;
		};
		let Some(first) = draft.polygons.first().cloned() else {
			continue;
		};
		let group = style_group(row, &first, rows, &by_id);
		draft.unify_assembly(group.district, group.wall_color, group.roof_color);
		if home_tile(&first) == (tx, ty) {
			if let Some(rings) = quantize_polygon(&first, (tx, ty)) {
				let exterior = cells(&rings[0], unit);
				let plan = compute_facade_plan(&exterior, own.get(&draft.group).unwrap_or(&empty), &near);
				let fill = fill_cells(&exterior).len();
				if ignores_overture_height(&row.tags) {
					draft.clear_height();
				}
				resolve_style(&mut draft, &group, &exterior, fill, &plan);
			}
		}
		let draft = &draft;
		let plans = Mutex::new(Vec::<FacadePlan>::new());
		let records = draft_records(draft, &|ring, tile| {
			if tile != (tx, ty) {
				return FacadePlan::default();
			}
			let plan = compute_facade_plan(&cells(ring, unit), own.get(&draft.group).unwrap_or(&empty), &near);
			plans.lock().unwrap().push(plan.clone());
			plan
		});
		for (tile, record) in records {
			if tile == tile_id {
				output.records.push(record);
			}
		}
		for tier in coarse_tiers {
			output.coarse.extend(coarse_records_in_z14_tile(draft, tier, (tx, ty)));
		}
		for plan in plans.into_inner().unwrap() {
			for segment in plan.segments.iter() {
				let class = segment.map_or(FacadeClass::Open, |segment| segment.class);
				output.edges[class as usize] += 1;
			}
			output.attached += u64::from(plan.attached);
			output.enclosed += u64::from(plan.enclosed);
		}
	}
	output.records.sort();
	output
}

/// Builds `output` from the GeoParquet files under `root` with the requested coarse tiers (`z12`, `z13`, or empty for
/// `z14`-only) and full `z14` tiles, keeping the rows whose `bbox` meets `bounds` when given. With `osm`, buildings
/// join their OpenStreetMap tags and walls are classified against its roads.
pub fn build(
	root: &Path,
	bounds: Option<[f64; 4]>,
	osm: Option<&Path>,
	output: &Path,
	scratch: &Path,
	coarse_tiers: &[CoarseTier],
) -> io::Result<Report> {
	let build_started = Instant::now();
	// z14 Hilbert tile IDs span ~89.5M..=357.9M; shifting by 22 yields ~65 monotonic spatial partitions.
	let sorter = Sorter::with_key_partition_shift(scratch, 128 << 20, 22);
	let (style_store, osm_roads) = match osm {
		Some(path) => ingest_osm(path, bounds, scratch, &sorter)?,
		None => (OsmStyleStore::default(), 0),
	};
	let osm_buildings = style_store.len();
	if osm.is_some() {
		eprintln!(
			"building-tiles: osm ingest complete ({osm_buildings} buildings, {osm_roads} roads in {:.1}s)",
			build_started.elapsed().as_secs_f64()
		);
	}
	let joined = std::sync::atomic::AtomicU64::new(0);
	let threads = rayon::current_num_threads();
	let writers: Vec<Mutex<_>> = (0..=threads).map(|_| Mutex::new(sorter.writer())).collect();
	let failure: Mutex<Option<io::Error>> = Mutex::new(None);
	let rows = hrt_sources::overture::read(root, bounds, |record| {
		let polygons: Vec<Polygon> = match record.geometry {
			Geometry::Polygon(polygon) => vec![polygon],
			Geometry::MultiPolygon(polygons) => polygons.0,
			_ => return,
		};
		let mut tags = record.tags;
		if let Some((kind, id)) = tags.get("sources:OpenStreetMap").and_then(osm_element) {
			match style_store.get(kind, id, OSM_STYLE_KEYS) {
				Ok(Some(osm_tags)) => {
					joined.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
					let extra: Vec<(String, String)> = osm_tags
						.0
						.iter()
						.map(|(key, value)| (format!("osm:{key}"), value.clone()))
						.collect();
					tags.0.extend(extra);
				}
				Ok(None) => {}
				Err(error) => {
					failure.lock().unwrap().get_or_insert(error);
				}
			}
		}
		let mut homes: Vec<(u32, u32)> = polygons.iter().map(home_tile).collect();
		homes.sort_unstable();
		homes.dedup();
		let box_ = bounds_of(polygons.iter().flat_map(|polygon| polygon.exterior().0.iter().copied()));
		let context: Vec<(u32, u32)> = tiles_near(box_, margin_world((box_[1] + box_[3]) / 2.0))
			.filter(|tile| homes.binary_search(tile).is_err())
			.collect();
		let slot = rayon::current_thread_index().map_or(threads, |index| index.min(threads));
		let mut writer = writers[slot].lock().unwrap();
		let home_row = encode_row(true, record.id, &tags, &polygons);
		let context_row = encode_row(false, record.id, &tags, &polygons);
		for (x, y) in homes {
			if let Err(error) = writer.add(hrt_pmtiles::tile_id(TILE_ZOOM, x, y), &home_row) {
				failure.lock().unwrap().get_or_insert(error);
			}
		}
		for (x, y) in context {
			if let Err(error) = writer.add(hrt_pmtiles::tile_id(TILE_ZOOM, x, y), &context_row) {
				failure.lock().unwrap().get_or_insert(error);
			}
		}
	})?;
	drop(style_store);
	for writer in writers {
		writer.into_inner().unwrap().finish()?;
	}
	if let Some(error) = failure.into_inner().unwrap() {
		return Err(error);
	}
	let mut report = Report {
		rows,
		osm_buildings,
		osm_roads,
		joined: joined.into_inner(),
		..Report::default()
	};
	eprintln!(
		"building-tiles: overture read complete ({rows} rows, {} osm-joined in {:.1}s)",
		report.joined,
		build_started.elapsed().as_secs_f64()
	);
	let min_zoom = coarse_tiers.iter().map(|tier| tier.zoom).min().unwrap_or(TILE_ZOOM);
	let mut options = WriterOptions {
		tile_type: TileType::Unknown,
		// Each body is already gzipped, so the tile worker passes it through and the client decompresses it.
		tile_compression: Compression::None,
		zoom_range: Some((min_zoom, TILE_ZOOM)),
		..WriterOptions::default()
	};
	if let Some(bounds) = bounds {
		options.bounds = bounds;
	}
	let mut archive = Writer::new(options, tempfile::tempfile_in(scratch)?);
	let mut zoom_stats: BTreeMap<u8, ZoomStats> = BTreeMap::new();
	let record_zoom = |stats: &mut BTreeMap<u8, ZoomStats>, zoom: u8, records: u64, body_bytes: u64| {
		let entry = stats.entry(zoom).or_insert(ZoomStats {
			zoom,
			tiles: 0,
			records: 0,
			body_bytes: 0,
		});
		entry.tiles += 1;
		entry.records += records;
		entry.body_bytes += body_bytes;
	};

	let has_coarse = !coarse_tiers.is_empty();
	// Coarse z12/z13 Hilbert tile IDs span 0..~89.5M; shifting by 20 yields ~86 monotonic spatial partitions.
	let coarse_sorter = has_coarse.then(|| Sorter::with_key_partition_shift(scratch, 128 << 20, 20));
	let mut coarse_writer = coarse_sorter.as_ref().map(Sorter::writer);
	let mut z14_spool = has_coarse
		.then(|| tempfile::tempfile_in(scratch).map(|file| BufWriter::with_capacity(4 << 20, file)))
		.transpose()?;
	let mut z14_index: Vec<(u64, u32)> = Vec::new();
	let z14_started = Instant::now();
	let mut last_progress = z14_started;

	struct EncodedTileOutput {
		tile: u64,
		edges: [u64; 4],
		attached: u64,
		enclosed: u64,
		coarse: Vec<(u64, Vec<u8>)>,
		record_count: u64,
		body: Option<Vec<u8>>,
	}

	let mut batch: Vec<(u64, Vec<SortedRow>, Vec<RoadLine>)> = Vec::new();
	let mut flush = |batch: &mut Vec<(u64, Vec<SortedRow>, Vec<RoadLine>)>, report: &mut Report| -> io::Result<()> {
		let outputs: Vec<EncodedTileOutput> = batch
			.par_iter()
			.filter(|(_, rows, _)| !rows.is_empty())
			.map(|(tile, rows, roads)| -> io::Result<EncodedTileOutput> {
				let (_, x, y) = hrt_pmtiles::tile_id_to_zxy(*tile);
				let output = process_tile((x, y), rows, roads, coarse_tiers);
				let record_count = output.records.len() as u64;
				let body = if output.records.is_empty() {
					None
				} else {
					Some(tile_body(&output.records)?)
				};
				Ok(EncodedTileOutput {
					tile: *tile,
					edges: output.edges,
					attached: output.attached,
					enclosed: output.enclosed,
					coarse: output.coarse,
					record_count,
					body,
				})
			})
			.collect::<io::Result<Vec<_>>>()?;
		for output in outputs {
			for (total, count) in report.edges.iter_mut().zip(output.edges) {
				*total += count;
			}
			report.attached += output.attached;
			report.enclosed += output.enclosed;
			if let Some(writer) = coarse_writer.as_mut() {
				for (coarse_tile, record) in &output.coarse {
					writer.add(*coarse_tile, record)?;
				}
			}
			let Some(body) = output.body else {
				continue;
			};
			report.records += output.record_count;
			report.tiles += 1;
			record_zoom(&mut zoom_stats, TILE_ZOOM, output.record_count, body.len() as u64);
			if let Some(spool) = z14_spool.as_mut() {
				spool.write_all(&body)?;
				z14_index.push((output.tile, body.len() as u32));
			} else {
				archive.add_tile(output.tile, &body)?;
			}
		}
		if last_progress.elapsed() >= PROGRESS_INTERVAL {
			let elapsed = z14_started.elapsed().as_secs_f64();
			let rate = if elapsed > 0.0 {
				report.tiles as f64 / elapsed
			} else {
				0.0
			};
			eprintln!(
				"building-tiles: z14 {} tiles ({} records, {rate:.0} tiles/s, {elapsed:.0}s)",
				report.tiles, report.records
			);
			last_progress = Instant::now();
		}
		batch.clear();
		Ok(())
	};
	for entry in sorter.merge()? {
		let (tile, bytes) = entry?;
		let item = decode_item(&bytes)?;
		if batch.last().is_none_or(|(current, _, _)| *current != tile) {
			if batch.len() == TILES_PER_BATCH {
				flush(&mut batch, &mut report)?;
			}
			batch.push((tile, Vec::new(), Vec::new()));
		}
		let (_, rows, roads) = batch.last_mut().unwrap();
		match item {
			SortedTileItem::Building(row) => rows.push(row),
			SortedTileItem::Road(road) => roads.push(road),
		}
	}
	flush(&mut batch, &mut report)?;
	eprintln!(
		"building-tiles: z14 complete ({} tiles, {} records in {:.1}s)",
		report.tiles,
		report.records,
		z14_started.elapsed().as_secs_f64()
	);

	if let Some(writer) = coarse_writer {
		writer.finish()?;
	}
	if let Some(coarse) = coarse_sorter {
		let coarse_started = Instant::now();
		let mut coarse_batch: Vec<(u64, Vec<Vec<u8>>)> = Vec::new();
		let flush_coarse_batch = |coarse_batch: &mut Vec<(u64, Vec<Vec<u8>>)>,
		                          archive: &mut Writer,
		                          report: &mut Report,
		                          zoom_stats: &mut BTreeMap<u8, ZoomStats>|
		 -> io::Result<()> {
			let encoded: Vec<(u64, u64, Vec<u8>)> = coarse_batch
				.par_iter_mut()
				.filter(|(_, records)| !records.is_empty())
				.map(|(tile_id, records)| -> io::Result<(u64, u64, Vec<u8>)> {
					records.sort();
					let body = tile_body(records)?;
					Ok((*tile_id, records.len() as u64, body))
				})
				.collect::<io::Result<Vec<_>>>()?;
			for (tile_id, count, body) in encoded {
				let (zoom, _, _) = hrt_pmtiles::tile_id_to_zxy(tile_id);
				archive.add_tile(tile_id, &body)?;
				report.coarse_records += count;
				report.coarse_tiles += 1;
				record_zoom(zoom_stats, zoom, count, body.len() as u64);
			}
			coarse_batch.clear();
			Ok(())
		};
		for entry in coarse.merge()? {
			let (tile_id, record) = entry?;
			if coarse_batch.last().is_none_or(|(current, _)| *current != tile_id) {
				if coarse_batch.len() == COARSE_TILES_PER_BATCH {
					flush_coarse_batch(&mut coarse_batch, &mut archive, &mut report, &mut zoom_stats)?;
				}
				coarse_batch.push((tile_id, Vec::new()));
			}
			coarse_batch.last_mut().unwrap().1.push(record);
		}
		flush_coarse_batch(&mut coarse_batch, &mut archive, &mut report, &mut zoom_stats)?;
		eprintln!(
			"building-tiles: coarse complete ({} tiles, {} records in {:.1}s)",
			report.coarse_tiles,
			report.coarse_records,
			coarse_started.elapsed().as_secs_f64()
		);
	}
	if let Some(spool) = z14_spool {
		let mut spool = spool.into_inner().map_err(io::IntoInnerError::into_error)?;
		spool.seek(SeekFrom::Start(0))?;
		let mut reader = BufReader::with_capacity(4 << 20, spool);
		let mut body = Vec::new();
		for (tile_id, length) in z14_index {
			body.resize(length as usize, 0);
			reader.read_exact(&mut body)?;
			archive.add_tile(tile_id, &body)?;
		}
	}

	report.by_zoom = zoom_stats.into_values().collect();
	let coarse_list: String = coarse_tiers
		.iter()
		.map(|tier| tier.zoom.to_string())
		.collect::<Vec<_>>()
		.join(",");
	let metadata = format!(
		r#"{{"name":"mailwoman buildings","format":"mwb2","tile_zoom":{TILE_ZOOM},"coarse_zooms":[{coarse_list}],"description":"Overture building footprints for GPU extrusion with facade classes per wall, gzipped MWB2 bodies across coarse and z14 tiers","vector_layers":[]}}"#
	);
	let mut out = BufWriter::with_capacity(4 << 20, File::create(output)?);
	let summary = archive.finish(metadata.as_bytes(), &mut out)?;
	out.flush()?;
	report.archive_bytes = summary.archive_length;
	eprintln!(
		"building-tiles: wrote {} bytes in {:.1}s",
		report.archive_bytes,
		build_started.elapsed().as_secs_f64()
	);
	Ok(report)
}

#[cfg(test)]
mod tests {
	use super::*;
	use hrt_profile::building_buffers::DEFAULT_COARSE_TIERS;

	#[test]
	fn a_sorted_row_round_trips() {
		let polygon = Polygon::new(
			LineString::from(vec![(0.1, 0.2), (0.3, 0.2), (0.3, 0.4), (0.1, 0.2)]),
			vec![LineString::from(vec![
				(0.15, 0.25),
				(0.2, 0.25),
				(0.2, 0.3),
				(0.15, 0.25),
			])],
		);
		let tags = Tags(vec![
			("theme".into(), "buildings".into()),
			("osm:shop".into(), "bakery".into()),
		]);
		let row = decode_row(&encode_row(true, 7, &tags, std::slice::from_ref(&polygon))).unwrap();
		assert!(row.home);
		assert_eq!(row.id, 7);
		assert_eq!(row.tags, tags);
		assert_eq!(row.polygons, [polygon]);

		let road_bytes = encode_road(5, &[[0.1, 0.2], [0.3, 0.4]]);
		match decode_item(&road_bytes).unwrap() {
			SortedTileItem::Road(road) => {
				assert_eq!(road.half_width, 5);
				assert_eq!(road.points, vec![[0.1, 0.2], [0.3, 0.4]]);
			}
			SortedTileItem::Building(_) => panic!("expected road item"),
		}
	}

	#[test]
	fn the_parts_of_a_brick_building_share_its_group_seed_district_and_material() {
		let square = |x: f64| {
			Polygon::new(
				LineString::from(vec![(x, 0.3), (x + 0.00001, 0.3), (x + 0.00001, 0.30001), (x, 0.3)]),
				vec![],
			)
		};
		let row = |tags: Vec<(&str, &str)>, x: f64| SortedRow {
			home: true,
			id: 1,
			tags: Tags(tags.into_iter().map(|(k, v)| (k.to_owned(), v.to_owned())).collect()),
			polygons: vec![square(x)],
		};
		let rows = vec![
			row(
				vec![
					("id", "outline"),
					("type", "building"),
					("has_parts", "true"),
					("osm:building:material", "brick"),
					("osm:start_date", "1914"),
				],
				0.5,
			),
			row(
				vec![("id", "east"), ("type", "building_part"), ("building_id", "outline")],
				0.50001,
			),
			row(
				vec![("id", "west"), ("type", "building_part"), ("building_id", "outline")],
				0.49999,
			),
			row(vec![("id", "loose"), ("type", "building")], 0.6),
		];
		let by_id: HashMap<&str, usize> = rows
			.iter()
			.enumerate()
			.map(|(i, r)| (r.tags.get("id").unwrap(), i))
			.collect();
		let group = |index: usize| style_group(&rows[index], &rows[index].polygons[0], &rows, &by_id);
		let (east, west, loose) = (group(1), group(2), group(3));
		assert_eq!(east.seed, west.seed);
		assert_ne!(east.element_id, west.element_id);
		assert_eq!(east.district_center, west.district_center);
		assert_eq!(east.tags.get("building:material").map(String::as_str), Some("brick"));
		// The outline's year rides in the group seed, as Arnis packs it for pre-war buildings.
		assert_eq!(hrt_facade::seed::year_from_seed(east.seed), Some(1914));
		assert_eq!(east.district, west.district);
		assert_eq!(loose.seed, loose.element_id);
	}

	#[test]
	fn process_tile_unifies_part_colors_and_emits_coarse_records() {
		let cx = hrt_osm::coords::world_x(-74.006);
		let cy = hrt_osm::coords::world_y(40.713);
		let world_per_m = 1.0 / (40_075_016.686 * 40.713_f64.to_radians().cos());
		let rect = |ox: f64, oy: f64, w: f64, h: f64| {
			let x0 = cx + ox * world_per_m;
			let y0 = cy + oy * world_per_m;
			let x1 = x0 + w * world_per_m;
			let y1 = y0 + h * world_per_m;
			Polygon::new(
				LineString::from(vec![(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]),
				vec![],
			)
		};
		let outline_poly = rect(0.0, 0.0, 30.0, 20.0);
		let tile = home_tile(&outline_poly);
		let row = |id: i64, tags: Vec<(&str, &str)>, poly: Polygon| SortedRow {
			home: true,
			id,
			tags: Tags(tags.into_iter().map(|(k, v)| (k.to_owned(), v.to_owned())).collect()),
			polygons: vec![poly],
		};
		let rows = vec![
			row(
				1,
				vec![
					("theme", "buildings"),
					("type", "building"),
					("id", "assembly-1"),
					("has_parts", "true"),
					("facade_color", "#b09070"),
					("commercial_tint", "4"),
				],
				outline_poly,
			),
			row(
				2,
				vec![
					("theme", "buildings"),
					("type", "building_part"),
					("id", "part-main"),
					("building_id", "assembly-1"),
					("height", "36"),
				],
				rect(0.0, 0.0, 20.0, 20.0),
			),
			row(
				3,
				vec![
					("theme", "buildings"),
					("type", "building_part"),
					("id", "part-wing"),
					("building_id", "assembly-1"),
					("height", "24"),
				],
				rect(20.0, 0.0, 10.0, 20.0),
			),
			// Tiny 4 m x 4 m shed should appear at z14 but be filtered out of z13 and z12.
			row(
				4,
				vec![
					("theme", "buildings"),
					("type", "building"),
					("id", "tiny-shed"),
					("height", "4"),
				],
				rect(40.0, 0.0, 4.0, 4.0),
			),
		];
		let output = process_tile(tile, &rows, &[], &DEFAULT_COARSE_TIERS);
		// z14 keeps both parts plus the tiny shed (3 records).
		assert_eq!(output.records.len(), 3);
		// Coarse tiers drop the tiny shed and keep both assembly parts at z13 (20x20=400 m², 10x20=200 m²) and z12 (both >= 180 m² and >= 8 m).
		let z13_count = output
			.coarse
			.iter()
			.filter(|(tid, _)| hrt_pmtiles::tile_id_to_zxy(*tid).0 == 13)
			.count();
		let z12_count = output
			.coarse
			.iter()
			.filter(|(tid, _)| hrt_pmtiles::tile_id_to_zxy(*tid).0 == 12)
			.count();
		assert_eq!(z13_count, 2);
		assert_eq!(z12_count, 2);
		// Both parts carry identical assembly id (bytes 0..8), wall color (bytes 14..18), and commercial district byte (byte 22).
		let part_records: Vec<&Vec<u8>> = output
			.coarse
			.iter()
			.filter(|(tid, _)| hrt_pmtiles::tile_id_to_zxy(*tid).0 == 13)
			.map(|(_, rec)| rec)
			.collect();
		assert_eq!(part_records[0][0..8], part_records[1][0..8]);
		assert_eq!(part_records[0][14..18], part_records[1][14..18]);
		assert_eq!(part_records[0][22], COMMERCIAL_TINT_BIT | 4);
		assert_eq!(part_records[1][22], COMMERCIAL_TINT_BIT | 4);
	}

	#[test]
	fn an_overture_record_id_names_its_osm_element() {
		assert_eq!(osm_element("w783697382@1"), Some(('w', 783_697_382)));
		assert_eq!(osm_element("r42@7"), Some(('r', 42)));
		assert_eq!(osm_element("n5@1"), None);
	}
}
