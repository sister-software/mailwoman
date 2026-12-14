// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from the basemaps fork's layers/Earth.java (BSD-3-Clause, Protomaps).

//! The `earth` layer: land from the prepared OpenStreetMap land polygons from zoom 6 and from Natural Earth below it,
//! cliffs, and island labels.
//!
//! The Overture land source of the Java layer is not ported here.

use hrt_render::snap::SnapCounts;
use hrt_render::Geom;

use crate::merge::merge_nearby_polygons;
use crate::names::set_osm_names;
use crate::{feature_id, Collector, CollectorConfig, Emitted, Input, TileFeature};

pub const LAYER_NAME: &str = "earth";

const BUFFER: f64 = 0.0625;
const MIN_AREA: f64 = 1.0;
const PIXEL_TOLERANCE: f64 = 0.2;

/// `Earth.processPreparedOsm`: each prepared land polygon, from zoom 6.
pub fn process_prepared_osm(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	let mut collector = Collector::new(input, config);
	collector
		.polygon(layer)
		.set_id(1)
		.set_attr("kind", "earth")
		.set_pixel_tolerance(PIXEL_TOLERANCE)
		.set_min_zoom(6)
		.set_buffer_pixels(8.0);
	features.extend(collector.finish());
}

/// `Earth.processNe`: Natural Earth's 1:50m land through zoom 4 and its 1:10m land at zoom 5.
pub fn process_ne(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	let source_layer = input.source.source_layer;
	let (min_zoom, max_zoom) = match source_layer {
		"ne_50m_land" => (0, 4),
		"ne_10m_land" => (5, 5),
		_ => return,
	};
	let mut collector = Collector::new(input, config);
	collector
		.polygon(layer)
		.set_id(1)
		.set_attr("kind", "earth")
		.set_zoom_range(min_zoom, max_zoom)
		.set_pixel_tolerance(PIXEL_TOLERANCE)
		.set_min_pixel_size(1.0)
		.set_buffer_pixels(8.0);
	features.extend(collector.finish());
}

/// `Earth.processOsm`: cliffs drawn as lines (including closed caldera/mesa rims), and island, archipelago, and islet
/// names placed at each polygon's innermost point or point coordinate.
pub fn process_osm(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	let mut collector = Collector::new(input, config);
	if input.can_be_line() && input.tag("natural") == Some("cliff") {
		let min_zoom = 12;
		let feature = collector
			.line(layer)
			.set_id(feature_id(input.source))
			.set_attr("min_zoom", min_zoom + 1)
			.set_attr("kind", "cliff")
			.set_pixel_tolerance(PIXEL_TOLERANCE)
			.set_min_zoom(min_zoom);
		set_osm_names(feature, input, 0);
	}
	if let Some(place) = input
		.tag("place")
		.filter(|p| matches!(*p, "island" | "archipelago" | "islet"))
	{
		if input.has_tag("name") {
			if input.can_be_polygon() {
				let area = input
					.source
					.world_geometry()
					.ok()
					.and_then(|world| Geom::from(&world).envelope())
					.map_or(0.0, |[min_x, min_y, max_x, max_y]| (max_x - min_x) * (max_y - min_y));
				let area_rank = island_area_rank(area);
				let mut min_zoom = island_min_zoom(area_rank);
				if place == "archipelago" {
					min_zoom = min_zoom.min(6);
				}
				let feature = collector
					.innermost_point(layer, 0.1)
					.set_id(feature_id(input.source))
					.set_attr("kind", "island")
					.set_attr("kind_detail", place)
					.set_attr("area_rank", area_rank)
					.set_sort_key(10 - area_rank)
					.set_min_pixel_size(20.0)
					.set_min_zoom(min_zoom);
				set_osm_names(feature, input, 0);
			} else if input.is_point() {
				let (area_rank, min_zoom) = match place {
					"archipelago" => (7, 6),
					"islet" => (2, 12),
					_ => (4, 10),
				};
				let feature = collector
					.point(layer)
					.set_id(feature_id(input.source))
					.set_attr("kind", "island")
					.set_attr("kind_detail", place)
					.set_attr("area_rank", area_rank)
					.set_sort_key(10 - area_rank)
					.set_min_zoom(min_zoom);
				set_osm_names(feature, input, 0);
			}
		}
	}
	features.extend(collector.finish());
}

/// Maps an island's logarithmic `area_rank` (1..=10) to its starting tile zoom so major islands label globally while
/// minor islets wait for local zooms.
fn island_min_zoom(area_rank: i32) -> i32 {
	(13 - area_rank).clamp(3, 12)
}

/// Logarithmic area rank (1..=10) from an island's Web Mercator world bounding area so large islands sort and style
/// above minor islets.
fn island_area_rank(world_area: f64) -> i32 {
	if world_area <= 0.0 {
		return 1;
	}
	let sq_meters = world_area / super::world_area_for_square_meters(1.0);
	let sq_km = sq_meters / 1_000_000.0;
	match sq_km {
		a if a >= 50_000.0 => 10,
		a if a >= 10_000.0 => 9,
		a if a >= 2_500.0 => 8,
		a if a >= 500.0 => 7,
		a if a >= 100.0 => 6,
		a if a >= 25.0 => 5,
		a if a >= 5.0 => 4,
		a if a >= 1.0 => 3,
		a if a >= 0.1 => 2,
		_ => 1,
	}
}

/// `Earth.postProcess`: land polygons closer than half a pixel merge, and pieces under one square pixel drop.
pub fn post_process(features: Vec<TileFeature>, counts: &mut SnapCounts) -> Vec<TileFeature> {
	merge_nearby_polygons(features, MIN_AREA, MIN_AREA, 0.5, BUFFER, counts)
}

#[cfg(test)]
mod tests {
	use hrt_e::Value as Attr;
	use hrt_osm::{ElementKind, Geometry, NodeStore, SourceFeature, Tags};
	use hrt_render::Geom;

	use super::*;

	#[test]
	fn an_island_label_sits_at_the_innermost_point() {
		// A square island 0.4 across with a long tail 0.04 wide: the largest inscribed circle, radius about 0.2, is
		// centered in the square, while the centroid is pulled toward the tail.
		let shell = geo::LineString::from(vec![
			(0.0, 0.0),
			(0.4, 0.0),
			(0.4, 0.18),
			(2.0, 0.18),
			(2.0, 0.22),
			(0.4, 0.22),
			(0.4, 0.4),
			(0.0, 0.4),
			(0.0, 0.0),
		]);
		let tags = Tags(vec![("place".into(), "island".into()), ("name".into(), "L".into())]);
		let nodes = NodeStore::default();
		let source = SourceFeature::fixed(
			7,
			ElementKind::Way,
			("osm", ""),
			&tags,
			Geometry::Polygon(geo::Polygon::new(shell, vec![])),
			&nodes,
		);
		let mut out = Vec::new();
		process_osm(&Input::new(&source), 0, &mut out, CollectorConfig::new(15));
		assert_eq!(out.len(), 1);
		let Geom::Point([x, y]) = out[0].feature.geometry else {
			panic!("expected a point, got {:?}", out[0].feature.geometry);
		};
		// The tolerance is a tenth of the square root of the area, about 0.05, so the center may sit that far off.
		assert!(
			(x - 0.2).hypot(y - 0.2) < 0.06,
			"innermost point ({x}, {y}) should lie near the square's center (0.2, 0.2)"
		);
		assert_eq!(out[0].feature.min_zoom, 3);
	}

	#[test]
	fn closed_way_cliffs_and_archipelago_islet_points_emit() {
		let nodes = NodeStore::default();
		let ring = geo::LineString::from(vec![(0.2, 0.3), (0.201, 0.3), (0.201, 0.301), (0.2, 0.301), (0.2, 0.3)]);
		let cliff_tags = Tags(vec![
			("natural".into(), "cliff".into()),
			("name".into(), "Crater Rim".into()),
		]);
		let cliff_source = SourceFeature::fixed(
			8,
			ElementKind::Way,
			("osm", ""),
			&cliff_tags,
			Geometry::LineString(ring),
			&nodes,
		);
		let mut cliff_out = Vec::new();
		process_osm(&Input::new(&cliff_source), 0, &mut cliff_out, CollectorConfig::new(15));
		assert_eq!(cliff_out.len(), 1);
		assert_eq!(cliff_out[0].feature.min_zoom, 12);

		let arch_tags = Tags(vec![
			("place".into(), "archipelago".into()),
			("name".into(), "Hawaiian Islands".into()),
		]);
		let arch_source = SourceFeature::fixed(
			9,
			ElementKind::Node,
			("osm", ""),
			&arch_tags,
			Geometry::Point(geo::Point::new(0.06, 0.44)),
			&nodes,
		);
		let mut arch_out = Vec::new();
		process_osm(&Input::new(&arch_source), 0, &mut arch_out, CollectorConfig::new(15));
		assert_eq!(arch_out.len(), 1);
		assert_eq!(arch_out[0].feature.min_zoom, 6);
		assert!(arch_out[0]
			.attributes_at(6)
			.contains(&("area_rank".to_owned(), Attr::Int(7))));
	}
}
