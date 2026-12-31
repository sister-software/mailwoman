// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Writes the coarse encoder's forward pass as an opset-17 ONNX graph.
//!
//! The graph computes `MailwomanCoarseEncoder.forward` in eval mode (every dropout is the identity) for the channel
//! combination the checkpoint was trained with, behind the inputs that `export/graph.py::build_export_graph` declares
//! for it. Each step uses the operator sequence the dynamo exporter emits for the same PyTorch operation, so that
//! onnxruntime runs the same kernels in the same order:
//!
//! - `nn.Linear` on a rank-3 input is `MatMul` against the transposed weight, then `Add` of the bias; on a rank-2
//!   input it is `Gemm` with `transB = 1`.
//! - `nn.LayerNormalization` is `LayerNormalization` with `epsilon = 1e-5`, `axis = -1` and `stash_type = 1`.
//! - `nn.GELU` is `x * (0.5 * (erf(x / sqrt(2)) + 1))`.
//! - Scaled dot-product attention scales both the query and the transposed key by `head_dim ** -0.25` before their
//!   product, adds the key-padding mask (`-inf` where `attention_mask == 0`), and applies `Softmax` on the last axis.
//! - The char path (`use_char_embed`) reads `char_ids (batch, sequence, window)` in place of `input_ids`, as
//!   `LogitsOnlyChar` declares it, and computes `CharCNNEmbedding` with `Conv`, `Relu`, `Where` and `ReduceMax`.
//!   The window is the training config's `data.max_unit_width`, which the checkpoint does not store, so the caller
//!   passes it in [`ExportOptions`].
//!
//! - The span scorer (`use_span_scorer`) adds the `span_scores` output `[batch, sequence, max_span, types]` from the
//!   classifier's input, with `Pad`, `Slice`, `Concat` and `Tanh` for the shifted end projections.
//!
//! The declared output shapes are the pinned exporter's: dimension 0 of every output is the literal 1, because
//! torch.export specializes the traced batch of one inside the attention blocks. The computation here does not
//! specialize it; see the F2 record in `docs/engineering/reference/2026-10-29-python-removal-plan.mdx`.

use std::path::Path;

use crate::checkpoint::{read_checkpoint, StateDict};
use crate::config::ModelConfig;
use crate::graph::{attr_float, attr_int, attr_ints, i64_bytes, value_info, Dim, GraphBuilder};
use crate::onnx::tensor_proto::DataType;
use crate::onnx::{GraphProto, ModelProto, OperatorSetIdProto, ValueInfoProto};
use crate::{fail, Result};
// The soft-feed channels, in the order the encoder writes them and the graph declares their inputs.
use mtf_channels::encoder::CHANNEL_NAMES as CHANNELS;

/// The opset the Python exporter targets (`export_to_onnx(opset=17)`).
pub const OPSET: i64 = 17;

/// The IR version torch 2.12.0's exporter writes for opset 17.
pub const IR_VERSION: i64 = 10;

/// `nn.LayerNorm`'s default epsilon, as the float32 the graph stores.
const LAYER_NORM_EPSILON: f32 = 1e-5;

/// One soft-feed channel the checkpoint enables.
struct Channel {
	prefix: &'static str,
	width: usize,
	/// The per-feature scale applied before the projection: `country_feature_scale`, a buffer the state dict does not
	/// persist, rebuilt from `country_ambiguous_scale`.
	scale: Option<Vec<f32>>,
}

/// The char path's front-end: `CharCNNEmbedding` over `char_ids (batch, sequence, window)`.
struct CharFront {
	/// The config's `max_unit_width`, the declared size of `char_ids`' last axis. The checkpoint does not store it.
	window: usize,
	vocab: usize,
	embed: usize,
	/// Each convolution's kernel size and output channels.
	convs: Vec<(usize, usize)>,
}

/// The v9/v14 byte-CNN stem front-end: `ByteStem` over `byte_ids (batch, sequence, byte_window)`,
/// with optional per-unit `case_ids` and `boundary_ids` embeddings.
struct ByteFront {
	window: usize,
	vocab: usize,
	embed: usize,
	convs: Vec<(usize, usize)>,
	case_vocab: Option<usize>,
	boundary_vocab: Option<usize>,
}

/// Layer-2 soft grammar posterior + SMEAR LoRA/FiLM adapters on upper layers.
struct GrammarSmear {
	grammar_layer: usize,
	num_families: usize,
	smear_rank: usize,
	smear_start_layer: usize,
	system_to_family: Vec<i64>,
}

/// What the export needs that the checkpoint does not record.
#[derive(Clone, Debug, Default)]
pub struct ExportOptions {
	/// The char path's unit window: the training config's `data.max_unit_width` (`export_to_onnx(char_window=…)`).
	pub char_window: Option<usize>,
}

/// The channel flags read from a checkpoint, as `export/graph.py::detect_channels` reads them from the model.
pub struct Interface {
	char: Option<CharFront>,
	byte_stem: Option<ByteFront>,
	rel_pos_max_dist: Option<usize>,
	grammar_smear: Option<GrammarSmear>,
	channels: Vec<Channel>,
	locale: bool,
	address_system: bool,
	locale_hint: bool,
	/// The `outcome_hint` input's class count, without its "no hint" row.
	outcome_hint: Option<usize>,
	/// The outcome head's class count.
	outcome_head: Option<usize>,
	outcome_attn_pool: bool,
	/// Continuous within-country physical-morphology environment head output width (`v14` dark-matter head).
	environment_head: Option<usize>,
	phrase_width: usize,
	span: Option<SpanHead>,
}

/// The span scorer's widths: the projection width, the segment-type count and the longest span.
struct SpanHead {
	dim: usize,
	types: usize,
	max_span: usize,
}

fn enabled(config: &ModelConfig, prefix: &str) -> bool {
	match prefix {
		"anchor" => config.use_postcode_anchor,
		"gazetteer" => config.use_gazetteer_anchor,
		"country" => config.use_country_anchor,
		"street_type" => config.use_street_type_anchor,
		"locality_surface" => config.use_locality_surface_anchor,
		"code_unit" => config.use_code_unit_anchor,
		"route" => config.use_route_anchor,
		_ => false,
	}
}

/// Reads the byte-stem convolutions from the checkpoint.
fn byte_front(config: &ModelConfig, state: &StateDict) -> Result<ByteFront> {
	if config.byte_window == 0 {
		return Err(fail!("config byte_window is 0"));
	}
	let table = state.shape("byte_stem.byte_embeddings.weight")?;
	let [vocab, embed] = table else {
		return Err(fail!("byte_stem.byte_embeddings.weight has shape {table:?}"));
	};
	if *vocab != 257 {
		return Err(fail!("byte_stem.byte_embeddings.weight has {vocab} rows, expected 257"));
	}
	let mut convs = Vec::new();
	for (i, k) in config.byte_kernel_sizes.iter().enumerate() {
		let shape = state.shape(&format!("byte_stem.convs.{i}.weight"))?;
		match shape {
			[out, inp, kernel] if inp == embed && kernel == k => convs.push((*k, *out)),
			_ => {
				return Err(fail!(
					"byte_stem.convs.{i}.weight has shape {shape:?}, expected [out, {embed}, {k}]"
				))
			}
		}
	}
	if convs.is_empty() {
		return Err(fail!("config byte_kernel_sizes is empty"));
	}
	let case_vocab = if config.use_case_boundary_markers {
		let shape = state.shape("byte_stem.case_embeddings.weight")?;
		let [rows, cols] = shape else {
			return Err(fail!("byte_stem.case_embeddings.weight has shape {shape:?}"));
		};
		if *cols != config.hidden_size {
			return Err(fail!(
				"byte_stem.case_embeddings.weight has width {cols}, expected hidden_size {}",
				config.hidden_size
			));
		}
		Some(*rows)
	} else {
		None
	};
	let boundary_vocab = if config.use_case_boundary_markers {
		let shape = state.shape("byte_stem.boundary_embeddings.weight")?;
		let [rows, cols] = shape else {
			return Err(fail!("byte_stem.boundary_embeddings.weight has shape {shape:?}"));
		};
		if *cols != config.hidden_size {
			return Err(fail!(
				"byte_stem.boundary_embeddings.weight has width {cols}, expected hidden_size {}",
				config.hidden_size
			));
		}
		Some(*rows)
	} else {
		None
	};
	Ok(ByteFront {
		window: config.byte_window,
		vocab: *vocab,
		embed: *embed,
		convs,
		case_vocab,
		boundary_vocab,
	})
}

/// Reads the char path's convolutions from the checkpoint and refuses a char model without its window.
fn char_front(config: &ModelConfig, state: &StateDict, options: &ExportOptions) -> Result<CharFront> {
	let window = match options.char_window {
		Some(w) if w > 0 => w,
		_ => {
			return Err(fail!(
				"a char-path model needs char_window (the config's data.max_unit_width) to export"
			))
		}
	};
	let table = state.shape("char_cnn.char_embeddings.weight")?;
	let [vocab, embed] = table else {
		return Err(fail!("char_cnn.char_embeddings.weight has shape {table:?}"));
	};
	if config.char_vocab_size != 0 && config.char_vocab_size != *vocab {
		return Err(fail!(
			"char_cnn.char_embeddings.weight has {vocab} rows, config char_vocab_size is {}",
			config.char_vocab_size
		));
	}
	let mut convs = Vec::new();
	for (i, k) in config.char_kernel_sizes.iter().enumerate() {
		let shape = state.shape(&format!("char_cnn.convs.{i}.weight"))?;
		match shape {
			[out, inp, kernel] if inp == embed && kernel == k => convs.push((*k, *out)),
			_ => {
				return Err(fail!(
					"char_cnn.convs.{i}.weight has shape {shape:?}, expected [out, {embed}, {k}]"
				))
			}
		}
	}
	if convs.is_empty() {
		return Err(fail!("config char_kernel_sizes is empty"));
	}
	Ok(CharFront {
		window,
		vocab: *vocab,
		embed: *embed,
		convs,
	})
}

/// Reads the interface and refuses a combination the Python exporter refuses or this writer does not build.
pub fn interface(config: &ModelConfig, state: &StateDict, options: &ExportOptions) -> Result<Interface> {
	// Retired features. A checkpoint written before the retirement may still record one.
	let retired = [
		(config.use_affix_head, "use_affix_head"),
		(config.use_deploc_head, "use_deploc_head"),
		(config.inject_first_token, "inject_first_token"),
	];
	if let Some((_, what)) = retired.iter().find(|(on, _)| *on) {
		return Err(fail!("{what} is a retired feature; no exporter builds it"));
	}
	if config.use_byte_stem && config.use_char_embed {
		return Err(fail!("use_byte_stem and use_char_embed are mutually exclusive"));
	}

	let hidden = config.hidden_size;
	let mut channels = Vec::new();
	for prefix in CHANNELS {
		if !enabled(config, prefix) {
			continue;
		}
		let shape = state.shape(&format!("{prefix}_projection.weight"))?;
		let [rows, width] = shape else {
			return Err(fail!("{prefix}_projection.weight has shape {shape:?}"));
		};
		if *rows != hidden {
			return Err(fail!(
				"{prefix}_projection.weight has {rows} rows, expected hidden_size {hidden}"
			));
		}
		let scale = (prefix == "country").then(|| {
			let mut scale = vec![1.0f32; *width];
			if *width >= 2 {
				scale[1] = config.country_ambiguous_scale;
			}
			scale
		});
		channels.push(Channel {
			prefix,
			width: *width,
			scale,
		});
	}

	let has = |p: &str| channels.iter().any(|c| c.prefix == p);
	let bundle = has("street_type") || has("locality_surface");
	let locale_hint = config.use_locale_hint;
	let byte_stem = if config.use_byte_stem {
		Some(byte_front(config, state)?)
	} else {
		None
	};
	let char = if config.use_char_embed {
		// The char path is channel-free by interface: `LogitsOnlyChar` declares `char_ids` and `attention_mask` only.
		// The Python exporter would drop a trained channel's inputs from such a graph; this writer refuses instead.
		if let Some(channel) = channels.first() {
			return Err(fail!(
				"a char-path model exports behind char_ids and attention_mask only; it also enables the {} channel",
				channel.prefix
			));
		}
		if locale_hint {
			return Err(fail!("use_locale_hint is only exportable on the full evidence bundle"));
		}
		Some(char_front(config, state, options)?)
	} else {
		None
	};
	if byte_stem.is_none() {
		if has("code_unit") && !(bundle && locale_hint) {
			return Err(fail!(
				"use_code_unit_anchor is only exportable on the hinted evidence bundle"
			));
		}
		if has("route") && !(bundle && locale_hint) {
			return Err(fail!(
				"use_route_anchor is only exportable on the hinted evidence bundle"
			));
		}
		if locale_hint && !bundle {
			return Err(fail!("use_locale_hint is only exportable on the full evidence bundle"));
		}
		if has("country") && !(has("anchor") && has("gazetteer")) {
			return Err(fail!(
				"use_country_anchor is only exportable alongside the anchor + gazetteer channels"
			));
		}
		if bundle && !CHANNELS[..5].iter().all(|p| has(p)) {
			return Err(fail!(
				"the evidence bundle is only exportable as both channels on top of anchor+gazetteer+country"
			));
		}
	}

	let rel_pos_max_dist = if config.use_rel_pos_bias {
		if config.rel_pos_max_dist == 0 {
			return Err(fail!("config rel_pos_max_dist is 0"));
		}
		let expected_rows = 2 * config.rel_pos_max_dist + 1;
		for layer in 0..config.num_hidden_layers {
			let shape = state.shape(&format!("blocks.{layer}.attn.rel_pos_bias.weight"))?;
			if shape != [expected_rows, config.num_attention_heads] {
				return Err(fail!(
					"blocks.{layer}.attn.rel_pos_bias.weight has shape {shape:?}, expected [{expected_rows}, {}]",
					config.num_attention_heads
				));
			}
		}
		Some(config.rel_pos_max_dist)
	} else {
		None
	};

	let grammar_smear = if config.use_grammar_smear {
		if config.grammar_layer == 0 || config.grammar_layer > config.num_hidden_layers {
			return Err(fail!(
				"config grammar_layer {} is outside 1..={}",
				config.grammar_layer,
				config.num_hidden_layers
			));
		}
		if config.smear_start_layer < config.grammar_layer || config.smear_start_layer > config.num_hidden_layers {
			return Err(fail!(
				"config smear_start_layer {} is outside {}..={}",
				config.smear_start_layer,
				config.grammar_layer,
				config.num_hidden_layers
			));
		}
		let g = config.num_grammar_families;
		let r = config.smear_rank;
		let head_shape = state.shape("grammar_head.weight")?;
		if head_shape != [g, hidden] {
			return Err(fail!(
				"grammar_head.weight has shape {head_shape:?}, expected [{g}, {hidden}]"
			));
		}
		let prior_shape = state.shape("grammar_hint_prior.weight")?;
		if prior_shape != [g + 1, g] {
			return Err(fail!(
				"grammar_hint_prior.weight has shape {prior_shape:?}, expected [{}, {g}]",
				g + 1
			));
		}
		for layer in config.smear_start_layer..config.num_hidden_layers {
			let film_shape = state.shape(&format!("smear.{layer}.film.weight"))?;
			if film_shape != [2 * hidden, g] {
				return Err(fail!(
					"smear.{layer}.film.weight has shape {film_shape:?}, expected [{}, {g}]",
					2 * hidden
				));
			}
			let down_shape = state.shape(&format!("smear.{layer}.lora_down"))?;
			if down_shape != [g, hidden * r] {
				return Err(fail!(
					"smear.{layer}.lora_down has shape {down_shape:?}, expected [{g}, {}]",
					hidden * r
				));
			}
			let up_shape = state.shape(&format!("smear.{layer}.lora_up"))?;
			if up_shape != [g, r * hidden] {
				return Err(fail!(
					"smear.{layer}.lora_up has shape {up_shape:?}, expected [{g}, {}]",
					r * hidden
				));
			}
		}
		Some(GrammarSmear {
			grammar_layer: config.grammar_layer,
			num_families: g,
			smear_rank: r,
			smear_start_layer: config.smear_start_layer,
			system_to_family: config.grammar_system_to_family.clone(),
		})
	} else {
		None
	};

	let span = if config.use_span_scorer {
		let shape = state.shape("span_scorer.start_proj.weight")?;
		let [dim, cols] = shape else {
			return Err(fail!("span_scorer.start_proj.weight has shape {shape:?}"));
		};
		if *cols != hidden {
			return Err(fail!(
				"span_scorer.start_proj.weight has {cols} columns, expected hidden_size {hidden}"
			));
		}
		let shape = state.shape("span_scorer.type_out.weight")?;
		let [types, _] = shape else {
			return Err(fail!("span_scorer.type_out.weight has shape {shape:?}"));
		};
		if config.max_span == 0 {
			return Err(fail!("config max_span is 0"));
		}
		Some(SpanHead {
			dim: *dim,
			types: *types,
			max_span: config.max_span,
		})
	} else {
		None
	};

	let phrase_width = if config.use_phrase_priors {
		let shape = state.shape("phrase_input_projection.weight")?;
		match shape {
			[rows, cols] if *rows == hidden && *cols > hidden => cols - hidden,
			_ => return Err(fail!("phrase_input_projection.weight has shape {shape:?}")),
		}
	} else {
		0
	};

	let classes = |on: bool, list: &Vec<String>, name: &str| -> Result<Option<usize>> {
		match (on, list.len()) {
			(false, _) => Ok(None),
			(true, 0) => Err(fail!(
				"use_outcome_{name} is set and config.json lists no outcome_{name}_classes"
			)),
			(true, n) => Ok(Some(n)),
		}
	};
	let outcome_head = classes(config.use_outcome_head, &config.outcome_head_classes, "head")?;
	let outcome_hint = if config.use_outcome_hint && config.outcome_hint_parent_only {
		let count = if !config.outcome_head_classes.is_empty() {
			config.outcome_head_classes.len()
		} else {
			config.outcome_hint_classes.len()
		};
		if count == 0 {
			return Err(fail!(
				"use_outcome_hint is set with outcome_hint_parent_only and config.json lists no outcome classes"
			));
		}
		Some(count)
	} else {
		classes(config.use_outcome_hint, &config.outcome_hint_classes, "hint")?
	};
	if (outcome_hint.is_some() || outcome_head.is_some()) && char.is_some() {
		return Err(fail!(
			"the outcome hint and head are exportable on the token/byte-stem path only"
		));
	}
	if outcome_head.is_some() && config.use_outcome_attn_pool {
		let q_shape = state.shape("outcome_attn_query.weight")?;
		if q_shape != [1, hidden] {
			return Err(fail!(
				"outcome_attn_query.weight has shape {q_shape:?}, expected [1, {hidden}]"
			));
		}
	}

	let environment_head = if config.use_environment_head && config.export_ranker_hints && config.environment_dim > 0 {
		let env_in = hidden + grammar_smear.as_ref().map_or(0, |gs| gs.num_families);
		let env_shape = state.shape("environment_head.weight")?;
		if env_shape != [config.environment_dim, env_in] {
			return Err(fail!(
				"environment_head.weight has shape {env_shape:?}, expected [{}, {env_in}]",
				config.environment_dim
			));
		}
		Some(config.environment_dim)
	} else {
		None
	};

	Ok(Interface {
		char,
		byte_stem,
		rel_pos_max_dist,
		grammar_smear,
		channels,
		locale: config.use_locale_conditioning,
		address_system: config.use_address_system_head,
		locale_hint,
		outcome_hint,
		outcome_head,
		outcome_attn_pool: config.use_outcome_attn_pool && outcome_head.is_some(),
		environment_head,
		phrase_width,
		span,
	})
}

/// `weight` [out, in] transposed to [in, out], the right-hand side of a `MatMul`.
fn transposed(weight: &[f32], out: usize, inp: usize) -> Vec<f32> {
	let mut t = vec![0.0f32; weight.len()];
	for o in 0..out {
		for i in 0..inp {
			t[i * out + o] = weight[o * inp + i];
		}
	}
	t
}

struct Writer<'a> {
	g: GraphBuilder,
	state: &'a StateDict,
	hidden: usize,
}

impl Writer<'_> {
	fn param(&mut self, name: &str, shape: &[usize]) -> Result<String> {
		let data = self.state.f32(name, shape)?;
		let dims: Vec<i64> = shape.iter().map(|d| *d as i64).collect();
		Ok(self.g.f32(name, &dims, data))
	}

	/// `nn.Linear` on a rank-3 input: `MatMul` with the transposed weight, then `Add` of the bias.
	fn linear3(&mut self, x: &str, prefix: &str, out: usize, inp: usize, hint: &str) -> Result<String> {
		let weight = self.state.f32(&format!("{prefix}.weight"), &[out, inp])?;
		let wt = transposed(weight, out, inp);
		let wt = self
			.g
			.f32(&format!("{prefix}.weight.T"), &[inp as i64, out as i64], &wt);
		let bias = self.param(&format!("{prefix}.bias"), &[out])?;
		let product = self.g.op("MatMul", &[x, &wt], vec![], &format!("{hint}.matmul"));
		Ok(self.g.op("Add", &[&product, &bias], vec![], hint))
	}

	/// `nn.Linear` on a rank-2 input: `Gemm(x, W, b, transB=1)`.
	fn gemm(&mut self, x: &str, prefix: &str, out: usize, inp: usize, output: Option<&str>) -> Result<String> {
		let weight = self.param(&format!("{prefix}.weight"), &[out, inp])?;
		let bias = self.param(&format!("{prefix}.bias"), &[out])?;
		let attrs = vec![
			attr_float("alpha", 1.0),
			attr_float("beta", 1.0),
			attr_int("transA", 0),
			attr_int("transB", 1),
		];
		Ok(match output {
			Some(name) => {
				self.g.op_into("Gemm", &[x, &weight, &bias], attrs, name);
				name.to_owned()
			}
			None => self.g.op("Gemm", &[x, &weight, &bias], attrs, prefix),
		})
	}

	fn layer_norm(&mut self, x: &str, prefix: &str) -> Result<String> {
		let weight = self.param(&format!("{prefix}.weight"), &[self.hidden])?;
		let bias = self.param(&format!("{prefix}.bias"), &[self.hidden])?;
		let attrs = vec![
			attr_int("axis", -1),
			attr_float("epsilon", LAYER_NORM_EPSILON),
			attr_int("stash_type", 1),
		];
		Ok(self.g.op("LayerNormalization", &[x, &weight, &bias], attrs, prefix))
	}

	fn unsqueeze(&mut self, x: &str, axes: &[i64], hint: &str) -> String {
		let axes = self.g.ints(axes);
		self.g.op("Unsqueeze", &[x, &axes], vec![], hint)
	}

	fn gelu(&mut self, x: &str, prefix: &str) -> String {
		let root2 = self.g.scalar_f32(std::f32::consts::SQRT_2);
		let one = self.g.scalar_f32(1.0);
		let half = self.g.scalar_f32(0.5);
		let scaled = self.g.op("Div", &[x, &root2], vec![], &format!("{prefix}.div"));
		let erf = self.g.op("Erf", &[&scaled], vec![], &format!("{prefix}.erf"));
		let erf = self.g.op("Add", &[&erf, &one], vec![], &format!("{prefix}.add"));
		let factor = self.g.op("Mul", &[&half, &erf], vec![], &format!("{prefix}.factor"));
		self.g.op("Mul", &[x, &factor], vec![], prefix)
	}

	/// Relative position index matrix `[S, S]` in `0..=2*max_dist` shared across layers.
	fn rel_pos_indices(&mut self, seq_dim: &str, zero: &str, max_dist: usize) -> String {
		let seq_len = self.g.op("Squeeze", &[seq_dim], vec![], "rel_pos.seq_len");
		let step = self.g.scalar_i64(1);
		let pos = self.g.op("Range", &[zero, &seq_len, &step], vec![], "rel_pos.range");
		let pos_q = self.unsqueeze(&pos, &[1], "rel_pos.q");
		let pos_k = self.unsqueeze(&pos, &[0], "rel_pos.k");
		let diff = self.g.op("Sub", &[&pos_q, &pos_k], vec![], "rel_pos.diff");
		let lo = self.g.scalar_i64(-(max_dist as i64));
		let hi = self.g.scalar_i64(max_dist as i64);
		let clamped = self.g.op("Clip", &[&diff, &lo, &hi], vec![], "rel_pos.clamped");
		self.g.op("Add", &[&clamped, &hi], vec![], "rel_pos.indices")
	}

	/// One pre-norm block of `nn/blocks.py::EncoderBlock`.
	fn block(
		&mut self,
		x: &str,
		layer: usize,
		heads: usize,
		intermediate: usize,
		mask: &str,
		rel_pos: Option<(&str, usize)>,
	) -> Result<String> {
		let e = self.hidden;
		let d = e / heads;
		let p = format!("blocks.{layer}");

		let h = self.layer_norm(x, &format!("{p}.ln1"))?;
		let in_weight = self.state.f32(&format!("{p}.attn.in_proj_weight"), &[3 * e, e])?;
		let in_weight = transposed(in_weight, 3 * e, e);
		let in_weight = self.g.f32(
			&format!("{p}.attn.in_proj_weight.T"),
			&[e as i64, 3 * e as i64],
			&in_weight,
		);
		let in_bias = self.param(&format!("{p}.attn.in_proj_bias"), &[3 * e])?;
		let qkv = self
			.g
			.op("MatMul", &[&h, &in_weight], vec![], &format!("{p}.attn.qkv.matmul"));
		let qkv = self.g.op("Add", &[&qkv, &in_bias], vec![], &format!("{p}.attn.qkv"));

		// [B, S, 3E] -> [B, S, 3, H, D] -> [3, B, H, S, D], then q, k and v by index along the first axis.
		let split_shape = self.g.ints(&[0, 0, 3, heads as i64, d as i64]);
		let qkv = self
			.g
			.op("Reshape", &[&qkv, &split_shape], vec![], &format!("{p}.attn.qkv.heads"));
		let qkv = self.g.op(
			"Transpose",
			&[&qkv],
			vec![attr_ints("perm", &[2, 0, 3, 1, 4])],
			&format!("{p}.attn.qkv.t"),
		);
		let mut parts = Vec::new();
		for (index, name) in ["q", "k", "v"].iter().enumerate() {
			let i = self.g.scalar_i64(index as i64);
			parts.push(self.g.op(
				"Gather",
				&[&qkv, &i],
				vec![attr_int("axis", 0)],
				&format!("{p}.attn.{name}"),
			));
		}
		let key_t = self.g.op(
			"Transpose",
			&[&parts[1]],
			vec![attr_ints("perm", &[0, 1, 3, 2])],
			&format!("{p}.attn.k.t"),
		);
		let scale = self
			.g
			.f32("attn.sqrt_scale", &[1], &[(1.0f64 / (d as f64).sqrt()).sqrt() as f32]);
		let query = self
			.g
			.op("Mul", &[&parts[0], &scale], vec![], &format!("{p}.attn.q.scaled"));
		let key_t = self
			.g
			.op("Mul", &[&key_t, &scale], vec![], &format!("{p}.attn.k.scaled"));
		let mut scores = self
			.g
			.op("MatMul", &[&query, &key_t], vec![], &format!("{p}.attn.scores"));
		if let Some((rel_idx, max_dist)) = rel_pos {
			let table = self.param(&format!("{p}.attn.rel_pos_bias.weight"), &[2 * max_dist + 1, heads])?;
			let bias = self.g.op(
				"Gather",
				&[&table, rel_idx],
				vec![attr_int("axis", 0)],
				&format!("{p}.attn.rel_bias.raw"),
			);
			let bias = self.g.op(
				"Transpose",
				&[&bias],
				vec![attr_ints("perm", &[2, 0, 1])],
				&format!("{p}.attn.rel_bias.t"),
			);
			let bias = self.unsqueeze(&bias, &[0], &format!("{p}.attn.rel_bias"));
			scores = self
				.g
				.op("Add", &[&scores, &bias], vec![], &format!("{p}.attn.scores.rel"));
		}
		let scores = self
			.g
			.op("Add", &[&scores, mask], vec![], &format!("{p}.attn.scores.masked"));
		let weights = self.g.op(
			"Softmax",
			&[&scores],
			vec![attr_int("axis", -1)],
			&format!("{p}.attn.weights"),
		);
		let context = self
			.g
			.op("MatMul", &[&weights, &parts[2]], vec![], &format!("{p}.attn.context"));

		// [B, H, S, D] -> [B, S, H, D] -> [B * S, E] for the output projection's Gemm, then back to [B, S, E].
		let context = self.g.op(
			"Transpose",
			&[&context],
			vec![attr_ints("perm", &[0, 2, 1, 3])],
			&format!("{p}.attn.context.t"),
		);
		let rows = self.g.ints(&[-1, e as i64]);
		let context = self
			.g
			.op("Reshape", &[&context, &rows], vec![], &format!("{p}.attn.context.rows"));
		let projected = self.gemm(&context, &format!("{p}.attn.out_proj"), e, e, None)?;
		let x_shape = self.g.op("Shape", &[x], vec![], &format!("{p}.shape"));
		let projected = self
			.g
			.op("Reshape", &[&projected, &x_shape], vec![], &format!("{p}.attn.out"));
		let x = self
			.g
			.op("Add", &[x, &projected], vec![], &format!("{p}.attn.residual"));

		let h = self.layer_norm(&x, &format!("{p}.ln2"))?;
		let f = self.linear3(&h, &format!("{p}.ff.0"), intermediate, e, &format!("{p}.ff.0"))?;
		let gelu = self.gelu(&f, &format!("{p}.gelu"));
		let f = self.linear3(&gelu, &format!("{p}.ff.3"), e, intermediate, &format!("{p}.ff.3"))?;
		Ok(self.g.op("Add", &[&x, &f], vec![], &format!("{p}.ff.residual")))
	}

	/// Masked mean pool over sequence axis `1`: `sum(h * m) / max(sum(m), 1)`.
	fn masked_mean_pool(&mut self, h: &str, prefix: &str) -> String {
		let m = self.g.op(
			"Cast",
			&["attention_mask"],
			vec![attr_int("to", DataType::Float as i64)],
			&format!("{prefix}.mask.float"),
		);
		let m = self.unsqueeze(&m, &[-1], &format!("{prefix}.mask.column"));
		let masked = self.g.op("Mul", &[h, &m], vec![], &format!("{prefix}.masked"));
		let axis = self.g.ints(&[1]);
		let attrs = || vec![attr_int("keepdims", 0), attr_int("noop_with_empty_axes", 0)];
		let total = self
			.g
			.op("ReduceSum", &[&masked, &axis], attrs(), &format!("{prefix}.sum"));
		let count = self
			.g
			.op("ReduceSum", &[&m, &axis], attrs(), &format!("{prefix}.count"));
		let one = self.g.scalar_f32(1.0);
		let count = self
			.g
			.op("Clip", &[&count, &one], vec![], &format!("{prefix}.count.clamped"));
		self.g.op("Div", &[&total, &count], vec![], prefix)
	}

	/// Layer-2 soft grammar posterior: writes `grammar_logits` output and returns `p_g = softmax(grammar_logits)`.
	fn grammar_posterior(
		&mut self,
		h: &str,
		gs: &GrammarSmear,
		config: &ModelConfig,
		iface: &Interface,
	) -> Result<String> {
		let g = gs.num_families;
		let h_g = self.masked_mean_pool(h, "grammar_pool");
		let raw = self.gemm(&h_g, "grammar_head", g, self.hidden, None)?;
		let prior_table = self.param("grammar_hint_prior.weight", &[g + 1, g])?;
		let prior = if iface.locale_hint && !gs.system_to_family.is_empty() {
			let mut lut = gs.system_to_family.clone();
			if lut.len() <= config.num_address_systems {
				lut.resize(config.num_address_systems, g as i64);
				lut.push(g as i64);
			}
			let lut_init = self.g.initializer(
				"system_to_grammar_family",
				DataType::Int64,
				&[lut.len() as i64],
				i64_bytes(&lut),
			);
			let hint_family = self.g.op(
				"Gather",
				&[&lut_init, "locale_hint"],
				vec![attr_int("axis", 0)],
				"grammar.hint_family",
			);
			self.g.op(
				"Gather",
				&[&prior_table, &hint_family],
				vec![attr_int("axis", 0)],
				"grammar.hint_prior",
			)
		} else {
			let no_hint_idx = self.g.scalar_i64(g as i64);
			let row = self.g.op(
				"Gather",
				&[&prior_table, &no_hint_idx],
				vec![attr_int("axis", 0)],
				"grammar.no_hint_prior.row",
			);
			self.unsqueeze(&row, &[0], "grammar.no_hint_prior")
		};
		self.g.op_into("Add", &[&raw, &prior], vec![], "grammar_logits");
		Ok(self.g.op(
			"Softmax",
			&["grammar_logits"],
			vec![attr_int("axis", -1)],
			"grammar_probs",
		))
	}

	/// One layer's SMEAR FiLM + rank-R LoRA adapter conditioned on `p_g`.
	fn smear_adapter(&mut self, h: &str, p_g: &str, layer: usize, gs: &GrammarSmear) -> Result<String> {
		let (e, g, r) = (self.hidden, gs.num_families, gs.smear_rank);
		let p = format!("smear.{layer}");
		let film = self.gemm(p_g, &format!("{p}.film"), 2 * e, g, None)?;
		let (start, middle, end, axes, steps) = (
			self.g.ints(&[0]),
			self.g.ints(&[e as i64]),
			self.g.ints(&[i64::MAX]),
			self.g.ints(&[1]),
			self.g.ints(&[1]),
		);
		let gamma = self.g.op(
			"Slice",
			&[&film, &start, &middle, &axes, &steps],
			vec![],
			&format!("{p}.gamma"),
		);
		let beta = self.g.op(
			"Slice",
			&[&film, &middle, &end, &axes, &steps],
			vec![],
			&format!("{p}.beta"),
		);
		let one = self.g.scalar_f32(1.0);
		let gamma = self.g.op("Add", &[&gamma, &one], vec![], &format!("{p}.gain"));
		let gamma = self.unsqueeze(&gamma, &[1], &format!("{p}.gain.row"));
		let beta = self.unsqueeze(&beta, &[1], &format!("{p}.beta.row"));
		let scaled = self.g.op("Mul", &[&gamma, h], vec![], &format!("{p}.scaled"));
		let h_film = self.g.op("Add", &[&scaled, &beta], vec![], &format!("{p}.film_out"));

		let down_w = self.param(&format!("{p}.lora_down"), &[g, e * r])?;
		let w_down_flat = self
			.g
			.op("MatMul", &[p_g, &down_w], vec![], &format!("{p}.w_down.flat"));
		let down_shape = self.g.ints(&[0, e as i64, r as i64]);
		let w_down = self
			.g
			.op("Reshape", &[&w_down_flat, &down_shape], vec![], &format!("{p}.w_down"));
		let h_down = self.g.op("MatMul", &[&h_film, &w_down], vec![], &format!("{p}.h_down"));
		let h_act = self.gelu(&h_down, &format!("{p}.gelu"));

		let up_w = self.param(&format!("{p}.lora_up"), &[g, r * e])?;
		let w_up_flat = self.g.op("MatMul", &[p_g, &up_w], vec![], &format!("{p}.w_up.flat"));
		let up_shape = self.g.ints(&[0, r as i64, e as i64]);
		let w_up = self
			.g
			.op("Reshape", &[&w_up_flat, &up_shape], vec![], &format!("{p}.w_up"));
		let residual = self.g.op("MatMul", &[&h_act, &w_up], vec![], &format!("{p}.residual"));
		Ok(self.g.op("Add", &[&h_film, &residual], vec![], &format!("{p}.out")))
	}
}

impl Writer<'_> {
	/// `CharCNNEmbedding.forward` in eval mode: each unit's vector from its character window, `[B, S, hidden]`.
	///
	/// The window's characters are embedded and convolved per kernel size (`padding = k // 2`, clipped back to the
	/// window), the padding characters are set to `-1e4` after the ReLU, and each channel keeps its maximum over the
	/// window. The concatenated maxima pass through `proj`.
	fn char_front(&mut self, front: &CharFront, batch_seq: &str) -> Result<String> {
		let w = front.window as i64;
		let rows = self.g.ints(&[-1, w]);
		let flat = self.g.op("Reshape", &["char_ids", &rows], vec![], "char_ids.rows");
		let table = self.param("char_cnn.char_embeddings.weight", &[front.vocab, front.embed])?;
		let embedded = self.g.op(
			"Gather",
			&[&table, &flat],
			vec![attr_int("axis", 0)],
			"char_cnn.embedded",
		);
		let x = self.g.op(
			"Transpose",
			&[&embedded],
			vec![attr_ints("perm", &[0, 2, 1])],
			"char_cnn.channels",
		);
		let pad = self.g.scalar_i64(0);
		let padded = self.g.op("Equal", &[&flat, &pad], vec![], "char_cnn.padding");
		let padded = self.unsqueeze(&padded, &[1], "char_cnn.padding.row");
		let floor = self.g.scalar_f32(-1e4);
		let (start, end, axis) = (self.g.ints(&[0]), self.g.ints(&[w]), self.g.ints(&[2]));
		let mut features = Vec::new();
		let mut width = 0;
		for (i, (k, out)) in front.convs.iter().enumerate() {
			let p = format!("char_cnn.convs.{i}");
			let weight = self.param(&format!("{p}.weight"), &[*out, front.embed, *k])?;
			let bias = self.param(&format!("{p}.bias"), &[*out])?;
			let half = (*k / 2) as i64;
			let conv = self.g.op(
				"Conv",
				&[&x, &weight, &bias],
				vec![
					attr_ints("dilations", &[1]),
					attr_int("group", 1),
					attr_ints("kernel_shape", &[*k as i64]),
					attr_ints("pads", &[half, half]),
					attr_ints("strides", &[1]),
				],
				&p,
			);
			let relu = self.g.op("Relu", &[&conv], vec![], &format!("{p}.relu"));
			let clipped = self
				.g
				.op("Slice", &[&relu, &start, &end, &axis], vec![], &format!("{p}.window"));
			let masked = self
				.g
				.op("Where", &[&padded, &floor, &clipped], vec![], &format!("{p}.masked"));
			features.push(self.g.op(
				"ReduceMax",
				&[&masked],
				vec![attr_ints("axes", &[2]), attr_int("keepdims", 0)],
				&format!("{p}.max"),
			));
			width += out;
		}
		let refs: Vec<&str> = features.iter().map(String::as_str).collect();
		let joined = self
			.g
			.op("Concat", &refs, vec![attr_int("axis", -1)], "char_cnn.features");
		let projected = self.gemm(&joined, "char_cnn.proj", self.hidden, width, None)?;
		let hidden = self.g.ints(&[self.hidden as i64]);
		let shape = self.g.op(
			"Concat",
			&[batch_seq, &hidden],
			vec![attr_int("axis", 0)],
			"char_cnn.shape",
		);
		Ok(self.g.op("Reshape", &[&projected, &shape], vec![], "char_embedding"))
	}

	/// `ByteStem.forward` in eval mode: each unit's vector from its UTF-8 byte window (`BYTE_PAD_ID = 256`),
	/// `[B, S, hidden]`.
	fn byte_front(&mut self, front: &ByteFront, batch_seq: &str) -> Result<String> {
		let w = front.window as i64;
		let rows = self.g.ints(&[-1, w]);
		let flat = self.g.op("Reshape", &["byte_ids", &rows], vec![], "byte_ids.rows");
		let table = self.param("byte_stem.byte_embeddings.weight", &[front.vocab, front.embed])?;
		let embedded = self.g.op(
			"Gather",
			&[&table, &flat],
			vec![attr_int("axis", 0)],
			"byte_stem.embedded",
		);
		let x = self.g.op(
			"Transpose",
			&[&embedded],
			vec![attr_ints("perm", &[0, 2, 1])],
			"byte_stem.channels",
		);
		let pad = self.g.scalar_i64(256);
		let padded = self.g.op("Equal", &[&flat, &pad], vec![], "byte_stem.padding");
		let padded = self.unsqueeze(&padded, &[1], "byte_stem.padding.row");
		let floor = self.g.scalar_f32(-1e4);
		let (start, end, axis) = (self.g.ints(&[0]), self.g.ints(&[w]), self.g.ints(&[2]));
		let mut features = Vec::new();
		let mut width = 0;
		for (i, (k, out)) in front.convs.iter().enumerate() {
			let p = format!("byte_stem.convs.{i}");
			let weight = self.param(&format!("{p}.weight"), &[*out, front.embed, *k])?;
			let bias = self.param(&format!("{p}.bias"), &[*out])?;
			let half = (*k / 2) as i64;
			let conv = self.g.op(
				"Conv",
				&[&x, &weight, &bias],
				vec![
					attr_ints("dilations", &[1]),
					attr_int("group", 1),
					attr_ints("kernel_shape", &[*k as i64]),
					attr_ints("pads", &[half, half]),
					attr_ints("strides", &[1]),
				],
				&p,
			);
			let relu = self.g.op("Relu", &[&conv], vec![], &format!("{p}.relu"));
			let clipped = self
				.g
				.op("Slice", &[&relu, &start, &end, &axis], vec![], &format!("{p}.window"));
			let masked = self
				.g
				.op("Where", &[&padded, &floor, &clipped], vec![], &format!("{p}.masked"));
			features.push(self.g.op(
				"ReduceMax",
				&[&masked],
				vec![attr_ints("axes", &[2]), attr_int("keepdims", 0)],
				&format!("{p}.max"),
			));
			width += out;
		}
		let refs: Vec<&str> = features.iter().map(String::as_str).collect();
		let joined = self
			.g
			.op("Concat", &refs, vec![attr_int("axis", -1)], "byte_stem.features");
		let projected = self.gemm(&joined, "byte_stem.proj", self.hidden, width, None)?;
		let hidden = self.g.ints(&[self.hidden as i64]);
		let shape = self.g.op(
			"Concat",
			&[batch_seq, &hidden],
			vec![attr_int("axis", 0)],
			"byte_stem.shape",
		);
		let mut h = self.g.op("Reshape", &[&projected, &shape], vec![], "byte_embedding");
		if let Some(case_vocab) = front.case_vocab {
			let table = self.param("byte_stem.case_embeddings.weight", &[case_vocab, self.hidden])?;
			let emb = self.g.op(
				"Gather",
				&[&table, "case_ids"],
				vec![attr_int("axis", 0)],
				"byte_stem.case_embedding",
			);
			h = self.g.op("Add", &[&h, &emb], vec![], "byte_stem.with_case");
		}
		if let Some(boundary_vocab) = front.boundary_vocab {
			let table = self.param("byte_stem.boundary_embeddings.weight", &[boundary_vocab, self.hidden])?;
			let emb = self.g.op(
				"Gather",
				&[&table, "boundary_ids"],
				vec![attr_int("axis", 0)],
				"byte_stem.boundary_embedding",
			);
			h = self.g.op("Add", &[&h, &emb], vec![], "byte_stem.with_boundary");
		}
		Ok(h)
	}
}

impl Writer<'_> {
	/// `SpanScorer.forward`: `type_out(tanh(start_proj(h)[:, i] + end_proj(h)[:, i + l]))` for every start `i` and
	/// length offset `l`, as `[B, S, max_span, types]`.
	///
	/// The end projections are padded with `max_span - 1` zero rows after the sequence, as `F.pad` pads them, and the
	/// window for offset `l` is rows `l .. l + S` of the padded tensor.
	fn span_scores(&mut self, h: &str, span: &SpanHead, seq_dim: &str) -> Result<()> {
		let (e, d, l) = (self.hidden, span.dim, span.max_span as i64);
		let starts = self.linear3(h, "span_scorer.start_proj", d, e, "span.starts")?;
		let ends = self.linear3(h, "span_scorer.end_proj", d, e, "span.ends")?;
		let pads = self.g.ints(&[0, 0, 0, 0, l - 1, 0]);
		let padded = self.g.op("Pad", &[&ends, &pads], vec![], "span.ends.padded");
		let axis = self.g.ints(&[1]);
		let mut windows = Vec::new();
		for offset in 0..l {
			let begin = self.g.ints(&[offset]);
			let end = self
				.g
				.op("Add", &[seq_dim, &begin], vec![], &format!("span.window{offset}.end"));
			let window = self.g.op(
				"Slice",
				&[&padded, &begin, &end, &axis],
				vec![],
				&format!("span.window{offset}"),
			);
			windows.push(self.unsqueeze(&window, &[2], &format!("span.window{offset}.column")));
		}
		let refs: Vec<&str> = windows.iter().map(String::as_str).collect();
		let shifted = self.g.op("Concat", &refs, vec![attr_int("axis", 2)], "span.shifted");
		let starts = self.unsqueeze(&starts, &[2], "span.starts.column");
		let summed = self.g.op("Add", &[&starts, &shifted], vec![], "span.summed");
		let activated = self.g.op("Tanh", &[&summed], vec![], "span.tanh");
		let weight = self.state.f32("span_scorer.type_out.weight", &[span.types, d])?;
		let wt = transposed(weight, span.types, d);
		let wt = self
			.g
			.f32("span_scorer.type_out.weight.T", &[d as i64, span.types as i64], &wt);
		let bias = self.param("span_scorer.type_out.bias", &[span.types])?;
		let product = self.g.op("MatMul", &[&activated, &wt], vec![], "span.type_out.matmul");
		self.g.op_into("Add", &[&product, &bias], vec![], "span_scores");
		Ok(())
	}
}

/// The graph's declared inputs: the token ids, byte windows, or character windows, the attention mask, each channel's
/// features and confidence, and the locale/outcome hints.
fn graph_inputs(iface: &Interface) -> Vec<ValueInfoProto> {
	let batch = || Dim::Param("batch".into());
	let sequence = || Dim::Param("sequence".into());

	// The byte-stem and char paths read no token ids.
	let units = if let Some(front) = &iface.byte_stem {
		value_info(
			"byte_ids",
			DataType::Int64,
			&[batch(), sequence(), Dim::Fixed(front.window as i64)],
		)
	} else if let Some(front) = &iface.char {
		value_info(
			"char_ids",
			DataType::Int64,
			&[batch(), sequence(), Dim::Fixed(front.window as i64)],
		)
	} else {
		value_info("input_ids", DataType::Int64, &[batch(), sequence()])
	};
	let mut inputs = vec![
		units,
		value_info("attention_mask", DataType::Int64, &[batch(), sequence()]),
	];
	if let Some(front) = &iface.byte_stem {
		if front.case_vocab.is_some() {
			inputs.push(value_info("case_ids", DataType::Int64, &[batch(), sequence()]));
		}
		if front.boundary_vocab.is_some() {
			inputs.push(value_info("boundary_ids", DataType::Int64, &[batch(), sequence()]));
		}
	}
	for channel in &iface.channels {
		let width = Dim::Fixed(channel.width as i64);
		inputs.push(value_info(
			&format!("{}_features", channel.prefix),
			DataType::Float,
			&[batch(), sequence(), width],
		));
		inputs.push(value_info(
			&format!("{}_confidence", channel.prefix),
			DataType::Float,
			&[batch(), sequence()],
		));
	}
	if iface.locale_hint {
		inputs.push(value_info("locale_hint", DataType::Int64, &[batch()]));
	}
	// A required input. ONNX Runtime 1.31.1 can't override an initializer listed as an input: neither runtime lists
	// it in `inputNames`, onnxruntime-web refuses the feed (`invalid input 'outcome_hint'`), and onnxruntime-node's
	// logits for a fed hint differ from the model's. The export therefore follows the fallback of outcome-kinds.mdx,
	// and the card declares `requires.outcome_hint`.
	if iface.outcome_hint.is_some() {
		inputs.push(value_info("outcome_hint", DataType::Int64, &[batch()]));
	}
	inputs
}

/// The sequence's dynamic dimensions, which later sections reshape by.
struct Dims {
	batch: String,
	sequence: String,
	zero: String,
}

impl Writer<'_> {
	/// The token (or byte-stem / character-window) and optional position embeddings, summed. The token path's node order
	/// is the one F2 measured.
	fn embeddings(&mut self, config: &ModelConfig, iface: &Interface, units: &str) -> Result<(String, Dims)> {
		let e = self.hidden;
		let mut tokens = if iface.char.is_some() || iface.byte_stem.is_some() {
			String::new()
		} else {
			let token_table = self.param("token_embeddings.weight", &[config.vocab_size, e])?;
			self.g.op(
				"Gather",
				&[&token_table, "input_ids"],
				vec![attr_int("axis", 0)],
				"embedding",
			)
		};
		let batch_dim = self.g.op(
			"Shape",
			&[units],
			vec![attr_int("start", 0), attr_int("end", 1)],
			"batch_dim",
		);
		let seq_dim = self.g.op(
			"Shape",
			&[units],
			vec![attr_int("start", 1), attr_int("end", 2)],
			"sequence_dim",
		);
		let mut batch_seq = String::new();
		if let Some(front) = &iface.byte_stem {
			batch_seq = self.g.op(
				"Concat",
				&[&batch_dim, &seq_dim],
				vec![attr_int("axis", 0)],
				"batch_sequence",
			);
			tokens = self.byte_front(front, &batch_seq)?;
			if iface.rel_pos_max_dist.is_some() {
				let zero = self.g.scalar_i64(0);
				return Ok((
					tokens,
					Dims {
						batch: batch_dim,
						sequence: seq_dim,
						zero,
					},
				));
			}
		} else if let Some(front) = &iface.char {
			batch_seq = self.g.op(
				"Concat",
				&[&batch_dim, &seq_dim],
				vec![attr_int("axis", 0)],
				"batch_sequence",
			);
			tokens = self.char_front(front, &batch_seq)?;
		}
		let seq_len = self.g.op("Squeeze", &[&seq_dim], vec![], "sequence_len");
		let zero = self.g.scalar_i64(0);
		let step = self.g.scalar_i64(1);
		let positions = self.g.op("Range", &[&zero, &seq_len, &step], vec![], "positions");
		let positions = self.unsqueeze(&positions, &[0], "positions.row");
		if iface.char.is_none() && iface.byte_stem.is_none() {
			batch_seq = self.g.op(
				"Concat",
				&[&batch_dim, &seq_dim],
				vec![attr_int("axis", 0)],
				"batch_sequence",
			);
		}
		let positions = self.g.op("Expand", &[&positions, &batch_seq], vec![], "position_ids");
		let position_table = self.param("position_embeddings.weight", &[config.max_position_embeddings, e])?;
		let positions = self.g.op(
			"Gather",
			&[&position_table, &positions],
			vec![attr_int("axis", 0)],
			"position_embedding",
		);
		let h = self.g.op("Add", &[&tokens, &positions], vec![], "embedded");
		Ok((
			h,
			Dims {
				batch: batch_dim,
				sequence: seq_dim,
				zero,
			},
		))
	}

	/// The phrase-prior projection over zeros: the export interface feeds no phrase features.
	fn phrase_input(&mut self, h: String, width: usize, dims: &Dims) -> Result<String> {
		let e = self.hidden;
		let width_dim = self.g.ints(&[width as i64]);
		let shape = self.g.op(
			"Concat",
			&[&dims.batch, &dims.sequence, &width_dim],
			vec![attr_int("axis", 0)],
			"phrase_features.shape",
		);
		let zero_f = self.g.scalar_f32(0.0);
		let zeros = self.g.op("Expand", &[&zero_f, &shape], vec![], "phrase_features");
		let joined = self
			.g
			.op("Concat", &[&h, &zeros], vec![attr_int("axis", -1)], "phrase_input");
		self.linear3(&joined, "phrase_input_projection", e, e + width, "phrase_projected")
	}

	/// Each channel adds confidence * (W @ features + b + cue).
	fn channels(&mut self, mut h: String, channels: &[Channel]) -> Result<String> {
		let e = self.hidden;
		for channel in channels {
			let prefix = channel.prefix;
			let mut features = format!("{prefix}_features");
			if let Some(scale) = &channel.scale {
				let scale = self.g.f32("country_feature_scale", &[scale.len() as i64], scale);
				features = self.g.op(
					"Mul",
					&[&features, &scale],
					vec![],
					&format!("{prefix}_features.scaled"),
				);
			}
			let projected = self.linear3(
				&features,
				&format!("{prefix}_projection"),
				e,
				channel.width,
				&format!("{prefix}.projected"),
			)?;
			let cue = self.param(&format!("{prefix}_token_embedding"), &[e])?;
			let vector = self
				.g
				.op("Add", &[&projected, &cue], vec![], &format!("{prefix}.vector"));
			let confidence = self.unsqueeze(&format!("{prefix}_confidence"), &[-1], &format!("{prefix}.confidence"));
			let signal = self
				.g
				.op("Mul", &[&confidence, &vector], vec![], &format!("{prefix}.signal"));
			h = self.g.op("Add", &[&h, &signal], vec![], &format!("{prefix}.added"));
		}
		Ok(h)
	}

	/// Adds the locale hint's address-system embedding to every position.
	fn locale_hint(&mut self, h: String, config: &ModelConfig) -> Result<String> {
		let systems = config.num_address_systems + 1;
		let table = self.param("locale_hint_embedding.weight", &[systems, self.hidden])?;
		let hint = self.g.op(
			"Gather",
			&[&table, "locale_hint"],
			vec![attr_int("axis", 0)],
			"locale_hint.embedding",
		);
		let hint = self.unsqueeze(&hint, &[1], "locale_hint.row");
		Ok(self.g.op("Add", &[&h, &hint], vec![], "hinted"))
	}

	/// Adds the outcome hint's embedding to every position. A fed −1 gathers the table's last row, "no hint".
	fn outcome_hint(&mut self, h: String, classes: usize) -> Result<String> {
		let table = self.param("outcome_hint_embedding.weight", &[classes + 1, self.hidden])?;
		let hint = self.g.op(
			"Gather",
			&[&table, "outcome_hint"],
			vec![attr_int("axis", 0)],
			"outcome_hint.embedding",
		);
		let hint = self.unsqueeze(&hint, &[1], "outcome_hint.row");
		Ok(self.g.op("Add", &[&h, &hint], vec![], "outcome_hinted"))
	}

	/// The key-padding mask, [B, 1, 1, S], added to every head's scores.
	fn padding_mask(&mut self, zero: &str) -> String {
		let padded = self.g.op("Equal", &["attention_mask", zero], vec![], "padding");
		let minus_inf = self.g.scalar_f32(f32::NEG_INFINITY);
		let zero_f = self.g.scalar_f32(0.0);
		let mask = self
			.g
			.op("Where", &[&padded, &minus_inf, &zero_f], vec![], "padding.additive");
		self.unsqueeze(&mask, &[1, 2], "padding.mask")
	}

	/// Disentangled attention pooling for `outcome_head`: `softmax(masked(query(h))) @ h -> outcome_head`.
	fn outcome_attn_pool(&mut self, h: &str, classes: usize, zero: &str) -> Result<()> {
		let e = self.hidden;
		let scores = self.linear3(h, "outcome_attn_query", 1, e, "outcome_attn.scores")?;
		let last_axis = self.g.ints(&[-1]);
		let scores = self
			.g
			.op("Squeeze", &[&scores, &last_axis], vec![], "outcome_attn.scores.sq");
		let padded = self
			.g
			.op("Equal", &["attention_mask", zero], vec![], "outcome_attn.padding");
		let neg_large = self.g.scalar_f32(-1e9);
		let masked = self
			.g
			.op("Where", &[&padded, &neg_large, &scores], vec![], "outcome_attn.masked");
		let weights = self.g.op(
			"Softmax",
			&[&masked],
			vec![attr_int("axis", -1)],
			"outcome_attn.weights",
		);
		let weights = self.unsqueeze(&weights, &[-1], "outcome_attn.weights.col");
		let weighted = self.g.op("Mul", &[h, &weights], vec![], "outcome_attn.weighted");
		let axis = self.g.ints(&[1]);
		let attrs = vec![attr_int("keepdims", 0), attr_int("noop_with_empty_axes", 0)];
		let h_outcome = self
			.g
			.op("ReduceSum", &[&weighted, &axis], attrs, "outcome_attn.pooled");
		self.gemm(&h_outcome, "outcome_head", classes, e, Some("outcome_logits"))?;
		Ok(())
	}

	/// The heads over the masked mean (or attention pool) of the sequence: the address-system, outcome and locale
	/// logits, and the locale FiLM that conditions `h`. Each head's output is declared in `outputs` where
	/// `PlainOutputs._outputs` orders it.
	fn pooled_heads(
		&mut self,
		mut h: String,
		config: &ModelConfig,
		iface: &Interface,
		zero: &str,
		grammar_probs: Option<&str>,
		outputs: &mut Vec<ValueInfoProto>,
	) -> Result<String> {
		let e = self.hidden;
		let need_mean = iface.locale
			|| iface.address_system
			|| (iface.outcome_head.is_some() && !iface.outcome_attn_pool)
			|| iface.environment_head.is_some();
		let one = self.g.scalar_f32(1.0);
		let pooled = if need_mean {
			// The masked mean over the sequence: sum(h * m) / max(sum(m), 1).
			let m = self.g.op(
				"Cast",
				&["attention_mask"],
				vec![attr_int("to", DataType::Float as i64)],
				"mask.float",
			);
			let m = self.unsqueeze(&m, &[-1], "mask.column");
			let masked = self.g.op("Mul", &[&h, &m], vec![], "pool.masked");
			let axis = self.g.ints(&[1]);
			let attrs = || vec![attr_int("keepdims", 0), attr_int("noop_with_empty_axes", 0)];
			let total = self.g.op("ReduceSum", &[&masked, &axis], attrs(), "pool.sum");
			let count = self.g.op("ReduceSum", &[&m, &axis], attrs(), "pool.count");
			let count = self.g.op("Clip", &[&count, &one], vec![], "pool.count.clamped");
			Some(self.g.op("Div", &[&total, &count], vec![], "pooled"))
		} else {
			None
		};

		if iface.address_system {
			let n = config.num_address_systems;
			self.gemm(
				pooled.as_deref().expect("mean pooled"),
				"address_system_head",
				n,
				e,
				Some("address_system_logits"),
			)?;
			outputs.push(value_info(
				"address_system_logits",
				DataType::Float,
				&[Dim::Fixed(1), Dim::Fixed(n as i64)],
			));
		}
		if let Some(n) = iface.outcome_head {
			if iface.outcome_attn_pool {
				self.outcome_attn_pool(&h, n, zero)?;
			} else {
				self.gemm(
					pooled.as_deref().expect("mean pooled"),
					"outcome_head",
					n,
					e,
					Some("outcome_logits"),
				)?;
			}
			outputs.push(value_info(
				"outcome_logits",
				DataType::Float,
				&[Dim::Fixed(1), Dim::Fixed(n as i64)],
			));
		}
		if let Some(env_dim) = iface.environment_head {
			let pooled = pooled.as_deref().expect("mean pooled");
			let (env_input, env_in_width) = match (grammar_probs, &iface.grammar_smear) {
				(Some(p_g), Some(gs)) => (
					self.g.op(
						"Concat",
						&[pooled, p_g],
						vec![attr_int("axis", -1)],
						"environment.input",
					),
					e + gs.num_families,
				),
				_ => (pooled.to_owned(), e),
			};
			let env_logits = self.gemm(&env_input, "environment_head", env_dim, env_in_width, None)?;
			if env_dim == 8 {
				let (s0, s2, s6, s8, axes, steps) = (
					self.g.ints(&[0]),
					self.g.ints(&[2]),
					self.g.ints(&[6]),
					self.g.ints(&[8]),
					self.g.ints(&[-1]),
					self.g.ints(&[1]),
				);
				let q_head_raw = self.g.op(
					"Slice",
					&[&env_logits, &s0, &s2, &axes, &steps],
					vec![],
					"environment.q_head.raw",
				);
				let q_head = self.g.op("Sigmoid", &[&q_head_raw], vec![], "environment.q_head");
				let regime_raw = self.g.op(
					"Slice",
					&[&env_logits, &s2, &s6, &axes, &steps],
					vec![],
					"environment.regime.raw",
				);
				let regime = self.g.op(
					"Softmax",
					&[&regime_raw],
					vec![attr_int("axis", -1)],
					"environment.regime",
				);
				let q_tail_raw = self.g.op(
					"Slice",
					&[&env_logits, &s6, &s8, &axes, &steps],
					vec![],
					"environment.q_tail.raw",
				);
				let q_tail = self.g.op("Sigmoid", &[&q_tail_raw], vec![], "environment.q_tail");
				self.g.op_into(
					"Concat",
					&[&q_head, &regime, &q_tail],
					vec![attr_int("axis", -1)],
					"environment_preds",
				);
			} else {
				self.g.op_into("Sigmoid", &[&env_logits], vec![], "environment_preds");
			}
			outputs.push(value_info(
				"environment_preds",
				DataType::Float,
				&[Dim::Fixed(1), Dim::Fixed(env_dim as i64)],
			));
		}
		if iface.locale {
			let pooled = pooled.as_deref().expect("mean pooled");
			let n = self.state.shape("locale_head.weight")?.first().copied().unwrap_or(0);
			if let Some(declared) = config.num_locales {
				if declared != n {
					return Err(fail!(
						"locale_head.weight has {n} rows, config num_locales is {declared}"
					));
				}
			}
			self.gemm(pooled, "locale_head", n, e, Some("locale_logits"))?;
			outputs.insert(
				1,
				value_info("locale_logits", DataType::Float, &[Dim::Fixed(1), Dim::Fixed(n as i64)]),
			);

			// FiLM: h = (1 + gamma) * h + beta, gamma and beta the two halves of locale_film(pooled).
			let film = self.gemm(pooled, "locale_film", 2 * e, e, None)?;
			let (start, middle, end, axes, steps) = (
				self.g.ints(&[0]),
				self.g.ints(&[e as i64]),
				self.g.ints(&[i64::MAX]),
				self.g.ints(&[1]),
				self.g.ints(&[1]),
			);
			let gamma = self
				.g
				.op("Slice", &[&film, &start, &middle, &axes, &steps], vec![], "film.gamma");
			let beta = self
				.g
				.op("Slice", &[&film, &middle, &end, &axes, &steps], vec![], "film.beta");
			let gamma = self.g.op("Add", &[&gamma, &one], vec![], "film.gain");
			let gamma = self.unsqueeze(&gamma, &[1], "film.gain.row");
			let beta = self.unsqueeze(&beta, &[1], "film.beta.row");
			let scaled = self.g.op("Mul", &[&gamma, &h], vec![], "film.scaled");
			h = self.g.op("Add", &[&scaled, &beta], vec![], "film");
		}
		Ok(h)
	}

	/// The token classifier, written to the `logits` output.
	fn classifier(&mut self, h: &str, labels: usize) -> Result<()> {
		let e = self.hidden;
		let weight = self.state.f32("classifier.weight", &[labels, e])?;
		let wt = transposed(weight, labels, e);
		let wt = self.g.f32("classifier.weight.T", &[e as i64, labels as i64], &wt);
		let bias = self.param("classifier.bias", &[labels])?;
		let product = self.g.op("MatMul", &[h, &wt], vec![], "classifier.matmul");
		self.g.op_into("Add", &[&product, &bias], vec![], "logits");
		Ok(())
	}
}

/// Builds the ONNX model for a checkpoint already read.
pub fn build_model(config: &ModelConfig, state: &StateDict, options: &ExportOptions) -> Result<ModelProto> {
	let iface = interface(config, state, options)?;
	let e = config.hidden_size;
	if config.num_attention_heads == 0 || !e.is_multiple_of(config.num_attention_heads) {
		return Err(fail!(
			"hidden_size {e} is not divisible by num_attention_heads {}",
			config.num_attention_heads
		));
	}
	let labels = config.labels()?;
	if !labels.is_empty() && labels.len() != config.num_labels {
		return Err(fail!(
			"config id2label has {} labels, num_labels is {}",
			labels.len(),
			config.num_labels
		));
	}

	let mut w = Writer {
		g: GraphBuilder::default(),
		state,
		hidden: e,
	};
	let inputs = graph_inputs(&iface);
	let units = inputs[0].name.clone().unwrap_or_default();
	for input in &inputs {
		w.g.reserve(input.name.as_deref().unwrap_or_default());
	}

	let (mut h, dims) = w.embeddings(config, &iface, &units)?;
	if iface.phrase_width > 0 {
		h = w.phrase_input(h, iface.phrase_width, &dims)?;
	}
	h = w.channels(h, &iface.channels)?;
	h = w.layer_norm(&h, "input_ln")?;
	if iface.locale_hint {
		h = w.locale_hint(h, config)?;
	}
	if let Some(classes) = iface.outcome_hint {
		h = w.outcome_hint(h, classes)?;
	}
	let mask = w.padding_mask(&dims.zero);
	let rel_pos_idx = iface
		.rel_pos_max_dist
		.map(|max_dist| (w.rel_pos_indices(&dims.sequence, &dims.zero, max_dist), max_dist));
	let mut grammar_probs: Option<String> = None;
	for layer in 0..config.num_hidden_layers {
		let rp = rel_pos_idx.as_ref().map(|(name, d)| (name.as_str(), *d));
		h = w.block(
			&h,
			layer,
			config.num_attention_heads,
			config.intermediate_size,
			&mask,
			rp,
		)?;
		if let Some(gs) = &iface.grammar_smear {
			if layer == gs.grammar_layer - 1 {
				grammar_probs = Some(w.grammar_posterior(&h, gs, config, &iface)?);
			}
			if layer >= gs.smear_start_layer {
				let p_g = grammar_probs.as_deref().expect("grammar posterior computed");
				h = w.smear_adapter(&h, p_g, layer, gs)?;
			}
		}
	}
	h = w.layer_norm(&h, "final_ln")?;

	let mut outputs = vec![value_info(
		"logits",
		DataType::Float,
		&[
			Dim::Fixed(1),
			Dim::Param("sequence".into()),
			Dim::Fixed(config.num_labels as i64),
		],
	)];
	if iface.locale || iface.address_system || iface.outcome_head.is_some() || iface.environment_head.is_some() {
		h = w.pooled_heads(h, config, &iface, &dims.zero, grammar_probs.as_deref(), &mut outputs)?;
	}
	w.classifier(&h, config.num_labels)?;

	// The span scores read the classifier's input. They come after `locale_logits` and before
	// `address_system_logits`, as `PlainOutputs._outputs` orders them.
	if let Some(span) = &iface.span {
		w.span_scores(&h, span, &dims.sequence)?;
		outputs.insert(
			1 + usize::from(iface.locale),
			value_info(
				"span_scores",
				DataType::Float,
				&[
					Dim::Fixed(1),
					Dim::Param("sequence".into()),
					Dim::Fixed(span.max_span as i64),
					Dim::Fixed(span.types as i64),
				],
			),
		);
	}
	if let Some(gs) = &iface.grammar_smear {
		outputs.push(value_info(
			"grammar_logits",
			DataType::Float,
			&[Dim::Fixed(1), Dim::Fixed(gs.num_families as i64)],
		));
	}

	let mut graph = GraphProto {
		node: w.g.nodes,
		name: Some("mailwoman_coarse_encoder".into()),
		initializer: w.g.initializers,
		input: inputs,
		output: outputs,
		..Default::default()
	};
	// The intermediate shapes, which onnxruntime's optimizer reads, as the dynamo exporter writes its own.
	crate::shape::annotate(&mut graph);
	Ok(ModelProto {
		ir_version: Some(IR_VERSION),
		opset_import: vec![OperatorSetIdProto {
			domain: Some(String::new()),
			version: Some(OPSET),
		}],
		producer_name: Some("mailwoman-trainer-export".into()),
		producer_version: Some(env!("CARGO_PKG_VERSION").into()),
		graph: Some(graph),
		..Default::default()
	})
}

/// Reads `<checkpoint>/config.json` and the checkpoint's weights (`model.safetensors` or `pytorch_model.bin`) and
/// builds the model.
pub fn export_checkpoint(checkpoint: &Path, options: &ExportOptions) -> Result<ModelProto> {
	let config = ModelConfig::read(&checkpoint.join("config.json"))?;
	let state = read_checkpoint(checkpoint)?;
	build_model(&config, &state, options)
}
