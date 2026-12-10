// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from the basemaps fork's CountryCoder (BSD-3-Clause, Protomaps).

//! The country a feature lies in, from the country-coder border polygons the fork bundles as `borders.json`.
//!
//! A feature's country is the first border polygon that contains its whole longitude and latitude geometry. The Java
//! code takes the first candidate in its R-tree's query order; this port takes the first in file order, which differs
//! only where two border polygons overlap.

use std::io;
use std::path::Path;

use geo::{Contains, Coord, LineString, MultiPolygon, Point, Polygon};
use geos::{Geom as _, Geometry};
use hrt_render::snap::to_geos;
use hrt_render::Geom;
use rstar::{RTree, RTreeObject, AABB};

struct BorderBox {
	index: usize,
	envelope: AABB<[f64; 2]>,
}

impl RTreeObject for BorderBox {
	type Envelope = AABB<[f64; 2]>;

	fn envelope(&self) -> Self::Envelope {
		self.envelope
	}
}

struct Border {
	country: String,
	/// Officially assigned ISO 3166-1 alpha-2 code: maps exceptionally reserved sub-codes (`isoStatus: "excRes"`, such
	/// as `FX` for Metropolitan France and `IC` for the Canary Islands) to their parent `country` code (`FR`, `ES`).
	iso_country: String,
	/// Optional Who's On First country id carried by `borders.json` (`properties.wofID`).
	wof_id: Option<i64>,
	shape: Geometry,
	geo_shape: MultiPolygon<f64>,
}

/// The border polygons, prefiltered by an R-tree of their bounding boxes and tested by containment in file order.
pub struct CountryCoder {
	borders: Vec<Border>,
	tree: RTree<BorderBox>,
}

fn polygon_rings(value: &serde_json::Value) -> Option<Vec<Vec<[f64; 2]>>> {
	value
		.as_array()?
		.iter()
		.map(|ring| {
			ring.as_array()?
				.iter()
				.map(|point| {
					let point = point.as_array()?;
					Some([point.first()?.as_f64()?, point.get(1)?.as_f64()?])
				})
				.collect::<Option<Vec<_>>>()
		})
		.collect()
}

fn bounds_of(rings: &[Vec<Vec<[f64; 2]>>]) -> [f64; 4] {
	let mut bounds = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
	for &[x, y] in rings.iter().flatten().flatten() {
		bounds = [bounds[0].min(x), bounds[1].min(y), bounds[2].max(x), bounds[3].max(y)];
	}
	bounds
}

impl CountryCoder {
	/// Reads country-coder GeoJSON: each feature's `iso1A2`, else `country`, names its country, and features with
	/// neither or with no geometry are skipped.
	pub fn from_geojson(text: &str) -> io::Result<Self> {
		let document: serde_json::Value = serde_json::from_str(text).map_err(io::Error::other)?;
		let mut borders = Vec::new();
		let mut boxes = Vec::new();
		for feature in document["features"].as_array().into_iter().flatten() {
			let properties = &feature["properties"];
			let country = properties["iso1A2"]
				.as_str()
				.or_else(|| properties["country"].as_str())
				.unwrap_or_default()
				.to_owned();
			if country.trim().is_empty() {
				continue;
			}
			let iso_country = if properties["isoStatus"].as_str() == Some("excRes") {
				properties["country"].as_str().unwrap_or(country.as_str()).to_owned()
			} else {
				country.clone()
			};
			let wof_id = properties["wofID"].as_i64().filter(|&id| id > 0);
			let geometry_type = feature["geometry"]["type"].as_str().unwrap_or_default();
			let Some(polygons) = (match geometry_type {
				"MultiPolygon" => feature["geometry"]["coordinates"]
					.as_array()
					.and_then(|polygons| polygons.iter().map(polygon_rings).collect::<Option<Vec<_>>>()),
				"Polygon" => polygon_rings(&feature["geometry"]["coordinates"]).map(|rings| vec![rings]),
				_ => None,
			}) else {
				continue;
			};
			if polygons.is_empty() {
				continue;
			}
			let geom = Geom::MultiPolygon(
				polygons
					.iter()
					.map(|rings| hrt_render::Polygon {
						shell: rings[0].clone(),
						holes: rings[1..].to_vec(),
					})
					.collect(),
			);
			let geo_shape = MultiPolygon::new(
				polygons
					.iter()
					.filter(|rings| !rings.is_empty())
					.map(|rings| {
						let to_line = |ring: &[[f64; 2]]| {
							LineString::from(ring.iter().map(|&[x, y]| Coord { x, y }).collect::<Vec<_>>())
						};
						let exterior = to_line(&rings[0]);
						let interiors = rings[1..].iter().map(|hole| to_line(hole)).collect();
						Polygon::new(exterior, interiors)
					})
					.collect(),
			);
			let shape = to_geos(&geom).map_err(io::Error::other)?;
			let bounds = bounds_of(&polygons);
			let index = borders.len();
			borders.push(Border {
				country,
				iso_country,
				wof_id,
				shape,
				geo_shape,
			});
			boxes.push(BorderBox {
				index,
				envelope: AABB::from_corners([bounds[0], bounds[1]], [bounds[2], bounds[3]]),
			});
		}
		Ok(CountryCoder {
			borders,
			tree: RTree::bulk_load(boxes),
		})
	}

	pub fn from_path(path: &Path) -> io::Result<Self> {
		Self::from_geojson(&std::fs::read_to_string(path)?)
	}

	/// Returns the assigned ISO 3166-1 alpha-2 country code of the first border polygon containing `(lon, lat)`
	/// degrees, without GEOS allocation. Exceptionally reserved codes (`isoStatus: "excRes"`, such as `FX` and `IC`)
	/// resolve to their parent `country` (`FR`, `ES`).
	pub fn country_code_point(&self, lon: f64, lat: f64) -> Option<&str> {
		let query = AABB::from_point([lon, lat]);
		let mut candidate_indices: Vec<usize> = self
			.tree
			.locate_in_envelope_intersecting(&query)
			.map(|entry| entry.index)
			.collect();
		if candidate_indices.is_empty() {
			return None;
		}
		candidate_indices.sort_unstable();
		let point = Point::new(lon, lat);
		candidate_indices
			.into_iter()
			.map(|index| &self.borders[index])
			.find(|border| border.geo_shape.contains(&point))
			.map(|border| border.iso_country.as_str())
	}

	/// Returns the country code of the first border polygon containing `geometry`, in longitude and latitude.
	pub fn country_code(&self, geometry: &Geom) -> Option<&str> {
		self.containing_border(geometry).map(|border| border.country.as_str())
	}

	/// Returns the Who's On First country id of the first border polygon containing `geometry`, when present.
	pub fn country_wof_id(&self, geometry: &Geom) -> Option<i64> {
		self.containing_border(geometry).and_then(|border| border.wof_id)
	}

	fn containing_border(&self, geometry: &Geom) -> Option<&Border> {
		let [min_x, min_y, max_x, max_y] = geometry.envelope()?;
		let query = AABB::from_corners([min_x, min_y], [max_x, max_y]);
		let mut candidate_indices: Vec<usize> = self
			.tree
			.locate_in_envelope_intersecting(&query)
			.map(|entry| entry.index)
			.collect();
		if candidate_indices.is_empty() {
			return None;
		}
		candidate_indices.sort_unstable();
		let shape = to_geos(geometry).ok()?;
		candidate_indices
			.into_iter()
			.map(|index| &self.borders[index])
			.find(|border| border.shape.contains(&shape).unwrap_or(false))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn a_line_inside_a_border_gets_its_country() {
		let coder = CountryCoder::from_geojson(
			r#"{"type":"FeatureCollection","features":[
				{"type":"Feature","properties":{"iso1A2":"US","nameEn":"US"},"geometry":{"type":"MultiPolygon","coordinates":[[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]]}},
				{"type":"Feature","properties":{"nameEn":"Nowhere"},"geometry":{"type":"MultiPolygon","coordinates":[[[[-20,-20],[20,-20],[20,20],[-20,20],[-20,-20]]]]}}
			]}"#,
		)
		.unwrap();
		assert_eq!(
			coder.country_code(&Geom::LineString(vec![[0.0, 0.0], [1.0, 1.0]])),
			Some("US")
		);
		assert_eq!(
			coder.country_code(&Geom::LineString(vec![[0.0, 0.0], [15.0, 1.0]])),
			None
		);
		assert_eq!(coder.country_code_point(0.0, 0.0), Some("US"));
		assert_eq!(coder.country_code_point(15.0, 1.0), None);
	}

	#[test]
	fn point_lookup_respects_polygon_holes() {
		let coder = CountryCoder::from_geojson(
			r#"{"type":"FeatureCollection","features":[
				{"type":"Feature","properties":{"iso1A2":"IT"},"geometry":{"type":"Polygon","coordinates":[
					[[0,0],[10,0],[10,10],[0,10],[0,0]],
					[[3,3],[7,3],[7,7],[3,7],[3,3]]
				]}},
				{"type":"Feature","properties":{"iso1A2":"SM"},"geometry":{"type":"Polygon","coordinates":[
					[[3,3],[7,3],[7,7],[3,7],[3,3]]
				]}}
			]}"#,
		)
		.unwrap();
		assert_eq!(coder.country_code_point(1.0, 1.0), Some("IT"));
		assert_eq!(coder.country_code_point(5.0, 5.0), Some("SM"));
	}

	#[test]
	fn point_lookup_maps_exceptionally_reserved_codes_to_assigned_country() {
		let coder = CountryCoder::from_geojson(
			r#"{"type":"FeatureCollection","features":[
				{"type":"Feature","properties":{"iso1A2":"FX","country":"FR","isoStatus":"excRes"},"geometry":{"type":"Polygon","coordinates":[[[0,42],[8,42],[8,51],[0,51],[0,42]]]}}
			]}"#,
		)
		.unwrap();
		assert_eq!(coder.country_code_point(2.35, 48.85), Some("FR"));
		assert_eq!(coder.country_code(&Geom::Point([2.35, 48.85])), Some("FX"));
	}

	#[test]
	fn rtree_prefilter_preserves_file_order_when_borders_overlap() {
		let coder = CountryCoder::from_geojson(
			r#"{"type":"FeatureCollection","features":[
				{"type":"Feature","properties":{"iso1A2":"AA"},"geometry":{"type":"Polygon","coordinates":[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}},
				{"type":"Feature","properties":{"iso1A2":"BB"},"geometry":{"type":"Polygon","coordinates":[[[2,2],[8,2],[8,8],[2,8],[2,2]]]}}
			]}"#,
		)
		.unwrap();
		assert_eq!(coder.country_code_point(5.0, 5.0), Some("AA"));
		assert_eq!(coder.country_code(&Geom::Point([5.0, 5.0])), Some("AA"));
	}
}
