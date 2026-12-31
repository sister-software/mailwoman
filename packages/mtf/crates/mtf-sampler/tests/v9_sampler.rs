// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Tests for v9 sampler capabilities: `AugmentMode::InPlace` (isolated PRNGs, zero-prob draw fix, 1-to-1 emission
//! with zero sibling clones, and in-place `drop_commas`/`double_space`/`line_breaks`/`accent_strip` transforms),
//! `ReadOrder::Stratified` (Tier 1 exact finite-epoch passes + Tier 2 temperature smoothing with floors), and
//! Walker/Vose $O(1)$ alias draw weights.

mod common;

use common::{config, fixture_row, tagged_row, write_corpus_parquet, WriteOptions};
use mtf_channels::labels::{whitespace_spans, Spans};
use mtf_sampler::augment::splice::{accent_strip_row, double_space_row, drop_commas_row, line_breaks_row};
use mtf_sampler::augment::{augment_row_in_place, PostcodeMoveOutcomes};
use mtf_sampler::mixture::compute_tier2_probabilities;
use mtf_sampler::pyrandom::{PyRandom, Seed};
use mtf_sampler::{AugmentMode, AugmentProbabilities, ReadOrder, Row, Sampler, SamplerConfig};
use serde_json::json;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

fn assert_row_invariants(row: &Row) {
	assert_eq!(
		row.tokens.len(),
		row.labels.len(),
		"tokens/labels parallel: {:?}",
		row.raw
	);
	let raw_chars: Vec<char> = row.raw.chars().collect();
	let token_chars: Vec<Vec<char>> = row.tokens.iter().map(|t| t.chars().collect()).collect();
	whitespace_spans(&raw_chars, &token_chars).expect("every token must sit in order in raw");
	if let Some(triple) = &row.spans {
		let spans = Spans {
			starts: &triple.starts,
			ends: &triple.ends,
			tags: &triple.tags,
		};
		spans
			.validated(&raw_chars)
			.expect("spans must stay valid after transform");
	}
}

#[test]
fn in_place_new_transforms_preserve_spans_and_tokens() {
	let row = tagged_row(
		"15 Rue de l'Église, Hôtel, 75001 Paris",
		&[
			("15".into(), "house_number"),
			("Rue".into(), "street"),
			("de".into(), "street"),
			("l'Église,".into(), "street"),
			("Hôtel,".into(), "venue"),
			("75001".into(), "postcode"),
			("Paris".into(), "locality"),
		],
		"FR",
		"ban",
	);
	assert_row_invariants(&row);

	let no_commas = drop_commas_row(&row).unwrap().expect("commas dropped");
	assert_eq!(no_commas.raw, "15 Rue de l'Église Hôtel 75001 Paris");
	assert_row_invariants(&no_commas);

	let doubled = double_space_row(&row).unwrap().expect("spaces doubled");
	assert_eq!(doubled.raw, "15  Rue  de  l'Église,  Hôtel,  75001  Paris");
	assert_row_invariants(&doubled);

	let broken = line_breaks_row(&row).unwrap().expect("line breaks inserted");
	assert!(broken.raw.contains('\n'), "expected newline in {:?}", broken.raw);
	assert_row_invariants(&broken);

	let stripped = accent_strip_row(&row).unwrap().expect("accents stripped");
	assert_eq!(stripped.raw, "15 Rue de l'Eglise, Hotel, 75001 Paris");
	assert_row_invariants(&stripped);

	// Decomposed combining diacritic U+0301 is also stripped with span retargeting.
	let nfd_row = tagged_row(
		"10 Cafe\u{0301} St, Paris",
		&[
			("10".into(), "house_number"),
			("Cafe\u{0301}".into(), "street"),
			("St,".into(), "street_suffix"),
			("Paris".into(), "locality"),
		],
		"FR",
		"ban",
	);
	let stripped_nfd = accent_strip_row(&nfd_row).unwrap().expect("combining mark stripped");
	assert_eq!(stripped_nfd.raw, "10 Cafe St, Paris");
	assert_row_invariants(&stripped_nfd);

	// Non-Latin scripts (Devanagari / Japanese kana / Hangul) are untouched by accent_strip_row.
	let hi = tagged_row(
		"12 महात्मा रोड, मुंबई 400001",
		&[
			("12".into(), "house_number"),
			("महात्मा".into(), "street"),
			("रोड,".into(), "street"),
			("मुंबई".into(), "locality"),
			("400001".into(), "postcode"),
		],
		"IN",
		"osm-in",
	);
	assert!(accent_strip_row(&hi).unwrap().is_none());
}

#[test]
fn in_place_augmentation_consumes_zero_rng_draws_when_probabilities_are_zero() {
	let row = fixture_row(0, "US", "alpha");
	let mut rng = PyRandom::new(Seed::Int(99));
	let expected_next = PyRandom::new(Seed::Int(99)).random();
	let out = augment_row_in_place(
		row.clone(),
		&mut rng,
		&AugmentProbabilities::default(),
		0.0,
		None,
		&mut PostcodeMoveOutcomes::default(),
	)
	.unwrap();
	assert_eq!(out, row);
	// Even directional and region drew nothing at probability 0.0.
	assert_eq!(rng.random(), expected_next);
}

#[test]
fn in_place_mode_isolates_rngs_and_emits_zero_sibling_clones() {
	let dir = tempfile::tempdir().unwrap();
	let corpus = dir.path().join("corpus");
	let rows: Vec<Row> = (0..600).map(|i| fixture_row(i, "US", "alpha")).collect();
	let source_ids: Vec<Option<String>> = (0..600).map(|i| Some(format!("id-{i}"))).collect();
	write_corpus_parquet(
		&rows,
		&corpus.join("train/alpha.parquet"),
		64,
		&WriteOptions {
			source_ids: Some(source_ids),
			..Default::default()
		},
	);

	let draw_with = |augment: serde_json::Value| -> Vec<Row> {
		let cfg = config(
			&corpus,
			json!({
				"country_weights": {"US": 1.0},
				"source_weights": {"alpha": 1.0},
				"augment_mode": "in_place",
				"augment": augment,
				"shuffle_buffer": 128,
			}),
		);
		assert_eq!(cfg.augment_mode, AugmentMode::InPlace);
		Sampler::open(&cfg, "train", 42, Some(512))
			.unwrap()
			.rows()
			.map(|r| r.unwrap())
			.collect()
	};

	let base = draw_with(json!({}));
	let aug = draw_with(json!({
		"directional": 0.5,
		"region": 0.5,
		"case": 0.3,
		"upper_case": 0.3,
		"drop_commas": 0.5,
		"double_space": 0.4,
		"line_breaks": 0.4,
		"accent_strip": 0.5,
	}));

	assert_eq!(base.len(), 512);
	assert_eq!(aug.len(), 512);

	// 1) Isolated PRNGs: exact same sequence of source_ids regardless of augmentation probabilities!
	let base_ids: Vec<&str> = base.iter().map(|r| r.source_id.as_deref().unwrap()).collect();
	let aug_ids: Vec<&str> = aug.iter().map(|r| r.source_id.as_deref().unwrap()).collect();
	assert_eq!(
		base_ids, aug_ids,
		"changing augment probs must not perturb mixture or shuffle order"
	);

	// 2) Zero sibling clones: all 512 rows in the batch have distinct source_ids!
	let unique: HashSet<&str> = aug_ids.iter().copied().collect();
	assert_eq!(
		unique.len(),
		512,
		"expected 512 distinct source_ids with zero sibling clones"
	);

	// 3) Augmentations actually fired and preserved every span & token invariant!
	let modified = base.iter().zip(&aug).filter(|(a, b)| a.raw != b.raw).count();
	assert!(
		modified > 200,
		"expected heavy in-place augmentation, only {modified}/512 changed"
	);
	for row in &aug {
		assert_row_invariants(row);
	}
}

#[test]
fn stratified_tier1_exact_pass_and_tier2_temperature_smoothing() {
	// Verify compute_tier2_probabilities exact water-filling math first.
	let probs = compute_tier2_probabilities(&[1_000_000, 10_000, 100], &[0.0, 0.0, 0.10], 0.4);
	let sum: f64 = probs.iter().sum();
	assert!((sum - 1.0).abs() < 1e-12);
	assert!((probs[2] - 0.10).abs() < 1e-12, "floor must bind exactly at 0.10");
	assert!(probs[0] > probs[1] && probs[1] > probs[2]);

	let dir = tempfile::tempdir().unwrap();
	let corpus = dir.path().join("corpus");

	// Tier 1: 100 distinct rows across two sources (60 + 40).
	let t1_a: Vec<Row> = (0..60).map(|i| fixture_row(i, "US", "t1-a")).collect();
	let t1_a_ids: Vec<Option<String>> = (0..60).map(|i| Some(format!("t1a-{i}"))).collect();
	let t1_b: Vec<Row> = (0..40).map(|i| fixture_row(i, "US", "t1-b")).collect();
	let t1_b_ids: Vec<Option<String>> = (0..40).map(|i| Some(format!("t1b-{i}"))).collect();

	// Tier 2: big (2000 rows) and small (200 rows) -> ratio 10:1; at alpha=0.4, 10^0.4 ≈ 2.512:1 (71.5% vs 28.5%).
	let t2_big: Vec<Row> = (0..2000).map(|i| fixture_row(i, "US", "t2-big")).collect();
	let t2_small: Vec<Row> = (0..200).map(|i| fixture_row(i, "US", "t2-small")).collect();

	write_corpus_parquet(
		&t1_a,
		&corpus.join("train/t1-a.parquet"),
		20,
		&WriteOptions {
			source_ids: Some(t1_a_ids),
			..Default::default()
		},
	);
	write_corpus_parquet(
		&t1_b,
		&corpus.join("train/t1-b.parquet"),
		20,
		&WriteOptions {
			source_ids: Some(t1_b_ids),
			..Default::default()
		},
	);
	write_corpus_parquet(
		&t2_big,
		&corpus.join("train/t2-big.parquet"),
		100,
		&WriteOptions::default(),
	);
	write_corpus_parquet(
		&t2_small,
		&corpus.join("train/t2-small.parquet"),
		50,
		&WriteOptions::default(),
	);

	// Part A: tier1_share = 1.0 -> exact finite-epoch pass visits every Tier 1 row once before repeating.
	let t1_only_cfg = config(
		&corpus,
		json!({
			"country_weights": {"US": 1.0},
			"read_order": "stratified",
			"augment_mode": "in_place",
			"tier1_sources": ["t1-a", "t1-b"],
			"tier1_share": 1.0,
			"shuffle_buffer": 32,
		}),
	);
	assert_eq!(t1_only_cfg.read_order, ReadOrder::Stratified);
	// First 100 rows = 1 exact Tier 1 pass (all 100 distinct ids!); next 100 rows = clean restart (all 100 again!).
	let two_passes: Vec<Row> = Sampler::open(&t1_only_cfg, "train", 7, Some(200))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();
	assert_eq!(two_passes.len(), 200);
	let mut counts: BTreeMap<String, usize> = BTreeMap::new();
	for r in &two_passes {
		*counts.entry(r.source_id.clone().unwrap()).or_default() += 1;
	}
	assert_eq!(counts.len(), 100, "every single Tier 1 row must be visited");
	// Every row should appear exactly twice across 2 full Tier 1 passes (modulo shuffle buffer boundary of 32).
	// Specifically, with shuffle_buffer=1, exact counts are 2 for every single row:
	let t1_exact_cfg = config(
		&corpus,
		json!({
			"country_weights": {"US": 1.0},
			"read_order": "stratified",
			"augment_mode": "in_place",
			"tier1_sources": ["t1-a", "t1-b"],
			"tier1_share": 1.0,
			"shuffle_buffer": 1,
		}),
	);
	let exact_two: Vec<Row> = Sampler::open(&t1_exact_cfg, "train", 7, Some(200))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();
	let first_pass: HashSet<&str> = exact_two[..100]
		.iter()
		.map(|r| r.source_id.as_deref().unwrap())
		.collect();
	let second_pass: HashSet<&str> = exact_two[100..]
		.iter()
		.map(|r| r.source_id.as_deref().unwrap())
		.collect();
	assert_eq!(first_pass.len(), 100, "pass 1 visits all 100 Tier 1 rows once");
	assert_eq!(
		second_pass.len(),
		100,
		"pass 2 restarts cleanly and visits all 100 Tier 1 rows once"
	);

	// Part B: tier1_share = 0.4, temperature_alpha = 0.4, spread_visit_rows = 32.
	let mixed_cfg = config(
		&corpus,
		json!({
			"country_weights": {"US": 1.0},
			"read_order": "stratified",
			"augment_mode": "in_place",
			"tier1_sources": ["t1-a", "t1-b"],
			"tier1_share": 0.4,
			"temperature_alpha": 0.4,
			"spread_visit_rows": 32,
			"shuffle_buffer": 64,
		}),
	);
	let drawn: Vec<Row> = Sampler::open(&mixed_cfg, "train", 11, Some(6_000))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();
	assert_eq!(drawn.len(), 6_000);
	let t1_count = drawn
		.iter()
		.filter(|r| r.source == "t1-a" || r.source == "t1-b")
		.count();
	let t2_big_count = drawn.iter().filter(|r| r.source == "t2-big").count();
	let t2_small_count = drawn.iter().filter(|r| r.source == "t2-small").count();

	let t1_frac = t1_count as f64 / drawn.len() as f64;
	assert!(
		(0.37..0.43).contains(&t1_frac),
		"expected Tier 1 share ~0.40, got {t1_frac:.4}"
	);
	let expected_t2_big = 2000f64.powf(0.4) / (2000f64.powf(0.4) + 200f64.powf(0.4));
	let observed_t2_big = t2_big_count as f64 / (t2_big_count + t2_small_count) as f64;
	assert!(
		(observed_t2_big - expected_t2_big).abs() < 0.03,
		"expected Tier 2 big share {expected_t2_big:.4}, got {observed_t2_big:.4}"
	);
}

fn lane_rows(source: &str, prefix: &str, n: usize) -> Vec<Row> {
	(0..n)
		.map(|i| Row {
			raw: format!("{prefix}{i} quiet lane"),
			tokens: vec![format!("{prefix}{i}"), "quiet".into(), "lane".into()],
			labels: vec!["O".into(); 3],
			country: Some("US".into()),
			source: source.into(),
			source_id: None,
			base_source_id: None,
			spans: None,
		})
		.collect()
}

fn write_weighted(path: &Path, rows: &[Row], draw_weights: Option<Vec<Option<f64>>>) {
	write_corpus_parquet(
		rows,
		path,
		16,
		&WriteOptions {
			without_spans: true,
			draw_weights,
			..Default::default()
		},
	);
}

#[test]
fn alias_draw_weights_match_exact_ratios_in_o1_across_single_and_multi_file_sources() {
	let dir = tempfile::tempdir().unwrap();
	let corpus = dir.path().join("corpus");

	// Multi-file source `alpha`: 40 heavy rows (weight 3.0) in one file, 40 light rows (default 1.0) in another.
	write_weighted(
		&corpus.join("train/alpha-heavy.parquet"),
		&lane_rows("alpha", "h", 40),
		Some(vec![Some(3.0); 40]),
	);
	write_weighted(
		&corpus.join("train/alpha-light.parquet"),
		&lane_rows("alpha", "l", 40),
		None,
	);
	// Single-file mixed-weight source `gamma`: half weight 10.0, half weight 1.0 (10:1 skew!).
	let gamma_rows = lane_rows("gamma", "g", 40);
	let gamma_weights: Vec<Option<f64>> = (0..40).map(|i| Some(if i < 20 { 10.0 } else { 1.0 })).collect();
	write_weighted(&corpus.join("train/gamma.parquet"), &gamma_rows, Some(gamma_weights));

	let cfg: SamplerConfig = config(
		&corpus,
		json!({
			"country_weights": {"US": 1.0},
			"read_order": "stratified",
			"augment_mode": "in_place",
			"temperature_alpha": 0.0,
			"coarse_filter": false,
			"shuffle_buffer": 1,
		}),
	);
	assert!(cfg.effective_use_alias_draw_weights());

	let rows: Vec<Row> = Sampler::open(&cfg, "train", 13, Some(20_000))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();

	// Check multi-file 3:1 ratio on `alpha`.
	let alpha_h = rows
		.iter()
		.filter(|r| r.source == "alpha" && r.raw.starts_with('h'))
		.count() as f64;
	let alpha_l = rows
		.iter()
		.filter(|r| r.source == "alpha" && r.raw.starts_with('l'))
		.count() as f64;
	let alpha_ratio = alpha_h / alpha_l;
	assert!(
		(2.7..3.3).contains(&alpha_ratio),
		"alias multi-file heavy/light ratio {alpha_h}/{alpha_l} = {alpha_ratio:.3}, expected ~3.0"
	);

	// Check single-file 10:1 skew on `gamma`.
	let gamma_heavy = rows
		.iter()
		.filter(|r| {
			r.source == "gamma"
				&& r.tokens[0]
					.strip_prefix('g')
					.and_then(|n| n.parse::<usize>().ok())
					.is_some_and(|i| i < 20)
		})
		.count() as f64;
	let gamma_light = rows.iter().filter(|r| r.source == "gamma").count() as f64 - gamma_heavy;
	let gamma_ratio = gamma_heavy / gamma_light;
	assert!(
		(8.8..11.2).contains(&gamma_ratio),
		"alias single-file 10:1 ratio {gamma_heavy}/{gamma_light} = {gamma_ratio:.3}, expected ~10.0"
	);
}

#[test]
fn stratified_tier1_multi_file_source_spreads_across_files_and_visits_every_row_once() {
	let dir = tempfile::tempdir().unwrap();
	let corpus = dir.path().join("corpus");

	// One Tier 1 source split across two files (1,024 rows per file, 1 row group per file),
	// so with the default 256-row visit floor each 512-row sweep spans one quarter and visits both files.
	let per_file = 1_024usize;
	let total = per_file * 2;
	let in_rows: Vec<Row> = (0..per_file).map(|i| fixture_row(i, "IN", "multi")).collect();
	let in_ids: Vec<Option<String>> = (0..per_file).map(|i| Some(format!("in-{i}"))).collect();
	let us_rows: Vec<Row> = (0..per_file).map(|i| fixture_row(i, "US", "multi")).collect();
	let us_ids: Vec<Option<String>> = (0..per_file).map(|i| Some(format!("us-{i}"))).collect();

	write_corpus_parquet(
		&in_rows,
		&corpus.join("train/multi-in.parquet"),
		per_file,
		&WriteOptions {
			source_ids: Some(in_ids),
			..Default::default()
		},
	);
	write_corpus_parquet(
		&us_rows,
		&corpus.join("train/multi-us.parquet"),
		per_file,
		&WriteOptions {
			source_ids: Some(us_ids),
			..Default::default()
		},
	);

	let cfg = config(
		&corpus,
		json!({
			"country_weights": {"IN": 1.0, "US": 1.0},
			"read_order": "stratified",
			"augment_mode": "in_place",
			"tier1_sources": ["multi"],
			"tier1_share": 1.0,
			"shuffle_buffer": 1,
		}),
	);

	let rows: Vec<Row> = Sampler::open(&cfg, "train", 19, Some((total * 2) as u64))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();
	assert_eq!(rows.len(), total * 2);

	let quarter = total / 4;
	for (pass_idx, pass) in [rows[..total].as_ref(), rows[total..].as_ref()].into_iter().enumerate() {
		let unique: HashSet<&str> = pass.iter().map(|r| r.source_id.as_deref().unwrap()).collect();
		assert_eq!(
			unique.len(),
			total,
			"pass {} must visit every row of both files once (got {} unique of {total})",
			pass_idx + 1,
			unique.len()
		);

		for q in 0..4 {
			let slice = &pass[q * quarter..(q + 1) * quarter];
			let in_count = slice.iter().filter(|r| r.country.as_deref() == Some("IN")).count();
			let us_count = slice.iter().filter(|r| r.country.as_deref() == Some("US")).count();
			assert!(
				in_count > 0 && us_count > 0,
				"pass {} quarter {} must draw from both files, got IN={in_count}, US={us_count}",
				pass_idx + 1,
				q + 1
			);
		}
	}
}
