// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Typed row structs, Arrow schemas, and RecordBatch builders for the five staging feature kinds.

use std::sync::{Arc, LazyLock};

use arrow_array::builder::{BooleanBuilder, Float64Builder, Int64Builder, ListBuilder, StringBuilder, UInt64Builder};
use arrow_array::{ArrayRef, RecordBatch};
use arrow_schema::{DataType, Field, Schema, SchemaRef};
use serde::Serialize;

/// The five partitioned staging datasets produced by `hrt extract`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ExtractKind {
	Address,
	Road,
	Poi,
	Place,
	Feature,
}

impl ExtractKind {
	pub const ALL: [ExtractKind; 5] = [
		ExtractKind::Address,
		ExtractKind::Road,
		ExtractKind::Poi,
		ExtractKind::Place,
		ExtractKind::Feature,
	];

	pub fn as_str(self) -> &'static str {
		match self {
			ExtractKind::Address => "address",
			ExtractKind::Road => "road",
			ExtractKind::Poi => "poi",
			ExtractKind::Place => "place",
			ExtractKind::Feature => "feature",
		}
	}

	pub fn schema(self) -> SchemaRef {
		match self {
			ExtractKind::Address => ADDRESS_SCHEMA.clone(),
			ExtractKind::Road => ROAD_SCHEMA.clone(),
			ExtractKind::Poi => POI_SCHEMA.clone(),
			ExtractKind::Place => PLACE_SCHEMA.clone(),
			ExtractKind::Feature => FEATURE_SCHEMA.clone(),
		}
	}
}

/// One extracted row in `kind=address`.
#[derive(Clone, Debug)]
pub struct AddressRow {
	pub element_type: &'static str,
	pub element_id: i64,
	pub geometry_kind: &'static str,
	pub country: Option<String>,
	pub lat: f64,
	pub lon: f64,
	pub h3_res9: u64,
	pub housenumber: Option<String>,
	pub housename: Option<String>,
	pub street: Option<String>,
	pub place: Option<String>,
	pub unit: Option<String>,
	pub flats: Option<String>,
	pub postcode: Option<String>,
	pub city: Option<String>,
	pub suburb: Option<String>,
	pub subdistrict: Option<String>,
	pub district: Option<String>,
	pub province: Option<String>,
	pub state: Option<String>,
	pub country_tag: Option<String>,
	pub interpolation: Option<String>,
	pub name: Option<String>,
	pub is_building: bool,
	pub tags_json: String,
}

/// One extracted row in `kind=road`.
#[derive(Clone, Debug)]
pub struct RoadRow {
	pub element_type: &'static str,
	pub element_id: i64,
	pub country: Option<String>,
	pub name: Option<String>,
	pub highway: String,
	pub ref_tag: Option<String>,
	pub start_lat: f64,
	pub start_lon: f64,
	pub mid_lat: f64,
	pub mid_lon: f64,
	pub end_lat: f64,
	pub end_lon: f64,
	pub length_m: f64,
	pub node_ids: Vec<i64>,
	pub h3_res9: u64,
	pub addr_postcode: Option<String>,
	pub addr_city: Option<String>,
	pub tags_json: String,
}

/// One extracted row in `kind=poi`.
#[derive(Clone, Debug)]
pub struct PoiRow {
	pub element_type: &'static str,
	pub element_id: i64,
	pub country: Option<String>,
	pub name: Option<String>,
	pub category: String,
	pub primary_tag: String,
	pub wikidata: Option<String>,
	pub brand_wikidata: Option<String>,
	pub lat: f64,
	pub lon: f64,
	pub h3_res9: u64,
	pub addr_housenumber: Option<String>,
	pub addr_street: Option<String>,
	pub addr_postcode: Option<String>,
	pub addr_city: Option<String>,
	pub tags_json: String,
}

/// One extracted row in `kind=place`.
#[derive(Clone, Debug)]
pub struct PlaceRow {
	pub element_type: &'static str,
	pub element_id: i64,
	pub country: Option<String>,
	pub place: Option<String>,
	pub admin_level: Option<String>,
	pub boundary: Option<String>,
	pub name: Option<String>,
	pub wikidata: Option<String>,
	pub population: Option<i64>,
	pub lat: f64,
	pub lon: f64,
	pub bbox_w: f64,
	pub bbox_s: f64,
	pub bbox_e: f64,
	pub bbox_n: f64,
	pub h3_res9: u64,
	pub tags_json: String,
}

/// One extracted row in `kind=feature`.
#[derive(Clone, Debug)]
pub struct FeatureRow {
	pub collection: &'static str,
	pub element_type: &'static str,
	pub element_id: i64,
	pub geometry_kind: &'static str,
	pub country: Option<String>,
	pub name: Option<String>,
	pub kind_tag: String,
	pub lat: f64,
	pub lon: f64,
	pub bbox_w: f64,
	pub bbox_s: f64,
	pub bbox_e: f64,
	pub bbox_n: f64,
	pub h3_res9: u64,
	pub tags_json: String,
}

static ADDRESS_SCHEMA: LazyLock<SchemaRef> = LazyLock::new(|| {
	Arc::new(Schema::new(vec![
		Field::new("element_type", DataType::Utf8, false),
		Field::new("element_id", DataType::Int64, false),
		Field::new("geometry_kind", DataType::Utf8, false),
		Field::new("country", DataType::Utf8, true),
		Field::new("lat", DataType::Float64, false),
		Field::new("lon", DataType::Float64, false),
		Field::new("h3_res9", DataType::UInt64, false),
		Field::new("housenumber", DataType::Utf8, true),
		Field::new("housename", DataType::Utf8, true),
		Field::new("street", DataType::Utf8, true),
		Field::new("place", DataType::Utf8, true),
		Field::new("unit", DataType::Utf8, true),
		Field::new("flats", DataType::Utf8, true),
		Field::new("postcode", DataType::Utf8, true),
		Field::new("city", DataType::Utf8, true),
		Field::new("suburb", DataType::Utf8, true),
		Field::new("subdistrict", DataType::Utf8, true),
		Field::new("district", DataType::Utf8, true),
		Field::new("province", DataType::Utf8, true),
		Field::new("state", DataType::Utf8, true),
		Field::new("country_tag", DataType::Utf8, true),
		Field::new("interpolation", DataType::Utf8, true),
		Field::new("name", DataType::Utf8, true),
		Field::new("is_building", DataType::Boolean, false),
		Field::new("tags_json", DataType::Utf8, false),
	]))
});

static ROAD_SCHEMA: LazyLock<SchemaRef> = LazyLock::new(|| {
	let node_item = Arc::new(Field::new("item", DataType::Int64, false));
	Arc::new(Schema::new(vec![
		Field::new("element_type", DataType::Utf8, false),
		Field::new("element_id", DataType::Int64, false),
		Field::new("country", DataType::Utf8, true),
		Field::new("name", DataType::Utf8, true),
		Field::new("highway", DataType::Utf8, false),
		Field::new("ref_tag", DataType::Utf8, true),
		Field::new("start_lat", DataType::Float64, false),
		Field::new("start_lon", DataType::Float64, false),
		Field::new("mid_lat", DataType::Float64, false),
		Field::new("mid_lon", DataType::Float64, false),
		Field::new("end_lat", DataType::Float64, false),
		Field::new("end_lon", DataType::Float64, false),
		Field::new("length_m", DataType::Float64, false),
		Field::new("node_ids", DataType::List(node_item), false),
		Field::new("h3_res9", DataType::UInt64, false),
		Field::new("addr_postcode", DataType::Utf8, true),
		Field::new("addr_city", DataType::Utf8, true),
		Field::new("tags_json", DataType::Utf8, false),
	]))
});

static POI_SCHEMA: LazyLock<SchemaRef> = LazyLock::new(|| {
	Arc::new(Schema::new(vec![
		Field::new("element_type", DataType::Utf8, false),
		Field::new("element_id", DataType::Int64, false),
		Field::new("country", DataType::Utf8, true),
		Field::new("name", DataType::Utf8, true),
		Field::new("category", DataType::Utf8, false),
		Field::new("primary_tag", DataType::Utf8, false),
		Field::new("wikidata", DataType::Utf8, true),
		Field::new("brand_wikidata", DataType::Utf8, true),
		Field::new("lat", DataType::Float64, false),
		Field::new("lon", DataType::Float64, false),
		Field::new("h3_res9", DataType::UInt64, false),
		Field::new("addr_housenumber", DataType::Utf8, true),
		Field::new("addr_street", DataType::Utf8, true),
		Field::new("addr_postcode", DataType::Utf8, true),
		Field::new("addr_city", DataType::Utf8, true),
		Field::new("tags_json", DataType::Utf8, false),
	]))
});

static PLACE_SCHEMA: LazyLock<SchemaRef> = LazyLock::new(|| {
	Arc::new(Schema::new(vec![
		Field::new("element_type", DataType::Utf8, false),
		Field::new("element_id", DataType::Int64, false),
		Field::new("country", DataType::Utf8, true),
		Field::new("place", DataType::Utf8, true),
		Field::new("admin_level", DataType::Utf8, true),
		Field::new("boundary", DataType::Utf8, true),
		Field::new("name", DataType::Utf8, true),
		Field::new("wikidata", DataType::Utf8, true),
		Field::new("population", DataType::Int64, true),
		Field::new("lat", DataType::Float64, false),
		Field::new("lon", DataType::Float64, false),
		Field::new("bbox_w", DataType::Float64, false),
		Field::new("bbox_s", DataType::Float64, false),
		Field::new("bbox_e", DataType::Float64, false),
		Field::new("bbox_n", DataType::Float64, false),
		Field::new("h3_res9", DataType::UInt64, false),
		Field::new("tags_json", DataType::Utf8, false),
	]))
});

static FEATURE_SCHEMA: LazyLock<SchemaRef> = LazyLock::new(|| {
	Arc::new(Schema::new(vec![
		Field::new("collection", DataType::Utf8, false),
		Field::new("element_type", DataType::Utf8, false),
		Field::new("element_id", DataType::Int64, false),
		Field::new("geometry_kind", DataType::Utf8, false),
		Field::new("country", DataType::Utf8, true),
		Field::new("name", DataType::Utf8, true),
		Field::new("kind_tag", DataType::Utf8, false),
		Field::new("lat", DataType::Float64, false),
		Field::new("lon", DataType::Float64, false),
		Field::new("bbox_w", DataType::Float64, false),
		Field::new("bbox_s", DataType::Float64, false),
		Field::new("bbox_e", DataType::Float64, false),
		Field::new("bbox_n", DataType::Float64, false),
		Field::new("h3_res9", DataType::UInt64, false),
		Field::new("tags_json", DataType::Utf8, false),
	]))
});

pub fn build_address_batch(rows: &[AddressRow]) -> Result<RecordBatch, arrow_schema::ArrowError> {
	let n = rows.len();
	let mut element_type = StringBuilder::with_capacity(n, n * 8);
	let mut element_id = Int64Builder::with_capacity(n);
	let mut geometry_kind = StringBuilder::with_capacity(n, n * 8);
	let mut country = StringBuilder::with_capacity(n, n * 2);
	let mut lat = Float64Builder::with_capacity(n);
	let mut lon = Float64Builder::with_capacity(n);
	let mut h3_res9 = UInt64Builder::with_capacity(n);
	let mut housenumber = StringBuilder::with_capacity(n, n * 6);
	let mut housename = StringBuilder::with_capacity(n, n * 4);
	let mut street = StringBuilder::with_capacity(n, n * 16);
	let mut place = StringBuilder::with_capacity(n, n * 4);
	let mut unit = StringBuilder::with_capacity(n, n * 4);
	let mut flats = StringBuilder::with_capacity(n, n * 4);
	let mut postcode = StringBuilder::with_capacity(n, n * 8);
	let mut city = StringBuilder::with_capacity(n, n * 12);
	let mut suburb = StringBuilder::with_capacity(n, n * 4);
	let mut subdistrict = StringBuilder::with_capacity(n, n * 4);
	let mut district = StringBuilder::with_capacity(n, n * 4);
	let mut province = StringBuilder::with_capacity(n, n * 4);
	let mut state = StringBuilder::with_capacity(n, n * 4);
	let mut country_tag = StringBuilder::with_capacity(n, n * 2);
	let mut interpolation = StringBuilder::with_capacity(n, n * 2);
	let mut name = StringBuilder::with_capacity(n, n * 8);
	let mut is_building = BooleanBuilder::with_capacity(n);
	let mut tags_json = StringBuilder::with_capacity(n, n * 64);

	for row in rows {
		element_type.append_value(row.element_type);
		element_id.append_value(row.element_id);
		geometry_kind.append_value(row.geometry_kind);
		country.append_option(row.country.as_deref());
		lat.append_value(row.lat);
		lon.append_value(row.lon);
		h3_res9.append_value(row.h3_res9);
		housenumber.append_option(row.housenumber.as_deref());
		housename.append_option(row.housename.as_deref());
		street.append_option(row.street.as_deref());
		place.append_option(row.place.as_deref());
		unit.append_option(row.unit.as_deref());
		flats.append_option(row.flats.as_deref());
		postcode.append_option(row.postcode.as_deref());
		city.append_option(row.city.as_deref());
		suburb.append_option(row.suburb.as_deref());
		subdistrict.append_option(row.subdistrict.as_deref());
		district.append_option(row.district.as_deref());
		province.append_option(row.province.as_deref());
		state.append_option(row.state.as_deref());
		country_tag.append_option(row.country_tag.as_deref());
		interpolation.append_option(row.interpolation.as_deref());
		name.append_option(row.name.as_deref());
		is_building.append_value(row.is_building);
		tags_json.append_value(&row.tags_json);
	}

	let columns: Vec<ArrayRef> = vec![
		Arc::new(element_type.finish()),
		Arc::new(element_id.finish()),
		Arc::new(geometry_kind.finish()),
		Arc::new(country.finish()),
		Arc::new(lat.finish()),
		Arc::new(lon.finish()),
		Arc::new(h3_res9.finish()),
		Arc::new(housenumber.finish()),
		Arc::new(housename.finish()),
		Arc::new(street.finish()),
		Arc::new(place.finish()),
		Arc::new(unit.finish()),
		Arc::new(flats.finish()),
		Arc::new(postcode.finish()),
		Arc::new(city.finish()),
		Arc::new(suburb.finish()),
		Arc::new(subdistrict.finish()),
		Arc::new(district.finish()),
		Arc::new(province.finish()),
		Arc::new(state.finish()),
		Arc::new(country_tag.finish()),
		Arc::new(interpolation.finish()),
		Arc::new(name.finish()),
		Arc::new(is_building.finish()),
		Arc::new(tags_json.finish()),
	];
	RecordBatch::try_new(ADDRESS_SCHEMA.clone(), columns)
}

pub fn build_road_batch(rows: &[RoadRow]) -> Result<RecordBatch, arrow_schema::ArrowError> {
	let n = rows.len();
	let mut element_type = StringBuilder::with_capacity(n, n * 4);
	let mut element_id = Int64Builder::with_capacity(n);
	let mut country = StringBuilder::with_capacity(n, n * 2);
	let mut name = StringBuilder::with_capacity(n, n * 16);
	let mut highway = StringBuilder::with_capacity(n, n * 12);
	let mut ref_tag = StringBuilder::with_capacity(n, n * 8);
	let mut start_lat = Float64Builder::with_capacity(n);
	let mut start_lon = Float64Builder::with_capacity(n);
	let mut mid_lat = Float64Builder::with_capacity(n);
	let mut mid_lon = Float64Builder::with_capacity(n);
	let mut end_lat = Float64Builder::with_capacity(n);
	let mut end_lon = Float64Builder::with_capacity(n);
	let mut length_m = Float64Builder::with_capacity(n);
	let mut node_ids = ListBuilder::new(Int64Builder::new()).with_field(Field::new("item", DataType::Int64, false));
	let mut h3_res9 = UInt64Builder::with_capacity(n);
	let mut addr_postcode = StringBuilder::with_capacity(n, n * 4);
	let mut addr_city = StringBuilder::with_capacity(n, n * 4);
	let mut tags_json = StringBuilder::with_capacity(n, n * 64);

	for row in rows {
		element_type.append_value(row.element_type);
		element_id.append_value(row.element_id);
		country.append_option(row.country.as_deref());
		name.append_option(row.name.as_deref());
		highway.append_value(&row.highway);
		ref_tag.append_option(row.ref_tag.as_deref());
		start_lat.append_value(row.start_lat);
		start_lon.append_value(row.start_lon);
		mid_lat.append_value(row.mid_lat);
		mid_lon.append_value(row.mid_lon);
		end_lat.append_value(row.end_lat);
		end_lon.append_value(row.end_lon);
		length_m.append_value(row.length_m);
		for &node_id in &row.node_ids {
			node_ids.values().append_value(node_id);
		}
		node_ids.append(true);
		h3_res9.append_value(row.h3_res9);
		addr_postcode.append_option(row.addr_postcode.as_deref());
		addr_city.append_option(row.addr_city.as_deref());
		tags_json.append_value(&row.tags_json);
	}

	let columns: Vec<ArrayRef> = vec![
		Arc::new(element_type.finish()),
		Arc::new(element_id.finish()),
		Arc::new(country.finish()),
		Arc::new(name.finish()),
		Arc::new(highway.finish()),
		Arc::new(ref_tag.finish()),
		Arc::new(start_lat.finish()),
		Arc::new(start_lon.finish()),
		Arc::new(mid_lat.finish()),
		Arc::new(mid_lon.finish()),
		Arc::new(end_lat.finish()),
		Arc::new(end_lon.finish()),
		Arc::new(length_m.finish()),
		Arc::new(node_ids.finish()),
		Arc::new(h3_res9.finish()),
		Arc::new(addr_postcode.finish()),
		Arc::new(addr_city.finish()),
		Arc::new(tags_json.finish()),
	];
	RecordBatch::try_new(ROAD_SCHEMA.clone(), columns)
}

pub fn build_poi_batch(rows: &[PoiRow]) -> Result<RecordBatch, arrow_schema::ArrowError> {
	let n = rows.len();
	let mut element_type = StringBuilder::with_capacity(n, n * 8);
	let mut element_id = Int64Builder::with_capacity(n);
	let mut country = StringBuilder::with_capacity(n, n * 2);
	let mut name = StringBuilder::with_capacity(n, n * 16);
	let mut category = StringBuilder::with_capacity(n, n * 16);
	let mut primary_tag = StringBuilder::with_capacity(n, n * 16);
	let mut wikidata = StringBuilder::with_capacity(n, n * 8);
	let mut brand_wikidata = StringBuilder::with_capacity(n, n * 8);
	let mut lat = Float64Builder::with_capacity(n);
	let mut lon = Float64Builder::with_capacity(n);
	let mut h3_res9 = UInt64Builder::with_capacity(n);
	let mut addr_housenumber = StringBuilder::with_capacity(n, n * 4);
	let mut addr_street = StringBuilder::with_capacity(n, n * 12);
	let mut addr_postcode = StringBuilder::with_capacity(n, n * 8);
	let mut addr_city = StringBuilder::with_capacity(n, n * 10);
	let mut tags_json = StringBuilder::with_capacity(n, n * 64);

	for row in rows {
		element_type.append_value(row.element_type);
		element_id.append_value(row.element_id);
		country.append_option(row.country.as_deref());
		name.append_option(row.name.as_deref());
		category.append_value(&row.category);
		primary_tag.append_value(&row.primary_tag);
		wikidata.append_option(row.wikidata.as_deref());
		brand_wikidata.append_option(row.brand_wikidata.as_deref());
		lat.append_value(row.lat);
		lon.append_value(row.lon);
		h3_res9.append_value(row.h3_res9);
		addr_housenumber.append_option(row.addr_housenumber.as_deref());
		addr_street.append_option(row.addr_street.as_deref());
		addr_postcode.append_option(row.addr_postcode.as_deref());
		addr_city.append_option(row.addr_city.as_deref());
		tags_json.append_value(&row.tags_json);
	}

	let columns: Vec<ArrayRef> = vec![
		Arc::new(element_type.finish()),
		Arc::new(element_id.finish()),
		Arc::new(country.finish()),
		Arc::new(name.finish()),
		Arc::new(category.finish()),
		Arc::new(primary_tag.finish()),
		Arc::new(wikidata.finish()),
		Arc::new(brand_wikidata.finish()),
		Arc::new(lat.finish()),
		Arc::new(lon.finish()),
		Arc::new(h3_res9.finish()),
		Arc::new(addr_housenumber.finish()),
		Arc::new(addr_street.finish()),
		Arc::new(addr_postcode.finish()),
		Arc::new(addr_city.finish()),
		Arc::new(tags_json.finish()),
	];
	RecordBatch::try_new(POI_SCHEMA.clone(), columns)
}

pub fn build_place_batch(rows: &[PlaceRow]) -> Result<RecordBatch, arrow_schema::ArrowError> {
	let n = rows.len();
	let mut element_type = StringBuilder::with_capacity(n, n * 8);
	let mut element_id = Int64Builder::with_capacity(n);
	let mut country = StringBuilder::with_capacity(n, n * 2);
	let mut place = StringBuilder::with_capacity(n, n * 12);
	let mut admin_level = StringBuilder::with_capacity(n, n * 4);
	let mut boundary = StringBuilder::with_capacity(n, n * 12);
	let mut name = StringBuilder::with_capacity(n, n * 16);
	let mut wikidata = StringBuilder::with_capacity(n, n * 8);
	let mut population = Int64Builder::with_capacity(n);
	let mut lat = Float64Builder::with_capacity(n);
	let mut lon = Float64Builder::with_capacity(n);
	let mut bbox_w = Float64Builder::with_capacity(n);
	let mut bbox_s = Float64Builder::with_capacity(n);
	let mut bbox_e = Float64Builder::with_capacity(n);
	let mut bbox_n = Float64Builder::with_capacity(n);
	let mut h3_res9 = UInt64Builder::with_capacity(n);
	let mut tags_json = StringBuilder::with_capacity(n, n * 64);

	for row in rows {
		element_type.append_value(row.element_type);
		element_id.append_value(row.element_id);
		country.append_option(row.country.as_deref());
		place.append_option(row.place.as_deref());
		admin_level.append_option(row.admin_level.as_deref());
		boundary.append_option(row.boundary.as_deref());
		name.append_option(row.name.as_deref());
		wikidata.append_option(row.wikidata.as_deref());
		population.append_option(row.population);
		lat.append_value(row.lat);
		lon.append_value(row.lon);
		bbox_w.append_value(row.bbox_w);
		bbox_s.append_value(row.bbox_s);
		bbox_e.append_value(row.bbox_e);
		bbox_n.append_value(row.bbox_n);
		h3_res9.append_value(row.h3_res9);
		tags_json.append_value(&row.tags_json);
	}

	let columns: Vec<ArrayRef> = vec![
		Arc::new(element_type.finish()),
		Arc::new(element_id.finish()),
		Arc::new(country.finish()),
		Arc::new(place.finish()),
		Arc::new(admin_level.finish()),
		Arc::new(boundary.finish()),
		Arc::new(name.finish()),
		Arc::new(wikidata.finish()),
		Arc::new(population.finish()),
		Arc::new(lat.finish()),
		Arc::new(lon.finish()),
		Arc::new(bbox_w.finish()),
		Arc::new(bbox_s.finish()),
		Arc::new(bbox_e.finish()),
		Arc::new(bbox_n.finish()),
		Arc::new(h3_res9.finish()),
		Arc::new(tags_json.finish()),
	];
	RecordBatch::try_new(PLACE_SCHEMA.clone(), columns)
}

pub fn build_feature_batch(rows: &[FeatureRow]) -> Result<RecordBatch, arrow_schema::ArrowError> {
	let n = rows.len();
	let mut collection = StringBuilder::with_capacity(n, n * 8);
	let mut element_type = StringBuilder::with_capacity(n, n * 8);
	let mut element_id = Int64Builder::with_capacity(n);
	let mut geometry_kind = StringBuilder::with_capacity(n, n * 8);
	let mut country = StringBuilder::with_capacity(n, n * 2);
	let mut name = StringBuilder::with_capacity(n, n * 16);
	let mut kind_tag = StringBuilder::with_capacity(n, n * 16);
	let mut lat = Float64Builder::with_capacity(n);
	let mut lon = Float64Builder::with_capacity(n);
	let mut bbox_w = Float64Builder::with_capacity(n);
	let mut bbox_s = Float64Builder::with_capacity(n);
	let mut bbox_e = Float64Builder::with_capacity(n);
	let mut bbox_n = Float64Builder::with_capacity(n);
	let mut h3_res9 = UInt64Builder::with_capacity(n);
	let mut tags_json = StringBuilder::with_capacity(n, n * 64);

	for row in rows {
		collection.append_value(row.collection);
		element_type.append_value(row.element_type);
		element_id.append_value(row.element_id);
		geometry_kind.append_value(row.geometry_kind);
		country.append_option(row.country.as_deref());
		name.append_option(row.name.as_deref());
		kind_tag.append_value(&row.kind_tag);
		lat.append_value(row.lat);
		lon.append_value(row.lon);
		bbox_w.append_value(row.bbox_w);
		bbox_s.append_value(row.bbox_s);
		bbox_e.append_value(row.bbox_e);
		bbox_n.append_value(row.bbox_n);
		h3_res9.append_value(row.h3_res9);
		tags_json.append_value(&row.tags_json);
	}

	let columns: Vec<ArrayRef> = vec![
		Arc::new(collection.finish()),
		Arc::new(element_type.finish()),
		Arc::new(element_id.finish()),
		Arc::new(geometry_kind.finish()),
		Arc::new(country.finish()),
		Arc::new(name.finish()),
		Arc::new(kind_tag.finish()),
		Arc::new(lat.finish()),
		Arc::new(lon.finish()),
		Arc::new(bbox_w.finish()),
		Arc::new(bbox_s.finish()),
		Arc::new(bbox_e.finish()),
		Arc::new(bbox_n.finish()),
		Arc::new(h3_res9.finish()),
		Arc::new(tags_json.finish()),
	];
	RecordBatch::try_new(FEATURE_SCHEMA.clone(), columns)
}
