// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The `districts` layer from Overture's `divisions` theme (`type=division_area`): sub-municipal urban areas such as
//! boroughs, Tokyo special wards (`locality`), `macrohood`, `neighborhood`, and `microhood`.
//!
//! Each qualifying land polygon emits both its area polygon and an interior label point with a priority sort key and
//! label grid so dense neighborhoods do not collide at mid-zooms.

use crate::builder::ZoomThresholds;
use crate::names::set_osm_names;
use crate::parse::parse_int_or_null;
use crate::sort_key::SortKey;
use crate::{feature_id, Collector, CollectorConfig, Emitted, Input};

pub const LAYER_NAME: &str = "districts";

/// Returns `(min_zoom, rank)` for an Overture `division_area` subtype that belongs in the `districts` layer.
///
/// Lower ranks sort ahead of higher ranks in the label grid. Coarser administrative levels (`country`, `region`,
/// `county`) belong in `boundaries` and `places` rather than `districts`.
fn subtype_tier(subtype: &str) -> Option<(i32, i32)> {
	match subtype {
		"borough" => Some((10, 0)),
		// Tokyo's 23 special wards and NYC's 5 boroughs carry `subtype = "locality"` in Overture `division_area`.
		"locality" | "localadmin" => Some((10, 1)),
		"macrohood" => Some((11, 2)),
		"neighborhood" => Some((12, 3)),
		"microhood" => Some((14, 4)),
		_ => None,
	}
}

/// Processes one Overture `theme=divisions/type=division_area` feature into polygon and interior label point features.
pub fn process_overture(input: &mut Input<'_>, layer: u32, out: &mut Vec<Emitted>, config: CollectorConfig) {
	if input.tag("theme") != Some("divisions") || input.tag("type") != Some("division_area") {
		return;
	}
	if !input.can_be_polygon() {
		return;
	}
	if input.tag("is_land") == Some("false") || input.tag("class") == Some("maritime") {
		return;
	}
	let Some(subtype) = input.tag("subtype").map(str::to_owned) else {
		return;
	};
	let Some((min_zoom, rank)) = subtype_tier(&subtype) else {
		return;
	};
	let primary = input
		.tag("names.primary")
		.or_else(|| input.tag("name"))
		.map(str::trim)
		.filter(|text| !text.is_empty())
		.map(str::to_owned);
	let Some(primary) = primary else {
		return;
	};
	if input.tag("name").is_none_or(|value| value.trim().is_empty()) {
		input.set_tag("name", Some(primary));
	}

	let country = input.tag("country").filter(|text| !text.is_empty()).map(str::to_owned);
	let division_id = input
		.tag("division_id")
		.filter(|text| !text.is_empty())
		.map(str::to_owned);
	let admin_level = parse_int_or_null(input.tag("admin_level"));

	let mut collector = Collector::new(input, config);
	let area = collector.source_area();
	// Scale world-unit area (in [0, 1]) into [1, 1e12] so `then_by_log` with descending bounds (`start > end`) maps
	// larger areas to smaller sort keys without clamping `start / value` above `start`.
	let scaled_area = (area * 1e12).max(1.0);
	let sort_key = SortKey::order_by_int(rank, 0, 4)
		.then_by_log(scaled_area, 1e12, 1.0, 1000)
		.get();
	let id = feature_id(input.source);

	{
		let poly = collector.polygon(layer);
		poly.set_id(id)
			.set_attr("kind", subtype.as_str())
			.set_attr("country", country.as_deref())
			.set_attr("division_id", division_id.as_deref())
			.set_attr("admin_level", admin_level)
			.set_zoom_range(min_zoom, 15)
			.set_min_pixel_size(4.0)
			.set_sort_key(sort_key);
		set_osm_names(poly, input, min_zoom);
	}

	{
		let label = collector.point_on_surface(layer);
		label
			.set_id(id)
			.set_attr("kind", subtype.as_str())
			.set_attr("label", true)
			.set_attr("country", country.as_deref())
			.set_attr("division_id", division_id.as_deref())
			.set_zoom_range(min_zoom, 15)
			.set_sort_key(sort_key)
			.set_buffer_pixels(16.0)
			.set_point_label_grid_pixel_size(ZoomThresholds::from_max_zoom_thresholds(
				&[(11, 96.0), (13, 64.0)],
				48.0,
			))
			.set_point_label_grid_limit(ZoomThresholds::from_max_zoom_thresholds(&[(13, 2.0)], 3.0));
		set_osm_names(label, input, min_zoom);
	}

	out.extend(collector.finish());
}

#[cfg(test)]
mod tests {
	use hrt_e::Value;
	use hrt_osm::{ElementKind, Geometry, NodeStore, SourceFeature, Tags};

	use super::*;

	fn square(west: f64, south: f64, east: f64, north: f64) -> Geometry {
		let ring = geo_types::LineString::from(vec![
			(west, south),
			(east, south),
			(east, north),
			(west, north),
			(west, south),
		]);
		Geometry::Polygon(geo_types::Polygon::new(ring, vec![]))
	}

	fn run(tags: &[(&str, &str)], geometry: Geometry) -> Vec<Emitted> {
		let nodes = NodeStore::default();
		let tags = Tags(tags.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect());
		let source = SourceFeature::fixed(
			7,
			ElementKind::Other,
			("overture_divisions", "division_area"),
			&tags,
			geometry,
			&nodes,
		);
		let mut input = Input::new(&source);
		let mut out = Vec::new();
		process_overture(&mut input, 0, &mut out, CollectorConfig::new(15));
		out
	}

	fn attr<'a>(emitted: &'a Emitted, key: &str) -> Option<&'a Value> {
		emitted.attributes.iter().find(|a| a.key == key).map(|a| &a.value)
	}

	#[test]
	fn tokyo_ward_emits_polygon_and_label_with_localized_names() {
		let out = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "locality"),
				("class", "land"),
				("is_land", "true"),
				("country", "JP"),
				("division_id", "div-shibuya"),
				("admin_level", "7"),
				("names.primary", "渋谷区"),
				("name:en", "Shibuya"),
				("name:ja", "渋谷区"),
			],
			square(0.888, 0.394, 0.889, 0.395),
		);
		assert_eq!(out.len(), 2);
		assert!(matches!(out[0].feature.geometry, hrt_render::Geom::Polygon(_)));
		assert!(matches!(out[1].feature.geometry, hrt_render::Geom::Point(_)));
		assert_eq!(out[0].feature.min_zoom, 10);
		assert_eq!(out[1].feature.min_zoom, 10);
		assert_eq!(attr(&out[0], "kind"), Some(&Value::String("locality".into())));
		assert_eq!(attr(&out[0], "name"), Some(&Value::String("渋谷区".into())));
		assert_eq!(attr(&out[0], "name:en"), Some(&Value::String("Shibuya".into())));
		assert_eq!(attr(&out[0], "country"), Some(&Value::String("JP".into())));
		assert_eq!(attr(&out[0], "admin_level"), Some(&Value::Int(7)));
		assert_eq!(attr(&out[1], "label"), Some(&Value::Bool(true)));
		assert_eq!(attr(&out[1], "name:en"), Some(&Value::String("Shibuya".into())));
		assert!(out[1].feature.has_label_grid);
	}

	#[test]
	fn skips_maritime_and_coarse_subtypes() {
		let maritime = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "locality"),
				("class", "maritime"),
				("is_land", "false"),
				("names.primary", "Tokyo Bay Ward"),
			],
			square(0.888, 0.394, 0.889, 0.395),
		);
		assert!(maritime.is_empty());

		let country = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "country"),
				("class", "land"),
				("is_land", "true"),
				("names.primary", "Japan"),
			],
			square(0.888, 0.394, 0.889, 0.395),
		);
		assert!(country.is_empty());
	}

	#[test]
	fn coarser_tier_and_larger_area_sort_first() {
		let ward = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "locality"),
				("is_land", "true"),
				("names.primary", "Shibuya"),
			],
			square(0.888, 0.394, 0.8885, 0.3945),
		);
		let large_neighborhood = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "neighborhood"),
				("is_land", "true"),
				("names.primary", "Dogenzaka"),
			],
			square(0.888, 0.394, 0.890, 0.396),
		);
		let small_neighborhood = run(
			&[
				("theme", "divisions"),
				("type", "division_area"),
				("subtype", "neighborhood"),
				("is_land", "true"),
				("names.primary", "Tiny Chome"),
			],
			square(0.888, 0.394, 0.8881, 0.3941),
		);
		assert_eq!(large_neighborhood[0].feature.min_zoom, 12);
		assert!(ward[1].feature.sort_key < large_neighborhood[1].feature.sort_key);
		assert!(large_neighborhood[1].feature.sort_key < small_neighborhood[1].feature.sort_key);
	}
}
