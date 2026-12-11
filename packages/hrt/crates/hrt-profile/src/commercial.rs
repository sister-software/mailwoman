// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Open-data commercial area clustering and per-building warm coloration.
//!
//! Links public-facing Overture `places` (dining, retail, and walk-in entertainment/services; excluding office,
//! legal, financial, government, and parking POIs) to Overture `buildings` and `building_part` footprints, clusters
//! dense storefront runs and multi-venue retail anchors into softened ground corridor polygons, and assigns adjacent
//! commercial buildings distinct warm fill palette indices (`commercial_tint` in `0..6`) via greedy graph coloring.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use arrow_array::builder::{
	BinaryBuilder, BooleanBuilder, Float64Builder, Int32Builder, ListBuilder, StringBuilder, StructBuilder,
};
use arrow_array::{ArrayRef, RecordBatch, StructArray};
use arrow_schema::{DataType, Field, Fields, Schema};
use geo::{Contains, Distance, Euclidean, Point, Polygon};
use geo_types::Coord;
use geos::{CoordSeq, Geom as _, Geometry as GeosGeometry};
use parquet::arrow::ArrowWriter;
use parquet::basic::{Compression, ZstdLevel};
use parquet::file::properties::WriterProperties;

/// Broad public-facing commercial category used to weight and label clusters.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CommercialVenueKind {
	Dining,
	Retail,
	Entertainment,
}

impl CommercialVenueKind {
	pub fn as_str(self) -> &'static str {
		match self {
			CommercialVenueKind::Dining => "dining",
			CommercialVenueKind::Retail => "retail",
			CommercialVenueKind::Entertainment => "entertainment",
		}
	}

	pub fn weight(self) -> f64 {
		match self {
			CommercialVenueKind::Dining => 1.2,
			CommercialVenueKind::Retail => 1.0,
			CommercialVenueKind::Entertainment => 0.9,
		}
	}
}

/// Classification result for one Overture place row.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VenueClassification {
	pub kind: CommercialVenueKind,
	/// True for multi-tenant retail anchors (malls, shopping centers, department stores, food halls) that can anchor
	/// a commercial area even when represented as one or two large podium footprints.
	pub is_mall_anchor: bool,
}

const EXCLUDED_CATEGORY_TOKENS: [&str; 31] = [
	"legal",
	"attorney",
	"law_firm",
	"law",
	"software",
	"real_estate",
	"parking",
	"government",
	"consulting",
	"engineering",
	"financial",
	"corporate",
	"business_office",
	"accountant",
	"insurance",
	"charity",
	"nonprofit",
	"social_or_community",
	"professional_service",
	"architectural",
	"bank",
	"credit_union",
	"atm",
	"hotel",
	"motel",
	"hospital",
	"clinic",
	"school",
	"university",
	"college",
	"church",
];

const MALL_ANCHOR_CATEGORIES: [&str; 7] = [
	"shopping_mall",
	"shopping_center",
	"shopping",
	"department_store",
	"food_hall",
	"food_court",
	"public_market",
];

const DINING_EXACT: [&str; 26] = [
	"restaurant",
	"cafe",
	"coffee_shop",
	"bakery",
	"bar",
	"pub",
	"gastropub",
	"brewery",
	"winery",
	"distillery",
	"bistro",
	"diner",
	"steakhouse",
	"deli",
	"patisserie",
	"pizzeria",
	"lounge",
	"nightclub",
	"tavern",
	"taproom",
	"beer_garden",
	"food_court",
	"food_hall",
	"fast_food",
	"noodle_house",
	"ramen",
];

const RETAIL_EXACT: [&str; 22] = [
	"boutique",
	"supermarket",
	"grocery",
	"market",
	"shopping_center",
	"shopping_mall",
	"shopping",
	"department_store",
	"pharmacy",
	"drugstore",
	"bookstore",
	"florist",
	"jeweler",
	"optician",
	"optometry",
	"dispensary",
	"art_gallery",
	"gallery",
	"marketplace",
	"public_market",
	"outlet_mall",
	"flea_market",
];

const ENTERTAINMENT_EXACT: [&str; 18] = [
	"cinema",
	"movie_theater",
	"theater",
	"music_venue",
	"concert_hall",
	"comedy_club",
	"bowling_alley",
	"arcade",
	"barber",
	"barbershop",
	"beauty_salon",
	"hair_salon",
	"nail_salon",
	"spa",
	"dry_cleaning",
	"laundromat",
	"gym",
	"fitness_center",
];

/// Classifies an Overture place as a public-facing street-level commercial venue, or `None` when closed,
/// low-confidence, or non-walk-in (office, legal, financial, government, parking, residential, or institutional).
pub fn classify_commercial_venue(
	category: Option<&str>,
	operating_status: Option<&str>,
	confidence: Option<f64>,
	min_confidence: f64,
) -> Option<VenueClassification> {
	if let Some(status) = operating_status {
		let lower = status.to_ascii_lowercase();
		if lower.contains("closed") {
			return None;
		}
	}
	if let Some(conf) = confidence {
		if conf < min_confidence {
			return None;
		}
	}
	let raw = category?.trim();
	if raw.is_empty() {
		return None;
	}
	let cat = raw.to_ascii_lowercase();

	// Reject explicit non-walk-in office/utility categories first unless it is clearly a storefront shop/restaurant.
	if EXCLUDED_CATEGORY_TOKENS
		.iter()
		.any(|tok| cat == *tok || cat.contains(tok))
		&& !cat.ends_with("_store")
		&& !cat.ends_with("_shop")
		&& !cat.contains("restaurant")
		&& !cat.contains("cafe")
	{
		return None;
	}

	let is_mall_anchor = MALL_ANCHOR_CATEGORIES.contains(&cat.as_str());

	if DINING_EXACT.contains(&cat.as_str())
		|| cat.ends_with("_restaurant")
		|| cat.ends_with("_bar")
		|| cat.ends_with("_cafe")
		|| cat.contains("ice_cream")
		|| cat.contains("dessert")
		|| cat.contains("sandwich")
		|| cat.contains("donut")
		|| cat.contains("bagel")
		|| cat.contains("tea_")
		|| cat.contains("juice_")
		|| cat.contains("coffee")
		|| cat.contains("bakery")
		|| cat.contains("sushi")
		|| cat.contains("pizza")
		|| cat.contains("burger")
		|| cat.contains("taco")
		|| cat.contains("bbq")
		|| cat.contains("gelato")
		|| cat.contains("brewery")
	{
		return Some(VenueClassification {
			kind: CommercialVenueKind::Dining,
			is_mall_anchor,
		});
	}

	if RETAIL_EXACT.contains(&cat.as_str())
		|| cat.ends_with("_store")
		|| cat.ends_with("_shop")
		|| cat.ends_with("_boutique")
		|| cat.ends_with("_market")
		|| cat.contains("clothing")
		|| cat.contains("apparel")
		|| cat.contains("sporting_goods")
		|| cat.contains("cosmetics")
		|| cat.contains("grocery")
		|| cat.contains("vintage")
		|| cat.contains("thrift")
		|| cat.contains("shopping")
	{
		return Some(VenueClassification {
			kind: CommercialVenueKind::Retail,
			is_mall_anchor,
		});
	}

	if ENTERTAINMENT_EXACT.contains(&cat.as_str())
		|| cat.contains("salon")
		|| cat.contains("barber")
		|| cat.contains("tattoo")
		|| cat.contains("massage")
		|| cat.contains("fitness")
		|| cat.contains("yoga")
		|| cat.contains("pilates")
		|| cat.contains("theater")
		|| cat.contains("cinema")
	{
		return Some(VenueClassification {
			kind: CommercialVenueKind::Entertainment,
			is_mall_anchor: false,
		});
	}

	None
}

/// One input building or building-part footprint in WGS84 degrees with its preserved Overture tags.
#[derive(Clone, Debug)]
pub struct BuildingInput {
	pub id: String,
	/// Exterior ring followed by any hole rings, each in WGS84 `[lon, lat]`.
	pub rings: Vec<Vec<[f64; 2]>>,
	pub bbox: [f64; 4],
	pub is_part: bool,
	/// True on a parent `building` row whose 3D geometry is represented by `building_part` rows.
	pub has_parts: bool,
	/// Parent building GERS id on `building_part` rows, grouping parts of one structure.
	pub building_id: Option<String>,
	pub class: Option<String>,
	pub subtype: Option<String>,
	pub height: Option<f64>,
	pub min_height: Option<f64>,
	pub num_floors: Option<i32>,
	pub facade_color: Option<String>,
	pub facade_material: Option<String>,
	pub roof_color: Option<String>,
	pub roof_material: Option<String>,
	pub roof_shape: Option<String>,
	pub roof_height: Option<f64>,
	pub roof_orientation: Option<String>,
	pub source_dataset: Option<String>,
	/// Preserved Overture `sources` `(dataset, record_id)` pairs (such as `("OpenStreetMap", "w123@1")`).
	pub sources: Vec<(String, String)>,
}

/// One input public-facing commercial venue point in WGS84 degrees.
#[derive(Clone, Debug)]
pub struct VenueInput {
	pub id: String,
	pub name: Option<String>,
	pub category: String,
	pub kind: CommercialVenueKind,
	pub is_mall_anchor: bool,
	pub confidence: f64,
	pub lon: f64,
	pub lat: f64,
}

/// Clustering and coloring parameters.
#[derive(Clone, Copy, Debug)]
pub struct CommercialConfig {
	pub min_confidence: f64,
	/// Maximum distance in meters from a sidewalk-interpolated venue to its nearest building footprint.
	pub max_snap_meters: f64,
	/// If two candidate footprints are within this many meters of a non-contained venue, treat the match as ambiguous.
	pub ambiguity_margin_meters: f64,
	/// Maximum edge-to-edge distance in meters between commercial footprints in the same corridor cluster.
	pub cluster_distance_meters: f64,
	/// Minimum seed buildings for a street storefront corridor.
	pub min_seed_buildings: usize,
	/// Minimum total commercial venues for a street storefront corridor.
	pub min_cluster_venues: usize,
	/// Minimum total venues for a dense multi-venue complex (mall / food hall / large mixed-use podium).
	pub dense_anchor_min_venues: usize,
	/// Outward buffer in meters around clustered footprints to form the soft ground halo.
	pub ground_buffer_meters: f64,
	/// Morphological closing radius in meters to bridge narrow alleys and courtyards inside a corridor.
	pub corridor_close_meters: f64,
	/// Simplification tolerance in meters for the output commercial area polygons.
	pub simplify_meters: f64,
	/// Edge-to-edge distance in meters under which two commercial buildings count as visually adjacent for coloring.
	pub adjacency_meters: f64,
	/// Number of distinct warm fill tones in the commercial building palette (`0..palette_size`).
	pub palette_size: usize,
}

impl Default for CommercialConfig {
	fn default() -> Self {
		CommercialConfig {
			min_confidence: 0.5,
			max_snap_meters: 12.0,
			ambiguity_margin_meters: 1.5,
			cluster_distance_meters: 42.0,
			min_seed_buildings: 3,
			min_cluster_venues: 4,
			dense_anchor_min_venues: 5,
			ground_buffer_meters: 12.0,
			corridor_close_meters: 14.0,
			simplify_meters: 1.5,
			adjacency_meters: 3.5,
			palette_size: 6,
		}
	}
}

/// One generated commercial corridor / Area of Interest ground polygon.
#[derive(Clone, Debug)]
pub struct CommercialArea {
	pub cluster_id: i32,
	pub building_count: i32,
	pub venue_count: i32,
	pub dominant_category: &'static str,
	/// One or more polygons, each as `[exterior, hole0, ...]` in WGS84 `[lon, lat]`.
	pub polygons: Vec<Vec<Vec<[f64; 2]>>>,
	pub bbox: [f64; 4],
}

/// Commercial enrichment attached to one input building or building-part.
#[derive(Clone, Debug, Default)]
pub struct BuildingEnrichment {
	pub cluster_id: Option<i32>,
	pub commercial_tint: Option<i32>,
	pub venue_count: i32,
	pub commercial_score: f64,
	pub dominant_category: Option<&'static str>,
	/// True when a `building_part` lies wholly inside a taller or identical sibling part of the same `building_id`
	/// and would only cause coplanar wall Z-fighting if emitted.
	pub suppressed: bool,
	/// Lifted `min_height` when an upper setback or rooftop penthouse sits inside a wider sibling podium whose
	/// `min_height` covers its base, removing interior wall overlap without changing the exterior silhouette.
	pub resolved_min_height: Option<f64>,
}

/// Provenance and quality summary for a clustering run.
#[derive(Clone, Debug, Default)]
pub struct CommercialReport {
	pub buildings_total: usize,
	pub qualifying_venues: usize,
	pub contained_matches: usize,
	pub snapped_matches: usize,
	pub ambiguous_venues: usize,
	pub unmatched_venues: usize,
	pub seed_buildings: usize,
	pub clusters_found: usize,
	pub clustered_buildings: usize,
	pub adjacent_pairs: usize,
	pub adjacent_tint_collisions: usize,
}

/// Full output of [`analyze_commercial_areas`].
#[derive(Clone, Debug)]
pub struct CommercialAnalysis {
	pub areas: Vec<CommercialArea>,
	/// Parallel to the input `buildings` slice.
	pub enrichments: Vec<BuildingEnrichment>,
	pub report: CommercialReport,
}

/// Local tangent-plane projection in meters around `(origin_lon, origin_lat)`.
#[derive(Clone, Copy)]
struct LocalMeters {
	origin_lon: f64,
	origin_lat: f64,
	meters_per_deg_lon: f64,
	meters_per_deg_lat: f64,
}

impl LocalMeters {
	fn new(origin_lon: f64, origin_lat: f64) -> Self {
		let cos_lat = origin_lat.to_radians().cos().max(0.01);
		LocalMeters {
			origin_lon,
			origin_lat,
			meters_per_deg_lon: 111_320.0 * cos_lat,
			meters_per_deg_lat: 110_540.0,
		}
	}

	fn to_m(self, lon: f64, lat: f64) -> (f64, f64) {
		(
			(lon - self.origin_lon) * self.meters_per_deg_lon,
			(lat - self.origin_lat) * self.meters_per_deg_lat,
		)
	}

	fn to_lon_lat(self, x: f64, y: f64) -> [f64; 2] {
		[
			self.origin_lon + x / self.meters_per_deg_lon,
			self.origin_lat + y / self.meters_per_deg_lat,
		]
	}
}

fn ring_area_m2(ring: &[(f64, f64)]) -> f64 {
	let mut area2 = 0.0;
	for pair in ring.windows(2) {
		area2 += pair[0].0 * pair[1].1 - pair[1].0 * pair[0].1;
	}
	(area2 * 0.5).abs()
}

fn to_geos_ring(ring: &[(f64, f64)]) -> Option<GeosGeometry> {
	if ring.len() < 4 {
		return None;
	}
	let mut coords: Vec<(f64, f64)> = ring.to_vec();
	if coords.first() != coords.last() {
		coords.push(coords[0]);
	}
	let mut seq = CoordSeq::new(coords.len() as u32, geos::CoordType::XY).ok()?;
	for (i, &(x, y)) in coords.iter().enumerate() {
		seq.set_x(i, x).ok()?;
		seq.set_y(i, y).ok()?;
	}
	GeosGeometry::create_linear_ring(seq).ok()
}

fn to_geos_polygon(rings: &[Vec<(f64, f64)>]) -> Option<GeosGeometry> {
	let shell = to_geos_ring(rings.first()?)?;
	let holes: Vec<GeosGeometry> = rings.iter().skip(1).filter_map(|r| to_geos_ring(r)).collect();
	let poly = GeosGeometry::create_polygon(shell, holes).ok()?;
	if poly.is_valid().unwrap_or(false) {
		Some(poly)
	} else {
		poly.buffer(0.0, 4).ok()
	}
}

fn extract_geos_polygons<G: geos::Geom>(geom: &G, proj: &LocalMeters) -> Vec<Vec<Vec<[f64; 2]>>> {
	let mut out = Vec::new();
	let Ok(gtype) = geom.geometry_type() else {
		return out;
	};
	match gtype {
		geos::GeometryTypes::Polygon => {
			if let Some(rings) = extract_single_geos_polygon(geom, proj) {
				out.push(rings);
			}
		}
		geos::GeometryTypes::MultiPolygon | geos::GeometryTypes::GeometryCollection => {
			if let Ok(n) = geom.get_num_geometries() {
				for i in 0..n {
					if let Ok(sub) = geom.get_geometry_n(i) {
						out.extend(extract_geos_polygons(&sub, proj));
					}
				}
			}
		}
		_ => {}
	}
	out
}

fn extract_ring_coords(ring: &geos::ConstGeometry<'_>, proj: &LocalMeters) -> Option<Vec<[f64; 2]>> {
	let seq = ring.get_coord_seq().ok()?;
	let len = seq.size().ok()?;
	if len < 4 {
		return None;
	}
	let mut coords = Vec::with_capacity(len);
	for i in 0..len {
		let x = seq.get_x(i).ok()?;
		let y = seq.get_y(i).ok()?;
		coords.push(proj.to_lon_lat(x, y));
	}
	if coords.first() != coords.last() {
		coords.push(coords[0]);
	}
	Some(coords)
}

fn extract_single_geos_polygon<G: geos::Geom>(geom: &G, proj: &LocalMeters) -> Option<Vec<Vec<[f64; 2]>>> {
	let ext = geom.get_exterior_ring().ok()?;
	let mut rings = vec![extract_ring_coords(&ext, proj)?];
	let holes = geom.get_num_interior_rings().unwrap_or(0);
	for i in 0..holes {
		if let Ok(hole) = geom.get_interior_ring_n(i) {
			if let Some(coords) = extract_ring_coords(&hole, proj) {
				rings.push(coords);
			}
		}
	}
	Some(rings)
}

fn hash_index(id: &str, modulo: usize) -> usize {
	let mut hash: u64 = 14_695_981_039_346_656_037;
	for byte in id.bytes() {
		hash ^= u64::from(byte);
		hash = hash.wrapping_mul(1_099_511_628_211);
	}
	(hash as usize) % modulo.max(1)
}

/// Runs venue-to-footprint linkage, commercial corridor clustering, ground polygon generation, and adjacent-building
/// graph coloring.
pub fn analyze_commercial_areas(
	buildings: &[BuildingInput],
	venues: &[VenueInput],
	config: &CommercialConfig,
) -> CommercialAnalysis {
	let mut report = CommercialReport {
		buildings_total: buildings.len(),
		qualifying_venues: venues.len(),
		..CommercialReport::default()
	};
	let mut enrichments: Vec<BuildingEnrichment> =
		(0..buildings.len()).map(|_| BuildingEnrichment::default()).collect();
	if buildings.is_empty() || venues.is_empty() {
		return CommercialAnalysis {
			areas: Vec::new(),
			enrichments,
			report,
		};
	}

	// Center tangent-plane metric projection on the dataset midpoint.
	let mut min_lon = f64::INFINITY;
	let mut max_lon = f64::NEG_INFINITY;
	let mut min_lat = f64::INFINITY;
	let mut max_lat = f64::NEG_INFINITY;
	for b in buildings {
		min_lon = min_lon.min(b.bbox[0]);
		min_lat = min_lat.min(b.bbox[1]);
		max_lon = max_lon.max(b.bbox[2]);
		max_lat = max_lat.max(b.bbox[3]);
	}
	let proj = LocalMeters::new((min_lon + max_lon) * 0.5, (min_lat + max_lat) * 0.5);

	// Project footprints to local meters and index them in a 50 m spatial grid.
	struct ProjectedBuilding {
		bbox_m: [f64; 4],
		area_m2: f64,
		geo_poly: Polygon<f64>,
		geos_poly: Option<GeosGeometry>,
	}

	let cell_m = 50.0;
	let mut grid: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
	let mut projected = Vec::with_capacity(buildings.len());

	for (idx, b) in buildings.iter().enumerate() {
		let mut rings_m: Vec<Vec<(f64, f64)>> = Vec::with_capacity(b.rings.len());
		let mut bbox_m = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
		for ring in &b.rings {
			let mut r = Vec::with_capacity(ring.len());
			for &[lon, lat] in ring {
				let (x, y) = proj.to_m(lon, lat);
				bbox_m[0] = bbox_m[0].min(x);
				bbox_m[1] = bbox_m[1].min(y);
				bbox_m[2] = bbox_m[2].max(x);
				bbox_m[3] = bbox_m[3].max(y);
				r.push((x, y));
			}
			rings_m.push(r);
		}
		let area_m2 = rings_m.first().map_or(0.0, |ext| {
			let holes: f64 = rings_m.iter().skip(1).map(|h| ring_area_m2(h)).sum();
			(ring_area_m2(ext) - holes).max(0.0)
		});
		let ext = geo_types::LineString::from(
			rings_m
				.first()
				.map(|r| r.iter().map(|&(x, y)| Coord { x, y }).collect::<Vec<_>>())
				.unwrap_or_default(),
		);
		let ints: Vec<geo_types::LineString<f64>> = rings_m
			.iter()
			.skip(1)
			.map(|r| geo_types::LineString::from(r.iter().map(|&(x, y)| Coord { x, y }).collect::<Vec<_>>()))
			.collect();
		let geo_poly = Polygon::new(ext, ints);
		let geos_poly = to_geos_polygon(&rings_m);

		// Skip parent building envelopes that have `building_part` children: `process_overture` and `building_buffers`
		// render only the parts, so venues, clusters, and graph coloring operate exclusively on rendered footprints.
		if bbox_m[0].is_finite() && (b.is_part || !b.has_parts) {
			let gx0 = (bbox_m[0] / cell_m).floor() as i32;
			let gx1 = (bbox_m[2] / cell_m).floor() as i32;
			let gy0 = (bbox_m[1] / cell_m).floor() as i32;
			let gy1 = (bbox_m[3] / cell_m).floor() as i32;
			for gy in gy0..=gy1 {
				for gx in gx0..=gx1 {
					grid.entry((gx, gy)).or_default().push(idx);
				}
			}
		}

		projected.push(ProjectedBuilding {
			bbox_m,
			area_m2,
			geo_poly,
			geos_poly,
		});
	}

	// Stage 0: Remove strictly enclosed duplicate `building_part`s (such as 7 WTC's 224 m / 225 m twin) and lift
	// unlifted upper setbacks/penthouses whose base lies inside a wider sibling podium of the same `building_id`.
	let effective_span = |idx: usize, enrichments: &[BuildingEnrichment]| -> (f64, f64) {
		let b = &buildings[idx];
		let mh = enrichments[idx].resolved_min_height.or(b.min_height).unwrap_or(0.0);
		let h = b
			.height
			.or_else(|| b.num_floors.map(|f| f64::from(f.max(1)) * 3.0 + 2.0))
			.unwrap_or(mh + 10.0);
		(mh, h)
	};
	let mut all_parts_by_parent: HashMap<&str, Vec<usize>> = HashMap::new();
	for (idx, b) in buildings.iter().enumerate() {
		if b.is_part {
			if let Some(parent_id) = b.building_id.as_deref() {
				all_parts_by_parent.entry(parent_id).or_default().push(idx);
			}
		}
	}
	let suppress_enclosed = |siblings: &[usize], enrichments: &mut [BuildingEnrichment]| {
		for &a in siblings {
			if enrichments[a].suppressed {
				continue;
			}
			let pb_a = &projected[a];
			let (Some(geos_a), true) = (pb_a.geos_poly.as_ref(), pb_a.area_m2 > 0.1) else {
				continue;
			};
			let (mh_a, h_a) = effective_span(a, enrichments);
			for &b in siblings {
				if a == b || enrichments[b].suppressed {
					continue;
				}
				let pb_b = &projected[b];
				if pb_a.bbox_m[0] > pb_b.bbox_m[2]
					|| pb_b.bbox_m[0] > pb_a.bbox_m[2]
					|| pb_a.bbox_m[1] > pb_b.bbox_m[3]
					|| pb_b.bbox_m[1] > pb_a.bbox_m[3]
				{
					continue;
				}
				let (mh_b, h_b) = effective_span(b, enrichments);
				if mh_b > mh_a + 0.05 || h_b < h_a - 0.05 {
					continue;
				}
				let Some(geos_b) = pb_b.geos_poly.as_ref() else {
					continue;
				};
				let Ok(inter) = geos_a.intersection(geos_b) else {
					continue;
				};
				let Ok(inter_area) = inter.area() else {
					continue;
				};
				if inter_area / pb_a.area_m2 < 0.98 {
					continue;
				}
				let same_box = pb_b.area_m2 > 0.1
					&& inter_area / pb_b.area_m2 >= 0.98
					&& (h_b - h_a).abs() <= 0.05
					&& (mh_b - mh_a).abs() <= 0.05;
				if same_box {
					let a_rank = (buildings[a].facade_color.is_some(), &buildings[a].id);
					let b_rank = (buildings[b].facade_color.is_some(), &buildings[b].id);
					if a_rank >= b_rank {
						continue;
					}
				}
				enrichments[a].suppressed = true;
				break;
			}
		}
	};
	for siblings in all_parts_by_parent.values() {
		if siblings.len() < 2 {
			continue;
		}
		// Pass 1: suppress any part enclosed inside a taller/equal sibling part.
		suppress_enclosed(siblings, &mut enrichments);

		// Pass 2: lift `min_height` of upper setbacks/penthouses wholly inside a continuous vertical stack of wider
		// sibling podiums.
		let mut lifted_any = false;
		for &upper in siblings {
			if enrichments[upper].suppressed {
				continue;
			}
			let pb_u = &projected[upper];
			let (Some(geos_u), true) = (pb_u.geos_poly.as_ref(), pb_u.area_m2 > 0.1) else {
				continue;
			};
			let (orig_mh_u, h_u) = effective_span(upper, &enrichments);
			let mut enclosing_spans: Vec<(f64, f64)> = Vec::new();
			for &podium in siblings {
				if upper == podium || enrichments[podium].suppressed {
					continue;
				}
				let pb_p = &projected[podium];
				if pb_u.bbox_m[0] > pb_p.bbox_m[2]
					|| pb_p.bbox_m[0] > pb_u.bbox_m[2]
					|| pb_u.bbox_m[1] > pb_p.bbox_m[3]
					|| pb_p.bbox_m[1] > pb_u.bbox_m[3]
				{
					continue;
				}
				let (mh_p, h_p) = effective_span(podium, &enrichments);
				if h_u <= h_p + 0.05 || orig_mh_u >= h_p - 0.05 {
					continue;
				}
				let Some(geos_p) = pb_p.geos_poly.as_ref() else {
					continue;
				};
				let Ok(inter) = geos_u.intersection(geos_p) else {
					continue;
				};
				let Ok(inter_area) = inter.area() else {
					continue;
				};
				if inter_area / pb_u.area_m2 >= 0.98 {
					enclosing_spans.push((mh_p, h_p));
				}
			}
			enclosing_spans.sort_by(|a, b| a.0.total_cmp(&b.0));
			let mut lifted_mh = orig_mh_u;
			for (mh_p, h_p) in enclosing_spans {
				if mh_p <= lifted_mh + 0.05 && h_p > lifted_mh {
					lifted_mh = h_p;
				}
			}
			if lifted_mh > orig_mh_u + 0.05 {
				enrichments[upper].resolved_min_height = Some(lifted_mh);
				lifted_any = true;
			}
		}
		// Pass 3: suppress any lifted part whose resolved vertical span now sits wholly inside another sibling.
		if lifted_any {
			suppress_enclosed(siblings, &mut enrichments);
		}
	}

	// Drop suppressed duplicate parts from the spatial grid so venues bind to the surviving sibling.
	if enrichments.iter().any(|e| e.suppressed) {
		for list in grid.values_mut() {
			list.retain(|&idx| !enrichments[idx].suppressed);
		}
	}

	// Stage 1: Link each commercial venue to its containing building (smallest footprint wins), else nearest within
	// `max_snap_meters` unless ambiguous.
	let mut kind_counts: Vec<[u32; 3]> = vec![[0; 3]; buildings.len()];
	let mut has_mall_anchor = vec![false; buildings.len()];
	let mut candidates_seen: Vec<usize> = Vec::new();

	for venue in venues {
		let (vx, vy) = proj.to_m(venue.lon, venue.lat);
		let pt = Point::new(vx, vy);
		let r_cells = (config.max_snap_meters / cell_m).ceil() as i32;
		let gx = (vx / cell_m).floor() as i32;
		let gy = (vy / cell_m).floor() as i32;

		candidates_seen.clear();
		for cy in (gy - r_cells)..=(gy + r_cells) {
			for cx in (gx - r_cells)..=(gx + r_cells) {
				if let Some(list) = grid.get(&(cx, cy)) {
					candidates_seen.extend_from_slice(list);
				}
			}
		}
		candidates_seen.sort_unstable();
		candidates_seen.dedup();

		let mut containing: Vec<(usize, f64)> = Vec::new();
		for &bidx in &candidates_seen {
			let pb = &projected[bidx];
			if pb.area_m2 < 20.0 {
				continue;
			}
			if vx < pb.bbox_m[0] || vx > pb.bbox_m[2] || vy < pb.bbox_m[1] || vy > pb.bbox_m[3] {
				continue;
			}
			if pb.geo_poly.contains(&pt) {
				containing.push((bidx, pb.area_m2));
			}
		}

		let matched: Option<(usize, f64)> = if !containing.is_empty() {
			// Prefer the smallest containing footprint (building_part over giant podium, or tight footprint).
			containing.sort_by(|a, b| a.1.total_cmp(&b.1));
			report.contained_matches += 1;
			Some((containing[0].0, 1.0))
		} else {
			let mut nearest: Vec<(usize, f64)> = Vec::new();
			for &bidx in &candidates_seen {
				let pb = &projected[bidx];
				if pb.area_m2 < 20.0 {
					continue;
				}
				// Fast bbox distance reject.
				let dx = (pb.bbox_m[0] - vx).max(0.0).max(vx - pb.bbox_m[2]);
				let dy = (pb.bbox_m[1] - vy).max(0.0).max(vy - pb.bbox_m[3]);
				if dx * dx + dy * dy > config.max_snap_meters * config.max_snap_meters {
					continue;
				}
				let dist = Euclidean::distance(&pb.geo_poly, &pt);
				if dist <= config.max_snap_meters {
					nearest.push((bidx, dist));
				}
			}
			nearest.sort_by(|a, b| a.1.total_cmp(&b.1));
			match nearest.as_slice() {
				[] => {
					report.unmatched_venues += 1;
					None
				}
				[(only, _)] => {
					report.snapped_matches += 1;
					Some((*only, 0.65))
				}
				[(first, d1), (_second, d2), ..] if d2 - d1 < config.ambiguity_margin_meters => {
					// Ambiguous street-interpolated point equidistant between two buildings: skip assigning rather
					// than corrupting an adjacent non-commercial building.
					let _ = first;
					report.ambiguous_venues += 1;
					None
				}
				[(first, _), ..] => {
					report.snapped_matches += 1;
					Some((*first, 0.65))
				}
			}
		};

		if let Some((bidx, match_weight)) = matched {
			let e = &mut enrichments[bidx];
			e.venue_count += 1;
			e.commercial_score += venue.kind.weight() * match_weight * venue.confidence.clamp(0.5, 1.0);
			let kidx = match venue.kind {
				CommercialVenueKind::Dining => 0,
				CommercialVenueKind::Retail => 1,
				CommercialVenueKind::Entertainment => 2,
			};
			kind_counts[bidx][kidx] += 1;
			if venue.is_mall_anchor {
				has_mall_anchor[bidx] = true;
			}
		}
	}

	for (bidx, e) in enrichments.iter_mut().enumerate() {
		if e.venue_count > 0 {
			let c = kind_counts[bidx];
			e.dominant_category = if c[0] >= c[1] && c[0] >= c[2] {
				Some("dining")
			} else if c[1] >= c[2] {
				Some("retail")
			} else {
				Some("entertainment")
			};
		}
	}

	// Stage 2: Identify seed commercial footprints and cluster them by edge-to-edge proximity.
	let mut is_seed = vec![false; buildings.len()];
	for (bidx, e) in enrichments.iter().enumerate() {
		let retail_class = buildings[bidx]
			.class
			.as_deref()
			.is_some_and(|c| matches!(c, "retail" | "commercial" | "supermarket" | "mall"));
		if e.commercial_score >= 0.85 || has_mall_anchor[bidx] || (retail_class && e.venue_count >= 1) {
			is_seed[bidx] = true;
			report.seed_buildings += 1;
		}
	}

	let seed_indices: Vec<usize> = (0..buildings.len()).filter(|&i| is_seed[i]).collect();
	let mut seed_adj: HashMap<usize, Vec<usize>> = HashMap::new();
	let cluster_r_cells = (config.cluster_distance_meters / cell_m).ceil() as i32;

	for &i in &seed_indices {
		let pb_i = &projected[i];
		let Some(geos_i) = pb_i.geos_poly.as_ref() else {
			continue;
		};
		let gx0 = (pb_i.bbox_m[0] / cell_m).floor() as i32 - cluster_r_cells;
		let gx1 = (pb_i.bbox_m[2] / cell_m).floor() as i32 + cluster_r_cells;
		let gy0 = (pb_i.bbox_m[1] / cell_m).floor() as i32 - cluster_r_cells;
		let gy1 = (pb_i.bbox_m[3] / cell_m).floor() as i32 + cluster_r_cells;

		candidates_seen.clear();
		for cy in gy0..=gy1 {
			for cx in gx0..=gx1 {
				if let Some(list) = grid.get(&(cx, cy)) {
					for &j in list {
						if j > i && is_seed[j] {
							candidates_seen.push(j);
						}
					}
				}
			}
		}
		candidates_seen.sort_unstable();
		candidates_seen.dedup();

		for &j in &candidates_seen {
			let pb_j = &projected[j];
			let dx = (pb_i.bbox_m[0] - pb_j.bbox_m[2])
				.max(pb_j.bbox_m[0] - pb_i.bbox_m[2])
				.max(0.0);
			let dy = (pb_i.bbox_m[1] - pb_j.bbox_m[3])
				.max(pb_j.bbox_m[1] - pb_i.bbox_m[3])
				.max(0.0);
			if dx * dx + dy * dy > config.cluster_distance_meters * config.cluster_distance_meters {
				continue;
			}
			if let Some(geos_j) = pb_j.geos_poly.as_ref() {
				if geos_i
					.distance(geos_j)
					.is_ok_and(|d| d <= config.cluster_distance_meters)
				{
					seed_adj.entry(i).or_default().push(j);
					seed_adj.entry(j).or_default().push(i);
				}
			}
		}
	}

	// Connected components of seed footprints.
	let mut visited = vec![false; buildings.len()];
	let mut clusters: Vec<Vec<usize>> = Vec::new();
	let mut queue = VecDeque::new();
	for &start in &seed_indices {
		if visited[start] {
			continue;
		}
		visited[start] = true;
		let mut comp = Vec::new();
		queue.push_back(start);
		while let Some(u) = queue.pop_front() {
			comp.push(u);
			if let Some(nbrs) = seed_adj.get(&u) {
				for &v in nbrs {
					if !visited[v] {
						visited[v] = true;
						queue.push_back(v);
					}
				}
			}
		}

		let total_venues: usize = comp.iter().map(|&idx| enrichments[idx].venue_count as usize).sum();
		let any_anchor = comp.iter().any(|&idx| has_mall_anchor[idx]);
		let qualifies = (comp.len() >= config.min_seed_buildings && total_venues >= config.min_cluster_venues)
			|| (total_venues >= config.dense_anchor_min_venues && (any_anchor || comp.len() >= 2));
		if qualifies {
			clusters.push(comp);
		}
	}

	// Stage 3: Build softened commercial corridor ground polygons and assign member buildings to clusters.
	let mut areas = Vec::new();
	let mut clustered_members: Vec<usize> = Vec::new();

	for (cidx, members) in clusters.iter().enumerate() {
		let cluster_id = (cidx + 1) as i32;
		let mut buffered_parts: Vec<GeosGeometry> = Vec::new();
		let mut cluster_venues = 0i32;
		let mut cat_tally = [0u32; 3];

		for &bidx in members {
			enrichments[bidx].cluster_id = Some(cluster_id);
			clustered_members.push(bidx);
			cluster_venues += enrichments[bidx].venue_count;
			for k in 0..3 {
				cat_tally[k] += kind_counts[bidx][k];
			}
			if let Some(poly) = projected[bidx].geos_poly.as_ref() {
				if let Ok(buf) = poly.buffer(config.ground_buffer_meters, 6) {
					buffered_parts.push(buf);
				}
			}
		}

		// Also include sibling building_parts that overlap a clustered parent building so multi-part towers/podiums
		// (like Brookfield Place or Hudson's Detroit) color every roof part distinctly.
		let mut sibling_additions: Vec<usize> = Vec::new();
		for &bidx in members {
			let pb = &projected[bidx];
			let Some(geos_b) = pb.geos_poly.as_ref() else {
				continue;
			};
			let gx0 = (pb.bbox_m[0] / cell_m).floor() as i32;
			let gx1 = (pb.bbox_m[2] / cell_m).floor() as i32;
			let gy0 = (pb.bbox_m[1] / cell_m).floor() as i32;
			let gy1 = (pb.bbox_m[3] / cell_m).floor() as i32;
			for cy in gy0..=gy1 {
				for cx in gx0..=gx1 {
					if let Some(list) = grid.get(&(cx, cy)) {
						for &other in list {
							if enrichments[other].cluster_id.is_some() {
								continue;
							}
							if !buildings[other].is_part && !buildings[bidx].is_part {
								continue;
							}
							if let Some(geos_o) = projected[other].geos_poly.as_ref() {
								if geos_b.intersects(geos_o).unwrap_or(false) {
									sibling_additions.push(other);
								}
							}
						}
					}
				}
			}
		}
		sibling_additions.sort_unstable();
		sibling_additions.dedup();
		for bidx in sibling_additions {
			enrichments[bidx].cluster_id = Some(cluster_id);
			clustered_members.push(bidx);
			if let Some(poly) = projected[bidx].geos_poly.as_ref() {
				if let Ok(buf) = poly.buffer(config.ground_buffer_meters, 6) {
					buffered_parts.push(buf);
				}
			}
		}

		if buffered_parts.is_empty() {
			continue;
		}
		let Ok(collection) = GeosGeometry::create_geometry_collection(buffered_parts) else {
			continue;
		};
		let Ok(unioned) = collection.unary_union() else {
			continue;
		};
		// Morphological closing bridges narrow alleys and courtyards between opposite storefronts without
		// expanding outward over wide parking lots.
		let closed = if config.corridor_close_meters > 0.0 {
			unioned
				.buffer(config.corridor_close_meters, 6)
				.and_then(|g| g.buffer(-config.corridor_close_meters, 6))
				.unwrap_or(unioned)
		} else {
			unioned
		};

		// Absorb untagged buildings nestled inside the closed commercial corridor polygon so blocks do not show
		// uncolored white pockets surrounded by tinted commercial structures.
		let mut cmin_x = f64::INFINITY;
		let mut cmin_y = f64::INFINITY;
		let mut cmax_x = f64::NEG_INFINITY;
		let mut cmax_y = f64::NEG_INFINITY;
		for &bidx in members {
			let b = &projected[bidx].bbox_m;
			cmin_x = cmin_x.min(b[0]);
			cmin_y = cmin_y.min(b[1]);
			cmax_x = cmax_x.max(b[2]);
			cmax_y = cmax_y.max(b[3]);
		}
		let pad = config.ground_buffer_meters + config.corridor_close_meters;
		let cgx0 = ((cmin_x - pad) / cell_m).floor() as i32;
		let cgx1 = ((cmax_x + pad) / cell_m).floor() as i32;
		let cgy0 = ((cmin_y - pad) / cell_m).floor() as i32;
		let cgy1 = ((cmax_y + pad) / cell_m).floor() as i32;
		let mut pocket_additions: Vec<usize> = Vec::new();
		for cy in cgy0..=cgy1 {
			for cx in cgx0..=cgx1 {
				if let Some(list) = grid.get(&(cx, cy)) {
					for &other in list {
						if enrichments[other].cluster_id.is_some()
							|| enrichments[other].suppressed
							|| buildings[other].has_parts
						{
							continue;
						}
						let po = &projected[other];
						let Some(geos_o) = po.geos_poly.as_ref() else {
							continue;
						};
						let inside = geos_o
							.get_centroid()
							.ok()
							.is_some_and(|pt| closed.contains(&pt).unwrap_or(false));
						if inside
							|| (closed.intersects(geos_o).unwrap_or(false)
								&& po.area_m2 > 0.0 && closed
								.intersection(geos_o)
								.ok()
								.and_then(|inter| inter.area().ok())
								.is_some_and(|a| a >= po.area_m2 * 0.35))
						{
							pocket_additions.push(other);
						}
					}
				}
			}
		}
		pocket_additions.sort_unstable();
		pocket_additions.dedup();
		for bidx in pocket_additions {
			enrichments[bidx].cluster_id = Some(cluster_id);
			clustered_members.push(bidx);
		}

		let simplified = if config.simplify_meters > 0.0 {
			closed
				.topology_preserve_simplify(config.simplify_meters)
				.unwrap_or(closed)
		} else {
			closed
		};
		let polygons = extract_geos_polygons(&simplified, &proj);
		if polygons.is_empty() {
			continue;
		}

		let mut bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
		for poly in &polygons {
			for ring in poly {
				for &[lon, lat] in ring {
					bbox[0] = bbox[0].min(lon);
					bbox[1] = bbox[1].min(lat);
					bbox[2] = bbox[2].max(lon);
					bbox[3] = bbox[3].max(lat);
				}
			}
		}
		let dominant = if cat_tally[0] >= cat_tally[1] && cat_tally[0] >= cat_tally[2] {
			"dining"
		} else if cat_tally[1] >= cat_tally[2] {
			"retail"
		} else {
			"entertainment"
		};

		areas.push(CommercialArea {
			cluster_id,
			building_count: members.len() as i32,
			venue_count: cluster_venues,
			dominant_category: dominant,
			polygons,
			bbox,
		});
	}

	clustered_members.sort_unstable();
	clustered_members.dedup();
	report.clusters_found = areas.len();
	report.clustered_buildings = clustered_members.len();

	// Stage 4: Group clustered footprints by structure (`building_id` for multi-part towers, else `id`) so all parts
	// of one building share one cohesive tint, then graph-color touching structures with distinct warm tones (`0..k`).
	let mut extra_siblings: Vec<usize> = Vec::new();
	for &idx in &clustered_members {
		if buildings[idx].is_part {
			if let Some(parent_id) = buildings[idx].building_id.as_deref() {
				if let Some(siblings) = all_parts_by_parent.get(parent_id) {
					let cid = enrichments[idx].cluster_id;
					for &sib in siblings {
						if !enrichments[sib].suppressed && enrichments[sib].cluster_id.is_none() {
							enrichments[sib].cluster_id = cid;
							extra_siblings.push(sib);
						}
					}
				}
			}
		}
	}
	clustered_members.extend(extra_siblings);
	clustered_members.sort_unstable();
	clustered_members.dedup();
	report.clustered_buildings = clustered_members.len();

	let mut in_clustered = vec![false; buildings.len()];
	for &idx in &clustered_members {
		in_clustered[idx] = true;
	}

	let mut group_id_by_key: HashMap<&str, usize> = HashMap::new();
	let mut group_keys: Vec<&str> = Vec::new();
	let mut group_members: Vec<Vec<usize>> = Vec::new();
	let mut building_group = vec![usize::MAX; buildings.len()];
	for &idx in &clustered_members {
		let key = if buildings[idx].is_part {
			buildings[idx].building_id.as_deref().unwrap_or(&buildings[idx].id)
		} else {
			buildings[idx].id.as_str()
		};
		let gid = *group_id_by_key.entry(key).or_insert_with(|| {
			let next = group_keys.len();
			group_keys.push(key);
			group_members.push(Vec::new());
			next
		});
		building_group[idx] = gid;
		group_members[gid].push(idx);
	}

	let mut group_adj: Vec<Vec<usize>> = vec![Vec::new(); group_keys.len()];
	let adj_r_cells = (config.adjacency_meters / cell_m).ceil() as i32;

	for &i in &clustered_members {
		let gi = building_group[i];
		let pb_i = &projected[i];
		let Some(geos_i) = pb_i.geos_poly.as_ref() else {
			continue;
		};
		let gx0 = (pb_i.bbox_m[0] / cell_m).floor() as i32 - adj_r_cells;
		let gx1 = (pb_i.bbox_m[2] / cell_m).floor() as i32 + adj_r_cells;
		let gy0 = (pb_i.bbox_m[1] / cell_m).floor() as i32 - adj_r_cells;
		let gy1 = (pb_i.bbox_m[3] / cell_m).floor() as i32 + adj_r_cells;

		candidates_seen.clear();
		for cy in gy0..=gy1 {
			for cx in gx0..=gx1 {
				if let Some(list) = grid.get(&(cx, cy)) {
					for &j in list {
						if j > i && in_clustered[j] && building_group[j] != gi {
							candidates_seen.push(j);
						}
					}
				}
			}
		}
		candidates_seen.sort_unstable();
		candidates_seen.dedup();

		for &j in &candidates_seen {
			let gj = building_group[j];
			let pb_j = &projected[j];
			let dx = (pb_i.bbox_m[0] - pb_j.bbox_m[2])
				.max(pb_j.bbox_m[0] - pb_i.bbox_m[2])
				.max(0.0);
			let dy = (pb_i.bbox_m[1] - pb_j.bbox_m[3])
				.max(pb_j.bbox_m[1] - pb_i.bbox_m[3])
				.max(0.0);
			if dx * dx + dy * dy > config.adjacency_meters * config.adjacency_meters {
				continue;
			}
			if let Some(geos_j) = pb_j.geos_poly.as_ref() {
				if geos_i.distance(geos_j).is_ok_and(|d| d <= config.adjacency_meters) {
					group_adj[gi].push(gj);
					group_adj[gj].push(gi);
				}
			}
		}
	}

	for nbrs in &mut group_adj {
		nbrs.sort_unstable();
		nbrs.dedup();
	}
	report.adjacent_pairs = group_adj.iter().map(Vec::len).sum::<usize>() / 2;

	// Degree-descending greedy coloring per structure group with deterministic hash offset.
	let mut order: Vec<usize> = (0..group_keys.len()).collect();
	order.sort_by(|&a, &b| {
		group_adj[b]
			.len()
			.cmp(&group_adj[a].len())
			.then_with(|| group_keys[a].cmp(group_keys[b]))
	});

	let k = config.palette_size.max(2);
	let mut group_color: Vec<Option<usize>> = vec![None; group_keys.len()];
	for gid in order {
		let mut neighbor_counts = vec![0usize; k];
		for &n in &group_adj[gid] {
			if let Some(c) = group_color[n] {
				neighbor_counts[c] += 1;
			}
		}
		let start = hash_index(group_keys[gid], k);
		let mut best_color = start;
		let mut best_conflicts = usize::MAX;
		for offset in 0..k {
			let cand = (start + offset) % k;
			if neighbor_counts[cand] < best_conflicts {
				best_conflicts = neighbor_counts[cand];
				best_color = cand;
				if best_conflicts == 0 {
					break;
				}
			}
		}
		group_color[gid] = Some(best_color);
		for &member in &group_members[gid] {
			enrichments[member].commercial_tint = Some(best_color as i32);
		}
	}

	// Self-verify adjacent structure tint separation.
	for (gi, nbrs) in group_adj.iter().enumerate() {
		let ci = group_color[gi];
		for &gj in nbrs {
			if gj > gi && ci.is_some() && ci == group_color[gj] {
				report.adjacent_tint_collisions += 1;
			}
		}
	}

	CommercialAnalysis {
		areas,
		enrichments,
		report,
	}
}

fn encode_wkb_polygon(rings: &[Vec<[f64; 2]>]) -> Vec<u8> {
	let coord_count: usize = rings.iter().map(Vec::len).sum();
	let mut out = Vec::with_capacity(9 + rings.len() * 4 + coord_count * 16);
	out.push(1u8);
	out.extend_from_slice(&3u32.to_le_bytes());
	out.extend_from_slice(&(rings.len() as u32).to_le_bytes());
	for ring in rings {
		out.extend_from_slice(&(ring.len() as u32).to_le_bytes());
		for &[x, y] in ring {
			out.extend_from_slice(&x.to_le_bytes());
			out.extend_from_slice(&y.to_le_bytes());
		}
	}
	out
}

fn encode_wkb_multipolygon(polygons: &[Vec<Vec<[f64; 2]>>]) -> Vec<u8> {
	if polygons.len() == 1 {
		return encode_wkb_polygon(&polygons[0]);
	}
	let mut out = Vec::new();
	out.push(1u8);
	out.extend_from_slice(&6u32.to_le_bytes());
	out.extend_from_slice(&(polygons.len() as u32).to_le_bytes());
	for poly in polygons {
		out.extend_from_slice(&encode_wkb_polygon(poly));
	}
	out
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
	Arc::new(StructArray::new(
		bbox_fields(),
		vec![
			Arc::new(xmin.finish()),
			Arc::new(ymin.finish()),
			Arc::new(xmax.finish()),
			Arc::new(ymax.finish()),
		],
		None,
	))
}

fn commercial_areas_schema() -> Arc<Schema> {
	Arc::new(Schema::new(vec![
		Field::new("geometry", DataType::Binary, false),
		Field::new("kind", DataType::Utf8, false),
		Field::new("cluster_id", DataType::Int32, false),
		Field::new("building_count", DataType::Int32, false),
		Field::new("venue_count", DataType::Int32, false),
		Field::new("dominant_category", DataType::Utf8, false),
		Field::new("bbox", DataType::Struct(bbox_fields()), false),
	]))
}

fn commercial_areas_batch(schema: &Arc<Schema>, areas: &[CommercialArea]) -> io::Result<RecordBatch> {
	let mut geom = BinaryBuilder::with_capacity(areas.len(), areas.len() * 512);
	let mut kind = StringBuilder::with_capacity(areas.len(), areas.len() * 16);
	let mut cluster_id = Int32Builder::with_capacity(areas.len());
	let mut building_count = Int32Builder::with_capacity(areas.len());
	let mut venue_count = Int32Builder::with_capacity(areas.len());
	let mut dominant_category = StringBuilder::with_capacity(areas.len(), areas.len() * 12);
	let mut boxes = Vec::with_capacity(areas.len());

	for area in areas {
		geom.append_value(encode_wkb_multipolygon(&area.polygons));
		kind.append_value("commercial_area");
		cluster_id.append_value(area.cluster_id);
		building_count.append_value(area.building_count);
		venue_count.append_value(area.venue_count);
		dominant_category.append_value(area.dominant_category);
		boxes.push(area.bbox);
	}

	RecordBatch::try_new(
		schema.clone(),
		vec![
			Arc::new(geom.finish()),
			Arc::new(kind.finish()),
			Arc::new(cluster_id.finish()),
			Arc::new(building_count.finish()),
			Arc::new(venue_count.finish()),
			Arc::new(dominant_category.finish()),
			build_bbox_array(&boxes),
		],
	)
	.map_err(io::Error::other)
}

fn default_parquet_props() -> WriterProperties {
	WriterProperties::builder()
		.set_compression(Compression::ZSTD(Default::default()))
		.build()
}

fn fast_scratch_parquet_props() -> WriterProperties {
	WriterProperties::builder()
		.set_compression(Compression::ZSTD(ZstdLevel::try_new(1).expect("valid ZSTD level 1")))
		.set_max_row_group_row_count(Some(65_536))
		.build()
}

/// Writes commercial ground corridor polygons to GeoParquet (`kind = "commercial_area"`, `cluster_id`,
/// `building_count`, `venue_count`, `dominant_category`, `bbox`).
pub fn write_commercial_areas_parquet(path: &Path, areas: &[CommercialArea]) -> io::Result<()> {
	let schema = commercial_areas_schema();
	let batch = commercial_areas_batch(&schema, areas)?;
	let file = File::create(path)?;
	let mut writer = ArrowWriter::try_new(file, schema, Some(default_parquet_props())).map_err(io::Error::other)?;
	writer.write(&batch).map_err(io::Error::other)?;
	writer.close().map_err(io::Error::other)?;
	Ok(())
}

fn source_struct_fields() -> Fields {
	Fields::from(vec![
		Field::new("property", DataType::Utf8, true),
		Field::new("dataset", DataType::Utf8, true),
		Field::new("record_id", DataType::Utf8, true),
	])
}

fn enriched_buildings_schema() -> Arc<Schema> {
	let source_fields = source_struct_fields();
	Arc::new(Schema::new(vec![
		Field::new("id", DataType::Utf8, false),
		Field::new("geometry", DataType::Binary, false),
		Field::new("has_parts", DataType::Boolean, true),
		Field::new("building_id", DataType::Utf8, true),
		Field::new("class", DataType::Utf8, true),
		Field::new("subtype", DataType::Utf8, true),
		Field::new("height", DataType::Float64, true),
		Field::new("min_height", DataType::Float64, true),
		Field::new("num_floors", DataType::Int32, true),
		Field::new("facade_color", DataType::Utf8, true),
		Field::new("facade_material", DataType::Utf8, true),
		Field::new("roof_color", DataType::Utf8, true),
		Field::new("roof_material", DataType::Utf8, true),
		Field::new("roof_shape", DataType::Utf8, true),
		Field::new("roof_height", DataType::Float64, true),
		Field::new("roof_orientation", DataType::Utf8, true),
		Field::new(
			"sources",
			DataType::List(Arc::new(Field::new("item", DataType::Struct(source_fields), true))),
			true,
		),
		Field::new("commercial_cluster", DataType::Int32, true),
		Field::new("commercial_tint", DataType::Int32, true),
		Field::new("commercial_venues", DataType::Int32, true),
		Field::new("commercial_category", DataType::Utf8, true),
		Field::new("bbox", DataType::Struct(bbox_fields()), false),
	]))
}

fn enriched_buildings_batch(
	schema: &Arc<Schema>,
	buildings: &[BuildingInput],
	enrichments: &[BuildingEnrichment],
	indices: &[usize],
) -> io::Result<RecordBatch> {
	let source_fields = source_struct_fields();
	let n = indices.len();
	let mut id = StringBuilder::with_capacity(n, n * 36);
	let mut geom = BinaryBuilder::with_capacity(n, n * 256);
	let mut has_parts = BooleanBuilder::with_capacity(n);
	let mut building_id = StringBuilder::with_capacity(n, n * 36);
	let mut class = StringBuilder::with_capacity(n, n * 12);
	let mut subtype = StringBuilder::with_capacity(n, n * 12);
	let mut height = Float64Builder::with_capacity(n);
	let mut min_height = Float64Builder::with_capacity(n);
	let mut num_floors = Int32Builder::with_capacity(n);
	let mut facade_color = StringBuilder::with_capacity(n, n * 8);
	let mut facade_material = StringBuilder::with_capacity(n, n * 12);
	let mut roof_color = StringBuilder::with_capacity(n, n * 8);
	let mut roof_material = StringBuilder::with_capacity(n, n * 12);
	let mut roof_shape = StringBuilder::with_capacity(n, n * 8);
	let mut roof_height = Float64Builder::with_capacity(n);
	let mut roof_orientation = StringBuilder::with_capacity(n, n * 8);
	let mut sources = ListBuilder::new(StructBuilder::from_fields(source_fields, n));
	let mut commercial_cluster = Int32Builder::with_capacity(n);
	let mut commercial_tint = Int32Builder::with_capacity(n);
	let mut commercial_venues = Int32Builder::with_capacity(n);
	let mut commercial_category = StringBuilder::with_capacity(n, n * 12);
	let mut boxes = Vec::with_capacity(n);

	for &i in indices {
		let b = &buildings[i];
		let e = &enrichments[i];
		id.append_value(&b.id);
		geom.append_value(encode_wkb_polygon(&b.rings));
		has_parts.append_option((!b.is_part).then_some(b.has_parts));
		building_id.append_option(b.building_id.as_deref());
		class.append_option(b.class.as_deref());
		subtype.append_option(b.subtype.as_deref());
		height.append_option(b.height);
		min_height.append_option(e.resolved_min_height.or(b.min_height));
		num_floors.append_option(b.num_floors);
		facade_color.append_option(b.facade_color.as_deref());
		facade_material.append_option(b.facade_material.as_deref());
		roof_color.append_option(b.roof_color.as_deref());
		roof_material.append_option(b.roof_material.as_deref());
		roof_shape.append_option(b.roof_shape.as_deref());
		roof_height.append_option(b.roof_height);
		roof_orientation.append_option(b.roof_orientation.as_deref());
		if b.sources.is_empty() {
			sources.append(false);
		} else {
			let values = sources.values();
			for (dataset, record_id) in &b.sources {
				values
					.field_builder::<StringBuilder>(0)
					.expect("property field")
					.append_value("");
				values
					.field_builder::<StringBuilder>(1)
					.expect("dataset field")
					.append_value(dataset);
				values
					.field_builder::<StringBuilder>(2)
					.expect("record_id field")
					.append_value(record_id);
				values.append(true);
			}
			sources.append(true);
		}
		commercial_cluster.append_option(e.cluster_id);
		commercial_tint.append_option(e.commercial_tint);
		commercial_venues.append_option((e.venue_count > 0).then_some(e.venue_count));
		commercial_category.append_option(e.dominant_category);
		boxes.push(b.bbox);
	}

	RecordBatch::try_new(
		schema.clone(),
		vec![
			Arc::new(id.finish()),
			Arc::new(geom.finish()),
			Arc::new(has_parts.finish()),
			Arc::new(building_id.finish()),
			Arc::new(class.finish()),
			Arc::new(subtype.finish()),
			Arc::new(height.finish()),
			Arc::new(min_height.finish()),
			Arc::new(num_floors.finish()),
			Arc::new(facade_color.finish()),
			Arc::new(facade_material.finish()),
			Arc::new(roof_color.finish()),
			Arc::new(roof_material.finish()),
			Arc::new(roof_shape.finish()),
			Arc::new(roof_height.finish()),
			Arc::new(roof_orientation.finish()),
			Arc::new(sources.finish()),
			Arc::new(commercial_cluster.finish()),
			Arc::new(commercial_tint.finish()),
			Arc::new(commercial_venues.finish()),
			Arc::new(commercial_category.finish()),
			build_bbox_array(&boxes),
		],
	)
	.map_err(io::Error::other)
}

/// Streams per-cell commercial corridor areas and enriched buildings directly into Parquet row groups so planet-scale
/// runs keep only one cell in memory at a time.
pub struct CommercialParquetWriter {
	out_dir: PathBuf,
	areas_schema: Arc<Schema>,
	buildings_schema: Arc<Schema>,
	areas_writer: ArrowWriter<File>,
	building_writer: Option<ArrowWriter<File>>,
	part_writer: Option<ArrowWriter<File>>,
}

impl CommercialParquetWriter {
	/// Opens the output directory and initializes the `commercial-areas.parquet` writer.
	pub fn new(out_dir: &Path) -> io::Result<Self> {
		std::fs::create_dir_all(out_dir)?;
		let areas_schema = commercial_areas_schema();
		let buildings_schema = enriched_buildings_schema();
		let areas_file = File::create(out_dir.join("commercial-areas.parquet"))?;
		let areas_writer = ArrowWriter::try_new(areas_file, areas_schema.clone(), Some(default_parquet_props()))
			.map_err(io::Error::other)?;
		Ok(Self {
			out_dir: out_dir.to_path_buf(),
			areas_schema,
			buildings_schema,
			areas_writer,
			building_writer: None,
			part_writer: None,
		})
	}

	/// Appends a cell's deduplicated commercial corridor areas as one row group.
	pub fn write_areas(&mut self, areas: &[CommercialArea]) -> io::Result<()> {
		if areas.is_empty() {
			return Ok(());
		}
		let batch = commercial_areas_batch(&self.areas_schema, areas)?;
		self.areas_writer.write(&batch).map_err(io::Error::other)
	}

	/// Appends a cell's home buildings and building parts (`include[i] == true` and unsuppressed) into the
	/// hive-partitioned Overture GeoParquet writers.
	pub fn write_buildings_filtered(
		&mut self,
		buildings: &[BuildingInput],
		enrichments: &[BuildingEnrichment],
		include: &[bool],
	) -> io::Result<()> {
		let mut building_indices = Vec::new();
		let mut part_indices = Vec::new();
		for (i, b) in buildings.iter().enumerate() {
			if !include[i] || enrichments[i].suppressed {
				continue;
			}
			if b.is_part {
				part_indices.push(i);
			} else {
				building_indices.push(i);
			}
		}

		if !building_indices.is_empty() {
			let batch = enriched_buildings_batch(&self.buildings_schema, buildings, enrichments, &building_indices)?;
			if self.building_writer.is_none() {
				let dir = self.out_dir.join("theme=buildings").join("type=building");
				std::fs::create_dir_all(&dir)?;
				let file = File::create(dir.join("data.parquet"))?;
				self.building_writer = Some(
					ArrowWriter::try_new(file, self.buildings_schema.clone(), Some(default_parquet_props()))
						.map_err(io::Error::other)?,
				);
			}
			self.building_writer
				.as_mut()
				.unwrap()
				.write(&batch)
				.map_err(io::Error::other)?;
		}

		if !part_indices.is_empty() {
			let batch = enriched_buildings_batch(&self.buildings_schema, buildings, enrichments, &part_indices)?;
			if self.part_writer.is_none() {
				let dir = self.out_dir.join("theme=buildings").join("type=building_part");
				std::fs::create_dir_all(&dir)?;
				let file = File::create(dir.join("data.parquet"))?;
				self.part_writer = Some(
					ArrowWriter::try_new(file, self.buildings_schema.clone(), Some(default_parquet_props()))
						.map_err(io::Error::other)?,
				);
			}
			self.part_writer
				.as_mut()
				.unwrap()
				.write(&batch)
				.map_err(io::Error::other)?;
		}
		Ok(())
	}

	/// Flushes Parquet footers and closes every open output file.
	pub fn finish(self) -> io::Result<()> {
		self.areas_writer.close().map_err(io::Error::other)?;
		if let Some(writer) = self.building_writer {
			writer.close().map_err(io::Error::other)?;
		}
		if let Some(writer) = self.part_writer {
			writer.close().map_err(io::Error::other)?;
		}
		Ok(())
	}
}

/// Worker-local streaming writer for one part of commercial-enriched Overture GeoParquet under
/// `<out_dir>/theme=buildings/type={building,building_part}/part-{part_index:03}.parquet`.
///
/// Uses ZSTD level 1 so parallel workers can compress planet-scale building footprints at full core throughput without
/// sharing a single writer lock.
pub struct CommercialBuildingsPartWriter {
	out_dir: PathBuf,
	part_name: String,
	buildings_schema: Arc<Schema>,
	props: WriterProperties,
	building_writer: Option<ArrowWriter<File>>,
	part_writer: Option<ArrowWriter<File>>,
}

impl CommercialBuildingsPartWriter {
	/// Initializes a worker-local writer that lazily creates `part-{part_index:03}.parquet` files on first write.
	pub fn new(out_dir: &Path, part_index: usize) -> Self {
		Self {
			out_dir: out_dir.to_path_buf(),
			part_name: format!("part-{part_index:03}.parquet"),
			buildings_schema: enriched_buildings_schema(),
			props: fast_scratch_parquet_props(),
			building_writer: None,
			part_writer: None,
		}
	}

	/// Appends a cell's home buildings and building parts (`include[i] == true` and unsuppressed) into this worker's
	/// part files.
	pub fn write_buildings_filtered(
		&mut self,
		buildings: &[BuildingInput],
		enrichments: &[BuildingEnrichment],
		include: &[bool],
	) -> io::Result<()> {
		let mut building_indices = Vec::new();
		let mut part_indices = Vec::new();
		for (i, b) in buildings.iter().enumerate() {
			if !include[i] || enrichments[i].suppressed {
				continue;
			}
			if b.is_part {
				part_indices.push(i);
			} else {
				building_indices.push(i);
			}
		}

		if !building_indices.is_empty() {
			let batch = enriched_buildings_batch(&self.buildings_schema, buildings, enrichments, &building_indices)?;
			if self.building_writer.is_none() {
				let dir = self.out_dir.join("theme=buildings").join("type=building");
				std::fs::create_dir_all(&dir)?;
				let file = File::create(dir.join(&self.part_name))?;
				self.building_writer = Some(
					ArrowWriter::try_new(file, self.buildings_schema.clone(), Some(self.props.clone()))
						.map_err(io::Error::other)?,
				);
			}
			self.building_writer
				.as_mut()
				.unwrap()
				.write(&batch)
				.map_err(io::Error::other)?;
		}

		if !part_indices.is_empty() {
			let batch = enriched_buildings_batch(&self.buildings_schema, buildings, enrichments, &part_indices)?;
			if self.part_writer.is_none() {
				let dir = self.out_dir.join("theme=buildings").join("type=building_part");
				std::fs::create_dir_all(&dir)?;
				let file = File::create(dir.join(&self.part_name))?;
				self.part_writer = Some(
					ArrowWriter::try_new(file, self.buildings_schema.clone(), Some(self.props.clone()))
						.map_err(io::Error::other)?,
				);
			}
			self.part_writer
				.as_mut()
				.unwrap()
				.write(&batch)
				.map_err(io::Error::other)?;
		}
		Ok(())
	}

	/// Flushes Parquet footers and closes any open part files.
	pub fn finish(self) -> io::Result<()> {
		if let Some(writer) = self.building_writer {
			writer.close().map_err(io::Error::other)?;
		}
		if let Some(writer) = self.part_writer {
			writer.close().map_err(io::Error::other)?;
		}
		Ok(())
	}
}

/// Writes commercial-enriched building and building-part footprints into hive-partitioned Overture GeoParquet under
/// `<out_dir>/theme=buildings/type=building/data.parquet` and `type=building_part/data.parquet`.
pub fn write_enriched_buildings_parquet(
	out_dir: &Path,
	buildings: &[BuildingInput],
	enrichments: &[BuildingEnrichment],
) -> io::Result<()> {
	let schema = enriched_buildings_schema();
	for (part_flag, subdir) in [(false, "type=building"), (true, "type=building_part")] {
		let indices: Vec<usize> = buildings
			.iter()
			.enumerate()
			.filter_map(|(i, b)| (b.is_part == part_flag && !enrichments[i].suppressed).then_some(i))
			.collect();
		if indices.is_empty() {
			continue;
		}
		let dir = out_dir.join("theme=buildings").join(subdir);
		std::fs::create_dir_all(&dir)?;
		let path = dir.join("data.parquet");
		let batch = enriched_buildings_batch(&schema, buildings, enrichments, &indices)?;
		let file = File::create(path)?;
		let mut writer =
			ArrowWriter::try_new(file, schema.clone(), Some(default_parquet_props())).map_err(io::Error::other)?;
		writer.write(&batch).map_err(io::Error::other)?;
		writer.close().map_err(io::Error::other)?;
	}
	Ok(())
}

/// Summarizes cluster categories for logging.
pub fn cluster_summary(areas: &[CommercialArea]) -> BTreeMap<&'static str, usize> {
	let mut map = BTreeMap::new();
	for area in areas {
		*map.entry(area.dominant_category).or_insert(0) += 1;
	}
	map
}

#[cfg(test)]
mod tests {
	use super::*;

	fn rect_building(id: &str, lon0: f64, lat0: f64, lon1: f64, lat1: f64) -> BuildingInput {
		BuildingInput {
			id: id.to_owned(),
			rings: vec![vec![
				[lon0, lat0],
				[lon1, lat0],
				[lon1, lat1],
				[lon0, lat1],
				[lon0, lat0],
			]],
			bbox: [lon0, lat0, lon1, lat1],
			is_part: false,
			has_parts: false,
			building_id: None,
			class: None,
			subtype: None,
			height: Some(14.0),
			min_height: None,
			num_floors: Some(3),
			facade_color: None,
			facade_material: None,
			roof_color: None,
			roof_material: None,
			roof_shape: None,
			roof_height: None,
			roof_orientation: None,
			source_dataset: Some("OpenStreetMap".into()),
			sources: Vec::new(),
		}
	}

	fn venue(id: &str, category: &str, kind: CommercialVenueKind, lon: f64, lat: f64) -> VenueInput {
		VenueInput {
			id: id.to_owned(),
			name: Some(id.to_owned()),
			category: category.to_owned(),
			kind,
			is_mall_anchor: category == "shopping_mall",
			confidence: 0.95,
			lon,
			lat,
		}
	}

	#[test]
	fn classifier_keeps_dining_retail_and_excludes_offices_and_parking() {
		assert_eq!(
			classify_commercial_venue(Some("cocktail_bar"), None, Some(0.95), 0.5).map(|v| v.kind),
			Some(CommercialVenueKind::Dining)
		);
		assert_eq!(
			classify_commercial_venue(Some("clothing_store"), None, Some(0.9), 0.5).map(|v| v.kind),
			Some(CommercialVenueKind::Retail)
		);
		assert!(
			classify_commercial_venue(Some("shopping_mall"), None, Some(0.96), 0.5)
				.unwrap()
				.is_mall_anchor
		);
		assert_eq!(
			classify_commercial_venue(Some("legal_service"), None, Some(0.99), 0.5),
			None
		);
		assert_eq!(classify_commercial_venue(Some("parking"), None, Some(0.99), 0.5), None);
		assert_eq!(
			classify_commercial_venue(Some("restaurant"), Some("permanently_closed"), Some(0.99), 0.5),
			None
		);
		assert_eq!(
			classify_commercial_venue(Some("restaurant"), None, Some(0.2), 0.5),
			None
		);
	}

	#[test]
	fn storefront_corridor_clusters_and_colors_touching_roofs_without_collisions_while_isolated_office_stays_gray() {
		// 4 touching storefront buildings in a row along Woodward Ave (~20 m wide each, touching at shared walls).
		// At 42.33° N, 0.00024° lon ≈ 19.7 m, 0.00020° lat ≈ 22.1 m.
		let buildings = vec![
			rect_building("b0", -83.04900, 42.33500, -83.04876, 42.33520),
			rect_building("b1", -83.04876, 42.33500, -83.04852, 42.33520),
			rect_building("b2", -83.04852, 42.33500, -83.04828, 42.33520),
			rect_building("b3", -83.04828, 42.33500, -83.04804, 42.33520),
			// Isolated office tower 250 m north with only 1 lobby cafe.
			rect_building("office", -83.04900, 42.33750, -83.04860, 42.33780),
		];
		let venues = vec![
			venue("v0", "brewery", CommercialVenueKind::Dining, -83.04888, 42.33510),
			venue("v1", "coffee_shop", CommercialVenueKind::Dining, -83.04864, 42.33510),
			venue("v2", "clothing_store", CommercialVenueKind::Retail, -83.04840, 42.33510),
			venue("v3", "gastropub", CommercialVenueKind::Dining, -83.04816, 42.33510),
			venue("v4", "restaurant", CommercialVenueKind::Dining, -83.04812, 42.33512),
			// Single isolated cafe in the office tower.
			venue("v_iso", "cafe", CommercialVenueKind::Dining, -83.04880, 42.33765),
		];

		let result = analyze_commercial_areas(&buildings, &venues, &CommercialConfig::default());
		assert_eq!(result.areas.len(), 1);
		assert_eq!(result.areas[0].building_count, 4);
		assert_eq!(result.areas[0].venue_count, 5);
		assert_eq!(result.report.adjacent_tint_collisions, 0);
		assert!(result.report.adjacent_pairs >= 3);
		// Every storefront has a tint and no touching pair shares the same tint.
		for i in 0..3 {
			assert!(result.enrichments[i].commercial_tint.is_some());
			assert_ne!(
				result.enrichments[i].commercial_tint,
				result.enrichments[i + 1].commercial_tint
			);
		}
		// Isolated office tower with 1 cafe stays unclustered.
		assert_eq!(result.enrichments[4].cluster_id, None);
		assert_eq!(result.enrichments[4].commercial_tint, None);
	}

	#[test]
	fn shopping_mall_podium_qualifies_as_commercial_area() {
		let buildings = vec![rect_building("mall", -74.0160, 40.7125, -74.0148, 40.7138)];
		let venues = vec![
			venue("m0", "shopping_mall", CommercialVenueKind::Retail, -74.0154, 40.7130),
			venue("m1", "clothing_store", CommercialVenueKind::Retail, -74.0155, 40.7132),
			venue("m2", "brewery", CommercialVenueKind::Dining, -74.0156, 40.7128),
			venue(
				"m3",
				"hair_salon",
				CommercialVenueKind::Entertainment,
				-74.0152,
				40.7134,
			),
			venue("m4", "bakery", CommercialVenueKind::Dining, -74.0153, 40.7131),
		];
		let result = analyze_commercial_areas(&buildings, &venues, &CommercialConfig::default());
		assert_eq!(result.areas.len(), 1);
		assert_eq!(result.areas[0].venue_count, 5);
		assert!(result.enrichments[0].commercial_tint.is_some());
	}

	#[test]
	fn has_parts_parent_envelope_is_skipped_in_favor_of_its_building_parts() {
		let mut parent = rect_building("tower-parent", -83.0500, 42.3340, -83.0492, 42.3348);
		parent.has_parts = true;
		let mut podium = rect_building("tower-podium", -83.0500, 42.3340, -83.0492, 42.3348);
		podium.is_part = true;
		podium.building_id = Some("tower-parent".into());
		let mut setback = rect_building("tower-setback", -83.0498, 42.3342, -83.0494, 42.3346);
		setback.is_part = true;
		setback.building_id = Some("tower-parent".into());
		setback.height = Some(60.0);
		let mut b1 = rect_building("shop-1", -83.0492, 42.3340, -83.0489, 42.3344);
		b1.has_parts = false;
		let mut b2 = rect_building("shop-2", -83.0489, 42.3340, -83.0486, 42.3344);
		b2.has_parts = false;
		let buildings = vec![parent, podium, setback, b1, b2];
		let venues = vec![
			venue("v0", "restaurant", CommercialVenueKind::Dining, -83.0496, 42.3344),
			venue("v1", "coffee_shop", CommercialVenueKind::Dining, -83.0495, 42.3343),
			venue("v2", "clothing_store", CommercialVenueKind::Retail, -83.04905, 42.3342),
			venue("v3", "bar", CommercialVenueKind::Dining, -83.04875, 42.3342),
		];
		let result = analyze_commercial_areas(&buildings, &venues, &CommercialConfig::default());
		assert_eq!(result.areas.len(), 1);
		// Parent envelope stays unclustered/untinted; sibling parts share one tint and differ from neighboring shops.
		assert_eq!(result.enrichments[0].commercial_tint, None);
		assert!(result.enrichments[1].commercial_tint.is_some());
		assert_eq!(
			result.enrichments[1].commercial_tint,
			result.enrichments[2].commercial_tint
		);
		assert!(result.enrichments[3].commercial_tint.is_some());
		assert_ne!(
			result.enrichments[1].commercial_tint,
			result.enrichments[3].commercial_tint
		);
	}

	#[test]
	fn enclosed_duplicate_part_is_suppressed_and_unlifted_penthouse_is_lifted() {
		// Models 7 WTC: an enclosed 224 m duplicate inside a 225 m tower plus an unlifted 228 m rooftop penthouse.
		let mut twin_224 = rect_building("wtc7-224", -74.0124, 40.7131, -74.0117, 40.7138);
		twin_224.is_part = true;
		twin_224.building_id = Some("wtc7".into());
		twin_224.height = Some(224.0);
		twin_224.roof_color = Some("#dedcdb".into());

		let mut tower_225 = rect_building("wtc7-225", -74.0124, 40.7131, -74.0117, 40.7138);
		tower_225.is_part = true;
		tower_225.building_id = Some("wtc7".into());
		tower_225.height = Some(225.0);
		tower_225.facade_color = Some("#8085a2".into());

		let mut penthouse = rect_building("wtc7-228", -74.0121, 40.7134, -74.0119, 40.7136);
		penthouse.is_part = true;
		penthouse.building_id = Some("wtc7".into());
		penthouse.height = Some(228.0);
		penthouse.min_height = None;

		let buildings = vec![twin_224, tower_225, penthouse];
		let venues = vec![venue(
			"v0",
			"restaurant",
			CommercialVenueKind::Dining,
			-74.0120,
			40.7134,
		)];
		let result = analyze_commercial_areas(&buildings, &venues, &CommercialConfig::default());
		assert!(result.enrichments[0].suppressed);
		assert!(!result.enrichments[1].suppressed);
		assert!(!result.enrichments[2].suppressed);
		assert_eq!(result.enrichments[2].resolved_min_height, Some(225.0));
	}

	#[test]
	fn nestled_building_inside_commercial_block_receives_tint() {
		// Three adjacent storefronts with an untagged residential building nestled directly between them.
		let buildings = vec![
			rect_building("shop-a", -83.0490, 42.3350, -83.0487, 42.3352),
			rect_building("nestled", -83.0487, 42.3350, -83.0484, 42.3352),
			rect_building("shop-b", -83.0484, 42.3350, -83.0481, 42.3352),
			rect_building("shop-c", -83.0481, 42.3350, -83.0478, 42.3352),
		];
		let venues = vec![
			venue("v0", "restaurant", CommercialVenueKind::Dining, -83.04885, 42.3351),
			venue("v1", "coffee_shop", CommercialVenueKind::Dining, -83.04882, 42.3351),
			venue("v2", "clothing_store", CommercialVenueKind::Retail, -83.04825, 42.3351),
			venue("v3", "bakery", CommercialVenueKind::Dining, -83.04795, 42.3351),
		];

		let result = analyze_commercial_areas(&buildings, &venues, &CommercialConfig::default());
		assert_eq!(result.areas.len(), 1);
		assert!(result.enrichments[1].commercial_tint.is_some());
		assert_ne!(
			result.enrichments[1].commercial_tint,
			result.enrichments[0].commercial_tint
		);
		assert_ne!(
			result.enrichments[1].commercial_tint,
			result.enrichments[2].commercial_tint
		);
	}

	#[test]
	fn enriched_buildings_parquet_preserves_sources_and_roof_orientation() {
		let mut building = rect_building("b-osm", -0.1280, 51.5080, -0.1277, 51.5083);
		building.roof_orientation = Some("along".into());
		building.sources = vec![("OpenStreetMap".into(), "w12345@2".into())];
		let enrichments = vec![BuildingEnrichment {
			cluster_id: Some(1),
			commercial_tint: Some(3),
			venue_count: 2,
			commercial_score: 2.4,
			dominant_category: Some("dining"),
			suppressed: false,
			resolved_min_height: None,
		}];
		let dir = tempfile::tempdir().unwrap();
		write_enriched_buildings_parquet(dir.path(), &[building], &enrichments).unwrap();

		let path = dir
			.path()
			.join("theme=buildings")
			.join("type=building")
			.join("data.parquet");
		let file = File::open(path).unwrap();
		let reader = parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(file)
			.unwrap()
			.build()
			.unwrap();
		let batches: Vec<RecordBatch> = reader.map(|b| b.unwrap()).collect();
		assert_eq!(batches.len(), 1);
		let batch = &batches[0];
		let orientation = batch
			.column_by_name("roof_orientation")
			.unwrap()
			.as_any()
			.downcast_ref::<arrow_array::StringArray>()
			.unwrap();
		assert_eq!(orientation.value(0), "along");
		let sources = batch
			.column_by_name("sources")
			.unwrap()
			.as_any()
			.downcast_ref::<arrow_array::ListArray>()
			.unwrap();
		let entry = sources.value(0);
		let struct_arr = entry.as_any().downcast_ref::<StructArray>().unwrap();
		let dataset = struct_arr
			.column_by_name("dataset")
			.unwrap()
			.as_any()
			.downcast_ref::<arrow_array::StringArray>()
			.unwrap();
		let record_id = struct_arr
			.column_by_name("record_id")
			.unwrap()
			.as_any()
			.downcast_ref::<arrow_array::StringArray>()
			.unwrap();
		assert_eq!(dataset.value(0), "OpenStreetMap");
		assert_eq!(record_id.value(0), "w12345@2");
	}
}
