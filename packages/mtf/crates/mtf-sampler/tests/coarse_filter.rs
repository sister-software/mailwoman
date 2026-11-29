// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Coarse filtering checks `span_tags` on span-schema files so unspaced CJK rows with `["O"]` word-level
//! BIO labels are admitted when their span tags are active, while token-only files still filter on BIO labels.
mod common;

use arrow_array::builder::{Int64Builder, ListBuilder, StringBuilder};
use arrow_array::{ArrayRef, RecordBatch, StringArray};
use common::config;
use mtf_sampler::corpus_files::file_sha256;
use mtf_sampler::Sampler;
use parquet::arrow::ArrowWriter;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn strings(values: &[&str]) -> ArrayRef {
	Arc::new(StringArray::from(values.to_vec()))
}

fn string_lists(rows: &[&[&str]]) -> ArrayRef {
	let mut builder = ListBuilder::new(StringBuilder::new());
	for row in rows {
		for value in *row {
			builder.values().append_value(value);
		}
		builder.append(true);
	}
	Arc::new(builder.finish())
}

fn int_lists(rows: &[&[i64]]) -> ArrayRef {
	let mut builder = ListBuilder::new(Int64Builder::new());
	for row in rows {
		for &value in *row {
			builder.values().append_value(value);
		}
		builder.append(true);
	}
	Arc::new(builder.finish())
}

fn write_parquet(root: &Path, columns: Vec<(&'static str, ArrayRef, bool)>, row_count: usize) -> PathBuf {
	let corpus = root.join("corpus");
	let path = corpus.join("train/part-0000.parquet");
	std::fs::create_dir_all(path.parent().unwrap()).unwrap();
	let batch = RecordBatch::try_from_iter_with_nullable(columns).unwrap();
	let mut writer = ArrowWriter::try_new(std::fs::File::create(&path).unwrap(), batch.schema(), None).unwrap();
	writer.write(&batch).unwrap();
	writer.close().unwrap();
	let record = json!({"sha256": file_sha256(&path).unwrap(), "rows": row_count});
	std::fs::write(corpus.join("train/part-0000.RECORD.json"), record.to_string()).unwrap();
	corpus
}

#[test]
fn span_schema_admits_unspaced_cjk_rows_with_o_word_labels_and_active_span_tags() {
	let dir = tempfile::tempdir().unwrap();
	let corpus = write_parquet(
		dir.path(),
		vec![
			("raw", strings(&["中国北京市朝阳区", "无标签文本", "123"]), true),
			(
				"tokens",
				string_lists(&[&["中国北京市朝阳区"], &["无标签文本"], &["123"]]),
				true,
			),
			("labels", string_lists(&[&["O"], &["O"], &["O"]]), true),
			("span_starts", int_lists(&[&[0, 2, 5], &[], &[0]]), true),
			("span_ends", int_lists(&[&[2, 5, 8], &[], &[3]]), true),
			(
				"span_tags",
				string_lists(&[&["country", "region", "locality"], &[], &["house_number"]]),
				true,
			),
			("country", strings(&["CN", "CN", "CN"]), true),
			("source", strings(&["wof-admin", "wof-admin", "wof-admin"]), true),
			("source_id", strings(&["cn-1", "cn-2", "cn-3"]), true),
		],
		3,
	);

	let settings = json!({
		"country_weights": {"CN": 1.0},
		"source_weights": {"wof-admin": 1.0},
		"augment_exclude_sources": ["wof-admin"],
		"coarse_filter": true,
		"active_tags": ["country", "region", "locality"],
		"read_order": "stored",
	});
	let rows: Vec<_> = Sampler::open(&config(&corpus, settings), "train", 0, None)
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();

	assert_eq!(rows.len(), 1);
	assert_eq!(rows[0].raw, "中国北京市朝阳区");
	assert_eq!(rows[0].source_id.as_deref(), Some("cn-1"));
	assert_eq!(
		rows[0].spans.as_ref().unwrap().tags,
		vec!["country", "region", "locality"]
	);

	let sampled_settings = json!({
		"country_weights": {"CN": 1.0},
		"source_weights": {"wof-admin": 1.0},
		"coarse_filter": true,
		"active_tags": ["country", "region", "locality"],
		"shuffle_buffer": 4,
	});
	let sampled_rows: Vec<_> = Sampler::open(&config(&corpus, sampled_settings), "train", 0, Some(1))
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();
	assert_eq!(sampled_rows.len(), 1);
	assert_eq!(sampled_rows[0].raw, "中国北京市朝阳区");
}

#[test]
fn token_only_schema_still_filters_on_bio_labels() {
	let dir = tempfile::tempdir().unwrap();
	let corpus = write_parquet(
		dir.path(),
		vec![
			("raw", strings(&["Paris", "Unlabeled", "42"]), true),
			("tokens", string_lists(&[&["Paris"], &["Unlabeled"], &["42"]]), true),
			(
				"labels",
				string_lists(&[&["B-locality"], &["O"], &["B-house_number"]]),
				true,
			),
			("country", strings(&["FR", "FR", "FR"]), true),
			("source", strings(&["ban", "ban", "ban"]), true),
			("source_id", strings(&["fr-1", "fr-2", "fr-3"]), true),
		],
		3,
	);

	let settings = json!({
		"country_weights": {"FR": 1.0},
		"source_weights": {"ban": 1.0},
		"augment_exclude_sources": ["ban"],
		"coarse_filter": true,
		"active_tags": ["locality"],
		"read_order": "stored",
	});
	let rows: Vec<_> = Sampler::open(&config(&corpus, settings), "train", 0, None)
		.unwrap()
		.rows()
		.map(|r| r.unwrap())
		.collect();

	assert_eq!(rows.len(), 1);
	assert_eq!(rows[0].raw, "Paris");
	assert_eq!(rows[0].source_id.as_deref(), Some("fr-1"));
}
