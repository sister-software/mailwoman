// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Lockstep parity test for the route-designator channel against `test/fixtures/route-parity.json`.
//!
//! `packages/neural/lib/channels/route-features.test.ts` replays the exact same fixture in
//! TypeScript so training (`mtf-channels`) and serving (`@mailwoman/neural`) cannot drift.

#![cfg(feature = "finders")]

use mtf_channels::finders::{PostalFinders, ROUTE_DECLARATIONS_HASH};
use mtf_channels::route::{channel, ROUTE_FEATURE_DIM};
use serde_json::Value;
use std::path::PathBuf;

fn read(relative: &str) -> String {
	let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(relative);
	std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn finders() -> PostalFinders {
	let postal_artifact = "../../../postcode/data/artifacts/postal.rca1";
	let postal_definition = "../../../postcode/data/definitions/postal.definition.json";
	let route_artifact = "../../../recognizer/data/artifacts/route.rca1";
	let route_definition = "../../../recognizer/data/definitions/route.definition.json";
	let postal_bytes = std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(postal_artifact)).unwrap();
	let route_bytes = std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(route_artifact)).unwrap();
	PostalFinders::load(
		&postal_bytes,
		postal_artifact,
		&read(postal_definition),
		postal_definition,
	)
	.unwrap()
	.with_route(&route_bytes, route_artifact, &read(route_definition), route_definition)
	.unwrap()
}

#[test]
fn pinned_route_declarations_hash_matches_committed_manifest() {
	let manifest: Value = serde_json::from_str(&read("../../../recognizer/data/manifests/route.json")).unwrap();
	assert_eq!(
		manifest["families"]["route"]["declarationsHash"].as_str().unwrap(),
		ROUTE_DECLARATIONS_HASH,
		"ROUTE_DECLARATIONS_HASH in finders.rs must match packages/recognizer/data/manifests/route.json"
	);
}

#[test]
fn every_route_parity_case_matches_from_recognition_to_features() {
	let finders = finders();
	let doc: Value = serde_json::from_str(&read("../../../../test/fixtures/route-parity.json")).unwrap();
	let cases = doc["cases"].as_array().unwrap();
	assert!(!cases.is_empty());
	for case in cases {
		let text = case["text"].as_str().unwrap();
		let spans: Vec<(usize, usize)> = case["spans"]
			.as_array()
			.unwrap()
			.iter()
			.map(|s| (s[0].as_u64().unwrap() as usize, s[1].as_u64().unwrap() as usize))
			.collect();
		let route_spans = finders.route_spans(text).unwrap();
		let painted = channel(&spans, &route_spans);
		for (i, (expected, confidence)) in case["features"]
			.as_array()
			.unwrap()
			.iter()
			.zip(case["confidence"].as_array().unwrap())
			.enumerate()
		{
			let expected: Vec<f64> = expected
				.as_array()
				.unwrap()
				.iter()
				.map(|v| v.as_f64().unwrap())
				.collect();
			assert_eq!(expected.len(), ROUTE_FEATURE_DIM);
			assert_eq!(painted.row(i), &expected[..], "{text:?} piece {i}");
			assert_eq!(
				painted.confidence[i],
				confidence.as_f64().unwrap(),
				"{text:?} piece {i}"
			);
		}
	}
}
