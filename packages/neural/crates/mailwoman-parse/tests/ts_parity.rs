// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Cross-runtime parity tests against TypeScript `NeuralAddressClassifier` pinned to
//! `{ spanProposer: "none", addressSystemConventions: "off", postcodeRepair: false, fst: null, placetypePair: "off" }`.

use std::collections::BTreeMap;
use std::path::PathBuf;

use mailwoman_parse::spans::{emit_spans, project_flat_components, TokenTag};
use mailwoman_parse::{normalize_input_case, ParseOptions, Parser};
use mtf_channels::byte_units::segment_byte_units;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct ParityFixture {
    model_version: String,
    cases: Vec<ParityCase>,
}

#[derive(Debug, Deserialize)]
struct ParityCase {
    id: String,
    input: String,
    locale: Option<String>,
    outcome_hint: Option<String>,
    normalized_text: String,
    tokens: Vec<ExpectedToken>,
    spans: Vec<ExpectedSpan>,
    components: BTreeMap<String, String>,
    locale_country: Option<String>,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
struct ExpectedToken {
    text: String,
    label: String,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
struct ExpectedSpan {
    tag: String,
    value: String,
}

fn load_fixture() -> ParityFixture {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/parity-v1010.json");
    let raw = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    serde_json::from_str(&raw).unwrap_or_else(|e| panic!("failed to parse {}: {e}", path.display()))
}

fn locate_shipped_model_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("MAILWOMAN_PARSE_TEST_MODEL_DIR") {
        let p = PathBuf::from(dir);
        if p.join("model.mwn1").is_file() {
            return Some(p);
        }
    }
    if let Some(overlay) = std::env::var_os("MAILWOMAN_WEIGHTS_OVERLAY_ROOT") {
        let p = PathBuf::from(overlay).join("en-us");
        if p.join("model.mwn1").is_file() {
            return Some(p);
        }
    }
    if let Some(root) = std::env::var_os("MAILWOMAN_DATA_ROOT") {
        let p = PathBuf::from(root).join("weights/en-us");
        if p.join("model.mwn1").is_file() {
            return Some(p);
        }
    }
    None
}

/// Always runs in CI with zero external model weights: verifies case normalization,
/// byte-stem segmentation, span emission/trimming, and flat component projection against
/// every frozen TypeScript reference case.
#[test]
fn frozen_fixture_offline_stages_match_ts() {
    let fixture = load_fixture();
    assert_eq!(fixture.model_version, "14.0.0");
    assert!(
        fixture.cases.len() >= 20,
        "expected at least 20 parity cases, found {}",
        fixture.cases.len()
    );

    for case in &fixture.cases {
        let norm = normalize_input_case(&case.input);
        assert_eq!(
            norm, case.normalized_text,
            "case {}: normalize_input_case mismatch",
            case.id
        );

        let units = segment_byte_units(&norm);
        let mut char_to_byte: Vec<usize> = norm.char_indices().map(|(b, _)| b).collect();
        char_to_byte.push(norm.len());

        assert_eq!(
            units.len(),
            case.tokens.len(),
            "case {}: byte unit count mismatch",
            case.id
        );
        let mut synthetic_tokens = Vec::with_capacity(units.len());
        for (u, expected) in units.iter().zip(case.tokens.iter()) {
            let start = char_to_byte[u.begin];
            let end = char_to_byte[u.end];
            let text = &norm[start..end];
            assert_eq!(
                text, expected.text,
                "case {}: byte unit text mismatch",
                case.id
            );
            synthetic_tokens.push(TokenTag {
                text: text.to_string(),
                label: expected.label.clone(),
                start,
                end,
                char_start: u.begin,
                char_end: u.end,
                confidence: 1.0,
            });
        }

        let spans = emit_spans(&norm, &synthetic_tokens);
        let got_spans: Vec<ExpectedSpan> = spans
            .iter()
            .map(|s| ExpectedSpan {
                tag: s.tag.as_str().to_string(),
                value: s.value.clone(),
            })
            .collect();
        assert_eq!(
            got_spans, case.spans,
            "case {}: span emission mismatch",
            case.id
        );

        let flat = project_flat_components(&spans);
        let got_map: BTreeMap<String, String> = flat
            .to_map()
            .into_iter()
            .map(|(k, v)| (k.as_str().to_string(), v))
            .collect();
        assert_eq!(
            got_map, case.components,
            "case {}: flat component projection mismatch",
            case.id
        );
    }
}

/// Live end-to-end parity test against staged `v10.1.0` `model.mwn1` weights.
///
/// Runs automatically when `MAILWOMAN_PARSE_TEST_MODEL_DIR`, `MAILWOMAN_WEIGHTS_OVERLAY_ROOT`,
/// or `MAILWOMAN_DATA_ROOT` points to a directory containing `model.mwn1`. Set
/// `MAILWOMAN_PARSE_REQUIRE_LIVE_PARITY=1` to fail if `model.mwn1` is unavailable.
#[test]
fn shipped_full_model_bit_identical_parity_against_ts() {
    let Some(model_dir) = locate_shipped_model_dir() else {
        if std::env::var("MAILWOMAN_PARSE_REQUIRE_LIVE_PARITY").as_deref() == Ok("1") {
            panic!("MAILWOMAN_PARSE_REQUIRE_LIVE_PARITY=1 but no v10.1.0 model.mwn1 directory was found");
        }
        eprintln!(
            "skipping live v10.1.0 parity test (set MAILWOMAN_PARSE_TEST_MODEL_DIR to a directory with model.mwn1)"
        );
        return;
    };

    let fixture = load_fixture();
    let parser = Parser::from_dir(&model_dir)
        .unwrap_or_else(|e| panic!("Parser::from_dir({}) failed: {e}", model_dir.display()));
    assert_eq!(parser.model_version(), Some(fixture.model_version.as_str()));

    let mut exact_matches = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for case in &fixture.cases {
        let out = parser
            .parse_with_options(
                &case.input,
                &ParseOptions {
                    locale: case.locale.as_deref(),
                    outcome_hint: case.outcome_hint.as_deref(),
                    case_normalization: true,
                },
            )
            .unwrap_or_else(|e| panic!("case {} failed to parse: {e}", case.id));

        let got_tokens: Vec<ExpectedToken> = out
            .tokens
            .iter()
            .map(|t| ExpectedToken {
                text: t.text.clone(),
                label: t.label.clone(),
            })
            .collect();
        let got_spans: Vec<ExpectedSpan> = out
            .spans
            .iter()
            .map(|s| ExpectedSpan {
                tag: s.tag.as_str().to_string(),
                value: s.value.clone(),
            })
            .collect();
        let got_components: BTreeMap<String, String> = out
            .components
            .to_map()
            .into_iter()
            .map(|(k, v)| (k.as_str().to_string(), v))
            .collect();
        let got_locale_country = out.locale_country.as_ref().map(|lc| lc.country.clone());

        if out.normalized_text == case.normalized_text
            && got_tokens == case.tokens
            && got_spans == case.spans
            && got_components == case.components
            && got_locale_country == case.locale_country
        {
            exact_matches += 1;
        } else {
            failures.push(format!(
				"case {} ({:?}):\n  norm: got {:?} vs exp {:?}\n  tokens: got {:?}\n          exp {:?}\n  spans: got {:?}\n         exp {:?}\n  components: got {:?}\n              exp {:?}\n  locale_country: got {:?} vs exp {:?}",
				case.id,
				case.input,
				out.normalized_text,
				case.normalized_text,
				got_tokens,
				case.tokens,
				got_spans,
				case.spans,
				got_components,
				case.components,
				got_locale_country,
				case.locale_country,
			));
        }
    }

    assert!(
        failures.is_empty(),
        "parity mismatches ({exact_matches}/{} exact):\n{}",
        fixture.cases.len(),
        failures.join("\n")
    );
    assert_eq!(exact_matches, fixture.cases.len());
}
