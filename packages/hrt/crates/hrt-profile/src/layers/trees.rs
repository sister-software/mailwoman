// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from the basemaps fork's layers/Trees.java (BSD-3-Clause, Protomaps).

//! The `trees` layer at zoom 15: for each OpenStreetMap tree, each tree placed every 7 meters along a tree row, and
//! each canopy-raster treetop (`pm:treetops` GeoParquet), a point a renderer places a model at, plus a trunk octagon
//! and a crown octagon for extrusion styles.

use std::f64::consts::PI;

use hrt_e::Value;
use hrt_render::commands::VectorGeometry;
use hrt_render::geom::{java_round, Geom, GeometryType, Xy};
use hrt_render::java_math;

use crate::parse::{meters, parse_double_or_null, parse_int_or_null};
use crate::{Collector, CollectorConfig, Emitted, Input, TileFeature};

pub const LAYER_NAME: &str = "trees";

/// Internal marker stripped during [`post_process`] so canopy-raster treetops yield to nearby OpenStreetMap trees
/// without affecting OpenStreetMap-only builds.
const CANOPY_MARKER: &str = "_canopy";
/// Minimum height in meters for a canopy-raster treetop.
const MIN_CANOPY_HEIGHT_METERS: f64 = 2.0;
/// Tile units (~3 m at zoom 15 at mid-latitudes) within which an OpenStreetMap tree suppresses a canopy treetop.
const OSM_DEDUP_RADIUS_TILE_UNITS: i64 = 13;

/// The height of a tree without a `height` tag: a typical Japanese street tree.
const DEFAULT_HEIGHT_METERS: f64 = 8.0;
/// The crown diameter of a tree without a `diameter_crown` tag.
const DEFAULT_CROWN_METERS: f64 = 5.0;
const ROW_SPACING_METERS: f64 = 7.0;
const TRUNK_RADIUS_METERS: f64 = 0.35;
/// The fraction of the height where the crown starts and the trunk ends.
const CROWN_BASE_FRACTION: f64 = 0.35;
const SIDES: usize = 8;
const EQUATOR_METERS: f64 = 40_075_016.686;
const MAX_ROW_TREES: usize = 2_000;

fn latitude(world_y: f64) -> f64 {
	java_math::atan(java_math::sinh(PI * (1.0 - 2.0 * world_y)))
}

/// A tag length between 0 and 150 meters, exclusive, else `fallback`.
fn positive(value: Option<f64>, fallback: f64) -> f64 {
	value.filter(|value| *value > 0.0 && *value < 150.0).unwrap_or(fallback)
}

/// Java's `Math.round(meters * 10) / 10.0`.
fn round(meters: f64) -> f64 {
	java_round(meters * 10.0) / 10.0
}

fn octagon(center: Xy, radius: f64) -> Geom {
	let mut ring: Vec<Xy> = (0..SIDES)
		.map(|i| {
			let angle = 2.0 * PI * i as f64 / SIDES as f64;
			[center[0] + radius * angle.cos(), center[1] + radius * angle.sin()]
		})
		.collect();
	ring.push(ring[0]);
	Geom::Polygon(hrt_render::Polygon {
		shell: ring,
		holes: Vec::new(),
	})
}

/// Positions every [`ROW_SPACING_METERS`] along a line in world coordinates, starting half a spacing in, at most
/// [`MAX_ROW_TREES`] in all.
fn along_line(coords: &[Xy]) -> Vec<Xy> {
	let mut positions = Vec::new();
	if coords.len() < 2 {
		return positions;
	}
	let spacing = ROW_SPACING_METERS / (EQUATOR_METERS * latitude(coords[0][1]).cos());
	let mut until_next = spacing / 2.0;
	for pair in coords.windows(2) {
		if positions.len() >= MAX_ROW_TREES {
			break;
		}
		let [from, to] = [pair[0], pair[1]];
		let length = java_math::hypot(from[0] - to[0], from[1] - to[1]);
		let mut traveled = 0.0;
		while traveled + until_next <= length && positions.len() < MAX_ROW_TREES {
			traveled += until_next;
			let t = traveled / length;
			positions.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
			until_next = spacing;
		}
		until_next -= length - traveled;
	}
	positions
}

fn emit_tree(
	collector: &mut Collector<'_>,
	layer: u32,
	center: Xy,
	height: f64,
	crown: f64,
	leaf_type: Option<&str>,
	canopy: bool,
) {
	let meters_to_world = 1.0 / (EQUATOR_METERS * latitude(center[1]).cos());
	let crown_base = height * CROWN_BASE_FRACTION;
	// Needle-leaved trees are narrow for their height.
	let crown_radius = if leaf_type == Some("needleleaved") {
		crown * 0.35
	} else {
		crown * 0.5
	};

	let point = collector.geometry(layer, Geom::Point(center));
	point
		.set_attr("kind", "tree")
		.set_attr("height", round(height))
		.set_attr("crown_base", round(crown_base))
		.set_attr("crown_diameter", round(crown_radius * 2.0))
		.set_attr("leaf_type", leaf_type)
		.set_zoom_range(15, 15);
	if canopy {
		point.set_attr(CANOPY_MARKER, true);
	}

	let trunk = collector.geometry(layer, octagon(center, TRUNK_RADIUS_METERS * meters_to_world));
	trunk
		.set_attr("kind", "trunk")
		.set_attr("height", round(crown_base + 0.5))
		.set_attr("min_height", 0)
		.set_zoom_range(15, 15)
		.set_min_pixel_size(0.0);
	if canopy {
		trunk.set_attr(CANOPY_MARKER, true);
	}

	let crown_poly = collector.geometry(layer, octagon(center, crown_radius * meters_to_world));
	crown_poly
		.set_attr("kind", "crown")
		.set_attr("height", round(height))
		.set_attr("min_height", round(crown_base))
		.set_attr("leaf_type", leaf_type)
		.set_zoom_range(15, 15)
		.set_min_pixel_size(0.0);
	if canopy {
		crown_poly.set_attr(CANOPY_MARKER, true);
	}
}

/// Returns true when OSM tags place a tree indoors, underground, covered, or below ground level.
fn is_subsurface_or_indoor_tree(input: &Input<'_>) -> bool {
	if input.tag("indoor") == Some("yes") || input.tag("covered") == Some("yes") {
		return true;
	}
	if input.has_tag_in("location", &["underground", "indoor"]) {
		return true;
	}
	parse_int_or_null(input.tag("layer")).is_some_and(|layer| layer < 0)
}

/// `Trees.processOsm`: `natural=tree` points and `natural=tree_row` lines.
pub fn process_osm(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	if !input.has_tag_in("natural", &["tree", "tree_row"]) || is_subsurface_or_indoor_tree(input) {
		return;
	}
	let height = positive(meters(input.tag("height")), DEFAULT_HEIGHT_METERS);
	let crown = positive(meters(input.tag("diameter_crown")), DEFAULT_CROWN_METERS);
	let leaf_type = input.tag("leaf_type");

	let mut collector = Collector::new(input, config);
	if input.is_point() && input.tag("natural") == Some("tree") {
		if let Ok(hrt_osm::Geometry::Point(point)) = input.source.world_geometry() {
			emit_tree(
				&mut collector,
				layer,
				[point.x(), point.y()],
				height,
				crown,
				leaf_type,
				false,
			);
		}
	} else if input.can_be_line() && input.tag("natural") == Some("tree_row") {
		if let Ok(line) = input.source.line() {
			let coords: Vec<Xy> = line.coords().map(|c| [c.x, c.y]).collect();
			for position in along_line(&coords) {
				emit_tree(&mut collector, layer, position, height, crown, leaf_type, false);
			}
		}
	}
	features.extend(collector.finish());
}

/// Canopy-raster treetop ingestion (`pm:treetops` GeoParquet): reads `geometry` (Point), `height` (meters), optional
/// `crown_diameter` (or `diameter_crown`, defaulting to `clamp(height * 0.6, 3.0, 12.0)`), and optional `leaf_type`.
pub fn process_treetop(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	if !input.is_point() {
		return;
	}
	let Some(height) =
		parse_double_or_null(input.tag("height")).filter(|value| *value >= MIN_CANOPY_HEIGHT_METERS && *value < 150.0)
	else {
		return;
	};
	let default_crown = (height * 0.6).clamp(3.0, 12.0);
	let crown = positive(
		parse_double_or_null(input.tag("crown_diameter").or_else(|| input.tag("diameter_crown"))),
		default_crown,
	);
	let leaf_type = input.tag("leaf_type");
	let Ok(hrt_osm::Geometry::Point(point)) = input.source.world_geometry() else {
		return;
	};
	let mut collector = Collector::new(input, config);
	emit_tree(
		&mut collector,
		layer,
		[point.x(), point.y()],
		height,
		crown,
		leaf_type,
		true,
	);
	features.extend(collector.finish());
}

fn zig_zag_decode(value: u32) -> i32 {
	((value >> 1) as i32) ^ -((value & 1) as i32)
}

/// Approximate center of an encoded tile geometry in 4096-extent tile units.
fn geometry_center(geometry: &VectorGeometry) -> Option<(i64, i64)> {
	let cmds = &geometry.commands;
	let scale_shift = geometry.scale;
	let mut x = 0i32;
	let mut y = 0i32;
	let mut sum_x = 0i64;
	let mut sum_y = 0i64;
	let mut count = 0i64;
	let mut i = 0usize;
	while i < cmds.len() {
		let header = cmds[i];
		i += 1;
		let cmd = header & 7;
		let len = (header >> 3) as usize;
		if cmd == 7 {
			continue;
		}
		for _ in 0..len {
			if i + 1 >= cmds.len() {
				break;
			}
			x = x.wrapping_add(zig_zag_decode(cmds[i]));
			y = y.wrapping_add(zig_zag_decode(cmds[i + 1]));
			i += 2;
			sum_x += i64::from(x >> scale_shift);
			sum_y += i64::from(y >> scale_shift);
			count += 1;
			if geometry.geom_type == GeometryType::Point {
				return Some((sum_x, sum_y));
			}
		}
	}
	(count > 0).then(|| (sum_x / count, sum_y / count))
}

fn is_canopy_feature(feature: &TileFeature) -> bool {
	feature.attributes.iter().any(|(key, _)| key == CANOPY_MARKER)
}

/// Drops canopy-raster treetops that overlap an OpenStreetMap tree within ~3 m at zoom 15, and strips the internal
/// `_canopy` marker. Returns `features` untouched when no canopy-raster features are present.
pub fn post_process(zoom: u8, features: Vec<TileFeature>) -> Vec<TileFeature> {
	if zoom != 15 || !features.iter().any(is_canopy_feature) {
		return features;
	}
	let osm_centers: Vec<(i64, i64)> = features
		.iter()
		.filter(|feature| {
			!is_canopy_feature(feature)
				&& feature
					.attributes
					.iter()
					.any(|(key, val)| key == "kind" && *val == Value::String("tree".into()))
		})
		.filter_map(|feature| geometry_center(&feature.geometry))
		.collect();

	let radius_sq = OSM_DEDUP_RADIUS_TILE_UNITS * OSM_DEDUP_RADIUS_TILE_UNITS;
	features
		.into_iter()
		.filter_map(|mut feature| {
			if !is_canopy_feature(&feature) {
				return Some(feature);
			}
			if !osm_centers.is_empty() {
				if let Some((cx, cy)) = geometry_center(&feature.geometry) {
					let overlaps_osm = osm_centers.iter().any(|&(ox, oy)| {
						let dx = cx - ox;
						let dy = cy - oy;
						dx * dx + dy * dy <= radius_sq
					});
					if overlaps_osm {
						return None;
					}
				}
			}
			feature.attributes.retain(|(key, _)| key != CANOPY_MARKER);
			Some(feature)
		})
		.collect()
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn a_row_places_trees_every_seven_meters_from_half_a_spacing_in() {
		// A row along the equator, 30 meters long: trees at 3.5, 10.5, 17.5 and 24.5 meters.
		let meter = 1.0 / EQUATOR_METERS;
		let positions = along_line(&[[0.0, 0.5], [30.0 * meter, 0.5]]);
		let offsets: Vec<f64> = positions.iter().map(|p| (p[0] / meter * 10.0).round() / 10.0).collect();
		assert_eq!(offsets, [3.5, 10.5, 17.5, 24.5]);
	}

	#[test]
	fn heights_round_to_a_tenth_and_out_of_range_tags_fall_back() {
		assert_eq!(round(8.0 * CROWN_BASE_FRACTION), 2.8);
		assert_eq!(round(0.25), 0.3);
		assert_eq!(positive(Some(200.0), DEFAULT_HEIGHT_METERS), DEFAULT_HEIGHT_METERS);
		assert_eq!(positive(Some(-1.0), DEFAULT_HEIGHT_METERS), DEFAULT_HEIGHT_METERS);
		assert_eq!(positive(Some(12.5), DEFAULT_HEIGHT_METERS), 12.5);
	}

	#[test]
	fn canopy_treetop_emits_point_trunk_and_crown_and_deduplicates_against_osm() {
		let nodes = hrt_osm::NodeStore::default();
		let tags = hrt_osm::Tags(vec![("height".into(), "18.0".into())]);
		let source = hrt_osm::SourceFeature::fixed(
			1,
			hrt_osm::ElementKind::Other,
			("treetops", "treetops"),
			&tags,
			hrt_osm::Geometry::Point(geo::Point::new(0.2945, 0.3761)),
			&nodes,
		);
		let mut out = Vec::new();
		process_treetop(&Input::new(&source), 0, &mut out, CollectorConfig::new(15));
		assert_eq!(out.len(), 3);
		assert_eq!(
			out[0]
				.attributes_at(15)
				.iter()
				.find(|(k, _)| k == "crown_diameter")
				.map(|(_, v)| v),
			Some(&Value::Double(10.8))
		);

		let point_geom = |x: i32, y: i32| VectorGeometry {
			commands: vec![
				(1 << 3) | 1,
				hrt_render::commands::zig_zag(x),
				hrt_render::commands::zig_zag(y),
			],
			geom_type: GeometryType::Point,
			scale: 0,
		};
		let features = vec![
			TileFeature {
				id: 1,
				geometry: point_geom(1000, 1000),
				attributes: vec![("kind".into(), Value::String("tree".into()))],
			},
			TileFeature {
				id: 2,
				geometry: point_geom(1005, 1005),
				attributes: vec![
					("kind".into(), Value::String("tree".into())),
					(CANOPY_MARKER.into(), Value::Bool(true)),
				],
			},
			TileFeature {
				id: 3,
				geometry: point_geom(1500, 1500),
				attributes: vec![
					("kind".into(), Value::String("tree".into())),
					(CANOPY_MARKER.into(), Value::Bool(true)),
				],
			},
		];
		let deduped = post_process(15, features);
		assert_eq!(deduped.len(), 2);
		assert_eq!(deduped[0].id, 1);
		assert_eq!(deduped[1].id, 3);
		assert!(deduped[1].attributes.iter().all(|(k, _)| k != CANOPY_MARKER));
	}

	#[test]
	fn skips_indoor_underground_covered_and_negative_layer_osm_trees() {
		let nodes = hrt_osm::NodeStore::default();
		for extra in [
			("indoor", "yes"),
			("location", "underground"),
			("covered", "yes"),
			("layer", "-1"),
		] {
			let tags = hrt_osm::Tags(vec![
				("natural".into(), "tree".into()),
				(extra.0.into(), extra.1.into()),
			]);
			let source = hrt_osm::SourceFeature::fixed(
				10,
				hrt_osm::ElementKind::Node,
				("osm", ""),
				&tags,
				hrt_osm::Geometry::Point(geo::Point::new(0.3, 0.3)),
				&nodes,
			);
			let mut out = Vec::new();
			process_osm(&Input::new(&source), 0, &mut out, CollectorConfig::new(15));
			assert!(out.is_empty(), "expected tag {extra:?} to be skipped");
		}
	}
}
