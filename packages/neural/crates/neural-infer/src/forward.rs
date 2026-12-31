// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Complete `v9.3` / `v12.2.0` byte-stem encoder forward pass matching `trainer-export`
//! and `onnxruntime` dynamic-int8 arithmetic.

use crate::format::{
    flags, slice_f32, slice_i32, slice_i8, slice_u8, BlockTensors, ParsedModel, NUM_CHANNELS,
};
use crate::math::{dynamic_quantize_centered_i16, gelu_inplace, layer_norm_rows, softmax_inplace};
use crate::output_mask;
use crate::scratch::Scratchpad;
use crate::simd::{
    add_inplace_f32, axpy_f32, dot_f32, dot_i16_i8, dot_i16_i8_x4, linear_qint8_prequant,
    vec_mat_qint8_prequant,
};

/// Index helper matching ONNX `Gather` negative-index wraparound (`-1` selects the last row).
#[inline]
fn resolve_gather_index(idx: i32, rows: usize) -> usize {
    if rows == 0 {
        return 0;
    }
    let n = rows as i32;
    let wrapped = if idx < 0 { n + idx } else { idx };
    wrapped.clamp(0, n - 1) as usize
}

/// Masked mean pool over `src` `[seq_len, dim]` using `attn_mask[0..seq_len]`.
fn masked_mean_pool(src: &[f32], attn_mask: &[u8], seq_len: usize, dim: usize, dst: &mut [f32]) {
    for x in dst[..dim].iter_mut() {
        *x = 0.0;
    }
    let mut count = 0.0f32;
    for t in 0..seq_len {
        if attn_mask[t] != 0 {
            count += 1.0;
            add_inplace_f32(&mut dst[..dim], &src[t * dim..(t + 1) * dim]);
        }
    }
    let denom = count.max(1.0);
    let inv = 1.0f32 / denom;
    for x in dst[..dim].iter_mut() {
        *x *= inv;
    }
}

/// Runs the multi-scale byte-CNN stem into `scratch.h[0..seq_len * hidden]`.
fn run_byte_stem(model: &ParsedModel, buf: &[u8], scratch: &mut Scratchpad, seq_len: usize) {
    let cfg = &model.config;
    let w = cfg.byte_window;
    let e = cfg.byte_embed_dim;
    let pad_id = cfg.byte_pad_id as u16;
    let vocab = cfg.byte_vocab_size;
    let stem_w = cfg.stem_concat_width();

    let emb_u8 = slice_u8(buf, &model.byte_embeddings);
    let emb_scale = model.byte_embeddings.scale;
    let emb_zp = model.byte_embeddings.zero_point as i16;

    for u in 0..seq_len {
        let unit_bytes = &scratch.byte_ids[u * w..(u + 1) * w];

        // Gather byte embeddings and center by `emb_zp` into `i16`.
        for (p, &raw_byte) in unit_bytes.iter().enumerate() {
            let id = (raw_byte as usize).min(vocab - 1);
            let src_row = &emb_u8[id * e..(id + 1) * e];
            let dst_row = &mut scratch.byte_emb_i16[p * e..(p + 1) * e];
            for c in 0..e {
                dst_row[c] = i16::from(src_row[c]) - emb_zp;
            }
        }

        let mut col_offset = 0usize;
        let stem_row = &mut scratch.aux_buf[u * stem_w..(u + 1) * stem_w];

        for ci in 0..cfg.num_byte_convs {
            let k = cfg.byte_conv_kernels[ci];
            let half = (k / 2) as isize;
            let out_ch = cfg.byte_conv_out_channels[ci];
            let conv_w_desc = &model.byte_conv_w[ci];
            let conv_w = slice_i8(buf, conv_w_desc);
            let conv_b = slice_f32(buf, &model.byte_conv_b[ci]);
            let combined_scale = emb_scale * conv_w_desc.scale;

            let out_slice = &mut stem_row[col_offset..col_offset + out_ch];
            for x in out_slice.iter_mut() {
                *x = -1e4f32;
            }

            // Evaluate conv only at non-padding byte positions because padding positions
            // are unconditionally masked to `-1e4` before max pooling.
            let ke = k * e;
            for (p, &raw_byte) in unit_bytes.iter().enumerate() {
                if raw_byte == pad_id {
                    continue;
                }
                let p_isize = p as isize;
                let mut o = 0usize;
                while o + 4 <= out_ch {
                    let mut acc = [0i32; 4];
                    let o0 = o * ke;
                    let o1 = (o + 1) * ke;
                    let o2 = (o + 2) * ke;
                    let o3 = (o + 3) * ke;
                    for dk in 0..k {
                        let src_p = p_isize + dk as isize - half;
                        if src_p >= 0 && (src_p as usize) < w {
                            let sp = src_p as usize;
                            let dk_off = dk * e;
                            let [d0, d1, d2, d3] = dot_i16_i8_x4(
                                &scratch.byte_emb_i16[sp * e..(sp + 1) * e],
                                &conv_w[o0 + dk_off..o0 + dk_off + e],
                                &conv_w[o1 + dk_off..o1 + dk_off + e],
                                &conv_w[o2 + dk_off..o2 + dk_off + e],
                                &conv_w[o3 + dk_off..o3 + dk_off + e],
                            );
                            acc[0] += d0;
                            acc[1] += d1;
                            acc[2] += d2;
                            acc[3] += d3;
                        }
                    }
                    for j in 0..4 {
                        let val = ((acc[j] as f32) * combined_scale + conv_b[o + j]).max(0.0);
                        if val > out_slice[o + j] {
                            out_slice[o + j] = val;
                        }
                    }
                    o += 4;
                }
                while o < out_ch {
                    let mut acc = 0i32;
                    let o_base = o * ke;
                    for dk in 0..k {
                        let src_p = p_isize + dk as isize - half;
                        if src_p >= 0 && (src_p as usize) < w {
                            let sp = src_p as usize;
                            acc += dot_i16_i8(
                                &scratch.byte_emb_i16[sp * e..(sp + 1) * e],
                                &conv_w[o_base + dk * e..o_base + (dk + 1) * e],
                            );
                        }
                    }
                    let val = ((acc as f32) * combined_scale + conv_b[o]).max(0.0);
                    if val > out_slice[o] {
                        out_slice[o] = val;
                    }
                    o += 1;
                }
            }

            col_offset += out_ch;
        }
    }

    // Project concatenated stem features `[seq_len, stem_w] -> [seq_len, hidden]`.
    let x_scale =
        dynamic_quantize_centered_i16(&scratch.aux_buf[..seq_len * stem_w], &mut scratch.q_i16);
    let proj_w = slice_i8(buf, &model.byte_proj_w);
    let proj_b = slice_f32(buf, &model.byte_proj_b);
    linear_qint8_prequant(
        &scratch.q_i16,
        proj_w,
        proj_b,
        x_scale * model.byte_proj_w.scale,
        seq_len,
        stem_w,
        cfg.hidden_size,
        &mut scratch.h,
    );

    let h_dim = cfg.hidden_size;
    if let Some(case_desc) = &model.case_embeddings {
        let table = slice_u8(buf, case_desc);
        let rows = case_desc.dims[0];
        let scale = case_desc.scale;
        let zp = case_desc.zero_point;
        for u in 0..seq_len {
            let id = (scratch.case_ids[u] as usize).min(rows.saturating_sub(1));
            let src = &table[id * h_dim..(id + 1) * h_dim];
            let dst = &mut scratch.h[u * h_dim..(u + 1) * h_dim];
            for j in 0..h_dim {
                dst[j] += (i32::from(src[j]) - zp) as f32 * scale;
            }
        }
    }
    if let Some(bound_desc) = &model.boundary_embeddings {
        let table = slice_u8(buf, bound_desc);
        let rows = bound_desc.dims[0];
        let scale = bound_desc.scale;
        let zp = bound_desc.zero_point;
        for u in 0..seq_len {
            let id = (scratch.boundary_ids[u] as usize).min(rows.saturating_sub(1));
            let src = &table[id * h_dim..(id + 1) * h_dim];
            let dst = &mut scratch.h[u * h_dim..(u + 1) * h_dim];
            for j in 0..h_dim {
                dst[j] += (i32::from(src[j]) - zp) as f32 * scale;
            }
        }
    }
}

/// Injects all active soft-feed channels into `scratch.h`.
fn inject_channels(
    model: &ParsedModel,
    buf: &[u8],
    scratch: &mut Scratchpad,
    seq_len: usize,
    channel_mask: u32,
) {
    let h_dim = model.config.hidden_size;
    for c in 0..NUM_CHANNELS {
        if (channel_mask & (1u32 << c)) == 0 {
            continue;
        }
        let Some(ch) = &model.channels[c] else {
            continue;
        };
        let mut active_count = 0usize;
        for &conf in &scratch.channel_confidence[c][..seq_len] {
            if conf != 0.0 {
                active_count += 1;
            }
        }
        if active_count == 0 {
            continue;
        }
        let dim = model.config.channel_dims[c];
        let total = seq_len * dim;

        // Channel index 2 is `country`, which scales feature column 1 by `country_ambiguous_scale`.
        let x_scale = if c == 2 && dim >= 2 {
            let scale1 = model.config.country_ambiguous_scale;
            let src = &scratch.channel_features[c][..total];
            let dst = &mut scratch.wide_buf[..total];
            dst.copy_from_slice(src);
            for t in 0..seq_len {
                dst[t * dim + 1] *= scale1;
            }
            dynamic_quantize_centered_i16(dst, &mut scratch.q_i16)
        } else {
            dynamic_quantize_centered_i16(&scratch.channel_features[c][..total], &mut scratch.q_i16)
        };

        // Compact active rows in place so `linear_qint8_prequant` skips zero-confidence tokens
        // while keeping the exact full-sequence quantization scale.
        if active_count < seq_len {
            let mut dst_row = 0usize;
            for t in 0..seq_len {
                if scratch.channel_confidence[c][t] != 0.0 {
                    if dst_row != t {
                        scratch
                            .q_i16
                            .copy_within(t * dim..(t + 1) * dim, dst_row * dim);
                    }
                    dst_row += 1;
                }
            }
        }

        let proj_w = slice_i8(buf, &ch.proj_w);
        let proj_b = slice_f32(buf, &ch.proj_b);
        let cue = slice_f32(buf, &ch.cue);
        linear_qint8_prequant(
            &scratch.q_i16,
            proj_w,
            proj_b,
            x_scale * ch.proj_w.scale,
            active_count,
            dim,
            h_dim,
            &mut scratch.aux_buf,
        );

        let confs = &scratch.channel_confidence[c][..seq_len];
        let mut active_idx = 0usize;
        for (t, &conf) in confs.iter().enumerate() {
            if conf == 0.0 {
                continue;
            }
            let h_row = &mut scratch.h[t * h_dim..(t + 1) * h_dim];
            let p_row = &scratch.aux_buf[active_idx * h_dim..(active_idx + 1) * h_dim];
            for j in 0..h_dim {
                h_row[j] += conf * (p_row[j] + cue[j]);
            }
            active_idx += 1;
        }
    }
}

/// Adds a quantized uint8 embedding table row to every sequence position of `scratch.h`.
fn add_hint_embedding(
    buf: &[u8],
    desc: &crate::format::TensorDesc,
    hint_id: i32,
    rows: usize,
    hidden: usize,
    h: &mut [f32],
    seq_len: usize,
) {
    let idx = resolve_gather_index(hint_id, rows);
    let table = slice_u8(buf, desc);
    let row = &table[idx * hidden..(idx + 1) * hidden];
    let scale = desc.scale;
    let zp = desc.zero_point;
    for t in 0..seq_len {
        let dst = &mut h[t * hidden..(t + 1) * hidden];
        for j in 0..hidden {
            dst[j] += (i32::from(row[j]) - zp) as f32 * scale;
        }
    }
}

/// Runs one pre-norm Transformer encoder block (`ln1 -> MHA(rel_pos) -> residual -> ln2 -> FFN(GELU) -> residual`).
fn run_block(
    model: &ParsedModel,
    block: &BlockTensors,
    buf: &[u8],
    scratch: &mut Scratchpad,
    seq_len: usize,
) {
    let cfg = &model.config;
    let e = cfg.hidden_size;
    let heads = cfg.num_heads;
    let d = cfg.head_dim();
    let inter = cfg.intermediate_size;
    let eps = cfg.layer_norm_eps;

    // 1. Pre-attention LayerNorm.
    layer_norm_rows(
        &scratch.h,
        &mut scratch.h_norm,
        seq_len,
        e,
        slice_f32(buf, &block.ln1_w),
        slice_f32(buf, &block.ln1_b),
        eps,
    );

    // 2. Packed QKV projection: `[S, E] -> [S, 3*E]`.
    let x_scale = dynamic_quantize_centered_i16(&scratch.h_norm[..seq_len * e], &mut scratch.q_i16);
    linear_qint8_prequant(
        &scratch.q_i16,
        slice_i8(buf, &block.attn_in_w),
        slice_f32(buf, &block.attn_in_b),
        x_scale * block.attn_in_w.scale,
        seq_len,
        e,
        3 * e,
        &mut scratch.wide_buf,
    );

    // 3. Multi-head scaled dot-product attention (one head at a time for L1/L2 cache locality).
    let sqrt_scale = (1.0f64 / (d as f64).sqrt()).sqrt() as f32;
    let rel_pos_table = block.rel_pos_bias.as_ref().map(|desc| {
        (
            slice_u8(buf, desc),
            desc.scale,
            desc.zero_point,
            cfg.rel_pos_max_dist as isize,
        )
    });

    for hd in 0..heads {
        let hd_off = hd * d;
        // Extract scaled Q, scaled K, and V for head `hd` into contiguous `[seq_len, d]` buffers.
        for t in 0..seq_len {
            let qkv_base = t * 3 * e;
            let dst_base = t * d;
            let q_src = &scratch.wide_buf[qkv_base + hd_off..qkv_base + hd_off + d];
            let k_src = &scratch.wide_buf[qkv_base + e + hd_off..qkv_base + e + hd_off + d];
            let v_src = &scratch.wide_buf[qkv_base + 2 * e + hd_off..qkv_base + 2 * e + hd_off + d];
            let q_dst = &mut scratch.q_head[dst_base..dst_base + d];
            let k_dst = &mut scratch.k_head[dst_base..dst_base + d];
            let v_dst = &mut scratch.v_head[dst_base..dst_base + d];
            for j in 0..d {
                q_dst[j] = q_src[j] * sqrt_scale;
                k_dst[j] = k_src[j] * sqrt_scale;
                v_dst[j] = v_src[j];
            }
        }

        // Compute attention scores, add relative-position bias + padding mask, softmax, and context.
        for i in 0..seq_len {
            let q_row = &scratch.q_head[i * d..(i + 1) * d];
            let score_row = &mut scratch.attn_scores[i * seq_len..(i + 1) * seq_len];
            for (j, score) in score_row.iter_mut().enumerate() {
                if scratch.attn_mask[j] == 0 {
                    *score = f32::NEG_INFINITY;
                    continue;
                }
                let mut s = dot_f32(q_row, &scratch.k_head[j * d..(j + 1) * d]);
                if let Some((table, scale, zp, max_dist)) = rel_pos_table {
                    let rel =
                        ((i as isize - j as isize).clamp(-max_dist, max_dist) + max_dist) as usize;
                    let b_u8 = table[rel * heads + hd];
                    s += (i32::from(b_u8) - zp) as f32 * scale;
                }
                *score = s;
            }
            softmax_inplace(score_row);

            let out_slice = &mut scratch.aux_buf[i * e + hd_off..i * e + hd_off + d];
            for x in out_slice.iter_mut() {
                *x = 0.0;
            }
            for (j, &w) in score_row.iter().enumerate() {
                if w != 0.0 {
                    axpy_f32(out_slice, &scratch.v_head[j * d..(j + 1) * d], w);
                }
            }
        }
    }

    // 4. Attention output projection + residual add into `scratch.h`.
    let ctx_scale =
        dynamic_quantize_centered_i16(&scratch.aux_buf[..seq_len * e], &mut scratch.q_i16);
    linear_qint8_prequant(
        &scratch.q_i16,
        slice_i8(buf, &block.attn_out_w),
        slice_f32(buf, &block.attn_out_b),
        ctx_scale * block.attn_out_w.scale,
        seq_len,
        e,
        e,
        &mut scratch.h_norm,
    );
    add_inplace_f32(
        &mut scratch.h[..seq_len * e],
        &scratch.h_norm[..seq_len * e],
    );

    // 5. Pre-FFN LayerNorm.
    layer_norm_rows(
        &scratch.h,
        &mut scratch.h_norm,
        seq_len,
        e,
        slice_f32(buf, &block.ln2_w),
        slice_f32(buf, &block.ln2_b),
        eps,
    );

    // 6. FFN: Linear(E -> inter) -> exact GELU -> Linear(inter -> E) + residual add.
    let ff_in_scale =
        dynamic_quantize_centered_i16(&scratch.h_norm[..seq_len * e], &mut scratch.q_i16);
    linear_qint8_prequant(
        &scratch.q_i16,
        slice_i8(buf, &block.ff0_w),
        slice_f32(buf, &block.ff0_b),
        ff_in_scale * block.ff0_w.scale,
        seq_len,
        e,
        inter,
        &mut scratch.wide_buf,
    );
    gelu_inplace(&mut scratch.wide_buf[..seq_len * inter]);

    let ff_mid_scale =
        dynamic_quantize_centered_i16(&scratch.wide_buf[..seq_len * inter], &mut scratch.q_i16);
    linear_qint8_prequant(
        &scratch.q_i16,
        slice_i8(buf, &block.ff3_w),
        slice_f32(buf, &block.ff3_b),
        ff_mid_scale * block.ff3_w.scale,
        seq_len,
        inter,
        e,
        &mut scratch.h_norm,
    );
    add_inplace_f32(
        &mut scratch.h[..seq_len * e],
        &scratch.h_norm[..seq_len * e],
    );
}

/// Computes layer-2 soft grammar posterior (`grammar_logits` and `grammar_probs`) and pre-quantizes `p_g`.
fn run_grammar_posterior(
    model: &ParsedModel,
    buf: &[u8],
    scratch: &mut Scratchpad,
    seq_len: usize,
    locale_hint: i32,
) -> f32 {
    let cfg = &model.config;
    let e = cfg.hidden_size;
    let g = cfg.num_grammar_families;

    masked_mean_pool(
        &scratch.h,
        &scratch.attn_mask,
        seq_len,
        e,
        &mut scratch.pooled,
    );
    let p_scale = dynamic_quantize_centered_i16(&scratch.pooled[..e], &mut scratch.pooled_q_i16);

    let gh_w = model.grammar_head_w.as_ref().unwrap();
    let gh_b = model.grammar_head_b.as_ref().unwrap();
    linear_qint8_prequant(
        &scratch.pooled_q_i16,
        slice_i8(buf, gh_w),
        slice_f32(buf, gh_b),
        p_scale * gh_w.scale,
        1,
        e,
        g,
        &mut scratch.grammar_logits,
    );

    // Add `grammar_hint_prior[family_idx]`.
    let prior_desc = model.grammar_hint_prior.as_ref().unwrap();
    let prior_u8 = slice_u8(buf, prior_desc);
    let family_idx = if cfg.has_flag(flags::LOCALE_HINT) {
        if let Some(lut_desc) = &model.system_to_grammar_family {
            let lut = slice_i32(buf, lut_desc);
            let lut_idx = resolve_gather_index(locale_hint, lut.len());
            resolve_gather_index(lut[lut_idx], g + 1)
        } else {
            g
        }
    } else {
        g
    };
    let prior_row = &prior_u8[family_idx * g..(family_idx + 1) * g];
    for (i, &p_u8) in prior_row.iter().enumerate() {
        scratch.grammar_logits[i] +=
            (i32::from(p_u8) - prior_desc.zero_point) as f32 * prior_desc.scale;
    }

    scratch.grammar_probs[..g].copy_from_slice(&scratch.grammar_logits[..g]);
    softmax_inplace(&mut scratch.grammar_probs[..g]);
    dynamic_quantize_centered_i16(&scratch.grammar_probs[..g], &mut scratch.grammar_q_i16)
}

/// Applies one layer's SMEAR soft-merged FiLM + rank-R LoRA adapter conditioned on pre-quantized `p_g`.
fn run_smear_adapter(
    model: &ParsedModel,
    block: &BlockTensors,
    buf: &[u8],
    scratch: &mut Scratchpad,
    seq_len: usize,
    pg_scale: f32,
) {
    let cfg = &model.config;
    let e = cfg.hidden_size;
    let g = cfg.num_grammar_families;
    let r = cfg.smear_rank;

    let film_w = block.smear_film_w.as_ref().unwrap();
    let film_b = block.smear_film_b.as_ref().unwrap();
    linear_qint8_prequant(
        &scratch.grammar_q_i16,
        slice_i8(buf, film_w),
        slice_f32(buf, film_b),
        pg_scale * film_w.scale,
        1,
        g,
        2 * e,
        &mut scratch.film_buf,
    );

    // FiLM in place on `scratch.h`: `h_film = (gamma + 1.0) * h + beta`.
    let (gamma, beta) = scratch.film_buf.split_at(e);
    for t in 0..seq_len {
        let row = &mut scratch.h[t * e..(t + 1) * e];
        for j in 0..e {
            row[j] = (gamma[j] + 1.0) * row[j] + beta[j];
        }
    }

    // Blend `w_down`: `[1, G] @ [G, E * R] -> [E, R]`.
    let down_desc = block.smear_lora_down.as_ref().unwrap();
    vec_mat_qint8_prequant(
        &scratch.grammar_q_i16,
        slice_i8(buf, down_desc),
        pg_scale * down_desc.scale,
        g,
        e * r,
        &mut scratch.smear_w,
    );

    // `h_down = h_film @ w_down` (`[S, E] @ [E, R] -> [S, R]`).
    for t in 0..seq_len {
        let h_row = &scratch.h[t * e..(t + 1) * e];
        let d_row = &mut scratch.smear_h_down[t * r..(t + 1) * r];
        for x in d_row.iter_mut() {
            *x = 0.0;
        }
        for (k, &hk) in h_row.iter().enumerate() {
            if hk != 0.0 {
                axpy_f32(d_row, &scratch.smear_w[k * r..(k + 1) * r], hk);
            }
        }
    }
    gelu_inplace(&mut scratch.smear_h_down[..seq_len * r]);

    // Blend `w_up`: `[1, G] @ [G, R * E] -> [R, E]`.
    let up_desc = block.smear_lora_up.as_ref().unwrap();
    vec_mat_qint8_prequant(
        &scratch.grammar_q_i16,
        slice_i8(buf, up_desc),
        pg_scale * up_desc.scale,
        g,
        r * e,
        &mut scratch.smear_w,
    );

    // `h = h_film + h_act @ w_up` (`[S, R] @ [R, E] -> [S, E]`).
    for t in 0..seq_len {
        let h_row = &mut scratch.h[t * e..(t + 1) * e];
        let a_row = &scratch.smear_h_down[t * r..(t + 1) * r];
        for (k, &ak) in a_row.iter().enumerate() {
            if ak != 0.0 {
                axpy_f32(h_row, &scratch.smear_w[k * e..(k + 1) * e], ak);
            }
        }
    }
}

/// Runs the complete `v9.3` / `v12.2.0` byte-stem forward pass into `scratch` outputs.
#[allow(clippy::too_many_arguments)]
pub fn forward(
    model: &ParsedModel,
    buf: &[u8],
    scratch: &mut Scratchpad,
    seq_len: usize,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
    output_mask: u32,
) -> Result<(), String> {
    let cfg = &model.config;
    if seq_len == 0 || seq_len > cfg.max_seq_len {
        return Err(format!("seq_len {seq_len} outside 1..={}", cfg.max_seq_len));
    }
    let e = cfg.hidden_size;

    // 1. Byte-CNN stem -> `scratch.h`.
    run_byte_stem(model, buf, scratch, seq_len);

    // 2. Soft-feed channels -> added into `scratch.h`.
    inject_channels(model, buf, scratch, seq_len, channel_mask);

    // 3. Input LayerNorm (`h -> h_norm -> h`).
    layer_norm_rows(
        &scratch.h,
        &mut scratch.h_norm,
        seq_len,
        e,
        slice_f32(buf, &model.input_ln_w),
        slice_f32(buf, &model.input_ln_b),
        cfg.layer_norm_eps,
    );
    scratch.h[..seq_len * e].copy_from_slice(&scratch.h_norm[..seq_len * e]);

    // 4. Locale and outcome hints.
    if let Some(desc) = &model.locale_hint_emb {
        add_hint_embedding(
            buf,
            desc,
            locale_hint,
            cfg.num_address_systems + 1,
            e,
            &mut scratch.h,
            seq_len,
        );
    }
    if let Some(desc) = &model.outcome_hint_emb {
        add_hint_embedding(
            buf,
            desc,
            outcome_hint,
            cfg.num_outcome_hints + 1,
            e,
            &mut scratch.h,
            seq_len,
        );
    }

    // 5. Transformer blocks + layer-2 grammar posterior + SMEAR adapters.
    let has_smear = cfg.has_flag(flags::GRAMMAR_SMEAR);
    let mut pg_scale = 0.0f32;
    for (layer, block) in model.blocks.iter().enumerate() {
        run_block(model, block, buf, scratch, seq_len);
        if has_smear && layer + 1 == cfg.grammar_layer {
            pg_scale = run_grammar_posterior(model, buf, scratch, seq_len, locale_hint);
        }
        if has_smear && layer >= cfg.smear_start_layer {
            run_smear_adapter(model, block, buf, scratch, seq_len, pg_scale);
        }
    }

    // 6. Final LayerNorm (`h -> h_norm -> h`).
    layer_norm_rows(
        &scratch.h,
        &mut scratch.h_norm,
        seq_len,
        e,
        slice_f32(buf, &model.final_ln_w),
        slice_f32(buf, &model.final_ln_b),
        cfg.layer_norm_eps,
    );
    scratch.h[..seq_len * e].copy_from_slice(&scratch.h_norm[..seq_len * e]);

    // 7. Pooled heads (reading `final_ln(h)` BEFORE `locale_film` modifies `h`).
    let has_locale = cfg.has_flag(flags::LOCALE_HEAD);
    let want_locale_logits = has_locale && (output_mask & output_mask::LOCALE) != 0;
    let want_addr_sys = cfg.has_flag(flags::ADDRESS_SYSTEM_HEAD)
        && (output_mask & output_mask::ADDRESS_SYSTEM) != 0;
    let want_outcome =
        cfg.has_flag(flags::OUTCOME_HEAD) && (output_mask & output_mask::OUTCOME) != 0;
    let has_outcome_attn = want_outcome && cfg.has_flag(flags::OUTCOME_ATTN_POOL);
    let want_embedding = cfg.has_embedding() && (output_mask & output_mask::EMBEDDING) != 0;
    let want_env = cfg.has_flag(flags::ENVIRONMENT_HEAD)
        && cfg.environment_dim > 0
        && (output_mask & output_mask::ENVIRONMENT) != 0;
    let need_mean = has_locale
        || want_addr_sys
        || (want_outcome && !has_outcome_attn)
        || want_embedding
        || want_env;
    let need_pooled_q = has_locale
        || want_addr_sys
        || (want_outcome && !has_outcome_attn)
        || (want_embedding && model.embedding_proj_w.is_some());

    let mut pooled_scale = 0.0f32;
    if need_mean {
        masked_mean_pool(
            &scratch.h,
            &scratch.attn_mask,
            seq_len,
            e,
            &mut scratch.pooled,
        );
        if need_pooled_q {
            pooled_scale =
                dynamic_quantize_centered_i16(&scratch.pooled[..e], &mut scratch.pooled_q_i16);
        }
    }

    if want_embedding {
        let emb_dim = cfg.effective_embedding_dim();
        if let (Some(pw), Some(pb)) = (&model.embedding_proj_w, &model.embedding_proj_b) {
            linear_qint8_prequant(
                &scratch.pooled_q_i16,
                slice_i8(buf, pw),
                slice_f32(buf, pb),
                pooled_scale * pw.scale,
                1,
                e,
                emb_dim,
                &mut scratch.embedding,
            );
        } else {
            scratch.embedding[..emb_dim].copy_from_slice(&scratch.pooled[..emb_dim]);
        }
        if cfg.has_flag(flags::EMBEDDING_L2_NORM) {
            let norm_sq = dot_f32(&scratch.embedding[..emb_dim], &scratch.embedding[..emb_dim]);
            if norm_sq > 1e-24 {
                let inv_norm = 1.0f32 / norm_sq.sqrt();
                for x in scratch.embedding[..emb_dim].iter_mut() {
                    *x *= inv_norm;
                }
            }
        }
    }

    if want_env {
        let ew = model.environment_head_w.as_ref().unwrap();
        let eb = model.environment_head_b.as_ref().unwrap();
        let g = if has_smear {
            cfg.num_grammar_families
        } else {
            0
        };
        let env_in = e + g;
        scratch.aux_buf[..e].copy_from_slice(&scratch.pooled[..e]);
        if g > 0 {
            scratch.aux_buf[e..env_in].copy_from_slice(&scratch.grammar_probs[..g]);
        }
        let env_scale =
            dynamic_quantize_centered_i16(&scratch.aux_buf[..env_in], &mut scratch.q_i16);
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, ew),
            slice_f32(buf, eb),
            env_scale * ew.scale,
            1,
            env_in,
            cfg.environment_dim,
            &mut scratch.environment_preds,
        );
        if cfg.environment_dim == 8 {
            for v in scratch.environment_preds[0..2].iter_mut() {
                *v = 1.0f32 / (1.0f32 + (-*v).exp());
            }
            softmax_inplace(&mut scratch.environment_preds[2..6]);
            for v in scratch.environment_preds[6..8].iter_mut() {
                *v = 1.0f32 / (1.0f32 + (-*v).exp());
            }
        } else {
            for v in scratch.environment_preds[..cfg.environment_dim].iter_mut() {
                *v = 1.0f32 / (1.0f32 + (-*v).exp());
            }
        }
    }

    if want_addr_sys {
        let w = model.address_system_w.as_ref().unwrap();
        let b = model.address_system_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.pooled_q_i16,
            slice_i8(buf, w),
            slice_f32(buf, b),
            pooled_scale * w.scale,
            1,
            e,
            cfg.num_address_systems,
            &mut scratch.address_system_logits,
        );
    }

    if want_outcome {
        let oh_w = model.outcome_head_w.as_ref().unwrap();
        let oh_b = model.outcome_head_b.as_ref().unwrap();
        if has_outcome_attn {
            let q_w = model.outcome_attn_q_w.as_ref().unwrap();
            let q_b = model.outcome_attn_q_b.as_ref().unwrap();
            let h_scale =
                dynamic_quantize_centered_i16(&scratch.h[..seq_len * e], &mut scratch.q_i16);
            linear_qint8_prequant(
                &scratch.q_i16,
                slice_i8(buf, q_w),
                slice_f32(buf, q_b),
                h_scale * q_w.scale,
                seq_len,
                e,
                1,
                &mut scratch.outcome_scores,
            );
            for t in 0..seq_len {
                if scratch.attn_mask[t] == 0 {
                    scratch.outcome_scores[t] = -1e9f32;
                }
            }
            softmax_inplace(&mut scratch.outcome_scores[..seq_len]);

            // Weighted sum of `scratch.h` into `scratch.aux_buf[..e]`.
            let h_out = &mut scratch.aux_buf[..e];
            for x in h_out.iter_mut() {
                *x = 0.0;
            }
            for t in 0..seq_len {
                let w = scratch.outcome_scores[t];
                if w != 0.0 {
                    axpy_f32(h_out, &scratch.h[t * e..(t + 1) * e], w);
                }
            }
            let ho_scale = dynamic_quantize_centered_i16(h_out, &mut scratch.q_i16);
            linear_qint8_prequant(
                &scratch.q_i16,
                slice_i8(buf, oh_w),
                slice_f32(buf, oh_b),
                ho_scale * oh_w.scale,
                1,
                e,
                cfg.num_outcomes,
                &mut scratch.outcome_logits,
            );
        } else {
            linear_qint8_prequant(
                &scratch.pooled_q_i16,
                slice_i8(buf, oh_w),
                slice_f32(buf, oh_b),
                pooled_scale * oh_w.scale,
                1,
                e,
                cfg.num_outcomes,
                &mut scratch.outcome_logits,
            );
        }
    }

    if has_locale {
        if want_locale_logits {
            let lh_w = model.locale_head_w.as_ref().unwrap();
            let lh_b = model.locale_head_b.as_ref().unwrap();
            linear_qint8_prequant(
                &scratch.pooled_q_i16,
                slice_i8(buf, lh_w),
                slice_f32(buf, lh_b),
                pooled_scale * lh_w.scale,
                1,
                e,
                cfg.num_locales,
                &mut scratch.locale_logits,
            );
        }

        let lf_w = model.locale_film_w.as_ref().unwrap();
        let lf_b = model.locale_film_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.pooled_q_i16,
            slice_i8(buf, lf_w),
            slice_f32(buf, lf_b),
            pooled_scale * lf_w.scale,
            1,
            e,
            2 * e,
            &mut scratch.film_buf,
        );
        let (gamma, beta) = scratch.film_buf.split_at(e);
        for t in 0..seq_len {
            let row = &mut scratch.h[t * e..(t + 1) * e];
            for j in 0..e {
                row[j] = (gamma[j] + 1.0) * row[j] + beta[j];
            }
        }
    }

    // 8. Quantize `h` (post-locale-FiLM) once and feed optional token-level heads
    // (`classifier`, direct `corruption`, `span_scorer`, and bottleneck `corruption`).
    let want_classifier = model.classifier_w.is_some() && model.classifier_b.is_some();
    let want_span = cfg.has_flag(flags::SPAN_SCORER) && (output_mask & output_mask::SPAN) != 0;
    let want_corruption = cfg.has_corruption_head() && (output_mask & output_mask::CORRUPTION) != 0;

    let mut h_final_scale = 0.0f32;
    let mut h_quantized = false;
    if want_classifier || want_span || want_corruption {
        h_final_scale =
            dynamic_quantize_centered_i16(&scratch.h[..seq_len * e], &mut scratch.q_i16);
        h_quantized = true;
    }

    if let (Some(cw), Some(cb)) = (&model.classifier_w, &model.classifier_b) {
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, cw),
            slice_f32(buf, cb),
            h_final_scale * cw.scale,
            seq_len,
            e,
            cfg.num_labels,
            &mut scratch.logits,
        );
    }

    // Direct `hidden_size -> num_corruption_classes` head reuses `scratch.q_i16` with zero extra quantization.
    if want_corruption && cfg.corruption_bottleneck_dim == 0 {
        let chw = model.corruption_head_w.as_ref().unwrap();
        let chb = model.corruption_head_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, chw),
            slice_f32(buf, chb),
            h_final_scale * chw.scale,
            seq_len,
            e,
            cfg.num_corruption_classes,
            &mut scratch.corruption_logits,
        );
    }

    // 9. Semi-Markov span scorer: `type_out(tanh(start_proj(h)[i] + end_proj(h)[i + l]))`.
    if want_span {
        let d = cfg.span_dim;
        let max_span = cfg.max_span;
        let types = cfg.span_types;

        let sw = model.span_start_w.as_ref().unwrap();
        let sb = model.span_start_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, sw),
            slice_f32(buf, sb),
            h_final_scale * sw.scale,
            seq_len,
            e,
            d,
            &mut scratch.span_starts,
        );

        let ew = model.span_end_w.as_ref().unwrap();
        let eb = model.span_end_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, ew),
            slice_f32(buf, eb),
            h_final_scale * ew.scale,
            seq_len,
            e,
            d,
            &mut scratch.span_ends,
        );

        let total_spans = seq_len * max_span;
        for t in 0..seq_len {
            let s_row = &scratch.span_starts[t * d..(t + 1) * d];
            for l in 0..max_span {
                let dst = &mut scratch.wide_buf[(t * max_span + l) * d..(t * max_span + l + 1) * d];
                if t + l < seq_len {
                    let e_row = &scratch.span_ends[(t + l) * d..(t + l + 1) * d];
                    for j in 0..d {
                        dst[j] = (s_row[j] + e_row[j]).tanh();
                    }
                } else {
                    for j in 0..d {
                        dst[j] = s_row[j].tanh();
                    }
                }
            }
        }

        let tanh_scale =
            dynamic_quantize_centered_i16(&scratch.wide_buf[..total_spans * d], &mut scratch.q_i16);
        h_quantized = false;
        let tw = model.span_type_w.as_ref().unwrap();
        let tb = model.span_type_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, tw),
            slice_f32(buf, tb),
            tanh_scale * tw.scale,
            total_spans,
            d,
            types,
            &mut scratch.span_scores,
        );
    }

    // 10. Optional 2-layer GELU bottleneck corruption head (`hidden -> bottleneck -> classes`).
    if want_corruption && cfg.corruption_bottleneck_dim > 0 {
        if !h_quantized {
            h_final_scale =
                dynamic_quantize_centered_i16(&scratch.h[..seq_len * e], &mut scratch.q_i16);
        }
        let b_dim = cfg.corruption_bottleneck_dim;
        let bw = model.corruption_bottleneck_w.as_ref().unwrap();
        let bb = model.corruption_bottleneck_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, bw),
            slice_f32(buf, bb),
            h_final_scale * bw.scale,
            seq_len,
            e,
            b_dim,
            &mut scratch.aux_buf,
        );
        gelu_inplace(&mut scratch.aux_buf[..seq_len * b_dim]);
        let b_scale =
            dynamic_quantize_centered_i16(&scratch.aux_buf[..seq_len * b_dim], &mut scratch.q_i16);
        let chw = model.corruption_head_w.as_ref().unwrap();
        let chb = model.corruption_head_b.as_ref().unwrap();
        linear_qint8_prequant(
            &scratch.q_i16,
            slice_i8(buf, chw),
            slice_f32(buf, chb),
            b_scale * chw.scale,
            seq_len,
            b_dim,
            cfg.num_corruption_classes,
            &mut scratch.corruption_logits,
        );
    }

    Ok(())
}
