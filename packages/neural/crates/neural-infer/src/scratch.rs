// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Single pre-allocated activation scratchpad and I/O staging buffers reused across
//! forward passes so inference performs zero heap allocations per request.

use crate::format::{flags, ModelConfig, NUM_CHANNELS};

/// Sentinel padding id for unused sequence slots in `case_ids`.
pub const CASE_PAD_ID: u8 = 5;

/// Sentinel padding id for unused sequence slots in `boundary_ids`.
pub const BOUNDARY_PAD_ID: u8 = 16;

/// Reusable scratchpad and input/output staging buffers sized once at model load.
pub struct Scratchpad {
    // Input staging buffers (populated directly by host JS or native caller).
    pub byte_ids: Vec<u16>,
    pub case_ids: Vec<u8>,
    pub boundary_ids: Vec<u8>,
    pub attn_mask: Vec<u8>,
    pub channel_features: [Vec<f32>; NUM_CHANNELS],
    pub channel_confidence: [Vec<f32>; NUM_CHANNELS],

    // Reusable activation buffers.
    pub h: Vec<f32>,
    pub h_norm: Vec<f32>,
    pub wide_buf: Vec<f32>,
    pub aux_buf: Vec<f32>,
    pub q_head: Vec<f32>,
    pub k_head: Vec<f32>,
    pub v_head: Vec<f32>,
    pub attn_scores: Vec<f32>,
    pub q_i16: Vec<i16>,
    pub byte_emb_i16: Vec<i16>,
    pub pooled: Vec<f32>,
    pub pooled_q_i16: Vec<i16>,
    pub film_buf: Vec<f32>,
    pub grammar_probs: Vec<f32>,
    pub grammar_q_i16: Vec<i16>,
    pub smear_w: Vec<f32>,
    pub smear_h_down: Vec<f32>,
    pub outcome_scores: Vec<f32>,
    pub span_starts: Vec<f32>,
    pub span_ends: Vec<f32>,

    // Output buffers (read by host JS or native caller after `mw_infer` / `mw_embed`).
    pub logits: Vec<f32>,
    pub locale_logits: Vec<f32>,
    pub address_system_logits: Vec<f32>,
    pub outcome_logits: Vec<f32>,
    pub grammar_logits: Vec<f32>,
    pub span_scores: Vec<f32>,
    pub embedding: Vec<f32>,
    pub corruption_logits: Vec<f32>,
    pub environment_preds: Vec<f32>,
}

impl Scratchpad {
    /// Allocates every staging, scratch, and output buffer once for `config`.
    pub fn new(config: &ModelConfig) -> Self {
        let s = config.max_seq_len;
        let h = config.hidden_size;
        let inter = config.intermediate_size;
        let head_dim = config.head_dim();
        let stem_w = config.stem_concat_width();

        let mut channel_features: [Vec<f32>; NUM_CHANNELS] = Default::default();
        let mut channel_confidence: [Vec<f32>; NUM_CHANNELS] = Default::default();
        let mut max_ch_dim = 0usize;
        for c in 0..NUM_CHANNELS {
            let d = config.channel_dims[c];
            if d > 0 {
                channel_features[c] = vec![0.0; s * d];
                channel_confidence[c] = vec![0.0; s];
                if d > max_ch_dim {
                    max_ch_dim = d;
                }
            }
        }

        let span_flat = if config.has_flag(flags::SPAN_SCORER) {
            s * config.max_span * config.span_dim
        } else {
            0
        };
        let corruption_bottleneck_flat = if config.has_corruption_head() {
            s * config.corruption_bottleneck_dim
        } else {
            0
        };
        let has_smear = config.has_flag(flags::GRAMMAR_SMEAR);
        let g = if has_smear {
            config.num_grammar_families
        } else {
            0
        };
        let r = if has_smear { config.smear_rank } else { 0 };
        let env_in = if config.has_flag(flags::ENVIRONMENT_HEAD) && config.environment_dim > 0 {
            h + g
        } else {
            0
        };

        let wide_len = (s * (3 * h)).max(s * inter).max(span_flat);
        let aux_len = (s * h)
            .max(s * stem_w)
            .max(s * max_ch_dim)
            .max(corruption_bottleneck_flat)
            .max(env_in);
        let q_i16_len = (s * h)
            .max(s * inter)
            .max(s * stem_w)
            .max(s * max_ch_dim)
            .max(span_flat)
            .max(corruption_bottleneck_flat)
            .max(env_in);

        let has_span = config.has_flag(flags::SPAN_SCORER);
        let span_sd = if has_span { s * config.span_dim } else { 0 };
        let span_out = if has_span {
            s * config.max_span * config.span_types
        } else {
            0
        };

        let case_len = if config.has_flag(flags::CASE_EMBEDDINGS) {
            s
        } else {
            0
        };
        let boundary_len = if config.has_flag(flags::BOUNDARY_EMBEDDINGS) {
            s
        } else {
            0
        };

        Self {
            byte_ids: vec![config.byte_pad_id as u16; s * config.byte_window],
            case_ids: vec![CASE_PAD_ID; case_len],
            boundary_ids: vec![BOUNDARY_PAD_ID; boundary_len],
            attn_mask: vec![0u8; s],
            channel_features,
            channel_confidence,

            h: vec![0.0; s * h],
            h_norm: vec![0.0; s * h],
            wide_buf: vec![0.0; wide_len],
            aux_buf: vec![0.0; aux_len],
            q_head: vec![0.0; s * head_dim],
            k_head: vec![0.0; s * head_dim],
            v_head: vec![0.0; s * head_dim],
            attn_scores: vec![0.0; s * s],
            q_i16: vec![0i16; q_i16_len],
            byte_emb_i16: vec![0i16; config.byte_window * config.byte_embed_dim],
            pooled: vec![0.0; h],
            pooled_q_i16: vec![0i16; h],
            film_buf: vec![0.0; 2 * h],
            grammar_probs: vec![0.0; g],
            grammar_q_i16: vec![0i16; g],
            smear_w: vec![0.0; h * r],
            smear_h_down: vec![0.0; s * r],
            outcome_scores: vec![0.0; s],
            span_starts: vec![0.0; span_sd],
            span_ends: vec![0.0; span_sd],

            logits: vec![0.0; s * config.num_labels],
            locale_logits: vec![
                0.0;
                if config.has_flag(flags::LOCALE_HEAD) {
                    config.num_locales
                } else {
                    0
                }
            ],
            address_system_logits: vec![
                0.0;
                if config.has_flag(flags::ADDRESS_SYSTEM_HEAD) {
                    config.num_address_systems
                } else {
                    0
                }
            ],
            outcome_logits: vec![
                0.0;
                if config.has_flag(flags::OUTCOME_HEAD) {
                    config.num_outcomes
                } else {
                    0
                }
            ],
            grammar_logits: vec![0.0; g],
            span_scores: vec![0.0; span_out],
            embedding: vec![0.0; config.effective_embedding_dim()],
            corruption_logits: vec![
                0.0;
                if config.has_corruption_head() {
                    s * config.num_corruption_classes
                } else {
                    0
                }
            ],
            environment_preds: vec![0.0; config.environment_dim],
        }
    }

    /// Total bytes owned by this scratchpad and its I/O staging buffers.
    pub fn total_bytes(&self) -> usize {
        let mut total = self.byte_ids.len() * 2
            + self.case_ids.len()
            + self.boundary_ids.len()
            + self.attn_mask.len();
        for c in 0..NUM_CHANNELS {
            total += self.channel_features[c].len() * 4 + self.channel_confidence[c].len() * 4;
        }
        total += (self.h.len()
            + self.h_norm.len()
            + self.wide_buf.len()
            + self.aux_buf.len()
            + self.q_head.len()
            + self.k_head.len()
            + self.v_head.len()
            + self.attn_scores.len()
            + self.pooled.len()
            + self.film_buf.len()
            + self.grammar_probs.len()
            + self.smear_w.len()
            + self.smear_h_down.len()
            + self.outcome_scores.len()
            + self.span_starts.len()
            + self.span_ends.len()
            + self.logits.len()
            + self.locale_logits.len()
            + self.address_system_logits.len()
            + self.outcome_logits.len()
            + self.grammar_logits.len()
            + self.span_scores.len()
            + self.embedding.len()
            + self.corruption_logits.len()
            + self.environment_preds.len())
            * 4;
        total += (self.q_i16.len()
            + self.byte_emb_i16.len()
            + self.pooled_q_i16.len()
            + self.grammar_q_i16.len())
            * 2;
        total
    }
}
