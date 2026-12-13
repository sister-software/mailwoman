// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Zero-dependency Rust `wasm32-simd128` neural inference kernel for Mailwoman byte-stem models.
//!
//! Exports a C ABI over linear memory with zero-copy 16-byte-aligned weight staging and one
//! pre-allocated activation scratchpad reused across calls.

pub mod format;
pub mod forward;
pub mod math;
pub mod scratch;
pub mod simd;
#[cfg(target_arch = "aarch64")]
mod simd_neon;
#[cfg(target_arch = "x86_64")]
mod simd_x86;

use std::cell::RefCell;

use crate::format::{ParsedModel, NUM_CHANNELS};
use crate::scratch::Scratchpad;

/// C-ABI version checked by `@mailwoman/neural/web/wasm-runner`.
pub const ABI_VERSION: u32 = 2;

/// Output selection bitflags passed to `mw_infer`.
///
/// BIO `logits` are always computed. Omitting unused heads skips their projections
/// while preserving bit-identical `logits` (`locale_film` still runs whenever
/// `LOCALE_HEAD` is present).
pub mod output_mask {
    pub const LOCALE: u32 = 1 << 0;
    pub const ADDRESS_SYSTEM: u32 = 1 << 1;
    pub const OUTCOME: u32 = 1 << 2;
    pub const GRAMMAR: u32 = 1 << 3;
    pub const SPAN: u32 = 1 << 4;
    pub const ALL: u32 = LOCALE | ADDRESS_SYSTEM | OUTCOME | GRAMMAR | SPAN;
}

/// Error codes returned by `mw_error_code`.
pub mod error_code {
    pub const OK: i32 = 0;
    pub const NOT_LOADED: i32 = 1;
    pub const INVALID_FORMAT: i32 = 2;
    pub const INVALID_ARGUMENT: i32 = 3;
}

/// 16-byte-aligned storage block so every payload inside an `MWN1` buffer satisfies
/// 16-byte SIMD alignment and 4-byte `f32`/`i32` alignment without a second copy.
#[repr(C, align(16))]
#[derive(Clone, Copy)]
struct Align16([u8; 16]);

struct AlignedBuffer {
    blocks: Vec<Align16>,
    len: usize,
}

impl AlignedBuffer {
    fn new(byte_len: usize) -> Self {
        let block_count = byte_len.div_ceil(16).max(1);
        Self {
            blocks: vec![Align16([0u8; 16]); block_count],
            len: byte_len,
        }
    }

    fn as_mut_ptr(&mut self) -> *mut u8 {
        self.blocks.as_mut_ptr().cast::<u8>()
    }

    fn as_slice(&self) -> &[u8] {
        // SAFETY: `blocks.len() * 16 >= len` and `Align16` has no padding.
        unsafe { core::slice::from_raw_parts(self.blocks.as_ptr().cast::<u8>(), self.len) }
    }
}

struct LoadedEngine {
    weights: AlignedBuffer,
    model: ParsedModel,
    scratch: Scratchpad,
}

#[derive(Default)]
struct State {
    staged: Option<AlignedBuffer>,
    engine: Option<LoadedEngine>,
    error_code: i32,
    error_message: String,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

fn fail(state: &mut State, code: i32, msg: impl Into<String>) -> i32 {
    state.error_code = code;
    state.error_message = msg.into();
    -1
}

/// Returns the C-ABI version implemented by this module.
#[no_mangle]
pub extern "C" fn mw_abi_version() -> u32 {
    ABI_VERSION
}

/// Returns `1` when built with `wasm32-simd128` instructions, else `0`.
#[no_mangle]
pub extern "C" fn mw_simd() -> u32 {
    u32::from(simd::is_simd128())
}

/// Returns the error code of the last failing call, or `0`.
#[no_mangle]
pub extern "C" fn mw_error_code() -> i32 {
    STATE.with(|s| s.borrow().error_code)
}

/// Returns a pointer to the UTF-8 message of the last error.
#[no_mangle]
pub extern "C" fn mw_error_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().error_message.as_ptr())
}

/// Returns the byte length of the last error message.
#[no_mangle]
pub extern "C" fn mw_error_len() -> usize {
    STATE.with(|s| s.borrow().error_message.len())
}

/// Allocates a 16-byte-aligned staging buffer of `byte_len` bytes for the host to write
/// the `MWN1` binary into directly before calling `mw_commit_weights`.
#[no_mangle]
pub extern "C" fn mw_stage_weights(byte_len: usize) -> *mut u8 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        // Drop any prior model first so peak memory does not hold two copies.
        state.engine = None;
        let mut buf = AlignedBuffer::new(byte_len);
        let ptr = buf.as_mut_ptr();
        state.staged = Some(buf);
        ptr
    })
}

/// Validates the staged `MWN1` buffer in place (zero copy) and allocates the reusable scratchpad.
/// Returns `0` on success or `-1` on error.
#[no_mangle]
pub extern "C" fn mw_commit_weights() -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let Some(weights) = state.staged.take() else {
            return fail(
                &mut state,
                error_code::INVALID_ARGUMENT,
                "no weights staged",
            );
        };
        let model = match ParsedModel::parse(weights.as_slice()) {
            Ok(m) => m,
            Err(err) => return fail(&mut state, error_code::INVALID_FORMAT, err),
        };
        let scratch = Scratchpad::new(&model.config);
        state.engine = Some(LoadedEngine {
            weights,
            model,
            scratch,
        });
        state.error_code = error_code::OK;
        state.error_message.clear();
        0
    })
}

/// Releases the loaded model weights and scratchpad.
#[no_mangle]
pub extern "C" fn mw_release() {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        state.staged = None;
        state.engine = None;
        state.error_code = error_code::OK;
        state.error_message.clear();
    });
}

/// Reads a `u32` configuration field from the loaded model.
#[no_mangle]
pub extern "C" fn mw_config_u32(field: u32) -> u32 {
    STATE.with(|s| {
        let state = s.borrow();
        let Some(engine) = &state.engine else {
            return 0;
        };
        let c = &engine.model.config;
        match field {
            0 => c.flags,
            1 => c.hidden_size as u32,
            2 => c.num_layers as u32,
            3 => c.max_seq_len as u32,
            4 => c.byte_window as u32,
            5 => c.byte_pad_id,
            6 => c.num_labels as u32,
            7 => c.num_locales as u32,
            8 => c.num_address_systems as u32,
            9 => c.num_outcomes as u32,
            10 => c.num_grammar_families as u32,
            11 => c.max_span as u32,
            12 => c.span_types as u32,
            13..=19 => c.channel_dims[(field - 13) as usize] as u32,
            _ => 0,
        }
    })
}

/// Returns total pre-allocated scratchpad + staging byte size.
#[no_mangle]
pub extern "C" fn mw_scratch_bytes() -> usize {
    STATE.with(|s| {
        s.borrow()
            .engine
            .as_ref()
            .map_or(0, |e| e.scratch.total_bytes())
    })
}

/// Pointer to pre-allocated `byte_ids` staging buffer (`max_seq_len * byte_window` `u16`s).
#[no_mangle]
pub extern "C" fn mw_byte_ids_ptr() -> *mut u16 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine
            .as_mut()
            .map_or(core::ptr::null_mut(), |e| e.scratch.byte_ids.as_mut_ptr())
    })
}

/// Pointer to pre-allocated `attn_mask` staging buffer (`max_seq_len` `u8`s).
#[no_mangle]
pub extern "C" fn mw_attn_mask_ptr() -> *mut u8 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine
            .as_mut()
            .map_or(core::ptr::null_mut(), |e| e.scratch.attn_mask.as_mut_ptr())
    })
}

/// Pointer to pre-allocated `channel_features[channel]` staging buffer (`max_seq_len * dim` `f32`s).
#[no_mangle]
pub extern "C" fn mw_channel_features_ptr(channel: u32) -> *mut f32 {
    if (channel as usize) >= NUM_CHANNELS {
        return core::ptr::null_mut();
    }
    STATE.with(|s| {
        s.borrow_mut()
            .engine
            .as_mut()
            .map_or(core::ptr::null_mut(), |e| {
                let v = &mut e.scratch.channel_features[channel as usize];
                if v.is_empty() {
                    core::ptr::null_mut()
                } else {
                    v.as_mut_ptr()
                }
            })
    })
}

/// Pointer to pre-allocated `channel_confidence[channel]` staging buffer (`max_seq_len` `f32`s).
#[no_mangle]
pub extern "C" fn mw_channel_confidence_ptr(channel: u32) -> *mut f32 {
    if (channel as usize) >= NUM_CHANNELS {
        return core::ptr::null_mut();
    }
    STATE.with(|s| {
        s.borrow_mut()
            .engine
            .as_mut()
            .map_or(core::ptr::null_mut(), |e| {
                let v = &mut e.scratch.channel_confidence[channel as usize];
                if v.is_empty() {
                    core::ptr::null_mut()
                } else {
                    v.as_mut_ptr()
                }
            })
    })
}

/// Runs one forward pass over the staged inputs. Returns `0` on success or `-1` on error.
///
/// `output_mask` uses [`output_mask`] bits to select optional heads to evaluate.
#[no_mangle]
pub extern "C" fn mw_infer(
    seq_len: u32,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
    output_mask: u32,
) -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let Some(engine) = &mut state.engine else {
            return fail(&mut state, error_code::NOT_LOADED, "no model is loaded");
        };
        let result = forward::forward(
            &engine.model,
            engine.weights.as_slice(),
            &mut engine.scratch,
            seq_len as usize,
            channel_mask,
            locale_hint,
            outcome_hint,
            output_mask,
        );
        match result {
            Ok(()) => {
                state.error_code = error_code::OK;
                state.error_message.clear();
                0
            }
            Err(err) => fail(&mut state, error_code::INVALID_ARGUMENT, err),
        }
    })
}

/// Pointer to token BIO emission logits (`seq_len * num_labels` `f32`s).
#[no_mangle]
pub extern "C" fn mw_logits_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine
            .as_ref()
            .map_or(core::ptr::null(), |e| e.scratch.logits.as_ptr())
    })
}

/// Pointer to pooled locale logits (`num_locales` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_locale_logits_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow().engine.as_ref().map_or(core::ptr::null(), |e| {
            if e.scratch.locale_logits.is_empty() {
                core::ptr::null()
            } else {
                e.scratch.locale_logits.as_ptr()
            }
        })
    })
}

/// Pointer to address-system logits (`num_address_systems` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_address_system_logits_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow().engine.as_ref().map_or(core::ptr::null(), |e| {
            if e.scratch.address_system_logits.is_empty() {
                core::ptr::null()
            } else {
                e.scratch.address_system_logits.as_ptr()
            }
        })
    })
}

/// Pointer to outcome logits (`num_outcomes` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_outcome_logits_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow().engine.as_ref().map_or(core::ptr::null(), |e| {
            if e.scratch.outcome_logits.is_empty() {
                core::ptr::null()
            } else {
                e.scratch.outcome_logits.as_ptr()
            }
        })
    })
}

/// Pointer to layer-2 grammar logits (`num_grammar_families` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_grammar_logits_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow().engine.as_ref().map_or(core::ptr::null(), |e| {
            if e.scratch.grammar_logits.is_empty() {
                core::ptr::null()
            } else {
                e.scratch.grammar_logits.as_ptr()
            }
        })
    })
}

/// Pointer to semi-Markov span scores (`seq_len * max_span * span_types` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_span_scores_ptr() -> *const f32 {
    STATE.with(|s| {
        s.borrow().engine.as_ref().map_or(core::ptr::null(), |e| {
            if e.scratch.span_scores.is_empty() {
                core::ptr::null()
            } else {
                e.scratch.span_scores.as_ptr()
            }
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::math::{
        dynamic_quantize_centered_i16, erf_f32, gelu_inplace, layer_norm_rows, softmax_inplace,
    };
    use crate::simd::{
        add_inplace_f32, dot_i16_i8, dot_i16_i8_x4, linear_qint8_prequant, vec_mat_qint8_prequant,
    };

    #[test]
    fn erf_and_gelu_match_reference() {
        let cases = [
            (0.0f32, 0.0f32),
            (0.5, 0.520_499_9),
            (-0.5, -0.520_499_9),
            (1.0, 0.842_700_8),
            (-2.0, -0.995_322_3),
            (3.5, 0.999_999_3),
        ];
        for (x, expected) in cases {
            let got = erf_f32(x);
            assert!(
                (got - expected).abs() < 1e-6,
                "erf({x}) = {got}, expected {expected}"
            );
        }
        let mut xs = [-2.0f32, -0.5, 0.0, 0.5, 2.0];
        gelu_inplace(&mut xs);
        let expected = [-0.04550026, -0.15426877, 0.0, 0.34573123, 1.9544997];
        for (g, e) in xs.iter().zip(expected.iter()) {
            assert!((g - e).abs() < 1e-5, "gelu got {g}, expected {e}");
        }
    }

    #[test]
    fn dynamic_quantize_and_linear_match_exact_integer_matmul() {
        let x = [-1.0f32, 0.0, 0.5, 1.5, -0.25, 0.75, 0.25, -0.5];
        let mut q = [0i16; 8];
        let x_scale = dynamic_quantize_centered_i16(&x, &mut q);
        assert!((x_scale - 2.5 / 255.0).abs() < 1e-7);

        let w: [i8; 16] = [
            10, -20, 30, -40, 50, -60, 70, -80, -5, 15, -25, 35, -45, 55, -65, 75,
        ];
        let bias = [0.25f32, -0.5];
        let w_scale = 0.01f32;
        let mut out = [0.0f32; 2];
        linear_qint8_prequant(&q, &w, &bias, x_scale * w_scale, 1, 8, 2, &mut out);

        for o in 0..2 {
            let dot = dot_i16_i8(&q, &w[o * 8..(o + 1) * 8]);
            let ref_val = (dot as f32) * (x_scale * w_scale) + bias[o];
            assert!((out[o] - ref_val).abs() < 1e-6);
        }
    }

    #[test]
    fn layer_norm_and_softmax_behave_accurately() {
        let src = [1.0f32, 2.0, 3.0, 4.0];
        let mut dst = [0.0f32; 4];
        layer_norm_rows(&src, &mut dst, 1, 4, &[1.0; 4], &[0.0; 4], 1e-5);
        let mean: f32 = dst.iter().sum::<f32>() / 4.0;
        assert!(mean.abs() < 1e-6);
        assert!((dst[3] + dst[0]).abs() < 1e-6);

        let mut scores = [1.0f32, 2.0, 3.0, f32::NEG_INFINITY];
        softmax_inplace(&mut scores);
        assert_eq!(scores[3], 0.0);
        assert!((scores[0] + scores[1] + scores[2] - 1.0).abs() < 1e-6);
    }

    #[test]
    fn simd_helpers_and_tiled_gemm_match_scalar_reference() {
        for &in_dim in &[37usize, 67usize, 256usize] {
            let out_dim = 35usize;
            let w: Vec<i8> = (0..out_dim * in_dim)
                .map(|i| ((i * 31 + 7) % 251) as i32 - 125)
                .map(|v| v as i8)
                .collect();
            let bias: Vec<f32> = (0..out_dim).map(|n| (n as f32 - 17.0) * 0.05).collect();
            let scale = 0.0025f32;

            for rows in 1..=17usize {
                let a: Vec<i16> = (0..rows * in_dim)
                    .map(|i| ((i * 19 + 3) % 509) as i32 - 254)
                    .map(|v| v as i16)
                    .collect();
                let mut got = vec![0.0f32; rows * out_dim];
                linear_qint8_prequant(&a, &w, &bias, scale, rows, in_dim, out_dim, &mut got);

                for m in 0..rows {
                    for n in 0..out_dim {
                        let mut s = 0i32;
                        for k in 0..in_dim {
                            s += i32::from(a[m * in_dim + k]) * i32::from(w[n * in_dim + k]);
                        }
                        let expected = (s as f32) * scale + bias[n];
                        assert!(
                            (got[m * out_dim + n] - expected).abs() < 1e-4,
                            "in_dim={in_dim} rows={rows} m={m} n={n}: got {}, expected {expected}",
                            got[m * out_dim + n]
                        );
                    }
                }
            }

            let a_vec: Vec<i16> = (0..in_dim).map(|i| ((i * 7) % 400) as i16 - 200).collect();
            let got4 = dot_i16_i8_x4(
                &a_vec,
                &w[0..in_dim],
                &w[in_dim..2 * in_dim],
                &w[2 * in_dim..3 * in_dim],
                &w[3 * in_dim..4 * in_dim],
            );
            for j in 0..4 {
                assert_eq!(
                    got4[j],
                    dot_i16_i8(&a_vec, &w[j * in_dim..(j + 1) * in_dim])
                );
            }
        }

        let g_len = 10usize;
        let cols = 35usize;
        let v_centered: Vec<i16> = (0..g_len).map(|g| (g as i16) * 25 - 100).collect();
        let w_vm: Vec<i8> = (0..g_len * cols)
            .map(|i| (((i * 17 + 11) % 251) as i32 - 125) as i8)
            .collect();
        let mut vm_out = vec![0.0f32; cols];
        vec_mat_qint8_prequant(&v_centered, &w_vm, 0.01, g_len, cols, &mut vm_out);
        for j in 0..cols {
            let mut sum = 0i32;
            for g in 0..g_len {
                sum += i32::from(v_centered[g]) * i32::from(w_vm[g * cols + j]);
            }
            assert!((vm_out[j] - (sum as f32) * 0.01).abs() < 1e-5);
        }

        let mut dst = vec![1.0f32, -2.0, 3.5, 4.25, -5.0, 0.25, 1.75, -0.5, 9.0];
        let src = vec![0.5f32, 2.0, -1.5, 0.75, 10.0, -0.25, 0.25, 1.5, -3.0];
        add_inplace_f32(&mut dst, &src);
        assert_eq!(dst, vec![1.5, 0.0, 2.0, 5.0, 5.0, 0.0, 2.0, 1.0, 6.0]);

        let mut xs: Vec<f32> = (-20..=20).map(|i| i as f32 * 0.35).collect();
        let expected_gelu: Vec<f32> = xs
            .iter()
            .map(|&v| v * 0.5 * (math::erf_f32(v * core::f32::consts::FRAC_1_SQRT_2) + 1.0))
            .collect();
        gelu_inplace(&mut xs);
        for (got, exp) in xs.iter().zip(expected_gelu.iter()) {
            assert!((got - exp).abs() < 1e-5, "gelu got {got}, expected {exp}");
        }

        let q_src: Vec<f32> = (0..37).map(|i| (i as f32 - 15.0) * 0.43).collect();
        let mut q_out = vec![0i16; q_src.len()];
        let q_scale = dynamic_quantize_centered_i16(&q_src, &mut q_out);
        assert!(q_scale > 0.0);
        for (&v, &q) in q_src.iter().zip(q_out.iter()) {
            let recon = f32::from(q) * q_scale;
            assert!((recon - v).abs() <= q_scale + 1e-5);
        }
    }

    #[test]
    fn invalid_mwn1_returns_error_not_trap() {
        assert_eq!(mw_abi_version(), ABI_VERSION);
        let ptr = mw_stage_weights(16);
        assert!(!ptr.is_null());
        assert_eq!(mw_commit_weights(), -1);
        assert_eq!(mw_error_code(), error_code::INVALID_FORMAT);
        assert!(mw_error_len() > 0);
        mw_release();
    }
}
