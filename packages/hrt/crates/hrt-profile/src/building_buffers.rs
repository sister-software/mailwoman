// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Compact building tiles: Overture footprints packed per tile for a renderer that extrudes them on the GPU.
//!
//! Unlike the `buildings` vector-tile layer, a building is not clipped to tiles. Each full-detail footprint is written
//! once, into the z14 tile that holds the center of its bounding box, with coordinates relative to that tile in the
//! vector-tile extent of 8,192 units per tile side. Coordinates outside 0..8,192 are allowed, so a building that
//! crosses a tile edge stays whole. Coarse z12 and z13 tiers hold simplified, flat-roofed exterior footprints for
//! mid-distance and skyline views so distant tiles carry fewer vertices and skip sub-threshold structures.
//!
//! # Tile body
//!
//! A tile body is gzip-compressed. Decompressed, it is the 4 bytes `MWB2`, a little-endian `u32` record count, and the
//! records in ascending byte order. Every number is little-endian. A record is one polygon of one building:
//!
//! | Field | Type | Meaning |
//! |---|---|---|
//! | id | `f64` | The GERS feature id's first 52 bits, exact as a double |
//! | height | `u16` | Top in decimeters; `0xFFFF` when the source states no height or floor count |
//! | eave | `u16` | Where the walls end and a pitched roof begins, in decimeters; equal to `height` for a flat roof |
//! | base | `u16` | `min_height` in decimeters, 0 when absent |
//! | wall color | `u32` | `0x00RRGGBB` from `facade_color`, with bit 31 set when present |
//! | roof color | `u32` | `0x00RRGGBB` from `roof_color`, with bit 31 set when present |
//! | district | `u8` | The 128 m palette cell, 0 to 15; `0x80 \| tint` for commercial tint 0 to 5; or 255 when unknown |
//! | floors | `u8` | `num_floors`, at most 255, or 0 when absent |
//! | roof shape | `u8` | A [`RoofShape`] value; 0 flat |
//! | flags | `u8` | Bit 0 attached, bit 1 enclosed, bit 2 a street faces at least one wall |
//! | style | `u8` × 16 | The building's resolved style, `0xFF` throughout when the build resolved none; see below |
//! | ring count | `u8` | The exterior ring and its holes |
//! | ring sizes | `u16` × ring count | Vertices per ring, without the closing vertex |
//! | footprint | `i16` × 2 × vertices | x and y in tile units, y down, ring after ring |
//! | edge flags | `u8` × exterior vertices | Per exterior edge from vertex `i` to `i + 1`: bits 0 and 1 the [`FacadeClass`], bit 2 the front edge, bit 3 the first edge of a street corner |
//! | roof vertex count | `u16` | Roof vertices above the eave, 0 for a flat roof |
//! | roof vertices | (`i16` × 2, `u16`) × roof vertex count | x and y in tile units and the height in decimeters; the footprint sits at `eave` |
//! | triangle count | `u16` | Roof triangles |
//! | triangles | `u16` × 3 × triangle count | Indexes into the footprint vertices followed by the roof vertices |

use std::io::{self, Write};

use flate2::write::GzEncoder;
use flate2::Compression;
use geo_types::{Geometry, LineString, Polygon};

use crate::facade_plan::{FacadeClass, FacadePlan};
use crate::input::Input;
use crate::layers::buildings::{
	district, gers_feature_id, is_modeled_landmark, lon_lat_centroid, normalize_color, parse_height,
};
pub use crate::roof_mesh::{RoofShape, RoofSpec};

/// The zoom of the full-detail foreground tiles a building is written to.
pub const TILE_ZOOM: u8 = 14;
/// Default height in meters when a building states no height or floor count, matching the client decoder.
const DEFAULT_HEIGHT_METERS: f64 = 10.0;

/// Filtering and simplification thresholds for one coarse mid-zoom `MWB2` tier.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CoarseTier {
	pub zoom: u8,
	/// Minimum exterior footprint area in square meters.
	pub min_area_m2: f64,
	/// Minimum effective top height in meters.
	pub min_height_m: f64,
	/// Minimum vertical span (`height - base`) in meters for a `building_part`.
	pub min_part_span_m: f64,
	/// Buildings at or above this height use `tall_min_area_m2` instead of `min_area_m2` so slender towers stay visible.
	pub tall_height_m: f64,
	pub tall_min_area_m2: f64,
	/// Closed-ring Douglas-Peucker tolerance in meters.
	pub simplify_meters: f64,
	/// Maximum footprint area in square meters eligible to collapse to a 4-vertex oriented bounding box.
	pub obb_max_area_m2: f64,
	/// Minimum `footprint_area / obb_area` ratio required to replace a ring with its 4-vertex OBB.
	pub obb_fill_ratio: f64,
}

impl CoarseTier {
	/// Mid-distance z13 tier: drops sub-60 m² or sub-6 m footprints, omits holes and minor setbacks, flattens roofs,
	/// and simplifies outer rings to ~1.8 m or 4-vertex OBBs.
	pub const Z13: Self = Self {
		zoom: 13,
		min_area_m2: 60.0,
		min_height_m: 6.0,
		min_part_span_m: 4.0,
		tall_height_m: 15.0,
		tall_min_area_m2: 36.0,
		simplify_meters: 1.8,
		obb_max_area_m2: 240.0,
		obb_fill_ratio: 0.85,
	};

	/// Skyline z12 tier: retains major blocks (>= 180 m², >= 8 m) and slender towers (>= 18 m, >= 60 m²) at 3.0 m
	/// simplification so pitched horizons cover wide areas in a handful of tiles.
	pub const Z12: Self = Self {
		zoom: 12,
		min_area_m2: 180.0,
		min_height_m: 8.0,
		min_part_span_m: 6.0,
		tall_height_m: 18.0,
		tall_min_area_m2: 60.0,
		simplify_meters: 3.0,
		obb_max_area_m2: 500.0,
		obb_fill_ratio: 0.82,
	};
}

/// Default coarse tiers built alongside z14, in ascending zoom order.
pub const DEFAULT_COARSE_TIERS: [CoarseTier; 2] = [CoarseTier::Z12, CoarseTier::Z13];
/// Units per tile side, MapLibre's vector-tile extent.
pub const EXTENT: f64 = 8192.0;
/// The first four bytes of a decompressed tile body.
pub const MAGIC: &[u8; 4] = b"MWB2";
/// A style byte the build has not resolved, or a palette slot the style leaves empty.
pub const UNRESOLVED_STYLE: u8 = 0xFF;
/// Bytes of a record's style.
///
/// Bytes 0 to 7 are block palette indexes (`hrt_facade::palette` order): wall, trim, accent, glass, spandrel, base
/// course, shop frame and roof. Bytes 8 to 10 are the declaration-order indexes of `hrt_facade`'s
/// `BuildingCategory`, `WindowArchetype` and `GroundFloor`. Bytes 11 to 13 are the bay rhythm's window, pier and
/// corner widths in meters, byte 14 the storey height in meters, and byte 15 the flags: bit 0 windows, bit 1 a
/// parapet, bit 2 horizontal window bands, bit 3 accent lines at the floors, bit 4 an accent roof line, bit 5 a tall
/// building, bit 6 a vertical accent, bit 7 a generated roof.
pub const STYLE_BYTES: usize = 16;

/// High bit set on `district` when the byte carries a graph-colored `commercial_tint` (0 to 5) instead of a 128 m
/// district palette cell (0 to 15).
pub const COMMERCIAL_TINT_BIT: u8 = 0x80;

/// The `height` a building with no stated height or floor count records.
pub const UNKNOWN_HEIGHT: u16 = 0xFFFF;

/// A building's attributes, shared by each of its polygons.
struct Attributes {
	id: f64,
	height: Option<f64>,
	/// The height is the wall height a style inferred, so the roof rises above it rather than within it.
	height_is_walls: bool,
	base: f64,
	wall_color: u32,
	roof_color: u32,
	district: u8,
	floors: u8,
	roof: RoofSpec,
	/// Bits 0 to 2 of the record's flags byte that the draft sets; the facade plan sets the rest.
	flags: u8,
	style: [u8; STYLE_BYTES],
}

/// A color as `0x00RRGGBB` with bit 31 set, or 0 for none.
fn packed_color(color: Option<String>) -> u32 {
	color
		.and_then(|hex| u32::from_str_radix(hex.trim_start_matches('#'), 16).ok())
		.map_or(0, |rgb| rgb | 1 << 31)
}

/// Normalizes and packs an optional CSS/hex color tag into `0x80RRGGBB`, or `None` when absent or invalid.
pub fn pack_optional_color(color: Option<&str>) -> Option<u32> {
	let packed = packed_color(normalize_color(color));
	(packed != 0).then_some(packed)
}

/// The 128 m district palette cell byte (0 to 15) for `(lon, lat)`.
pub fn district_cell_byte(lon: f64, lat: f64) -> u8 {
	district(lon, lat) as u8
}

/// Meters as decimeters in a `u16`, saturating.
fn decimeters(meters: f64) -> u16 {
	(meters * 10.0).round().clamp(0.0, f64::from(UNKNOWN_HEIGHT - 1)) as u16
}

/// One Overture building or building part before its records are written: its attributes and its polygons in world
/// coordinates.
pub struct BuildingDraft {
	attributes: Attributes,
	pub polygons: Vec<Polygon>,
	/// The parts of one building share a group, its GERS id; a building is its own group.
	pub group: i64,
	/// True for a `building_part` feature, false for a standalone `building`.
	pub is_part: bool,
}

/// The draft of one Overture building or building part, or `None` for a feature the `buildings` layer would skip:
/// another theme or type, a building drawn by its parts, or a modeled landmark.
pub fn building_draft(input: &Input<'_>) -> Option<BuildingDraft> {
	if input.tag("theme") != Some("buildings") {
		return None;
	}
	let part = match input.tag("type") {
		Some("building") => false,
		Some("building_part") => true,
		_ => return None,
	};
	if (!part && input.tag("has_parts") == Some("true")) || is_modeled_landmark(input) {
		return None;
	}
	let world = input.source.world_geometry().ok()?;
	let (height, base) = parse_height(input.tag("height"), input.tag("num_floors"), input.tag("min_height"));
	// Without a resolved style, Overture's own roof shape stands; the style replaces it.
	let roof_shape = match input.tag("roof_shape") {
		Some("gabled") => RoofShape::Gabled,
		Some("hipped") => RoofShape::Hipped,
		_ => RoofShape::Flat,
	};
	let group = gers_feature_id(if part {
		input.tag("building_id").or_else(|| input.tag("id"))
	} else {
		input.tag("id")
	});
	let attributes = Attributes {
		id: group as f64,
		height,
		height_is_walls: false,
		base: base.unwrap_or(0.0),
		roof: RoofSpec {
			stated_rise: input.tag("roof_height").and_then(|text| text.parse().ok()),
			..RoofSpec::of(roof_shape)
		},
		wall_color: packed_color(normalize_color(input.tag("facade_color"))),
		roof_color: packed_color(normalize_color(input.tag("roof_color"))),
		district: input
			.tag("commercial_tint")
			.and_then(|text| text.parse::<u8>().ok())
			.filter(|&tint| tint <= 5)
			.map(|tint| COMMERCIAL_TINT_BIT | tint)
			.unwrap_or_else(|| lon_lat_centroid(input).map_or(255, |(lon, lat)| district(lon, lat) as u8)),
		floors: input
			.tag("num_floors")
			.and_then(|text| text.parse::<f64>().ok())
			.map_or(0, |floors| floors.clamp(0.0, 255.0) as u8),
		flags: 0,
		style: [UNRESOLVED_STYLE; STYLE_BYTES],
	};
	let polygons: Vec<Polygon> = match world {
		Geometry::Polygon(polygon) => vec![polygon],
		Geometry::MultiPolygon(polygons) => polygons.0,
		_ => Vec::new(),
	};
	Some(BuildingDraft {
		attributes,
		polygons,
		group,
		is_part: part,
	})
}

impl BuildingDraft {
	/// Whether the source states a height or floor count.
	pub fn has_height(&self) -> bool {
		self.attributes.height.is_some()
	}

	/// Drops the source's height, so the style's inferred height stands in for it.
	pub fn clear_height(&mut self) {
		self.attributes.height = None;
	}

	/// Sets the resolved style. A building whose source states no height takes `inferred_wall_height` in meters, with
	/// its roof above it, and `roof` replaces the roof.
	pub fn apply_style(&mut self, style: [u8; STYLE_BYTES], inferred_wall_height: Option<f64>, roof: RoofSpec) {
		self.attributes.style = style;
		if self.attributes.height.is_none() {
			if let Some(walls) = inferred_wall_height {
				self.attributes.height = Some(self.attributes.base + walls);
				self.attributes.height_is_walls = true;
			}
		}
		self.attributes.roof = roof;
	}
	/// Unifies a multi-part building's fallback palette byte and inherited facade/roof colors with its parent assembly.
	pub fn unify_assembly(&mut self, district: u8, wall_color: Option<u32>, roof_color: Option<u32>) {
		self.attributes.district = district;
		if self.attributes.wall_color == 0 {
			if let Some(color) = wall_color {
				self.attributes.wall_color = color;
			}
		}
		if self.attributes.roof_color == 0 {
			if let Some(color) = roof_color {
				self.attributes.roof_color = color;
			}
		}
	}

	/// Effective top height in meters, falling back to the client's 10 m default when height is unknown.
	pub fn effective_height(&self) -> f64 {
		self.attributes
			.height
			.unwrap_or(self.attributes.base + DEFAULT_HEIGHT_METERS)
	}
}

/// The tile at `zoom` that holds the center of a polygon's bounding box.
pub fn home_tile_at(polygon: &Polygon, zoom: u8) -> (u32, u32) {
	let scale = f64::from(1u32 << zoom);
	let [min_x, min_y, max_x, max_y] = polygon.exterior().0.iter().fold(
		[f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
		|[min_x, min_y, max_x, max_y], coord| {
			[
				min_x.min(coord.x),
				min_y.min(coord.y),
				max_x.max(coord.x),
				max_y.max(coord.y),
			]
		},
	);
	let max_index = f64::from((1u32 << zoom) - 1);
	(
		((min_x + max_x) / 2.0 * scale).floor().clamp(0.0, max_index) as u32,
		((min_y + max_y) / 2.0 * scale).floor().clamp(0.0, max_index) as u32,
	)
}

/// The z14 tile that holds the center of a polygon's bounding box.
pub fn home_tile(polygon: &Polygon) -> (u32, u32) {
	home_tile_at(polygon, TILE_ZOOM)
}

/// One tile unit in meters at tile row `ty` of `zoom`: the tile's ground width over the extent.
pub fn unit_meters_at(ty: u32, zoom: u8) -> f64 {
	let scale = f64::from(1u32 << zoom);
	let latitude = hrt_osm::coords::world_lat((f64::from(ty) + 0.5) / scale);
	40_075_016.686 * latitude.to_radians().cos() / scale / EXTENT
}

/// One tile unit in meters at z14 tile row `ty`: the tile's ground width over the extent.
pub fn unit_meters(ty: u32) -> f64 {
	unit_meters_at(ty, TILE_ZOOM)
}

/// A polygon's rings in tile units relative to tile `(tx, ty)` at `zoom`: the exterior, which must quantize, then each
/// hole that does.
pub fn quantize_polygon_at(polygon: &Polygon, (tx, ty): (u32, u32), zoom: u8) -> Option<Vec<Vec<[i16; 2]>>> {
	let scale = f64::from(1u32 << zoom);
	let (tx, ty) = (f64::from(tx), f64::from(ty));
	let mut rings = vec![quantize_ring(polygon.exterior(), scale, tx, ty)?];
	rings.extend(
		polygon
			.interiors()
			.iter()
			.filter_map(|ring| quantize_ring(ring, scale, tx, ty)),
	);
	rings.truncate(usize::from(u8::MAX));
	Some(rings)
}

/// A polygon's rings in tile units relative to z14 tile `(tx, ty)`: the exterior, which must quantize, then each hole
/// that does.
pub fn quantize_polygon(polygon: &Polygon, tile: (u32, u32)) -> Option<Vec<Vec<[i16; 2]>>> {
	quantize_polygon_at(polygon, tile, TILE_ZOOM)
}

/// Classifies a polygon's exterior ring, given in tile units relative to its home tile `(x, y)`.
pub type ExteriorPlanner<'a> = dyn Fn(&[[i16; 2]], (u32, u32)) -> FacadePlan + 'a;

/// The records of a draft, one per polygon, each with the z14 tile id it belongs to.
pub fn draft_records(draft: &BuildingDraft, plan: &ExteriorPlanner<'_>) -> Vec<(u64, Vec<u8>)> {
	draft
		.polygons
		.iter()
		.filter_map(|polygon| {
			let tile = home_tile(polygon);
			let rings = quantize_polygon(polygon, tile)?;
			let facade = plan(&rings[0], tile);
			polygon_record_at(TILE_ZOOM, tile, rings, &draft.attributes, &facade, false)
		})
		.collect()
}

/// Coarse-tier records of a resolved draft for `tier`: filters sub-threshold footprints and minor `building_part`
/// setbacks, simplifies outer rings in meters (collapsing compact rectangular footprints to 4-vertex OBBs), omits
/// courtyard holes, and flattens roofs.
pub fn coarse_records(draft: &BuildingDraft, tier: &CoarseTier) -> Vec<(u64, Vec<u8>)> {
	coarse_records_filtered(draft, tier, None)
}

/// Like [`coarse_records`], restricted to polygons whose z14 home tile is `z14_home`, so multi-polygon drafts emit
/// each polygon at most once per coarse tier.
pub fn coarse_records_in_z14_tile(
	draft: &BuildingDraft,
	tier: &CoarseTier,
	z14_home: (u32, u32),
) -> Vec<(u64, Vec<u8>)> {
	coarse_records_filtered(draft, tier, Some(z14_home))
}

fn coarse_records_filtered(
	draft: &BuildingDraft,
	tier: &CoarseTier,
	z14_home: Option<(u32, u32)>,
) -> Vec<(u64, Vec<u8>)> {
	let top = draft.effective_height();
	if top < tier.min_height_m {
		return Vec::new();
	}
	if draft.is_part && (top - draft.attributes.base) < tier.min_part_span_m {
		return Vec::new();
	}
	let min_area = if top >= tier.tall_height_m {
		tier.tall_min_area_m2
	} else {
		tier.min_area_m2
	};
	let scale = f64::from(1u32 << tier.zoom);
	let empty_plan = FacadePlan::default();
	draft
		.polygons
		.iter()
		.filter(|polygon| z14_home.is_none_or(|home| home_tile(polygon) == home))
		.filter_map(|polygon| {
			let tile = home_tile_at(polygon, tier.zoom);
			let unit = unit_meters_at(tile.1, tier.zoom);
			if unit <= 0.0 {
				return None;
			}
			let exterior_m = exterior_meters(polygon.exterior(), scale, tile, unit);
			if exterior_m.len() < 3 {
				return None;
			}
			let area = polygon_area(&exterior_m).abs();
			if area < min_area {
				return None;
			}
			let simplified = simplify_exterior_meters(
				&exterior_m,
				area,
				tier.simplify_meters,
				tier.obb_max_area_m2,
				tier.obb_fill_ratio,
			)?;
			let ring = quantize_meter_ring(&simplified, unit)?;
			polygon_record_at(tier.zoom, tile, vec![ring], &draft.attributes, &empty_plan, true)
		})
		.collect()
}

/// Converts a world-coordinate ring (dropping any duplicate closing vertex) into tile-local meters.
fn exterior_meters(ring: &LineString, scale: f64, (tx, ty): (u32, u32), unit: f64) -> Vec<[f64; 2]> {
	let (tx, ty) = (f64::from(tx), f64::from(ty));
	let to_meters = EXTENT * unit;
	let mut out: Vec<[f64; 2]> = Vec::with_capacity(ring.0.len());
	for coord in &ring.0 {
		let pt = [(coord.x * scale - tx) * to_meters, (coord.y * scale - ty) * to_meters];
		if out
			.last()
			.is_none_or(|prev| (prev[0] - pt[0]).abs() > 1e-6 || (prev[1] - pt[1]).abs() > 1e-6)
		{
			out.push(pt);
		}
	}
	if out.len() > 1 {
		let first = out[0];
		let last = *out.last().unwrap();
		if (first[0] - last[0]).abs() <= 1e-6 && (first[1] - last[1]).abs() <= 1e-6 {
			out.pop();
		}
	}
	out
}

/// Signed area of a simple polygon (shoelace formula).
fn polygon_area(ring: &[[f64; 2]]) -> f64 {
	if ring.len() < 3 {
		return 0.0;
	}
	let mut sum = 0.0;
	for i in 0..ring.len() {
		let a = ring[i];
		let b = ring[(i + 1) % ring.len()];
		sum += a[0] * b[1] - b[0] * a[1];
	}
	0.5 * sum
}

/// Squared Euclidean distance between two 2D points.
fn dist_sq(a: [f64; 2], b: [f64; 2]) -> f64 {
	let dx = a[0] - b[0];
	let dy = a[1] - b[1];
	dx * dx + dy * dy
}

/// Squared perpendicular distance from `p` to segment `a..=b`.
fn point_segment_dist_sq(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
	let dx = b[0] - a[0];
	let dy = b[1] - a[1];
	let len_sq = dx * dx + dy * dy;
	if len_sq <= 1e-12 {
		return dist_sq(p, a);
	}
	let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len_sq).clamp(0.0, 1.0);
	let proj = [a[0] + t * dx, a[1] + t * dy];
	dist_sq(p, proj)
}

/// Iterative Douglas-Peucker simplification of an open polyline, preserving endpoints.
fn douglas_peucker(points: &[[f64; 2]], tolerance_sq: f64) -> Vec<[f64; 2]> {
	if points.len() <= 2 {
		return points.to_vec();
	}
	let mut keep = vec![false; points.len()];
	keep[0] = true;
	keep[points.len() - 1] = true;
	let mut stack = vec![(0usize, points.len() - 1)];
	while let Some((start, end)) = stack.pop() {
		if end <= start + 1 {
			continue;
		}
		let a = points[start];
		let b = points[end];
		let mut max_d2 = -1.0;
		let mut farthest = start;
		for (i, &p) in points.iter().enumerate().take(end).skip(start + 1) {
			let d2 = point_segment_dist_sq(p, a, b);
			if d2 > max_d2 {
				max_d2 = d2;
				farthest = i;
			}
		}
		if max_d2 > tolerance_sq && farthest > start {
			keep[farthest] = true;
			stack.push((start, farthest));
			stack.push((farthest, end));
		}
	}
	points
		.iter()
		.zip(keep)
		.filter_map(|(&pt, kept)| kept.then_some(pt))
		.collect()
}

/// Simplifies a closed ring in meters without introducing a wrap-around kink at vertex 0, and optionally collapses
/// compact near-rectangular shapes into their minimum-area 4-vertex oriented bounding box.
fn simplify_exterior_meters(
	ring: &[[f64; 2]],
	original_area: f64,
	tolerance: f64,
	obb_max_area: f64,
	obb_fill_ratio: f64,
) -> Option<Vec<[f64; 2]>> {
	let n = ring.len();
	if n < 3 {
		return None;
	}
	let mut simplified = if n <= 4 {
		ring.to_vec()
	} else {
		// Split along an approximate diameter so closed-ring simplification starts on true extremal vertices.
		let mut a = 0usize;
		let mut best = -1.0;
		for (i, &pt) in ring.iter().enumerate() {
			let d2 = dist_sq(ring[0], pt);
			if d2 > best {
				best = d2;
				a = i;
			}
		}
		let mut b = a;
		best = -1.0;
		for (i, &pt) in ring.iter().enumerate() {
			let d2 = dist_sq(ring[a], pt);
			if d2 > best {
				best = d2;
				b = i;
			}
		}
		if a == b {
			return None;
		}
		let mut chain1 = Vec::with_capacity(n);
		let mut idx = a;
		loop {
			chain1.push(ring[idx]);
			if idx == b {
				break;
			}
			idx = (idx + 1) % n;
		}
		let mut chain2 = Vec::with_capacity(n);
		idx = b;
		loop {
			chain2.push(ring[idx]);
			if idx == a {
				break;
			}
			idx = (idx + 1) % n;
		}
		let tol_sq = tolerance * tolerance;
		let s1 = douglas_peucker(&chain1, tol_sq);
		let s2 = douglas_peucker(&chain2, tol_sq);
		let mut merged = s1;
		// Skip s2's duplicate endpoints (`b` at index 0 and `a` at last).
		if s2.len() > 2 {
			merged.extend_from_slice(&s2[1..s2.len() - 1]);
		}
		merged
	};

	// Prune near-collinear wrap-around vertices left at the split points.
	let prune_sq = (tolerance * 0.5) * (tolerance * 0.5);
	let mut changed = true;
	while changed && simplified.len() > 3 {
		changed = false;
		let len = simplified.len();
		for i in 0..len {
			let prev = simplified[(i + len - 1) % len];
			let curr = simplified[i];
			let next = simplified[(i + 1) % len];
			if point_segment_dist_sq(curr, prev, next) <= prune_sq {
				simplified.remove(i);
				changed = true;
				break;
			}
		}
	}

	if simplified.len() < 3 || polygon_area(&simplified).abs() < original_area * 0.25 {
		simplified = ring.to_vec();
	}

	// Compact footprints whose shape closely fills their minimum-area OBB collapse to 4 vertices (2 roof triangles).
	if simplified.len() > 4 && original_area <= obb_max_area {
		if let Some((obb, obb_area)) = minimum_area_obb(&simplified) {
			if obb_area > 0.0 && original_area / obb_area >= obb_fill_ratio {
				let original_ccw = polygon_area(ring) > 0.0;
				let mut corners = obb.to_vec();
				if (polygon_area(&corners) > 0.0) != original_ccw {
					corners.reverse();
				}
				return Some(corners);
			}
		}
	}

	(simplified.len() >= 3).then_some(simplified)
}

/// Minimum-area oriented bounding box aligned with one edge of `ring`.
fn minimum_area_obb(ring: &[[f64; 2]]) -> Option<([[f64; 2]; 4], f64)> {
	let n = ring.len();
	if n < 3 {
		return None;
	}
	let mut best_area = f64::INFINITY;
	let mut best_corners = [[0.0; 2]; 4];
	for i in 0..n {
		let a = ring[i];
		let b = ring[(i + 1) % n];
		let dx = b[0] - a[0];
		let dy = b[1] - a[1];
		let len = dx.hypot(dy);
		if len <= 1e-6 {
			continue;
		}
		let ux = dx / len;
		let uy = dy / len;
		let vx = -uy;
		let vy = ux;
		let (mut min_u, mut max_u) = (f64::INFINITY, f64::NEG_INFINITY);
		let (mut min_v, mut max_v) = (f64::INFINITY, f64::NEG_INFINITY);
		for &[px, py] in ring {
			let u = px * ux + py * uy;
			let v = px * vx + py * vy;
			min_u = min_u.min(u);
			max_u = max_u.max(u);
			min_v = min_v.min(v);
			max_v = max_v.max(v);
		}
		let area = (max_u - min_u) * (max_v - min_v);
		if area > 0.0 && area < best_area {
			best_area = area;
			let corner = |u: f64, v: f64| [u * ux + v * vx, u * uy + v * vy];
			best_corners = [
				corner(min_u, min_v),
				corner(max_u, min_v),
				corner(max_u, max_v),
				corner(min_u, max_v),
			];
		}
	}
	best_area.is_finite().then_some((best_corners, best_area))
}

/// Quantizes a tile-local meter ring into `i16` tile units, deduplicating consecutive points.
fn quantize_meter_ring(ring: &[[f64; 2]], unit: f64) -> Option<Vec<[i16; 2]>> {
	let mut out: Vec<[i16; 2]> = Vec::with_capacity(ring.len());
	for &[mx, my] in ring {
		let x = (mx / unit).round();
		let y = (my / unit).round();
		if !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&x)
			|| !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&y)
		{
			return None;
		}
		let point = [x as i16, y as i16];
		if out.last() != Some(&point) {
			out.push(point);
		}
	}
	if out.len() > 1 && out.first() == out.last() {
		out.pop();
	}
	(out.len() >= 3).then_some(out)
}

/// A ring's vertices in tile units relative to tile `(tx, ty)`, without the closing vertex or repeated points, or
/// `None` when a vertex falls outside the `i16` range or fewer than three remain.
fn quantize_ring(ring: &LineString, scale: f64, tx: f64, ty: f64) -> Option<Vec<[i16; 2]>> {
	let mut out: Vec<[i16; 2]> = Vec::with_capacity(ring.0.len());
	for coord in &ring.0 {
		let x = ((coord.x * scale - tx) * EXTENT).round();
		let y = ((coord.y * scale - ty) * EXTENT).round();
		if !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&x)
			|| !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&y)
		{
			return None;
		}
		let point = [x as i16, y as i16];
		if out.last() != Some(&point) {
			out.push(point);
		}
	}
	if out.len() > 1 && out.first() == out.last() {
		out.pop();
	}
	(out.len() >= 3).then_some(out)
}

/// An exterior edge's flags byte: bits 0 and 1 its class, bit 2 the front edge, bit 3 the first edge of a street corner.
/// An edge the plan has no entry for, or one shorter than a meter, is open.
fn edge_flags(plan: &FacadePlan, edge: usize) -> u8 {
	let class = plan
		.segments
		.get(edge)
		.copied()
		.flatten()
		.map_or(FacadeClass::Open, |segment| segment.class) as u8;
	let front = u8::from(plan.front_segment == Some(edge)) << 2;
	let corner = u8::from(plan.corner.is_some_and(|(first, _)| first == edge)) << 3;
	class | front | corner
}

/// The record of one polygon in tile `(tx, ty)` at `zoom`, with its tile id, or `None` when it has too many vertices
/// or its roof does not triangulate.
fn polygon_record_at(
	zoom: u8,
	(tx, ty): (u32, u32),
	rings: Vec<Vec<[i16; 2]>>,
	attributes: &Attributes,
	plan: &FacadePlan,
	flat_only: bool,
) -> Option<(u64, Vec<u8>)> {
	let vertices: Vec<[i16; 2]> = rings.iter().flatten().copied().collect();
	if vertices.len() > usize::from(u16::MAX) {
		return None;
	}
	let (height, eave, roof_vertices, triangles) = if flat_only {
		let height = attributes.height.map_or(UNKNOWN_HEIGHT, decimeters);
		flat_roof(&rings, &vertices, height)?
	} else {
		roof(&rings, &vertices, attributes, unit_meters_at(ty, zoom))?
	};
	let flags =
		attributes.flags | u8::from(plan.attached) | u8::from(plan.enclosed) << 1 | u8::from(plan.has_any_street) << 2;

	let mut record = Vec::with_capacity(48 + vertices.len() * 5 + triangles.len() * 2);
	record.extend_from_slice(&attributes.id.to_le_bytes());
	record.extend_from_slice(&height.to_le_bytes());
	record.extend_from_slice(&eave.to_le_bytes());
	record.extend_from_slice(&decimeters(attributes.base).to_le_bytes());
	record.extend_from_slice(&attributes.wall_color.to_le_bytes());
	record.extend_from_slice(&attributes.roof_color.to_le_bytes());
	record.push(attributes.district);
	record.push(attributes.floors);
	record.push(if roof_vertices.is_empty() {
		RoofShape::Flat
	} else {
		attributes.roof.shape
	} as u8);
	record.push(flags);
	record.extend_from_slice(&attributes.style);
	record.push(rings.len() as u8);
	for ring in &rings {
		record.extend_from_slice(&(ring.len() as u16).to_le_bytes());
	}
	for [x, y] in &vertices {
		record.extend_from_slice(&x.to_le_bytes());
		record.extend_from_slice(&y.to_le_bytes());
	}
	record.extend((0..rings[0].len()).map(|edge| edge_flags(plan, edge)));
	record.extend_from_slice(&(roof_vertices.len() as u16).to_le_bytes());
	for ([x, y], z) in &roof_vertices {
		record.extend_from_slice(&x.to_le_bytes());
		record.extend_from_slice(&y.to_le_bytes());
		record.extend_from_slice(&z.to_le_bytes());
	}
	record.extend_from_slice(&((triangles.len() / 3) as u16).to_le_bytes());
	for index in &triangles {
		record.extend_from_slice(&index.to_le_bytes());
	}
	Some((hrt_pmtiles::tile_id(zoom, tx, ty), record))
}

/// A roof vertex: tile units and its height in decimeters.
type RoofVertex = ([i16; 2], u16);

type Roof = (u16, u16, Vec<RoofVertex>, Vec<u16>);

/// The height, eave, roof vertices and roof triangles of a polygon.
///
/// A building with a height and a non-flat [`RoofSpec`] takes its roof from [`crate::roof_mesh::roof_mesh`]. A stated
/// height holds the roof within it, so the eave sits the rise below the top; an inferred wall height carries the roof
/// above it, as Arnis stacks a roof on its wall rows. Every other polygon gets a flat roof, triangulated by earcut
/// with its holes. `None` means earcut found no triangles.
fn roof(rings: &[Vec<[i16; 2]>], vertices: &[[i16; 2]], attributes: &Attributes, unit_meters: f64) -> Option<Roof> {
	let height = attributes.height.map_or(UNKNOWN_HEIGHT, decimeters);
	if height != UNKNOWN_HEIGHT {
		let top = f64::from(height) / 10.0;
		let walls = (top - attributes.base).max(0.0);
		let exterior: Vec<[f64; 2]> = rings[0]
			.iter()
			.map(|[x, y]| [f64::from(*x) * unit_meters, f64::from(*y) * unit_meters])
			.collect();
		let mesh = crate::roof_mesh::roof_mesh(&exterior, rings.len() > 1, walls, &attributes.roof);
		if let Some(mesh) = mesh.filter(|mesh| mesh.rise > 0.0) {
			// A stated height holds the roof inside it, so the roof scales down to fit the walls.
			let (eave, scale) = if attributes.height_is_walls {
				(top, 1.0)
			} else {
				let rise = mesh.rise.min(walls);
				(top - rise, rise / mesh.rise)
			};
			let mut roof_vertices = Vec::with_capacity(mesh.extra.len());
			for ([x, y], z) in &mesh.extra {
				let (x, y) = ((x / unit_meters).round(), (y / unit_meters).round());
				if !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&x)
					|| !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&y)
				{
					return flat_roof(rings, vertices, height);
				}
				roof_vertices.push(([x as i16, y as i16], decimeters(eave + z * scale)));
			}
			if vertices.len() + roof_vertices.len() > usize::from(u16::MAX) {
				return flat_roof(rings, vertices, height);
			}
			let top = roof_vertices
				.iter()
				.map(|(_, z)| *z)
				.max()
				.unwrap_or(height)
				.max(height);
			let triangles = mesh.triangles.iter().map(|&index| index as u16).collect();
			return Some((top, decimeters(eave), roof_vertices, triangles));
		}
	}
	flat_roof(rings, vertices, height)
}

/// A flat roof at `height`, triangulated by earcut with its holes, or `None` when earcut finds no triangles.
fn flat_roof(rings: &[Vec<[i16; 2]>], vertices: &[[i16; 2]], height: u16) -> Option<Roof> {
	let coordinates: Vec<f64> = vertices
		.iter()
		.flat_map(|[x, y]| [f64::from(*x), f64::from(*y)])
		.collect();
	let mut holes = Vec::with_capacity(rings.len().saturating_sub(1));
	let mut offset = 0;
	for ring in &rings[..rings.len() - 1] {
		offset += ring.len();
		holes.push(offset);
	}
	let triangles: Vec<u16> = earcutr::earcut(&coordinates, &holes, 2)
		.ok()?
		.into_iter()
		.map(|index| index as u16)
		.collect();
	if triangles.is_empty() {
		return None;
	}
	Some((height, height, Vec::new(), triangles))
}

/// Writes one tile's body: the magic, the record count and the records, gzip-compressed.
pub fn tile_body(records: &[Vec<u8>]) -> io::Result<Vec<u8>> {
	let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
	encoder.write_all(MAGIC)?;
	encoder.write_all(&(records.len() as u32).to_le_bytes())?;
	for record in records {
		encoder.write_all(record)?;
	}
	encoder.finish()
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::facade_plan::SegmentFacade;
	use geo_types::{coord, polygon};

	fn attributes(roof_shape: RoofShape, height: Option<f64>) -> Attributes {
		Attributes {
			id: 42.0,
			height,
			height_is_walls: false,
			base: 0.0,
			wall_color: packed_color(Some("#c0c0c0".into())),
			roof_color: 0,
			district: 3,
			floors: 2,
			roof: RoofSpec::of(roof_shape),
			flags: 0,
			style: [UNRESOLVED_STYLE; STYLE_BYTES],
		}
	}

	/// The record of `polygon` in its home tile, with `plan` for its exterior.
	fn record_of(polygon: &Polygon, attributes: &Attributes, plan: &FacadePlan) -> Option<(u64, Vec<u8>)> {
		let tile = home_tile(polygon);
		polygon_record_at(
			TILE_ZOOM,
			tile,
			quantize_polygon(polygon, tile)?,
			attributes,
			plan,
			false,
		)
	}

	/// A square of side `side` world units with its top-left corner at `(x, y)` in world coordinates.
	fn square(x: f64, y: f64, side: f64) -> Polygon {
		polygon![(x: x, y: y), (x: x + side, y: y), (x: x + side, y: y + side * 0.5), (x: x, y: y + side * 0.5), (x: x, y: y)]
	}

	fn read_u16(record: &[u8], at: usize) -> u16 {
		u16::from_le_bytes([record[at], record[at + 1]])
	}

	/// The offset of the ring count: the fixed fields, the flags byte and the style bytes.
	const RINGS_AT: usize = 26 + STYLE_BYTES;

	#[test]
	fn a_flat_building_writes_its_ring_edges_and_two_triangles_into_the_tile_of_its_center() {
		let scale = f64::from(1u32 << TILE_ZOOM);
		// A rectangle inside tile (100, 200), 1/64 of a tile wide.
		let polygon = square(100.25 / scale, 200.5 / scale, 1.0 / 64.0 / scale);
		let street = SegmentFacade {
			class: FacadeClass::Street,
			road_dist: Some(3),
			normal: (0, 1),
			len: 10,
		};
		let plan = FacadePlan {
			segments: vec![None, None, Some(street), None],
			front_segment: Some(2),
			has_any_street: true,
			..FacadePlan::default()
		};
		let (tile, record) = record_of(&polygon, &attributes(RoofShape::Flat, Some(12.3)), &plan).unwrap();
		assert_eq!(tile, hrt_pmtiles::tile_id(TILE_ZOOM, 100, 200));
		assert_eq!(f64::from_le_bytes(record[0..8].try_into().unwrap()), 42.0);
		assert_eq!(read_u16(&record, 8), 123);
		assert_eq!(read_u16(&record, 10), 123);
		assert_eq!(u32::from_le_bytes(record[14..18].try_into().unwrap()), 0x80c0_c0c0);
		assert_eq!(record[22..25], [3, 2, 0]);
		// Bit 2: a street faces a wall.
		assert_eq!(record[25], 0b100);
		assert_eq!(record[26..RINGS_AT], [UNRESOLVED_STYLE; STYLE_BYTES]);
		assert_eq!(record[RINGS_AT], 1);
		assert_eq!(read_u16(&record, RINGS_AT + 1), 4);
		let vertices_at = RINGS_AT + 3;
		// The first vertex sits a quarter of the extent from the tile's west edge and half from its north edge.
		assert_eq!(read_u16(&record, vertices_at), 2048);
		assert_eq!(read_u16(&record, vertices_at + 2), 4096);
		let edges_at = vertices_at + 4 * 4;
		// Edges without a plan entry are open (3); the street edge is the front edge (class 0, bit 2).
		assert_eq!(record[edges_at..edges_at + 4], [3, 3, 0b100, 3]);
		let roof_at = edges_at + 4;
		assert_eq!(read_u16(&record, roof_at), 0);
		assert_eq!(read_u16(&record, roof_at + 2), 2);
		assert_eq!(record.len(), roof_at + 4 + 2 * 3 * 2);
	}

	#[test]
	fn a_gabled_four_vertex_building_gets_a_ridge_at_its_height_and_eaves_below() {
		let scale = f64::from(1u32 << TILE_ZOOM);
		// A rectangle 128 by 64 units in tile (100, 8000), near the equator, where a unit is about 0.3 m.
		let polygon = square(100.25 / scale, 8000.5 / scale, 1.0 / 64.0 / scale);
		let gabled = attributes(RoofShape::Gabled, Some(20.0));
		let (_, record) = record_of(&polygon, &gabled, &FacadePlan::default()).unwrap();
		let eave = read_u16(&record, 10);
		assert_eq!(read_u16(&record, 8), 200);
		// Half the 64-unit span is about 9.6 m. The rise stops at Arnis's 9 m ceiling for an inferred gable, under the
		// 12 m wall cap.
		assert_eq!(eave, 110);
		assert_eq!(record[24], RoofShape::Gabled as u8);
		let roof_at = RINGS_AT + 3 + 4 * 4 + 4;
		// The cap stops the slopes 9 m in, so a line on each side bounds a level band around the ridge.
		let count = usize::from(read_u16(&record, roof_at));
		assert_eq!(count, 6);
		let roof_vertices: Vec<(u16, u16)> = (0..count)
			.map(|k| {
				(
					read_u16(&record, roof_at + 2 + k * 6 + 2),
					read_u16(&record, roof_at + 2 + k * 6 + 4),
				)
			})
			.collect();
		// Every roof vertex stands at the building's height, and the ridge runs halfway down the short sides.
		assert!(roof_vertices.iter().all(|&(_, z)| z == 200));
		assert!(roof_vertices.contains(&(4096 + 32, 200)));
	}

	#[test]
	fn an_inferred_wall_height_carries_the_roof_above_it() {
		let scale = f64::from(1u32 << TILE_ZOOM);
		let polygon = square(100.25 / scale, 8000.5 / scale, 1.0 / 64.0 / scale);
		let mut draft = BuildingDraft {
			attributes: attributes(RoofShape::Flat, None),
			polygons: vec![polygon.clone()],
			group: 1,
			is_part: false,
		};
		draft.apply_style(
			[UNRESOLVED_STYLE; STYLE_BYTES],
			Some(20.0),
			RoofSpec::of(RoofShape::Pyramidal),
		);
		let (_, record) = record_of(&polygon, &draft.attributes, &FacadePlan::default()).unwrap();
		// The walls end at the inferred 20 m, and the pyramid rises above them.
		assert_eq!(read_u16(&record, 10), 200);
		assert!(read_u16(&record, 8) > 200);
		assert_eq!(record[24], RoofShape::Pyramidal as u8);
	}

	#[test]
	fn a_building_without_height_records_unknown_and_a_hole_stays_open() {
		let scale = f64::from(1u32 << TILE_ZOOM);
		let (x, y, side) = (100.25 / scale, 200.25 / scale, 0.5 / scale);
		let polygon = Polygon::new(
			LineString::from(vec![
				coord! { x: x, y: y },
				coord! { x: x + side, y: y },
				coord! { x: x + side, y: y + side },
				coord! { x: x, y: y + side },
				coord! { x: x, y: y },
			]),
			vec![LineString::from(vec![
				coord! { x: x + side * 0.25, y: y + side * 0.25 },
				coord! { x: x + side * 0.75, y: y + side * 0.25 },
				coord! { x: x + side * 0.75, y: y + side * 0.75 },
				coord! { x: x + side * 0.25, y: y + side * 0.75 },
				coord! { x: x + side * 0.25, y: y + side * 0.25 },
			])],
		);
		let (_, record) = record_of(&polygon, &attributes(RoofShape::Gabled, None), &FacadePlan::default()).unwrap();
		assert_eq!(read_u16(&record, 8), UNKNOWN_HEIGHT);
		// Two rings: a pitched roof needs one, so the roof is flat.
		assert_eq!(record[24], RoofShape::Flat as u8);
		assert_eq!(record[RINGS_AT], 2);
		// Edge flags cover the exterior's four edges only.
		let roof_at = RINGS_AT + 1 + 2 * 2 + 8 * 4 + 4;
		assert_eq!(read_u16(&record, roof_at), 0);
		// A square with a square hole triangulates into eight triangles.
		assert_eq!(read_u16(&record, roof_at + 2), 8);
	}

	#[test]
	fn a_tile_body_decompresses_to_the_magic_count_and_records() {
		let body = tile_body(&[vec![1, 2], vec![3]]).unwrap();
		let mut decoded = Vec::new();
		io::Read::read_to_end(&mut flate2::read::GzDecoder::new(&body[..]), &mut decoded).unwrap();
		assert_eq!(decoded, [b'M', b'W', b'B', b'2', 2, 0, 0, 0, 1, 2, 3]);
	}

	#[test]
	fn commercial_tint_packs_into_the_district_high_bit() {
		let tags = hrt_osm::Tags(vec![
			("theme".into(), "buildings".into()),
			("type".into(), "building".into()),
			("id".into(), "08b2a10080000000".into()),
			("commercial_tint".into(), "3".into()),
		]);
		let ring = geo_types::LineString::from(vec![
			(-83.05, 42.33),
			(-83.0499, 42.33),
			(-83.0499, 42.3301),
			(-83.05, 42.3301),
			(-83.05, 42.33),
		]);
		let nodes = hrt_osm::NodeStore::default();
		let source = hrt_osm::SourceFeature::fixed(
			1,
			hrt_osm::ElementKind::Other,
			("overture_buildings", "building"),
			&tags,
			hrt_osm::Geometry::Polygon(geo_types::Polygon::new(ring, vec![])),
			&nodes,
		);
		let draft = building_draft(&Input::new(&source)).expect("building draft");
		assert_eq!(draft.attributes.district, COMMERCIAL_TINT_BIT | 3);
	}

	/// A world-coordinate rectangle in meters centered near Manhattan (tile z14 y=6157).
	fn rect_meters(width_m: f64, depth_m: f64) -> Polygon {
		let cx = hrt_osm::coords::world_x(-74.006);
		let cy = hrt_osm::coords::world_y(40.713);
		let world_per_m = 1.0 / (40_075_016.686 * 40.713_f64.to_radians().cos());
		let hw = 0.5 * width_m * world_per_m;
		let hd = 0.5 * depth_m * world_per_m;
		polygon![
			(x: cx - hw, y: cy - hd),
			(x: cx + hw, y: cy - hd),
			(x: cx + hw, y: cy + hd),
			(x: cx - hw, y: cy + hd),
			(x: cx - hw, y: cy - hd),
		]
	}

	#[test]
	fn a_building_part_records_its_parent_group_id_and_unifies_assembly_colors() {
		let tags = hrt_osm::Tags(vec![
			("theme".into(), "buildings".into()),
			("type".into(), "building_part".into()),
			("id".into(), "part-0001".into()),
			("building_id".into(), "parent-assembly-99".into()),
			("height".into(), "24".into()),
		]);
		let ring = geo_types::LineString::from(vec![
			(-74.006, 40.713),
			(-74.0058, 40.713),
			(-74.0058, 40.7132),
			(-74.006, 40.7132),
			(-74.006, 40.713),
		]);
		let nodes = hrt_osm::NodeStore::default();
		let source = hrt_osm::SourceFeature::fixed(
			1,
			hrt_osm::ElementKind::Other,
			("overture_buildings", "building_part"),
			&tags,
			hrt_osm::Geometry::Polygon(geo_types::Polygon::new(ring, vec![])),
			&nodes,
		);
		let mut draft = building_draft(&Input::new(&source)).expect("part draft");
		assert!(draft.is_part);
		assert_eq!(draft.group, gers_feature_id(Some("parent-assembly-99")));
		assert_eq!(draft.attributes.id, draft.group as f64);

		let parent_wall = pack_optional_color(Some("#aabbcc"));
		draft.unify_assembly(COMMERCIAL_TINT_BIT | 2, parent_wall, None);
		assert_eq!(draft.attributes.district, COMMERCIAL_TINT_BIT | 2);
		assert_eq!(draft.attributes.wall_color, parent_wall.unwrap());
	}

	#[test]
	fn coarse_tier_filters_small_short_and_minor_setback_footprints() {
		// 5 m x 5 m = 25 m² (< 60 m² floor on Z13) -> dropped.
		let tiny = BuildingDraft {
			attributes: attributes(RoofShape::Flat, Some(12.0)),
			polygons: vec![rect_meters(5.0, 5.0)],
			group: 1,
			is_part: false,
		};
		assert!(coarse_records(&tiny, &CoarseTier::Z13).is_empty());

		// 12 m x 12 m = 144 m², 4 m tall (< 6 m floor on Z13) -> dropped.
		let short = BuildingDraft {
			attributes: attributes(RoofShape::Flat, Some(4.0)),
			polygons: vec![rect_meters(12.0, 12.0)],
			group: 2,
			is_part: false,
		};
		assert!(coarse_records(&short, &CoarseTier::Z13).is_empty());

		// Minor 2 m rooftop penthouse part (base 18 m, top 20 m -> 2 m span < 4 m) -> dropped.
		let mut setback_attrs = attributes(RoofShape::Flat, Some(20.0));
		setback_attrs.base = 18.0;
		let setback = BuildingDraft {
			attributes: setback_attrs,
			polygons: vec![rect_meters(12.0, 12.0)],
			group: 3,
			is_part: true,
		};
		assert!(coarse_records(&setback, &CoarseTier::Z13).is_empty());

		// Slender 8 m x 8 m = 64 m², 30 m tower -> kept on both Z13 and Z12.
		let tower = BuildingDraft {
			attributes: attributes(RoofShape::Flat, Some(30.0)),
			polygons: vec![rect_meters(8.0, 8.0)],
			group: 4,
			is_part: false,
		};
		let z13 = coarse_records(&tower, &CoarseTier::Z13);
		let z12 = coarse_records(&tower, &CoarseTier::Z12);
		assert_eq!(z13.len(), 1);
		assert_eq!(z12.len(), 1);
		assert_eq!(hrt_pmtiles::tile_id_to_zxy(z13[0].0).0, 13);
		assert_eq!(hrt_pmtiles::tile_id_to_zxy(z12[0].0).0, 12);
	}

	#[test]
	fn coarse_tier_simplifies_ring_omits_holes_and_flattens_pitched_roof() {
		let cx = hrt_osm::coords::world_x(-74.006);
		let cy = hrt_osm::coords::world_y(40.713);
		let world_per_m = 1.0 / (40_075_016.686 * 40.713_f64.to_radians().cos());
		// 12 m x 10 m footprint with 0.4 m facade bumps along its long sides (10 vertices -> collapses to 4-vertex OBB).
		let pts: Vec<(f64, f64)> = vec![
			(-6.0, -5.0),
			(-2.0, -5.3),
			(2.0, -4.7),
			(6.0, -5.0),
			(6.2, 0.0),
			(6.0, 5.0),
			(2.0, 5.3),
			(-2.0, 4.8),
			(-6.0, 5.0),
			(-6.2, 0.0),
			(-6.0, -5.0),
		]
		.into_iter()
		.map(|(mx, my)| (cx + mx * world_per_m, cy + my * world_per_m))
		.collect();
		let hole: Vec<(f64, f64)> = vec![(-1.5, -1.5), (1.5, -1.5), (1.5, 1.5), (-1.5, 1.5), (-1.5, -1.5)]
			.into_iter()
			.map(|(mx, my)| (cx + mx * world_per_m, cy + my * world_per_m))
			.collect();
		let poly = Polygon::new(LineString::from(pts), vec![LineString::from(hole)]);
		let draft = BuildingDraft {
			attributes: attributes(RoofShape::Gabled, Some(20.0)),
			polygons: vec![poly],
			group: 9,
			is_part: false,
		};
		let records = coarse_records(&draft, &CoarseTier::Z13);
		assert_eq!(records.len(), 1);
		let (_, record) = &records[0];
		// Flat roof: eave equals height, shape is Flat, zero roof vertices, single exterior ring with 4 vertices.
		assert_eq!(read_u16(record, 8), 200);
		assert_eq!(read_u16(record, 10), 200);
		assert_eq!(record[24], RoofShape::Flat as u8);
		assert_eq!(record[RINGS_AT], 1);
		assert_eq!(read_u16(record, RINGS_AT + 1), 4);
		let roof_at = RINGS_AT + 1 + 2 + 4 * 4 + 4;
		assert_eq!(read_u16(record, roof_at), 0);
		assert_eq!(read_u16(record, roof_at + 2), 2);
	}
}
