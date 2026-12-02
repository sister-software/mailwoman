// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! A run's batch encoding: sampled rows to the tensors `to_tensor_batch` hands the model.
//!
//! The SentencePiece path encodes through `mtf-channels` with the run's tokenizer, label table and lexicons, as
//! `build_row_encoder` configures `mailwoman_mtf.RowEncoder`. The char path encodes through `mtf-sampler`'s
//! `CharEncoder`. Both then add each row's locale id and address-system id in row order, as `encode_rows` does.
//!
//! Both paths pad every row to the configured width. The supervised loop trims each training batch to its longest
//! row with [`TensorBatch::trimmed`] before the curricula run, so curricula operate strictly on live positions and
//! the step computes over the rows' positions only.

use crate::address_systems::{locale_id, AddressSystems};
use crate::config::{DataFiles, RunConfig};
use crate::grammar::GrammarFamilies;
use crate::outcomes::{OutcomeReadings, OutcomeTarget};
use crate::{fail, Result};
use mtf_channels::byte_units::{BYTE_PAD_ID, BYTE_VOCAB_SIZE, DEFAULT_BYTE_WINDOW};
use mtf_channels::encoder::CHANNEL_NAMES as CHANNELS;
use mtf_channels::finders::PostalFinders;
use mtf_channels::label_schema::LabelSchema;
use mtf_channels::{AnchorMode, Encoder, EncoderConfig, EncoderResources, Finders, Lexicons, ResourcePaths};
use mtf_core::Processor;
use mtf_sampler::char_path::CharEncoder;
use mtf_sampler::Row;
use std::path::{Path, PathBuf};
use tch::{Device, Kind, Tensor};
use trainer_export::span::segment_types;
use trainer_model::encoder::{ChannelInput, EncoderInputs, IGNORE_INDEX};
use trainer_model::span::gold_segments;
use trainer_model::SchemaDefaults;

/// One batch as the model reads it, every tensor on the CPU until moved.
pub struct TensorBatch {
	pub input_ids: Tensor,
	pub attention_mask: Tensor,
	pub labels: Tensor,
	pub locale_ids: Tensor,
	pub address_system_ids: Tensor,
	/// Each row's outcome-head class, or `IGNORE_INDEX` for a row the head's loss masks (`outcomes.rs`).
	pub outcome_ids: Tensor,
	/// `(name, features, confidence)` per configured channel, in packing order.
	pub channels: Vec<(String, Tensor, Tensor)>,
	pub char_ids: Option<Tensor>,
	/// UTF-8 byte windows `(B, S, byte_window)` on the v9 byte-stem path.
	pub byte_ids: Option<Tensor>,
	/// Structural grammar family id `(B)` (`0..G` or `IGNORE_INDEX`) when `use_grammar_smear` is enabled.
	pub grammar_family_ids: Option<Tensor>,
	/// Soft outcome target distributions `(B, C)` when the corpus masks carry soft targets.
	pub outcome_soft_targets: Option<Tensor>,
	/// Per-row flag `(B)` (`1` when `outcome_soft_targets` supplies the target, `0` otherwise).
	pub outcome_soft_mask: Option<Tensor>,
	/// Precomputed gold segment start indices `(B, S)` for vectorized `SemiMarkovCrf`.
	pub gold_span_starts: Option<Tensor>,
	/// Precomputed gold segment lengths minus 1 `(B, S)` for vectorized `SemiMarkovCrf`.
	pub gold_span_lens: Option<Tensor>,
	/// Precomputed gold segment type ids `(B, S)` for vectorized `SemiMarkovCrf`.
	pub gold_span_types: Option<Tensor>,
	/// Precomputed gold segment mask `(B, S)` (`1` for valid segments, `0` for padding).
	pub gold_span_mask: Option<Tensor>,
}

impl TensorBatch {
	/// The batch as named tensors: `input_ids`, `<channel>_features`, …, in `to_tensor_batch`'s key names.
	pub fn named(&self) -> Vec<(String, Tensor)> {
		let mut out = vec![
			("input_ids".to_owned(), self.input_ids.shallow_clone()),
			("attention_mask".to_owned(), self.attention_mask.shallow_clone()),
			("labels".to_owned(), self.labels.shallow_clone()),
			("locale_ids".to_owned(), self.locale_ids.shallow_clone()),
			("address_system_ids".to_owned(), self.address_system_ids.shallow_clone()),
			("outcome_ids".to_owned(), self.outcome_ids.shallow_clone()),
		];
		for (name, f, c) in &self.channels {
			out.push((format!("{name}_features"), f.shallow_clone()));
			out.push((format!("{name}_confidence"), c.shallow_clone()));
		}
		for (name, opt) in [
			("char_ids", &self.char_ids),
			("byte_ids", &self.byte_ids),
			("grammar_family_ids", &self.grammar_family_ids),
			("outcome_soft_targets", &self.outcome_soft_targets),
			("outcome_soft_mask", &self.outcome_soft_mask),
			("gold_span_starts", &self.gold_span_starts),
			("gold_span_lens", &self.gold_span_lens),
			("gold_span_types", &self.gold_span_types),
			("gold_span_mask", &self.gold_span_mask),
		] {
			if let Some(t) = opt {
				out.push((name.to_owned(), t.shallow_clone()));
			}
		}
		out
	}

	/// Rebuilds a batch from named tensors, as a record stores it.
	pub fn from_named(get: impl Fn(&str) -> Option<Tensor>) -> Result<Self> {
		let need = |n: &str| get(n).ok_or_else(|| fail!("the batch has no {n}"));
		let channels = CHANNELS
			.iter()
			.filter_map(|c| {
				let f = get(&format!("{c}_features"))?;
				let conf = get(&format!("{c}_confidence"))?;
				Some(((*c).to_owned(), f, conf))
			})
			.collect();
		Ok(Self {
			input_ids: need("input_ids")?,
			attention_mask: need("attention_mask")?,
			labels: need("labels")?,
			locale_ids: need("locale_ids")?,
			outcome_ids: match get("outcome_ids") {
				Some(ids) => ids,
				None => need("address_system_ids")?.full_like(IGNORE_INDEX),
			},
			address_system_ids: need("address_system_ids")?,
			channels,
			char_ids: get("char_ids"),
			byte_ids: get("byte_ids"),
			grammar_family_ids: get("grammar_family_ids"),
			outcome_soft_targets: get("outcome_soft_targets"),
			outcome_soft_mask: get("outcome_soft_mask"),
			gold_span_starts: get("gold_span_starts"),
			gold_span_lens: get("gold_span_lens"),
			gold_span_types: get("gold_span_types"),
			gold_span_mask: get("gold_span_mask"),
		})
	}

	pub fn to_device(&self, device: Device) -> Self {
		Self {
			input_ids: self.input_ids.to_device(device),
			attention_mask: self.attention_mask.to_device(device),
			labels: self.labels.to_device(device),
			locale_ids: self.locale_ids.to_device(device),
			address_system_ids: self.address_system_ids.to_device(device),
			outcome_ids: self.outcome_ids.to_device(device),
			channels: self
				.channels
				.iter()
				.map(|(n, f, c)| (n.clone(), f.to_device(device), c.to_device(device)))
				.collect(),
			char_ids: self.char_ids.as_ref().map(|t| t.to_device(device)),
			byte_ids: self.byte_ids.as_ref().map(|t| t.to_device(device)),
			grammar_family_ids: self.grammar_family_ids.as_ref().map(|t| t.to_device(device)),
			outcome_soft_targets: self.outcome_soft_targets.as_ref().map(|t| t.to_device(device)),
			outcome_soft_mask: self.outcome_soft_mask.as_ref().map(|t| t.to_device(device)),
			gold_span_starts: self.gold_span_starts.as_ref().map(|t| t.to_device(device)),
			gold_span_lens: self.gold_span_lens.as_ref().map(|t| t.to_device(device)),
			gold_span_types: self.gold_span_types.as_ref().map(|t| t.to_device(device)),
			gold_span_mask: self.gold_span_mask.as_ref().map(|t| t.to_device(device)),
		}
	}

	pub fn rows(&self) -> i64 {
		self.input_ids.size()[0]
	}

	/// The batch as the forward pass's keyword arguments.
	pub fn inputs(&self) -> EncoderInputs {
		let mut inputs = EncoderInputs {
			input_ids: Some(self.input_ids.shallow_clone()),
			attention_mask: Some(self.attention_mask.shallow_clone()),
			labels: Some(self.labels.shallow_clone()),
			locale_ids: Some(self.locale_ids.shallow_clone()),
			address_system_ids: Some(self.address_system_ids.shallow_clone()),
			outcome_ids: Some(self.outcome_ids.shallow_clone()),
			char_ids: self.char_ids.as_ref().map(Tensor::shallow_clone),
			byte_ids: self.byte_ids.as_ref().map(Tensor::shallow_clone),
			grammar_family_ids: self.grammar_family_ids.as_ref().map(Tensor::shallow_clone),
			outcome_soft_targets: self.outcome_soft_targets.as_ref().map(Tensor::shallow_clone),
			outcome_soft_mask: self.outcome_soft_mask.as_ref().map(Tensor::shallow_clone),
			gold_span_starts: self.gold_span_starts.as_ref().map(Tensor::shallow_clone),
			gold_span_lens: self.gold_span_lens.as_ref().map(Tensor::shallow_clone),
			gold_span_types: self.gold_span_types.as_ref().map(Tensor::shallow_clone),
			gold_span_mask: self.gold_span_mask.as_ref().map(Tensor::shallow_clone),
			..EncoderInputs::default()
		};
		for (name, f, c) in &self.channels {
			let i = CHANNELS.iter().position(|n| n == name).expect("a known channel");
			inputs.channels[i] = ChannelInput {
				features: Some(f.shallow_clone()),
				confidence: Some(c.shallow_clone()),
			};
		}
		inputs
	}

	/// A channel's `(features, confidence)` for the curricula to replace.
	pub fn channel_mut(&mut self, name: &str) -> Option<&mut (String, Tensor, Tensor)> {
		self.channels.iter_mut().find(|(n, _, _)| n == name)
	}

	/// The width that holds every position a row attends or a label scores: one past the last such position of any
	/// row, rounded up to [`WIDTH_MULTIPLE`] and capped at the batch's width.
	///
	/// It reads the batch's values, so the loop calls it on the host batch: on a device it would wait for the device.
	pub fn longest_width(&self) -> i64 {
		let width = self.attention_mask.size()[1];
		if width == 0 {
			return 0;
		}
		let used = self.attention_mask.ne(0).logical_or(&self.labels.ne(IGNORE_INDEX));
		let positions = Tensor::arange_start(1, width + 1, (Kind::Int64, used.device()));
		let longest = (used.to_kind(Kind::Int64) * positions).max().int64_value(&[]);
		let rounded = (longest.max(1) + WIDTH_MULTIPLE - 1) / WIDTH_MULTIPLE * WIDTH_MULTIPLE;
		rounded.min(width)
	}

	/// The batch's first `width` positions: every per-position tensor narrowed along its sequence axis, the per-row
	/// ids kept. A batch already `width` wide is returned as is.
	pub fn trimmed(&self, width: i64) -> Self {
		let narrow = |t: &Tensor| {
			if t.size()[1] == width {
				t.shallow_clone()
			} else {
				t.narrow(1, 0, width).contiguous()
			}
		};
		Self {
			input_ids: narrow(&self.input_ids),
			attention_mask: narrow(&self.attention_mask),
			labels: narrow(&self.labels),
			locale_ids: self.locale_ids.shallow_clone(),
			address_system_ids: self.address_system_ids.shallow_clone(),
			outcome_ids: self.outcome_ids.shallow_clone(),
			channels: self
				.channels
				.iter()
				.map(|(n, f, c)| (n.clone(), narrow(f), narrow(c)))
				.collect(),
			char_ids: self.char_ids.as_ref().map(narrow),
			byte_ids: self.byte_ids.as_ref().map(narrow),
			grammar_family_ids: self.grammar_family_ids.as_ref().map(Tensor::shallow_clone),
			outcome_soft_targets: self.outcome_soft_targets.as_ref().map(Tensor::shallow_clone),
			outcome_soft_mask: self.outcome_soft_mask.as_ref().map(Tensor::shallow_clone),
			gold_span_starts: self.gold_span_starts.as_ref().map(narrow),
			gold_span_lens: self.gold_span_lens.as_ref().map(narrow),
			gold_span_types: self.gold_span_types.as_ref().map(narrow),
			gold_span_mask: self.gold_span_mask.as_ref().map(narrow),
		}
	}
}

/// The multiple a trimmed training batch's width rounds up to, which bounds a run to `max_length / 8` distinct
/// widths and keeps each width a multiple the tensor-core kernels tile.
pub const WIDTH_MULTIPLE: i64 = 8;

fn read(path: &Path) -> Result<String> {
	std::fs::read_to_string(path).map_err(|e| fail!("{}: {e}", path.display()))
}

/// The label schema the repository data files name.
pub fn read_label_schema(files: &DataFiles) -> Result<LabelSchema> {
	Ok(mtf_channels::resources::read_label_schema(&files.label_schema)?)
}

enum Path_ {
	Pieces {
		processor: Box<Processor>,
		config: EncoderConfig,
		lexicons: Box<Lexicons>,
		finders: Box<PostalFinders>,
	},
	Char(Box<CharEncoder>),
	ByteStem {
		config: EncoderConfig,
		lexicons: Box<Lexicons>,
		finders: Box<PostalFinders>,
		byte_window: usize,
	},
}

/// The run's encoder, its label set, and the per-row targets.
pub struct RunEncoder {
	path: Path_,
	pub schema: LabelSchema,
	pub label_set: String,
	pub address_systems: AddressSystems,
	/// The grammar-family partition table, when `model.use_grammar_smear` is enabled.
	pub grammar_families: Option<GrammarFamilies>,
	/// The outcome readings, when the model has the outcome hint or head.
	pub outcomes: Option<OutcomeReadings>,
	/// Precomputed gold-span ceiling when `model.use_span_scorer` is enabled.
	span_max_span: Option<usize>,
	/// Cached BIO labels and segment types for precomputing gold span tensors on CPU.
	bio_labels: Vec<String>,
	span_segment_types: Vec<String>,
	/// The tokenizer's vocabulary size and pad id, or the char/byte-stem path's width and pad id.
	pub vocab_size: i64,
	pub pad_id: i64,
	pub unk_id: i64,
	/// The char vocabulary's size, 0 on the SentencePiece and byte-stem paths.
	pub char_vocab_size: i64,
	/// The byte window width (`data.byte_window`), 0 when `use_byte_stem` is off.
	pub byte_window: i64,
	/// The schema's conventions table in locale-head order.
	pub conventions: Vec<Vec<String>>,
	/// The schema's `stage3` BIO labels, which a checkpoint without `id2label` takes.
	pub stage3_labels: Vec<String>,
}

/// Builds precomputed `(starts, lens_minus_1, types, mask)` `[B, S]` Int64 tensors from CPU labels and attention mask.
fn precompute_gold_spans(
	labels: &[i64],
	attention_mask: &[i64],
	rows: usize,
	seq_len: usize,
	bio_labels: &[String],
	seg_types: &[String],
	max_span: usize,
) -> Result<(Tensor, Tensor, Tensor, Tensor)> {
	let total = rows * seq_len;
	let mut starts = vec![0i64; total];
	let mut lens = vec![0i64; total];
	let mut types = vec![0i64; total];
	let mut mask = vec![0i64; total];
	for b in 0..rows {
		let base = b * seq_len;
		let row_len = attention_mask[base..base + seq_len].iter().filter(|&&m| m != 0).count();
		if row_len == 0 {
			continue;
		}
		let (segs, representable) = gold_segments(
			&labels[base..base + row_len],
			bio_labels,
			seg_types,
			IGNORE_INDEX,
			max_span,
		)?;
		if representable && !segs.is_empty() {
			for (k, &(start, length, ty)) in segs.iter().enumerate() {
				if k < seq_len {
					starts[base + k] = start as i64;
					lens[base + k] = (length - 1) as i64;
					types[base + k] = ty as i64;
					mask[base + k] = 1;
				}
			}
		}
	}
	let (n, l) = (rows as i64, seq_len as i64);
	Ok((
		Tensor::from_slice(&starts).view([n, l]),
		Tensor::from_slice(&lens).view([n, l]),
		Tensor::from_slice(&types).view([n, l]),
		Tensor::from_slice(&mask).view([n, l]),
	))
}

impl RunEncoder {
	/// What a model spec reads from the label schema.
	pub fn defaults(&self) -> SchemaDefaults<'_> {
		SchemaDefaults {
			labels: &self.stage3_labels,
			conventions: &self.conventions,
		}
	}

	pub fn build(run: &RunConfig, files: &DataFiles) -> Result<Self> {
		let schema = read_label_schema(files)?;
		let conventions = schema.conventions_by_locale();
		let stage3_labels = schema.set("stage3")?.bio_labels.clone();
		let label_set = run.label_set()?;
		let bio_labels = schema.set(&label_set)?.bio_labels.clone();
		let span_segment_types = segment_types(&bio_labels);
		let address_systems = AddressSystems::load(&files.address_systems)?;
		let grammar_families = load_grammar_families(run, files)?;
		let outcomes = load_outcomes(run, files)?;
		let span_max_span = if run.model_bool_or("use_span_scorer", false)? {
			Some(run.model_i64_or("max_span", 8)?.max(1) as usize)
		} else {
			None
		};
		let use_byte_stem = run.model_bool_or("use_byte_stem", false)?;
		let char_mode = run.char_mode()?;
		if use_byte_stem && char_mode != "off" {
			return Err(fail!(
				"model.use_byte_stem=True is mutually exclusive with data.char_mode={char_mode:?}"
			));
		}
		if use_byte_stem {
			let byte_window = run.data_opt_i64("byte_window")?.unwrap_or(DEFAULT_BYTE_WINDOW as i64);
			if byte_window < 1 {
				return Err(fail!("data.byte_window must be positive, got {byte_window}"));
			}
			let anchor_mode = AnchorMode::parse(run.data_str("anchor_paint_mode")?.as_deref())?;
			let data_path = |key: &str| run.data_str(key).map(|value| value.map(PathBuf::from));
			let (anchor_lookup, gazetteer, country, street_type, locality_surface) = (
				data_path("anchor_lookup_path")?,
				data_path("gazetteer_lexicon_path")?,
				data_path("country_lexicon_path")?,
				data_path("street_type_lexicon_path")?,
				data_path("locality_surface_lexicon_path")?,
			);
			let route_features = run.data_bool("route_features")?;
			let EncoderResources { lexicons, finders, .. } = EncoderResources::load(&ResourcePaths {
				label_schema: &files.label_schema,
				label_set: &label_set,
				postal_artifact: &files.postal_artifact,
				postal_definition: &files.postal_definition,
				route_artifact: route_features.then_some(files.route_artifact.as_path()),
				route_definition: route_features.then_some(files.route_definition.as_path()),
				anchor_lookup: anchor_lookup.as_deref(),
				gazetteer: gazetteer.as_deref(),
				country: country.as_deref(),
				street_type: street_type.as_deref(),
				locality_surface: locality_surface.as_deref(),
			})?;
			let config = EncoderConfig {
				max_length: run
					.data_i64("max_length")?
					.ok_or_else(|| fail!("data.max_length is null"))? as usize,
				pad_id: 0,
				anchor_mode,
				gazetteer_choreography: run.data_bool("gazetteer_choreography")?,
				code_units: run.data_bool("code_unit_features")?,
				route_features,
			};
			let out = Self {
				path: Path_::ByteStem {
					config,
					lexicons: Box::new(lexicons),
					finders: Box::new(finders),
					byte_window: byte_window as usize,
				},
				schema,
				label_set,
				address_systems,
				grammar_families,
				outcomes,
				span_max_span,
				bio_labels,
				span_segment_types,
				vocab_size: BYTE_VOCAB_SIZE as i64,
				pad_id: BYTE_PAD_ID as i64,
				unk_id: 0,
				char_vocab_size: 0,
				byte_window,
				conventions,
				stage3_labels,
			};
			out.encoder_check()?;
			return Ok(out);
		}
		if char_mode != "off" {
			let configured: Vec<&str> = [
				"anchor_lookup_path",
				"gazetteer_lexicon_path",
				"country_lexicon_path",
				"street_type_lexicon_path",
				"locality_surface_lexicon_path",
			]
			.into_iter()
			.filter(|k| run.data_str(k).ok().flatten().is_some())
			.collect();
			if !configured.is_empty() {
				return Err(fail!(
					"data.char_mode is channel-free (channels re-align per-unit post-probe, v8 CJK plan): unset \
					 {configured:?}"
				));
			}
			let config = crate::config::sampler_config(run, files, &[])?
				.char
				.ok_or_else(|| fail!("char mode without a char config"))?;
			let set = schema.set(&label_set)?;
			let encoder = CharEncoder::with_label_set(&config, set, schema.ignore_index)?;
			let vocab: serde_json::Value = serde_json::from_str(&read(&config.vocab_path)?)?;
			let char_vocab_size = char_vocab_len(&vocab)?;
			return Ok(Self {
				path: Path_::Char(Box::new(encoder)),
				schema,
				label_set,
				address_systems,
				grammar_families,
				outcomes,
				span_max_span,
				bio_labels,
				span_segment_types,
				vocab_size: 2,
				pad_id: 0,
				unk_id: 1,
				char_vocab_size,
				byte_window: 0,
				conventions,
				stage3_labels,
			});
		}
		if label_set != "stage3" && label_set != "stage3-intl" {
			return Err(fail!(
				"data.label_set={label_set:?} is only supported with data.char_mode != 'off' or model.use_byte_stem=True"
			));
		}
		let tokenizer_dir = run
			.data_str("tokenizer_dir")?
			.ok_or_else(|| fail!("data.tokenizer_dir is empty"))?;
		let processor = mtf_channels::resources::read_processor(&Path::new(&tokenizer_dir).join("tokenizer.model"))?;
		let specials = processor.special_ids();
		let anchor_mode = AnchorMode::parse(run.data_str("anchor_paint_mode")?.as_deref())?;
		let data_path = |key: &str| run.data_str(key).map(|value| value.map(PathBuf::from));
		let (anchor_lookup, gazetteer, country, street_type, locality_surface) = (
			data_path("anchor_lookup_path")?,
			data_path("gazetteer_lexicon_path")?,
			data_path("country_lexicon_path")?,
			data_path("street_type_lexicon_path")?,
			data_path("locality_surface_lexicon_path")?,
		);
		let route_features = run.data_bool("route_features")?;
		let EncoderResources { lexicons, finders, .. } = EncoderResources::load(&ResourcePaths {
			label_schema: &files.label_schema,
			label_set: &label_set,
			postal_artifact: &files.postal_artifact,
			postal_definition: &files.postal_definition,
			route_artifact: route_features.then_some(files.route_artifact.as_path()),
			route_definition: route_features.then_some(files.route_definition.as_path()),
			anchor_lookup: anchor_lookup.as_deref(),
			gazetteer: gazetteer.as_deref(),
			country: country.as_deref(),
			street_type: street_type.as_deref(),
			locality_surface: locality_surface.as_deref(),
		})?;
		let config = EncoderConfig {
			max_length: run
				.data_i64("max_length")?
				.ok_or_else(|| fail!("data.max_length is null"))? as usize,
			pad_id: specials.pad,
			anchor_mode,
			gazetteer_choreography: run.data_bool("gazetteer_choreography")?,
			code_units: run.data_bool("code_unit_features")?,
			route_features,
		};
		let out = Self {
			vocab_size: processor.vocab_size() as i64,
			pad_id: specials.pad,
			unk_id: specials.unk,
			path: Path_::Pieces {
				processor: Box::new(processor),
				config,
				lexicons: Box::new(lexicons),
				finders: Box::new(finders),
			},
			schema,
			label_set,
			address_systems,
			grammar_families,
			outcomes,
			span_max_span,
			bio_labels,
			span_segment_types,
			char_vocab_size: 0,
			byte_window: 0,
			conventions,
			stage3_labels,
		};
		out.encoder_check()?;
		Ok(out)
	}

	fn encoder_check(&self) -> Result<()> {
		match &self.path {
			Path_::Pieces {
				config,
				lexicons,
				finders,
				..
			}
			| Path_::ByteStem {
				config,
				lexicons,
				finders,
				..
			} => {
				Encoder::new(config, lexicons, Some(finders.as_ref() as &dyn Finders))?;
			}
			Path_::Char(_) => {}
		}
		Ok(())
	}

	/// `verify_tokenizer_alignment` on the SentencePiece path; the char and byte-stem paths read no tokenizer.
	pub fn verify_tokenizer_alignment(&self, sampler: &mtf_sampler::SamplerConfig) -> Result<()> {
		match &self.path {
			Path_::Pieces { processor, .. } => {
				crate::alignment::verify_tokenizer_alignment(sampler, processor, crate::alignment::SAMPLE_SIZE)
			}
			Path_::Char(_) | Path_::ByteStem { .. } => Ok(()),
		}
	}

	/// The active tags for the sampler's coarse filter (`stage3` for v8; the configured label set for `stage3-intl`).
	pub fn active_tags(&self) -> Result<Vec<String>> {
		let set = if self.label_set == "stage3-intl" {
			"stage3-intl"
		} else {
			"stage3"
		};
		Ok(self.schema.set(set)?.tags.clone())
	}

	/// The run's BIO labels in output order.
	pub fn labels(&self) -> Result<Vec<String>> {
		Ok(self.schema.set(&self.label_set)?.bio_labels.clone())
	}

	/// One batch of sampled rows as tensors.
	pub fn encode(&self, rows: &[Row]) -> Result<TensorBatch> {
		let n = rows.len() as i64;
		let locale_ids: Vec<i64> = rows
			.iter()
			.map(|r| locale_id(&self.schema.locale_countries, r.country.as_deref()))
			.collect();
		let address_system_ids_vec: Vec<i64> = rows
			.iter()
			.map(|r| self.address_systems.id(r.country.as_deref(), &r.raw))
			.collect();
		let grammar_family_ids = self.grammar_families.as_ref().map(|gf| {
			let ids: Vec<i64> = address_system_ids_vec.iter().map(|&s| gf.family_of(s)).collect();
			Tensor::from_slice(&ids)
		});
		let (outcome_ids, outcome_soft_targets, outcome_soft_mask) = match &self.outcomes {
			Some(outcomes) if outcomes.has_soft_targets() => {
				let c = outcomes.head_classes.len();
				let mut ids = Vec::with_capacity(rows.len());
				let mut soft_flat = vec![0.0f32; rows.len() * c];
				let mut soft_mask = vec![0i64; rows.len()];
				for (i, r) in rows.iter().enumerate() {
					match outcomes.target(r)? {
						OutcomeTarget::Hard(cls) => ids.push(cls),
						OutcomeTarget::Soft(probs) => {
							ids.push(IGNORE_INDEX);
							soft_flat[i * c..(i + 1) * c].copy_from_slice(&probs);
							soft_mask[i] = 1;
						}
						OutcomeTarget::Ignore => ids.push(IGNORE_INDEX),
					}
				}
				(
					Tensor::from_slice(&ids),
					Some(Tensor::from_slice(&soft_flat).view([n, c as i64])),
					Some(Tensor::from_slice(&soft_mask)),
				)
			}
			Some(outcomes) => {
				let ids: Vec<i64> = rows.iter().map(|r| outcomes.id(r)).collect::<Result<_>>()?;
				(Tensor::from_slice(&ids), None, None)
			}
			None => (Tensor::from_slice(&vec![IGNORE_INDEX; rows.len()]), None, None),
		};
		let locale_ids = Tensor::from_slice(&locale_ids);
		let address_system_ids = Tensor::from_slice(&address_system_ids_vec);
		match &self.path {
			Path_::Pieces {
				processor,
				config,
				lexicons,
				finders,
			} => {
				let encoder = Encoder::new(config, lexicons, Some(finders.as_ref() as &dyn Finders))?;
				let batch = mtf_sampler::batch::encode_rows(&encoder, processor, rows)?;
				let l = batch.max_length as i64;
				let gold_spans = self
					.span_max_span
					.map(|max_span| {
						precompute_gold_spans(
							&batch.labels,
							&batch.attention_mask,
							rows.len(),
							batch.max_length,
							&self.bio_labels,
							&self.span_segment_types,
							max_span,
						)
					})
					.transpose()?;
				let (gold_span_starts, gold_span_lens, gold_span_types, gold_span_mask) = match gold_spans {
					Some((s, ln, t, m)) => (Some(s), Some(ln), Some(t), Some(m)),
					None => (None, None, None, None),
				};
				let channels = batch
					.channels
					.into_iter()
					.map(|c| {
						let dim = c.dim as i64;
						(
							c.name.to_owned(),
							Tensor::from_slice(&c.features).view([n, l, dim]),
							Tensor::from_slice(&c.confidence).view([n, l]),
						)
					})
					.collect();
				Ok(TensorBatch {
					input_ids: Tensor::from_slice(&batch.input_ids).view([n, l]),
					attention_mask: Tensor::from_slice(&batch.attention_mask).view([n, l]),
					labels: Tensor::from_slice(&batch.labels).view([n, l]),
					locale_ids,
					address_system_ids,
					outcome_ids,
					channels,
					char_ids: None,
					byte_ids: None,
					grammar_family_ids,
					outcome_soft_targets,
					outcome_soft_mask,
					gold_span_starts,
					gold_span_lens,
					gold_span_types,
					gold_span_mask,
				})
			}
			Path_::Char(encoder) => {
				let batch = encoder.encode_batch(rows)?;
				let (s, w) = (batch.max_units as i64, batch.max_unit_width as i64);
				let gold_spans = self
					.span_max_span
					.map(|max_span| {
						precompute_gold_spans(
							&batch.labels,
							&batch.attention_mask,
							rows.len(),
							batch.max_units,
							&self.bio_labels,
							&self.span_segment_types,
							max_span,
						)
					})
					.transpose()?;
				let (gold_span_starts, gold_span_lens, gold_span_types, gold_span_mask) = match gold_spans {
					Some((st, ln, t, m)) => (Some(st), Some(ln), Some(t), Some(m)),
					None => (None, None, None, None),
				};
				Ok(TensorBatch {
					input_ids: Tensor::zeros([n, s], (Kind::Int64, Device::Cpu)),
					attention_mask: Tensor::from_slice(&batch.attention_mask).view([n, s]),
					labels: Tensor::from_slice(&batch.labels).view([n, s]),
					locale_ids,
					address_system_ids,
					outcome_ids,
					channels: Vec::new(),
					char_ids: Some(Tensor::from_slice(&batch.char_ids).view([n, s, w])),
					byte_ids: None,
					grammar_family_ids,
					outcome_soft_targets,
					outcome_soft_mask,
					gold_span_starts,
					gold_span_lens,
					gold_span_types,
					gold_span_mask,
				})
			}
			Path_::ByteStem {
				config,
				lexicons,
				finders,
				byte_window,
			} => {
				let encoder = Encoder::new(config, lexicons, Some(finders.as_ref() as &dyn Finders))?;
				let packed = mtf_sampler::batch::encode_byte_stem_rows(&encoder, rows, *byte_window)?;
				let batch = packed.batch;
				let l = batch.max_length as i64;
				let w = packed.byte_window as i64;
				let gold_spans = self
					.span_max_span
					.map(|max_span| {
						precompute_gold_spans(
							&batch.labels,
							&batch.attention_mask,
							rows.len(),
							batch.max_length,
							&self.bio_labels,
							&self.span_segment_types,
							max_span,
						)
					})
					.transpose()?;
				let (gold_span_starts, gold_span_lens, gold_span_types, gold_span_mask) = match gold_spans {
					Some((st, ln, t, m)) => (Some(st), Some(ln), Some(t), Some(m)),
					None => (None, None, None, None),
				};
				let channels = batch
					.channels
					.into_iter()
					.map(|c| {
						let dim = c.dim as i64;
						(
							c.name.to_owned(),
							Tensor::from_slice(&c.features).view([n, l, dim]),
							Tensor::from_slice(&c.confidence).view([n, l]),
						)
					})
					.collect();
				let byte_ids_i64: Vec<i64> = packed.byte_ids.into_iter().map(i64::from).collect();
				Ok(TensorBatch {
					input_ids: Tensor::zeros([n, l], (Kind::Int64, Device::Cpu)),
					attention_mask: Tensor::from_slice(&batch.attention_mask).view([n, l]),
					labels: Tensor::from_slice(&batch.labels).view([n, l]),
					locale_ids,
					address_system_ids,
					outcome_ids,
					channels,
					char_ids: None,
					byte_ids: Some(Tensor::from_slice(&byte_ids_i64).view([n, l, w])),
					grammar_family_ids,
					outcome_soft_targets,
					outcome_soft_mask,
					gold_span_starts,
					gold_span_lens,
					gold_span_types,
					gold_span_mask,
				})
			}
		}
	}
}

/// The grammar-family partition table a model with `use_grammar_smear` reads: `data.grammar_families_path` relative to
/// the checkout when set, else `packages/trainer/data/grammar_families.json`.
fn load_grammar_families(run: &RunConfig, files: &DataFiles) -> Result<Option<GrammarFamilies>> {
	if !run.model_bool_or("use_grammar_smear", false)? {
		return Ok(None);
	}
	let path = match run.data_opt_str("grammar_families_path")? {
		Some(rel) => files.root.join(rel),
		None => files.grammar_families.clone(),
	};
	GrammarFamilies::load(&path).map(Some)
}

/// The outcome readings a model with `use_outcome_hint` or `use_outcome_head` reads: the repository's table and the
/// corpus's mask file, `data.outcome_masks_path` relative to the checkout.
fn load_outcomes(run: &RunConfig, files: &DataFiles) -> Result<Option<OutcomeReadings>> {
	let on = |key: &str| run.model.get(key).and_then(serde_json::Value::as_bool).unwrap_or(false);
	if !on("use_outcome_hint") && !on("use_outcome_head") {
		return Ok(None);
	}
	let masks = run
		.data
		.get("outcome_masks_path")
		.and_then(serde_json::Value::as_str)
		.filter(|s| !s.is_empty())
		.ok_or_else(|| fail!("model.use_outcome_hint and model.use_outcome_head need data.outcome_masks_path"))?;
	OutcomeReadings::load(&files.outcome_readings, &files.root.join(masks)).map(Some)
}

/// `len(load_char_vocab(path))`: the entry count of the `dict[str, int]`, `<pad>` and `<unk>` included.
fn char_vocab_len(vocab: &serde_json::Value) -> Result<i64> {
	vocab
		.as_object()
		.map(|o| o.len() as i64)
		.ok_or_else(|| fail!("the char vocabulary is not a dict[str, int]"))
}
