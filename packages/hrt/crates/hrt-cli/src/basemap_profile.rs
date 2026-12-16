// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The ported layers of the fork's `Basemap` profile, routed by source as `Basemap.java` routes them, for one or more
//! chosen layers at the production maxzoom of 15.

use std::sync::{Arc, Mutex};

use hrt_osm::{Relation, SourceFeature};
use hrt_profile::clip::Clip;
use hrt_profile::country::CountryCoder;
use hrt_profile::layers::places::WikidataConfigs;
use hrt_profile::layers::pois::QrankDb;
use hrt_profile::layers::{
	boundaries, buildings, districts, earth, facilities, infrastructure, landcover, landuse, places, pois, roads,
	transit, trees, water,
};
use hrt_profile::pgf::FontRegistry;
use hrt_profile::wof::{WofContext, WofJoinStats, WofLookup};
use hrt_profile::{CollectorConfig, Emitted, Input, Profile, TileFeature, TileLayers};
use hrt_render::snap::SnapCounts;

/// The layers this profile can build, in name order.
pub const PORTED_LAYERS: [&str; 14] = [
	boundaries::LAYER_NAME,
	buildings::LAYER_NAME,
	districts::LAYER_NAME,
	earth::LAYER_NAME,
	facilities::LAYER_NAME,
	infrastructure::LAYER_NAME,
	landcover::LAYER_NAME,
	landuse::LAYER_NAME,
	places::LAYER_NAME,
	pois::LAYER_NAME,
	roads::LAYER_NAME,
	transit::LAYER_NAME,
	trees::LAYER_NAME,
	water::LAYER_NAME,
];
pub const MAX_ZOOM: u8 = 15;

/// The basemap profile over a chosen set of ported layers.
pub struct BasemapProfile {
	layers: Vec<&'static str>,
	countries: Option<Arc<CountryCoder>>,
	/// The curated place zooms from the fork's `places.csv`; empty when none was given.
	pub wikidata: WikidataConfigs,
	/// QRank page-view ranks for POI zooms; empty when none was given, which grades no POI by rank.
	pub qrank: QrankDb,
	/// Skips post-processing, leaving the features as rendered, to compare the merges' inputs.
	pub raw: bool,
	/// Clips every tile to a polygon before the per-layer post-processing, as the fork's `--clip` does.
	pub clip: Option<Clip>,
	/// The fonts from `pgf-encoding.zip` whose scripts' names get `pgf:` attributes; `None` writes none.
	pub fonts: Option<FontRegistry>,
	/// Where the `buildings` layer's footprints come from.
	pub footprints: buildings::Footprints,
	/// Optional Wikidata-to-WOF id table for `wof:id` joins on `places`, `boundaries`, and `water`.
	pub wof: WofLookup,
	/// Per-layer, per-placetype `wof:id` join coverage counters.
	pub wof_stats: WofJoinStats,
	/// True when CHM coverage footprint polygons were supplied alongside treetops.
	pub has_chm_coverage: bool,
	pub merge_counts: Mutex<SnapCounts>,
}

impl BasemapProfile {
	/// Builds the profile for `layers`, which must be names in [`PORTED_LAYERS`].
	pub fn new(layers: &[&str], countries: Option<Arc<CountryCoder>>) -> Option<Self> {
		let mut chosen: Vec<&'static str> = Vec::new();
		for layer in layers {
			chosen.push(*PORTED_LAYERS.iter().find(|candidate| *candidate == layer)?);
		}
		chosen.sort_unstable();
		Some(BasemapProfile {
			layers: chosen,
			countries,
			wikidata: WikidataConfigs::default(),
			qrank: QrankDb::default(),
			raw: false,
			clip: None,
			fonts: None,
			footprints: buildings::Footprints::Osm,
			wof: WofLookup::default(),
			wof_stats: WofJoinStats::default(),
			has_chm_coverage: false,
			merge_counts: Mutex::new(SnapCounts::default()),
		})
	}

	fn wof_context(&self) -> Option<WofContext<'_>> {
		let has_border_wof = self.countries.is_some();
		if self.wof.is_empty() && !has_border_wof {
			None
		} else {
			Some(WofContext::new(&self.wof, Some(&self.wof_stats)))
		}
	}

	fn input<'a>(&'a self, source: &'a SourceFeature<'a>) -> Input<'a> {
		Input::new(source).with_fonts(self.fonts.as_ref())
	}

	fn layer_id(&self, name: &str) -> Option<u32> {
		self.layers
			.iter()
			.position(|layer| *layer == name)
			.map(|index| index as u32)
	}
}

impl Profile for BasemapProfile {
	fn layers(&self) -> &[&'static str] {
		&self.layers
	}

	fn max_zoom(&self) -> u8 {
		MAX_ZOOM
	}

	fn keep_relation(&self, relation: &Relation) -> bool {
		(self.layer_id(roads::LAYER_NAME).is_some() && roads::keep_relation(relation))
			|| (self.layer_id(boundaries::LAYER_NAME).is_some() && boundaries::keep_relation(relation))
	}

	fn process(&self, source: &SourceFeature<'_>) -> Vec<Emitted> {
		let config = CollectorConfig::new(MAX_ZOOM);
		let mut out = Vec::new();
		let osm = source.source == "osm";
		if let Some(layer) = self.layer_id(infrastructure::LAYER_NAME).filter(|_| osm) {
			infrastructure::process_osm(&self.input(source), layer, &mut out, config);
		}
		if let Some(layer) = self.layer_id(facilities::LAYER_NAME).filter(|_| osm) {
			facilities::process_osm(&self.input(source), layer, &mut out, config);
		}
		if let Some(layer) = self.layer_id(trees::LAYER_NAME) {
			match source.source {
				"osm" => trees::process_osm(&self.input(source), layer, &mut out, config),
				"treetops" => trees::process_treetop(&self.input(source), layer, &mut out, config),
				"chm_coverage" => trees::process_chm_coverage(&self.input(source), layer, &mut out, config),
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(landuse::LAYER_NAME) {
			match source.source {
				"osm" => landuse::process_osm(&self.input(source), layer, &mut out, config),
				"commercial_areas" => landuse::process_commercial_area(&self.input(source), layer, &mut out, config),
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(buildings::LAYER_NAME) {
			match source.source {
				"osm" => buildings::process_osm(&self.input(source), layer, self.footprints, &mut out, config),
				"overture_buildings" => {
					buildings::process_overture(&self.input(source), layer, self.footprints, &mut out, config)
				}
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(districts::LAYER_NAME) {
			if source.source == "overture_divisions" {
				districts::process_overture(&mut self.input(source), layer, &mut out, config);
			}
		}
		if let Some(layer) = self.layer_id(places::LAYER_NAME).filter(|_| osm) {
			let mut input = self.input(source);
			places::process_osm(
				&mut input,
				layer,
				self.countries.as_deref(),
				&self.wikidata,
				self.wof_context(),
				&mut out,
				config,
			);
		}
		if let Some(layer) = self.layer_id(pois::LAYER_NAME).filter(|_| osm) {
			pois::process_osm(&mut self.input(source), layer, &self.qrank, &mut out, config);
		}
		if let Some(layer) = self.layer_id(boundaries::LAYER_NAME) {
			match source.source {
				"osm" => boundaries::process_osm(&self.input(source), layer, self.wof_context(), &mut out, config),
				"ne" => boundaries::process_ne(&self.input(source), layer, &mut out, config),
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(roads::LAYER_NAME) {
			if source.source == "osm" {
				let mut input = self.input(source);
				roads::process_osm(&mut input, layer, self.countries.as_deref(), &mut out, config);
			}
		}
		if let Some(layer) = self.layer_id(water::LAYER_NAME) {
			let mut input = self.input(source);
			match source.source {
				"osm" => water::process_osm(&mut input, layer, self.wof_context(), &mut out, config),
				"ne" => water::process_ne(&mut input, layer, &mut out, config),
				"osm_water" => water::process_prepared_osm(&input, layer, &mut out, config),
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(earth::LAYER_NAME) {
			let input = self.input(source);
			match source.source {
				"osm" => earth::process_osm(&input, layer, &mut out, config),
				"ne" => earth::process_ne(&input, layer, &mut out, config),
				"osm_land" => earth::process_prepared_osm(&input, layer, &mut out, config),
				_ => {}
			}
		}
		if let Some(layer) = self.layer_id(landcover::LAYER_NAME) {
			let input = self.input(source);
			match source.source {
				"landcover" => landcover::process_daylight(&input, layer, &mut out, config),
				"ne" => landcover::process_ne(&input, layer, &mut out, config),
				"worldcover" => landcover::process_worldcover(&input, layer, &mut out, config),
				_ => {}
			}
		}
		out
	}

	fn post_process_tile(&self, z: u8, x: u32, y: u32, layers: TileLayers) -> TileLayers {
		let layers = match &self.clip {
			Some(clip) => clip.post_process_tile(z, x, y, layers),
			None => layers,
		};
		if self.raw {
			return layers;
		}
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

	fn has_tile_dependent_post_process(&self) -> bool {
		self.clip.is_some()
	}

	fn post_process(&self, layer: &str, zoom: u8, features: Vec<TileFeature>) -> Vec<TileFeature> {
		if self.raw {
			return features;
		}
		let mut counts = SnapCounts::default();
		let out = match layer {
			roads::LAYER_NAME => roads::post_process(zoom, features, &mut counts),
			water::LAYER_NAME => water::post_process(features, &mut counts),
			earth::LAYER_NAME => earth::post_process(features, &mut counts),
			landcover::LAYER_NAME => landcover::post_process(features, &mut counts),
			landuse::LAYER_NAME => landuse::post_process(zoom, features, &mut counts),
			boundaries::LAYER_NAME => boundaries::post_process(zoom, features, &mut counts),
			buildings::LAYER_NAME => buildings::post_process(zoom, features, &mut counts),
			_ => features,
		};
		// Most calls add nothing, and skipping the lock for them keeps the encoding threads from queuing on it.
		if counts.reduced + counts.fix_input > 0 {
			let mut total = self.merge_counts.lock().unwrap();
			total.reduced += counts.reduced;
			total.fix_input += counts.fix_input;
		}
		out
	}

	fn metadata(&self) -> String {
		let layers: Vec<String> = self
			.layers
			.iter()
			.map(|layer| {
				let fields = match *layer {
					places::LAYER_NAME | boundaries::LAYER_NAME | water::LAYER_NAME => r#"{"wof:id":"Number"}"#,
					_ => "{}",
				};
				format!(r#"{{"id":"{layer}","fields":{fields}}}"#)
			})
			.collect();
		// The fork's extraArchiveMetadata: each registered font's name and encoding version, which a style needs to
		// pick the fontstack the `pgf:` codepoints were encoded for.
		let fonts: String = self
			.fonts
			.iter()
			.flat_map(|fonts| fonts.bundles())
			.map(|bundle| {
				let script = bundle.script.to_lowercase();
				format!(
					r#","pgf:{script}:name":"{}","pgf:{script}:version":"{}""#,
					bundle.name, bundle.version
				)
			})
			.collect();
		let chm_flag = if self.has_chm_coverage {
			r#","chm_coverage":true"#
		} else {
			""
		};
		format!(
			r#"{{"name":"hrt basemap","format":"pbf","vector_layers":[{}]{fonts}{chm_flag}}}"#,
			layers.join(",")
		)
	}
}
