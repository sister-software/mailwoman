// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Each training row's reading, the outcome head's target (`docs/engineering/reference/outcome-kinds.mdx`).
//!
//! `outcome_readings.json` maps a corpus source to the identity top level its recipe renders, and orders the head's
//! classes and the hint's classes. A corpus's mask file, which `tools/training/outcomes/masks.run.ts` writes from the
//! corpus, lists the `geonames-features` ids whose GeoNames class has no reading and the folded single-span surfaces
//! that rows of two readings or more share.
//!
//! A row's id is its reading's index in `head_classes`, or [`IGNORE_INDEX`] when the row is masked:
//!
//! - its one span is a postcode, an input the recognizer answers;
//! - its source's reading is `unknown`, or its GeoNames class maps to no reading;
//! - it is one span whose folded surface the mask file lists. The soft target such a row needs weighs each entity by
//!   its sitelinks, and the corpus holds no sitelink count, so the row gives the head zero signal.

use crate::{fail, Result};
use mtf_sampler::Row;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use trainer_model::encoder::IGNORE_INDEX;

/// The reading a source's entry names for a row the head's loss masks.
const UNKNOWN: &str = "unknown";

#[derive(Deserialize)]
struct Table {
	definitions: serde_json::Value,
	head_classes: Vec<String>,
	hint_classes: Vec<String>,
	family_prefixes: HashMap<String, String>,
	geonames_natural_classes: Vec<String>,
	#[serde(default)]
	#[allow(dead_code)]
	geonames_venue_classes: Vec<String>,
	#[serde(default)]
	#[allow(dead_code)]
	geonames_transit_codes: Vec<String>,
	sources: HashMap<String, String>,
}

#[derive(Deserialize)]
struct Masks {
	geonames_unknown_class_ids: Vec<i64>,
	shared_surfaces: Vec<String>,
	#[serde(default)]
	geonames_feature_readings: HashMap<String, String>,
	#[serde(default)]
	soft_targets: HashMap<String, Vec<f32>>,
}

/// The outcome supervision target for one training row.
#[derive(Debug, Clone, PartialEq)]
pub enum OutcomeTarget {
	Hard(i64),
	Soft(Vec<f32>),
	Ignore,
}

/// The reading table and one corpus's masks.
pub struct OutcomeReadings {
	/// `{"revision", "sha256"}` of the outcome definitions the class lists follow.
	pub definitions: serde_json::Value,
	pub head_classes: Vec<String>,
	pub hint_classes: Vec<String>,
	/// Each head class's index in `hint_classes`.
	pub head_hint_index: Vec<i64>,
	sources: HashMap<String, i64>,
	prefixes: Vec<(String, i64)>,
	geonames_unknown: HashSet<i64>,
	geonames_overrides: HashMap<i64, i64>,
	shared: HashSet<String>,
	soft_targets: HashMap<String, Vec<f32>>,
}

fn read(path: &Path) -> Result<String> {
	std::fs::read_to_string(path).map_err(|e| fail!("{}: {e}", path.display()))
}

/// The surface key the mask file holds: DuckDB's `lower(regexp_replace(trim(raw), '\s+', ' ', 'g'))`, which trims
/// spaces and collapses each run of RE2's `\s` (tab, newline, form feed, carriage return, space) to one space.
pub fn fold_surface(raw: &str) -> String {
	let trimmed = raw.trim_matches(' ');
	let mut out = String::with_capacity(trimmed.len());
	let mut in_space = false;
	for c in trimmed.chars() {
		if matches!(c, ' ' | '\t' | '\n' | '\x0C' | '\r') {
			if !in_space {
				out.push(' ');
			}
			in_space = true;
		} else {
			out.push(c);
			in_space = false;
		}
	}
	out.to_lowercase()
}

/// The GeoNames id of a `geonames-features` row, from its `geonames-features-<id>-<slot>` source id.
fn geonames_id(source_id: &str) -> Option<i64> {
	source_id
		.strip_prefix("geonames-features-")?
		.split('-')
		.next()?
		.parse()
		.ok()
}

impl OutcomeReadings {
	pub fn load(table: &Path, masks: &Path) -> Result<Self> {
		let t: Table = serde_json::from_str(&read(table)?).map_err(|e| fail!("{}: {e}", table.display()))?;
		let m: Masks = serde_json::from_str(&read(masks)?).map_err(|e| fail!("{}: {e}", masks.display()))?;
		let class = |reading: &str| -> Result<i64> {
			if reading == UNKNOWN {
				return Ok(IGNORE_INDEX);
			}
			t.head_classes
				.iter()
				.position(|c| c == reading)
				.map(|i| i as i64)
				.ok_or_else(|| fail!("{}: reading {reading:?} is not a head class", table.display()))
		};
		let head_hint_index = t
			.head_classes
			.iter()
			.map(|c| {
				t.hint_classes
					.iter()
					.position(|h| h == c)
					.map(|i| i as i64)
					.ok_or_else(|| fail!("{}: head class {c:?} is not a hint class", table.display()))
			})
			.collect::<Result<_>>()?;
		if t.geonames_natural_classes.is_empty() {
			return Err(fail!("{}: geonames_natural_classes is empty", table.display()));
		}
		let mut prefixes = t
			.family_prefixes
			.iter()
			.map(|(p, r)| Ok((p.clone(), class(r)?)))
			.collect::<Result<Vec<_>>>()?;
		prefixes.sort();
		let mut geonames_overrides = HashMap::with_capacity(m.geonames_feature_readings.len());
		for (raw_id, reading) in &m.geonames_feature_readings {
			let id: i64 = raw_id.parse().map_err(|_| {
				fail!(
					"{}: geonames_feature_readings key {raw_id:?} is not an integer",
					masks.display()
				)
			})?;
			geonames_overrides.insert(id, class(reading)?);
		}
		for (surface, probs) in &m.soft_targets {
			if probs.len() != t.head_classes.len() {
				return Err(fail!(
					"{}: soft_targets[{surface:?}] has {} entries for {} head classes",
					masks.display(),
					probs.len(),
					t.head_classes.len()
				));
			}
		}
		Ok(Self {
			sources: t
				.sources
				.iter()
				.map(|(s, r)| Ok((s.clone(), class(r)?)))
				.collect::<Result<_>>()?,
			prefixes,
			head_hint_index,
			definitions: t.definitions,
			head_classes: t.head_classes,
			hint_classes: t.hint_classes,
			geonames_unknown: m.geonames_unknown_class_ids.into_iter().collect(),
			geonames_overrides,
			shared: m.shared_surfaces.into_iter().collect(),
			soft_targets: m.soft_targets,
		})
	}

	/// Whether the loaded mask file carries any soft-target distributions.
	pub fn has_soft_targets(&self) -> bool {
		!self.soft_targets.is_empty()
	}

	/// The source's reading, refusing a source the table doesn't map.
	fn source_class(&self, source: &str) -> Result<i64> {
		if let Some(&c) = self.sources.get(source) {
			return Ok(c);
		}
		self.prefixes
			.iter()
			.find(|(p, _)| source.starts_with(p.as_str()))
			.map(|(_, c)| *c)
			.ok_or_else(|| fail!("outcome_readings.json maps no reading for source {source:?}"))
	}

	/// The row's supervision target: a hard class id, a soft distribution over `head_classes`, or [`OutcomeTarget::Ignore`].
	pub fn target(&self, row: &Row) -> Result<OutcomeTarget> {
		let mut class = self.source_class(&row.source)?;
		if class == IGNORE_INDEX {
			return Ok(OutcomeTarget::Ignore);
		}
		let tags = row.span_triple()?.map(|s| s.tags.as_slice()).unwrap_or_default();
		if tags.len() == 1 && tags[0] == "postcode" {
			return Ok(OutcomeTarget::Ignore);
		}
		if row.source == "geonames-features" {
			let id = row
				.source_id
				.as_deref()
				.and_then(geonames_id)
				.ok_or_else(|| fail!("a geonames-features row has no GeoNames id: {:?}", row.source_id))?;
			if let Some(&override_class) = self.geonames_overrides.get(&id) {
				if override_class == IGNORE_INDEX {
					return Ok(OutcomeTarget::Ignore);
				}
				class = override_class;
			} else if self.geonames_unknown.contains(&id) {
				return Ok(OutcomeTarget::Ignore);
			}
		}
		if tags.len() == 1 {
			let folded = fold_surface(&row.raw);
			if let Some(probs) = self.soft_targets.get(&folded) {
				return Ok(OutcomeTarget::Soft(probs.clone()));
			}
			if self.shared.contains(&folded) {
				return Ok(OutcomeTarget::Ignore);
			}
		}
		Ok(OutcomeTarget::Hard(class))
	}

	/// The row's head class, or [`IGNORE_INDEX`] for a masked or soft-target row.
	pub fn id(&self, row: &Row) -> Result<i64> {
		match self.target(row)? {
			OutcomeTarget::Hard(c) => Ok(c),
			OutcomeTarget::Soft(_) | OutcomeTarget::Ignore => Ok(IGNORE_INDEX),
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::config::DataFiles;
	use mtf_sampler::SpanTriple;

	#[test]
	fn folds_as_the_mask_writer_does() {
		assert_eq!(fold_surface("  Mt.\t\tTabor  "), "mt. tabor");
		assert_eq!(fold_surface("MOUNT  TABOR"), "mount tabor");
	}

	#[test]
	fn reads_the_geonames_id() {
		assert_eq!(geonames_id("geonames-features-6776906-v+case-upper"), Some(6776906));
		assert_eq!(geonames_id("wof-admin-1"), None);
	}

	#[test]
	fn geonames_overrides_and_soft_targets_resolve_before_unknown_and_shared() {
		let files = DataFiles::discover();
		let dir = tempfile::tempdir().unwrap();
		let masks_path = dir.path().join("masks.json");
		let masks = serde_json::json!({
			"geonames_unknown_class_ids": [100, 200],
			"shared_surfaces": ["victoria", "springfield"],
			"geonames_feature_readings": {
				"100": "transit",
				"300": "venue"
			},
			"soft_targets": {
				"victoria": [0.0, 0.7, 0.0, 0.1, 0.1, 0.1]
			}
		});
		std::fs::write(&masks_path, masks.to_string()).unwrap();
		let readings = OutcomeReadings::load(&files.outcome_readings, &masks_path).unwrap();
		assert!(readings.has_soft_targets());

		let transit_idx = readings.head_classes.iter().position(|c| c == "transit").unwrap() as i64;
		let venue_idx = readings.head_classes.iter().position(|c| c == "venue").unwrap() as i64;

		let make_row = |raw: &str, source: &str, source_id: Option<&str>, tag: &str| Row {
			raw: raw.into(),
			tokens: vec![raw.into()],
			labels: vec![format!("B-{tag}")],
			country: Some("GB".into()),
			source: source.into(),
			source_id: source_id.map(str::to_owned),
			spans: Some(SpanTriple {
				starts: vec![0],
				ends: vec![raw.chars().count() as i64],
				tags: vec![tag.into()],
			}),
		};

		// Override takes precedence over geonames_unknown_class_ids.
		let row_transit = make_row(
			"Heathrow Airport",
			"geonames-features",
			Some("geonames-features-100-0"),
			"venue",
		);
		assert_eq!(readings.target(&row_transit).unwrap(), OutcomeTarget::Hard(transit_idx));
		assert_eq!(readings.id(&row_transit).unwrap(), transit_idx);

		// Unoverridden unknown GeoNames id stays ignored.
		let row_unknown = make_row(
			"Some Spot",
			"geonames-features",
			Some("geonames-features-200-0"),
			"venue",
		);
		assert_eq!(readings.target(&row_unknown).unwrap(), OutcomeTarget::Ignore);

		// Venue override works.
		let row_venue = make_row(
			"Hyde Park",
			"geonames-features",
			Some("geonames-features-300-0"),
			"venue",
		);
		assert_eq!(readings.target(&row_venue).unwrap(), OutcomeTarget::Hard(venue_idx));

		// Soft target takes precedence over shared_surfaces.
		let row_soft = make_row("  Victoria  ", "wof-admin", Some("wof-admin-1"), "locality");
		assert_eq!(
			readings.target(&row_soft).unwrap(),
			OutcomeTarget::Soft(vec![0.0, 0.7, 0.0, 0.1, 0.1, 0.1])
		);
		assert_eq!(readings.id(&row_soft).unwrap(), IGNORE_INDEX);

		// Shared surface without soft target stays ignored.
		let row_shared = make_row("Springfield", "wof-admin", Some("wof-admin-2"), "locality");
		assert_eq!(readings.target(&row_shared).unwrap(), OutcomeTarget::Ignore);
	}

	#[test]
	fn maps_the_seven_cjk_corpus_sources_to_their_readings() {
		let files = DataFiles::discover();
		let dir = tempfile::tempdir().unwrap();
		let masks_path = dir.path().join("masks.json");
		std::fs::write(
			&masks_path,
			serde_json::json!({
				"geonames_unknown_class_ids": [],
				"shared_surfaces": []
			})
			.to_string(),
		)
		.unwrap();
		let readings = OutcomeReadings::load(&files.outcome_readings, &masks_path).unwrap();
		let address_idx = readings.head_classes.iter().position(|c| c == "address").unwrap() as i64;
		let place_idx = readings.head_classes.iter().position(|c| c == "place").unwrap() as i64;

		let cases = [
			("overture-jp", "JP", "東京都港区芝公園4-2-8", "street", address_idx),
			("houjin-jp", "JP", "東京都千代田区霞が関1-1-1", "street", address_idx),
			("juso-kr", "KR", "서울특별시 중구 세종대로 110", "street", address_idx),
			("localdata-kr", "KR", "서울특별시 종로구 종로 1", "street", address_idx),
			("overture-tw", "TW", "臺北市信義區市府路1號", "street", address_idx),
			("gcis-tw", "TW", "臺北市中正區重慶南路一段122號", "street", address_idx),
			("coarse-placer-cn-units", "CN", "北京市海淀区", "locality", place_idx),
		];

		for (source, country, raw, tag, expected_idx) in cases {
			let row = Row {
				raw: raw.into(),
				tokens: vec![raw.into()],
				labels: vec![format!("B-{tag}")],
				country: Some(country.into()),
				source: source.into(),
				source_id: Some(format!("{source}-1")),
				spans: Some(SpanTriple {
					starts: vec![0],
					ends: vec![raw.chars().count() as i64],
					tags: vec![tag.into()],
				}),
			};
			assert_eq!(
				readings.target(&row).unwrap(),
				OutcomeTarget::Hard(expected_idx),
				"unexpected reading for {source}"
			);
		}
	}
}
