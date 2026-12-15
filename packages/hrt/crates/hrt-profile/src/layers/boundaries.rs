// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from the basemaps fork's layers/Boundaries.java (BSD-3-Clause, Protomaps).

//! The `boundaries` layer: country and regional boundary lines from Natural Earth through zoom 5, and from the
//! OpenStreetMap ways of administrative boundary relations from zoom 6.

use hrt_osm::Relation;
use hrt_render::snap::SnapCounts;

use crate::merge::merge_line_strings;
use crate::parse::{parse_double, parse_int_or_null};
use crate::wof::WofContext;
use crate::{feature_id, Collector, CollectorConfig, Emitted, Input, TileFeature};

pub const LAYER_NAME: &str = "boundaries";

/// What the layer keeps of an administrative boundary relation: `Boundaries.AdminRecord`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AdminRecord {
	pub admin_level: i32,
	pub disputed: bool,
}

/// `Boundaries.preprocessOsmRelation`: a `type=boundary` relation of an administrative, disputed or claimed boundary
/// with an admin level of 8 or less.
pub fn admin_record(relation: &Relation) -> Option<AdminRecord> {
	let tags = &relation.tags;
	if tags.get("type") != Some("boundary")
		|| !matches!(tags.get("boundary"), Some("administrative" | "disputed" | "claim"))
	{
		return None;
	}
	let admin_level = parse_int_or_null(tags.get("admin_level")).filter(|level| *level <= 8)?;
	let disputed = tags.get("boundary") == Some("disputed")
		|| tags.get("disputed") == Some("yes")
		|| tags.get("disputed_by").is_some()
		|| tags.get("claimed_by").is_some();
	Some(AdminRecord { admin_level, disputed })
}

/// What the layer keeps of a non-administrative boundary relation (indigenous lands, national parks, protected areas).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SpecialBoundaryRecord {
	pub kind: &'static str,
	pub min_zoom: i32,
	pub sort_rank: i32,
}

fn is_major_protected_area(tags: &hrt_osm::Tags) -> bool {
	if let Some(class) = tags.get("protect_class") {
		if matches!(class, "1" | "1a" | "1b" | "2" | "3" | "4" | "5" | "6") {
			return true;
		}
	}
	matches!(
		tags.get("protection_title"),
		Some(
			"National Park"
				| "National Monument"
				| "National Volcanic Monument"
				| "National Forest"
				| "National Wildlife Refuge"
				| "State Park"
				| "Wilderness Area"
		)
	)
}

fn special_boundary_from_tags(tags: &hrt_osm::Tags) -> Option<SpecialBoundaryRecord> {
	match tags.get("boundary") {
		Some("aboriginal_lands") => Some(SpecialBoundaryRecord {
			kind: "indigenous_land",
			min_zoom: 7,
			sort_rank: 285,
		}),
		Some("national_park") => Some(SpecialBoundaryRecord {
			kind: "national_park",
			min_zoom: 6,
			sort_rank: 284,
		}),
		Some("protected_area") if is_major_protected_area(tags) => Some(SpecialBoundaryRecord {
			kind: "protected_area",
			min_zoom: 6,
			sort_rank: 283,
		}),
		_ if tags.get("leisure") == Some("nature_reserve") => Some(SpecialBoundaryRecord {
			kind: "nature_reserve",
			min_zoom: 9,
			sort_rank: 282,
		}),
		_ if tags.get("landuse") == Some("military")
			|| matches!(
				tags.get("military"),
				Some("base" | "naval_base" | "airfield" | "training_area")
			) =>
		{
			Some(SpecialBoundaryRecord {
				kind: "military",
				min_zoom: 9,
				sort_rank: 281,
			})
		}
		_ => None,
	}
}

/// Keeps `type=boundary` and `type=multipolygon` relations for indigenous lands, national parks, and protected areas.
pub fn special_boundary_record(relation: &Relation) -> Option<SpecialBoundaryRecord> {
	if !matches!(relation.tags.get("type"), Some("boundary" | "multipolygon")) {
		return None;
	}
	special_boundary_from_tags(&relation.tags)
}

/// Returns whether the boundaries layer needs this OSM relation indexed during pass 1.
pub fn keep_relation(relation: &Relation) -> bool {
	admin_record(relation).is_some() || special_boundary_record(relation).is_some()
}

/// `Boundaries.getNeString`: a Natural Earth column, else its upper-case spelling, which the GeoPackage keeps for the
/// admin tables.
fn ne_string<'a>(input: &'a Input<'_>, key: &str) -> Option<&'a str> {
	input.tag(key).or_else(|| input.tag(&key.to_uppercase()))
}

/// The kind and admin level for a Natural Earth feature class, or `None` for a class the layer does not draw.
fn ne_class(feature_class: &str) -> Option<(&'static str, i32, bool)> {
	Some(match feature_class {
		"Disputed (please verify)"
		| "Indefinite (please verify)"
		| "Indeterminant frontier"
		| "Line of control (please verify)" => ("country", 2, true),
		"International boundary (verify)" => ("country", 2, false),
		"Lease limit" => ("lease_limit", 3, false),
		"Overlay limit" => ("overlay_limit", 3, false),
		"Unrecognized" => ("unrecognized_country", 2, false),
		"Map unit boundary" => ("map_unit", 3, false),
		"Breakaway" | "Claim boundary" | "Elusive frontier" | "Reference line" => ("unrecognized_country", 3, false),
		"Admin-1 region boundary" => ("macroregion", 3, false),
		"Admin-1 boundary"
		| "Admin-1 statistical boundary"
		| "Admin-1 statistical meta bounds"
		| "1st Order Admin Lines" => ("region", 4, false),
		"Unrecognized Admin-1 region boundary" => ("unrecognized_macroregion", 4, false),
		"Unrecognized Admin-1 boundary"
		| "Unrecognized Admin-1 statistical boundary"
		| "Unrecognized Admin-1 statistical meta bounds" => ("unrecognized_region", 4, false),
		_ => return None,
	})
}

/// `Boundaries.processNe`: the admin-0 and admin-1 boundary lines, through zoom 5.
pub fn process_ne(input: &Input<'_>, layer: u32, features: &mut Vec<Emitted>, config: CollectorConfig) {
	let source_layer = input.source.source_layer;
	if !matches!(
		source_layer,
		"ne_10m_admin_0_boundary_lines_land"
			| "ne_10m_admin_0_boundary_lines_map_units"
			| "ne_10m_admin_0_boundary_lines_disputed_areas"
			| "ne_10m_admin_1_states_provinces_lines"
	) {
		return;
	}
	let theme_max_zoom = 5;
	let Some((kind, admin_level, disputed)) = ne_class(ne_string(input, "featurecla").unwrap_or("")) else {
		return;
	};
	let Some(min_zoom) = ne_string(input, "min_zoom") else {
		return;
	};
	if !input.can_be_line() {
		return;
	}
	// Java's Double.parseDouble throws on text that is no number, which drops the feature.
	let Some(min_zoom) = parse_double(min_zoom).map(|zoom| zoom - 1.0) else {
		return;
	};
	let sort_rank = 289 - i32::from(disputed);
	let mut collector = Collector::new(input, config);
	collector
		.line(layer)
		.set_attr("kind", kind)
		.set_attr("kind_detail", admin_level)
		.set_attr("sort_rank", sort_rank)
		.set_sort_key(sort_rank)
		.set_attr("disputed", disputed.then_some(true))
		.set_attr("brk_a3", ne_string(input, "brk_a3"))
		.set_zoom_range(min_zoom as i32, theme_max_zoom)
		.set_min_pixel_size(0.0)
		.set_buffer_pixels(8.0);
	features.extend(collector.finish());
}

/// `Boundaries.processOsm`: each way of an administrative boundary relation, drawn at the lowest admin level among its
/// relations.
pub fn process_osm(
	input: &Input<'_>,
	layer: u32,
	wof: Option<WofContext<'_>>,
	features: &mut Vec<Emitted>,
	config: CollectorConfig,
) {
	if !input.can_be_line() {
		return;
	}
	// Coastlines and coastal waters, such as admin borders across large estuaries, are left out.
	if input.tag("natural") == Some("coastline") || input.tag("maritime") == Some("yes") {
		return;
	}
	let records: Vec<(&Relation, AdminRecord)> = input
		.source
		.relations
		.iter()
		.filter(|member| member.parent_path.is_empty())
		.filter_map(|member| admin_record(member.relation).map(|record| (member.relation, record)))
		.collect();

	if let Some(min_admin_level) = records.iter().map(|(_, record)| record.admin_level).min() {
		let disputed_relation = records.iter().any(|(_, record)| record.disputed);
		let (kind, theme_min_zoom) = match min_admin_level {
			// Natural Earth draws country and region lines below zoom 6.
			2 => ("country", 6),
			3 | 4 => ("region", 6),
			5 | 6 => ("county", 8),
			_ => ("locality", 10),
		};
		// Attach `wof:id` only when the boundary way belongs to one unambiguous relation at its
		// winning admin level; a shared border between two jurisdictions carries neither side's id.
		let min_level_relations: Vec<&Relation> = records
			.iter()
			.filter(|(_, record)| record.admin_level == min_admin_level)
			.map(|(relation, _)| *relation)
			.collect();
		let resolved_wof_id = if min_level_relations.len() == 1 {
			wof.and_then(|ctx| {
				min_level_relations[0]
					.tags
					.get("wikidata")
					.and_then(|qid| ctx.lookup.get(qid))
			})
		} else {
			None
		};
		if let Some(ctx) = wof {
			ctx.record(LAYER_NAME, kind, resolved_wof_id.is_some());
		}
		let disputed = disputed_relation
			|| input.has_tag_in("boundary", &["disputed", "claim"])
			|| input.tag("disputed") == Some("yes")
			|| input.has_tag("disputed_by")
			|| input.has_tag("claimed_by");
		let sort_rank = 289 - i32::from(disputed);
		let mut collector = Collector::new(input, config);
		let feature = collector
			.line(layer)
			.set_id(feature_id(input.source))
			.set_attr("kind", kind)
			.set_attr("kind_detail", min_admin_level)
			.set_attr("sort_rank", sort_rank)
			.set_sort_key(sort_rank)
			.set_attr("disputed", disputed.then_some(true))
			.set_min_pixel_size(0.0)
			.set_min_zoom(theme_min_zoom);
		if let Some(wof_id) = resolved_wof_id {
			feature.set_attr("wof:id", wof_id);
		}
		features.extend(collector.finish());
	}

	// Emit non-administrative reservation and reserve perimeters independently so borders shared
	// with a county or state line still form closed perimeters.
	let special_records: Vec<(&Relation, SpecialBoundaryRecord)> = input
		.source
		.relations
		.iter()
		.filter(|member| member.parent_path.is_empty() && member.role != "inner")
		.filter_map(|member| special_boundary_record(member.relation).map(|record| (member.relation, record)))
		.collect();

	let winning_special = special_records
		.iter()
		.max_by_key(|(_, record)| record.sort_rank)
		.map(|(_, record)| *record)
		.or_else(|| special_boundary_from_tags(input.source.tags));

	if let Some(special) = winning_special {
		let matching_relations: Vec<&Relation> = special_records
			.iter()
			.filter(|(_, record)| record.kind == special.kind)
			.map(|(relation, _)| *relation)
			.collect();
		let resolved_wof_id = if matching_relations.len() == 1 {
			wof.and_then(|ctx| {
				matching_relations[0]
					.tags
					.get("wikidata")
					.and_then(|qid| ctx.lookup.get(qid))
			})
		} else {
			None
		};
		let mut collector = Collector::new(input, config);
		let feature = collector
			.line(layer)
			.set_id(feature_id(input.source))
			.set_attr("kind", special.kind)
			.set_attr("sort_rank", special.sort_rank)
			.set_sort_key(special.sort_rank)
			.set_min_pixel_size(0.0)
			.set_min_zoom(special.min_zoom);
		if let Some(wof_id) = resolved_wof_id {
			feature.set_attr("wof:id", wof_id);
		}
		features.extend(collector.finish());
	}
}

/// `Boundaries.postProcess`: lines with equal attributes merge, resimplified at 0.2 pixels below zoom 6 and 0.4 from it.
pub fn post_process(zoom: u8, features: Vec<TileFeature>, _counts: &mut SnapCounts) -> Vec<TileFeature> {
	let tolerance = if zoom < 6 { 0.2 } else { 0.4 };
	merge_line_strings(features, 0.0, tolerance, 4.0, true)
}

#[cfg(test)]
mod tests {
	use hrt_osm::{ElementKind, Member, Tags};

	use super::*;

	fn relation(pairs: &[(&str, &str)]) -> Relation {
		Relation {
			id: 1,
			tags: Tags(pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()),
			members: vec![Member {
				kind: ElementKind::Way,
				id: 2,
				role: "outer".into(),
			}],
		}
	}

	#[test]
	fn admin_relations_are_kept_through_level_8() {
		let kept = admin_record(&relation(&[
			("type", "boundary"),
			("boundary", "administrative"),
			("admin_level", "4"),
		]));
		assert_eq!(
			kept,
			Some(AdminRecord {
				admin_level: 4,
				disputed: false
			})
		);
		let claim = admin_record(&relation(&[
			("type", "boundary"),
			("boundary", "disputed"),
			("admin_level", "2"),
		]));
		assert!(claim.is_some_and(|record| record.disputed));
		assert_eq!(
			admin_record(&relation(&[
				("type", "boundary"),
				("boundary", "administrative"),
				("admin_level", "9")
			])),
			None
		);
		assert_eq!(
			admin_record(&relation(&[("type", "boundary"), ("boundary", "administrative")])),
			None
		);
		assert_eq!(
			admin_record(&relation(&[
				("type", "route"),
				("boundary", "administrative"),
				("admin_level", "2")
			])),
			None
		);
	}

	#[test]
	fn natural_earth_classes_map_to_kinds() {
		assert_eq!(ne_class("Admin-1 boundary"), Some(("region", 4, false)));
		assert_eq!(ne_class("Line of control (please verify)"), Some(("country", 2, true)));
		assert_eq!(ne_class("Coastline"), None);
	}

	#[test]
	fn single_relation_boundary_gets_wof_id_and_shared_border_omits_it() {
		use crate::wof::{WofJoinStats, WofLookup};
		use hrt_e::Value as Attr;
		use hrt_osm::{Geometry, NodeStore, RelationMember, SourceFeature};

		let lookup =
			WofLookup::from_csv("wikidata,wof_id,placetype\nQ145,85633159,country\nQ142,85633147,country\n").unwrap();
		let stats = WofJoinStats::default();
		let nodes = NodeStore::default();
		let line = Geometry::LineString(geo::LineString::from(vec![(0.49, 0.33), (0.50, 0.33)]));
		let way_tags = Tags::default();

		let uk = relation(&[
			("type", "boundary"),
			("boundary", "administrative"),
			("admin_level", "2"),
			("wikidata", "Q145"),
		]);
		let fr = relation(&[
			("type", "boundary"),
			("boundary", "administrative"),
			("admin_level", "2"),
			("wikidata", "Q142"),
		]);

		let mut single_source =
			SourceFeature::fixed(10, ElementKind::Way, ("osm", ""), &way_tags, line.clone(), &nodes);
		single_source.relations = vec![RelationMember {
			relation: &uk,
			role: "outer",
			parent_path: vec![],
		}];
		let mut single_out = Vec::new();
		process_osm(
			&Input::new(&single_source),
			0,
			Some(WofContext::new(&lookup, Some(&stats))),
			&mut single_out,
			CollectorConfig::new(15),
		);
		assert!(single_out[0]
			.attributes_at(10)
			.contains(&("wof:id".to_owned(), Attr::Int(85_633_159))));

		let mut shared_source = SourceFeature::fixed(11, ElementKind::Way, ("osm", ""), &way_tags, line, &nodes);
		shared_source.relations = vec![
			RelationMember {
				relation: &uk,
				role: "outer",
				parent_path: vec![],
			},
			RelationMember {
				relation: &fr,
				role: "outer",
				parent_path: vec![],
			},
		];
		let mut shared_out = Vec::new();
		process_osm(
			&Input::new(&shared_source),
			0,
			Some(WofContext::new(&lookup, Some(&stats))),
			&mut shared_out,
			CollectorConfig::new(15),
		);
		assert!(!shared_out[0].attributes_at(10).iter().any(|(k, _)| k == "wof:id"));
		assert_eq!(stats.snapshot(), vec![("boundaries", "country".to_string(), 1, 1)]);
	}

	#[test]
	fn aboriginal_lands_and_protected_areas_emit_perimeters_even_along_county_lines() {
		use hrt_e::Value as Attr;
		use hrt_osm::{Geometry, NodeStore, RelationMember, SourceFeature};

		let nodes = NodeStore::default();
		let line = Geometry::LineString(geo::LineString::from(vec![(0.16, 0.35), (0.17, 0.35)]));
		let way_tags = Tags::default();

		let county = relation(&[
			("type", "boundary"),
			("boundary", "administrative"),
			("admin_level", "6"),
		]);
		let yakama = relation(&[
			("type", "boundary"),
			("boundary", "aboriginal_lands"),
			("name", "Yakama Indian Reservation"),
		]);
		let monument = relation(&[
			("type", "multipolygon"),
			("boundary", "protected_area"),
			("protect_class", "3"),
			("name", "Mount St. Helens National Volcanic Monument"),
		]);

		assert!(keep_relation(&yakama));
		assert!(keep_relation(&monument));

		let mut shared_source =
			SourceFeature::fixed(20, ElementKind::Way, ("osm", ""), &way_tags, line.clone(), &nodes);
		shared_source.relations = vec![
			RelationMember {
				relation: &county,
				role: "outer",
				parent_path: vec![],
			},
			RelationMember {
				relation: &yakama,
				role: "outer",
				parent_path: vec![],
			},
		];
		let mut out = Vec::new();
		process_osm(&Input::new(&shared_source), 0, None, &mut out, CollectorConfig::new(15));
		assert_eq!(out.len(), 2);
		assert!(out[0]
			.attributes_at(10)
			.contains(&("kind".to_owned(), Attr::String("county".into()))));
		assert!(out[1]
			.attributes_at(10)
			.contains(&("kind".to_owned(), Attr::String("indigenous_land".into()))));
		assert_eq!(out[1].feature.min_zoom, 7);

		let mut monument_source = SourceFeature::fixed(21, ElementKind::Way, ("osm", ""), &way_tags, line, &nodes);
		monument_source.relations = vec![RelationMember {
			relation: &monument,
			role: "outer",
			parent_path: vec![],
		}];
		let mut mon_out = Vec::new();
		process_osm(
			&Input::new(&monument_source),
			0,
			None,
			&mut mon_out,
			CollectorConfig::new(15),
		);
		assert_eq!(mon_out.len(), 1);
		assert!(mon_out[0]
			.attributes_at(10)
			.contains(&("kind".to_owned(), Attr::String("protected_area".into()))));
		assert_eq!(mon_out[0].feature.min_zoom, 6);
	}
}
