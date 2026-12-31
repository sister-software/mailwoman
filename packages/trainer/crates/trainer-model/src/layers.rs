// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The `torch.nn` modules the encoder is built from, each constructed and applied as torch 2.13 does it.
//!
//! A constructor registers its tensors in the order the Python module registers them and draws its default
//! initialization in the same order. A forward pass issues the operations `torch.nn.functional` issues.

use crate::init;
use crate::store::Store;
use tch::{Kind, Tensor};

/// Whether the module runs as `module.train()` or `module.eval()`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
	Train,
	Eval,
}

impl Mode {
	pub fn training(self) -> bool {
		self == Mode::Train
	}
}

fn name(prefix: &str, leaf: &str) -> String {
	if prefix.is_empty() {
		leaf.to_owned()
	} else {
		format!("{prefix}.{leaf}")
	}
}

fn empty(shape: &[i64]) -> Tensor {
	Tensor::empty(shape, (Kind::Float, tch::Device::Cpu))
}

/// `nn.Linear`.
pub struct Linear {
	pub weight: Tensor,
	pub bias: Option<Tensor>,
}

impl Linear {
	pub fn new(store: &mut Store, prefix: &str, in_features: i64, out_features: i64, bias: bool) -> Self {
		let weight = store.param(&name(prefix, "weight"), empty(&[out_features, in_features]));
		let bias = bias.then(|| store.param(&name(prefix, "bias"), empty(&[out_features])));
		init::kaiming_uniform_sqrt5_(&weight);
		if let Some(b) = &bias {
			init::bias_uniform_(b, &weight);
		}
		Self { weight, bias }
	}

	pub fn forward(&self, x: &Tensor) -> Tensor {
		x.linear(&self.weight, self.bias.as_ref())
	}
}

/// `nn.LayerNorm(hidden)` with the default `eps=1e-5` and an affine weight and bias.
pub struct LayerNorm {
	pub weight: Tensor,
	pub bias: Tensor,
	size: i64,
}

impl LayerNorm {
	pub fn new(store: &mut Store, prefix: &str, size: i64) -> Self {
		let weight = store.param(&name(prefix, "weight"), empty(&[size]));
		let bias = store.param(&name(prefix, "bias"), empty(&[size]));
		init::ones_(&weight);
		init::zeros_(&bias);
		Self { weight, bias, size }
	}

	pub fn forward(&self, x: &Tensor) -> Tensor {
		x.layer_norm([self.size], Some(&self.weight), Some(&self.bias), 1e-5, true)
	}
}

/// `nn.Embedding`, with an optional padding row that receives no gradient.
pub struct Embedding {
	pub weight: Tensor,
	pub padding_idx: Option<i64>,
}

impl Embedding {
	pub fn new(store: &mut Store, prefix: &str, count: i64, dim: i64, padding_idx: Option<i64>) -> Self {
		let weight = store.param(&name(prefix, "weight"), empty(&[count, dim]));
		init::normal_(&weight, 0.0, 1.0);
		if let Some(pad) = padding_idx {
			tch::no_grad(|| {
				let _ = weight.get(pad).fill_(0.0);
			});
		}
		Self { weight, padding_idx }
	}

	pub fn forward(&self, ids: &Tensor) -> Tensor {
		Tensor::embedding(&self.weight, ids, self.padding_idx.unwrap_or(-1), false, false)
	}

	pub fn num_embeddings(&self) -> i64 {
		self.weight.size()[0]
	}
}

/// `nn.Conv1d(in, out, kernel_size=k, padding=k // 2)`.
pub struct Conv1d {
	pub weight: Tensor,
	pub bias: Tensor,
	padding: i64,
}

impl Conv1d {
	pub fn new(store: &mut Store, prefix: &str, in_channels: i64, out_channels: i64, kernel: i64) -> Self {
		let weight = store.param(&name(prefix, "weight"), empty(&[out_channels, in_channels, kernel]));
		let bias = store.param(&name(prefix, "bias"), empty(&[out_channels]));
		init::kaiming_uniform_sqrt5_(&weight);
		let (fan_in, _) = init::fans(&weight);
		if fan_in != 0 {
			let bound = 1.0 / (fan_in as f64).sqrt();
			init::uniform_(&bias, -bound, bound);
		}
		Self {
			weight,
			bias,
			padding: kernel / 2,
		}
	}

	pub fn forward(&self, x: &Tensor) -> Tensor {
		x.conv1d(&self.weight, Some(&self.bias), [1], [self.padding], [1], 1)
	}
}

/// `F.dropout(x, p, training)`.
pub fn dropout(x: &Tensor, p: f64, mode: Mode) -> Tensor {
	x.dropout(p, mode.training())
}

/// Precomputed per-forward attention masks shared across all transformer blocks.
#[derive(Clone, Copy, Default)]
pub struct AttentionContext<'a> {
	/// Additive key-padding mask `[B, 1, 1, S]` with `0` at active keys and `-inf` at padded keys.
	pub kpm_4d: Option<&'a Tensor>,
	/// Clamped relative-position distance indices `[S, S]` in `0..=(2 * max_dist)`.
	pub rel_pos_index: Option<&'a Tensor>,
}

/// Converts a `[B, S]` boolean key-padding mask (`true` at padded keys) into a `[B, 1, 1, S]` additive mask.
pub fn build_additive_kpm(kpm_bool: &Tensor, kind: Kind) -> Tensor {
	let size = kpm_bool.size();
	Tensor::zeros(size.as_slice(), (kind, kpm_bool.device()))
		.masked_fill_(kpm_bool, f64::NEG_INFINITY)
		.view([size[0], 1, 1, size[1]])
}

/// Builds the `[S, S]` relative-position index matrix `(pos_q - pos_k).clamp(-max_dist, max_dist) + max_dist`.
pub fn build_rel_pos_index(seq_len: i64, max_dist: i64, device: tch::Device) -> Tensor {
	let pos_q = Tensor::arange(seq_len, (Kind::Int64, device)).unsqueeze(1);
	let pos_k = Tensor::arange(seq_len, (Kind::Int64, device)).unsqueeze(0);
	(pos_q - pos_k).clamp(-max_dist, max_dist) + max_dist
}

/// `nn.MultiheadAttention(embed_dim, num_heads, dropout, batch_first=True, bias=True)` applied as self-attention
/// with a boolean key padding mask and `need_weights=False`.
pub struct MultiheadAttention {
	pub in_proj_weight: Tensor,
	pub in_proj_bias: Tensor,
	pub out_proj: Linear,
	pub rel_pos_bias: Option<(Embedding, i64)>,
	embed_dim: i64,
	num_heads: i64,
	dropout: f64,
}

impl MultiheadAttention {
	pub fn new(store: &mut Store, prefix: &str, embed_dim: i64, num_heads: i64, dropout: f64) -> Self {
		let in_proj_weight = store.param(&name(prefix, "in_proj_weight"), empty(&[3 * embed_dim, embed_dim]));
		let in_proj_bias = store.param(&name(prefix, "in_proj_bias"), empty(&[3 * embed_dim]));
		let out_proj = Linear::new(store, &name(prefix, "out_proj"), embed_dim, embed_dim, true);
		// `_reset_parameters`.
		init::xavier_uniform_(&in_proj_weight);
		init::zeros_(&in_proj_bias);
		if let Some(b) = &out_proj.bias {
			init::zeros_(b);
		}
		Self {
			in_proj_weight,
			in_proj_bias,
			out_proj,
			rel_pos_bias: None,
			embed_dim,
			num_heads,
			dropout,
		}
	}

	/// Attaches a zero-initialized relative-position bias table `[2 * max_dist + 1, num_heads]` after base init so v8
	/// models without relative-position bias draw identical RNG sequences.
	pub fn attach_rel_pos_bias(&mut self, store: &mut Store, prefix: &str, max_dist: i64) {
		let emb = Embedding::new(
			store,
			&name(prefix, "rel_pos_bias"),
			2 * max_dist + 1,
			self.num_heads,
			None,
		);
		init::zeros_(&emb.weight);
		self.rel_pos_bias = Some((emb, max_dist));
	}

	pub fn num_heads(&self) -> i64 {
		self.num_heads
	}

	/// The fast path `MultiheadAttention.forward` takes: eval mode, no autocast, no relative-position bias, and no
	/// gradient needed.
	fn takes_fast_path(&self, mode: Mode, autocast: bool) -> bool {
		if self.rel_pos_bias.is_some() || mode.training() || self.num_heads % 2 != 0 || autocast {
			return false;
		}
		!(crate::autocast::grad_enabled() && self.in_proj_weight.requires_grad())
	}

	/// Self-attention over `x` `(batch, seq, embed)`. `key_padding_mask` is `true` at a padded key.
	///
	/// Preserves PyTorch `nn.MultiheadAttention(batch_first=True)`'s `(S, B, E)` projection and output stride layout so
	/// standalone block parity tests (`f1_block`) match PyTorch's CPU dropout traversal order. Full-model passes
	/// (`CoarseEncoder`, `SpanEmbedEncoder`) call [`Self::forward_with_context`] for the zero-transpose batch-first path
	/// with hoisted masks.
	pub fn forward(&self, x: &Tensor, key_padding_mask: Option<&Tensor>, mode: Mode, autocast: bool) -> Tensor {
		// `_canonical_mask`: a boolean mask becomes 0 / -inf in the query's dtype.
		let kpm = key_padding_mask.map(|m| {
			if m.kind() == Kind::Bool {
				Tensor::zeros(m.size(), (x.kind(), m.device())).masked_fill_(m, f64::NEG_INFINITY)
			} else {
				m.shallow_clone()
			}
		});
		if self.takes_fast_path(mode, autocast) {
			let mask_type = kpm.as_ref().map(|_| 1i64);
			let (out, _) = Tensor::internal_native_multi_head_attention(
				x,
				x,
				x,
				self.embed_dim,
				self.num_heads,
				&self.in_proj_weight,
				&self.in_proj_bias,
				&self.out_proj.weight,
				self.out_proj.bias.as_ref().expect("out_proj has a bias"),
				kpm.as_ref(),
				false,
				true,
				mask_type,
			);
			return out;
		}
		let (bsz, tgt_len) = (x.size()[0], x.size()[1]);
		let embed_dim = self.embed_dim;
		let heads = self.num_heads;
		let head_dim = embed_dim / heads;
		// batch_first: (batch, seq, E) -> (seq, batch, E).
		let query = x.transpose(1, 0);
		// `_in_projection_packed` for self-attention.
		let proj = query
			.linear(&self.in_proj_weight, Some(&self.in_proj_bias))
			.unflatten(-1, [3, embed_dim])
			.unsqueeze(0)
			.transpose(0, -2)
			.squeeze_dim(-2)
			.contiguous();
		let (q, k, v) = (proj.get(0), proj.get(1), proj.get(2));
		let q = q.view([tgt_len, bsz * heads, head_dim]).transpose(0, 1);
		let src_len = k.size()[0];
		let k = k.view([src_len, bsz * heads, head_dim]).transpose(0, 1);
		let v = v.view([src_len, bsz * heads, head_dim]).transpose(0, 1);
		let mut attn_mask = kpm.map(|m| {
			let merged = m
				.view([bsz, 1, 1, src_len])
				.expand([-1, heads, -1, -1], false)
				.reshape([bsz * heads, 1, src_len]);
			if merged.size()[0] == 1 {
				merged.unsqueeze(0)
			} else {
				merged.view([bsz, heads, -1, src_len])
			}
		});
		if let Some((rel_emb, max_dist)) = &self.rel_pos_bias {
			let rel = build_rel_pos_index(tgt_len, *max_dist, x.device());
			let bias = rel_emb.forward(&rel).permute([2, 0, 1]).unsqueeze(0).to_kind(x.kind());
			attn_mask = Some(match attn_mask {
				Some(m) => m + bias,
				None => bias,
			});
		}
		let dropout_p = if mode.training() { self.dropout } else { 0.0 };
		let q = q.view([bsz, heads, tgt_len, head_dim]);
		let k = k.view([bsz, heads, src_len, head_dim]);
		let v = v.view([bsz, heads, src_len, head_dim]);
		let attn = Tensor::scaled_dot_product_attention(&q, &k, &v, attn_mask.as_ref(), dropout_p, false, None, false);
		let attn = attn.permute([2, 0, 1, 3]).reshape([bsz * tgt_len, embed_dim]);
		let attn = self.out_proj.forward(&attn).view([tgt_len, bsz, embed_dim]);
		attn.transpose(1, 0)
	}

	/// Batch-first self-attention reusing precomputed `[B, 1, 1, S]` key-padding mask and `[S, S]` relative-position
	/// indices hoisted out of the layer loop.
	pub fn forward_with_context(&self, x: &Tensor, ctx: AttentionContext<'_>, mode: Mode, autocast: bool) -> Tensor {
		let (bsz, tgt_len) = (x.size()[0], x.size()[1]);
		if self.takes_fast_path(mode, autocast) {
			let kpm_2d = ctx.kpm_4d.map(|m| {
				let viewed = m.view([bsz, tgt_len]);
				if viewed.kind() == x.kind() {
					viewed
				} else {
					viewed.to_kind(x.kind())
				}
			});
			let mask_type = kpm_2d.as_ref().map(|_| 1i64);
			let (out, _) = Tensor::internal_native_multi_head_attention(
				x,
				x,
				x,
				self.embed_dim,
				self.num_heads,
				&self.in_proj_weight,
				&self.in_proj_bias,
				&self.out_proj.weight,
				self.out_proj.bias.as_ref().expect("out_proj has a bias"),
				kpm_2d.as_ref(),
				false,
				true,
				mask_type,
			);
			return out;
		}
		let embed_dim = self.embed_dim;
		let heads = self.num_heads;
		let head_dim = embed_dim / heads;
		let qkv = x
			.linear(&self.in_proj_weight, Some(&self.in_proj_bias))
			.view([bsz, tgt_len, 3, heads, head_dim]);
		let q = qkv.select(2, 0).transpose(1, 2);
		let k = qkv.select(2, 1).transpose(1, 2);
		let v = qkv.select(2, 2).transpose(1, 2);
		let q_kind = q.kind();
		let mut attn_mask = ctx.kpm_4d.map(|m| {
			if m.kind() == q_kind {
				m.shallow_clone()
			} else {
				m.to_kind(q_kind)
			}
		});
		if let Some((rel_emb, max_dist)) = &self.rel_pos_bias {
			let owned_rel;
			let rel = match ctx.rel_pos_index {
				Some(r) => r,
				None => {
					owned_rel = build_rel_pos_index(tgt_len, *max_dist, x.device());
					&owned_rel
				}
			};
			let bias = rel_emb.forward(rel).permute([2, 0, 1]).unsqueeze(0).to_kind(q_kind);
			attn_mask = Some(match attn_mask {
				Some(m) => m + bias,
				None => bias,
			});
		}
		let dropout_p = if mode.training() { self.dropout } else { 0.0 };
		let attn = Tensor::scaled_dot_product_attention(&q, &k, &v, attn_mask.as_ref(), dropout_p, false, None, false);
		let attn = attn.transpose(1, 2).reshape([bsz, tgt_len, embed_dim]);
		self.out_proj.forward(&attn)
	}
}

/// `nn/blocks.py`'s `EncoderBlock`: one pre-norm transformer block.
pub struct EncoderBlock {
	pub ln1: LayerNorm,
	pub attn: MultiheadAttention,
	pub ln2: LayerNorm,
	pub ff_in: Linear,
	pub ff_out: Linear,
	dropout: f64,
}

impl EncoderBlock {
	pub fn new(store: &mut Store, prefix: &str, hidden: i64, heads: i64, intermediate: i64, dropout: f64) -> Self {
		let ln1 = LayerNorm::new(store, &name(prefix, "ln1"), hidden);
		let attn = MultiheadAttention::new(store, &name(prefix, "attn"), hidden, heads, dropout);
		let ln2 = LayerNorm::new(store, &name(prefix, "ln2"), hidden);
		let ff_in = Linear::new(store, &name(prefix, "ff.0"), hidden, intermediate, true);
		let ff_out = Linear::new(store, &name(prefix, "ff.3"), intermediate, hidden, true);
		Self {
			ln1,
			attn,
			ln2,
			ff_in,
			ff_out,
			dropout,
		}
	}

	pub fn forward(&self, x: &Tensor, key_padding_mask: Option<&Tensor>, mode: Mode, autocast: bool) -> Tensor {
		let h = self.ln1.forward(x);
		let attn = self.attn.forward(&h, key_padding_mask, mode, autocast);
		let x = x + dropout(&attn, self.dropout, mode);
		let h = self.ln2.forward(&x);
		let ff = self.ff_in.forward(&h).gelu("none");
		let ff = self.ff_out.forward(&dropout(&ff, self.dropout, mode));
		x + dropout(&ff, self.dropout, mode)
	}

	pub fn forward_with_context(&self, x: &Tensor, ctx: AttentionContext<'_>, mode: Mode, autocast: bool) -> Tensor {
		let h = self.ln1.forward(x);
		let attn = self.attn.forward_with_context(&h, ctx, mode, autocast);
		let x = x + dropout(&attn, self.dropout, mode);
		let h = self.ln2.forward(&x);
		let ff = self.ff_in.forward(&h).gelu("none");
		let ff = self.ff_out.forward(&dropout(&ff, self.dropout, mode));
		x + dropout(&ff, self.dropout, mode)
	}
}

/// `nn/char_cnn.py`'s `CharCNNEmbedding`: a token's vector composed from its characters.
pub struct CharCnn {
	pub char_embeddings: Embedding,
	pub convs: Vec<Conv1d>,
	pub proj: Linear,
	pad_char_id: i64,
	dropout: f64,
}

impl CharCnn {
	#[allow(clippy::too_many_arguments)]
	pub fn new(
		store: &mut Store,
		prefix: &str,
		char_vocab_size: i64,
		char_embed_dim: i64,
		hidden: i64,
		kernel_sizes: &[i64],
		pad_char_id: i64,
		dropout: f64,
	) -> Self {
		let char_embeddings = Embedding::new(
			store,
			&name(prefix, "char_embeddings"),
			char_vocab_size,
			char_embed_dim,
			Some(pad_char_id),
		);
		let per_kernel = (hidden / kernel_sizes.len() as i64).max(1);
		let convs = kernel_sizes
			.iter()
			.enumerate()
			.map(|(i, &k)| {
				Conv1d::new(
					store,
					&name(prefix, &format!("convs.{i}")),
					char_embed_dim,
					per_kernel,
					k,
				)
			})
			.collect();
		let proj = Linear::new(
			store,
			&name(prefix, "proj"),
			per_kernel * kernel_sizes.len() as i64,
			hidden,
			true,
		);
		Self {
			char_embeddings,
			convs,
			proj,
			pad_char_id,
			dropout,
		}
	}

	pub fn forward(&self, char_ids: &Tensor, mode: Mode) -> Tensor {
		let size = char_ids.size();
		let (bsz, seq, width) = (size[0], size[1], size[2]);
		let flat = char_ids.reshape([bsz * seq, width]);
		let x = self.char_embeddings.forward(&flat).transpose(1, 2);
		let pad_mask = flat.eq(self.pad_char_id).unsqueeze(1);
		let feats: Vec<Tensor> = self
			.convs
			.iter()
			.map(|conv| {
				let c = conv.forward(&x).relu().narrow(-1, 0, width.min(conv_len(&x, conv)));
				let c = c.masked_fill(&pad_mask, -1e4);
				c.max_dim(2, false).0
			})
			.collect();
		let h = dropout(&self.proj.forward(&Tensor::cat(&feats, -1)), self.dropout, mode);
		h.reshape([bsz, seq, -1])
	}
}

/// The output length of a `Conv1d` with `padding = k // 2`, which `[..., :width]` clips to the input width.
fn conv_len(x: &Tensor, conv: &Conv1d) -> i64 {
	let k = conv.weight.size()[2];
	x.size()[2] + 2 * (k / 2) - k + 1
}

/// The v10 UTF-8 byte-CNN stem (`BYTE_VOCAB_SIZE = 257`, `BYTE_PAD_ID = 256`): embeds each unit's lowercase-folded
/// byte window, applies parallel 1-D convolutions, masks padding bytes to `-1e4`, max-pools over the byte window,
/// projects into the backbone hidden dimension, and optionally adds explicit `arXiv:2608.08847` case-shape
/// (`CASE_VOCAB_SIZE = 6`, pad `5`) and combined `(left, right)` boundary (`BOUNDARY_VOCAB_SIZE = 17`, pad `16`)
/// embeddings without increasing sequence length.
pub struct ByteStem {
	pub byte_embeddings: Embedding,
	pub convs: Vec<Conv1d>,
	pub proj: Linear,
	pub case_embeddings: Option<Embedding>,
	pub boundary_embeddings: Option<Embedding>,
	pad_byte_id: i64,
	dropout: f64,
}

impl ByteStem {
	pub const VOCAB_SIZE: i64 = 257;
	pub const PAD_BYTE_ID: i64 = 256;
	pub const CASE_VOCAB_SIZE: i64 = 6;
	pub const CASE_PAD_ID: i64 = 5;
	pub const BOUNDARY_VOCAB_SIZE: i64 = 17;
	pub const BOUNDARY_PAD_ID: i64 = 16;

	pub fn new(
		store: &mut Store,
		prefix: &str,
		byte_embed_dim: i64,
		hidden: i64,
		kernel_sizes: &[i64],
		dropout: f64,
	) -> Self {
		Self::new_with_markers(store, prefix, byte_embed_dim, hidden, kernel_sizes, dropout, false)
	}

	pub fn new_with_markers(
		store: &mut Store,
		prefix: &str,
		byte_embed_dim: i64,
		hidden: i64,
		kernel_sizes: &[i64],
		dropout: f64,
		use_case_boundary_markers: bool,
	) -> Self {
		let byte_embeddings = Embedding::new(
			store,
			&name(prefix, "byte_embeddings"),
			Self::VOCAB_SIZE,
			byte_embed_dim,
			Some(Self::PAD_BYTE_ID),
		);
		let stem_target = if hidden >= 384 { 384 } else { hidden };
		let per_kernel = (stem_target / kernel_sizes.len() as i64).max(1);
		let convs: Vec<Conv1d> = kernel_sizes
			.iter()
			.enumerate()
			.map(|(i, &k)| {
				Conv1d::new(
					store,
					&name(prefix, &format!("convs.{i}")),
					byte_embed_dim,
					per_kernel,
					k,
				)
			})
			.collect();
		let proj = Linear::new(
			store,
			&name(prefix, "proj"),
			per_kernel * kernel_sizes.len() as i64,
			hidden,
			true,
		);
		// Initialize byte embeddings small-normal with padding row zeroed, convs and proj Xavier with zero biases.
		init::normal_(&byte_embeddings.weight, 0.0, 0.02);
		tch::no_grad(|| {
			let _ = byte_embeddings.weight.get(Self::PAD_BYTE_ID).zero_();
		});
		for conv in &convs {
			init::xavier_uniform_(&conv.weight);
			init::zeros_(&conv.bias);
		}
		init::xavier_uniform_(&proj.weight);
		if let Some(b) = &proj.bias {
			init::zeros_(b);
		}
		let (case_embeddings, boundary_embeddings) = if use_case_boundary_markers {
			let c_emb = Embedding::new(
				store,
				&name(prefix, "case_embeddings"),
				Self::CASE_VOCAB_SIZE,
				hidden,
				Some(Self::CASE_PAD_ID),
			);
			let b_emb = Embedding::new(
				store,
				&name(prefix, "boundary_embeddings"),
				Self::BOUNDARY_VOCAB_SIZE,
				hidden,
				Some(Self::BOUNDARY_PAD_ID),
			);
			init::normal_(&c_emb.weight, 0.0, 0.02);
			init::normal_(&b_emb.weight, 0.0, 0.02);
			tch::no_grad(|| {
				let _ = c_emb.weight.get(Self::CASE_PAD_ID).zero_();
				let _ = b_emb.weight.get(Self::BOUNDARY_PAD_ID).zero_();
			});
			(Some(c_emb), Some(b_emb))
		} else {
			(None, None)
		};
		Self {
			byte_embeddings,
			convs,
			proj,
			case_embeddings,
			boundary_embeddings,
			pad_byte_id: Self::PAD_BYTE_ID,
			dropout,
		}
	}

	pub fn forward(&self, byte_ids: &Tensor, mode: Mode) -> Tensor {
		self.forward_with_markers(byte_ids, None, None, mode)
	}

	pub fn forward_with_markers(
		&self,
		byte_ids: &Tensor,
		case_ids: Option<&Tensor>,
		boundary_ids: Option<&Tensor>,
		mode: Mode,
	) -> Tensor {
		let size = byte_ids.size();
		let (bsz, seq, width) = (size[0], size[1], size[2]);
		let flat_raw = byte_ids.reshape([bsz * seq, width]);
		let pad_mask = flat_raw.eq(self.pad_byte_id).unsqueeze(1);
		let flat = if flat_raw.kind() == Kind::Int64 {
			flat_raw
		} else {
			flat_raw.to_kind(Kind::Int64)
		};
		// Cast byte embeddings to the active autocast dtype before transposing so the contiguous
		// `(B*S, D, W)` buffer halves its peak memory and HBM write bandwidth under bf16/fp16 training.
		let embedded = self.byte_embeddings.forward(&flat);
		let embedded = match crate::autocast::Autocast::active_kind(embedded.device()) {
			Some(kind) if embedded.kind() != kind => embedded.to_kind(kind),
			_ => embedded,
		};
		let x = embedded.transpose(1, 2).contiguous();
		let feats: Vec<Tensor> = self
			.convs
			.iter()
			.map(|conv| {
				let c = conv.forward(&x).relu_();
				let out_w = conv_len(&x, conv);
				let c = if out_w > width { c.narrow(-1, 0, width) } else { c };
				c.masked_fill(&pad_mask, -1e4).max_dim(2, false).0
			})
			.collect();
		let mut h = self.proj.forward(&Tensor::cat(&feats, -1)).reshape([bsz, seq, -1]);
		let kind = h.kind();
		if let (Some(emb), Some(ids)) = (&self.case_embeddings, case_ids) {
			let ids_i64 = if ids.kind() == Kind::Int64 {
				ids.shallow_clone()
			} else {
				ids.to_kind(Kind::Int64)
			};
			h = h + emb.forward(&ids_i64).to_kind(kind);
		}
		if let (Some(emb), Some(ids)) = (&self.boundary_embeddings, boundary_ids) {
			let ids_i64 = if ids.kind() == Kind::Int64 {
				ids.shallow_clone()
			} else {
				ids.to_kind(Kind::Int64)
			};
			h = h + emb.forward(&ids_i64).to_kind(kind);
		}
		dropout(&h, self.dropout, mode)
	}
}

/// One layer's SMEAR soft-merged FiLM + rank-`R` LoRA adapter conditioned on the layer-2 grammar posterior `p_g`.
///
/// Both `film` and `lora_up` start at zero so the adapter is the identity at initialization.
pub struct SmearAdapter {
	pub film: Linear,
	pub lora_down: Tensor,
	pub lora_up: Tensor,
	hidden: i64,
	rank: i64,
}

impl SmearAdapter {
	pub fn new(store: &mut Store, prefix: &str, num_families: i64, hidden: i64, rank: i64) -> Self {
		let film = Linear::new(store, &name(prefix, "film"), num_families, 2 * hidden, true);
		init::zeros_(&film.weight);
		if let Some(b) = &film.bias {
			init::zeros_(b);
		}
		let lora_down = store.param(&name(prefix, "lora_down"), empty(&[num_families, hidden * rank]));
		init::normal_(&lora_down, 0.0, 0.02);
		let lora_up = store.param(&name(prefix, "lora_up"), empty(&[num_families, rank * hidden]));
		init::zeros_(&lora_up);
		Self {
			film,
			lora_down,
			lora_up,
			hidden,
			rank,
		}
	}

	pub fn forward(&self, h: &Tensor, p_g: &Tensor) -> Tensor {
		let p_g = p_g.to_kind(h.kind());
		let film = self.film.forward(&p_g);
		let gamma = film.narrow(-1, 0, self.hidden);
		let beta = film.narrow(-1, self.hidden, self.hidden);
		let h = (gamma + 1.0).unsqueeze(1) * h + beta.unsqueeze(1);
		let bsz = h.size()[0];
		let w_down = p_g
			.matmul(&self.lora_down.to_kind(h.kind()))
			.view([bsz, self.hidden, self.rank]);
		let w_up = p_g
			.matmul(&self.lora_up.to_kind(h.kind()))
			.view([bsz, self.rank, self.hidden]);
		let residual = h.bmm(&w_down).gelu("none").bmm(&w_up);
		h + residual
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use tch::Device;

	/// Prior `(S, B, E)` reference implementation of `MultiheadAttention::forward` for parity testing.
	fn mha_reference_forward(
		mha: &MultiheadAttention,
		x: &Tensor,
		key_padding_mask: Option<&Tensor>,
		mode: Mode,
	) -> Tensor {
		let kpm = key_padding_mask.map(|m| {
			if m.kind() == Kind::Bool {
				Tensor::zeros(m.size(), (x.kind(), m.device())).masked_fill_(m, f64::NEG_INFINITY)
			} else {
				m.shallow_clone()
			}
		});
		let (bsz, tgt_len) = (x.size()[0], x.size()[1]);
		let embed_dim = mha.embed_dim;
		let heads = mha.num_heads;
		let head_dim = embed_dim / heads;
		let query = x.transpose(1, 0);
		let proj = query
			.linear(&mha.in_proj_weight, Some(&mha.in_proj_bias))
			.unflatten(-1, [3, embed_dim])
			.unsqueeze(0)
			.transpose(0, -2)
			.squeeze_dim(-2)
			.contiguous();
		let (q, k, v) = (proj.get(0), proj.get(1), proj.get(2));
		let q = q.view([tgt_len, bsz * heads, head_dim]).transpose(0, 1);
		let src_len = k.size()[0];
		let k = k.view([src_len, bsz * heads, head_dim]).transpose(0, 1);
		let v = v.view([src_len, bsz * heads, head_dim]).transpose(0, 1);
		let mut attn_mask = kpm.map(|m| {
			let merged = m
				.view([bsz, 1, 1, src_len])
				.expand([-1, heads, -1, -1], false)
				.reshape([bsz * heads, 1, src_len]);
			if merged.size()[0] == 1 {
				merged.unsqueeze(0)
			} else {
				merged.view([bsz, heads, -1, src_len])
			}
		});
		if let Some((rel_emb, max_dist)) = &mha.rel_pos_bias {
			let pos_q = Tensor::arange(tgt_len, (Kind::Int64, x.device())).unsqueeze(1);
			let pos_k = Tensor::arange(src_len, (Kind::Int64, x.device())).unsqueeze(0);
			let rel = (pos_q - pos_k).clamp(-*max_dist, *max_dist) + *max_dist;
			let bias = rel_emb.forward(&rel).permute([2, 0, 1]).unsqueeze(0).to_kind(x.kind());
			attn_mask = Some(match attn_mask {
				Some(m) => m + bias,
				None => bias,
			});
		}
		let dropout_p = if mode.training() { mha.dropout } else { 0.0 };
		let q = q.view([bsz, heads, tgt_len, head_dim]);
		let k = k.view([bsz, heads, src_len, head_dim]);
		let v = v.view([bsz, heads, src_len, head_dim]);
		let attn = Tensor::scaled_dot_product_attention(&q, &k, &v, attn_mask.as_ref(), dropout_p, false, None, false);
		let attn = attn.permute([2, 0, 1, 3]).reshape([bsz * tgt_len, embed_dim]);
		let attn = mha.out_proj.forward(&attn).view([tgt_len, bsz, embed_dim]);
		attn.transpose(1, 0)
	}

	fn assert_close(label: &str, a: &Tensor, b: &Tensor, tol: f64) {
		let diff = (a - b).abs().max().double_value(&[]);
		assert!(diff < tol, "{label}: max abs diff {diff} >= {tol}");
	}

	#[test]
	fn batch_first_hoisted_mha_matches_reference_forward_and_backward() {
		tch::manual_seed(71);
		let (bsz, seq, embed, heads) = (3i64, 7i64, 32i64, 4i64);
		for use_rel in [false, true] {
			let mut store_new = Store::default();
			let mut mha_new = MultiheadAttention::new(&mut store_new, "attn", embed, heads, 0.0);
			let mut store_ref = Store::default();
			let mut mha_ref = MultiheadAttention::new(&mut store_ref, "attn", embed, heads, 0.0);
			if use_rel {
				mha_new.attach_rel_pos_bias(&mut store_new, "attn", 8);
				mha_ref.attach_rel_pos_bias(&mut store_ref, "attn", 8);
			}
			tch::no_grad(|| {
				mha_ref.in_proj_weight.shallow_clone().copy_(&mha_new.in_proj_weight);
				mha_ref.in_proj_bias.shallow_clone().copy_(&mha_new.in_proj_bias);
				mha_ref.out_proj.weight.shallow_clone().copy_(&mha_new.out_proj.weight);
				mha_ref
					.out_proj
					.bias
					.as_ref()
					.unwrap()
					.shallow_clone()
					.copy_(mha_new.out_proj.bias.as_ref().unwrap());
				if let (Some((e_new, _)), Some((e_ref, _))) = (&mha_new.rel_pos_bias, &mha_ref.rel_pos_bias) {
					let _ = e_new.weight.shallow_clone().normal_(0.0, 0.2);
					e_ref.weight.shallow_clone().copy_(&e_new.weight);
				}
			});

			let base_x = Tensor::randn([bsz, seq, embed], (Kind::Float, Device::Cpu));
			let x_new = base_x.detach().copy().set_requires_grad(true);
			let x_ref = base_x.detach().copy().set_requires_grad(true);
			let kpm_bool = Tensor::from_slice(&[
				false, false, false, false, false, true, true, false, false, false, true, true, true, true, false,
				false, false, false, false, false, false,
			])
			.view([bsz, seq]);
			let kpm_4d = build_additive_kpm(&kpm_bool, Kind::Float);
			let rel_idx = use_rel.then(|| build_rel_pos_index(seq, 8, Device::Cpu));
			let ctx = AttentionContext {
				kpm_4d: Some(&kpm_4d),
				rel_pos_index: rel_idx.as_ref(),
			};

			let out_new = mha_new.forward_with_context(&x_new, ctx, Mode::Train, false);
			let out_ref = mha_reference_forward(&mha_ref, &x_ref, Some(&kpm_bool), Mode::Train);
			assert_close("mha forward", &out_new, &out_ref, 1e-5);

			let grad_w = Tensor::randn([bsz, seq, embed], (Kind::Float, Device::Cpu));
			(&out_new * &grad_w).sum(Kind::Float).backward();
			(&out_ref * &grad_w).sum(Kind::Float).backward();

			assert_close("mha grad x", &x_new.grad(), &x_ref.grad(), 1e-5);
			assert_close(
				"mha grad in_proj_weight",
				&mha_new.in_proj_weight.grad(),
				&mha_ref.in_proj_weight.grad(),
				1e-5,
			);
			assert_close(
				"mha grad in_proj_bias",
				&mha_new.in_proj_bias.grad(),
				&mha_ref.in_proj_bias.grad(),
				1e-5,
			);
			assert_close(
				"mha grad out_proj.weight",
				&mha_new.out_proj.weight.grad(),
				&mha_ref.out_proj.weight.grad(),
				1e-5,
			);
			if let (Some((e_new, _)), Some((e_ref, _))) = (&mha_new.rel_pos_bias, &mha_ref.rel_pos_bias) {
				assert_close(
					"mha grad rel_pos_bias",
					&e_new.weight.grad(),
					&e_ref.weight.grad(),
					1e-5,
				);
			}
		}
	}

	#[test]
	fn bytestem_w_trimmed_int16_matches_full_w48_int64_forward_and_backward() {
		tch::manual_seed(83);
		let (bsz, seq, full_w, trim_w) = (2i64, 5i64, 48i64, 16i64);
		let mut store_full = Store::default();
		let stem_full = ByteStem::new_with_markers(&mut store_full, "byte_stem", 16, 32, &[1, 3, 5], 0.0, true);
		let mut store_trim = Store::default();
		let stem_trim = ByteStem::new_with_markers(&mut store_trim, "byte_stem", 16, 32, &[1, 3, 5], 0.0, true);
		tch::no_grad(|| {
			for ((_, pf), (_, pt)) in store_full.parameters().iter().zip(store_trim.parameters().iter()) {
				pt.shallow_clone().copy_(pf);
			}
		});

		// Real bytes strictly inside `[0, 12)` so trimming to `trim_w = 16` preserves every non-pad byte.
		let mut raw_bytes = vec![ByteStem::PAD_BYTE_ID; (bsz * seq * full_w) as usize];
		for b in 0..bsz {
			for s in 0..seq {
				// Leave the last token of row 1 completely padded to cover all-pad rows too.
				if b == 1 && s == seq - 1 {
					continue;
				}
				let len = ((b * 3 + s * 2) % 11 + 1) as usize;
				let base = ((b * seq + s) * full_w) as usize;
				for k in 0..len {
					raw_bytes[base + k] = 32 + ((b * 17 + s * 13 + k as i64 * 7) % 90);
				}
			}
		}
		let bytes_full = Tensor::from_slice(&raw_bytes).view([bsz, seq, full_w]);
		let bytes_trim_i16 = bytes_full.narrow(2, 0, trim_w).to_kind(Kind::Int16).contiguous();
		let case_i64 = Tensor::from_slice(&[0i64, 1, 2, 3, 4, 1, 2, 3, 0, 5]).view([bsz, seq]);
		let case_i16 = case_i64.to_kind(Kind::Int16);
		let bound_i64 = Tensor::from_slice(&[0i64, 5, 10, 15, 2, 4, 8, 12, 1, 16]).view([bsz, seq]);
		let bound_i16 = bound_i64.to_kind(Kind::Int16);

		let out_full = stem_full.forward_with_markers(&bytes_full, Some(&case_i64), Some(&bound_i64), Mode::Train);
		let out_trim = stem_trim.forward_with_markers(&bytes_trim_i16, Some(&case_i16), Some(&bound_i16), Mode::Train);
		assert_close("bytestem forward", &out_full, &out_trim, 1e-6);

		let grad_w = Tensor::randn([bsz, seq, 32], (Kind::Float, Device::Cpu));
		(&out_full * &grad_w).sum(Kind::Float).backward();
		(&out_trim * &grad_w).sum(Kind::Float).backward();

		for ((name, pf), (_, pt)) in store_full.parameters().iter().zip(store_trim.parameters().iter()) {
			assert!(pf.grad().defined() && pt.grad().defined(), "{name} missing grad");
			assert_close(&format!("bytestem grad {name}"), &pf.grad(), &pt.grad(), 1e-6);
		}
	}
}
