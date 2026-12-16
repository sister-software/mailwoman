// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Standalone `nature.pmtiles` profile: high-resolution `landcover` polygons (Daylight z0–z7, Natural Earth Antarctic
//! glaciers, and ESA WorldCover 10 m z8–z15) plus individual `trees` (canopy-height `pm:treetops` Parquet and optional
//! OpenStreetMap `natural=tree` / `tree_row`) at zoom 15.

use hrt_osm::SourceFeature;
use hrt_profile::layers::{landcover, trees};
use hrt_profile::{CollectorConfig, Emitted, Input, Profile, TileFeature, TileLayers};
use hrt_render::snap::SnapCounts;

use crate::basemap_profile::MAX_ZOOM;

const LANDCOVER_AND_TREES: [&str; 2] = [landcover::LAYER_NAME, trees::LAYER_NAME];
const LANDCOVER_ONLY: [&str; 1] = [landcover::LAYER_NAME];
const TREES_ONLY: [&str; 1] = [trees::LAYER_NAME];

/// Builds a standalone `nature.pmtiles` archive updated independently of human-development basemap layers.
pub struct NatureProfile {
	pub max_zoom: u8,
	pub include_landcover: bool,
	pub include_trees: bool,
	pub has_chm_coverage: bool,
}

impl Default for NatureProfile {
	fn default() -> Self {
		Self {
			max_zoom: MAX_ZOOM,
			include_landcover: true,
			include_trees: true,
			has_chm_coverage: false,
		}
	}
}

impl Profile for NatureProfile {
	fn layers(&self) -> &[&'static str] {
		match (self.include_landcover, self.include_trees) {
			(true, true) => &LANDCOVER_AND_TREES,
			(true, false) => &LANDCOVER_ONLY,
			(false, true) => &TREES_ONLY,
			(false, false) => &[],
		}
	}

	fn max_zoom(&self) -> u8 {
		self.max_zoom
	}

	fn use_integer_polygon_snap(&self) -> bool {
		true
	}

	fn process(&self, source: &SourceFeature<'_>) -> Vec<Emitted> {
		let config = CollectorConfig::new(self.max_zoom);
		let mut out = Vec::new();
		let input = Input::new(source);
		let trees_layer = if self.include_landcover { 1 } else { 0 };
		match source.source {
			"landcover" if self.include_landcover => landcover::process_daylight(&input, 0, &mut out, config),
			"ne" if self.include_landcover => landcover::process_ne(&input, 0, &mut out, config),
			"worldcover" if self.include_landcover => landcover::process_worldcover(&input, 0, &mut out, config),
			"treetops" if self.include_trees => trees::process_treetop(&input, trees_layer, &mut out, config),
			"chm_coverage" if self.include_trees => trees::process_chm_coverage(&input, trees_layer, &mut out, config),
			"osm" if self.include_trees => trees::process_osm(&input, trees_layer, &mut out, config),
			_ => {}
		}
		out
	}

	fn post_process_tile(&self, z: u8, _x: u32, y: u32, layers: TileLayers) -> TileLayers {
		layers
			.into_iter()
			.map(|(name, features)| {
				if name == trees::LAYER_NAME {
					(name, trees::post_process_tile(z, y, features))
				} else {
					(name, features)
				}
			})
			.collect()
	}

	fn post_process(&self, layer: &str, zoom: u8, features: Vec<TileFeature>) -> Vec<TileFeature> {
		let mut counts = SnapCounts::default();
		match layer {
			landcover::LAYER_NAME if zoom >= 8 => {
				let merged = hrt_profile::merge::merge_touching_polygons(features, 1.0, 1.0);
				hrt_profile::smoothing::round_tile_polygons(merged, 0.85, 1, None)
			}
			landcover::LAYER_NAME => landcover::post_process(features, &mut counts),
			_ => features,
		}
	}

	fn metadata(&self) -> String {
		let layers: Vec<String> = self
			.layers()
			.iter()
			.map(|layer| {
				if *layer == trees::LAYER_NAME && self.has_chm_coverage {
					r#"{"id":"trees","fields":{"kind":"String","source":"String","height":"Number","crown_diameter":"Number"}}"#.to_owned()
				} else {
					format!(r#"{{"id":"{layer}","fields":{{}}}}"#)
				}
			})
			.collect();
		let chm_flag = if self.has_chm_coverage {
			r#","chm_coverage":true"#
		} else {
			""
		};
		format!(
			r#"{{"name":"hrt nature","format":"pbf","vector_layers":[{}]{chm_flag}}}"#,
			layers.join(",")
		)
	}
}
