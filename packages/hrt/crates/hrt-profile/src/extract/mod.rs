// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Single-pass OpenStreetMap feature extraction into partitioned ZSTD Parquet staging files.
//!
//! [`ExtractProfile`] classifies each [`SourceFeature`] emitted during `hrt_osm::pass2` into one or more of five
//! staging kinds (`address`, `road`, `poi`, `place`, `feature`), assigns each row's country via [`CountryCoder`] (or
//! OSM tag fallback), indexes coordinates at H3 v4 resolution 9, and streams rows into bounded-memory
//! `kind=<k>/country=<cc>/part-*.parquet` partitions alongside `staging-manifest.json`.

pub mod manifest;
pub mod rules;
pub mod schema;
pub mod writer;

use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use h3o::{LatLng, Resolution};
use hrt_osm::{header_metadata, pass1, pass2, ElementKind, SourceFeature, Tags};

use crate::country::CountryCoder;
use crate::extract::manifest::{
	borders_provenance, sha256_file, ExtractOptionsProvenance, Pass2Summary, StagingManifest,
};
use crate::extract::rules::{
	is_address_feature, is_named_road, is_place_feature, match_feature_collections, match_poi, non_empty_tag,
};
use crate::extract::schema::{AddressRow, FeatureRow, PlaceRow, PoiRow, RoadRow};
use crate::extract::writer::{PartitionedWriter, WriteSummary, WriterConfig};

/// Fallback partition directory when a feature falls outside every border polygon and lacks a 2-letter country tag.
pub const UNKNOWN_COUNTRY_PARTITION: &str = "xx";

const EARTH_RADIUS_M: f64 = 6_371_008.8;

/// Extracts every staging feature from `SourceFeature` values emitted by `hrt_osm::pass2`.
pub struct ExtractProfile {
	countries: Option<Arc<CountryCoder>>,
	writer: PartitionedWriter,
	skipped_missing_geometry: AtomicU64,
}

impl ExtractProfile {
	pub fn new(countries: Option<Arc<CountryCoder>>, config: WriterConfig) -> io::Result<Self> {
		Ok(ExtractProfile {
			countries,
			writer: PartitionedWriter::new(config)?,
			skipped_missing_geometry: AtomicU64::new(0),
		})
	}

	/// Classifies one OSM source feature and pushes matching rows to their `(kind, country)` partitions.
	pub fn process(&self, source: &SourceFeature<'_>) {
		if source.source != "osm" || source.tags.is_empty() {
			return;
		}
		let tags = source.tags;
		let want_address = is_address_feature(tags);
		let want_road = is_named_road(source);
		let poi_match = match_poi(tags);
		let want_place = is_place_feature(source);
		let feature_matches = match_feature_collections(tags);

		if !want_address && !want_road && poi_match.is_none() && !want_place && feature_matches.is_empty() {
			return;
		}

		let tags_json = serialize_tags_json(tags);
		let element_type = element_type_str(source.kind);

		if want_road {
			self.emit_road(source, element_type, &tags_json);
		}

		if want_address || poi_match.is_some() || want_place || !feature_matches.is_empty() {
			let Ok(([lon, lat], bbox)) = source.representative_lon_lat_and_bbox() else {
				self.skipped_missing_geometry.fetch_add(1, Ordering::Relaxed);
				return;
			};
			if !lon.is_finite() || !lat.is_finite() {
				self.skipped_missing_geometry.fetch_add(1, Ordering::Relaxed);
				return;
			}
			let h3_res9 = lat_lon_to_h3_res9(lat, lon);
			let (country_code, country_partition) = self.resolve_country(lon, lat, tags);
			let geometry_kind = geometry_kind_str(source);

			if want_address {
				let is_building = non_empty_tag(tags, "building").is_some_and(|v| v != "no");
				self.writer.push_address(
					&country_partition,
					AddressRow {
						element_type,
						element_id: source.id,
						geometry_kind,
						country: country_code.clone(),
						lat,
						lon,
						h3_res9,
						housenumber: owned_tag(tags, "addr:housenumber"),
						housename: owned_tag(tags, "addr:housename"),
						street: owned_tag(tags, "addr:street"),
						place: owned_tag(tags, "addr:place"),
						unit: owned_tag(tags, "addr:unit"),
						flats: owned_tag(tags, "addr:flats"),
						postcode: owned_tag(tags, "addr:postcode"),
						city: owned_tag(tags, "addr:city"),
						suburb: owned_tag(tags, "addr:suburb"),
						subdistrict: owned_tag(tags, "addr:subdistrict"),
						district: owned_tag(tags, "addr:district"),
						province: owned_tag(tags, "addr:province"),
						state: owned_tag(tags, "addr:state"),
						country_tag: owned_tag(tags, "addr:country"),
						interpolation: owned_tag(tags, "addr:interpolation"),
						name: owned_tag(tags, "name"),
						is_building,
						tags_json: tags_json.clone(),
					},
				);
			}

			if let Some((category, primary_tag)) = poi_match {
				self.writer.push_poi(
					&country_partition,
					PoiRow {
						element_type,
						element_id: source.id,
						country: country_code.clone(),
						name: owned_tag(tags, "name"),
						category,
						primary_tag,
						wikidata: owned_tag(tags, "wikidata"),
						brand_wikidata: owned_tag(tags, "brand:wikidata"),
						lat,
						lon,
						h3_res9,
						addr_housenumber: owned_tag(tags, "addr:housenumber"),
						addr_street: owned_tag(tags, "addr:street"),
						addr_postcode: owned_tag(tags, "addr:postcode"),
						addr_city: owned_tag(tags, "addr:city"),
						tags_json: tags_json.clone(),
					},
				);
			}

			if want_place {
				let population = non_empty_tag(tags, "population").and_then(parse_population);
				self.writer.push_place(
					&country_partition,
					PlaceRow {
						element_type,
						element_id: source.id,
						country: country_code.clone(),
						place: owned_tag(tags, "place"),
						admin_level: owned_tag(tags, "admin_level"),
						boundary: owned_tag(tags, "boundary"),
						name: owned_tag(tags, "name"),
						wikidata: owned_tag(tags, "wikidata"),
						population,
						lat,
						lon,
						bbox_w: bbox[0],
						bbox_s: bbox[1],
						bbox_e: bbox[2],
						bbox_n: bbox[3],
						h3_res9,
						tags_json: tags_json.clone(),
					},
				);
			}

			for (collection, kind_tag) in feature_matches {
				self.writer.push_feature(
					&country_partition,
					FeatureRow {
						collection,
						element_type,
						element_id: source.id,
						geometry_kind,
						country: country_code.clone(),
						name: owned_tag(tags, "name"),
						kind_tag,
						lat,
						lon,
						bbox_w: bbox[0],
						bbox_s: bbox[1],
						bbox_e: bbox[2],
						bbox_n: bbox[3],
						h3_res9,
						tags_json: tags_json.clone(),
					},
				);
			}
		}
	}

	fn emit_road(&self, source: &SourceFeature<'_>, element_type: &'static str, tags_json: &str) {
		let Ok(points) = source.way_lon_lat() else {
			self.skipped_missing_geometry.fetch_add(1, Ordering::Relaxed);
			return;
		};
		if points.len() < 2 {
			self.skipped_missing_geometry.fetch_add(1, Ordering::Relaxed);
			return;
		}
		let start = points[0];
		let end = points[points.len() - 1];
		let (mid, length_m) = geodesic_midpoint_and_length(&points);
		if !mid[0].is_finite() || !mid[1].is_finite() {
			self.skipped_missing_geometry.fetch_add(1, Ordering::Relaxed);
			return;
		}
		let tags = source.tags;
		let Some(highway) = owned_tag(tags, "highway") else {
			return;
		};
		let (country_code, country_partition) = self.resolve_country(mid[0], mid[1], tags);
		let node_ids = source.way_node_ids().map(|ids| ids.to_vec()).unwrap_or_default();
		let h3_res9 = lat_lon_to_h3_res9(mid[1], mid[0]);
		let addr_postcode = owned_tag(tags, "addr:postcode").or_else(|| owned_tag(tags, "postal_code"));

		self.writer.push_road(
			&country_partition,
			RoadRow {
				element_type,
				element_id: source.id,
				country: country_code,
				name: owned_tag(tags, "name"),
				highway,
				ref_tag: owned_tag(tags, "ref"),
				start_lat: start[1],
				start_lon: start[0],
				mid_lat: mid[1],
				mid_lon: mid[0],
				end_lat: end[1],
				end_lon: end[0],
				length_m,
				node_ids,
				h3_res9,
				addr_postcode,
				addr_city: owned_tag(tags, "addr:city"),
				tags_json: tags_json.to_owned(),
			},
		);
	}

	fn resolve_country(&self, lon: f64, lat: f64, tags: &Tags) -> (Option<String>, String) {
		if let Some(code) = self
			.countries
			.as_ref()
			.and_then(|coder| coder.country_code_point(lon, lat))
		{
			let upper = code.to_ascii_uppercase();
			let lower = upper.to_ascii_lowercase();
			return (Some(upper), lower);
		}
		for key in ["addr:country", "ISO3166-1:alpha2", "ISO3166-1"] {
			if let Some(raw) =
				non_empty_tag(tags, key).filter(|raw| raw.len() == 2 && raw.bytes().all(|b| b.is_ascii_alphabetic()))
			{
				let upper = raw.to_ascii_uppercase();
				let lower = upper.to_ascii_lowercase();
				return (Some(upper), lower);
			}
		}
		(None, UNKNOWN_COUNTRY_PARTITION.to_owned())
	}

	/// Number of matched features dropped because of missing way nodes or invalid multipolygon geometry.
	pub fn skipped_missing_geometry(&self) -> u64 {
		self.skipped_missing_geometry.load(Ordering::Relaxed)
	}

	/// Flushes all open partition buffers and returns `(write_summary, skipped_missing_geometry)`.
	pub fn finish(self) -> io::Result<(WriteSummary, u64)> {
		let skipped = self.skipped_missing_geometry.into_inner();
		let summary = self.writer.finish()?;
		Ok((summary, skipped))
	}
}

/// Runs standalone extraction (`hrt extract <input.osm.pbf> <staging-dir>`) and writes `staging-manifest.json`.
pub fn extract_pbf(
	input: &Path,
	borders_path: Option<&Path>,
	countries: Option<Arc<CountryCoder>>,
	config: WriterConfig,
) -> io::Result<StagingManifest> {
	let staging_dir = config.staging_dir.clone();
	let options = ExtractOptionsProvenance {
		flush_rows: config.flush_rows,
		row_group_rows: config.row_group_rows,
		compression: format!("zstd({})", config.zstd_level),
		tiles_output: None,
	};
	let header = header_metadata(input)?;
	let (input_bytes, input_sha256) = sha256_file(input)?;
	let borders = borders_path.map(borders_provenance).transpose()?;

	let state = pass1(input, |_| false)?;
	let extractor = ExtractProfile::new(countries, config)?;
	let counts = pass2(input, &state, |source| extractor.process(source))?;
	let (summary, skipped) = extractor.finish()?;

	let manifest = StagingManifest::build(
		input,
		input_bytes,
		input_sha256,
		header,
		borders,
		options,
		Pass2Summary::from_counts(&counts, skipped),
		summary,
	);
	manifest.write_to(&staging_dir)?;
	Ok(manifest)
}

/// Encodes `(lat, lon)` degrees into an H3 v4 resolution-9 64-bit cell index (0 when coordinates cannot be indexed).
pub fn lat_lon_to_h3_res9(lat: f64, lon: f64) -> u64 {
	LatLng::new(lat, lon)
		.map(|coord| u64::from(coord.to_cell(Resolution::Nine)))
		.unwrap_or(0)
}

/// Returns the halfway point by cumulative geodesic length along `points` and the total geodesic length in meters.
pub fn geodesic_midpoint_and_length(points: &[[f64; 2]]) -> ([f64; 2], f64) {
	if points.is_empty() {
		return ([0.0, 0.0], 0.0);
	}
	if points.len() == 1 {
		return (points[0], 0.0);
	}
	let mut total = 0.0;
	for pair in points.windows(2) {
		total += haversine_meters(pair[0], pair[1]);
	}
	if total == 0.0 {
		return (points[0], 0.0);
	}
	let half = total * 0.5;
	let mut walked = 0.0;
	for pair in points.windows(2) {
		let seg = haversine_meters(pair[0], pair[1]);
		if walked + seg >= half && seg > 0.0 {
			let t = (half - walked) / seg;
			let mid = [
				pair[0][0] + t * (pair[1][0] - pair[0][0]),
				pair[0][1] + t * (pair[1][1] - pair[0][1]),
			];
			return (mid, total);
		}
		walked += seg;
	}
	(points[points.len() - 1], total)
}

/// Great-circle Haversine distance in meters between two `[lon, lat]` degree coordinates.
pub fn haversine_meters(a: [f64; 2], b: [f64; 2]) -> f64 {
	let dlat = (b[1] - a[1]).to_radians();
	let dlon = (b[0] - a[0]).to_radians();
	let lat1 = a[1].to_radians();
	let lat2 = b[1].to_radians();
	let h = (dlat * 0.5).sin().powi(2) + lat1.cos() * lat2.cos() * (dlon * 0.5).sin().powi(2);
	2.0 * EARTH_RADIUS_M * h.min(1.0).sqrt().asin()
}

fn owned_tag(tags: &Tags, key: &str) -> Option<String> {
	non_empty_tag(tags, key).map(str::to_owned)
}

fn element_type_str(kind: ElementKind) -> &'static str {
	match kind {
		ElementKind::Node => "node",
		ElementKind::Way => "way",
		ElementKind::Relation => "relation",
		ElementKind::Other => "other",
	}
}

fn geometry_kind_str(source: &SourceFeature<'_>) -> &'static str {
	if source.is_point() {
		"point"
	} else if source.can_be_polygon() {
		"polygon"
	} else {
		"line"
	}
}

fn parse_population(raw: &str) -> Option<i64> {
	let cleaned: String = raw.chars().filter(|ch| ch.is_ascii_digit()).collect();
	if cleaned.is_empty() {
		return None;
	}
	// Reject strings with alphabetic suffixes or ranges like "1000-2000" or "approx 500".
	if !raw
		.chars()
		.all(|ch| ch.is_ascii_digit() || matches!(ch, ',' | '.' | ' ' | '_'))
	{
		return None;
	}
	cleaned.parse::<i64>().ok()
}

fn serialize_tags_json(tags: &Tags) -> String {
	let mut map = serde_json::Map::with_capacity(tags.0.len());
	for (key, value) in &tags.0 {
		map.insert(key.clone(), serde_json::Value::String(value.clone()));
	}
	serde_json::Value::Object(map).to_string()
}

#[cfg(test)]
mod tests {
	use std::fs::File;

	use arrow_array::{Array, Int64Array, ListArray, StringArray, UInt64Array};
	use geo::{Coord, Geometry, LineString, Point, Polygon};
	use hrt_osm::coords::{world_x, world_y};
	use hrt_osm::NodeStore;
	use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;

	use super::*;
	use crate::extract::rules::{is_address_feature, is_named_road, match_feature_collections, match_poi};
	use crate::extract::schema::ExtractKind;

	fn tags(pairs: &[(&str, &str)]) -> Tags {
		Tags(pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect())
	}

	fn world_point(lon: f64, lat: f64) -> Geometry {
		Geometry::Point(Point::new(world_x(lon), world_y(lat)))
	}

	fn world_line(coords: &[(f64, f64)]) -> Geometry {
		Geometry::LineString(LineString::from(
			coords
				.iter()
				.map(|&(lon, lat)| Coord {
					x: world_x(lon),
					y: world_y(lat),
				})
				.collect::<Vec<_>>(),
		))
	}

	fn world_polygon(coords: &[(f64, f64)]) -> Geometry {
		Geometry::Polygon(Polygon::new(
			LineString::from(
				coords
					.iter()
					.map(|&(lon, lat)| Coord {
						x: world_x(lon),
						y: world_y(lat),
					})
					.collect::<Vec<_>>(),
			),
			vec![],
		))
	}

	fn test_borders() -> Arc<CountryCoder> {
		Arc::new(
			CountryCoder::from_geojson(
				r#"{"type":"FeatureCollection","features":[
					{"type":"Feature","properties":{"iso1A2":"MC"},"geometry":{"type":"MultiPolygon","coordinates":[[[[7.40,43.72],[7.45,43.72],[7.45,43.76],[7.40,43.76],[7.40,43.72]]]]}},
					{"type":"Feature","properties":{"iso1A2":"LU"},"geometry":{"type":"Polygon","coordinates":[[[5.70,49.40],[6.60,49.40],[6.60,50.20],[5.70,50.20],[5.70,49.40]]]}}
				]}"#,
			)
			.unwrap(),
		)
	}

	#[test]
	fn country_coder_point_lookup_matches_multipolygon_and_polygon_borders() {
		let borders = test_borders();
		assert_eq!(borders.country_code_point(7.4246, 43.7384), Some("MC"));
		assert_eq!(borders.country_code_point(6.1319, 49.6116), Some("LU"));
		assert_eq!(borders.country_code_point(0.0, 0.0), None);
	}

	#[test]
	fn rules_classify_addresses_pois_and_feature_collections() {
		assert!(is_address_feature(&tags(&[
			("addr:housenumber", "12"),
			("addr:street", "Rue Grimaldi")
		])));
		assert!(is_address_feature(&tags(&[
			("addr:housenumber", "12"),
			("building", "yes")
		])));
		assert!(is_address_feature(&tags(&[("addr:interpolation", "even")])));
		assert!(!is_address_feature(&tags(&[("addr:street", "Rue Grimaldi")])));

		assert_eq!(
			match_poi(&tags(&[("man_made", "mast"), ("tower:type", "communication")])),
			Some(("telecom_tower".to_owned(), "man_made=mast".to_owned()))
		);
		assert_eq!(
			match_poi(&tags(&[("railway", "station"), ("station", "subway")])),
			Some(("subway_station".to_owned(), "railway=station".to_owned()))
		);
		assert_eq!(
			match_poi(&tags(&[("amenity", "bench")])),
			None,
			"unnamed street furniture must not flood kind=poi"
		);
		assert_eq!(
			match_poi(&tags(&[("amenity", "pharmacy")])),
			Some(("amenity:pharmacy".to_owned(), "amenity=pharmacy".to_owned()))
		);

		let collections = match_feature_collections(&tags(&[
			("power", "substation"),
			("telecom", "data_center"),
			("man_made", "pipeline"),
		]));
		assert_eq!(
			collections,
			vec![
				("power", "power=substation".to_owned()),
				("telecom", "telecom=data_center".to_owned()),
				("pipeline", "man_made=pipeline".to_owned()),
			]
		);
	}

	#[test]
	fn h3_res9_matches_reference_san_francisco_cell() {
		// Matches `@sister.software/h3` `latLngToCell(37.7749, -122.4194, 9)`.
		let cell = lat_lon_to_h3_res9(37.7749, -122.4194);
		assert_eq!(format!("{cell:x}"), "89283082803ffff");
	}

	#[test]
	fn geodesic_midpoint_and_length_computes_halfway_point() {
		let (mid, length_m) = geodesic_midpoint_and_length(&[[0.0, 0.0], [0.0, 1.0]]);
		assert!((mid[0] - 0.0).abs() < 1e-6);
		assert!((mid[1] - 0.5).abs() < 1e-6);
		assert!((length_m - 111_195.0).abs() < 200.0);
	}

	#[test]
	fn extract_profile_writes_partitioned_zstd_parquet_for_all_five_kinds() {
		let dir = tempfile::tempdir().unwrap();
		let mut config = WriterConfig::new(dir.path().to_path_buf());
		config.flush_rows = 2;
		config.row_group_rows = 2;

		let borders = test_borders();
		let extractor = ExtractProfile::new(Some(borders), config).unwrap();
		let empty_nodes = NodeStore::default();

		// 1. Address + POI + Feature cross-tagged node in Monaco.
		let t1 = tags(&[
			("addr:housenumber", "10"),
			("addr:street", "Avenue d'Ostende"),
			("addr:postcode", "98000"),
			("telecom", "data_center"),
			("name", "Monaco Telecom DC"),
		]);
		let f1 = SourceFeature::fixed(
			101,
			ElementKind::Node,
			("osm", ""),
			&t1,
			world_point(7.4246, 43.7384),
			&empty_nodes,
		);
		extractor.process(&f1);

		// 2. Second address building in Monaco (triggers flush_rows = 2).
		let t2 = tags(&[("addr:housenumber", "12"), ("building", "yes")]);
		let f2 = SourceFeature::fixed(
			102,
			ElementKind::Way,
			("osm", ""),
			&t2,
			world_polygon(&[
				(7.420, 43.735),
				(7.422, 43.735),
				(7.422, 43.737),
				(7.420, 43.737),
				(7.420, 43.735),
			]),
			&empty_nodes,
		);
		extractor.process(&f2);

		// 3. Third address in Monaco (creates part-00001.parquet).
		let t3 = tags(&[("addr:housenumber", "14"), ("addr:street", "Rue Grimaldi")]);
		let f3 = SourceFeature::fixed(
			103,
			ElementKind::Node,
			("osm", ""),
			&t3,
			world_point(7.421, 43.734),
			&empty_nodes,
		);
		extractor.process(&f3);

		// 4. Named road in Luxembourg.
		let t4 = tags(&[("highway", "residential"), ("name", "Rue Notre-Dame")]);
		let f4 = SourceFeature::fixed(
			201,
			ElementKind::Way,
			("osm", ""),
			&t4,
			world_line(&[(6.130, 49.610), (6.134, 49.612)]),
			&empty_nodes,
		);
		assert!(is_named_road(&f4));
		extractor.process(&f4);

		// 5. Place in Luxembourg.
		let t5 = tags(&[
			("place", "city"),
			("name", "Luxembourg"),
			("population", "134,697"),
			("wikidata", "Q1842"),
		]);
		let f5 = SourceFeature::fixed(
			301,
			ElementKind::Node,
			("osm", ""),
			&t5,
			world_point(6.1319, 49.6116),
			&empty_nodes,
		);
		extractor.process(&f5);

		// 6. Offshore address with addr:country fallback.
		let t6 = tags(&[("addr:housenumber", "1"), ("addr:country", "fr")]);
		let f6 = SourceFeature::fixed(
			401,
			ElementKind::Node,
			("osm", ""),
			&t6,
			world_point(0.0, 0.0),
			&empty_nodes,
		);
		extractor.process(&f6);

		let (summary, skipped) = extractor.finish().unwrap();
		assert_eq!(skipped, 0);
		assert_eq!(summary.by_kind["address"].rows, 4);
		assert_eq!(summary.by_kind["address"].files, 3); // 2 parts for mc + 1 part for fr
		assert_eq!(summary.by_kind["road"].rows, 1);
		assert_eq!(summary.by_kind["poi"].rows, 1);
		assert_eq!(summary.by_kind["place"].rows, 1);
		assert_eq!(summary.by_kind["feature"].rows, 1);

		// Verify Parquet files exist and round-trip cleanly with expected schema and values.
		let mc_addr_part0 = dir.path().join("kind=address/country=mc/part-00000.parquet");
		let mc_addr_part1 = dir.path().join("kind=address/country=mc/part-00001.parquet");
		assert!(mc_addr_part0.exists());
		assert!(mc_addr_part1.exists());

		let reader = ParquetRecordBatchReaderBuilder::try_new(File::open(&mc_addr_part0).unwrap())
			.unwrap()
			.build()
			.unwrap();
		let batches: Vec<_> = reader.collect::<Result<_, _>>().unwrap();
		assert_eq!(batches.len(), 1);
		let batch = &batches[0];
		assert_eq!(batch.schema(), ExtractKind::Address.schema());
		assert_eq!(batch.num_rows(), 2);
		let ids = batch
			.column_by_name("element_id")
			.unwrap()
			.as_any()
			.downcast_ref::<Int64Array>()
			.unwrap();
		assert_eq!(ids.value(0), 101);
		assert_eq!(ids.value(1), 102);
		let h3 = batch
			.column_by_name("h3_res9")
			.unwrap()
			.as_any()
			.downcast_ref::<UInt64Array>()
			.unwrap();
		assert_ne!(h3.value(0), 0);

		// Verify road Parquet schema including List<Int64> node_ids.
		let lu_road = dir.path().join("kind=road/country=lu/part-00000.parquet");
		let road_batches: Vec<_> = ParquetRecordBatchReaderBuilder::try_new(File::open(&lu_road).unwrap())
			.unwrap()
			.build()
			.unwrap()
			.collect::<Result<_, _>>()
			.unwrap();
		assert_eq!(road_batches[0].schema(), ExtractKind::Road.schema());
		let road_names = road_batches[0]
			.column_by_name("name")
			.unwrap()
			.as_any()
			.downcast_ref::<StringArray>()
			.unwrap();
		assert_eq!(road_names.value(0), "Rue Notre-Dame");
		let node_lists = road_batches[0]
			.column_by_name("node_ids")
			.unwrap()
			.as_any()
			.downcast_ref::<ListArray>()
			.unwrap();
		assert_eq!(node_lists.len(), 1);

		// Verify place population parsing.
		let lu_place = dir.path().join("kind=place/country=lu/part-00000.parquet");
		let place_batches: Vec<_> = ParquetRecordBatchReaderBuilder::try_new(File::open(&lu_place).unwrap())
			.unwrap()
			.build()
			.unwrap()
			.collect::<Result<_, _>>()
			.unwrap();
		let pop = place_batches[0]
			.column_by_name("population")
			.unwrap()
			.as_any()
			.downcast_ref::<Int64Array>()
			.unwrap();
		assert_eq!(pop.value(0), 134_697);

		// Verify staging-manifest.json serialization and provenance fields.
		let manifest = StagingManifest::build(
			Path::new("/tmp/sample.osm.pbf"),
			1234,
			"deadbeef".to_owned(),
			Some(hrt_osm::HeaderMetadata {
				bounds: Some([7.4, 43.7, 7.5, 43.8]),
				osmosis_replication_timestamp: Some(1_733_270_400),
				osmosis_replication_sequence_number: Some(42),
				osmosis_replication_base_url: None,
				writing_program: Some("osmium/1.16".to_owned()),
				source: None,
			}),
			None,
			ExtractOptionsProvenance {
				flush_rows: 2,
				row_group_rows: 2,
				compression: "zstd(3)".to_owned(),
				tiles_output: None,
			},
			Pass2Summary {
				tagged_nodes: 4,
				ways: 2,
				multipolygons: 0,
				skipped_missing_geometry: 0,
			},
			summary,
		);
		manifest.write_to(dir.path()).unwrap();
		let manifest_json: serde_json::Value =
			serde_json::from_str(&std::fs::read_to_string(dir.path().join("staging-manifest.json")).unwrap()).unwrap();
		assert_eq!(manifest_json["schema_version"], 1);
		assert_eq!(manifest_json["input"]["filename"], "sample.osm.pbf");
		assert_eq!(manifest_json["input"]["sha256"], "deadbeef");
		assert_eq!(
			manifest_json["input"]["pbf_header"]["snapshot_date"],
			"2024-12-04T00:00:00Z"
		);
		assert_eq!(manifest_json["by_kind"]["address"]["rows"], 4);
		assert_eq!(manifest_json["by_country"]["mc"]["by_kind"]["address"]["rows"], 3);
	}

	#[test]
	fn writer_evicts_largest_partition_at_global_memory_cap() {
		let dir = tempfile::tempdir().unwrap();
		let mut config = WriterConfig::new(dir.path().to_path_buf());
		config.flush_rows = 100;
		config.max_buffered_rows = 3;
		let writer = PartitionedWriter::new(config).unwrap();
		for i in 0..5 {
			writer.push_address(
				if i < 4 { "mc" } else { "lu" },
				AddressRow {
					element_type: "node",
					element_id: i,
					geometry_kind: "point",
					country: Some(if i < 4 { "MC" } else { "LU" }.to_owned()),
					lat: 43.73,
					lon: 7.42,
					h3_res9: 1,
					housenumber: Some(i.to_string()),
					housename: None,
					street: None,
					place: None,
					unit: None,
					flats: None,
					postcode: None,
					city: None,
					suburb: None,
					subdistrict: None,
					district: None,
					province: None,
					state: None,
					country_tag: None,
					interpolation: None,
					name: None,
					is_building: false,
					tags_json: "{}".to_owned(),
				},
			);
		}
		let summary = writer.finish().unwrap();
		assert_eq!(summary.totals.rows, 5);
		assert!(summary.by_kind["address"].files >= 3);
	}
}
