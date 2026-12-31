// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Encoder-only byte-stem bi-encoder (`span-embed`) reusing `trainer-model`'s `ByteStem` and `EncoderBlock`.
//!
//! Produces a fixed-width, L2-normalized sequence embedding (`num_labels = 0`, `EMBEDDING_HEAD | EMBEDDING_L2_NORM`)
//! trained strictly from scratch on zero-ODbL span-to-record pairs. Every parameter name matches
//! `packages/neural/tools/mwn1/safetensors.ts` and `neural-infer` (`MWN1`) so one `MWN1` container runs
//! directly in Node, Cloudflare Workers, and browser WASM without a second model architecture.

use crate::autocast::Autocast;
use crate::checkpoint::{CONFIG_FILE, MODEL_FILE};
use crate::init;
use crate::layers::{
	build_additive_kpm, build_rel_pos_index, dropout, AttentionContext, ByteStem, EncoderBlock, LayerNorm, Linear, Mode,
};
use crate::store::Store;
use crate::{fail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use tch::{Device, Kind, Tensor};

fn default_max_position_embeddings() -> i64 {
	128
}

fn default_hidden_dropout_prob() -> f64 {
	0.1
}

fn default_byte_embed_dim() -> i64 {
	64
}

fn default_byte_kernel_sizes() -> Vec<i64> {
	vec![1, 3, 5]
}

fn default_byte_window() -> i64 {
	32
}

fn default_true() -> bool {
	true
}

fn default_rel_pos_max_dist() -> i64 {
	32
}

fn default_embedding_dim() -> i64 {
	128
}

fn default_matryoshka_dims() -> Vec<i64> {
	vec![64, 128]
}

/// Architecture specification for an encoder-only byte-stem `span-embed` bi-encoder.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SpanEmbedSpec {
	pub hidden_size: i64,
	pub num_hidden_layers: i64,
	pub num_attention_heads: i64,
	pub intermediate_size: i64,
	#[serde(default = "default_max_position_embeddings")]
	pub max_position_embeddings: i64,
	#[serde(default = "default_hidden_dropout_prob")]
	pub hidden_dropout_prob: f64,
	#[serde(default = "default_byte_embed_dim")]
	pub byte_embed_dim: i64,
	#[serde(default = "default_byte_kernel_sizes")]
	pub byte_kernel_sizes: Vec<i64>,
	#[serde(default = "default_byte_window")]
	pub byte_window: i64,
	#[serde(default = "default_true")]
	pub use_rel_pos_bias: bool,
	#[serde(default = "default_rel_pos_max_dist")]
	pub rel_pos_max_dist: i64,
	#[serde(default = "default_embedding_dim")]
	pub embedding_dim: i64,
	#[serde(default = "default_true")]
	pub embedding_l2_norm: bool,
	#[serde(default = "default_matryoshka_dims")]
	pub matryoshka_dims: Vec<i64>,
}

impl Default for SpanEmbedSpec {
	/// Default ~5M–6M-parameter byte-stem `span-embed` configuration:
	/// 6 layers, 256 hidden, 4 attention heads, 1024 FFN, 128-d L2-normalized embedding
	/// with Matryoshka supervision at 64-d and 128-d.
	fn default() -> Self {
		Self {
			hidden_size: 256,
			num_hidden_layers: 6,
			num_attention_heads: 4,
			intermediate_size: 1024,
			max_position_embeddings: 128,
			hidden_dropout_prob: 0.1,
			byte_embed_dim: 64,
			byte_kernel_sizes: vec![1, 3, 5],
			byte_window: 32,
			use_rel_pos_bias: true,
			rel_pos_max_dist: 32,
			embedding_dim: 128,
			embedding_l2_norm: true,
			matryoshka_dims: vec![64, 128],
		}
	}
}

impl SpanEmbedSpec {
	/// Validates every dimension and Matryoshka target width.
	pub fn checked(self) -> Result<Self> {
		if self.hidden_size < 1 || self.num_hidden_layers < 1 || self.num_attention_heads < 1 {
			return Err(fail!(
				"span-embed requires positive hidden_size ({}), num_hidden_layers ({}), and num_attention_heads ({})",
				self.hidden_size,
				self.num_hidden_layers,
				self.num_attention_heads
			));
		}
		if self.hidden_size % self.num_attention_heads != 0 {
			return Err(fail!(
				"hidden_size ({}) must be divisible by num_attention_heads ({})",
				self.hidden_size,
				self.num_attention_heads
			));
		}
		if self.intermediate_size < 1 || self.max_position_embeddings < 1 {
			return Err(fail!(
				"intermediate_size ({}) and max_position_embeddings ({}) must be positive",
				self.intermediate_size,
				self.max_position_embeddings
			));
		}
		if self.byte_embed_dim < 1 || self.byte_window < 1 {
			return Err(fail!(
				"byte_embed_dim ({}) and byte_window ({}) must be positive",
				self.byte_embed_dim,
				self.byte_window
			));
		}
		if self.byte_kernel_sizes.is_empty() || self.byte_kernel_sizes.iter().any(|&k| k < 1) {
			return Err(fail!(
				"byte_kernel_sizes must be non-empty positive integers, got {:?}",
				self.byte_kernel_sizes
			));
		}
		if self.use_rel_pos_bias && self.rel_pos_max_dist < 1 {
			return Err(fail!(
				"use_rel_pos_bias=true requires rel_pos_max_dist >= 1, got {}",
				self.rel_pos_max_dist
			));
		}
		if self.embedding_dim < 1 {
			return Err(fail!("embedding_dim must be positive, got {}", self.embedding_dim));
		}
		for &m in &self.matryoshka_dims {
			if m < 1 || m > self.embedding_dim {
				return Err(fail!("matryoshka_dims entry {m} outside 1..={}", self.embedding_dim));
			}
		}
		Ok(self)
	}

	/// Effective Matryoshka widths evaluated in the contrastive objective.
	pub fn effective_matryoshka_dims(&self) -> Vec<i64> {
		if self.matryoshka_dims.is_empty() {
			vec![self.embedding_dim]
		} else {
			self.matryoshka_dims.clone()
		}
	}

	/// Serializes `config.json` in the exact format `convertSafetensorsToMWN1` reads.
	pub fn to_config_json(&self) -> Value {
		json!({
			"model_type": "mailwoman-span-embed",
			"lineage": "zero-odbl-from-scratch",
			"hidden_size": self.hidden_size,
			"num_hidden_layers": self.num_hidden_layers,
			"num_attention_heads": self.num_attention_heads,
			"intermediate_size": self.intermediate_size,
			"max_position_embeddings": self.max_position_embeddings,
			"hidden_dropout_prob": self.hidden_dropout_prob,
			"num_labels": 0,
			"use_byte_stem": true,
			"byte_embed_dim": self.byte_embed_dim,
			"byte_kernel_sizes": self.byte_kernel_sizes,
			"byte_window": self.byte_window,
			"use_rel_pos_bias": self.use_rel_pos_bias,
			"rel_pos_max_dist": self.rel_pos_max_dist,
			"use_embedding_head": true,
			"embedding_dim": self.embedding_dim,
			"embedding_l2_norm": self.embedding_l2_norm,
			"matryoshka_dims": self.effective_matryoshka_dims(),
		})
	}

	/// Parses a `span-embed` checkpoint's `config.json`.
	pub fn from_config_json(text: &str) -> Result<Self> {
		let spec: Self = serde_json::from_str(text)?;
		spec.checked()
	}
}

/// Single-dynasty encoder-only byte-stem bi-encoder (`num_labels = 0`, `EMBEDDING_HEAD | EMBEDDING_L2_NORM`).
pub struct SpanEmbedEncoder {
	pub spec: SpanEmbedSpec,
	pub store: Store,
	pub mode: Mode,
	byte_stem: ByteStem,
	input_ln: LayerNorm,
	blocks: Vec<EncoderBlock>,
	final_ln: LayerNorm,
	embedding_proj: Linear,
	device: Device,
}

impl SpanEmbedEncoder {
	/// Constructs a freshly initialized encoder on the CPU (strictly from scratch).
	pub fn new(spec: SpanEmbedSpec) -> Result<Self> {
		let spec = spec.checked()?;
		let mut s = Store::default();
		let h = spec.hidden_size;

		let byte_stem = ByteStem::new(
			&mut s,
			"byte_stem",
			spec.byte_embed_dim,
			h,
			&spec.byte_kernel_sizes,
			spec.hidden_dropout_prob,
		);
		let input_ln = LayerNorm::new(&mut s, "input_ln", h);
		let mut blocks: Vec<EncoderBlock> = (0..spec.num_hidden_layers)
			.map(|i| {
				EncoderBlock::new(
					&mut s,
					&format!("blocks.{i}"),
					h,
					spec.num_attention_heads,
					spec.intermediate_size,
					spec.hidden_dropout_prob,
				)
			})
			.collect();
		if spec.use_rel_pos_bias {
			for (i, block) in blocks.iter_mut().enumerate() {
				block
					.attn
					.attach_rel_pos_bias(&mut s, &format!("blocks.{i}.attn"), spec.rel_pos_max_dist);
			}
		}
		let final_ln = LayerNorm::new(&mut s, "final_ln", h);
		let embedding_proj = Linear::new(&mut s, "embedding_proj", h, spec.embedding_dim, true);
		init::xavier_uniform_(&embedding_proj.weight);
		if let Some(bias) = &embedding_proj.bias {
			init::zeros_(bias);
		}

		// Reset transformer block matrices with Xavier and vectors with zeros, matching `CoarseEncoder`.
		for (name, p) in s.parameters() {
			if name.starts_with("byte_stem.")
				|| name.starts_with("embedding_proj.")
				|| name.ends_with(".rel_pos_bias.weight")
			{
				continue;
			}
			if p.dim() > 1 {
				init::xavier_uniform_(&p);
			} else if p.dim() == 1 && p.requires_grad() {
				init::zeros_(&p);
			}
		}
		let mut norms = vec![&input_ln, &final_ln];
		for block in &blocks {
			norms.push(&block.ln1);
			norms.push(&block.ln2);
		}
		for ln in norms {
			init::ones_(&ln.weight);
			init::zeros_(&ln.bias);
		}

		Ok(Self {
			spec,
			store: s,
			mode: Mode::Train,
			byte_stem,
			input_ln,
			blocks,
			final_ln,
			embedding_proj,
			device: Device::Cpu,
		})
	}

	/// Moves all parameters to `device`.
	pub fn to_device(&mut self, device: Device) {
		self.store.to_device(device);
		self.device = device;
	}

	pub fn device(&self) -> Device {
		self.device
	}

	pub fn parameter_count(&self) -> i64 {
		self.store.parameter_count()
	}

	/// Encodes a batch of byte windows `byte_ids: [B, S, W]` with `attention_mask: [B, S]` (`1` valid, `0` pad)
	/// into `[B, embedding_dim]` vectors, L2-normalized when `spec.embedding_l2_norm` is enabled.
	///
	/// Exact operation order matches `packages/neural/crates/neural-infer/src/forward.rs`:
	/// `byte_stem -> input_ln -> blocks -> final_ln -> masked_mean_pool -> embedding_proj -> L2 norm`.
	pub fn forward(&self, byte_ids: &Tensor, attention_mask: &Tensor) -> Result<Tensor> {
		let size = byte_ids.size();
		if size.len() != 3 {
			return Err(fail!("byte_ids must have shape [B, S, W], got {size:?}"));
		}
		let seq_len = size[1];
		if seq_len < 1 || seq_len > self.spec.max_position_embeddings {
			return Err(fail!(
				"sequence length {seq_len} outside 1..={}",
				self.spec.max_position_embeddings
			));
		}
		let autocast = Autocast::is_enabled(self.device);
		let stem = self.byte_stem.forward(byte_ids, self.mode);
		let mut h = dropout(&self.input_ln.forward(&stem), self.spec.hidden_dropout_prob, self.mode);
		let kpm_4d = build_additive_kpm(&attention_mask.eq(0), h.kind());
		let rel_pos_index = self
			.spec
			.use_rel_pos_bias
			.then(|| build_rel_pos_index(seq_len, self.spec.rel_pos_max_dist, self.device));
		let attn_ctx = AttentionContext {
			kpm_4d: Some(&kpm_4d),
			rel_pos_index: rel_pos_index.as_ref(),
		};
		for block in &self.blocks {
			h = block.forward_with_context(&h, attn_ctx, self.mode, autocast);
		}
		let h = self.final_ln.forward(&h);
		let mask = attention_mask.to_kind(Kind::Float).unsqueeze(-1);
		let pooled = (h.to_kind(Kind::Float) * &mask).sum_dim_intlist(&[1i64][..], false, None)
			/ mask.sum_dim_intlist(&[1i64][..], false, None).clamp_min(1.0);
		let projected = self
			.embedding_proj
			.forward(&pooled.to_kind(h.kind()))
			.to_kind(Kind::Float);
		if self.spec.embedding_l2_norm {
			let norm = projected
				.pow_tensor_scalar(2.0)
				.sum_dim_intlist(&[-1i64][..], true, None)
				.clamp_min(1e-24)
				.sqrt();
			Ok(projected / norm)
		} else {
			Ok(projected)
		}
	}

	/// Saves `model.safetensors` and `config.json` into `dir`.
	pub fn save(&self, dir: &Path) -> Result<()> {
		std::fs::create_dir_all(dir)?;
		let tensors: Vec<(String, Tensor)> = self
			.store
			.state_dict()
			.into_iter()
			.map(|(n, t)| (n, t.detach().to_device(Device::Cpu).to_kind(Kind::Float).contiguous()))
			.collect();
		Tensor::write_safetensors(&tensors, dir.join(MODEL_FILE))?;
		let mut config = serde_json::to_string_pretty(&self.spec.to_config_json())?;
		config.push('\n');
		std::fs::write(dir.join(CONFIG_FILE), config)?;
		Ok(())
	}

	/// Loads a `span-embed` checkpoint directory (`config.json` + `model.safetensors`).
	pub fn from_pretrained(dir: &Path) -> Result<Self> {
		let text = std::fs::read_to_string(dir.join(CONFIG_FILE))?;
		let spec = SpanEmbedSpec::from_config_json(&text)?;
		let model = Self::new(spec)?;
		let tensors = Tensor::read_safetensors(dir.join(MODEL_FILE))?;
		model.store.load(&tensors, true)?;
		Ok(model)
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use tempfile::tempdir;

	#[test]
	fn default_spec_is_in_6m_budget_and_roundtrips_config() {
		let spec = SpanEmbedSpec::default();
		let model = SpanEmbedEncoder::new(spec.clone()).expect("build default 6M span-embed");
		let params = model.parameter_count();
		// 6 layers × (256 hidden, 4 heads, 1024 FFN) + byte stem + 256×128 proj ≈ 4.91M parameters (~5M int8 bytes).
		assert!(
			(4_500_000..=6_500_000).contains(&params),
			"expected ~5M-6M parameters, got {params}"
		);
		let json = serde_json::to_string_pretty(&spec.to_config_json()).unwrap();
		let parsed = SpanEmbedSpec::from_config_json(&json).unwrap();
		assert_eq!(parsed, spec);
	}

	#[test]
	fn forward_emits_unit_l2_embeddings_and_saves_bit_identical() {
		tch::manual_seed(42);
		let spec = SpanEmbedSpec {
			hidden_size: 32,
			num_hidden_layers: 2,
			num_attention_heads: 2,
			intermediate_size: 64,
			max_position_embeddings: 16,
			hidden_dropout_prob: 0.0,
			byte_embed_dim: 16,
			byte_kernel_sizes: vec![1, 3],
			byte_window: 8,
			use_rel_pos_bias: true,
			rel_pos_max_dist: 4,
			embedding_dim: 16,
			embedding_l2_norm: true,
			matryoshka_dims: vec![8, 16],
		};
		let mut model = SpanEmbedEncoder::new(spec).unwrap();
		model.mode = Mode::Eval;

		let byte_ids = Tensor::full([2, 4, 8], ByteStem::PAD_BYTE_ID, (Kind::Int64, Device::Cpu));
		let _ = byte_ids.get(0).get(0).get(0).fill_(b'A' as i64);
		let _ = byte_ids.get(1).get(0).get(0).fill_(b'Z' as i64);
		let attn_mask = Tensor::from_slice(&[1i64, 1, 0, 0, 1, 1, 1, 0]).view([2, 4]);

		let emb = model.forward(&byte_ids, &attn_mask).unwrap();
		assert_eq!(emb.size(), [2, 16]);
		let norms: Vec<f32> = Vec::try_from(
			emb.pow_tensor_scalar(2.0)
				.sum_dim_intlist(&[-1i64][..], false, None)
				.sqrt(),
		)
		.unwrap();
		for n in norms {
			assert!((n - 1.0).abs() < 1e-5, "expected unit L2 norm, got {n}");
		}

		let dir = tempdir().unwrap();
		model.save(dir.path()).unwrap();
		let mut reloaded = SpanEmbedEncoder::from_pretrained(dir.path()).unwrap();
		reloaded.mode = Mode::Eval;
		let emb2 = reloaded.forward(&byte_ids, &attn_mask).unwrap();
		let diff: f64 = (&emb - &emb2).abs().max().double_value(&[]);
		assert_eq!(diff, 0.0, "reloaded span-embed forward drifted by {diff}");
	}
}
