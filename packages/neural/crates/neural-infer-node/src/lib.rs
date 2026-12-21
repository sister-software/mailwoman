// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Native Node `napi-rs` addon over `neural-infer` `MWN1` byte-stem inference.
//!
//! Shares one immutable 16-byte-aligned `ParsedModel` per handle across libuv worker threads
//! and pools per-call `Scratchpad` instances so concurrent parses execute in parallel without
//! blocking the Node event loop.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, LazyLock, Mutex};

use napi::bindgen_prelude::{AsyncTask, Buffer, Float32Array, Uint16Array, Uint8Array};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

use neural_infer::format::{flags, ParsedModel, NUM_CHANNELS};
use neural_infer::forward::forward;
use neural_infer::output_mask;
use neural_infer::scratch::Scratchpad;
use neural_infer::simd::backend_name;

#[repr(C, align(16))]
#[derive(Clone, Copy)]
struct Align16([u8; 16]);

struct LoadedEngine {
    blocks: Vec<Align16>,
    byte_len: usize,
    model: ParsedModel,
    scratch_bytes: usize,
}

// SAFETY: `LoadedEngine` is strictly immutable after construction.
unsafe impl Send for LoadedEngine {}
unsafe impl Sync for LoadedEngine {}

impl LoadedEngine {
    fn from_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.is_empty() {
            return Err(Error::new(Status::InvalidArg, "MWN1 buffer is empty"));
        }
        let count = bytes.len().div_ceil(16);
        let mut blocks = vec![Align16([0u8; 16]); count];
        // SAFETY: `blocks` has `count * 16 >= bytes.len()` bytes with no padding.
        unsafe {
            core::ptr::copy_nonoverlapping(
                bytes.as_ptr(),
                blocks.as_mut_ptr().cast::<u8>(),
                bytes.len(),
            );
        }
        let aligned =
            // SAFETY: `blocks` stays owned by `LoadedEngine` and is read-only.
            unsafe { core::slice::from_raw_parts(blocks.as_ptr().cast::<u8>(), bytes.len()) };
        let model = ParsedModel::parse(aligned)
            .map_err(|e| Error::new(Status::InvalidArg, format!("MWN1 parse failed: {e}")))?;
        let probe_scratch = Scratchpad::new(&model.config);
        let scratch_bytes = probe_scratch.total_bytes();
        Ok(Self {
            blocks,
            byte_len: bytes.len(),
            model,
            scratch_bytes,
        })
    }

    fn buf(&self) -> &[u8] {
        // SAFETY: `blocks.len() * 16 >= byte_len` and `Align16` has no padding.
        unsafe { core::slice::from_raw_parts(self.blocks.as_ptr().cast::<u8>(), self.byte_len) }
    }
}

struct ScratchPool {
    pool: Mutex<Vec<Scratchpad>>,
    engine: Arc<LoadedEngine>,
}

impl ScratchPool {
    fn new(engine: Arc<LoadedEngine>) -> Self {
        Self {
            pool: Mutex::new(Vec::new()),
            engine,
        }
    }

    fn acquire(&self) -> Scratchpad {
        self.pool
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop()
            .unwrap_or_else(|| Scratchpad::new(&self.engine.model.config))
    }

    fn release(&self, scratch: Scratchpad) {
        self.pool
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(scratch);
    }
}

#[derive(Default)]
struct EngineRegistry {
    next_id: u32,
    engines: HashMap<u32, Arc<ScratchPool>>,
}

static REGISTRY: LazyLock<Mutex<EngineRegistry>> =
    LazyLock::new(|| Mutex::new(EngineRegistry::default()));

fn lookup_pool(handle: u32) -> Result<Arc<ScratchPool>> {
    REGISTRY
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .engines
        .get(&handle)
        .cloned()
        .ok_or_else(|| {
            Error::new(
                Status::InvalidArg,
                format!("invalid or released engine handle {handle}"),
            )
        })
}

#[napi(object)]
pub struct NativeEngineMeta {
    pub handle: u32,
    pub backend: String,
    pub flags: u32,
    pub hidden_size: u32,
    pub num_layers: u32,
    pub max_seq_len: u32,
    pub byte_window: u32,
    pub num_labels: u32,
    pub num_locales: u32,
    pub num_address_systems: u32,
    pub num_outcomes: u32,
    pub num_grammar_families: u32,
    pub max_span: u32,
    pub span_types: u32,
    pub embedding_dim: u32,
    pub num_corruption_classes: u32,
    pub corruption_bottleneck_dim: u32,
    pub channel_dims: Vec<u32>,
    pub scratch_bytes: u32,
}

#[napi(object)]
pub struct NativeChannelInput {
    pub index: u32,
    pub features: Float32Array,
    pub confidence: Float32Array,
}

#[napi(object)]
pub struct NativeInferOutput {
    pub logits: Float32Array,
    pub locale_logits: Option<Float32Array>,
    pub address_system_logits: Option<Float32Array>,
    pub outcome_logits: Option<Float32Array>,
    pub grammar_logits: Option<Float32Array>,
    pub span_scores: Option<Float32Array>,
    pub embedding: Option<Float32Array>,
    pub corruption_logits: Option<Float32Array>,
}

struct OwnedChannel {
    index: usize,
    features: Vec<f32>,
    confidence: Vec<f32>,
}

pub struct RawOutput {
    logits: Vec<f32>,
    locale_logits: Option<Vec<f32>>,
    address_system_logits: Option<Vec<f32>>,
    outcome_logits: Option<Vec<f32>>,
    grammar_logits: Option<Vec<f32>>,
    span_scores: Option<Vec<f32>>,
    embedding: Option<Vec<f32>>,
    corruption_logits: Option<Vec<f32>>,
}

#[allow(clippy::too_many_arguments)]
fn run_forward(
    engine: &LoadedEngine,
    scratch: &mut Scratchpad,
    byte_ids: &[u16],
    attn_mask: &[u8],
    seq_len: usize,
    channels: &[(usize, &[f32], &[f32])],
    locale_hint: i32,
    outcome_hint: i32,
    out_mask: u32,
) -> std::result::Result<RawOutput, String> {
    let cfg = &engine.model.config;
    if seq_len == 0 || seq_len > cfg.max_seq_len {
        return Err(format!("seq_len {seq_len} outside 1..={}", cfg.max_seq_len));
    }
    let byte_len = seq_len * cfg.byte_window;
    if byte_ids.len() < byte_len {
        return Err(format!(
            "byte_ids too short: {} < {}",
            byte_ids.len(),
            byte_len
        ));
    }
    if attn_mask.len() < seq_len {
        return Err(format!(
            "attn_mask too short: {} < {}",
            attn_mask.len(),
            seq_len
        ));
    }
    scratch.byte_ids[..byte_len].copy_from_slice(&byte_ids[..byte_len]);
    scratch.attn_mask[..seq_len].copy_from_slice(&attn_mask[..seq_len]);

    let mut channel_mask = 0u32;
    for &(idx, features, confidence) in channels {
        if idx >= NUM_CHANNELS {
            return Err(format!(
                "channel index {idx} out of range 0..{NUM_CHANNELS}"
            ));
        }
        let dim = cfg.channel_dims[idx];
        if dim == 0 {
            continue;
        }
        let f_len = seq_len * dim;
        if features.len() < f_len {
            return Err(format!(
                "channel {idx} features too short: {} < {}",
                features.len(),
                f_len
            ));
        }
        if confidence.len() < seq_len {
            return Err(format!(
                "channel {idx} confidence too short: {} < {}",
                confidence.len(),
                seq_len
            ));
        }
        scratch.channel_features[idx][..f_len].copy_from_slice(&features[..f_len]);
        scratch.channel_confidence[idx][..seq_len].copy_from_slice(&confidence[..seq_len]);
        channel_mask |= 1u32 << idx;
    }

    forward(
        &engine.model,
        engine.buf(),
        scratch,
        seq_len,
        channel_mask,
        locale_hint,
        outcome_hint,
        out_mask,
    )?;

    let logits = if cfg.num_labels > 0 {
        scratch.logits[..seq_len * cfg.num_labels].to_vec()
    } else {
        Vec::new()
    };
    let locale_logits = if cfg.has_flag(flags::LOCALE_HEAD)
        && cfg.num_locales > 0
        && (out_mask & output_mask::LOCALE) != 0
    {
        Some(scratch.locale_logits[..cfg.num_locales].to_vec())
    } else {
        None
    };
    let address_system_logits = if cfg.has_flag(flags::ADDRESS_SYSTEM_HEAD)
        && cfg.num_address_systems > 0
        && (out_mask & output_mask::ADDRESS_SYSTEM) != 0
    {
        Some(scratch.address_system_logits[..cfg.num_address_systems].to_vec())
    } else {
        None
    };
    let outcome_logits = if cfg.has_flag(flags::OUTCOME_HEAD)
        && cfg.num_outcomes > 0
        && (out_mask & output_mask::OUTCOME) != 0
    {
        Some(scratch.outcome_logits[..cfg.num_outcomes].to_vec())
    } else {
        None
    };
    let grammar_logits = if cfg.has_flag(flags::GRAMMAR_SMEAR)
        && cfg.num_grammar_families > 0
        && (out_mask & output_mask::GRAMMAR) != 0
    {
        Some(scratch.grammar_logits[..cfg.num_grammar_families].to_vec())
    } else {
        None
    };
    let span_scores = if cfg.has_flag(flags::SPAN_SCORER)
        && cfg.max_span > 0
        && cfg.span_types > 0
        && (out_mask & output_mask::SPAN) != 0
    {
        Some(scratch.span_scores[..seq_len * cfg.max_span * cfg.span_types].to_vec())
    } else {
        None
    };
    let embedding = if cfg.has_embedding() && (out_mask & output_mask::EMBEDDING) != 0 {
        Some(scratch.embedding[..cfg.effective_embedding_dim()].to_vec())
    } else {
        None
    };
    let corruption_logits =
        if cfg.has_corruption_head() && (out_mask & output_mask::CORRUPTION) != 0 {
            Some(scratch.corruption_logits[..seq_len * cfg.num_corruption_classes].to_vec())
        } else {
            None
        };

    Ok(RawOutput {
        logits,
        locale_logits,
        address_system_logits,
        outcome_logits,
        grammar_logits,
        span_scores,
        embedding,
        corruption_logits,
    })
}

fn into_js_output(out: RawOutput) -> NativeInferOutput {
    NativeInferOutput {
        logits: Float32Array::new(out.logits),
        locale_logits: out.locale_logits.map(Float32Array::new),
        address_system_logits: out.address_system_logits.map(Float32Array::new),
        outcome_logits: out.outcome_logits.map(Float32Array::new),
        grammar_logits: out.grammar_logits.map(Float32Array::new),
        span_scores: out.span_scores.map(Float32Array::new),
        embedding: out.embedding.map(Float32Array::new),
        corruption_logits: out.corruption_logits.map(Float32Array::new),
    }
}

pub struct InferTask {
    pool: Arc<ScratchPool>,
    byte_ids: Vec<u16>,
    attn_mask: Vec<u8>,
    seq_len: usize,
    channels: Vec<OwnedChannel>,
    locale_hint: i32,
    outcome_hint: i32,
    out_mask: u32,
}

#[napi]
impl Task for InferTask {
    type Output = RawOutput;
    type JsValue = NativeInferOutput;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut scratch = self.pool.acquire();
        let ch_refs: Vec<(usize, &[f32], &[f32])> = self
            .channels
            .iter()
            .map(|c| (c.index, c.features.as_slice(), c.confidence.as_slice()))
            .collect();
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            run_forward(
                &self.pool.engine,
                &mut scratch,
                &self.byte_ids,
                &self.attn_mask,
                self.seq_len,
                &ch_refs,
                self.locale_hint,
                self.outcome_hint,
                self.out_mask,
            )
        }));
        match outcome {
            Ok(Ok(out)) => {
                self.pool.release(scratch);
                Ok(out)
            }
            Ok(Err(msg)) => {
                self.pool.release(scratch);
                Err(Error::new(Status::GenericFailure, msg))
            }
            Err(_) => {
                // Drop `scratch` rather than returning a potentially inconsistent buffer to the pool.
                Err(Error::new(
                    Status::GenericFailure,
                    "neural-infer panicked during async forward pass",
                ))
            }
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(into_js_output(output))
    }
}

/// Parses `MWN1` weights into an immutable engine stored under an integer handle.
#[napi(catch_unwind)]
pub fn create_engine(model_bytes: Buffer) -> Result<NativeEngineMeta> {
    let engine = Arc::new(LoadedEngine::from_bytes(&model_bytes)?);
    let cfg = &engine.model.config;
    let meta = NativeEngineMeta {
        handle: 0,
        backend: backend_name().to_string(),
        flags: cfg.flags,
        hidden_size: cfg.hidden_size as u32,
        num_layers: cfg.num_layers as u32,
        max_seq_len: cfg.max_seq_len as u32,
        byte_window: cfg.byte_window as u32,
        num_labels: cfg.num_labels as u32,
        num_locales: cfg.num_locales as u32,
        num_address_systems: cfg.num_address_systems as u32,
        num_outcomes: cfg.num_outcomes as u32,
        num_grammar_families: cfg.num_grammar_families as u32,
        max_span: cfg.max_span as u32,
        span_types: cfg.span_types as u32,
        embedding_dim: cfg.effective_embedding_dim() as u32,
        num_corruption_classes: cfg.num_corruption_classes as u32,
        corruption_bottleneck_dim: cfg.corruption_bottleneck_dim as u32,
        channel_dims: cfg.channel_dims.iter().map(|&d| d as u32).collect(),
        scratch_bytes: engine.scratch_bytes as u32,
    };
    let pool = Arc::new(ScratchPool::new(engine));
    let mut reg = REGISTRY.lock().unwrap_or_else(|e| e.into_inner());
    reg.next_id = reg.next_id.wrapping_add(1);
    if reg.next_id == 0 {
        reg.next_id = 1;
    }
    let handle = reg.next_id;
    reg.engines.insert(handle, pool);
    Ok(NativeEngineMeta { handle, ..meta })
}

/// Releases an engine handle so its model weights and pooled scratchpads drop immediately.
#[napi(catch_unwind)]
pub fn release_engine(handle: u32) -> bool {
    REGISTRY
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .engines
        .remove(&handle)
        .is_some()
}

/// Runs one forward pass synchronously on the calling thread.
#[napi(catch_unwind)]
#[allow(clippy::too_many_arguments)]
pub fn infer_sync(
    handle: u32,
    byte_ids: Uint16Array,
    attn_mask: Uint8Array,
    seq_len: u32,
    channels: Vec<NativeChannelInput>,
    locale_hint: i32,
    outcome_hint: i32,
    out_mask: u32,
) -> Result<NativeInferOutput> {
    let pool = lookup_pool(handle)?;
    let ch_refs: Vec<(usize, &[f32], &[f32])> = channels
        .iter()
        .map(|c| (c.index as usize, c.features.as_ref(), c.confidence.as_ref()))
        .collect();
    let mut scratch = pool.acquire();
    let res = run_forward(
        &pool.engine,
        &mut scratch,
        byte_ids.as_ref(),
        attn_mask.as_ref(),
        seq_len as usize,
        &ch_refs,
        locale_hint,
        outcome_hint,
        out_mask,
    );
    pool.release(scratch);
    res.map(into_js_output)
        .map_err(|e| Error::new(Status::GenericFailure, e))
}

/// Runs one forward pass asynchronously on the libuv worker threadpool.
#[napi(catch_unwind)]
#[allow(clippy::too_many_arguments)]
pub fn infer_async(
    handle: u32,
    byte_ids: Uint16Array,
    attn_mask: Uint8Array,
    seq_len: u32,
    channels: Vec<NativeChannelInput>,
    locale_hint: i32,
    outcome_hint: i32,
    out_mask: u32,
) -> Result<AsyncTask<InferTask>> {
    let pool = lookup_pool(handle)?;
    let owned_channels = channels
        .into_iter()
        .map(|c| OwnedChannel {
            index: c.index as usize,
            features: c.features.as_ref().to_vec(),
            confidence: c.confidence.as_ref().to_vec(),
        })
        .collect();
    Ok(AsyncTask::new(InferTask {
        pool,
        byte_ids: byte_ids.as_ref().to_vec(),
        attn_mask: attn_mask.as_ref().to_vec(),
        seq_len: seq_len as usize,
        channels: owned_channels,
        locale_hint,
        outcome_hint,
        out_mask,
    }))
}
