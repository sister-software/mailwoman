// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Standalone `nature.pmtiles` profile: high-resolution `landcover` polygons (Daylight z0–z7, Natural Earth Antarctic
//! glaciers, and ESA WorldCover 10 m z8–z15) plus individual `trees` (canopy-height `pm:treetops` Parquet and optional
//! OpenStreetMap `natural=tree` / `tree_row`) at zoom 15.

use hrt_osm::SourceFeature;
use hrt_profile::layers::{landcover, trees};
use hrt_profile::{CollectorConfig, Emitted, Input, Profile, TileFeature};
use hrt_render::snap::SnapCounts;

use crate::basemap_profile::MAX_ZOOM;

const LAYERS: [&str; 2] = [landcover::LAYER_NAME, trees::LAYER_NAME];

/// Builds a standalone `nature.pmtiles` archive updated independently of human-development basemap layers.
pub struct NatureProfile;

impl Profile for NatureProfile {
	fn layers(&self) -> &[&'static str] {
		&LAYERS
	}

	fn max_zoom(&self) -> u8 {
		MAX_ZOOM
	}

	fn process(&self, source: &SourceFeature<'_>) -> Vec<Emitted> {
		let config = CollectorConfig::new(MAX_ZOOM);
		let mut out = Vec::new();
		let input = Input::new(source);
		match source.source {
			"landcover" => landcover::process_daylight(&input, 0, &mut out, config),
			"ne" => landcover::process_ne(&input, 0, &mut out, config),
			"worldcover" => landcover::process_worldcover(&input, 0, &mut out, config),
			"treetops" => trees::process_treetop(&input, 1, &mut out, config),
			"osm" => trees::process_osm(&input, 1, &mut out, config),
			_ => {}
		}
		out
	}

	fn post_process(&self, layer: &str, zoom: u8, features: Vec<TileFeature>) -> Vec<TileFeature> {
		let mut counts = SnapCounts::default();
		match layer {
			landcover::LAYER_NAME => landcover::post_process(features, &mut counts),
			trees::LAYER_NAME => trees::post_process(zoom, features),
			_ => features,
		}
	}

	fn metadata(&self) -> String {
		let layers: Vec<String> = LAYERS
			.iter()
			.map(|layer| format!(r#"{{"id":"{layer}","fields":{{}}}}"#))
			.collect();
		format!(
			r#"{{"name":"hrt nature","format":"pbf","vector_layers":[{}]}}"#,
			layers.join(",")
		)
	}
}
