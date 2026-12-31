// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Thread-safe pure-Rust neural address parser over `MWN1` byte-stem weights.
//!
//! Executes the exact `v9.4.0` core neural pipeline:
//! 1. `normalize_input_case`
//! 2. `mtf_channels::byte_units::segment_byte_units`
//! 3. All 7 soft-feed channels (`anchor`, `gazetteer` with near-postcode suppression,
//!    `country`, `street_type`, `locality_surface`, `code_unit`, `route`)
//! 4. `locale_hint` and `outcome_hint`
//! 5. `neural_infer::forward::forward` int8 transformer pass
//! 6. Learned `crf-transitions.json` BIO Viterbi decoding
//! 7. Span assembly, boundary trimming, and flat component projection.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use mtf_channels::byte_units::{
    clamp_utf8_byte_len, segment_byte_units, units_to_pieces, ByteUnit,
};
use mtf_channels::code_units;
use mtf_channels::encoder::Finders;
use mtf_channels::finders::PostalFinders;
use mtf_channels::gazetteer::{self, Lexicon};
use mtf_channels::route;
use mtf_channels::Channel;
use neural_infer::format::{flags, ModelConfig, ParsedModel, NUM_CHANNELS};
use neural_infer::forward::forward;
use neural_infer::output_mask;
use neural_infer::scratch::{Scratchpad, BOUNDARY_PAD_ID, CASE_PAD_ID};
use serde::{Deserialize, Serialize};

use crate::anchor::RuntimeAnchorLookup;
use crate::artifacts::{
    ModelArtifacts, DEFAULT_POSTAL_ARTIFACT, DEFAULT_POSTAL_DEFINITION, DEFAULT_ROUTE_ARTIFACT,
    DEFAULT_ROUTE_DEFINITION,
};
use crate::error::{Error, Result};
use crate::lexicon::load_lexicon;
use crate::model_card::{
    confident_locale_country, LocaleCountry, ModelCard, OutcomeProbability, NO_LOCALE_HINT,
    NO_OUTCOME_HINT,
};
use crate::normalize::normalize_input_case;
use crate::spans::{
    emit_spans, project_flat_components, ComponentSpan, ParsedComponents, TokenTag,
};
use crate::viterbi::{softmax_prob, ViterbiGrammar};

/// 16-byte-aligned storage block matching `neural-infer`'s alignment guarantee.
#[repr(C, align(16))]
#[derive(Clone, Copy)]
struct Align16([u8; 16]);

struct AlignedModel {
    blocks: Vec<Align16>,
    byte_len: usize,
    model: ParsedModel,
}

impl AlignedModel {
    fn from_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.is_empty() {
            return Err(Error::ModelFormat("MWN1 buffer is empty".into()));
        }
        let count = bytes.len().div_ceil(16);
        let mut blocks = vec![Align16([0u8; 16]); count];
        // SAFETY: `blocks` has `count * 16 >= bytes.len()` contiguous bytes with no padding.
        unsafe {
            core::ptr::copy_nonoverlapping(
                bytes.as_ptr(),
                blocks.as_mut_ptr().cast::<u8>(),
                bytes.len(),
            );
        }
        // SAFETY: `blocks` stays owned by `Self` and is never mutated after construction.
        let aligned =
            unsafe { core::slice::from_raw_parts(blocks.as_ptr().cast::<u8>(), bytes.len()) };
        let model = ParsedModel::parse(aligned).map_err(Error::ModelFormat)?;
        Ok(Self {
            blocks,
            byte_len: bytes.len(),
            model,
        })
    }

    fn buf(&self) -> &[u8] {
        // SAFETY: `blocks.len() * 16 >= byte_len` and `Align16` has no padding.
        unsafe { core::slice::from_raw_parts(self.blocks.as_ptr().cast::<u8>(), self.byte_len) }
    }
}

/// Per-call parsing options.
#[derive(Debug, Clone)]
pub struct ParseOptions<'a> {
    /// Optional ISO 3166-1 alpha-2 country code (`"US"`, `"FR"`) or BCP-47 locale (`"en-US"`, `"ja-JP"`).
    pub locale: Option<&'a str>,
    /// Optional outcome hint (`"address"`, `"venue"`, `"natural.mountain"`, etc.).
    pub outcome_hint: Option<&'a str>,
    /// Whether to apply `normalize_input_case` before inference (default `true`).
    pub case_normalization: bool,
}

impl Default for ParseOptions<'_> {
    fn default() -> Self {
        Self {
            locale: None,
            outcome_hint: None,
            case_normalization: true,
        }
    }
}

/// Structured result returned by [`Parser::parse`] and [`Parser::parse_with_options`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParseOutput {
    /// Original caller input string.
    pub raw: String,
    /// Case-normalized string fed to the neural encoder (`raw` when unchanged).
    pub normalized_text: String,
    /// Flat libpostal-style component map (one winning value per [`crate::ComponentTag`]).
    pub components: ParsedComponents,
    /// All assembled, boundary-trimmed component spans in document order.
    pub spans: Vec<ComponentSpan>,
    /// Raw decoded token tags in byte-unit order.
    pub tokens: Vec<TokenTag>,
    /// Confident country prediction from the locale head (probability >= 0.8), if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locale_country: Option<LocaleCountry>,
    /// Outcome-head class distribution, when the loaded model carries an outcome head.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome_distribution: Option<Vec<OutcomeProbability>>,
}

/// Loaded resources held by [`Parser`].
pub struct Parser {
    aligned: AlignedModel,
    card: ModelCard,
    grammar: ViterbiGrammar,
    finders: PostalFinders,
    country_index: HashMap<String, u32>,
    anchor: Option<RuntimeAnchorLookup>,
    gazetteer: Option<Lexicon>,
    country: Option<Lexicon>,
    street_type: Option<Lexicon>,
    locality_surface: Option<Lexicon>,
    scratch_pool: Mutex<Vec<Scratchpad>>,
}

// SAFETY: Every field in `Parser` is immutable after construction except `scratch_pool`
// (guarded by `Mutex`) and `PostalFinders`'s internal acceptance cache (guarded by `Mutex`).
unsafe impl Send for Parser {}
unsafe impl Sync for Parser {}

fn load_finders(artifacts: &ModelArtifacts) -> Result<PostalFinders> {
    let postal_bytes;
    let postal_slice: &[u8] = match &artifacts.postal_artifact_path {
        Some(path) => {
            postal_bytes = std::fs::read(path).map_err(|source| Error::Io {
                path: path.clone(),
                source,
            })?;
            &postal_bytes
        }
        None => DEFAULT_POSTAL_ARTIFACT,
    };
    let postal_def_owned;
    let postal_def: &str = match &artifacts.postal_definition_path {
        Some(path) => {
            postal_def_owned = std::fs::read_to_string(path).map_err(|source| Error::Io {
                path: path.clone(),
                source,
            })?;
            &postal_def_owned
        }
        None => DEFAULT_POSTAL_DEFINITION,
    };
    let postal_art_name = artifacts
        .postal_artifact_path
        .as_ref()
        .map_or("bundled:postal.rca1".to_string(), |p| {
            p.display().to_string()
        });
    let postal_def_name = artifacts
        .postal_definition_path
        .as_ref()
        .map_or("bundled:postal.definition.json".to_string(), |p| {
            p.display().to_string()
        });

    let finders =
        PostalFinders::load(postal_slice, &postal_art_name, postal_def, &postal_def_name)?;

    let route_bytes;
    let route_slice: &[u8] = match &artifacts.route_artifact_path {
        Some(path) => {
            route_bytes = std::fs::read(path).map_err(|source| Error::Io {
                path: path.clone(),
                source,
            })?;
            &route_bytes
        }
        None => DEFAULT_ROUTE_ARTIFACT,
    };
    let route_def_owned;
    let route_def: &str = match &artifacts.route_definition_path {
        Some(path) => {
            route_def_owned = std::fs::read_to_string(path).map_err(|source| Error::Io {
                path: path.clone(),
                source,
            })?;
            &route_def_owned
        }
        None => DEFAULT_ROUTE_DEFINITION,
    };
    let route_art_name = artifacts
        .route_artifact_path
        .as_ref()
        .map_or("bundled:route.rca1".to_string(), |p| {
            p.display().to_string()
        });
    let route_def_name = artifacts
        .route_definition_path
        .as_ref()
        .map_or("bundled:route.definition.json".to_string(), |p| {
            p.display().to_string()
        });

    Ok(finders.with_route(route_slice, &route_art_name, route_def, &route_def_name)?)
}

impl Parser {
    /// Loads a parser from an explicit weights directory (`model.mwn1`, `model-card.json`,
    /// `crf-transitions.json`, and runtime channel lexicons/postcodes).
    pub fn from_dir(dir: impl AsRef<Path>) -> Result<Self> {
        let artifacts = ModelArtifacts::from_dir(dir)?;
        Self::from_artifacts(&artifacts)
    }

    /// Loads a parser from `$MAILWOMAN_DATA_ROOT/weights/<locale>` (defaulting `locale` to `"en-us"`).
    pub fn from_data_root(locale: Option<&str>) -> Result<Self> {
        let artifacts = ModelArtifacts::from_data_root(locale)?;
        Self::from_artifacts(&artifacts)
    }

    /// Loads a parser from explicitly resolved [`ModelArtifacts`].
    pub fn from_artifacts(artifacts: &ModelArtifacts) -> Result<Self> {
        let model_bytes = std::fs::read(&artifacts.model_path).map_err(|source| Error::Io {
            path: artifacts.model_path.clone(),
            source,
        })?;
        let card_text =
            std::fs::read_to_string(&artifacts.model_card_path).map_err(|source| Error::Io {
                path: artifacts.model_card_path.clone(),
                source,
            })?;
        let card =
            ModelCard::from_json(&card_text, &artifacts.model_card_path.display().to_string())?;

        let crf_json = match &artifacts.crf_transitions_path {
            Some(path) => Some((
                std::fs::read_to_string(path).map_err(|source| Error::Io {
                    path: path.clone(),
                    source,
                })?,
                path.display().to_string(),
            )),
            None => None,
        };

        let anchor = artifacts
            .anchor_lookup_path
            .as_deref()
            .map(RuntimeAnchorLookup::from_path)
            .transpose()?;
        let gazetteer = artifacts
            .gazetteer_lexicon_path
            .as_deref()
            .map(load_lexicon)
            .transpose()?;
        let country = artifacts
            .country_lexicon_path
            .as_deref()
            .map(load_lexicon)
            .transpose()?;
        let street_type = artifacts
            .street_type_lexicon_path
            .as_deref()
            .map(load_lexicon)
            .transpose()?;
        let locality_surface = artifacts
            .locality_surface_lexicon_path
            .as_deref()
            .map(load_lexicon)
            .transpose()?;

        let finders = load_finders(artifacts)?;

        Self::from_components(
            &model_bytes,
            card,
            crf_json
                .as_ref()
                .map(|(json, src)| (json.as_str(), src.as_str())),
            finders,
            anchor,
            gazetteer,
            country,
            street_type,
            locality_surface,
        )
    }

    /// Builds a parser directly from in-memory `MWN1` bytes, `model-card.json` text, and optional
    /// `crf-transitions.json` text (with no external lexicons). Primarily useful for testing.
    pub fn from_in_memory(
        mwn1_bytes: &[u8],
        model_card_json: &str,
        crf_transitions_json: Option<&str>,
    ) -> Result<Self> {
        let card = ModelCard::from_json(model_card_json, "in-memory:model-card.json")?;
        let finders = PostalFinders::load(
            DEFAULT_POSTAL_ARTIFACT,
            "bundled:postal.rca1",
            DEFAULT_POSTAL_DEFINITION,
            "bundled:postal.definition.json",
        )?
        .with_route(
            DEFAULT_ROUTE_ARTIFACT,
            "bundled:route.rca1",
            DEFAULT_ROUTE_DEFINITION,
            "bundled:route.definition.json",
        )?;
        Self::from_components(
            mwn1_bytes,
            card,
            crf_transitions_json.map(|j| (j, "in-memory:crf-transitions.json")),
            finders,
            None,
            None,
            None,
            None,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn from_components(
        model_bytes: &[u8],
        card: ModelCard,
        crf_json: Option<(&str, &str)>,
        finders: PostalFinders,
        anchor: Option<RuntimeAnchorLookup>,
        gazetteer: Option<Lexicon>,
        country: Option<Lexicon>,
        street_type: Option<Lexicon>,
        locality_surface: Option<Lexicon>,
    ) -> Result<Self> {
        let aligned = AlignedModel::from_bytes(model_bytes)?;
        let cfg = &aligned.model.config;
        if cfg.num_labels == 0 || aligned.model.classifier_w.is_none() {
            return Err(Error::ModelCard(
                "MWN1 model has no BIO classifier head".into(),
            ));
        }
        if cfg.num_labels > card.labels.len() {
            return Err(Error::ModelCard(format!(
                "MWN1 emits {} labels but model-card.json lists only {}",
                cfg.num_labels,
                card.labels.len()
            )));
        }
        if let Some(systems) = &card.address_systems {
            if let Some(count) = systems.count {
                if cfg.has_flag(flags::ADDRESS_SYSTEM_HEAD)
                    && cfg.num_address_systems > 0
                    && cfg.num_address_systems != count
                {
                    return Err(Error::ModelCard(format!(
						"model-card.json declares {count} address systems, but MWN1 address_system head has {}",
						cfg.num_address_systems
					)));
                }
            }
        }

        let grammar = match crf_json {
            Some((json, src)) => ViterbiGrammar::from_json(&card.labels, json, src)?,
            None => ViterbiGrammar::new(&card.labels, None)?,
        };

        let country_index: HashMap<String, u32> = finders
            .country_codes()
            .iter()
            .enumerate()
            .map(|(idx, code)| (code.clone(), idx as u32))
            .collect();

        let initial_scratch = Scratchpad::new(cfg);

        Ok(Self {
            aligned,
            card,
            grammar,
            finders,
            country_index,
            anchor,
            gazetteer,
            country,
            street_type,
            locality_surface,
            scratch_pool: Mutex::new(vec![initial_scratch]),
        })
    }

    /// Model version string from `model-card.json`, if present.
    pub fn model_version(&self) -> Option<&str> {
        self.card.version.as_deref()
    }

    /// Label vocabulary in emission order.
    pub fn labels(&self) -> &[String] {
        &self.card.labels
    }

    /// Parses `input` with an optional locale/country hint (`"US"`, `"en-US"`, `"ja-JP"`, etc.).
    pub fn parse(&self, input: &str, locale: Option<&str>) -> Result<ParseOutput> {
        self.parse_with_options(
            input,
            &ParseOptions {
                locale,
                ..Default::default()
            },
        )
    }

    /// Parses `input` with full [`ParseOptions`].
    pub fn parse_with_options(
        &self,
        input: &str,
        options: &ParseOptions<'_>,
    ) -> Result<ParseOutput> {
        if input.is_empty() {
            return Ok(ParseOutput {
                raw: String::new(),
                normalized_text: String::new(),
                components: ParsedComponents::default(),
                spans: Vec::new(),
                tokens: Vec::new(),
                locale_country: None,
                outcome_distribution: None,
            });
        }

        let normalized_text = if options.case_normalization {
            normalize_input_case(input)
        } else {
            input.to_string()
        };

        let cfg = &self.aligned.model.config;
        let seq_cap = self.card.max_length.min(cfg.max_seq_len);
        let mut units = segment_byte_units(&normalized_text);
        units.truncate(seq_cap);

        if units.is_empty() {
            return Ok(ParseOutput {
                raw: input.to_string(),
                normalized_text,
                components: ParsedComponents::default(),
                spans: Vec::new(),
                tokens: Vec::new(),
                locale_country: None,
                outcome_distribution: None,
            });
        }

        let seq_len = units.len();
        let pieces = units_to_pieces(&units);
        let chars: Vec<char> = normalized_text.chars().collect();
        let piece_ranges = code_units::piece_ranges(&pieces);

        // Map Unicode scalar offsets from `ByteUnit` back to UTF-8 byte offsets into `normalized_text`.
        let mut char_to_byte: Vec<usize> = Vec::with_capacity(chars.len() + 1);
        for (byte_idx, _) in normalized_text.char_indices() {
            char_to_byte.push(byte_idx);
        }
        char_to_byte.push(normalized_text.len());

        // Build all 7 soft-feed channels matching `v9.4.0` (`CHANNEL_NAMES` order):
        // 0: anchor, 1: gazetteer, 2: country, 3: street_type, 4: locality_surface, 5: code_unit, 6: route.
        let anchor_ch: Option<Channel> = match &self.anchor {
            Some(lookup) if cfg.channel_dims[0] > 0 => {
                let candidates = self.finders.postcode_spans(&normalized_text)?;
                Some(lookup.paint(
                    &chars,
                    &candidates,
                    self.finders.country_codes(),
                    &self.country_index,
                    &pieces,
                    cfg.channel_dims[0],
                )?)
            }
            _ => None,
        };

        let gazetteer_ch: Option<Channel> = self.gazetteer.as_ref().map(|lex| {
            let mut ch = gazetteer::paint(&chars, &pieces, lex);
            if self.card.requires.suppress_gazetteer_near_postcode {
                if let Some(anchor) = &anchor_ch {
                    gazetteer::suppress_near_postcode(&mut ch, &anchor.confidence, 1);
                }
            }
            ch
        });

        let country_ch: Option<Channel> = self
            .country
            .as_ref()
            .map(|lex| gazetteer::country(&chars, &pieces, lex));

        let street_type_ch: Option<Channel> = self
            .street_type
            .as_ref()
            .map(|lex| gazetteer::paint(&chars, &pieces, lex));

        let locality_surface_ch: Option<Channel> = self
            .locality_surface
            .as_ref()
            .map(|lex| gazetteer::paint(&chars, &pieces, lex));

        let code_unit_ch: Option<Channel> = if self.card.requires.code_unit_required {
            let cu = self.finders.code_units(&chars)?;
            Some(code_units::channel(&chars, &piece_ranges, &cu))
        } else {
            None
        };

        let route_ch: Option<Channel> = if self.card.requires.route_required {
            let spans = self.finders.route_spans(&normalized_text)?;
            Some(route::channel(&piece_ranges, &spans))
        } else {
            None
        };

        let channels: [Option<&Channel>; NUM_CHANNELS] = [
            anchor_ch.as_ref(),
            gazetteer_ch.as_ref(),
            country_ch.as_ref(),
            street_type_ch.as_ref(),
            locality_surface_ch.as_ref(),
            code_unit_ch.as_ref(),
            route_ch.as_ref(),
        ];

        let locale_hint = match &self.card.address_systems {
            Some(table) => table.locale_hint_id(options.locale, &normalized_text),
            None => NO_LOCALE_HINT,
        };
        let outcome_hint = match &self.card.outcomes {
            Some(table) => table.outcome_hint_id(options.outcome_hint),
            None => NO_OUTCOME_HINT,
        };
        let out_mask = output_mask::LOCALE
            | if self.card.outcomes.is_some() {
                output_mask::OUTCOME
            } else {
                0
            };

        // Acquire a reusable scratchpad from the pool and run the forward pass.
        let mut scratch = self.acquire_scratch();
        let channel_mask = match stage_inputs_into_scratch(
            cfg,
            &normalized_text,
            &char_to_byte,
            &units,
            &channels,
            &mut scratch,
        ) {
            Ok(mask) => mask,
            Err(err) => {
                self.release_scratch(scratch);
                return Err(err);
            }
        };

        let infer_res = forward(
            &self.aligned.model,
            self.aligned.buf(),
            &mut scratch,
            seq_len,
            channel_mask,
            locale_hint,
            outcome_hint,
            out_mask,
        );
        if let Err(err) = infer_res {
            self.release_scratch(scratch);
            return Err(Error::Inference(err));
        }

        let num_labels = cfg.num_labels;
        let logits = scratch.logits[..seq_len * num_labels].to_vec();
        let locale_logits = if cfg.has_flag(flags::LOCALE_HEAD) && cfg.num_locales > 0 {
            Some(scratch.locale_logits[..cfg.num_locales].to_vec())
        } else {
            None
        };
        let outcome_logits = if cfg.has_flag(flags::OUTCOME_HEAD)
            && cfg.num_outcomes > 0
            && self.card.outcomes.is_some()
        {
            Some(scratch.outcome_logits[..cfg.num_outcomes].to_vec())
        } else {
            None
        };
        self.release_scratch(scratch);

        let (path, _score) = self.grammar.decode(&logits, seq_len)?;

        let mut tokens = Vec::with_capacity(seq_len);
        for (i, unit) in units.iter().enumerate() {
            let label_idx = path[i];
            let label = self
                .card
                .labels
                .get(label_idx)
                .cloned()
                .unwrap_or_else(|| "O".to_string());
            let row = &logits[i * num_labels..(i + 1) * num_labels];
            let confidence = softmax_prob(row, label_idx);
            let start = char_to_byte[unit.begin];
            let end = char_to_byte[unit.end];
            tokens.push(TokenTag {
                text: normalized_text[start..end].to_string(),
                label,
                start,
                end,
                char_start: unit.begin,
                char_end: unit.end,
                confidence,
            });
        }

        let spans = emit_spans(&normalized_text, &tokens);
        let components = project_flat_components(&spans);
        let locale_country = confident_locale_country(locale_logits.as_deref());
        let outcome_distribution = match (&self.card.outcomes, outcome_logits.as_deref()) {
            (Some(table), Some(ol)) => Some(table.distribution(ol)?),
            _ => None,
        };

        Ok(ParseOutput {
            raw: input.to_string(),
            normalized_text,
            components,
            spans,
            tokens,
            locale_country,
            outcome_distribution,
        })
    }

    fn acquire_scratch(&self) -> Scratchpad {
        self.scratch_pool
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop()
            .unwrap_or_else(|| Scratchpad::new(&self.aligned.model.config))
    }

    fn release_scratch(&self, scratch: Scratchpad) {
        self.scratch_pool
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(scratch);
    }
}

/// Stages byte IDs, v14 case/boundary IDs, attention mask, and active soft channels into `scratch`.
///
/// Pre-v14 graphs (`CASE_EMBEDDINGS` unset) receive raw UTF-8 case bytes from `normalized_text`.
/// v14 graphs (`CASE_EMBEDDINGS` set) receive lowercased `unit.bytes` plus `case_ids` and `boundary_ids`.
/// Returns an error if any supplied soft channel's width disagrees with `cfg.channel_dims[c]`.
fn stage_inputs_into_scratch(
    cfg: &ModelConfig,
    normalized_text: &str,
    char_to_byte: &[usize],
    units: &[ByteUnit],
    channels: &[Option<&Channel>; NUM_CHANNELS],
    scratch: &mut Scratchpad,
) -> Result<u32> {
    let seq_len = units.len();
    let byte_window = cfg.byte_window;
    let pad_id = cfg.byte_pad_id as u16;
    let use_lowercase_bytes = cfg.has_flag(flags::CASE_EMBEDDINGS);

    scratch.byte_ids[..seq_len * byte_window].fill(pad_id);
    for (u, unit) in units.iter().enumerate() {
        let src_bytes = if use_lowercase_bytes {
            unit.bytes.as_slice()
        } else {
            let start = char_to_byte[unit.begin];
            let end = char_to_byte[unit.end];
            &normalized_text.as_bytes()[start..end]
        };
        let width = clamp_utf8_byte_len(src_bytes, byte_window);
        let base = u * byte_window;
        for (b, &byte) in src_bytes.iter().take(width).enumerate() {
            scratch.byte_ids[base + b] = u16::from(byte);
        }
    }

    scratch.attn_mask[..seq_len].fill(1);
    if seq_len < scratch.attn_mask.len() {
        scratch.attn_mask[seq_len..].fill(0);
    }

    if !scratch.case_ids.is_empty() {
        scratch.case_ids.fill(CASE_PAD_ID);
        for (u, unit) in units.iter().enumerate() {
            scratch.case_ids[u] = unit.case_shape.id() as u8;
        }
    }

    if !scratch.boundary_ids.is_empty() {
        scratch.boundary_ids.fill(BOUNDARY_PAD_ID);
        for (u, unit) in units.iter().enumerate() {
            scratch.boundary_ids[u] = unit.boundary_id() as u8;
        }
    }

    let mut channel_mask = 0u32;
    for (c, maybe_ch) in channels.iter().enumerate() {
        let dim = cfg.channel_dims[c];
        let Some(ch) = maybe_ch else {
            continue;
        };
        if dim == 0 {
            continue;
        }
        if ch.dim != dim {
            return Err(Error::Inference(format!(
                "channel {c} feature width mismatch: supplied {}, model expects {dim}",
                ch.dim
            )));
        }
        let has_active = ch.confidence.iter().take(seq_len).any(|&conf| conf != 0.0);
        if !has_active {
            continue;
        }
        let feat_dst = &mut scratch.channel_features[c][..seq_len * dim];
        for (dst, &src) in feat_dst.iter_mut().zip(ch.features.iter()) {
            *dst = src as f32;
        }
        let conf_dst = &mut scratch.channel_confidence[c][..seq_len];
        for (dst, &src) in conf_dst.iter_mut().zip(ch.confidence.iter()) {
            *dst = src as f32;
        }
        channel_mask |= 1u32 << c;
    }

    Ok(channel_mask)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mtf_channels::byte_units::{pack_boundary_id, CaseShape, UnitBoundary};

    fn test_config(model_flags: u32, anchor_dim: usize) -> ModelConfig {
        let mut channel_dims = [0usize; NUM_CHANNELS];
        channel_dims[0] = anchor_dim;
        ModelConfig {
            flags: model_flags,
            hidden_size: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate_size: 32,
            max_seq_len: 16,
            byte_vocab_size: 257,
            byte_embed_dim: 8,
            byte_window: 32,
            byte_pad_id: 256,
            num_byte_convs: 2,
            byte_conv_kernels: [1, 3, 0, 0, 0, 0, 0, 0],
            byte_conv_out_channels: [8, 8, 0, 0, 0, 0, 0, 0],
            channel_dims,
            country_ambiguous_scale: 0.5,
            rel_pos_max_dist: 0,
            grammar_layer: 0,
            smear_start_layer: 0,
            num_grammar_families: 0,
            smear_rank: 0,
            num_address_systems: 0,
            num_locales: 0,
            num_outcomes: 0,
            num_outcome_hints: 0,
            num_labels: 5,
            span_dim: 0,
            max_span: 0,
            span_types: 0,
            layer_norm_eps: 1e-5,
            embedding_dim: 0,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            environment_dim: 0,
        }
    }

    fn char_to_byte_map(text: &str) -> Vec<usize> {
        let mut map: Vec<usize> = text.char_indices().map(|(idx, _)| idx).collect();
        map.push(text.len());
        map
    }

    #[test]
    fn pre_v14_preserves_raw_utf8_case_bytes_in_scratch() {
        let cfg = test_config(0, 11);
        let mut scratch = Scratchpad::new(&cfg);
        let text = "1600 Main St";
        let units = segment_byte_units(text);
        let c2b = char_to_byte_map(text);
        let empty: [Option<&Channel>; NUM_CHANNELS] = [None; NUM_CHANNELS];

        stage_inputs_into_scratch(&cfg, text, &c2b, &units, &empty, &mut scratch).unwrap();

        // Unit 1 is "Main" -> uppercase 'M' (0x4D), NOT lowercased 'm' (0x6D).
        assert_eq!(scratch.byte_ids[cfg.byte_window], u16::from(b'M'));
        // Unit 2 is "St" -> uppercase 'S' (0x53), NOT lowercased 's' (0x73).
        assert_eq!(scratch.byte_ids[2 * cfg.byte_window], u16::from(b'S'));
        assert!(scratch.case_ids.is_empty());
        assert!(scratch.boundary_ids.is_empty());
    }

    #[test]
    fn v14_stages_lowercased_bytes_plus_case_and_boundary_ids() {
        let cfg = test_config(flags::CASE_EMBEDDINGS | flags::BOUNDARY_EMBEDDINGS, 36);
        let mut scratch = Scratchpad::new(&cfg);
        let text = "1600 Main St\nBerlin";
        let units = segment_byte_units(text);
        let c2b = char_to_byte_map(text);
        let empty: [Option<&Channel>; NUM_CHANNELS] = [None; NUM_CHANNELS];

        stage_inputs_into_scratch(&cfg, text, &c2b, &units, &empty, &mut scratch).unwrap();

        // Lowercased bytes for v14 when CASE_EMBEDDINGS is set.
        assert_eq!(scratch.byte_ids[cfg.byte_window], u16::from(b'm'));
        assert_eq!(scratch.byte_ids[2 * cfg.byte_window], u16::from(b's'));

        // Non-pad case_ids populated for real units, pad ID for unused slots.
        assert_eq!(scratch.case_ids[0], CaseShape::Caseless.id() as u8);
        assert_eq!(scratch.case_ids[1], CaseShape::Title.id() as u8);
        assert_eq!(scratch.case_ids[2], CaseShape::Title.id() as u8);
        assert_eq!(scratch.case_ids[3], CaseShape::Title.id() as u8);
        assert_eq!(scratch.case_ids[4], CASE_PAD_ID);

        // Non-pad boundary_ids populated including Newline boundary between "St" and "Berlin".
        assert_eq!(
            scratch.boundary_ids[2],
            pack_boundary_id(UnitBoundary::Space, UnitBoundary::Newline) as u8
        );
        assert_eq!(
            scratch.boundary_ids[3],
            pack_boundary_id(UnitBoundary::Newline, UnitBoundary::Edge) as u8
        );
        assert_eq!(scratch.boundary_ids[4], BOUNDARY_PAD_ID);
    }

    #[test]
    fn channel_dimension_mismatch_returns_error_instead_of_silently_dropping() {
        let cfg = test_config(0, 11);
        let mut scratch = Scratchpad::new(&cfg);
        let text = "20500";
        let units = segment_byte_units(text);
        let c2b = char_to_byte_map(text);
        let wrong_anchor = Channel::zeros(36, units.len());
        let mut channels: [Option<&Channel>; NUM_CHANNELS] = [None; NUM_CHANNELS];
        channels[0] = Some(&wrong_anchor);

        let err = stage_inputs_into_scratch(&cfg, text, &c2b, &units, &channels, &mut scratch)
            .unwrap_err();
        assert!(err.to_string().contains("feature width mismatch"));
    }
}
