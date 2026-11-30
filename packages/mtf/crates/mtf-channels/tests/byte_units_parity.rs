// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Cross-language parity check for `mtf_channels::byte_units::segment_byte_units` against
//! `test/fixtures/byte-units-parity.json`, plus end-to-end `Encoder::encode_byte_stem_rows` verification.

use mtf_channels::byte_units::{
	encode_byte_window, segment_byte_units, ByteUnit, BYTE_PAD_ID, BYTE_VOCAB_SIZE, DEFAULT_BYTE_WINDOW,
};
use mtf_channels::labels::LabelTable;
use mtf_channels::{AnchorMode, Encoder, EncoderConfig, Lexicons, RowInput};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;

fn read_fixture() -> Value {
	let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../test/fixtures/byte-units-parity.json");
	let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
	serde_json::from_str(&text).expect("valid fixture JSON")
}

#[test]
fn segment_byte_units_matches_shared_parity_fixture_byte_for_byte() {
	let doc = read_fixture();
	assert_eq!(doc["byteVocabSize"].as_u64().unwrap() as usize, BYTE_VOCAB_SIZE);
	assert_eq!(doc["bytePadId"].as_u64().unwrap() as u32, BYTE_PAD_ID);
	assert_eq!(doc["defaultByteWindow"].as_u64().unwrap() as usize, DEFAULT_BYTE_WINDOW);

	let cases = doc["cases"].as_array().expect("cases array");
	assert!(cases.len() >= 15, "expected at least 15 multilingual cases");

	for case in cases {
		let name = case["name"].as_str().unwrap();
		let text = case["text"].as_str().unwrap();
		let expected: Vec<ByteUnit> = case["units"]
			.as_array()
			.unwrap()
			.iter()
			.map(|u| ByteUnit {
				begin: u["begin"].as_u64().unwrap() as usize,
				end: u["end"].as_u64().unwrap() as usize,
				bytes: u["bytes"]
					.as_array()
					.unwrap()
					.iter()
					.map(|b| b.as_u64().unwrap() as u8)
					.collect(),
			})
			.collect();
		let actual = segment_byte_units(text);
		assert_eq!(actual, expected, "mismatch on parity case {name:?} ({text:?})");

		let chars: Vec<char> = text.chars().collect();
		for (u, exp_obj) in actual.iter().zip(case["units"].as_array().unwrap()) {
			let slice: String = chars[u.begin..u.end].iter().collect();
			assert_eq!(slice, exp_obj["text"].as_str().unwrap(), "case {name:?}");
		}

		let window = encode_byte_window(&actual, 64, DEFAULT_BYTE_WINDOW);
		assert_eq!(window.len(), 64 * DEFAULT_BYTE_WINDOW);
		for (i, u) in actual.iter().take(64).enumerate() {
			let row = &window[i * DEFAULT_BYTE_WINDOW..(i + 1) * DEFAULT_BYTE_WINDOW];
			let n = u.bytes.len().min(DEFAULT_BYTE_WINDOW);
			for (j, (&actual_byte, &expected_byte)) in row.iter().zip(u.bytes.iter()).take(n).enumerate() {
				assert_eq!(actual_byte, u32::from(expected_byte), "case {name:?} unit {i} byte {j}");
			}
			for &pad in &row[n..] {
				assert_eq!(pad, BYTE_PAD_ID, "case {name:?} unit {i} trailing pad");
			}
		}
	}
}

#[test]
fn encoder_encode_byte_stem_rows_projects_labels_and_byte_windows() {
	let labels_map: HashMap<String, i64> = [
		("O", 0),
		("B-house_number", 1),
		("I-house_number", 2),
		("B-street", 3),
		("I-street", 4),
		("B-locality", 5),
		("I-locality", 6),
		("B-postcode", 7),
		("I-postcode", 8),
	]
	.into_iter()
	.map(|(k, v)| (k.to_owned(), v))
	.collect();
	let table = LabelTable::new(
		&labels_map,
		&[
			"house_number".into(),
			"street".into(),
			"locality".into(),
			"postcode".into(),
		],
		-100,
	)
	.unwrap();
	let lexicons = Lexicons {
		labels: table,
		locales: vec!["US".into()],
		anchor: None,
		gazetteer: None,
		country: None,
		street_type: None,
		locality_surface: None,
	};
	let config = EncoderConfig {
		max_length: 16,
		pad_id: 0,
		anchor_mode: AnchorMode::Gold,
		gazetteer_choreography: false,
		code_units: false,
	};
	let encoder = Encoder::new(&config, &lexicons, None).unwrap();

	let raw = "12 महात्मा रोड, मुंबई 400001";
	let tokens: Vec<String> = vec![
		"12".into(),
		"महात्मा".into(),
		"रोड,".into(),
		"मुंबई".into(),
		"400001".into(),
	];
	let labels: Vec<String> = vec![
		"B-house_number".into(),
		"B-street".into(),
		"I-street".into(),
		"B-locality".into(),
		"B-postcode".into(),
	];
	let row = RowInput {
		raw,
		tokens: &tokens,
		labels: &labels,
		spans: None,
	};
	let out = encoder.encode_byte_stem_rows(&[row], DEFAULT_BYTE_WINDOW).unwrap();
	assert_eq!(out.batch.rows, 1);
	assert_eq!(out.batch.max_length, 16);
	assert_eq!(out.byte_window, DEFAULT_BYTE_WINDOW);
	assert_eq!(out.byte_ids.len(), 16 * DEFAULT_BYTE_WINDOW);
	// Units: "12", "महात्मा", "रोड", ",", "मुंबई", "400001" => 6 units
	assert_eq!(&out.batch.attention_mask[..6], &[1, 1, 1, 1, 1, 1]);
	assert_eq!(&out.batch.attention_mask[6..], &[0; 10]);
	assert_eq!(&out.batch.labels[..6], &[1, 3, 4, 4, 5, 7]);
	assert_eq!(&out.batch.labels[6..], &[-100; 10]);
}
