// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The export's check against the model: the Rust forward pass on recorded batches, written as ONNX feeds with
//! their expected outputs.
//!
//! The Python trainer's `verify_parity` runs the torch model and the exported graph on the same inputs. Here the Rust
//! encoder computes the expected outputs, one row per probe in eval mode, and
//! `packages/neural/tools/onnx/model-check.run.ts` runs the feeds through the graph `trainer-export` wrote and compares
//! every element. Every other probe passes the row's own address system as `locale_hint`, the rest the "no hint" id.
//! A char-path checkpoint's probes feed the record's `char_ids` in place of `input_ids`. A span-scorer checkpoint's
//! probes also expect its `span_scores`.

use crate::batch::TensorBatch;
use crate::compare::Record;
use crate::{fail, Result};
use mtf_channels::encoder::CHANNEL_NAMES;
use serde_json::{json, Map, Value};
use std::path::Path;
use tch::{Kind, Tensor};
use trainer_model::encoder::IGNORE_INDEX;
use trainer_model::layers::Mode;
use trainer_model::{CoarseEncoder, SchemaDefaults};

fn values_f32(t: &Tensor) -> Result<Vec<f32>> {
	Ok(Vec::<f32>::try_from(t.to_kind(Kind::Float).contiguous().view([-1]))?)
}

fn values_i64(t: &Tensor) -> Result<Vec<i64>> {
	Ok(Vec::<i64>::try_from(t.to_kind(Kind::Int64).contiguous().view([-1]))?)
}

fn feed(name: &str, t: &Tensor) -> Result<(String, Value)> {
	let dims = t.size();
	let value = if matches!(
		t.kind(),
		Kind::Int64 | Kind::Int | Kind::Int16 | Kind::Int8 | Kind::Uint8
	) {
		json!({"type": "int64", "dims": dims, "data": values_i64(t)?})
	} else {
		json!({"type": "float32", "dims": dims, "data": values_f32(t)?})
	};
	Ok((name.to_owned(), value))
}

/// Writes up to `rows` probes from the record's batches to `out`.
pub fn write_feeds(
	checkpoint: &Path,
	record: &Path,
	out: &Path,
	rows: usize,
	defaults: SchemaDefaults,
) -> Result<usize> {
	let mut model = CoarseEncoder::from_pretrained(checkpoint, defaults)?;
	model.mode = Mode::Eval;
	let record = Record::read(record)?;
	let systems = model.spec.num_address_systems;
	let dims = model.spec.channel_dims();
	let enabled: Vec<String> = CHANNEL_NAMES
		.iter()
		.zip(dims.iter())
		.filter(|(_, dim)| **dim > 0)
		.map(|(name, _)| (*name).to_owned())
		.collect();
	let mut probes = Vec::new();
	let mut b = 0;
	while probes.len() < rows {
		let prefix = format!("batch{b}.");
		if !record.has(&format!("{prefix}input_ids")) {
			break;
		}
		let batch = TensorBatch::from_named(|k| {
			let key = format!("{prefix}{k}");
			record
				.has(&key)
				.then(|| record.get(&key).expect("checked").shallow_clone())
		})?;
		for r in 0..batch.rows() {
			if probes.len() >= rows {
				break;
			}
			let one = |t: &Tensor| t.narrow(0, r, 1).copy();
			let row = TensorBatch {
				input_ids: one(&batch.input_ids),
				attention_mask: one(&batch.attention_mask),
				labels: one(&batch.labels),
				locale_ids: one(&batch.locale_ids),
				address_system_ids: one(&batch.address_system_ids),
				outcome_ids: one(&batch.outcome_ids),
				// A channel the checkpoint was built without has no input on the model or the graph, so a record from a
				// config with more channels feeds only the ones this checkpoint enables.
				channels: batch
					.channels
					.iter()
					.filter(|(n, _, _)| enabled.contains(n))
					.map(|(n, f, c)| (n.clone(), one(f), one(c)))
					.collect(),
				char_ids: batch.char_ids.as_ref().map(one),
				byte_ids: batch.byte_ids.as_ref().map(one),
				case_ids: batch.case_ids.as_ref().map(one),
				boundary_ids: batch.boundary_ids.as_ref().map(one),
				env_targets: batch.env_targets.as_ref().map(one),
				env_mask: batch.env_mask.as_ref().map(one),
				geo_targets: batch.geo_targets.as_ref().map(one),
				geo_mask: batch.geo_mask.as_ref().map(one),
				grammar_family_ids: batch.grammar_family_ids.as_ref().map(one),
				outcome_soft_targets: batch.outcome_soft_targets.as_ref().map(one),
				outcome_soft_mask: batch.outcome_soft_mask.as_ref().map(one),
				gold_span_starts: batch.gold_span_starts.as_ref().map(one),
				gold_span_lens: batch.gold_span_lens.as_ref().map(one),
				gold_span_types: batch.gold_span_types.as_ref().map(one),
				gold_span_mask: batch.gold_span_mask.as_ref().map(one),
			};
			if model.spec.use_char_embed && row.char_ids.is_none() {
				return Err(fail!(
					"the record's batches hold no char_ids for a char-path checkpoint"
				));
			}
			if model.spec.use_byte_stem && row.byte_ids.is_none() {
				return Err(fail!(
					"the record's batches hold no byte_ids for a byte-stem checkpoint"
				));
			}
			let own = row.address_system_ids.int64_value(&[0]);
			let hint = if probes.len() % 2 == 1 && own != IGNORE_INDEX {
				own
			} else {
				systems
			};
			let hint = Tensor::from_slice(&[hint]);
			let mut inputs = row.inputs();
			inputs.labels = None;
			inputs.locale_ids = None;
			inputs.address_system_ids = None;
			inputs.outcome_ids = None;
			inputs.grammar_family_ids = None;
			inputs.outcome_soft_targets = None;
			inputs.outcome_soft_mask = None;
			inputs.gold_span_starts = None;
			inputs.gold_span_lens = None;
			inputs.gold_span_types = None;
			inputs.gold_span_mask = None;
			inputs.env_targets = None;
			inputs.env_mask = None;
			inputs.geo_targets = None;
			inputs.geo_mask = None;
			if model.spec.use_locale_hint {
				inputs.locale_hint_ids = Some(hint.shallow_clone());
			}
			// Half the probes leave `outcome_hint` unfed, so the graph reads its stored −1; the rest feed a hint class.
			let outcome_hint = (model.spec.use_outcome_hint && probes.len() % 2 == 1).then(|| {
				let n = model.spec.outcome_hint_classes.len();
				Tensor::from_slice(&[((probes.len() / 2) % n) as i64])
			});
			inputs.outcome_hint_ids = outcome_hint.as_ref().map(Tensor::shallow_clone);
			let output = tch::no_grad(|| model.forward(&inputs))?;
			let mut feeds = Map::new();
			// The byte-stem or char graph declares `byte_ids` or `char_ids` in place of `input_ids`.
			let units = if model.spec.use_byte_stem {
				feed("byte_ids", row.byte_ids.as_ref().expect("checked"))?
			} else if model.spec.use_char_embed {
				feed("char_ids", row.char_ids.as_ref().expect("checked"))?
			} else {
				feed("input_ids", &row.input_ids)?
			};
			for (k, v) in [units, feed("attention_mask", &row.attention_mask)?] {
				feeds.insert(k, v);
			}
			if model.spec.use_byte_stem && model.spec.use_case_boundary_markers {
				if let Some(c) = &row.case_ids {
					let (k, v) = feed("case_ids", c)?;
					feeds.insert(k, v);
				}
				if let Some(b) = &row.boundary_ids {
					let (k, v) = feed("boundary_ids", b)?;
					feeds.insert(k, v);
				}
			}
			for (name, f, c) in &row.channels {
				let (k, v) = feed(&format!("{name}_features"), f)?;
				feeds.insert(k, v);
				let (k, v) = feed(&format!("{name}_confidence"), c)?;
				feeds.insert(k, v);
			}
			if model.spec.use_locale_hint {
				let (k, v) = feed("locale_hint", &hint)?;
				feeds.insert(k, v);
			}
			if let Some(h) = &outcome_hint {
				let (k, v) = feed("outcome_hint", h)?;
				feeds.insert(k, v);
			}
			let mut expected = Map::new();
			let (k, v) = feed("logits", &output.logits)?;
			expected.insert(k, v);
			if let Some(l) = &output.locale_logits {
				let (k, v) = feed("locale_logits", l)?;
				expected.insert(k, v);
			}
			if let Some(l) = &output.address_system_logits {
				let (k, v) = feed("address_system_logits", l)?;
				expected.insert(k, v);
			}
			if let Some(s) = &output.span_scores {
				let (k, v) = feed("span_scores", s)?;
				expected.insert(k, v);
			}
			if let Some(l) = &output.outcome_logits {
				let (k, v) = feed("outcome_logits", l)?;
				expected.insert(k, v);
			}
			if let Some(l) = &output.grammar_logits {
				let (k, v) = feed("grammar_logits", l)?;
				expected.insert(k, v);
			}
			if model.spec.export_ranker_hints {
				if let Some(env) = &output.environment_preds {
					let (k, v) = feed("environment_preds", env)?;
					expected.insert(k, v);
				}
			}
			probes.push(json!({"feeds": feeds, "expected": expected}));
		}
		b += 1;
	}
	if probes.is_empty() {
		return Err(fail!("the record holds no batches"));
	}
	let n = probes.len();
	std::fs::write(
		out,
		serde_json::to_string(&json!({"checkpoint": checkpoint.display().to_string(), "probes": probes}))?,
	)?;
	Ok(n)
}
