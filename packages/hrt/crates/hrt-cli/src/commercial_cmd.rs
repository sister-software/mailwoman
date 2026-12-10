// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! CLI handler for `hrt commercial-analyze`: links Overture public-facing venues to building footprints, clusters
//! commercial corridors into softened ground polygons, and assigns distinct warm palette indices to touching roofs.

use std::io;
use std::path::Path;
use std::sync::Mutex;

use geo_types::{Geometry, Polygon};
use hrt_osm::coords::world_lat;
use hrt_profile::commercial::{
	analyze_commercial_areas, classify_commercial_venue, cluster_summary, write_commercial_areas_parquet,
	write_enriched_buildings_parquet, BuildingInput, CommercialConfig, CommercialReport, VenueInput,
};
use hrt_profile::parse::{parse_double_or_null, parse_int_or_null};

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

/// Runs the open-data commercial area analysis on Overture `buildings_path` and `places_path`, writing
/// `<out_dir>/commercial-areas.parquet` and `<out_dir>/theme=buildings/type={building,building_part}/data.parquet`.
pub fn run(
	buildings_path: &Path,
	places_path: &Path,
	out_dir: &Path,
	bounds: Option<[f64; 4]>,
) -> io::Result<CommercialReport> {
	let config = CommercialConfig::default();
	let buildings = Mutex::new(Vec::<BuildingInput>::new());

	hrt_sources::overture::read(buildings_path, bounds, |record| {
		let tags = &record.tags;
		let is_part = tags.get("type") == Some("building_part");
		let id = tags
			.get("id")
			.map(str::to_owned)
			.unwrap_or_else(|| format!("b-{}", record.id));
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
			buildings.lock().unwrap().push(BuildingInput {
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
				sources: tags
					.0
					.iter()
					.filter_map(|(k, v)| k.strip_prefix("sources:").map(|ds| (ds.to_owned(), v.clone())))
					.collect(),
			});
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

	let venues = Mutex::new(Vec::<VenueInput>::new());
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
		venues.lock().unwrap().push(VenueInput {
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
		});
	})?;

	let buildings = buildings.into_inner().unwrap();
	let venues = venues.into_inner().unwrap();
	let analysis = analyze_commercial_areas(&buildings, &venues, &config);

	std::fs::create_dir_all(out_dir)?;
	write_commercial_areas_parquet(&out_dir.join("commercial-areas.parquet"), &analysis.areas)?;
	write_enriched_buildings_parquet(out_dir, &buildings, &analysis.enrichments)?;

	let summary = cluster_summary(&analysis.areas);
	eprintln!(
		"commercial analysis: {} buildings, {} qualifying venues ({} contained, {} snapped, {} ambiguous, {} unmatched)",
		analysis.report.buildings_total,
		analysis.report.qualifying_venues,
		analysis.report.contained_matches,
		analysis.report.snapped_matches,
		analysis.report.ambiguous_venues,
		analysis.report.unmatched_venues,
	);
	eprintln!(
		"clusters: {} areas ({summary:?}), {} seed buildings, {} clustered buildings, {} adjacent pairs, {} tint collisions",
		analysis.report.clusters_found,
		analysis.report.seed_buildings,
		analysis.report.clustered_buildings,
		analysis.report.adjacent_pairs,
		analysis.report.adjacent_tint_collisions,
	);
	Ok(analysis.report)
}
