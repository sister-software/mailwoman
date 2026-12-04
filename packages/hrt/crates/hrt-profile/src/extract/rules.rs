// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Data-table classification rules for single-pass OpenStreetMap staging extraction.
//!
//! Rules map raw OSM element tags to the five staging kinds (`address`, `road`, `poi`, `place`, and `feature`) without
//! normalizing or rewriting tag strings.

use hrt_osm::{ElementKind, SourceFeature, Tags};

/// A conjunction of `(key, value)` tag assertions that maps to a Mailwoman category identifier.
pub struct TagRule {
	pub category: &'static str,
	pub primary_tag: &'static str,
	pub all: &'static [(&'static str, &'static str)],
}

/// Telecom infrastructure rules matching `TELECOM_TAG_RULES` in `packages/osm/sdk/extract/poi.ts`.
pub const TELECOM_POI_RULES: &[TagRule] = &[
	TagRule {
		category: "telecom_tower",
		primary_tag: "man_made=communications_tower",
		all: &[("man_made", "communications_tower")],
	},
	TagRule {
		category: "telecom_tower",
		primary_tag: "man_made=mast",
		all: &[("man_made", "mast"), ("tower:type", "communication")],
	},
	TagRule {
		category: "telecom_tower",
		primary_tag: "man_made=tower",
		all: &[("man_made", "tower"), ("tower:type", "communication")],
	},
	TagRule {
		category: "data_center",
		primary_tag: "telecom=data_center",
		all: &[("telecom", "data_center")],
	},
	TagRule {
		category: "telecom_exchange",
		primary_tag: "telecom=exchange",
		all: &[("telecom", "exchange")],
	},
	TagRule {
		category: "telecom_exchange",
		primary_tag: "telecom=central_office",
		all: &[("telecom", "central_office")],
	},
	TagRule {
		category: "telecom_distribution_point",
		primary_tag: "telecom=distribution_point",
		all: &[("telecom", "distribution_point")],
	},
];

/// Rail and transit station rules matching `STATION_TAG_RULES` in `packages/osm/sdk/extract/poi.ts`.
pub const STATION_POI_RULES: &[TagRule] = &[
	TagRule {
		category: "subway_station",
		primary_tag: "railway=station",
		all: &[("railway", "station"), ("station", "subway")],
	},
	TagRule {
		category: "light_rail_station",
		primary_tag: "railway=station",
		all: &[("railway", "station"), ("station", "light_rail")],
	},
	TagRule {
		category: "train_station",
		primary_tag: "railway=station",
		all: &[("railway", "station")],
	},
	TagRule {
		category: "train_station",
		primary_tag: "railway=halt",
		all: &[("railway", "halt")],
	},
	TagRule {
		category: "tram_stop",
		primary_tag: "railway=tram_stop",
		all: &[("railway", "tram_stop")],
	},
	TagRule {
		category: "subway_entrance",
		primary_tag: "railway=subway_entrance",
		all: &[("railway", "subway_entrance")],
	},
	TagRule {
		category: "transit_station",
		primary_tag: "public_transport=station",
		all: &[("public_transport", "station")],
	},
];

/// High-value `amenity` values emitted as POIs even when `name` is absent.
const UNNAMED_ALLOWED_AMENITIES: &[&str] = &[
	"bank",
	"bar",
	"bus_station",
	"cafe",
	"charging_station",
	"cinema",
	"clinic",
	"college",
	"courthouse",
	"embassy",
	"fast_food",
	"ferry_terminal",
	"fire_station",
	"fuel",
	"hospital",
	"library",
	"marketplace",
	"museum",
	"parking",
	"pharmacy",
	"place_of_worship",
	"police",
	"post_office",
	"prison",
	"pub",
	"restaurant",
	"school",
	"theatre",
	"townhall",
	"university",
];

/// High-value `tourism` values emitted as POIs even when `name` is absent.
const UNNAMED_ALLOWED_TOURISM: &[&str] = &[
	"alpine_hut",
	"aquarium",
	"attraction",
	"camp_site",
	"caravan_site",
	"chalet",
	"gallery",
	"guest_house",
	"hostel",
	"hotel",
	"motel",
	"museum",
	"resort",
	"theme_park",
	"viewpoint",
	"zoo",
];

/// High-value `leisure` values emitted as POIs even when `name` is absent.
const UNNAMED_ALLOWED_LEISURE: &[&str] = &[
	"garden",
	"golf_course",
	"marina",
	"nature_reserve",
	"park",
	"playground",
	"sports_centre",
	"stadium",
	"swimming_pool",
	"water_park",
];

/// High-value `aeroway` values emitted as POIs even when `name` is absent.
const UNNAMED_ALLOWED_AEROWAY: &[&str] = &["aerodrome", "heliport", "terminal"];

/// Secondary POI tag keys emitted whenever a feature also carries a non-empty `name`.
const NAMED_POI_KEYS: &[&str] = &[
	"amenity",
	"shop",
	"tourism",
	"leisure",
	"healthcare",
	"historic",
	"office",
	"craft",
	"aeroway",
	"railway",
	"public_transport",
	"club",
	"government",
	"emergency",
];

/// A rule mapping OSM tags to a `kind=feature` infrastructure collection.
pub struct FeatureCollectionRule {
	pub collection: &'static str,
	pub key: &'static str,
	/// Empty slice matches any non-empty value except `"no"`.
	pub values: &'static [&'static str],
	/// Optional extra `(key, value)` conjunction required alongside `(key, value)`.
	pub require: &'static [(&'static str, &'static str)],
}

/// Data-table rules for `kind=feature` collections (`power`, `telecom`, `pipeline`, `railway`, `aeroway`).
pub const FEATURE_COLLECTION_RULES: &[FeatureCollectionRule] = &[
	FeatureCollectionRule {
		collection: "power",
		key: "power",
		values: &[
			"cable",
			"converter",
			"generator",
			"line",
			"minor_line",
			"plant",
			"portal",
			"substation",
			"switch",
			"tower",
			"transformer",
		],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "telecom",
		key: "telecom",
		values: &[
			"central_office",
			"connection_point",
			"data_center",
			"distribution_point",
			"exchange",
			"line",
			"service_device",
		],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "telecom",
		key: "man_made",
		values: &["communications_tower"],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "telecom",
		key: "man_made",
		values: &["mast", "tower"],
		require: &[("tower:type", "communication")],
	},
	FeatureCollectionRule {
		collection: "pipeline",
		key: "man_made",
		values: &["pipeline"],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "pipeline",
		key: "pipeline",
		values: &[],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "railway",
		key: "railway",
		values: &[
			"funicular",
			"halt",
			"junction",
			"light_rail",
			"monorail",
			"narrow_gauge",
			"rail",
			"station",
			"subway",
			"tram",
			"yard",
		],
		require: &[],
	},
	FeatureCollectionRule {
		collection: "aeroway",
		key: "aeroway",
		values: &[
			"aerodrome",
			"apron",
			"hangar",
			"helipad",
			"heliport",
			"runway",
			"taxiway",
			"terminal",
		],
		require: &[],
	},
];

/// Returns a trimmed non-empty tag value, or `None` when absent or whitespace-only.
pub fn non_empty_tag<'a>(tags: &'a Tags, key: &str) -> Option<&'a str> {
	tags.get(key).map(str::trim).filter(|value| !value.is_empty())
}

/// Returns true when the feature carries an address (`addr:housenumber` or `addr:interpolation`).
pub fn is_address_feature(tags: &Tags) -> bool {
	non_empty_tag(tags, "addr:housenumber").is_some() || non_empty_tag(tags, "addr:interpolation").is_some()
}

/// Returns true when a way carries a `highway` tag and at least one road name or reference tag.
pub fn is_named_road(source: &SourceFeature<'_>) -> bool {
	if source.kind != ElementKind::Way {
		return false;
	}
	if non_empty_tag(source.tags, "highway").is_none() {
		return false;
	}
	["name", "ref", "alt_name", "official_name", "loc_name", "int_name"]
		.iter()
		.any(|key| non_empty_tag(source.tags, key).is_some())
}

/// Matches a feature against the POI rule tables, returning `(category, primary_tag)`.
pub fn match_poi(tags: &Tags) -> Option<(String, String)> {
	for rule in TELECOM_POI_RULES.iter().chain(STATION_POI_RULES.iter()) {
		if rule.all.iter().all(|(key, value)| tags.get(key) == Some(*value)) {
			return Some((rule.category.to_owned(), rule.primary_tag.to_owned()));
		}
	}

	if let Some(value) = non_empty_tag(tags, "healthcare").filter(|&v| v != "no") {
		return Some((format!("healthcare:{value}"), format!("healthcare={value}")));
	}
	if let Some(value) = non_empty_tag(tags, "shop").filter(|&v| v != "no" && v != "vacant") {
		return Some((format!("shop:{value}"), format!("shop={value}")));
	}
	if let Some(value) = non_empty_tag(tags, "amenity").filter(|v| UNNAMED_ALLOWED_AMENITIES.contains(v)) {
		return Some((format!("amenity:{value}"), format!("amenity={value}")));
	}
	if let Some(value) = non_empty_tag(tags, "tourism").filter(|v| UNNAMED_ALLOWED_TOURISM.contains(v)) {
		return Some((format!("tourism:{value}"), format!("tourism={value}")));
	}
	if let Some(value) = non_empty_tag(tags, "leisure").filter(|v| UNNAMED_ALLOWED_LEISURE.contains(v)) {
		return Some((format!("leisure:{value}"), format!("leisure={value}")));
	}
	if let Some(value) = non_empty_tag(tags, "aeroway").filter(|v| UNNAMED_ALLOWED_AEROWAY.contains(v)) {
		return Some((format!("aeroway:{value}"), format!("aeroway={value}")));
	}

	if non_empty_tag(tags, "name").is_some() {
		for &key in NAMED_POI_KEYS {
			if let Some(value) = non_empty_tag(tags, key).filter(|&v| v != "no") {
				return Some((format!("{key}:{value}"), format!("{key}={value}")));
			}
		}
	}

	None
}

/// Returns true when the feature belongs in `kind=place` (`place=*` or administrative boundary polygon/named element).
pub fn is_place_feature(source: &SourceFeature<'_>) -> bool {
	if non_empty_tag(source.tags, "place").is_some() {
		return true;
	}
	if source.tags.get("boundary") == Some("administrative") && non_empty_tag(source.tags, "admin_level").is_some() {
		// Skip unnamed open border line segments that only exist as members of a boundary relation.
		return source.kind == ElementKind::Relation
			|| source.can_be_polygon()
			|| non_empty_tag(source.tags, "name").is_some();
	}
	false
}

/// Returns every `(collection, kind_tag)` matched by the feature collection rule table.
///
/// At most one match per collection is returned so a feature with two matching tags in the same collection is not
/// duplicated.
pub fn match_feature_collections(tags: &Tags) -> Vec<(&'static str, String)> {
	let mut matched: Vec<(&'static str, String)> = Vec::new();
	for rule in FEATURE_COLLECTION_RULES {
		if matched.iter().any(|(collection, _)| *collection == rule.collection) {
			continue;
		}
		let Some(value) = non_empty_tag(tags, rule.key) else {
			continue;
		};
		if value == "no" {
			continue;
		}
		if !rule.values.is_empty() && !rule.values.contains(&value) {
			continue;
		}
		if !rule.require.iter().all(|(k, v)| tags.get(k) == Some(*v)) {
			continue;
		}
		matched.push((rule.collection, format!("{}={value}", rule.key)));
	}
	matched
}
