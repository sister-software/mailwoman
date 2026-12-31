// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Cross-language parity check for `mtf_channels::byte_units::segment_byte_units` against
//! `test/fixtures/byte-units-parity.json`, plus end-to-end `Encoder::encode_byte_stem_rows` verification.

use mtf_channels::byte_units::{
	encode_boundary_ids, encode_byte_window, encode_case_ids, segment_byte_units, units_to_pieces, ByteUnit, CaseShape,
	UnitBoundary, BOUNDARY_PAD_ID, BOUNDARY_VOCAB_SIZE, BYTE_PAD_ID, BYTE_VOCAB_SIZE, CASE_PAD_ID, CASE_VOCAB_SIZE,
	DEFAULT_BYTE_WINDOW,
};
use mtf_channels::labels::{LabelTable, Spans};
use mtf_channels::{AnchorMode, Encoder, EncoderConfig, Lexicons, RowInput};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;

fn parse_case_shape(s: &str) -> CaseShape {
	match s {
		"caseless" => CaseShape::Caseless,
		"lower" => CaseShape::Lower,
		"upper" => CaseShape::Upper,
		"title" => CaseShape::Title,
		"mixed" => CaseShape::Mixed,
		other => panic!("unknown caseShape {other:?}"),
	}
}

fn parse_boundary(s: &str) -> UnitBoundary {
	match s {
		"edge" => UnitBoundary::Edge,
		"attached" => UnitBoundary::Attached,
		"space" => UnitBoundary::Space,
		"newline" => UnitBoundary::Newline,
		other => panic!("unknown boundary {other:?}"),
	}
}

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
	assert_eq!(doc["caseVocabSize"].as_u64().unwrap() as usize, CASE_VOCAB_SIZE);
	assert_eq!(doc["casePadId"].as_u64().unwrap() as u32, CASE_PAD_ID);
	assert_eq!(doc["boundaryVocabSize"].as_u64().unwrap() as usize, BOUNDARY_VOCAB_SIZE);
	assert_eq!(doc["boundaryPadId"].as_u64().unwrap() as u32, BOUNDARY_PAD_ID);

	let cases = doc["cases"].as_array().expect("cases array");
	assert!(cases.len() >= 25, "expected at least 25 multilingual cases");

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
				case_shape: parse_case_shape(u["caseShape"].as_str().unwrap()),
				left_boundary: parse_boundary(u["leftBoundary"].as_str().unwrap()),
				right_boundary: parse_boundary(u["rightBoundary"].as_str().unwrap()),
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
		let case_ids = encode_case_ids(&actual, 64);
		let boundary_ids = encode_boundary_ids(&actual, 64);
		assert_eq!(case_ids.len(), 64);
		assert_eq!(boundary_ids.len(), 64);
		for (i, u) in actual.iter().take(64).enumerate() {
			assert_eq!(case_ids[i], u.case_shape.id());
			assert_eq!(boundary_ids[i], u.boundary_id());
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
		route_features: false,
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

#[test]
fn encoder_encode_byte_stem_rows_preserves_adjacent_same_tag_span_boundaries() {
	let id_to_label = [
		"O",
		"B-region",
		"I-region",
		"B-subregion",
		"I-subregion",
		"B-dependent_locality",
		"I-dependent_locality",
		"B-street",
		"I-street",
		"B-house_number",
		"I-house_number",
	];
	let labels_map: HashMap<String, i64> = id_to_label
		.iter()
		.enumerate()
		.map(|(i, &label)| (label.to_owned(), i as i64))
		.collect();
	let table = LabelTable::new(
		&labels_map,
		&[
			"region".into(),
			"subregion".into(),
			"dependent_locality".into(),
			"street".into(),
			"house_number".into(),
		],
		-100,
	)
	.unwrap();
	let lexicons = Lexicons {
		labels: table,
		locales: vec!["KR".into()],
		anchor: None,
		gazetteer: None,
		country: None,
		street_type: None,
		locality_surface: None,
	};
	let config = EncoderConfig {
		max_length: 24,
		pad_id: 0,
		anchor_mode: AnchorMode::Gold,
		gazetteer_choreography: false,
		code_units: false,
		route_features: false,
	};
	let encoder = Encoder::new(&config, &lexicons, None).unwrap();

	// Spaced Korean with two adjacent `subregion` spans ("천안시", "동남구")
	// and two adjacent `dependent_locality` spans ("북면", "오곡리").
	let spaced_raw = "충청남도 천안시 동남구 북면 오곡리 368-2";
	let spaced_tags: Vec<String> = vec![
		"region".into(),
		"subregion".into(),
		"subregion".into(),
		"dependent_locality".into(),
		"dependent_locality".into(),
		"house_number".into(),
	];
	let spaced_row = RowInput {
		raw: spaced_raw,
		tokens: &[],
		labels: &[],
		spans: Some(Spans {
			starts: &[0, 5, 9, 13, 16, 20],
			ends: &[4, 8, 12, 15, 19, 25],
			tags: &spaced_tags,
		}),
	};

	// Unspaced Korean with two adjacent `subregion` spans ("안산시", "단원구").
	let unspaced_raw = "경기도안산시단원구풍도1길16";
	let unspaced_tags: Vec<String> = vec![
		"region".into(),
		"subregion".into(),
		"subregion".into(),
		"street".into(),
		"house_number".into(),
	];
	let unspaced_row = RowInput {
		raw: unspaced_raw,
		tokens: &[],
		labels: &[],
		spans: Some(Spans {
			starts: &[0, 3, 6, 9, 13],
			ends: &[3, 6, 9, 13, 15],
			tags: &unspaced_tags,
		}),
	};

	let out = encoder
		.encode_byte_stem_rows(&[spaced_row, unspaced_row], DEFAULT_BYTE_WINDOW)
		.unwrap();

	let decode_row = |row_idx: usize, len: usize| -> Vec<&'static str> {
		let start = row_idx * 24;
		out.batch.labels[start..start + len]
			.iter()
			.map(|&id| id_to_label[id as usize])
			.collect()
	};

	// Units: 충 청 남 도 | 천 안 시 | 동 남 구 | 북 면 | 오 곡 리 | 368 - 2 (18 units)
	let spaced_labels = decode_row(0, 18);
	assert_eq!(
		spaced_labels,
		vec![
			"B-region",
			"I-region",
			"I-region",
			"I-region",
			"B-subregion",          // 천
			"I-subregion",          // 안
			"I-subregion",          // 시
			"B-subregion",          // 동 (new subregion span!)
			"I-subregion",          // 남
			"I-subregion",          // 구
			"B-dependent_locality", // 북
			"I-dependent_locality", // 면
			"B-dependent_locality", // 오 (new dependent_locality span!)
			"I-dependent_locality", // 곡
			"I-dependent_locality", // 리
			"B-house_number",       // 368
			"I-house_number",       // -
			"I-house_number",       // 2
		]
	);

	// Units: 경 기 도 | 안 산 시 | 단 원 구 | 풍 도 1 길 | 16 (14 units)
	let unspaced_labels = decode_row(1, 14);
	assert_eq!(
		unspaced_labels,
		vec![
			"B-region",
			"I-region",
			"I-region",
			"B-subregion", // 안
			"I-subregion", // 산
			"I-subregion", // 시
			"B-subregion", // 단 (new subregion span!)
			"I-subregion", // 원
			"I-subregion", // 구
			"B-street",    // 풍
			"I-street",    // 도
			"I-street",    // 1
			"I-street",    // 길
			"B-house_number",
		]
	);

	// Legacy `encode_rows` (SentencePiece path) preserves its original tag-collapsing behavior for v8 parity.
	let legacy_row = RowInput {
		raw: spaced_raw,
		tokens: &[],
		labels: &[],
		spans: Some(Spans {
			starts: &[0, 5, 9, 13, 16, 20],
			ends: &[4, 8, 12, 15, 19, 25],
			tags: &spaced_tags,
		}),
	};
	let legacy = encoder
		.encode_rows(&[legacy_row], |_, raw| Ok(units_to_pieces(&segment_byte_units(raw))))
		.unwrap();
	let legacy_labels: Vec<&str> = legacy.labels[..18].iter().map(|&id| id_to_label[id as usize]).collect();
	assert_eq!(legacy_labels[4], "B-subregion");
	assert_eq!(legacy_labels[7], "I-subregion");
	assert_eq!(legacy_labels[10], "B-dependent_locality");
	assert_eq!(legacy_labels[12], "I-dependent_locality");
}
