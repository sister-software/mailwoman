// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! End-to-end verification of the Mailwoman v9 architecture across `trainer-model`, `trainer-loop`, and
//! `trainer-export`: ByteStem + rel_pos_bias + layer-2 grammar posterior + SMEAR LoRA/FiLM + SemiMarkovCrf +
//! LinearChainCrf + disentangled outcome_head (attention pooling, parent-only hints, hint-leak masking, soft targets,
//! class weights) + all 6 soft channels + stage3-intl labels + fp32 ONNX export + dynamic qint8 quantization.

#![recursion_limit = "256"]

use serde_json::json;
use std::collections::HashSet;
use tch::{Device, Kind, Tensor};
use trainer_export::checkpoint::read_checkpoint;
use trainer_export::config::ModelConfig;
use trainer_export::export::{export_checkpoint, ExportOptions};
use trainer_export::quantize::quantize_dynamic_qint8;
use trainer_export::span::{crf_transitions, semi_crf_transitions};
use trainer_loop::batch::TensorBatch;
use trainer_loop::config::DataFiles;
use trainer_loop::supervised::evaluate;
use trainer_model::encoder::IGNORE_INDEX;
use trainer_model::layers::Mode;
use trainer_model::{CoarseEncoder, EncoderInputs, EncoderSpec, SchemaDefaults};

static GENERATOR: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn seeded(seed: i64) -> std::sync::MutexGuard<'static, ()> {
	let guard = GENERATOR.lock().unwrap_or_else(|e| e.into_inner());
	tch::manual_seed(seed);
	guard
}

fn strings(values: &[&str]) -> Vec<String> {
	values.iter().map(|s| (*s).to_owned()).collect()
}

fn v9_spec() -> (EncoderSpec, Vec<String>, Vec<Vec<String>>) {
	let files = DataFiles::discover();
	let schema = trainer_loop::batch::read_label_schema(&files).unwrap();
	let labels = schema.set("stage3-intl").unwrap().bio_labels.clone();
	assert_eq!(labels.len(), 49, "stage3-intl has 49 BIO labels");
	let conventions = schema.conventions_by_locale();
	let num_locales = schema.locale_countries.len() as i64;
	let model = json!({
		"hidden_size": 32,
		"num_hidden_layers": 3,
		"num_attention_heads": 4,
		"intermediate_size": 64,
		"max_position_embeddings": 8,
		"hidden_dropout_prob": 0.0,
		"use_crf": true,
		"crf_loss_weight": 0.1,
		"use_phrase_priors": false,
		"use_postcode_anchor": true,
		"use_gazetteer_anchor": true,
		"use_country_anchor": true,
		"use_street_type_anchor": true,
		"use_locality_surface_anchor": true,
		"use_code_unit_anchor": true,
		"use_route_anchor": true,
		"use_conventions_loss_mask": true,
		"use_span_scorer": true,
		"span_loss_weight": 0.3,
		"span_dim": 16,
		"max_span": 4,
		"use_address_system_head": true,
		"address_system_loss_weight": 0.2,
		"use_locale_hint": true,
		"locale_hint_drop_prob": 0.5,
		"locale_hint_noise_prob": 0.05,
		"use_byte_stem": true,
		"byte_embed_dim": 16,
		"byte_kernel_sizes": [1, 3, 5],
		"use_rel_pos_bias": true,
		"rel_pos_max_dist": 8,
		"use_grammar_smear": true,
		"grammar_layer": 1,
		"num_grammar_families": 4,
		"smear_rank": 4,
		"smear_start_layer": 2,
		"grammar_loss_weight": 0.2,
		"use_outcome_hint": true,
		"outcome_hint_prob": 0.5,
		"outcome_hint_noise_prob": 0.15,
		"outcome_hint_parent_only": true,
		"outcome_mask_loss_on_hint": true,
		"use_outcome_head": true,
		"outcome_loss_weight": 0.2,
		"use_outcome_attn_pool": true,
		"outcome_class_weights": {
			"address": 1.0,
			"place": 1.0,
			"postal": 1.0,
			"natural": 2.0,
			"venue": 1.5,
			"transit": 3.0
		}
	});
	let head_classes = strings(&["address", "place", "postal", "natural", "venue", "transit"]);
	let hint_classes = strings(&[
		"address",
		"address.street",
		"place",
		"postal",
		"natural",
		"natural.mountain",
		"venue",
		"transit",
	]);
	let spec = EncoderSpec::from_model_section(
		model.as_object().unwrap(),
		257,
		256,
		0,
		&labels,
		"stage3-intl",
		num_locales,
		4,
		&conventions,
	)
	.unwrap()
	.with_byte_window(12)
	.unwrap()
	.with_grammar_families(&[0, 1, 2, 3])
	.unwrap()
	.with_outcome_classes(
		&hint_classes,
		&head_classes,
		&json!({"revision": "test", "sha256": "abc"}),
	)
	.unwrap();
	(spec, labels, conventions)
}

fn v9_batch(spec: &EncoderSpec, seq_len: i64) -> TensorBatch {
	let b = 2i64;
	let w = spec.byte_window;
	let mut bytes = vec![256i64; (b * seq_len * w) as usize];
	for row in 0..b {
		let live = if row == 0 { seq_len } else { seq_len - 1 };
		for pos in 0..live {
			let base = ((row * seq_len + pos) * w) as usize;
			bytes[base] = 65 + (pos % 26);
			bytes[base + 1] = 97 + ((pos + row) % 26);
		}
	}
	let mut mask = vec![1i64; (b * seq_len) as usize];
	mask[(2 * seq_len - 1) as usize] = 0;

	let mut labels = vec![0i64; (b * seq_len) as usize];
	labels[0] = 1;
	labels[1] = 2;
	labels[seq_len as usize] = 3;
	labels[(2 * seq_len - 1) as usize] = IGNORE_INDEX;

	let mut starts = vec![0i64; (b * seq_len) as usize];
	let mut lens = vec![0i64; (b * seq_len) as usize];
	let mut types = vec![0i64; (b * seq_len) as usize];
	let mut seg_mask = vec![0i64; (b * seq_len) as usize];
	// Row 0: [0..2) type 1, then O segments for remaining positions.
	starts[0] = 0;
	lens[0] = 1; // length 2 => len - 1 = 1
	types[0] = 1;
	seg_mask[0] = 1;
	for k in 1..(seq_len - 1) as usize {
		starts[k] = (k + 1) as i64;
		lens[k] = 0;
		types[k] = 0;
		seg_mask[k] = 1;
	}
	// Row 1: [0..1) type 2, then O segments up to seq_len - 1.
	let r1 = seq_len as usize;
	starts[r1] = 0;
	lens[r1] = 0;
	types[r1] = 2;
	seg_mask[r1] = 1;
	for k in 1..(seq_len - 1) as usize {
		starts[r1 + k] = k as i64;
		lens[r1 + k] = 0;
		types[r1 + k] = 0;
		seg_mask[r1 + k] = 1;
	}

	let dims = spec.channel_dims();
	let channels: Vec<(String, Tensor, Tensor)> = mtf_channels::encoder::CHANNEL_NAMES
		.iter()
		.zip(dims.iter())
		.filter(|(_, &d)| d > 0)
		.map(|(name, &d)| {
			(
				(*name).to_owned(),
				Tensor::ones([b, seq_len, d], (Kind::Float, Device::Cpu)) * 0.25,
				Tensor::ones([b, seq_len], (Kind::Float, Device::Cpu)) * 0.5,
			)
		})
		.collect();

	TensorBatch {
		input_ids: Tensor::zeros([b, seq_len], (Kind::Int64, Device::Cpu)),
		attention_mask: Tensor::from_slice(&mask).view([b, seq_len]),
		labels: Tensor::from_slice(&labels).view([b, seq_len]),
		locale_ids: Tensor::from_slice(&[0i64, 1]),
		address_system_ids: Tensor::from_slice(&[1i64, 3]),
		outcome_ids: Tensor::from_slice(&[0i64, 5]),
		channels,
		char_ids: None,
		byte_ids: Some(Tensor::from_slice(&bytes).view([b, seq_len, w])),
		case_ids: None,
		boundary_ids: None,
		env_targets: None,
		env_mask: None,
		geo_targets: None,
		geo_mask: None,
		grammar_family_ids: Some(Tensor::from_slice(&[1i64, 3])),
		outcome_soft_targets: None,
		outcome_soft_mask: None,
		gold_span_starts: Some(Tensor::from_slice(&starts).view([b, seq_len])),
		gold_span_lens: Some(Tensor::from_slice(&lens).view([b, seq_len])),
		gold_span_types: Some(Tensor::from_slice(&types).view([b, seq_len])),
		gold_span_mask: Some(Tensor::from_slice(&seg_mask).view([b, seq_len])),
	}
}

fn validate_graph(model: &trainer_export::onnx::ModelProto) {
	let graph = model.graph.as_ref().expect("model has graph");
	assert!(!graph.node.is_empty());
	assert!(!graph.value_info.is_empty(), "shape inference populated value_info");
	let mut defined: HashSet<&str> = graph.input.iter().filter_map(|i| i.name.as_deref()).collect();
	defined.extend(graph.initializer.iter().filter_map(|t| t.name.as_deref()));
	for node in &graph.node {
		for inp in &node.input {
			if !inp.is_empty() {
				assert!(
					defined.contains(inp.as_str()),
					"node {:?} ({:?}) reads undefined tensor {inp:?}",
					node.name,
					node.op_type
				);
			}
		}
		for out in &node.output {
			if !out.is_empty() {
				defined.insert(out.as_str());
			}
		}
	}
	for out in &graph.output {
		let name = out.name.as_deref().unwrap();
		assert!(defined.contains(name), "declared output {name:?} is never produced");
	}
}

#[test]
fn v9_full_model_trains_evaluates_exports_and_quantizes_end_to_end() {
	let _guard = seeded(99);
	let (spec, labels, conventions) = v9_spec();
	assert_eq!(
		spec.outcome_hint_classes.len(),
		spec.outcome_head_classes.len(),
		"outcome_hint_parent_only restricts hint rows to parent classes"
	);
	let mut model = CoarseEncoder::new(spec.clone()).unwrap();
	assert!(
		model.graph_capture_blocker().is_none(),
		"ByteStem + vectorized SemiMarkovCrf is CUDA-graph compatible"
	);
	assert!(model.token_embeddings.is_none());
	// Sequence length 10 exceeds max_position_embeddings=8, proving rel_pos_bias omits position_embeddings cap.
	let batch = v9_batch(&spec, 10);

	// 1. Forward + backward step with hard + soft outcome targets and vectorized span loss.
	let mut train_inputs = batch.inputs();
	train_inputs.outcome_ids = Some(Tensor::from_slice(&[5i64, IGNORE_INDEX]));
	train_inputs.outcome_soft_targets =
		Some(Tensor::from_slice(&[0.0f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.5, 0.0, 0.2, 0.1, 0.1]).view([2, 6]));
	train_inputs.outcome_soft_mask = Some(Tensor::from_slice(&[0i64, 1]));
	let out = model.forward(&train_inputs).unwrap();
	assert_eq!(out.logits.size(), [2, 10, 49]);
	assert_eq!(out.grammar_logits.as_ref().unwrap().size(), [2, 4]);
	assert_eq!(out.outcome_logits.as_ref().unwrap().size(), [2, 6]);
	assert_eq!(out.span_scores.as_ref().unwrap().size(), [2, 10, 4, 25]);
	let term_names: Vec<&str> = out.terms.iter().map(|(n, _)| *n).collect();
	for expected in ["ce", "crf", "span", "address_system", "grammar", "outcome"] {
		assert!(
			term_names.contains(&expected),
			"missing term {expected} in {term_names:?}"
		);
	}
	out.loss.unwrap().backward();
	for name in [
		"byte_stem.byte_embeddings.weight",
		"byte_stem.convs.0.weight",
		"byte_stem.proj.weight",
		"blocks.0.attn.rel_pos_bias.weight",
		"grammar_head.weight",
		"grammar_hint_prior.weight",
		"smear.2.film.weight",
		"smear.2.lora_down",
		"smear.2.lora_up",
		"outcome_attn_query.weight",
		"outcome_head.weight",
		"span_scorer.start_proj.weight",
		"semi_crf.transitions",
		"crf.transitions",
	] {
		let g = model.store.get(name).unwrap().grad();
		assert!(g.defined(), "{name} received no gradient");
		assert!(g.isfinite().all().int64_value(&[]) == 1, "{name} gradient non-finite");
	}

	// 2. Verify outcome_mask_loss_on_hint excludes rows whose layer-0 outcome_hint was shown.
	model.mode = Mode::Eval;
	let mut leak_inputs = EncoderInputs {
		outcome_hint_ids: Some(Tensor::from_slice(&[0i64, -1])), // row 0 shown, row 1 no_hint
		..batch.inputs()
	};
	leak_inputs.outcome_ids = Some(Tensor::from_slice(&[0i64, 5]));
	let leak_out = tch::no_grad(|| model.forward(&leak_inputs)).unwrap();
	let observed_outcome_loss = leak_out
		.terms
		.iter()
		.find(|(n, _)| *n == "outcome")
		.unwrap()
		.1
		.double_value(&[]);
	let row1_logits = leak_out.outcome_logits.as_ref().unwrap().get(1);
	let expected_row1_ce = -row1_logits.log_softmax(-1, Kind::Float).double_value(&[5]);
	assert!(
		(observed_outcome_loss - expected_row1_ce).abs() < 1e-5,
		"outcome_mask_loss_on_hint: observed {observed_outcome_loss} vs row-1-only {expected_row1_ce}"
	);

	// 3. Verify evaluate() emits all auxiliary accuracies and per-term validation losses.
	let files = DataFiles::discover();
	let schema = trainer_loop::batch::read_label_schema(&files).unwrap();
	let val_metrics = evaluate(&mut model, &[batch], &labels, &schema.locale_countries).unwrap();
	for key in [
		"val_loss",
		"macro_f1",
		"address_system_acc",
		"grammar_acc",
		"outcome_acc",
		"outcome_f1.address",
		"outcome_f1.transit",
		"val_ce",
		"val_crf",
		"val_span",
		"val_outcome",
		"val_grammar",
		"val_address_system",
	] {
		assert!(
			val_metrics.get(key).is_some_and(|v| v.is_finite()),
			"evaluate() missing finite {key}: {val_metrics:?}"
		);
	}

	// 4. Checkpoint save -> reload -> fp32 ONNX export -> dynamic qint8 quantization.
	let dir = tempfile::tempdir().unwrap();
	trainer_model::checkpoint::write_model(dir.path(), &model.store, &model.spec).unwrap();
	let defaults = SchemaDefaults {
		labels: &labels,
		conventions: &conventions,
	};
	let mut reloaded = CoarseEncoder::from_pretrained(dir.path(), defaults).unwrap();
	reloaded.mode = Mode::Eval;
	let a = tch::no_grad(|| model.forward(&leak_inputs)).unwrap();
	let b = tch::no_grad(|| reloaded.forward(&leak_inputs)).unwrap();
	assert!(a.logits.equal(&b.logits));
	assert!(a.grammar_logits.unwrap().equal(&b.grammar_logits.unwrap()));
	assert!(a.outcome_logits.unwrap().equal(&b.outcome_logits.unwrap()));

	let fp32 = export_checkpoint(dir.path(), &ExportOptions::default()).unwrap();
	validate_graph(&fp32);
	let fp32_graph = fp32.graph.as_ref().unwrap();
	let input_names: Vec<&str> = fp32_graph.input.iter().map(|v| v.name.as_deref().unwrap()).collect();
	assert_eq!(input_names[0], "byte_ids");
	assert!(input_names.contains(&"anchor_features"));
	assert!(input_names.contains(&"code_unit_features"));
	assert!(input_names.contains(&"route_features"));
	assert!(input_names.contains(&"route_confidence"));
	assert!(input_names.contains(&"locale_hint"));
	assert!(input_names.contains(&"outcome_hint"));
	let output_names: Vec<&str> = fp32_graph.output.iter().map(|v| v.name.as_deref().unwrap()).collect();
	assert_eq!(
		output_names,
		vec![
			"logits",
			"span_scores",
			"address_system_logits",
			"outcome_logits",
			"grammar_logits"
		]
	);

	// CRF and Semi-CRF transition sidecars both extract cleanly.
	let cfg = ModelConfig::read(&dir.path().join("config.json")).unwrap();
	let state = read_checkpoint(dir.path()).unwrap();
	let crf_sidecar = crf_transitions(&cfg, &state).unwrap().expect("crf sidecar");
	assert_eq!(crf_sidecar.transitions.len(), 49);
	assert_eq!(crf_sidecar.start_transitions.len(), 49);
	let semi_sidecar = semi_crf_transitions(&cfg, &state).unwrap().expect("semi-crf sidecar");
	assert_eq!(semi_sidecar.segment_types.len(), 25);

	let int8 = quantize_dynamic_qint8(fp32).unwrap();
	validate_graph(&int8);
	let int8_graph = int8.graph.as_ref().unwrap();
	let count = |op: &str| {
		int8_graph
			.node
			.iter()
			.filter(|n| n.op_type.as_deref() == Some(op))
			.count()
	};
	assert_eq!(count("Conv"), 0, "all ByteStem Conv nodes quantized to ConvInteger");
	assert_eq!(count("ConvInteger"), 3, "three ByteStem Conv1d kernels quantized");
	assert_eq!(count("Gemm"), 0, "all Gemm nodes lowered and quantized");
	assert!(count("MatMulInteger") > 10, "linear and SMEAR weights quantized");
}
