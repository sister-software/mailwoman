// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `hrt geojson`: tiles a GeoJSON `FeatureCollection` directly into a PMTiles v3 archive without `tippecanoe`.
//!
//! Supports `Polygon`, `MultiPolygon`, `LineString`, `MultiLineString`, and `Point` geometries, preserving typed JSON
//! properties (`String`, `Number` as int or double, `Boolean`) and writing PMTiles v3 vector-layer metadata.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, BufReader};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use hrt_e::Value;
use hrt_osm::coords::{world_x, world_y};
use hrt_profile::{Attribute, Emitted};
use hrt_render::{Feature, Geom, Line, Polygon, ZoomSettings, MAX_ZOOM};
use rayon::prelude::*;
use serde_json::{Map, Value as JsonValue};

use crate::pipeline::{build_from_emitted, PipelineOptions};

/// Options for `hrt geojson`.
#[derive(Clone, Debug)]
pub struct GeoJsonOptions {
	pub input: PathBuf,
	pub output: PathBuf,
	pub layer: String,
	pub max_zoom: u8,
	pub name: String,
	pub attribution: String,
	pub min_pixel_size: f64,
	pub pixel_tolerance: f64,
	pub buffer_pixels: f64,
}

fn close_ring(mut coords: Vec<[f64; 2]>) -> Vec<[f64; 2]> {
	if let (Some(&first), Some(&last)) = (coords.first(), coords.last()) {
		if first != last {
			coords.push(first);
		}
	}
	coords
}

fn parse_coord(value: &JsonValue) -> Option<[f64; 2]> {
	let array = value.as_array()?;
	let lon = array.first()?.as_f64()?;
	let lat = array.get(1)?.as_f64()?;
	if !lon.is_finite() || !lat.is_finite() {
		return None;
	}
	Some([world_x(lon), world_y(lat)])
}

fn parse_ring(value: &JsonValue) -> Option<Vec<[f64; 2]>> {
	let array = value.as_array()?;
	let coords: Vec<[f64; 2]> = array.iter().filter_map(parse_coord).collect();
	if coords.len() < 3 {
		return None;
	}
	Some(close_ring(coords))
}

fn parse_polygon_rings(value: &JsonValue) -> Option<Polygon> {
	let rings = value.as_array()?;
	let shell = parse_ring(rings.first()?)?;
	let holes: Vec<Vec<[f64; 2]>> = rings.iter().skip(1).filter_map(parse_ring).collect();
	Some(Polygon { shell, holes })
}

fn parse_geometry(geometry: &JsonValue) -> Option<Geom> {
	let kind = geometry.get("type")?.as_str()?;
	let coords = geometry.get("coordinates")?;
	match kind {
		"Point" => parse_coord(coords).map(Geom::Point),
		"LineString" => {
			let seq: Vec<[f64; 2]> = coords.as_array()?.iter().filter_map(parse_coord).collect();
			(seq.len() >= 2).then_some(Geom::LineString(seq))
		}
		"MultiLineString" => {
			let lines: Vec<Line> = coords
				.as_array()?
				.iter()
				.filter_map(|line| {
					let seq: Vec<[f64; 2]> = line.as_array()?.iter().filter_map(parse_coord).collect();
					(seq.len() >= 2).then_some(Line { seq, ring: false })
				})
				.collect();
			(!lines.is_empty()).then_some(Geom::MultiLineString(lines))
		}
		"Polygon" => parse_polygon_rings(coords).map(Geom::Polygon),
		"MultiPolygon" => {
			let polygons: Vec<Polygon> = coords.as_array()?.iter().filter_map(parse_polygon_rings).collect();
			(!polygons.is_empty()).then_some(Geom::MultiPolygon(polygons))
		}
		_ => None,
	}
}

fn parse_attributes(
	properties: Option<&Map<String, JsonValue>>,
	field_types: &mut BTreeMap<String, &'static str>,
) -> Vec<Attribute> {
	let Some(properties) = properties else {
		return Vec::new();
	};
	let mut attrs = Vec::with_capacity(properties.len());
	for (key, value) in properties {
		let parsed = match value {
			JsonValue::Null => continue,
			JsonValue::Bool(flag) => {
				field_types.entry(key.clone()).or_insert("Boolean");
				Value::Bool(*flag)
			}
			JsonValue::Number(number) => {
				field_types.entry(key.clone()).or_insert("Number");
				if let Some(int_val) = number.as_i64() {
					Value::Int(int_val)
				} else if let Some(uint_val) = number.as_u64() {
					if let Ok(int_val) = i64::try_from(uint_val) {
						Value::Int(int_val)
					} else {
						Value::Double(uint_val as f64)
					}
				} else if let Some(float_val) = number.as_f64() {
					Value::Double(float_val)
				} else {
					continue;
				}
			}
			JsonValue::String(text) => {
				field_types.entry(key.clone()).or_insert("String");
				Value::String(text.clone())
			}
			JsonValue::Array(_) | JsonValue::Object(_) => {
				field_types.entry(key.clone()).or_insert("String");
				Value::String(value.to_string())
			}
		};
		attrs.push(Attribute {
			key: key.clone(),
			value: parsed,
			min_zoom: 0,
		});
	}
	attrs
}

fn build_zooms(
	max_zoom: u8,
	min_pixel_size: f64,
	pixel_tolerance: f64,
	buffer_pixels: f64,
) -> [ZoomSettings; MAX_ZOOM as usize + 1] {
	let mut zooms = [ZoomSettings {
		buffer_pixels,
		min_pixel_size,
		pixel_tolerance,
		label_grid_pixel_size: 0.0,
		label_grid_limit: 0,
	}; MAX_ZOOM as usize + 1];
	let z_idx = usize::from(max_zoom.min(MAX_ZOOM));
	zooms[z_idx].pixel_tolerance = 0.0;
	zooms[z_idx].min_pixel_size = 0.0;
	zooms
}

/// Builds a PMTiles v3 archive from a GeoJSON `FeatureCollection` file.
pub fn build(opts: &GeoJsonOptions, scratch: &Path) -> io::Result<(usize, u64, u64)> {
	let file = File::open(&opts.input)?;
	let root: JsonValue = serde_json::from_reader(BufReader::new(file))
		.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
	let features_json = root
		.get("features")
		.and_then(JsonValue::as_array)
		.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "GeoJSON must hold a features array"))?;

	let zooms = build_zooms(
		opts.max_zoom,
		opts.min_pixel_size,
		opts.pixel_tolerance,
		opts.buffer_pixels,
	);
	let mut field_types: BTreeMap<String, &'static str> = BTreeMap::new();
	let mut emitted_all: Vec<Emitted> = Vec::with_capacity(features_json.len());

	for (index, feature) in features_json.iter().enumerate() {
		let Some(geometry) = feature.get("geometry").and_then(parse_geometry) else {
			continue;
		};
		let attributes = parse_attributes(
			feature.get("properties").and_then(JsonValue::as_object),
			&mut field_types,
		);
		let source_size = geometry.area().abs().sqrt();
		let id = feature
			.get("id")
			.and_then(JsonValue::as_i64)
			.unwrap_or((index + 1) as i64);
		emitted_all.push(Emitted {
			feature: Feature {
				layer: 0,
				id,
				geometry,
				min_zoom: 0,
				max_zoom: opts.max_zoom,
				sort_key: 0,
				zooms,
				has_label_grid: false,
				source_size,
			},
			attributes,
		});
	}

	let fields_json: Map<String, JsonValue> = field_types
		.into_iter()
		.map(|(key, kind)| (key, JsonValue::String(kind.to_owned())))
		.collect();

	let metadata = serde_json::json!({
		"name": opts.name,
		"description": opts.name,
		"attribution": opts.attribution,
		"format": "pbf",
		"version": "2",
		"vector_layers": [{
			"id": opts.layer,
			"description": "",
			"minzoom": 0,
			"maxzoom": opts.max_zoom,
			"fields": fields_json,
		}]
	})
	.to_string();

	let layer_static: &'static str = Box::leak(opts.layer.clone().into_boxed_str());
	let feature_count = emitted_all.len();
	let report = build_from_emitted(
		|emit| {
			emitted_all.par_chunks(16).for_each(emit);
			Ok(())
		},
		None,
		&opts.output,
		scratch,
		&[layer_static],
		opts.max_zoom,
		&metadata,
		PipelineOptions::default(),
	)?;

	let bytes = std::fs::metadata(&opts.output)?.len();
	Ok((feature_count, report.tiles, bytes))
}

/// CLI entry point for `hrt geojson <input.geojson> <output.pmtiles> layer=<name> [max-zoom=<z>] [name=<title>] [attribution=<text>]`.
pub fn run(args: &[String]) -> ExitCode {
	if args.len() < 3 {
		eprintln!(
			"usage: hrt geojson <input.geojson> <output.pmtiles> layer=<name> [max-zoom=<z>] [name=<title>] [attribution=<text>]"
		);
		return ExitCode::from(2);
	}
	let mut opts = GeoJsonOptions {
		input: PathBuf::from(&args[0]),
		output: PathBuf::from(&args[1]),
		layer: String::new(),
		max_zoom: 7,
		name: "Mailwoman vector tiles".to_owned(),
		attribution: "© Sister Software".to_owned(),
		min_pixel_size: 0.0,
		pixel_tolerance: 0.1,
		buffer_pixels: 4.0,
	};
	for arg in &args[2..] {
		if let Some(val) = arg.strip_prefix("layer=") {
			opts.layer = val.to_owned();
		} else if let Some(val) = arg.strip_prefix("max-zoom=") {
			let Ok(z) = val.parse::<u8>() else {
				eprintln!("max-zoom must be 0..={MAX_ZOOM}, got {val}");
				return ExitCode::from(2);
			};
			if z > MAX_ZOOM {
				eprintln!("max-zoom must be 0..={MAX_ZOOM}, got {val}");
				return ExitCode::from(2);
			}
			opts.max_zoom = z;
		} else if let Some(val) = arg.strip_prefix("name=") {
			opts.name = val.to_owned();
		} else if let Some(val) = arg.strip_prefix("attribution=") {
			opts.attribution = val.to_owned();
		} else {
			eprintln!("unknown option for hrt geojson: {arg}");
			return ExitCode::from(2);
		}
	}
	if opts.layer.is_empty() {
		eprintln!("hrt geojson requires layer=<name>");
		return ExitCode::from(2);
	}
	let started = Instant::now();
	let scratch = tempfile::tempdir().expect("a scratch directory");
	match build(&opts, scratch.path()) {
		Ok((features, tiles, bytes)) => {
			eprintln!(
				"built {} ({features} features, {tiles} tiles, {bytes} bytes) in {:.2?}",
				opts.output.display(),
				started.elapsed()
			);
			ExitCode::SUCCESS
		}
		Err(error) => {
			eprintln!("hrt geojson failed: {error}");
			ExitCode::FAILURE
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use hrt_pmtiles::Reader;
	use std::io::Write;

	#[test]
	fn tiles_geojson_polygons_with_typed_properties() {
		let dir = tempfile::tempdir().unwrap();
		let input = dir.path().join("jurisdictions.geojson");
		let output = dir.path().join("jurisdictions.pmtiles");
		let geojson = serde_json::json!({
			"type": "FeatureCollection",
			"features": [{
				"type": "Feature",
				"properties": {
					"iso2": "NO",
					"name": "Norway",
					"draws": 42000,
					"draw_share": 0.015,
					"admitted": true,
					"support_target": "address-point"
				},
				"geometry": {
					"type": "Polygon",
					"coordinates": [[[5.0, 58.0], [11.0, 58.0], [11.0, 62.0], [5.0, 62.0], [5.0, 58.0]]]
				}
			}]
		});
		File::create(&input)
			.unwrap()
			.write_all(geojson.to_string().as_bytes())
			.unwrap();

		let opts = GeoJsonOptions {
			input,
			output: output.clone(),
			layer: "jurisdictions".to_owned(),
			max_zoom: 4,
			name: "Mailwoman jurisdiction coverage".to_owned(),
			attribution: "Natural Earth".to_owned(),
			min_pixel_size: 0.0,
			pixel_tolerance: 0.1,
			buffer_pixels: 4.0,
		};
		let (features, tiles, bytes) = build(&opts, dir.path()).unwrap();
		assert_eq!(features, 1);
		assert!(tiles > 0);
		assert!(bytes > 0);

		let reader = Reader::open(&output).unwrap();
		let meta: JsonValue = serde_json::from_slice(&reader.metadata().unwrap()).unwrap();
		assert_eq!(meta["vector_layers"][0]["id"], "jurisdictions");
		assert_eq!(meta["vector_layers"][0]["fields"]["iso2"], "String");
		assert_eq!(meta["vector_layers"][0]["fields"]["draws"], "Number");
		assert_eq!(meta["vector_layers"][0]["fields"]["admitted"], "Boolean");
	}
}
