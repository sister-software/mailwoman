// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Zero-dependency Rust `wasm32-simd128` neural inference kernel for Mailwoman byte-stem models.
//!
//! Exports a multi-handle C ABI over linear memory with zero-copy 16-byte-aligned weight staging
//! and per-handle pre-allocated activation scratchpads reused across calls. Legacy single-engine
//! exports operate on handle `0` and remain isolated from explicitly allocated handles (`>= 1`).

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
pub const ABI_VERSION: u32 = 4;

/// Reserved handle used by legacy single-engine C-ABI exports.
pub const DEFAULT_HANDLE: u32 = 0;

/// Output selection bitflags passed to `mw_infer` and `mw_infer_for`.
///
/// BIO `logits` are computed whenever the loaded model carries a classifier head (`num_labels > 0`).
/// Omitting unused heads skips their projections while preserving bit-identical `logits`
/// (`locale_film` still runs whenever `LOCALE_HEAD` is present).
pub mod output_mask {
    pub const LOCALE: u32 = 1 << 0;
    pub const ADDRESS_SYSTEM: u32 = 1 << 1;
    pub const OUTCOME: u32 = 1 << 2;
    pub const GRAMMAR: u32 = 1 << 3;
    pub const SPAN: u32 = 1 << 4;
    pub const CORRUPTION: u32 = 1 << 5;
    pub const EMBEDDING: u32 = 1 << 6;
    pub const ENVIRONMENT: u32 = 1 << 7;
    pub const ALL: u32 =
        LOCALE | ADDRESS_SYSTEM | OUTCOME | GRAMMAR | SPAN | CORRUPTION | EMBEDDING | ENVIRONMENT;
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
struct EngineSlot {
    staged: Option<AlignedBuffer>,
    engine: Option<LoadedEngine>,
}

struct State {
    default_slot: EngineSlot,
    handles: Vec<(u32, EngineSlot)>,
    next_handle: u32,
    error_code: i32,
    error_message: String,
}

impl Default for State {
    fn default() -> Self {
        Self {
            default_slot: EngineSlot::default(),
            handles: Vec::new(),
            next_handle: 1,
            error_code: error_code::OK,
            error_message: String::new(),
        }
    }
}

impl State {
    fn slot_ref(&self, handle: u32) -> Option<&EngineSlot> {
        if handle == DEFAULT_HANDLE {
            return Some(&self.default_slot);
        }
        self.handles
            .iter()
            .find(|(id, _)| *id == handle)
            .map(|(_, slot)| slot)
    }

    fn slot_mut(&mut self, handle: u32) -> Option<&mut EngineSlot> {
        if handle == DEFAULT_HANDLE {
            return Some(&mut self.default_slot);
        }
        self.handles
            .iter_mut()
            .find(|(id, _)| *id == handle)
            .map(|(_, slot)| slot)
    }

    fn engine_ref(&self, handle: u32) -> Option<&LoadedEngine> {
        self.slot_ref(handle).and_then(|s| s.engine.as_ref())
    }

    fn engine_mut(&mut self, handle: u32) -> Option<&mut LoadedEngine> {
        self.slot_mut(handle).and_then(|s| s.engine.as_mut())
    }

    fn clear_error(&mut self) {
        self.error_code = error_code::OK;
        self.error_message.clear();
    }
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

/// Allocates a new independent engine handle (`>= 1`) whose staged weights, loaded model,
/// and activation scratchpad stay isolated from all other handles.
#[no_mangle]
pub extern "C" fn mw_alloc_handle() -> u32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let mut id = state.next_handle;
        loop {
            if id == DEFAULT_HANDLE {
                id = 1;
            }
            if !state.handles.iter().any(|(existing, _)| *existing == id) {
                break;
            }
            id = id.wrapping_add(1);
        }
        state.next_handle = id.wrapping_add(1);
        if state.next_handle == DEFAULT_HANDLE {
            state.next_handle = 1;
        }
        state.handles.push((id, EngineSlot::default()));
        state.clear_error();
        id
    })
}

/// Releases a handle and frees its weights and scratchpad without affecting other handles.
///
/// Handle `0` clears the legacy default slot and stays reusable. Returns `0` on success or `-1`
/// if `handle` does not exist.
#[no_mangle]
pub extern "C" fn mw_drop_handle(handle: u32) -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        if handle == DEFAULT_HANDLE {
            state.default_slot.staged = None;
            state.default_slot.engine = None;
            state.clear_error();
            return 0;
        }
        if let Some(pos) = state.handles.iter().position(|(id, _)| *id == handle) {
            state.handles.swap_remove(pos);
            state.clear_error();
            0
        } else {
            fail(
                &mut state,
                error_code::INVALID_ARGUMENT,
                format!("unknown engine handle {handle}"),
            )
        }
    })
}

/// Allocates a 16-byte-aligned staging buffer of `byte_len` bytes for `handle`.
///
/// Only drops a prior loaded model in `handle`'s own slot so sibling handles remain intact.
#[no_mangle]
pub extern "C" fn mw_stage_weights_for(handle: u32, byte_len: usize) -> *mut u8 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let Some(slot) = state.slot_mut(handle) else {
            fail(
                &mut state,
                error_code::INVALID_ARGUMENT,
                format!("unknown engine handle {handle}"),
            );
            return core::ptr::null_mut();
        };
        // Drop any prior model in this handle's slot first so peak memory does not hold two copies
        // for the same handle while leaving every other handle untouched.
        slot.engine = None;
        let mut buf = AlignedBuffer::new(byte_len);
        let ptr = buf.as_mut_ptr();
        slot.staged = Some(buf);
        state.clear_error();
        ptr
    })
}

/// Validates the staged `MWN1` buffer for `handle` in place (zero copy) and allocates its scratchpad.
/// Returns `0` on success or `-1` on error.
#[no_mangle]
pub extern "C" fn mw_commit_weights_for(handle: u32) -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let staged = match state.slot_mut(handle) {
            Some(slot) => slot.staged.take(),
            None => {
                return fail(
                    &mut state,
                    error_code::INVALID_ARGUMENT,
                    format!("unknown engine handle {handle}"),
                );
            }
        };
        let Some(weights) = staged else {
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
        if let Some(slot) = state.slot_mut(handle) {
            slot.engine = Some(LoadedEngine {
                weights,
                model,
                scratch,
            });
        }
        state.clear_error();
        0
    })
}

/// Reads a `u32` configuration field from the model loaded on `handle`.
#[no_mangle]
pub extern "C" fn mw_config_u32_for(handle: u32, field: u32) -> u32 {
    STATE.with(|s| {
        let state = s.borrow();
        let Some(engine) = state.engine_ref(handle) else {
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
            20 => c.effective_embedding_dim() as u32,
            21 => c.num_corruption_classes as u32,
            22 => c.corruption_bottleneck_dim as u32,
            23 => c.environment_dim as u32,
            _ => 0,
        }
    })
}

/// Returns total pre-allocated scratchpad + staging byte size for `handle`.
#[no_mangle]
pub extern "C" fn mw_scratch_bytes_for(handle: u32) -> usize {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(0, |e| e.scratch.total_bytes())
    })
}

/// Pointer to pre-allocated `byte_ids` staging buffer for `handle`.
#[no_mangle]
pub extern "C" fn mw_byte_ids_ptr_for(handle: u32) -> *mut u16 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
            .map_or(core::ptr::null_mut(), |e| e.scratch.byte_ids.as_mut_ptr())
    })
}

/// Pointer to pre-allocated `case_ids` staging buffer for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_case_ids_ptr_for(handle: u32) -> *mut u8 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
            .map_or(core::ptr::null_mut(), |e| {
                if e.scratch.case_ids.is_empty() {
                    core::ptr::null_mut()
                } else {
                    e.scratch.case_ids.as_mut_ptr()
                }
            })
    })
}

/// Pointer to pre-allocated `boundary_ids` staging buffer for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_boundary_ids_ptr_for(handle: u32) -> *mut u8 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
            .map_or(core::ptr::null_mut(), |e| {
                if e.scratch.boundary_ids.is_empty() {
                    core::ptr::null_mut()
                } else {
                    e.scratch.boundary_ids.as_mut_ptr()
                }
            })
    })
}

/// Pointer to pre-allocated `attn_mask` staging buffer for `handle`.
#[no_mangle]
pub extern "C" fn mw_attn_mask_ptr_for(handle: u32) -> *mut u8 {
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
            .map_or(core::ptr::null_mut(), |e| e.scratch.attn_mask.as_mut_ptr())
    })
}

/// Pointer to pre-allocated `channel_features[channel]` staging buffer for `handle`.
#[no_mangle]
pub extern "C" fn mw_channel_features_ptr_for(handle: u32, channel: u32) -> *mut f32 {
    if (channel as usize) >= NUM_CHANNELS {
        return core::ptr::null_mut();
    }
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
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

/// Pointer to pre-allocated `channel_confidence[channel]` staging buffer for `handle`.
#[no_mangle]
pub extern "C" fn mw_channel_confidence_ptr_for(handle: u32, channel: u32) -> *mut f32 {
    if (channel as usize) >= NUM_CHANNELS {
        return core::ptr::null_mut();
    }
    STATE.with(|s| {
        s.borrow_mut()
            .engine_mut(handle)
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

/// Runs one forward pass over the staged inputs of `handle`. Returns `0` on success or `-1` on error.
///
/// `output_mask` uses [`output_mask`] bits to select optional heads to evaluate.
#[no_mangle]
pub extern "C" fn mw_infer_for(
    handle: u32,
    seq_len: u32,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
    output_mask: u32,
) -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let result = match state.slot_mut(handle) {
            None => {
                return fail(
                    &mut state,
                    error_code::INVALID_ARGUMENT,
                    format!("unknown engine handle {handle}"),
                );
            }
            Some(slot) => {
                let Some(engine) = &mut slot.engine else {
                    return fail(&mut state, error_code::NOT_LOADED, "no model is loaded");
                };
                forward::forward(
                    &engine.model,
                    engine.weights.as_slice(),
                    &mut engine.scratch,
                    seq_len as usize,
                    channel_mask,
                    locale_hint,
                    outcome_hint,
                    output_mask,
                )
            }
        };
        match result {
            Ok(()) => {
                state.clear_error();
                0
            }
            Err(err) => fail(&mut state, error_code::INVALID_ARGUMENT, err),
        }
    })
}

/// Runs an embedding forward pass on `handle`, writing the pooled/projected vector to the
/// handle's embedding output buffer (`mw_embedding_ptr_for`). Returns `0` on success or `-1` on error.
#[no_mangle]
pub extern "C" fn mw_embed_for(
    handle: u32,
    seq_len: u32,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
) -> i32 {
    STATE.with(|s| {
        let mut state = s.borrow_mut();
        let result = match state.slot_mut(handle) {
            None => {
                return fail(
                    &mut state,
                    error_code::INVALID_ARGUMENT,
                    format!("unknown engine handle {handle}"),
                );
            }
            Some(slot) => {
                let Some(engine) = &mut slot.engine else {
                    return fail(&mut state, error_code::NOT_LOADED, "no model is loaded");
                };
                if !engine.model.config.has_embedding() {
                    return fail(
                        &mut state,
                        error_code::INVALID_ARGUMENT,
                        "loaded MWN1 model does not declare an embedding output",
                    );
                }
                forward::forward(
                    &engine.model,
                    engine.weights.as_slice(),
                    &mut engine.scratch,
                    seq_len as usize,
                    channel_mask,
                    locale_hint,
                    outcome_hint,
                    output_mask::EMBEDDING,
                )
            }
        };
        match result {
            Ok(()) => {
                state.clear_error();
                0
            }
            Err(err) => fail(&mut state, error_code::INVALID_ARGUMENT, err),
        }
    })
}

/// Pointer to token BIO emission logits for `handle` (`seq_len * num_labels` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.logits.as_ptr()
                }
            })
    })
}

/// Pointer to pooled locale logits for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_locale_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.locale_logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.locale_logits.as_ptr()
                }
            })
    })
}

/// Pointer to address-system logits for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_address_system_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.address_system_logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.address_system_logits.as_ptr()
                }
            })
    })
}

/// Pointer to outcome logits for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_outcome_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.outcome_logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.outcome_logits.as_ptr()
                }
            })
    })
}

/// Pointer to layer-2 grammar logits for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_grammar_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.grammar_logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.grammar_logits.as_ptr()
                }
            })
    })
}

/// Pointer to semi-Markov span scores for `handle`, or null if absent.
#[no_mangle]
pub extern "C" fn mw_span_scores_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.span_scores.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.span_scores.as_ptr()
                }
            })
    })
}

/// Pointer to pooled/projected sequence embedding for `handle` (`embedding_dim` `f32`s), or null if absent.
#[no_mangle]
pub extern "C" fn mw_embedding_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.embedding.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.embedding.as_ptr()
                }
            })
    })
}

/// Length (`f32` element count) of the embedding output buffer for `handle`, or `0` if absent.
#[no_mangle]
pub extern "C" fn mw_embedding_dim_for(handle: u32) -> u32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(0, |e| e.scratch.embedding.len() as u32)
    })
}

/// Pointer to per-token auxiliary corruption logits for `handle` (`seq_len * num_corruption_classes` `f32`s),
/// or null if absent.
#[no_mangle]
pub extern "C" fn mw_corruption_logits_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.corruption_logits.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.corruption_logits.as_ptr()
                }
            })
    })
}

/// Pointer to continuous environment-head predictions for `handle` (`environment_dim` `f32`s),
/// or null if absent.
#[no_mangle]
pub extern "C" fn mw_environment_preds_ptr_for(handle: u32) -> *const f32 {
    STATE.with(|s| {
        s.borrow()
            .engine_ref(handle)
            .map_or(core::ptr::null(), |e| {
                if e.scratch.environment_preds.is_empty() {
                    core::ptr::null()
                } else {
                    e.scratch.environment_preds.as_ptr()
                }
            })
    })
}

// ---------------------------------------------------------------------------
// Backwards-compatible legacy single-engine C-ABI exports (bound to handle 0)
// ---------------------------------------------------------------------------

/// Allocates a 16-byte-aligned staging buffer of `byte_len` bytes on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_stage_weights(byte_len: usize) -> *mut u8 {
    mw_stage_weights_for(DEFAULT_HANDLE, byte_len)
}

/// Validates the staged `MWN1` buffer on the default handle (`0`) in place (zero copy).
#[no_mangle]
pub extern "C" fn mw_commit_weights() -> i32 {
    mw_commit_weights_for(DEFAULT_HANDLE)
}

/// Releases the loaded model weights and scratchpad on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_release() {
    let _ = mw_drop_handle(DEFAULT_HANDLE);
}

/// Reads a `u32` configuration field from the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_config_u32(field: u32) -> u32 {
    mw_config_u32_for(DEFAULT_HANDLE, field)
}

/// Returns total pre-allocated scratchpad + staging byte size on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_scratch_bytes() -> usize {
    mw_scratch_bytes_for(DEFAULT_HANDLE)
}

/// Pointer to pre-allocated `byte_ids` staging buffer on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_byte_ids_ptr() -> *mut u16 {
    mw_byte_ids_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to pre-allocated `case_ids` staging buffer on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_case_ids_ptr() -> *mut u8 {
    mw_case_ids_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to pre-allocated `boundary_ids` staging buffer on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_boundary_ids_ptr() -> *mut u8 {
    mw_boundary_ids_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to pre-allocated `attn_mask` staging buffer on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_attn_mask_ptr() -> *mut u8 {
    mw_attn_mask_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to pre-allocated `channel_features[channel]` staging buffer on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_channel_features_ptr(channel: u32) -> *mut f32 {
    mw_channel_features_ptr_for(DEFAULT_HANDLE, channel)
}

/// Pointer to pre-allocated `channel_confidence[channel]` staging buffer on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_channel_confidence_ptr(channel: u32) -> *mut f32 {
    mw_channel_confidence_ptr_for(DEFAULT_HANDLE, channel)
}

/// Runs one forward pass over the staged inputs of the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_infer(
    seq_len: u32,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
    output_mask: u32,
) -> i32 {
    mw_infer_for(
        DEFAULT_HANDLE,
        seq_len,
        channel_mask,
        locale_hint,
        outcome_hint,
        output_mask,
    )
}

/// Runs an embedding forward pass on the default handle (`0`).
#[no_mangle]
pub extern "C" fn mw_embed(
    seq_len: u32,
    channel_mask: u32,
    locale_hint: i32,
    outcome_hint: i32,
) -> i32 {
    mw_embed_for(
        DEFAULT_HANDLE,
        seq_len,
        channel_mask,
        locale_hint,
        outcome_hint,
    )
}

/// Pointer to token BIO emission logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_logits_ptr() -> *const f32 {
    mw_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to pooled locale logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_locale_logits_ptr() -> *const f32 {
    mw_locale_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to address-system logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_address_system_logits_ptr() -> *const f32 {
    mw_address_system_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to outcome logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_outcome_logits_ptr() -> *const f32 {
    mw_outcome_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to layer-2 grammar logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_grammar_logits_ptr() -> *const f32 {
    mw_grammar_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to semi-Markov span scores on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_span_scores_ptr() -> *const f32 {
    mw_span_scores_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to sequence embedding on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_embedding_ptr() -> *const f32 {
    mw_embedding_ptr_for(DEFAULT_HANDLE)
}

/// Length (`f32` element count) of the embedding buffer on the default handle (`0`), or `0`.
#[no_mangle]
pub extern "C" fn mw_embedding_dim() -> u32 {
    mw_embedding_dim_for(DEFAULT_HANDLE)
}

/// Pointer to per-token corruption logits on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_corruption_logits_ptr() -> *const f32 {
    mw_corruption_logits_ptr_for(DEFAULT_HANDLE)
}

/// Pointer to environment-head predictions on the default handle (`0`), or null if absent.
#[no_mangle]
pub extern "C" fn mw_environment_preds_ptr() -> *const f32 {
    mw_environment_preds_ptr_for(DEFAULT_HANDLE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::{
        flags, tensor_id, DType, FORMAT_VERSION, HEADER_AND_CONFIG_BYTES, MAGIC, MAX_BYTE_CONVS,
        TENSOR_ENTRY_BYTES,
    };
    use crate::math::{
        dynamic_quantize_centered_i16, erf_f32, gelu_inplace, layer_norm_rows, softmax_inplace,
    };
    use crate::simd::{
        add_inplace_f32, dot_i16_i8, dot_i16_i8_x4, linear_qint8_prequant, vec_mat_qint8_prequant,
    };

    struct SyntheticTensor {
        id: u32,
        index: u32,
        dtype: DType,
        scale: f32,
        zero_point: i32,
        dims: [u32; 3],
        bytes: Vec<u8>,
    }

    struct SyntheticModelSpec {
        seed: u32,
        flags: u32,
        hidden: usize,
        num_layers: usize,
        num_heads: usize,
        intermediate: usize,
        max_seq_len: usize,
        byte_window: usize,
        num_labels: usize,
        include_classifier_tensors: bool,
        embedding_dim: usize,
        include_embedding_proj: bool,
        num_corruption_classes: usize,
        corruption_bottleneck_dim: usize,
        include_locale_head: bool,
        environment_dim: usize,
    }

    fn align16(n: usize) -> usize {
        (n + 15) & !15
    }

    struct SyntheticBuilder {
        rng: u32,
        tensors: Vec<SyntheticTensor>,
    }

    impl SyntheticBuilder {
        fn new(seed: u32) -> Self {
            Self {
                rng: seed.max(1),
                tensors: Vec::new(),
            }
        }

        fn next_u32(&mut self) -> u32 {
            self.rng = self.rng.wrapping_add(0x6d2b_79f5);
            let mut t = (self.rng ^ (self.rng >> 15)).wrapping_mul(1 | self.rng);
            t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
            t ^ (t >> 14)
        }

        fn push_i8(&mut self, id: u32, index: u32, d0: usize, d1: usize, d2: usize) {
            let len = d0 * d1.max(1) * d2.max(1);
            let mut bytes = Vec::with_capacity(len);
            for _ in 0..len {
                let v = ((self.next_u32() % 61) as i32 - 30) as i8;
                bytes.push(v as u8);
            }
            self.tensors.push(SyntheticTensor {
                id,
                index,
                dtype: DType::I8,
                scale: 0.01,
                zero_point: 0,
                dims: [d0 as u32, d1 as u32, d2 as u32],
                bytes,
            });
        }

        fn push_u8(&mut self, id: u32, index: u32, d0: usize, d1: usize) {
            let len = d0 * d1;
            let mut bytes = Vec::with_capacity(len);
            for _ in 0..len {
                bytes.push((96 + (self.next_u32() % 64)) as u8);
            }
            self.tensors.push(SyntheticTensor {
                id,
                index,
                dtype: DType::U8,
                scale: 0.01,
                zero_point: 128,
                dims: [d0 as u32, d1 as u32, 0],
                bytes,
            });
        }

        fn push_f32(&mut self, id: u32, index: u32, len: usize, constant: Option<f32>) {
            let mut bytes = Vec::with_capacity(len * 4);
            for _ in 0..len {
                let v =
                    constant.unwrap_or_else(|| ((self.next_u32() % 21) as i32 - 10) as f32 * 0.01);
                bytes.extend_from_slice(&v.to_le_bytes());
            }
            self.tensors.push(SyntheticTensor {
                id,
                index,
                dtype: DType::F32,
                scale: 1.0,
                zero_point: 0,
                dims: [len as u32, 0, 0],
                bytes,
            });
        }
    }

    fn build_synthetic_mwn1(spec: &SyntheticModelSpec) -> Vec<u8> {
        let mut b = SyntheticBuilder::new(spec.seed);

        let h = spec.hidden;
        let inter = spec.intermediate;
        let byte_vocab = 257usize;
        let byte_embed = 16usize;
        let conv_kernels = [1usize, 3usize];
        let conv_out = [8usize, 8usize];
        let stem_w = 16usize;
        let rel_pos_max_dist = 4usize;
        let num_locales = if spec.include_locale_head { 3usize } else { 0 };

        b.push_u8(tensor_id::BYTE_EMBEDDINGS_WEIGHT, 0, byte_vocab, byte_embed);
        for i in 0..conv_kernels.len() {
            b.push_i8(
                tensor_id::BYTE_CONV_WEIGHT,
                i as u32,
                conv_out[i],
                conv_kernels[i],
                byte_embed,
            );
            b.push_f32(tensor_id::BYTE_CONV_BIAS, i as u32, conv_out[i], None);
        }
        b.push_i8(tensor_id::BYTE_PROJ_WEIGHT, 0, h, stem_w, 0);
        b.push_f32(tensor_id::BYTE_PROJ_BIAS, 0, h, None);
        if (spec.flags & flags::CASE_EMBEDDINGS) != 0 {
            b.push_u8(tensor_id::CASE_EMBEDDINGS_WEIGHT, 0, 6, h);
        }
        if (spec.flags & flags::BOUNDARY_EMBEDDINGS) != 0 {
            b.push_u8(tensor_id::BOUNDARY_EMBEDDINGS_WEIGHT, 0, 17, h);
        }
        b.push_f32(tensor_id::INPUT_LN_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::INPUT_LN_BIAS, 0, h, Some(0.0));

        let has_rel_pos = (spec.flags & flags::REL_POS_BIAS) != 0;
        for l in 0..spec.num_layers {
            b.push_f32(tensor_id::BLOCK_LN1_WEIGHT, l as u32, h, Some(1.0));
            b.push_f32(tensor_id::BLOCK_LN1_BIAS, l as u32, h, Some(0.0));
            b.push_i8(tensor_id::BLOCK_ATTN_IN_PROJ_WEIGHT, l as u32, 3 * h, h, 0);
            b.push_f32(tensor_id::BLOCK_ATTN_IN_PROJ_BIAS, l as u32, 3 * h, None);
            if has_rel_pos {
                b.push_u8(
                    tensor_id::BLOCK_ATTN_REL_POS_BIAS,
                    l as u32,
                    2 * rel_pos_max_dist + 1,
                    spec.num_heads,
                );
            }
            b.push_i8(tensor_id::BLOCK_ATTN_OUT_PROJ_WEIGHT, l as u32, h, h, 0);
            b.push_f32(tensor_id::BLOCK_ATTN_OUT_PROJ_BIAS, l as u32, h, None);
            b.push_f32(tensor_id::BLOCK_LN2_WEIGHT, l as u32, h, Some(1.0));
            b.push_f32(tensor_id::BLOCK_LN2_BIAS, l as u32, h, Some(0.0));
            b.push_i8(tensor_id::BLOCK_FF0_WEIGHT, l as u32, inter, h, 0);
            b.push_f32(tensor_id::BLOCK_FF0_BIAS, l as u32, inter, None);
            b.push_i8(tensor_id::BLOCK_FF3_WEIGHT, l as u32, h, inter, 0);
            b.push_f32(tensor_id::BLOCK_FF3_BIAS, l as u32, h, None);
        }

        b.push_f32(tensor_id::FINAL_LN_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::FINAL_LN_BIAS, 0, h, Some(0.0));

        if spec.include_locale_head {
            b.push_i8(tensor_id::LOCALE_HEAD_WEIGHT, 0, num_locales, h, 0);
            b.push_f32(tensor_id::LOCALE_HEAD_BIAS, 0, num_locales, None);
            b.push_i8(tensor_id::LOCALE_FILM_WEIGHT, 0, 2 * h, h, 0);
            b.push_f32(tensor_id::LOCALE_FILM_BIAS, 0, 2 * h, None);
        }

        if spec.include_classifier_tensors && spec.num_labels > 0 {
            b.push_i8(tensor_id::CLASSIFIER_WEIGHT, 0, spec.num_labels, h, 0);
            b.push_f32(tensor_id::CLASSIFIER_BIAS, 0, spec.num_labels, None);
        }

        if spec.include_embedding_proj && spec.embedding_dim > 0 {
            b.push_i8(
                tensor_id::EMBEDDING_PROJ_WEIGHT,
                0,
                spec.embedding_dim,
                h,
                0,
            );
            b.push_f32(tensor_id::EMBEDDING_PROJ_BIAS, 0, spec.embedding_dim, None);
        }

        if (spec.flags & flags::CORRUPTION_HEAD) != 0 && spec.num_corruption_classes > 0 {
            if spec.corruption_bottleneck_dim > 0 {
                let bn = spec.corruption_bottleneck_dim;
                b.push_i8(tensor_id::CORRUPTION_BOTTLENECK_WEIGHT, 0, bn, h, 0);
                b.push_f32(tensor_id::CORRUPTION_BOTTLENECK_BIAS, 0, bn, None);
                b.push_i8(
                    tensor_id::CORRUPTION_HEAD_WEIGHT,
                    0,
                    spec.num_corruption_classes,
                    bn,
                    0,
                );
                b.push_f32(
                    tensor_id::CORRUPTION_HEAD_BIAS,
                    0,
                    spec.num_corruption_classes,
                    None,
                );
            } else {
                b.push_i8(
                    tensor_id::CORRUPTION_HEAD_WEIGHT,
                    0,
                    spec.num_corruption_classes,
                    h,
                    0,
                );
                b.push_f32(
                    tensor_id::CORRUPTION_HEAD_BIAS,
                    0,
                    spec.num_corruption_classes,
                    None,
                );
            }
        }

        if (spec.flags & flags::ENVIRONMENT_HEAD) != 0 && spec.environment_dim > 0 {
            b.push_i8(
                tensor_id::ENVIRONMENT_HEAD_WEIGHT,
                0,
                spec.environment_dim,
                h,
                0,
            );
            b.push_f32(
                tensor_id::ENVIRONMENT_HEAD_BIAS,
                0,
                spec.environment_dim,
                None,
            );
        }

        let tensors = b.tensors;

        let header_bytes = align16(HEADER_AND_CONFIG_BYTES + tensors.len() * TENSOR_ENTRY_BYTES);
        let mut cursor = header_bytes;
        let mut offsets = Vec::with_capacity(tensors.len());
        for t in &tensors {
            offsets.push(cursor);
            cursor = align16(cursor + t.bytes.len());
        }

        let mut out = vec![0u8; cursor];
        out[0..4].copy_from_slice(&MAGIC);
        out[4..8].copy_from_slice(&FORMAT_VERSION.to_le_bytes());
        out[8..12].copy_from_slice(&spec.flags.to_le_bytes());
        out[12..16].copy_from_slice(&(header_bytes as u32).to_le_bytes());

        let write_u32 = |buf: &mut [u8], idx: usize, val: u32| {
            let off = 16 + idx * 4;
            buf[off..off + 4].copy_from_slice(&val.to_le_bytes());
        };
        let write_f32 = |buf: &mut [u8], idx: usize, val: f32| {
            let off = 16 + idx * 4;
            buf[off..off + 4].copy_from_slice(&val.to_le_bytes());
        };

        write_u32(&mut out, 0, h as u32);
        write_u32(&mut out, 1, spec.num_layers as u32);
        write_u32(&mut out, 2, spec.num_heads as u32);
        write_u32(&mut out, 3, inter as u32);
        write_u32(&mut out, 4, spec.max_seq_len as u32);
        write_u32(&mut out, 5, byte_vocab as u32);
        write_u32(&mut out, 6, byte_embed as u32);
        write_u32(&mut out, 7, spec.byte_window as u32);
        write_u32(&mut out, 8, 256);
        write_u32(&mut out, 9, conv_kernels.len() as u32);
        for i in 0..MAX_BYTE_CONVS {
            write_u32(&mut out, 10 + i, *conv_kernels.get(i).unwrap_or(&0) as u32);
            write_u32(&mut out, 18 + i, *conv_out.get(i).unwrap_or(&0) as u32);
        }
        write_f32(&mut out, 33, 0.5);
        write_u32(&mut out, 34, rel_pos_max_dist as u32);
        write_u32(&mut out, 40, num_locales as u32);
        write_u32(&mut out, 43, spec.num_labels as u32);
        write_f32(&mut out, 47, 1e-5);
        write_u32(&mut out, 48, tensors.len() as u32);
        write_u32(&mut out, 49, spec.embedding_dim as u32);
        write_u32(&mut out, 50, spec.num_corruption_classes as u32);
        write_u32(&mut out, 51, spec.corruption_bottleneck_dim as u32);

        for (i, t) in tensors.iter().enumerate() {
            let base = HEADER_AND_CONFIG_BYTES + i * TENSOR_ENTRY_BYTES;
            out[base..base + 4].copy_from_slice(&t.id.to_le_bytes());
            out[base + 4..base + 8].copy_from_slice(&t.index.to_le_bytes());
            out[base + 8..base + 12].copy_from_slice(&(t.dtype as u32).to_le_bytes());
            out[base + 12..base + 16].copy_from_slice(&t.scale.to_le_bytes());
            out[base + 16..base + 20].copy_from_slice(&t.zero_point.to_le_bytes());
            out[base + 20..base + 24].copy_from_slice(&t.dims[0].to_le_bytes());
            out[base + 24..base + 28].copy_from_slice(&t.dims[1].to_le_bytes());
            out[base + 28..base + 32].copy_from_slice(&t.dims[2].to_le_bytes());
            out[base + 32..base + 40].copy_from_slice(&(offsets[i] as u64).to_le_bytes());
            out[base + 40..base + 48].copy_from_slice(&(t.bytes.len() as u64).to_le_bytes());
            out[offsets[i]..offsets[i] + t.bytes.len()].copy_from_slice(&t.bytes);
        }

        out
    }

    fn load_into_handle(handle: u32, model_bytes: &[u8]) -> i32 {
        let ptr = mw_stage_weights_for(handle, model_bytes.len());
        assert!(!ptr.is_null());
        unsafe {
            core::ptr::copy_nonoverlapping(model_bytes.as_ptr(), ptr, model_bytes.len());
        }
        mw_commit_weights_for(handle)
    }

    fn stage_ascii_tokens(handle: u32, tokens: &[&str], byte_window: usize) {
        let seq_len = tokens.len();
        let byte_ptr = mw_byte_ids_ptr_for(handle);
        let mask_ptr = mw_attn_mask_ptr_for(handle);
        assert!(!byte_ptr.is_null());
        assert!(!mask_ptr.is_null());
        let byte_buf = unsafe { core::slice::from_raw_parts_mut(byte_ptr, seq_len * byte_window) };
        let mask_buf = unsafe { core::slice::from_raw_parts_mut(mask_ptr, seq_len) };
        byte_buf.fill(256);
        mask_buf.fill(1);
        for (u, tok) in tokens.iter().enumerate() {
            for (b, &byte) in tok.as_bytes().iter().take(byte_window).enumerate() {
                byte_buf[u * byte_window + b] = u16::from(byte);
            }
        }
    }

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

    #[test]
    fn parser_retriever_parser_multi_handle_parity_is_bit_identical() {
        let parser_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 101,
            flags: flags::REL_POS_BIAS | flags::LOCALE_HEAD,
            hidden: 16,
            num_layers: 2,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: true,
            environment_dim: 0,
        });
        let retriever_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 202,
            flags: flags::REL_POS_BIAS | flags::EMBEDDING_HEAD | flags::EMBEDDING_L2_NORM,
            hidden: 16,
            num_layers: 2,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 0,
            include_classifier_tensors: false,
            embedding_dim: 8,
            include_embedding_proj: true,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });

        let h_parser = mw_alloc_handle();
        let h_retriever = mw_alloc_handle();
        assert_ne!(h_parser, DEFAULT_HANDLE);
        assert_ne!(h_retriever, DEFAULT_HANDLE);
        assert_ne!(h_parser, h_retriever);

        assert_eq!(load_into_handle(h_parser, &parser_bytes), 0);
        assert_eq!(load_into_handle(h_retriever, &retriever_bytes), 0);

        // Verify handle isolation against legacy default handle staging + release.
        let legacy_ptr = mw_stage_weights(parser_bytes.len());
        unsafe {
            core::ptr::copy_nonoverlapping(parser_bytes.as_ptr(), legacy_ptr, parser_bytes.len());
        }
        assert_eq!(mw_commit_weights(), 0);
        mw_release();

        // 1. Parser run #1.
        let parser_tokens = ["15860", "NE", "One", "Microsoft", "Way"];
        stage_ascii_tokens(h_parser, &parser_tokens, 8);
        assert_eq!(
            mw_infer_for(
                h_parser,
                parser_tokens.len() as u32,
                0,
                -1,
                -1,
                output_mask::ALL,
            ),
            0
        );
        let logits_1 = unsafe {
            core::slice::from_raw_parts(mw_logits_ptr_for(h_parser), parser_tokens.len() * 5)
        }
        .to_vec();
        let locale_1 =
            unsafe { core::slice::from_raw_parts(mw_locale_logits_ptr_for(h_parser), 3) }.to_vec();
        assert!(mw_embedding_ptr_for(h_parser).is_null());
        assert_eq!(mw_embedding_dim_for(h_parser), 0);

        // 2. Retriever embedding run on second handle.
        assert!(mw_logits_ptr_for(h_retriever).is_null());
        assert_eq!(mw_embedding_dim_for(h_retriever), 8);
        let query_tokens = ["One", "Microwsoft", "Redmund"];
        stage_ascii_tokens(h_retriever, &query_tokens, 8);
        assert_eq!(
            mw_embed_for(h_retriever, query_tokens.len() as u32, 0, -1, -1),
            0
        );
        let emb_ptr = mw_embedding_ptr_for(h_retriever);
        assert!(!emb_ptr.is_null());
        let emb = unsafe { core::slice::from_raw_parts(emb_ptr, 8) };
        let norm_sq: f32 = emb.iter().map(|v| v * v).sum();
        assert!(
            (norm_sq.sqrt() - 1.0).abs() < 1e-5,
            "expected unit L2 norm, got {}",
            norm_sq.sqrt()
        );

        // 3. Parser run #2 on the original handle after retriever execution.
        stage_ascii_tokens(h_parser, &parser_tokens, 8);
        assert_eq!(
            mw_infer_for(
                h_parser,
                parser_tokens.len() as u32,
                0,
                -1,
                -1,
                output_mask::ALL,
            ),
            0
        );
        let logits_2 = unsafe {
            core::slice::from_raw_parts(mw_logits_ptr_for(h_parser), parser_tokens.len() * 5)
        }
        .to_vec();
        let locale_2 =
            unsafe { core::slice::from_raw_parts(mw_locale_logits_ptr_for(h_parser), 3) }.to_vec();

        let bits_1: Vec<u32> = logits_1.iter().map(|v| v.to_bits()).collect();
        let bits_2: Vec<u32> = logits_2.iter().map(|v| v.to_bits()).collect();
        assert_eq!(bits_1, bits_2);
        assert_eq!(
            locale_1.iter().map(|v| v.to_bits()).collect::<Vec<_>>(),
            locale_2.iter().map(|v| v.to_bits()).collect::<Vec<_>>(),
        );

        // Dropping retriever must not disturb parser handle.
        assert_eq!(mw_drop_handle(h_retriever), 0);
        assert_eq!(mw_drop_handle(h_retriever), -1);
        assert_eq!(mw_error_code(), error_code::INVALID_ARGUMENT);
        assert_eq!(
            mw_infer_for(
                h_parser,
                parser_tokens.len() as u32,
                0,
                -1,
                -1,
                output_mask::ALL,
            ),
            0
        );
        assert_eq!(mw_drop_handle(h_parser), 0);
    }

    #[test]
    fn optional_classifier_validation_accepts_encoder_only_and_rejects_corrupt_parser() {
        // Valid encoder-only model with mean-pooling directly (no projection tensors).
        let mean_only = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 303,
            flags: flags::REL_POS_BIAS | flags::EMBEDDING_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 0,
            include_classifier_tensors: false,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        let h = mw_alloc_handle();
        assert_eq!(load_into_handle(h, &mean_only), 0);
        assert_eq!(mw_embedding_dim_for(h), 16);
        assert!(mw_logits_ptr_for(h).is_null());
        stage_ascii_tokens(h, &["Main", "St"], 8);
        assert_eq!(mw_embed_for(h, 2, 0, -1, -1), 0);
        let emb = unsafe { core::slice::from_raw_parts(mw_embedding_ptr_for(h), 16) };
        assert!(emb.iter().all(|v| v.is_finite()));
        assert_eq!(mw_drop_handle(h), 0);

        // Corrupt parser declaring num_labels > 0 without classifier tensors MUST be rejected.
        let corrupt_parser = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 404,
            flags: flags::REL_POS_BIAS,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: false,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        assert!(ParsedModel::parse(&corrupt_parser).is_err());

        // Corrupt encoder declaring projected embedding_dim != hidden_size without projection tensors MUST be rejected.
        let corrupt_embed = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 505,
            flags: flags::REL_POS_BIAS | flags::EMBEDDING_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 0,
            include_classifier_tensors: false,
            embedding_dim: 8,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        assert!(ParsedModel::parse(&corrupt_embed).is_err());
    }

    #[test]
    fn corruption_head_direct_and_bottleneck_preserve_bio_logits() {
        let base_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 707,
            flags: flags::REL_POS_BIAS,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        let direct_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 707,
            flags: flags::REL_POS_BIAS | flags::CORRUPTION_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 12,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        let bottleneck_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 707,
            flags: flags::REL_POS_BIAS | flags::CORRUPTION_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 12,
            corruption_bottleneck_dim: 8,
            include_locale_head: false,
            environment_dim: 0,
        });

        let h_base = mw_alloc_handle();
        let h_direct = mw_alloc_handle();
        let h_bn = mw_alloc_handle();
        assert_eq!(load_into_handle(h_base, &base_bytes), 0);
        assert_eq!(load_into_handle(h_direct, &direct_bytes), 0);
        assert_eq!(load_into_handle(h_bn, &bottleneck_bytes), 0);

        let tokens = ["1600", "Pennsylvania", "Ave"];
        for &h in &[h_base, h_direct, h_bn] {
            stage_ascii_tokens(h, &tokens, 8);
            assert_eq!(
                mw_infer_for(h, tokens.len() as u32, 0, -1, -1, output_mask::ALL),
                0
            );
        }

        let base_logits =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h_base), tokens.len() * 5) };
        let direct_logits =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h_direct), tokens.len() * 5) };
        let bn_logits =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h_bn), tokens.len() * 5) };
        assert_eq!(base_logits, direct_logits);
        assert_eq!(base_logits, bn_logits);

        assert!(mw_corruption_logits_ptr_for(h_base).is_null());
        assert_eq!(mw_config_u32_for(h_direct, 21), 12);
        assert_eq!(mw_config_u32_for(h_direct, 22), 0);
        assert_eq!(mw_config_u32_for(h_bn, 21), 12);
        assert_eq!(mw_config_u32_for(h_bn, 22), 8);

        let direct_corr = unsafe {
            core::slice::from_raw_parts(mw_corruption_logits_ptr_for(h_direct), tokens.len() * 12)
        };
        let bn_corr = unsafe {
            core::slice::from_raw_parts(mw_corruption_logits_ptr_for(h_bn), tokens.len() * 12)
        };
        assert!(direct_corr.iter().all(|v| v.is_finite()));
        assert!(bn_corr.iter().all(|v| v.is_finite()));
        assert!(direct_corr.iter().any(|&v| v != 0.0));
        assert!(bn_corr.iter().any(|&v| v != 0.0));

        assert_eq!(mw_drop_handle(h_base), 0);
        assert_eq!(mw_drop_handle(h_direct), 0);
        assert_eq!(mw_drop_handle(h_bn), 0);
    }

    #[test]
    fn environment_head_dim8_applies_simplex_softmax_and_non8_falls_back_to_sigmoid() {
        let model_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 909,
            flags: flags::REL_POS_BIAS | flags::ENVIRONMENT_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 8,
        });
        let parsed = ParsedModel::parse(&model_bytes).expect("parse dim=8 env model");
        assert_eq!(parsed.config.environment_dim, 8);
        let mut scratch = Scratchpad::new(&parsed.config);
        let tokens = ["1600", "Pennsylvania", "Ave"];
        scratch.byte_ids[..tokens.len() * 8].fill(256);
        scratch.attn_mask[..tokens.len()].fill(1);
        for (u, tok) in tokens.iter().enumerate() {
            for (b, &byte) in tok.as_bytes().iter().take(8).enumerate() {
                scratch.byte_ids[u * 8 + b] = u16::from(byte);
            }
        }
        crate::forward::forward(
            &parsed,
            &model_bytes,
            &mut scratch,
            tokens.len(),
            0,
            -1,
            -1,
            output_mask::ALL,
        )
        .expect("run_forward dim=8");
        let env = &scratch.environment_preds;
        assert_eq!(env.len(), 8);
        assert!(env.iter().all(|v| v.is_finite() && *v > 0.0 && *v < 1.0));
        let regime_sum: f32 = env[2..6].iter().sum();
        assert!(
            (regime_sum - 1.0).abs() < 1e-5,
            "expected regime simplex sum == 1.0, got {regime_sum} ({env:?})"
        );

        // Fallback for environment_dim != 8 keeps all-sigmoid behavior.
        let model4_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 909,
            flags: flags::REL_POS_BIAS | flags::ENVIRONMENT_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 4,
        });
        let parsed4 = ParsedModel::parse(&model4_bytes).expect("parse dim=4 env model");
        assert_eq!(parsed4.config.environment_dim, 4);
        let mut scratch4 = Scratchpad::new(&parsed4.config);
        scratch4.byte_ids[..tokens.len() * 8].fill(256);
        scratch4.attn_mask[..tokens.len()].fill(1);
        for (u, tok) in tokens.iter().enumerate() {
            for (b, &byte) in tok.as_bytes().iter().take(8).enumerate() {
                scratch4.byte_ids[u * 8 + b] = u16::from(byte);
            }
        }
        crate::forward::forward(
            &parsed4,
            &model4_bytes,
            &mut scratch4,
            tokens.len(),
            0,
            -1,
            -1,
            output_mask::ALL,
        )
        .expect("run_forward dim=4");
        assert_eq!(scratch4.environment_preds.len(), 4);
        assert!(scratch4
            .environment_preds
            .iter()
            .all(|v| v.is_finite() && *v > 0.0 && *v < 1.0));
        // Four independent sigmoids near 0.5 sum to ~2.0, not 1.0.
        let sum4: f32 = scratch4.environment_preds.iter().sum();
        assert!(
            (sum4 - 1.0).abs() > 0.2,
            "expected non-simplex sum, got {sum4}"
        );
    }

    #[test]
    fn abi_v4_provides_case_boundary_environment_buffers_and_masks_environment_head() {
        assert_eq!(mw_abi_version(), 4);

        let v13_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 910,
            flags: flags::REL_POS_BIAS,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 0,
        });
        let h13 = mw_alloc_handle();
        assert_eq!(load_into_handle(h13, &v13_bytes), 0);
        assert!(mw_case_ids_ptr_for(h13).is_null());
        assert!(mw_boundary_ids_ptr_for(h13).is_null());
        assert!(mw_environment_preds_ptr_for(h13).is_null());
        assert_eq!(mw_config_u32_for(h13, 23), 0);
        assert_eq!(mw_drop_handle(h13), 0);

        let v14_bytes = build_synthetic_mwn1(&SyntheticModelSpec {
            seed: 911,
            flags: flags::REL_POS_BIAS
                | flags::CASE_EMBEDDINGS
                | flags::BOUNDARY_EMBEDDINGS
                | flags::ENVIRONMENT_HEAD,
            hidden: 16,
            num_layers: 1,
            num_heads: 2,
            intermediate: 32,
            max_seq_len: 16,
            byte_window: 8,
            num_labels: 5,
            include_classifier_tensors: true,
            embedding_dim: 0,
            include_embedding_proj: false,
            num_corruption_classes: 0,
            corruption_bottleneck_dim: 0,
            include_locale_head: false,
            environment_dim: 8,
        });
        let h14 = mw_alloc_handle();
        assert_eq!(load_into_handle(h14, &v14_bytes), 0);
        assert_eq!(mw_config_u32_for(h14, 23), 8);
        let case_ptr = mw_case_ids_ptr_for(h14);
        let bound_ptr = mw_boundary_ids_ptr_for(h14);
        let env_ptr = mw_environment_preds_ptr_for(h14);
        assert!(!case_ptr.is_null());
        assert!(!bound_ptr.is_null());
        assert!(!env_ptr.is_null());

        let tokens = ["main", "st", "london"];
        stage_ascii_tokens(h14, &tokens, 8);
        unsafe {
            core::slice::from_raw_parts_mut(case_ptr, tokens.len()).copy_from_slice(&[1, 1, 1]);
            core::slice::from_raw_parts_mut(bound_ptr, tokens.len()).copy_from_slice(&[2, 10, 8]);
        }

        // Excluding output_mask::ENVIRONMENT skips the projection (buffer remains zeroed)
        // while still computing BIO logits.
        assert_eq!(
            mw_infer_for(
                h14,
                tokens.len() as u32,
                0,
                -1,
                -1,
                output_mask::ALL & !output_mask::ENVIRONMENT,
            ),
            0
        );
        let logits_without_env =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h14), tokens.len() * 5) }
                .to_vec();
        let env_skipped = unsafe { core::slice::from_raw_parts(env_ptr, 8) }.to_vec();
        assert_eq!(env_skipped, vec![0.0; 8]);

        // Enabling output_mask::ENVIRONMENT keeps BIO logits bit-identical and populates simplex preds.
        assert_eq!(
            mw_infer_for(h14, tokens.len() as u32, 0, -1, -1, output_mask::ALL),
            0
        );
        let logits_with_env =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h14), tokens.len() * 5) }
                .to_vec();
        assert_eq!(logits_without_env, logits_with_env);
        let env_a = unsafe { core::slice::from_raw_parts(env_ptr, 8) }.to_vec();
        let regime_sum: f32 = env_a[2..6].iter().sum();
        assert!((regime_sum - 1.0).abs() < 1e-5);

        // Changing case_ids and boundary_ids changes logits and environment_preds.
        unsafe {
            core::slice::from_raw_parts_mut(case_ptr, tokens.len()).copy_from_slice(&[2, 3, 2]);
            core::slice::from_raw_parts_mut(bound_ptr, tokens.len()).copy_from_slice(&[3, 15, 12]);
        }
        assert_eq!(
            mw_infer_for(h14, tokens.len() as u32, 0, -1, -1, output_mask::ALL),
            0
        );
        let logits_b =
            unsafe { core::slice::from_raw_parts(mw_logits_ptr_for(h14), tokens.len() * 5) }
                .to_vec();
        let env_b = unsafe { core::slice::from_raw_parts(env_ptr, 8) }.to_vec();
        assert_ne!(logits_with_env, logits_b);
        assert_ne!(env_a, env_b);

        assert_eq!(mw_drop_handle(h14), 0);
    }
}
