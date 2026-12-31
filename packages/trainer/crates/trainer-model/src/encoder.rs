// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `MailwomanCoarseEncoder`: construction, the supervised forward pass with its losses, and the MLM forward pass.
//!
//! Construction registers every tensor in the order `nn/encoder/model.py` does and draws every default
//! initialization, then `_init_weights`, then the address-system modules, so the generator ends where the Python
//! constructor leaves it. The forward pass issues `channels.py`, `model.py`, `losses.py` and
//! `address_system.py`'s operations in their order.

use crate::autocast::Autocast;
use crate::config::{EncoderSpec, SchemaDefaults};
use crate::crf::{LinearChainCrf, Reduction};
use crate::init;
use crate::layers::{
	build_additive_kpm, build_rel_pos_index, dropout, AttentionContext, ByteStem, CharCnn, Embedding, EncoderBlock,
	LayerNorm, Linear, Mode, SmearAdapter,
};
use crate::span::{gold_segments, SemiMarkovCrf, SpanScorer};
use crate::store::Store;
use crate::{fail, Result};
use tch::{Device, Kind, Tensor};
use trainer_export::span::segment_types;

/// The ignore index of every label tensor, `labels.IGNORE_INDEX`.
pub const IGNORE_INDEX: i64 = -100;

/// Relative scale of the 4-way settlement-regime soft cross-entropy term against the continuous-quantile
/// smooth L1 term inside `environment_head` loss (`~0.05–0.15` vs `~ln 4 = 1.386`).
pub const ENVIRONMENT_REGIME_CE_SCALE: f64 = 0.25;

// The soft-feed channels in the order the encoder injects them, each name also its module prefix.
use mtf_channels::encoder::CHANNEL_NAMES as CHANNELS;

/// A channel's features `(B, S, D)` and confidence `(B, S)`.
#[derive(Default)]
pub struct ChannelInput {
	pub features: Option<Tensor>,
	pub confidence: Option<Tensor>,
}

/// The forward pass's keyword arguments.
#[derive(Default)]
pub struct EncoderInputs {
	pub input_ids: Option<Tensor>,
	pub attention_mask: Option<Tensor>,
	pub labels: Option<Tensor>,
	pub phrase_features: Option<Tensor>,
	pub locale_ids: Option<Tensor>,
	/// In [`CHANNELS`] order.
	pub channels: [ChannelInput; 7],
	pub char_ids: Option<Tensor>,
	/// UTF-8 byte windows `(B, S, byte_window)` for `use_byte_stem=True`.
	pub byte_ids: Option<Tensor>,
	/// Explicit per-unit case-shape ids `(B, S)` for `use_case_boundary_markers=True`.
	pub case_ids: Option<Tensor>,
	/// Explicit per-unit combined `(left, right)` boundary ids `(B, S)` for `use_case_boundary_markers=True`.
	pub boundary_ids: Option<Tensor>,
	/// Optional dark-matter within-country physical morphology targets `(B, environment_dim)` in `[0, 1]`.
	pub env_targets: Option<Tensor>,
	/// Optional `(B)` mask (`!= 0` where `env_targets` is valid).
	pub env_mask: Option<Tensor>,
	/// Optional dark-matter coarse Sphere2Vec targets `(B, geo_prior_dim)` in `[-1, 1]`.
	pub geo_targets: Option<Tensor>,
	/// Optional `(B)` mask (`!= 0` where `geo_targets` is valid).
	pub geo_mask: Option<Tensor>,
	pub address_system_ids: Option<Tensor>,
	pub locale_hint_ids: Option<Tensor>,
	/// Each row's structural grammar family id (`0..G`), or [`IGNORE_INDEX`].
	pub grammar_family_ids: Option<Tensor>,
	/// Optional explicit grammar family hint (`0..G`, or `-1`/`G` for no hint).
	pub grammar_hint_ids: Option<Tensor>,
	/// Each row's outcome-head class, or [`IGNORE_INDEX`]: the head's target, and in training the hint's source.
	pub outcome_ids: Option<Tensor>,
	/// The `outcome_hint` input, an index into the hint classes; the "no hint" row when absent outside training.
	pub outcome_hint_ids: Option<Tensor>,
	/// Optional soft target distributions `(B, C)` for ambiguous single-span outcome rows.
	pub outcome_soft_targets: Option<Tensor>,
	/// Optional `(B)` mask (`!= 0` where `outcome_soft_targets` supplies the row's target).
	pub outcome_soft_mask: Option<Tensor>,
	/// Precomputed gold span start indices `(B, K)` for vectorized `SemiMarkovCrf`.
	pub gold_span_starts: Option<Tensor>,
	/// Precomputed gold span lengths minus 1 `(B, K)` for vectorized `SemiMarkovCrf`.
	pub gold_span_lens: Option<Tensor>,
	/// Precomputed gold span type ids `(B, K)` for vectorized `SemiMarkovCrf`.
	pub gold_span_types: Option<Tensor>,
	/// Precomputed gold span validity mask `(B, K)` (`!= 0` for valid segments; empty row means unrepresentable).
	pub gold_span_mask: Option<Tensor>,
}

/// `CoarseEncoderOutput`, plus each loss term the total sums, by name, for the staged comparison.
pub struct EncoderOutput {
	pub logits: Tensor,
	pub loss: Option<Tensor>,
	pub locale_logits: Option<Tensor>,
	pub address_system_logits: Option<Tensor>,
	/// The layer-2 grammar posterior's `(B, G)` logits (after adding `grammar_hint_prior`).
	pub grammar_logits: Option<Tensor>,
	/// The outcome head's `(B, C)` logits over the head classes.
	pub outcome_logits: Option<Tensor>,
	/// The span scorer's `(B, S, max_span, T)` scores, when the model has the scorer.
	pub span_scores: Option<Tensor>,
	/// Auxiliary continuous physical morphology predictions `(B, environment_dim)` in `[0, 1]`.
	pub environment_preds: Option<Tensor>,
	/// Auxiliary coarse Sphere2Vec predictions `(B, geo_prior_dim)` in `[-1, 1]`.
	pub geo_prior_preds: Option<Tensor>,
	/// `ce`, `affix`, `crf`, `locale`, `span_boundary`, `span`, `address_system`, `grammar`, `outcome`,
	/// `environment`, `geo_prior`, `mlm`: each unweighted term computed.
	pub terms: Vec<(&'static str, Tensor)>,
}

struct Channel {
	projection: Linear,
	cue: Tensor,
	dim: i64,
}

/// `_build_channels`: each enabled channel's projection and cue, and the country channel's per-feature scale.
fn build_channels(s: &mut Store, spec: &EncoderSpec) -> ([Option<Channel>; 7], Option<Tensor>) {
	let h = spec.hidden_size;
	let dims = spec.channel_dims();
	let mut channels: [Option<Channel>; 7] = Default::default();
	let mut country_feature_scale = None;
	for (i, name) in CHANNELS.iter().enumerate() {
		if dims[i] > 0 {
			let projection = Linear::new(s, &format!("{name}_projection"), dims[i], h, true);
			let cue = s.param(
				&format!("{name}_token_embedding"),
				Tensor::zeros([h], (Kind::Float, Device::Cpu)),
			);
			channels[i] = Some(Channel {
				projection,
				cue,
				dim: dims[i],
			});
		}
		if *name == "country" && dims[i] > 0 {
			let mut scale = vec![1f32; dims[i] as usize];
			if dims[i] >= 2 {
				scale[1] = spec.country_ambiguous_scale as f32;
			}
			country_feature_scale = Some(s.buffer("country_feature_scale", Tensor::from_slice(&scale), false));
		}
	}
	(channels, country_feature_scale)
}

/// `conventions_forbidden`: 1 where a locale's conventions forbid the B- or I- label of a tag.
fn build_conventions_mask(s: &mut Store, spec: &EncoderSpec, labels: &[String]) -> Result<Tensor> {
	let n_labels = spec.num_labels();
	let locales = spec.conventions.len();
	if locales as i64 != spec.num_locales {
		return Err(fail!(
			"use_conventions_loss_mask needs the conventions table for each of the {} locales, got {locales}",
			spec.num_locales
		));
	}
	let mut mask = vec![0f32; locales * n_labels as usize];
	for (locale, tags) in spec.conventions.iter().enumerate() {
		for tag in tags {
			for prefix in ["B-", "I-"] {
				if let Some(id) = labels.iter().position(|l| *l == format!("{prefix}{tag}")) {
					mask[locale * n_labels as usize + id] = 1.0;
				}
			}
		}
	}
	let mask = Tensor::from_slice(&mask).view([locales as i64, n_labels]);
	Ok(s.buffer("conventions_forbidden", mask, false))
}

/// Adds a weighted loss term to the running total, in the total's dtype, or starts the total with it.
fn add_term(loss: Option<Tensor>, term: Tensor) -> Tensor {
	match loss {
		None => term,
		Some(l) => {
			let k = l.kind();
			l + term.to_kind(k)
		}
	}
}

/// The encoder.
pub struct CoarseEncoder {
	pub spec: EncoderSpec,
	pub store: Store,
	pub mode: Mode,
	class_weights: Option<Tensor>,
	pub token_embeddings: Option<Embedding>,
	position_embeddings: Option<Embedding>,
	input_ln: LayerNorm,
	char_cnn: Option<CharCnn>,
	byte_stem: Option<ByteStem>,
	phrase_input_projection: Option<Linear>,
	channels: [Option<Channel>; 7],
	country_feature_scale: Option<Tensor>,
	blocks: Vec<EncoderBlock>,
	final_ln: LayerNorm,
	classifier: Linear,
	span_boundary_head: Option<Linear>,
	bio_is_begin: Option<Tensor>,
	bio_is_inside: Option<Tensor>,
	pub span_scorer: Option<SpanScorer>,
	pub semi_crf: Option<SemiMarkovCrf>,
	/// The span scorer's segment types, `O` first.
	pub segment_types: Vec<String>,
	/// `conventions_forbidden`: `(num_locales, num_labels)`, 1 where the conventions forbid the label in that locale.
	conventions_forbidden: Option<Tensor>,
	pub crf: Option<LinearChainCrf>,
	locale_head: Option<Linear>,
	locale_film: Option<Linear>,
	address_system_head: Option<Linear>,
	locale_hint_embedding: Option<Embedding>,
	outcome_hint_embedding: Option<Embedding>,
	outcome_head: Option<Linear>,
	outcome_attn_query: Option<Linear>,
	outcome_class_weights: Option<Tensor>,
	/// Each head class's row in the hint embedding, which a training row's shown hint reads.
	outcome_head_hint_index: Option<Tensor>,
	grammar_head: Option<Linear>,
	grammar_hint_prior: Option<Embedding>,
	system_to_grammar_family: Option<Tensor>,
	smear_adapters: Vec<Option<SmearAdapter>>,
	environment_head: Option<Linear>,
	geo_prior_head: Option<Linear>,
	device: Device,
	/// Computes the locale, span-boundary, address-system, grammar, outcome and vectorized span losses as masked sums
	/// over a count clamped to at least 1, with no host read of a device value, so the forward can be captured into a
	/// CUDA graph. Off, each skips its term when the batch holds no valid id, as `losses.py` does.
	pub graph_safe_losses: bool,
}

impl CoarseEncoder {
	/// Builds the encoder on the CPU, drawing its initialization from the global generator as Python does.
	pub fn new(spec: EncoderSpec) -> Result<Self> {
		let mut s = Store::default();
		let h = spec.hidden_size;
		let labels = spec.id_to_label.clone();
		let n_labels = spec.num_labels();
		// `_configure_losses`.
		let class_weights = spec
			.class_weights
			.as_ref()
			.map(|w| s.buffer("class_weights", Tensor::from_slice(w), true));
		// `_build_embeddings`.
		let token_embeddings = (!spec.use_byte_stem)
			.then(|| Embedding::new(&mut s, "token_embeddings", spec.vocab_size, h, Some(spec.pad_token_id)));
		let position_embeddings = (!(spec.use_byte_stem && spec.use_rel_pos_bias))
			.then(|| Embedding::new(&mut s, "position_embeddings", spec.max_position_embeddings, h, None));
		let input_ln = LayerNorm::new(&mut s, "input_ln", h);
		let char_cnn = spec.use_char_embed.then(|| {
			CharCnn::new(
				&mut s,
				"char_cnn",
				spec.char_vocab_size,
				spec.char_embed_dim,
				h,
				&spec.char_kernel_sizes,
				0,
				spec.hidden_dropout_prob,
			)
		});
		let phrase_input_projection = spec
			.use_phrase_priors
			.then(|| Linear::new(&mut s, "phrase_input_projection", h + spec.phrase_feature_dim, h, true));
		let (channels, country_feature_scale) = build_channels(&mut s, &spec);
		// `_build_body`.
		let blocks = (0..spec.num_hidden_layers)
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
		let final_ln = LayerNorm::new(&mut s, "final_ln", h);
		let classifier = Linear::new(&mut s, "classifier", h, n_labels, true);
		// `_build_merge_heads`.
		let conventions_forbidden = if spec.use_conventions_loss_mask {
			Some(build_conventions_mask(&mut s, &spec, &labels)?)
		} else {
			None
		};
		// `_build_structured_heads`.
		let (mut span_boundary_head, mut bio_is_begin, mut bio_is_inside) = (None, None, None);
		if spec.use_span_boundary_head {
			span_boundary_head = Some(Linear::new(&mut s, "span_boundary_head", h, 2, true));
			let begin: Vec<bool> = labels.iter().map(|l| l.starts_with("B-")).collect();
			let inside: Vec<bool> = labels.iter().map(|l| l.starts_with("I-")).collect();
			bio_is_begin = Some(s.buffer("bio_is_begin", Tensor::from_slice(&begin), false));
			bio_is_inside = Some(s.buffer("bio_is_inside", Tensor::from_slice(&inside), false));
		}
		let types = segment_types(&labels);
		let (mut span_scorer, mut semi_crf) = (None, None);
		if spec.use_span_scorer {
			let n = types.len() as i64;
			span_scorer = Some(SpanScorer::new(
				&mut s,
				"span_scorer",
				h,
				spec.span_dim,
				spec.max_span,
				n,
			));
			semi_crf = Some(SemiMarkovCrf::new(&mut s, "semi_crf", spec.max_span, n));
		}
		let crf = spec.use_crf.then(|| LinearChainCrf::new(&mut s, "crf", &labels));
		let (locale_head, locale_film) = if spec.use_locale_conditioning {
			(
				Some(Linear::new(&mut s, "locale_head", h, spec.num_locales, true)),
				Some(Linear::new(&mut s, "locale_film", h, 2 * h, true)),
			)
		} else {
			(None, None)
		};
		let num_layers = spec.num_hidden_layers as usize;
		let mut encoder = Self {
			spec,
			store: s,
			mode: Mode::Train,
			class_weights,
			token_embeddings,
			position_embeddings,
			input_ln,
			char_cnn,
			byte_stem: None,
			phrase_input_projection,
			channels,
			country_feature_scale,
			blocks,
			final_ln,
			classifier,
			span_boundary_head,
			bio_is_begin,
			bio_is_inside,
			span_scorer,
			semi_crf,
			segment_types: types,
			conventions_forbidden,
			crf,
			locale_head,
			locale_film,
			address_system_head: None,
			locale_hint_embedding: None,
			outcome_hint_embedding: None,
			outcome_head: None,
			outcome_attn_query: None,
			outcome_class_weights: None,
			outcome_head_hint_index: None,
			grammar_head: None,
			grammar_hint_prior: None,
			system_to_grammar_family: None,
			smear_adapters: (0..num_layers).map(|_| None).collect(),
			environment_head: None,
			geo_prior_head: None,
			device: Device::Cpu,
			graph_safe_losses: false,
		};
		encoder.init_weights();
		encoder.build_address_system();
		encoder.build_outcomes()?;
		encoder.build_v9_modules();
		encoder.build_v10_modules();
		Ok(encoder)
	}

	/// The outcome hint's embedding and the outcome head, after every other module, so a model without them draws
	/// the generator as before. The hint's embedding starts at zero, as the locale hint's does, so a hint begins as
	/// "no hint".
	fn build_outcomes(&mut self) -> Result<()> {
		let h = self.spec.hidden_size;
		let (hints, heads) = (&self.spec.outcome_hint_classes, &self.spec.outcome_head_classes);
		if self.spec.use_outcome_hint && hints.is_empty() && !(self.spec.outcome_hint_parent_only && !heads.is_empty())
		{
			return Err(fail!("the outcome hint needs the reading table's hint classes"));
		}
		if self.spec.use_outcome_head && heads.is_empty() {
			return Err(fail!("the outcome head needs the reading table's head classes"));
		}
		if self.spec.use_outcome_hint {
			let (n, index) = if self.spec.outcome_hint_parent_only {
				let count = if !heads.is_empty() { heads.len() } else { hints.len() } as i64;
				(count, (0..count).collect::<Vec<_>>())
			} else {
				let index = if heads.is_empty() {
					(0..hints.len() as i64).collect()
				} else {
					heads
						.iter()
						.map(|c| {
							hints
								.iter()
								.position(|h| h == c)
								.map(|i| i as i64)
								.ok_or_else(|| fail!("the head class {c:?} is not a hint class"))
						})
						.collect::<Result<Vec<_>>>()?
				};
				(hints.len() as i64, index)
			};
			let embedding = Embedding::new(&mut self.store, "outcome_hint_embedding", n + 1, h, None);
			init::zeros_(&embedding.weight);
			self.outcome_hint_embedding = Some(embedding);
			self.outcome_head_hint_index = Some(self.store.buffer(
				"outcome_head_hint_index",
				Tensor::from_slice(&index),
				false,
			));
		}
		if self.spec.use_outcome_head {
			let head = Linear::new(&mut self.store, "outcome_head", h, heads.len() as i64, true);
			init::xavier_uniform_(&head.weight);
			init::zeros_(head.bias.as_ref().expect("the head has a bias"));
			self.outcome_head = Some(head);
			if self.spec.use_outcome_attn_pool {
				let query = Linear::new(&mut self.store, "outcome_attn_query", h, 1, true);
				init::xavier_uniform_(&query.weight);
				init::zeros_(query.bias.as_ref().expect("outcome_attn_query has a bias"));
				self.outcome_attn_query = Some(query);
			}
			if let Some(w) = &self.spec.outcome_class_weights {
				let w_f32: Vec<f32> = w.iter().map(|&v| v as f32).collect();
				self.outcome_class_weights = Some(self.store.buffer(
					"outcome_class_weights",
					Tensor::from_slice(&w_f32),
					false,
				));
			}
		}
		Ok(())
	}

	/// Registers v9 modules (`byte_stem`, `rel_pos_bias`, `grammar_head`, `grammar_hint_prior`, and `smear.*`) after
	/// all v8 modules so every existing v8 config produces identical parameter names and identical RNG draws.
	fn build_v9_modules(&mut self) {
		let h = self.spec.hidden_size;
		if self.spec.use_byte_stem {
			self.byte_stem = Some(ByteStem::new_with_markers(
				&mut self.store,
				"byte_stem",
				self.spec.byte_embed_dim,
				h,
				&self.spec.byte_kernel_sizes,
				self.spec.hidden_dropout_prob,
				self.spec.use_case_boundary_markers,
			));
		}
		if self.spec.use_rel_pos_bias {
			for (i, block) in self.blocks.iter_mut().enumerate() {
				block.attn.attach_rel_pos_bias(
					&mut self.store,
					&format!("blocks.{i}.attn"),
					self.spec.rel_pos_max_dist,
				);
			}
		}
		if self.spec.use_grammar_smear {
			let g = self.spec.num_grammar_families;
			let head = Linear::new(&mut self.store, "grammar_head", h, g, true);
			init::xavier_uniform_(&head.weight);
			init::zeros_(head.bias.as_ref().expect("grammar_head has a bias"));
			self.grammar_head = Some(head);
			let prior = Embedding::new(&mut self.store, "grammar_hint_prior", g + 1, g, None);
			init::zeros_(&prior.weight);
			self.grammar_hint_prior = Some(prior);
			if !self.spec.grammar_system_to_family.is_empty() {
				let mut lut = self.spec.grammar_system_to_family.clone();
				if lut.len() as i64 <= self.spec.num_address_systems {
					lut.resize(self.spec.num_address_systems as usize, g);
					lut.push(g);
				}
				self.system_to_grammar_family = Some(self.store.buffer(
					"system_to_grammar_family",
					Tensor::from_slice(&lut),
					false,
				));
			}
			let start = self.spec.smear_start_layer as usize;
			for layer in start..self.blocks.len() {
				self.smear_adapters[layer] = Some(SmearAdapter::new(
					&mut self.store,
					&format!("smear.{layer}"),
					g,
					h,
					self.spec.smear_rank,
				));
			}
		}
	}

	/// Registers v10 dark-matter auxiliary heads (`environment_head`, `geo_prior_head`) after v9 modules.
	///
	/// When `use_grammar_smear` is active, `environment_head` conditions on the concatenated `[pooled, grammar_probs]`
	/// representation so predictions model within-system physical morphology rather than global register density.
	fn build_v10_modules(&mut self) {
		let h = self.spec.hidden_size;
		if self.spec.use_environment_head {
			let cond_dim = if self.spec.use_grammar_smear {
				self.spec.num_grammar_families
			} else {
				0
			};
			let head = Linear::new(
				&mut self.store,
				"environment_head",
				h + cond_dim,
				self.spec.environment_dim,
				true,
			);
			init::xavier_uniform_(&head.weight);
			init::zeros_(head.bias.as_ref().expect("environment_head has a bias"));
			self.environment_head = Some(head);
		}
		if self.spec.use_geo_prior_head {
			let head = Linear::new(&mut self.store, "geo_prior_head", h, self.spec.geo_prior_dim, true);
			init::xavier_uniform_(&head.weight);
			init::zeros_(head.bias.as_ref().expect("geo_prior_head has a bias"));
			self.geo_prior_head = Some(head);
		}
	}

	/// `_init_weights`: Xavier for every matrix, zero for every vector, LayerNorms reset, small-normal embeddings.
	fn init_weights(&self) {
		for (_, p) in self.store.parameters() {
			if p.dim() > 1 {
				init::xavier_uniform_(&p);
			} else if p.dim() == 1 && p.requires_grad() {
				init::zeros_(&p);
			}
		}
		let mut norms = vec![&self.input_ln, &self.final_ln];
		for block in &self.blocks {
			norms.push(&block.ln1);
			norms.push(&block.ln2);
		}
		// `self.modules()` order: input_ln, the blocks' norms, final_ln. A reset draws nothing, so order is free.
		for ln in norms {
			init::ones_(&ln.weight);
			init::zeros_(&ln.bias);
		}
		if let Some(tok) = &self.token_embeddings {
			init::normal_(&tok.weight, 0.0, 0.02);
		}
		if let Some(pos) = &self.position_embeddings {
			init::normal_(&pos.weight, 0.0, 0.02);
		}
		if let Some(tok) = &self.token_embeddings {
			if let Some(pad) = tok.padding_idx {
				tch::no_grad(|| {
					let _ = tok.weight.get(pad).zero_();
				});
			}
		}
		if let Some(film) = &self.locale_film {
			init::zeros_(&film.weight);
			init::zeros_(film.bias.as_ref().expect("locale_film has a bias"));
		}
	}

	/// `_build_address_system`, after `_init_weights`.
	fn build_address_system(&mut self) {
		let h = self.spec.hidden_size;
		let n = self.spec.num_address_systems;
		if self.spec.use_address_system_head {
			self.address_system_head = Some(Linear::new(&mut self.store, "address_system_head", h, n, true));
		}
		if self.spec.use_locale_hint {
			self.locale_hint_embedding = Some(Embedding::new(&mut self.store, "locale_hint_embedding", n + 1, h, None));
		}
		if let Some(head) = &self.address_system_head {
			init::xavier_uniform_(&head.weight);
			init::zeros_(head.bias.as_ref().expect("the head has a bias"));
		}
		if let Some(embedding) = &self.locale_hint_embedding {
			init::zeros_(&embedding.weight);
		}
	}

	/// Builds the encoder a checkpoint directory describes and loads its weights, as `from_pretrained` does.
	pub fn from_pretrained(dir: &std::path::Path, defaults: SchemaDefaults) -> Result<Self> {
		let text = std::fs::read_to_string(dir.join("config.json"))?;
		let spec = EncoderSpec::from_checkpoint_config(&text, defaults)?;
		let model = Self::new(spec)?;
		let tensors = crate::checkpoint::read_model_tensors(dir)?;
		model.store.load(&tensors, true)?;
		Ok(model)
	}

	/// Moves the model to `device`, as `model.to(device)` does.
	///
	/// On CUDA devices, enables `graph_safe_losses` unconditionally so every forward step runs without host-blocking
	/// `.int64_value()` / `.double_value()` syncs even when `cuda_graph` is off.
	pub fn to_device(&mut self, device: Device) {
		self.store.to_device(device);
		self.device = device;
		if device.is_cuda() {
			self.graph_safe_losses = true;
		}
	}

	pub fn device(&self) -> Device {
		self.device
	}

	pub fn hidden_size(&self) -> i64 {
		self.spec.hidden_size
	}

	/// Why this model's training forward can't be captured into a CUDA graph, or `None` when it can under
	/// `graph_safe_losses`. The char encoder's input has a word width a length bucket doesn't fix; `byte_stem` has a
	/// fixed `byte_window`, and `span_scorer` uses precomputed gold segment tensors with zero host syncs.
	pub fn graph_capture_blocker(&self) -> Option<&'static str> {
		if self.char_cnn.is_some() {
			return Some("the char encoder's input width varies by batch");
		}
		None
	}

	fn zeros(&self, shape: &[i64], kind: Kind) -> Tensor {
		Tensor::zeros(shape, (kind, self.device))
	}

	/// `_embed_inputs`.
	fn embed_inputs(&self, inputs: &EncoderInputs) -> Result<Tensor> {
		let mode = self.mode;
		let (tok_embed, bsz, seq) = if let Some(stem) = &self.byte_stem {
			let byte_ids = inputs
				.byte_ids
				.as_ref()
				.ok_or_else(|| fail!("use_byte_stem=True requires byte_ids (B, S, W)"))?;
			let size = byte_ids.size();
			(
				stem.forward_with_markers(byte_ids, inputs.case_ids.as_ref(), inputs.boundary_ids.as_ref(), mode),
				size[0],
				size[1],
			)
		} else if let Some(cnn) = &self.char_cnn {
			let char_ids = inputs
				.char_ids
				.as_ref()
				.ok_or_else(|| fail!("use_char_embed=True requires char_ids (B, S, W)"))?;
			let size = char_ids.size();
			(cnn.forward(char_ids, mode), size[0], size[1])
		} else {
			let ids = inputs
				.input_ids
				.as_ref()
				.ok_or_else(|| fail!("input_ids required when use_char_embed=False and use_byte_stem=False"))?;
			let size = ids.size();
			let emb = self
				.token_embeddings
				.as_ref()
				.ok_or_else(|| fail!("token_embeddings missing"))?;
			(emb.forward(ids), size[0], size[1])
		};
		let mut h = if let Some(pos_emb) = &self.position_embeddings {
			if seq > self.spec.max_position_embeddings {
				return Err(fail!(
					"sequence length {seq} exceeds max_position_embeddings {}",
					self.spec.max_position_embeddings
				));
			}
			let pos = Tensor::arange(seq, (Kind::Int64, self.device))
				.unsqueeze(0)
				.expand([bsz, seq], false);
			tok_embed + pos_emb.forward(&pos)
		} else {
			tok_embed
		};
		match (&self.phrase_input_projection, &inputs.phrase_features) {
			(Some(proj), features) => {
				let pd = self.spec.phrase_feature_dim;
				let features = match features {
					None => self.zeros(&[bsz, seq, pd], h.kind()),
					Some(f) if f.size() != [bsz, seq, pd] => {
						return Err(fail!("phrase_features shape {:?} != ({bsz}, {seq}, {pd})", f.size()))
					}
					Some(f) => f.to_kind(h.kind()),
				};
				h = proj.forward(&Tensor::cat(&[h, features], -1));
			}
			(None, Some(_)) => {
				return Err(fail!(
					"phrase_features supplied but use_phrase_priors=False — rebuild the encoder with \
					 use_phrase_priors=True or drop the features argument"
				))
			}
			(None, None) => {}
		}
		let h = self.inject_channels(h, inputs)?;
		Ok(dropout(&self.input_ln.forward(&h), self.spec.hidden_dropout_prob, mode))
	}

	/// `_inject_channels`: each channel's `h + c · (W · features + cue)`, and the anchor's first-token injection.
	fn inject_channels(&self, mut h: Tensor, inputs: &EncoderInputs) -> Result<Tensor> {
		let (bsz, seq) = (h.size()[0], h.size()[1]);
		for (i, name) in CHANNELS.iter().enumerate() {
			let input = &inputs.channels[i];
			let Some(channel) = &self.channels[i] else {
				if input.features.is_some() {
					let flag = match *name {
						"anchor" => "use_postcode_anchor".to_owned(),
						other => format!("use_{other}_anchor"),
					};
					return Err(fail!(
						"{name}_features supplied but {flag}=False — rebuild the encoder with {flag}=True or drop \
						 the {name} arguments"
					));
				}
				continue;
			};
			let (features, confidence) = match (&input.features, &input.confidence) {
				(Some(f), Some(c)) => {
					if f.size() != [bsz, seq, channel.dim] {
						return Err(fail!(
							"{name}_features shape {:?} != ({bsz}, {seq}, {})",
							f.size(),
							channel.dim
						));
					}
					(f.shallow_clone(), c.shallow_clone())
				}
				_ => (
					self.zeros(&[bsz, seq, channel.dim], h.kind()),
					self.zeros(&[bsz, seq], h.kind()),
				),
			};
			let mut projected = features.to_kind(h.kind());
			if *name == "country" {
				if let Some(scale) = &self.country_feature_scale {
					projected = projected * scale.to_kind(h.kind());
				}
			}
			let vector = channel.projection.forward(&projected) + &channel.cue;
			h = &h + confidence.to_kind(h.kind()).unsqueeze(-1) * &vector;
		}
		Ok(h)
	}

	/// `_apply_locale_hint`.
	fn apply_locale_hint(&self, h: Tensor, inputs: &EncoderInputs) -> Tensor {
		let Some(embedding) = &self.locale_hint_embedding else {
			return h;
		};
		let n = self.spec.num_address_systems;
		let hint_ids = match (&inputs.locale_hint_ids, &inputs.address_system_ids) {
			(Some(ids), _) => ids.shallow_clone(),
			(None, Some(ids)) if self.mode.training() => training_hint_ids(
				ids,
				n,
				self.spec.locale_hint_drop_prob,
				self.spec.locale_hint_noise_prob,
			),
			_ => Tensor::full([h.size()[0]], n, (Kind::Int64, self.device)),
		};
		let hint = embedding.forward(&hint_ids).to_kind(h.kind());
		h + hint.unsqueeze(1)
	}

	/// The `outcome_hint` row added to every position, plus an optional `(B)` boolean mask of rows where a hint was
	/// shown (when `outcome_mask_loss_on_hint` is enabled). A caller's hint ids are read as given, and −1 reads the "no
	/// hint" row, as the export's `Gather` does. In training without given ids, a row with a reading sees that reading
	/// on `outcome_hint_prob` of draws (corrupted to another class at `outcome_hint_noise_prob`), and every other row
	/// sees "no hint".
	fn apply_outcome_hint(&self, h: Tensor, inputs: &EncoderInputs) -> (Tensor, Option<Tensor>) {
		let Some(embedding) = &self.outcome_hint_embedding else {
			return (h, None);
		};
		let no_hint = embedding.num_embeddings() - 1;
		let hint_ids = match (
			&inputs.outcome_hint_ids,
			&inputs.outcome_ids,
			&self.outcome_head_hint_index,
		) {
			(Some(ids), _, _) => ids.where_scalarother(&ids.ge(0), no_hint),
			(None, Some(ids), Some(index)) if self.mode.training() => {
				let valid = ids.ne(IGNORE_INDEX);
				let own = if self.spec.outcome_hint_parent_only {
					ids.clamp_min(0)
				} else {
					index.index(&[Some(&ids.clamp_min(0))])
				};
				let shown = Tensor::rand(ids.size(), (Kind::Float, ids.device()))
					.lt(self.spec.outcome_hint_prob)
					.logical_and(&valid);
				let own = if self.spec.outcome_hint_noise_prob > 0.0 && no_hint > 1 {
					let noise_draw = Tensor::rand(ids.size(), (Kind::Float, ids.device()));
					let offset = Tensor::randint_low(1, no_hint, ids.size(), (Kind::Int64, ids.device()));
					let swapped = (&own + offset).remainder(no_hint);
					swapped.where_self(&noise_draw.lt(self.spec.outcome_hint_noise_prob), &own)
				} else {
					own
				};
				own.where_scalarother(&shown, no_hint)
			}
			_ => Tensor::full([h.size()[0]], no_hint, (Kind::Int64, self.device)),
		};
		let hint_shown = self.spec.outcome_mask_loss_on_hint.then(|| hint_ids.ne(no_hint));
		let hint = embedding.forward(&hint_ids).to_kind(h.kind());
		(h + hint.unsqueeze(1), hint_shown)
	}

	/// Masked mean pool over sequence dimension `1`, computed in fp32 and cast back to `h.kind()`.
	fn masked_mean_pool(h: &Tensor, attention_mask: Option<&Tensor>) -> Tensor {
		let pooled = match attention_mask {
			Some(mask) => {
				let m = mask.to_kind(Kind::Float).unsqueeze(-1);
				(h.to_kind(Kind::Float) * &m).sum_dim_intlist(&[1i64][..], false, None)
					/ m.sum_dim_intlist(&[1i64][..], false, None).clamp_min(1.0)
			}
			None => h.to_kind(Kind::Float).mean_dim(&[1i64][..], false, None),
		};
		pooled.to_kind(h.kind())
	}

	/// Layer-2 soft grammar posterior: `(raw_grammar_logits, grammar_logits, p_g)`.
	fn compute_grammar_posterior(&self, h: &Tensor, inputs: &EncoderInputs) -> (Tensor, Tensor, Tensor) {
		let head = self.grammar_head.as_ref().expect("grammar_head built");
		let prior_emb = self.grammar_hint_prior.as_ref().expect("grammar_hint_prior built");
		let g = self.spec.num_grammar_families;
		let h_g = Self::masked_mean_pool(h, inputs.attention_mask.as_ref());
		let raw = head.forward(&h_g);
		let hint_ids = if let Some(ids) = &inputs.grammar_hint_ids {
			ids.where_scalarother(&ids.ge(0), g)
		} else if let (Some(sys_ids), Some(lut)) = (&inputs.locale_hint_ids, &self.system_to_grammar_family) {
			let clamped = sys_ids.clamp(0, lut.size()[0] - 1);
			lut.index(&[Some(&clamped)])
		} else if self.mode.training() {
			if let Some(g_ids) = &inputs.grammar_family_ids {
				training_hint_ids(
					g_ids,
					g,
					self.spec.locale_hint_drop_prob,
					self.spec.locale_hint_noise_prob,
				)
			} else {
				Tensor::full([h.size()[0]], g, (Kind::Int64, self.device))
			}
		} else {
			Tensor::full([h.size()[0]], g, (Kind::Int64, self.device))
		};
		let prior = prior_emb.forward(&hint_ids).to_kind(raw.kind());
		let logits = &raw + prior;
		let probs = logits.to_kind(Kind::Float).softmax(-1, Kind::Float).to_kind(h.kind());
		(raw, logits, probs)
	}

	/// The supervised forward pass, `MailwomanCoarseEncoder.forward`.
	pub fn forward(&self, inputs: &EncoderInputs) -> Result<EncoderOutput> {
		let autocast = Autocast::is_enabled(self.device);
		let h = self.embed_inputs(inputs)?;
		let h = self.apply_locale_hint(h, inputs);
		let (mut h, outcome_hint_shown) = self.apply_outcome_hint(h, inputs);
		let kpm_4d = inputs
			.attention_mask
			.as_ref()
			.map(|m| build_additive_kpm(&m.eq(0), h.kind()));
		let rel_pos_index = self
			.spec
			.use_rel_pos_bias
			.then(|| build_rel_pos_index(h.size()[1], self.spec.rel_pos_max_dist, self.device));
		let attn_ctx = AttentionContext {
			kpm_4d: kpm_4d.as_ref(),
			rel_pos_index: rel_pos_index.as_ref(),
		};
		let mut raw_grammar_logits = None;
		let mut grammar_logits = None;
		let mut grammar_probs = None;
		let grammar_after = self.spec.grammar_layer.saturating_sub(1) as usize;
		for (layer, block) in self.blocks.iter().enumerate() {
			h = block.forward_with_context(&h, attn_ctx, self.mode, autocast);
			if self.spec.use_grammar_smear && layer == grammar_after {
				let (raw, logits, probs) = self.compute_grammar_posterior(&h, inputs);
				raw_grammar_logits = Some(raw);
				grammar_logits = Some(logits);
				grammar_probs = Some(probs);
			}
			if let (Some(adapter), Some(p_g)) = (&self.smear_adapters[layer], &grammar_probs) {
				h = adapter.forward(&h, p_g);
			}
		}
		let mut h = self.final_ln.forward(&h);
		let need_mean_pool = self.spec.use_locale_conditioning
			|| self.spec.use_address_system_head
			|| self.spec.use_environment_head
			|| self.spec.use_geo_prior_head
			|| (self.spec.use_outcome_head && self.outcome_attn_query.is_none());
		let pooled = need_mean_pool.then(|| Self::masked_mean_pool(&h, inputs.attention_mask.as_ref()));
		let (environment_logits, environment_preds) = match (&self.environment_head, &pooled) {
			(Some(head), Some(p)) => {
				let env_in = if let Some(g_probs) = &grammar_probs {
					Tensor::cat(&[p, &g_probs.detach().to_kind(p.kind())], -1)
				} else {
					p.shallow_clone()
				};
				let env_logits = head.forward(&env_in);
				let preds = if self.spec.environment_dim == 8 {
					let q_head = env_logits.narrow(-1, 0, 2).sigmoid();
					let regime = env_logits
						.narrow(-1, 2, 4)
						.to_kind(Kind::Float)
						.softmax(-1, Kind::Float)
						.to_kind(env_logits.kind());
					let q_tail = env_logits.narrow(-1, 6, 2).sigmoid();
					Tensor::cat(&[q_head, regime, q_tail], -1)
				} else {
					env_logits.sigmoid()
				};
				(Some(env_logits), Some(preds))
			}
			_ => (None, None),
		};
		let geo_prior_preds = match (&self.geo_prior_head, &pooled) {
			(Some(head), Some(p)) => Some(head.forward(p).tanh()),
			_ => None,
		};
		let address_system_logits = match (&self.address_system_head, &pooled) {
			(Some(head), Some(p)) => Some(head.forward(p)),
			_ => None,
		};
		let outcome_logits = match (&self.outcome_head, &self.outcome_attn_query) {
			(Some(head), Some(query)) => {
				let scores = query.forward(&h).squeeze_dim(-1).to_kind(Kind::Float);
				let scores = match &inputs.attention_mask {
					Some(mask) => scores.masked_fill(&mask.eq(0), -1e9),
					None => scores,
				};
				let weights = scores.softmax(-1, Kind::Float).to_kind(h.kind());
				let h_outcome = (&h * weights.unsqueeze(-1)).sum_dim_intlist(&[1i64][..], false, None);
				Some(head.forward(&h_outcome))
			}
			(Some(head), None) => pooled.as_ref().map(|p| head.forward(p)),
			_ => None,
		};
		let mut locale_logits = None;
		if let (Some(p), Some(head), Some(film)) = (&pooled, &self.locale_head, &self.locale_film) {
			locale_logits = Some(head.forward(p));
			let film = film.forward(p);
			let hs = self.spec.hidden_size;
			let gamma = film.narrow(-1, 0, hs);
			let beta = film.narrow(-1, hs, hs);
			h = (gamma + 1.0).unsqueeze(1) * &h + beta.unsqueeze(1);
		}
		let logits = self.classifier.forward(&h);
		let mut terms = Vec::new();
		let (loss, span_scores) = self.compute_losses(&h, &logits, inputs, locale_logits.as_ref(), &mut terms)?;
		let loss = self.address_system_loss(loss, address_system_logits.as_ref(), inputs, &mut terms);
		let loss = self.grammar_loss(loss, raw_grammar_logits.as_ref(), inputs, &mut terms);
		let loss = self.outcome_loss(
			loss,
			outcome_logits.as_ref(),
			outcome_hint_shown.as_ref(),
			inputs,
			&mut terms,
		);
		let loss = self.dark_matter_losses(
			loss,
			environment_logits.as_ref(),
			geo_prior_preds.as_ref(),
			inputs,
			&mut terms,
		);
		Ok(EncoderOutput {
			logits,
			loss,
			locale_logits,
			address_system_logits,
			grammar_logits,
			outcome_logits,
			span_scores,
			environment_preds,
			geo_prior_preds,
			terms,
		})
	}

	/// Masked CUDA-graph-safe losses for `environment_head` (smooth L1 over `[0, 1]` morphology quantiles plus
	/// scaled 4-way soft cross-entropy over the settlement-regime simplex when `environment_dim == 8`)
	/// and `geo_prior_head` (MSE over `[-1, 1]` Sphere2Vec features).
	fn dark_matter_losses(
		&self,
		mut loss: Option<Tensor>,
		environment_logits: Option<&Tensor>,
		geo_prior_preds: Option<&Tensor>,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		if let (Some(logits), Some(targets), Some(mask)) = (
			environment_logits,
			inputs.env_targets.as_ref(),
			inputs.env_mask.as_ref(),
		) {
			if self.spec.environment_loss_weight > 0.0 {
				let l = logits.to_kind(Kind::Float);
				let t = targets.to_kind(Kind::Float);
				let term = if self.spec.environment_dim == 8 {
					let q_logits = Tensor::cat(&[l.narrow(-1, 0, 2), l.narrow(-1, 6, 2)], -1);
					let q_targets = Tensor::cat(&[t.narrow(-1, 0, 2), t.narrow(-1, 6, 2)], -1);
					let q_elem_loss = q_logits.sigmoid().smooth_l1_loss(&q_targets, tch::Reduction::None, 0.1);

					let r_logits = l.narrow(-1, 2, 4);
					let r_targets = t.narrow(-1, 2, 4);
					let r_log_probs = r_logits.log_softmax(-1, Kind::Float);
					let r_per_row = -(&r_targets * &r_log_probs).sum_dim_intlist(&[-1i64][..], false, Kind::Float);

					let (smooth_l1_term, regime_ce_term) = if mask.dim() == 2 {
						let m = mask.ne(0).to_kind(Kind::Float);
						let q_mask = Tensor::cat(&[m.narrow(1, 0, 2), m.narrow(1, 6, 2)], -1);
						let q_count = q_mask.sum(Kind::Float).clamp_min(1.0);
						let q_loss = (q_elem_loss * &q_mask).sum(Kind::Float) / q_count;

						let regime_valid = m.narrow(1, 2, 4).amin(&[1i64][..], false);
						let r_count = regime_valid.sum(Kind::Float).clamp_min(1.0);
						let r_loss = (&r_per_row * &regime_valid).sum(Kind::Float) / r_count;
						(q_loss, r_loss)
					} else {
						let m = mask.ne(0).to_kind(Kind::Float);
						let count = m.sum(Kind::Float).clamp_min(1.0);
						let q_per_row = q_elem_loss.mean_dim(&[-1i64][..], false, Kind::Float);
						let q_loss = (q_per_row * &m).sum(Kind::Float) / count.shallow_clone();
						let r_loss = (&r_per_row * &m).sum(Kind::Float) / count;
						(q_loss, r_loss)
					};
					smooth_l1_term + regime_ce_term * ENVIRONMENT_REGIME_CE_SCALE
				} else {
					let elem_loss = l.sigmoid().smooth_l1_loss(&t, tch::Reduction::None, 0.1);
					if mask.dim() == 2 {
						let m = mask.ne(0).to_kind(Kind::Float);
						let count = m.sum(Kind::Float).clamp_min(1.0);
						(elem_loss * &m).sum(Kind::Float) / count
					} else {
						let m = mask.ne(0).to_kind(Kind::Float);
						let per_row = elem_loss.mean_dim(&[-1i64][..], false, Kind::Float);
						let count = m.sum(Kind::Float).clamp_min(1.0);
						(per_row * &m).sum(Kind::Float) / count
					}
				};
				let weighted = &term * self.spec.environment_loss_weight;
				terms.push(("environment", term));
				loss = Some(add_term(loss, weighted));
			}
		}
		if let (Some(preds), Some(targets), Some(mask)) =
			(geo_prior_preds, inputs.geo_targets.as_ref(), inputs.geo_mask.as_ref())
		{
			if self.spec.geo_prior_loss_weight > 0.0 {
				let p = preds.to_kind(Kind::Float);
				let t = targets.to_kind(Kind::Float);
				let m = mask.ne(0).to_kind(Kind::Float);
				let diff = &p - &t;
				let per_row = (&diff * &diff).mean_dim(&[-1i64][..], false, Kind::Float);
				let count = m.sum(Kind::Float).clamp_min(1.0);
				let term = (per_row * &m).sum(Kind::Float) / count;
				let weighted = &term * self.spec.geo_prior_loss_weight;
				terms.push(("geo_prior", term));
				loss = Some(add_term(loss, weighted));
			}
		}
		loss
	}

	/// `_compute_losses` and `_add_auxiliary_losses`: the token loss, then each weighted auxiliary term in the order
	/// Python adds them.
	fn compute_losses(
		&self,
		hidden: &Tensor,
		logits: &Tensor,
		inputs: &EncoderInputs,
		locale_logits: Option<&Tensor>,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Result<(Option<Tensor>, Option<Tensor>)> {
		let mut loss = self.token_loss(logits, inputs, terms)?;
		if let Some(term) = self.locale_loss(locale_logits, inputs, terms) {
			loss = Some(add_term(loss, term));
		}
		if let Some(term) = self.span_boundary_loss(hidden, inputs, terms) {
			loss = Some(add_term(loss, term));
		}
		let mut span_scores = None;
		if let (Some(scorer), Some(semi_crf)) = (&self.span_scorer, &self.semi_crf) {
			let scores = scorer.forward(hidden);
			if let Some(term) = self.span_loss(scorer, semi_crf, &scores, inputs, terms)? {
				loss = Some(add_term(loss, term));
			}
			span_scores = Some(scores);
		}
		Ok((loss, span_scores))
	}

	/// The cross-entropy over the labels, plus the weighted CRF negative log-likelihood when the model has a CRF.
	fn token_loss(
		&self,
		logits: &Tensor,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Result<Option<Tensor>> {
		let Some(labels) = &inputs.labels else {
			return Ok(None);
		};
		let n = self.spec.num_labels();
		// The conventions mask reaches the cross-entropy's input only; the returned logits are unmasked. An ignored
		// locale id reads locale 0's row, as `losses.py` clamps it.
		let ce_logits = match (&self.conventions_forbidden, &inputs.locale_ids) {
			(Some(forbidden), Some(ids)) => {
				let rows = forbidden.index(&[Some(&ids.clamp_min(0))]);
				logits.masked_fill(&rows.unsqueeze(1).to_kind(Kind::Bool), -1e9)
			}
			_ => logits.shallow_clone(),
		};
		let ce = ce_logits.view([-1, n]).cross_entropy_loss(
			&labels.view([-1]),
			self.class_weights.as_ref(),
			tch::Reduction::Mean,
			IGNORE_INDEX,
			self.spec.label_smoothing,
		);
		terms.push(("ce", ce.shallow_clone()));
		Ok(Some(match (&self.crf, &inputs.attention_mask) {
			(Some(crf), Some(mask)) if self.spec.crf_loss_weight > 0.0 => {
				let reduction = if self.spec.crf_normalization == "per_token" {
					Reduction::PerToken
				} else {
					Reduction::Mean
				};
				let tags = labels.clamp_min(0);
				let crf_loss = if self.spec.crf_fp32 {
					let _off = crate::autocast::AutocastOff::enter(self.device)?;
					let emissions = logits.to_kind(Kind::Float);
					crf.nll(&emissions, &tags, &mask.to_kind(Kind::Float), reduction)?
				} else {
					crf.nll(logits, &tags, &mask.to_kind(logits.kind()), reduction)?
				};
				terms.push(("crf", crf_loss.shallow_clone()));
				&ce + crf_loss.to_kind(ce.kind()) * self.spec.crf_loss_weight
			}
			_ => ce,
		}))
	}

	/// The weighted locale cross-entropy, in fp32, when a row carries a locale id.
	fn locale_loss(
		&self,
		locale_logits: Option<&Tensor>,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		let (ll, ids) = (locale_logits?, inputs.locale_ids.as_ref()?);
		if !self.spec.use_locale_conditioning || self.spec.locale_loss_weight <= 0.0 {
			return None;
		}
		let locale = if self.graph_safe_losses {
			masked_mean_cross_entropy(ll, ids)
		} else {
			if ids.ne(IGNORE_INDEX).any().int64_value(&[]) == 0 {
				return None;
			}
			ll.to_kind(Kind::Float)
				.cross_entropy_loss::<Tensor>(ids, None, tch::Reduction::Mean, IGNORE_INDEX, 0.0)
		};
		terms.push(("locale", locale.shallow_clone()));
		Some(locale * self.spec.locale_loss_weight)
	}

	/// The weighted span-boundary BCE over the valid positions.
	fn span_boundary_loss(
		&self,
		hidden: &Tensor,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		let (head, labels, mask, is_begin, is_inside) = (
			self.span_boundary_head.as_ref()?,
			inputs.labels.as_ref()?,
			inputs.attention_mask.as_ref()?,
			self.bio_is_begin.as_ref()?,
			self.bio_is_inside.as_ref()?,
		);
		if self.spec.span_boundary_loss_weight <= 0.0 {
			return None;
		}
		let valid = mask.to_kind(Kind::Bool).logical_and(&labels.ne(IGNORE_INDEX));
		if !self.graph_safe_losses && valid.any().int64_value(&[]) == 0 {
			return None;
		}
		let safe = labels.clamp_min(0);
		let is_b = is_begin.index(&[Some(&safe)]);
		let is_i = is_inside.index(&[Some(&safe)]);
		let in_entity = is_b.logical_or(&is_i);
		let seq = is_i.size()[1];
		let next_is_i = is_i.zeros_like();
		next_is_i.narrow(1, 0, seq - 1).copy_(&is_i.narrow(1, 1, seq - 1));
		let start = is_b.to_kind(Kind::Float);
		let end = in_entity.logical_and(&next_is_i.logical_not()).to_kind(Kind::Float);
		let sb_logits = head.forward(hidden);
		let targets = Tensor::stack(&[start, end], -1);
		let per_pos = sb_logits
			.to_kind(Kind::Float)
			.binary_cross_entropy_with_logits::<Tensor>(&targets, None, None, tch::Reduction::None)
			.mean_dim(&[-1i64][..], false, None);
		let sb = if self.graph_safe_losses {
			// A boolean index has a data-dependent shape; the masked sum over the clamped count is its mean.
			let weight = valid.to_kind(Kind::Float);
			(per_pos * &weight).sum(None) / weight.sum(None).clamp_min(1.0)
		} else {
			per_pos.index(&[Some(&valid)]).mean(None)
		};
		terms.push(("span_boundary", sb.shallow_clone()));
		Some(sb * self.spec.span_boundary_loss_weight)
	}

	/// The weighted semi-Markov span loss, in fp32. A row whose gold segmentation holds a span longer than `max_span`
	/// is left out rather than truncated.
	///
	/// When precomputed gold segment tensors (`gold_span_*`) are supplied, runs purely via tensor gathers with zero
	/// host syncs (CUDA-graph compatible); otherwise falls back to CPU `gold_segments` extraction.
	fn span_loss(
		&self,
		scorer: &SpanScorer,
		semi_crf: &SemiMarkovCrf,
		scores: &Tensor,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Result<Option<Tensor>> {
		let Some(mask) = &inputs.attention_mask else {
			return Ok(None);
		};
		if self.spec.span_loss_weight <= 0.0 {
			return Ok(None);
		}
		if let (Some(starts), Some(lens), Some(types), Some(seg_mask)) = (
			&inputs.gold_span_starts,
			&inputs.gold_span_lens,
			&inputs.gold_span_types,
			&inputs.gold_span_mask,
		) {
			let seq_len = scores.size()[1];
			let lengths = mask
				.sum_dim_intlist(&[1i64][..], false, None)
				.to_kind(Kind::Int64)
				.clamp(1, seq_len.max(1));
			let row_valid = if seg_mask.size()[1] > 0 {
				seg_mask.select(1, 0).ne(0).to_kind(Kind::Float)
			} else {
				Tensor::zeros([scores.size()[0]], (Kind::Float, scores.device()))
			};
			if !self.graph_safe_losses && row_valid.sum(None).double_value(&[]) == 0.0 {
				return Ok(None);
			}
			let log_z = semi_crf.log_partition(scores, &lengths);
			let gold = semi_crf.score_segmentation_tensors(scores, starts, lens, types, seg_mask);
			let per_row = (log_z - gold) * &row_valid;
			let nll = per_row.sum(None) / row_valid.sum(None).clamp_min(1.0);
			terms.push(("span", nll.shallow_clone()));
			return Ok(Some(nll * self.spec.span_loss_weight));
		}
		let Some(labels) = &inputs.labels else {
			return Ok(None);
		};
		let lengths = mask.sum_dim_intlist(&[1i64][..], false, None).to_kind(Kind::Int64);
		let lengths_cpu = Vec::<i64>::try_from(lengths.to_device(Device::Cpu))?;
		let labels_cpu = labels.to_device(Device::Cpu);
		let (mut rows, mut segments) = (Vec::new(), Vec::new());
		for (b, &n) in lengths_cpu.iter().enumerate() {
			let row = Vec::<i64>::try_from(labels_cpu.get(b as i64).narrow(0, 0, n))?;
			let (segs, representable) = gold_segments(
				&row,
				&self.spec.id_to_label,
				&self.segment_types,
				IGNORE_INDEX,
				scorer.max_span as usize,
			)?;
			if representable && !segs.is_empty() {
				rows.push(b as i64);
				segments.push(segs);
			}
		}
		if rows.is_empty() {
			return Ok(None);
		}
		let idx = Tensor::from_slice(&rows).to_device(scores.device());
		let nll = semi_crf
			.nll(&scores.index_select(0, &idx), &segments, &lengths.index_select(0, &idx))
			.mean(None);
		terms.push(("span", nll.shallow_clone()));
		Ok(Some(nll * self.spec.span_loss_weight))
	}

	/// `_address_system_loss`.
	fn address_system_loss(
		&self,
		loss: Option<Tensor>,
		logits: Option<&Tensor>,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		let (Some(logits), Some(ids)) = (logits, &inputs.address_system_ids) else {
			return loss;
		};
		if self.spec.address_system_loss_weight <= 0.0 {
			return loss;
		}
		let ce = if self.graph_safe_losses {
			masked_mean_cross_entropy(logits, ids)
		} else {
			if ids.ne(IGNORE_INDEX).any().int64_value(&[]) == 0 {
				return loss;
			}
			logits
				.to_kind(Kind::Float)
				.cross_entropy_loss::<Tensor>(ids, None, tch::Reduction::Mean, IGNORE_INDEX, 0.0)
		};
		terms.push(("address_system", ce.shallow_clone()));
		Some(add_term(loss, ce * self.spec.address_system_loss_weight))
	}

	/// Supervised CE on layer-2 `raw_grammar_logits` (before `grammar_hint_prior`) against `grammar_family_ids`.
	fn grammar_loss(
		&self,
		loss: Option<Tensor>,
		raw_logits: Option<&Tensor>,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		let (Some(logits), Some(ids)) = (raw_logits, &inputs.grammar_family_ids) else {
			return loss;
		};
		if !self.spec.use_grammar_smear || self.spec.grammar_loss_weight <= 0.0 {
			return loss;
		}
		let ce = if self.graph_safe_losses {
			masked_mean_cross_entropy(logits, ids)
		} else {
			if ids.ne(IGNORE_INDEX).any().int64_value(&[]) == 0 {
				return loss;
			}
			logits
				.to_kind(Kind::Float)
				.cross_entropy_loss::<Tensor>(ids, None, tch::Reduction::Mean, IGNORE_INDEX, 0.0)
		};
		terms.push(("grammar", ce.shallow_clone()));
		Some(add_term(loss, ce * self.spec.grammar_loss_weight))
	}

	/// `L_intent`: the weighted cross-entropy (and soft-target KL/CE when supplied) of the outcome head against each
	/// row's reading, over rows not masked by the reading table or by `outcome_mask_loss_on_hint`.
	fn outcome_loss(
		&self,
		loss: Option<Tensor>,
		logits: Option<&Tensor>,
		hint_shown: Option<&Tensor>,
		inputs: &EncoderInputs,
		terms: &mut Vec<(&'static str, Tensor)>,
	) -> Option<Tensor> {
		let Some(logits) = logits else {
			return loss;
		};
		if self.spec.outcome_loss_weight <= 0.0 {
			return loss;
		}
		// Legacy v8 fast path when no hint-leak mask, soft targets, or class weights are active.
		if hint_shown.is_none() && inputs.outcome_soft_targets.is_none() && self.outcome_class_weights.is_none() {
			let Some(ids) = inputs.outcome_ids.as_ref() else {
				return loss;
			};
			let ce = if self.graph_safe_losses {
				masked_mean_cross_entropy(logits, ids)
			} else {
				if ids.ne(IGNORE_INDEX).any().int64_value(&[]) == 0 {
					return loss;
				}
				logits.to_kind(Kind::Float).cross_entropy_loss::<Tensor>(
					ids,
					None,
					tch::Reduction::Mean,
					IGNORE_INDEX,
					0.0,
				)
			};
			terms.push(("outcome", ce.shallow_clone()));
			return Some(add_term(loss, ce * self.spec.outcome_loss_weight));
		}
		if inputs.outcome_ids.is_none() && inputs.outcome_soft_targets.is_none() {
			return loss;
		}
		let bsz = logits.size()[0];
		let device = logits.device();
		let logits_f = logits.to_kind(Kind::Float);
		let unmasked_row = match hint_shown {
			Some(shown) => shown.logical_not(),
			None => Tensor::ones([bsz], (Kind::Bool, device)),
		};
		let soft_mask = match (&inputs.outcome_soft_targets, &inputs.outcome_soft_mask) {
			(Some(_), Some(m)) => m.to_kind(Kind::Bool).logical_and(&unmasked_row),
			_ => Tensor::zeros([bsz], (Kind::Bool, device)),
		};
		let ids = match &inputs.outcome_ids {
			Some(ids) => ids.shallow_clone(),
			None => Tensor::full([bsz], IGNORE_INDEX, (Kind::Int64, device)),
		};
		let hard_mask = ids
			.ne(IGNORE_INDEX)
			.logical_and(&unmasked_row)
			.logical_and(&soft_mask.logical_not());
		if !self.graph_safe_losses && hard_mask.logical_or(&soft_mask).any().int64_value(&[]) == 0 {
			return loss;
		}
		let safe_ids = ids.where_scalarother(&hard_mask, IGNORE_INDEX);
		let hard_per_row = logits_f.cross_entropy_loss(
			&safe_ids,
			self.outcome_class_weights.as_ref(),
			tch::Reduction::None,
			IGNORE_INDEX,
			0.0,
		);
		let hard_w = match &self.outcome_class_weights {
			Some(w) => w.index(&[Some(&ids.clamp_min(0))]) * hard_mask.to_kind(Kind::Float),
			None => hard_mask.to_kind(Kind::Float),
		};
		let (soft_per_row, soft_w) = match &inputs.outcome_soft_targets {
			Some(soft_t) => {
				let log_probs = logits_f.log_softmax(-1, Kind::Float);
				let soft_t_f = soft_t.to_kind(Kind::Float);
				let soft_m_f = soft_mask.to_kind(Kind::Float);
				match &self.outcome_class_weights {
					Some(w) => {
						let weighted_t = &soft_t_f * w.unsqueeze(0);
						let per_row =
							-(&weighted_t * &log_probs).sum_dim_intlist(&[-1i64][..], false, None) * &soft_m_f;
						let row_w = weighted_t.sum_dim_intlist(&[-1i64][..], false, None) * &soft_m_f;
						(per_row, row_w)
					}
					None => {
						let per_row = -(&soft_t_f * &log_probs).sum_dim_intlist(&[-1i64][..], false, None) * &soft_m_f;
						(per_row, soft_m_f)
					}
				}
			}
			None => (
				Tensor::zeros([bsz], (Kind::Float, device)),
				Tensor::zeros([bsz], (Kind::Float, device)),
			),
		};
		let total_loss = (hard_per_row + soft_per_row).sum(None);
		let total_weight = (hard_w + soft_w).sum(None);
		let denom = if self.outcome_class_weights.is_some() {
			total_weight.clamp_min(1e-9)
		} else {
			total_weight.clamp_min(1.0)
		};
		let ce = total_loss / denom;
		terms.push(("outcome", ce.shallow_clone()));
		Some(add_term(loss, ce * self.spec.outcome_loss_weight))
	}

	/// `forward_mlm`: the tied-embedding masked-language-model pass.
	pub fn forward_mlm(
		&self,
		input_ids: &Tensor,
		attention_mask: Option<&Tensor>,
		mlm_labels: Option<&Tensor>,
	) -> EncoderOutput {
		let autocast = Autocast::is_enabled(self.device);
		let size = input_ids.size();
		let (bsz, seq) = (size[0], size[1]);
		let tok_emb = self
			.token_embeddings
			.as_ref()
			.expect("forward_mlm requires token_embeddings");
		let h = if let Some(pos_emb) = &self.position_embeddings {
			let pos = Tensor::arange(seq, (Kind::Int64, self.device))
				.unsqueeze(0)
				.expand([bsz, seq], false);
			tok_emb.forward(input_ids) + pos_emb.forward(&pos)
		} else {
			tok_emb.forward(input_ids)
		};
		let mut h = dropout(&self.input_ln.forward(&h), self.spec.hidden_dropout_prob, self.mode);
		let kpm_4d = attention_mask.map(|m| build_additive_kpm(&m.eq(0), h.kind()));
		let rel_pos_index = self
			.spec
			.use_rel_pos_bias
			.then(|| build_rel_pos_index(seq, self.spec.rel_pos_max_dist, self.device));
		let attn_ctx = AttentionContext {
			kpm_4d: kpm_4d.as_ref(),
			rel_pos_index: rel_pos_index.as_ref(),
		};
		for block in &self.blocks {
			h = block.forward_with_context(&h, attn_ctx, self.mode, autocast);
		}
		let h = self.final_ln.forward(&h);
		let vocab = tok_emb.num_embeddings();
		let lm_logits = h.matmul(&tok_emb.weight.tr());
		let mut terms = Vec::new();
		let loss = mlm_labels.map(|labels| {
			let loss = lm_logits.view([-1, vocab]).cross_entropy_loss::<Tensor>(
				&labels.view([-1]),
				None,
				tch::Reduction::Mean,
				IGNORE_INDEX,
				0.0,
			);
			terms.push(("mlm", loss.shallow_clone()));
			loss
		});
		EncoderOutput {
			logits: lm_logits,
			loss,
			locale_logits: None,
			address_system_logits: None,
			grammar_logits: None,
			outcome_logits: None,
			span_scores: None,
			environment_preds: None,
			geo_prior_preds: None,
			terms,
		}
	}
}

/// The fp32 cross-entropy of `logits` `(B, C)` against `ids` `(B)`, averaged over the ids that aren't
/// [`IGNORE_INDEX`], as a sum over a count clamped to at least 1: the mean reduction's value when an id is valid, and
/// 0 when none is, with no host read.
fn masked_mean_cross_entropy(logits: &Tensor, ids: &Tensor) -> Tensor {
	let per_row =
		logits
			.to_kind(Kind::Float)
			.cross_entropy_loss::<Tensor>(ids, None, tch::Reduction::None, IGNORE_INDEX, 0.0);
	per_row.sum(None) / ids.ne(IGNORE_INDEX).sum(Kind::Float).clamp_min(1.0)
}

/// `training_hint_ids`: the row's system, dropped to "no hint" or swapped for another at the given rates.
pub fn training_hint_ids(ids: &Tensor, num_systems: i64, drop_prob: f64, noise_prob: f64) -> Tensor {
	let no_hint = ids.full_like(num_systems);
	let mut hints = no_hint.where_self(&ids.eq(IGNORE_INDEX), ids);
	let draw = Tensor::rand(hints.size(), (Kind::Float, hints.device()));
	if num_systems > 1 {
		let offset = Tensor::randint_low(1, num_systems, hints.size(), (Kind::Int64, hints.device()));
		let swapped = (&hints + offset).remainder(num_systems);
		let cond = draw.lt(noise_prob).logical_and(&hints.ne(num_systems));
		hints = swapped.where_self(&cond, &hints);
	}
	let cond = draw.ge(noise_prob).logical_and(&draw.lt(noise_prob + drop_prob));
	no_hint.where_self(&cond, &hints)
}

#[cfg(test)]
mod v10_tests {
	use super::*;
	use serde_json::json;

	#[test]
	fn bytestem_markers_and_dark_matter_heads_forward_and_backward() {
		tch::manual_seed(7);
		let cfg = json!({
			"vocab_size": 16,
			"hidden_size": 32,
			"num_hidden_layers": 2,
			"num_attention_heads": 2,
			"intermediate_size": 64,
			"max_position_embeddings": 32,
			"hidden_dropout_prob": 0.1,
			"use_crf": false,
			"use_byte_stem": true,
			"byte_embed_dim": 16,
			"byte_kernel_sizes": [1, 3],
			"byte_window": 48,
			"use_case_boundary_markers": true,
			"use_rel_pos_bias": true,
			"use_grammar_smear": true,
			"grammar_layer": 1,
			"num_grammar_families": 4,
			"smear_rank": 4,
			"smear_start_layer": 1,
			"grammar_loss_weight": 0.1,
			"use_environment_head": true,
			"environment_dim": 8,
			"environment_loss_weight": 0.15,
			"use_geo_prior_head": true,
			"geo_prior_dim": 27,
			"geo_prior_loss_weight": 0.10,
			"export_ranker_hints": true
		});
		let labels = vec!["O".to_owned(), "B-street".to_owned(), "I-street".to_owned()];
		let spec =
			EncoderSpec::from_model_section(cfg.as_object().unwrap(), 16, 0, 0, &labels, "stage3-intl", 0, 0, &[])
				.unwrap();
		let encoder = CoarseEncoder::new(spec).unwrap();
		let bsz = 2;
		let seq = 6;
		let byte_ids = Tensor::randint_low(0, 257, [bsz, seq, 48], (Kind::Int64, Device::Cpu));
		let case_ids = Tensor::randint_low(0, 6, [bsz, seq], (Kind::Int64, Device::Cpu));
		let boundary_ids = Tensor::randint_low(0, 17, [bsz, seq], (Kind::Int64, Device::Cpu));
		let attention_mask = Tensor::ones([bsz, seq], (Kind::Int64, Device::Cpu));
		let tok_labels = Tensor::randint_low(0, 3, [bsz, seq], (Kind::Int64, Device::Cpu));
		let env_targets = Tensor::rand([bsz, 8], (Kind::Float, Device::Cpu));
		let env_mask = Tensor::from_slice(&[1i64, 0i64]);
		let geo_targets = Tensor::rand([bsz, 27], (Kind::Float, Device::Cpu)) * 2.0 - 1.0;
		let geo_mask = Tensor::from_slice(&[1i64, 1i64]);

		let out = encoder
			.forward(&EncoderInputs {
				byte_ids: Some(byte_ids.shallow_clone()),
				case_ids: Some(case_ids.shallow_clone()),
				boundary_ids: Some(boundary_ids.shallow_clone()),
				attention_mask: Some(attention_mask.shallow_clone()),
				labels: Some(tok_labels.shallow_clone()),
				env_targets: Some(env_targets.shallow_clone()),
				env_mask: Some(env_mask),
				geo_targets: Some(geo_targets.shallow_clone()),
				geo_mask: Some(geo_mask),
				..Default::default()
			})
			.unwrap();

		let env_p = out.environment_preds.expect("environment_preds");
		let geo_p = out.geo_prior_preds.expect("geo_prior_preds");
		assert_eq!(env_p.size(), vec![bsz, 8]);
		assert_eq!(geo_p.size(), vec![bsz, 27]);
		assert!(out.terms.iter().any(|(name, _)| *name == "environment"));
		assert!(out.terms.iter().any(|(name, _)| *name == "geo_prior"));
		let loss = out.loss.expect("loss");
		assert!(f64::try_from(&loss).unwrap().is_finite());
		loss.backward();

		// Zero-mask safety check (CUDA-graph safe: zero loss, no NaN).
		let zero_mask = Tensor::zeros([bsz], (Kind::Int64, Device::Cpu));
		let out_zero = encoder
			.forward(&EncoderInputs {
				byte_ids: Some(byte_ids),
				case_ids: Some(case_ids),
				boundary_ids: Some(boundary_ids),
				attention_mask: Some(attention_mask),
				labels: Some(tok_labels),
				env_targets: Some(env_targets),
				env_mask: Some(zero_mask.shallow_clone()),
				geo_targets: Some(geo_targets),
				geo_mask: Some(zero_mask),
				..Default::default()
			})
			.unwrap();
		for (name, val) in &out_zero.terms {
			if *name == "environment" || *name == "geo_prior" {
				assert_eq!(f64::try_from(val).unwrap(), 0.0, "expected 0.0 for all-masked {name}");
			}
		}
	}

	fn make_env_encoder(env_dim: i64) -> CoarseEncoder {
		let cfg = json!({
			"vocab_size": 16,
			"hidden_size": 32,
			"num_hidden_layers": 1,
			"num_attention_heads": 2,
			"intermediate_size": 64,
			"max_position_embeddings": 16,
			"hidden_dropout_prob": 0.0,
			"use_crf": false,
			"use_byte_stem": false,
			"use_environment_head": true,
			"environment_dim": env_dim,
			"environment_loss_weight": 1.0,
			"export_ranker_hints": true
		});
		let labels = vec!["O".to_owned(), "B-street".to_owned(), "I-street".to_owned()];
		let spec =
			EncoderSpec::from_model_section(cfg.as_object().unwrap(), 16, 0, 0, &labels, "stage3-intl", 0, 0, &[])
				.unwrap();
		CoarseEncoder::new(spec).unwrap()
	}

	#[test]
	fn environment_head_simplex_predictions_and_partial_2d_masks() {
		tch::manual_seed(42);
		let encoder = make_env_encoder(8);
		let bsz = 3;
		let seq = 5;
		let input_ids = Tensor::randint_low(1, 16, [bsz, seq], (Kind::Int64, Device::Cpu));
		let attention_mask = Tensor::ones([bsz, seq], (Kind::Int64, Device::Cpu));

		// 1. Regime simplex channels [2..6] sum to 1.0 for every row; quantiles [0..2] & [6..8] lie in (0, 1).
		let out = tch::no_grad(|| {
			encoder.forward(&EncoderInputs {
				input_ids: Some(input_ids.shallow_clone()),
				attention_mask: Some(attention_mask.shallow_clone()),
				..Default::default()
			})
		})
		.unwrap();
		let env_p = out.environment_preds.expect("environment_preds");
		assert_eq!(env_p.size(), vec![bsz, 8]);
		let regime_sums: Vec<f32> =
			Vec::<f32>::try_from(env_p.narrow(-1, 2, 4).sum_dim_intlist(&[-1i64][..], false, Kind::Float)).unwrap();
		for (row, sum) in regime_sums.iter().enumerate() {
			assert!(
				(*sum - 1.0).abs() < 1e-5,
				"row {row} regime simplex sum = {sum}, expected 1.0"
			);
		}
		let all_vals: Vec<f32> = Vec::<f32>::try_from(env_p.contiguous().view([-1])).unwrap();
		assert!(all_vals.iter().all(|&v| v.is_finite() && (0.0..=1.0).contains(&v)));

		// 2. Partial 2D mask where only quantile channels [6, 7] are valid (regime channels [2..6] are 0):
		// finite loss & gradients, zero gradient on regime rows [2..6] of environment_head.weight.
		let env_targets = Tensor::from_slice(&[
			0.2f32, 0.4, 0.7, 0.2, 0.1, 0.0, 0.8, 0.3, // row 0
			0.5, 0.6, 0.1, 0.6, 0.2, 0.1, 0.4, 0.9, // row 1
			0.1, 0.2, 0.0, 0.1, 0.2, 0.7, 0.6, 0.5, // row 2
		])
		.view([bsz, 8]);
		let quantile_only_mask = Tensor::from_slice(&[
			0i64, 0, 0, 0, 0, 0, 1, 1, // row 0: only [6, 7] valid
			0, 0, 0, 0, 0, 0, 1, 1, // row 1: only [6, 7] valid
			0, 0, 0, 0, 0, 0, 0, 0, // row 2: all masked
		])
		.view([bsz, 8]);

		let out_q = encoder
			.forward(&EncoderInputs {
				input_ids: Some(input_ids.shallow_clone()),
				attention_mask: Some(attention_mask.shallow_clone()),
				env_targets: Some(env_targets.shallow_clone()),
				env_mask: Some(quantile_only_mask),
				..Default::default()
			})
			.unwrap();
		let loss_q = out_q.loss.expect("loss");
		let loss_q_val = f64::try_from(&loss_q).unwrap();
		assert!(loss_q_val.is_finite() && loss_q_val > 0.0);
		loss_q.backward();
		let w = encoder.store.get("environment_head.weight").unwrap();
		let g = w.grad();
		assert!(g.defined() && g.isfinite().all().int64_value(&[]) == 1);
		let regime_grad_norm = g.narrow(0, 2, 4).abs().max().double_value(&[]);
		assert_eq!(
			regime_grad_norm, 0.0,
			"regime rows must receive zero gradient when regime channels are masked out"
		);
		let tail_grad_norm = g.narrow(0, 6, 2).abs().max().double_value(&[]);
		assert!(
			tail_grad_norm > 0.0,
			"valid quantile rows [6, 7] must receive non-zero gradient"
		);

		// 3. Partial 2D mask where only 3 of 4 regime channels are valid excludes that row from regime CE.
		for (_, mut p) in encoder.store.parameters() {
			p.zero_grad();
		}
		let three_of_four_mask = Tensor::from_slice(&[
			1i64, 1, 1, 1, 1, 0, 1, 1, // row 0: only 3 of 4 regime channels valid
			1, 1, 0, 1, 1, 1, 1, 1, // row 1: only 3 of 4 regime channels valid
			0, 0, 1, 0, 1, 1, 0, 0, // row 2: only 3 of 4 regime channels valid
		])
		.view([bsz, 8]);
		let out_3of4 = encoder
			.forward(&EncoderInputs {
				input_ids: Some(input_ids.shallow_clone()),
				attention_mask: Some(attention_mask.shallow_clone()),
				env_targets: Some(env_targets.shallow_clone()),
				env_mask: Some(three_of_four_mask),
				..Default::default()
			})
			.unwrap();
		let loss_3of4 = out_3of4.loss.expect("loss");
		assert!(f64::try_from(&loss_3of4).unwrap().is_finite());
		loss_3of4.backward();
		let g_3of4 = encoder.store.get("environment_head.weight").unwrap().grad();
		assert!(g_3of4.isfinite().all().int64_value(&[]) == 1);
		assert_eq!(
			g_3of4.narrow(0, 2, 4).abs().max().double_value(&[]),
			0.0,
			"rows with only 3 of 4 regime channels valid must be excluded from regime CE"
		);

		// 4. Full valid mask backward pass produces finite non-zero gradients across all 8 environment_head rows.
		for (_, mut p) in encoder.store.parameters() {
			p.zero_grad();
		}
		let full_mask = Tensor::ones([bsz, 8], (Kind::Int64, Device::Cpu));
		let out_full = encoder
			.forward(&EncoderInputs {
				input_ids: Some(input_ids.shallow_clone()),
				attention_mask: Some(attention_mask.shallow_clone()),
				env_targets: Some(env_targets.shallow_clone()),
				env_mask: Some(full_mask),
				..Default::default()
			})
			.unwrap();
		let loss_full = out_full.loss.expect("loss");
		assert!(f64::try_from(&loss_full).unwrap().is_finite());
		loss_full.backward();
		let g_full = encoder.store.get("environment_head.weight").unwrap().grad();
		assert!(g_full.isfinite().all().int64_value(&[]) == 1);
		for row in 0..8 {
			assert!(
				g_full.get(row).abs().max().double_value(&[]) > 0.0,
				"environment_head.weight row {row} expected non-zero gradient"
			);
		}

		// 5. Fallback for environment_dim != 8 uses all-sigmoid cleanly.
		let enc4 = make_env_encoder(4);
		let env_targets4 = Tensor::rand([bsz, 4], (Kind::Float, Device::Cpu));
		let env_mask4 = Tensor::ones([bsz, 4], (Kind::Int64, Device::Cpu));
		let out4 = enc4
			.forward(&EncoderInputs {
				input_ids: Some(input_ids),
				attention_mask: Some(attention_mask),
				env_targets: Some(env_targets4),
				env_mask: Some(env_mask4),
				..Default::default()
			})
			.unwrap();
		assert_eq!(out4.environment_preds.expect("preds").size(), vec![bsz, 4]);
		let loss4 = out4.loss.expect("loss4");
		assert!(f64::try_from(&loss4).unwrap().is_finite());
		loss4.backward();
		let g4 = enc4.store.get("environment_head.weight").unwrap().grad();
		assert!(g4.defined() && g4.isfinite().all().int64_value(&[]) == 1);
	}
}
