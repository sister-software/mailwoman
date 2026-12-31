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
use neural_infer::scratch::{Scratchpad, BOUNDARY_PAD_ID, CASE_PAD_ID};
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
    fn from_bytes(bytes: &[u8]) -> std::result::Result<Self, String> {
        if bytes.is_empty() {
            return Err("MWN1 buffer is empty".to_string());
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
        let model = ParsedModel::parse(aligned).map_err(|e| format!("MWN1 parse failed: {e}"))?;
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
    pub environment_dim: u32,
    pub has_case_embeddings: bool,
    pub has_boundary_embeddings: bool,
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
    pub environment_preds: Option<Float32Array>,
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
    environment_preds: Option<Vec<f32>>,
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
    case_ids: Option<&[u8]>,
    boundary_ids: Option<&[u8]>,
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

    if cfg.has_flag(flags::CASE_EMBEDDINGS) {
        if let Some(ids) = case_ids {
            if ids.len() < seq_len {
                return Err(format!("case_ids too short: {} < {}", ids.len(), seq_len));
            }
            scratch.case_ids[..seq_len].copy_from_slice(&ids[..seq_len]);
        } else {
            scratch.case_ids[..seq_len].fill(CASE_PAD_ID);
        }
    }
    if cfg.has_flag(flags::BOUNDARY_EMBEDDINGS) {
        if let Some(ids) = boundary_ids {
            if ids.len() < seq_len {
                return Err(format!(
                    "boundary_ids too short: {} < {}",
                    ids.len(),
                    seq_len
                ));
            }
            scratch.boundary_ids[..seq_len].copy_from_slice(&ids[..seq_len]);
        } else {
            scratch.boundary_ids[..seq_len].fill(BOUNDARY_PAD_ID);
        }
    }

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
    let environment_preds = if cfg.has_flag(flags::ENVIRONMENT_HEAD)
        && cfg.environment_dim > 0
        && (out_mask & output_mask::ENVIRONMENT) != 0
    {
        Some(scratch.environment_preds[..cfg.environment_dim].to_vec())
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
        environment_preds,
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
        environment_preds: out.environment_preds.map(Float32Array::new),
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
    case_ids: Option<Vec<u8>>,
    boundary_ids: Option<Vec<u8>>,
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
                self.case_ids.as_deref(),
                self.boundary_ids.as_deref(),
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
    let engine = Arc::new(
        LoadedEngine::from_bytes(&model_bytes).map_err(|e| Error::new(Status::InvalidArg, e))?,
    );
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
        environment_dim: cfg.environment_dim as u32,
        has_case_embeddings: cfg.has_flag(flags::CASE_EMBEDDINGS),
        has_boundary_embeddings: cfg.has_flag(flags::BOUNDARY_EMBEDDINGS),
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
    case_ids: Option<Uint8Array>,
    boundary_ids: Option<Uint8Array>,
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
        case_ids.as_deref(),
        boundary_ids.as_deref(),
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
    case_ids: Option<Uint8Array>,
    boundary_ids: Option<Uint8Array>,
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
        case_ids: case_ids.map(|arr| arr.as_ref().to_vec()),
        boundary_ids: boundary_ids.map(|arr| arr.as_ref().to_vec()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use neural_infer::format::{
        tensor_id, DType, FORMAT_VERSION, HEADER_AND_CONFIG_BYTES, MAGIC, MAX_BYTE_CONVS,
        TENSOR_ENTRY_BYTES,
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
                bytes.push(((self.next_u32() % 61) as i32 - 30) as i8 as u8);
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

    fn build_synthetic_v14_mwn1() -> Vec<u8> {
        let mut b = SyntheticBuilder::new(4242);

        let h = 16usize;
        let inter = 32usize;
        let byte_vocab = 257usize;
        let byte_embed = 16usize;
        let byte_window = 48usize;
        let conv_kernels = [1usize, 3usize];
        let conv_out = [8usize, 8usize];
        let rel_pos_max_dist = 4usize;
        let num_labels = 5usize;
        let env_dim = 8usize;
        let model_flags = flags::REL_POS_BIAS
            | flags::CASE_EMBEDDINGS
            | flags::BOUNDARY_EMBEDDINGS
            | flags::ENVIRONMENT_HEAD;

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
        b.push_i8(tensor_id::BYTE_PROJ_WEIGHT, 0, h, 16, 0);
        b.push_f32(tensor_id::BYTE_PROJ_BIAS, 0, h, None);
        b.push_u8(tensor_id::CASE_EMBEDDINGS_WEIGHT, 0, 6, h);
        b.push_u8(tensor_id::BOUNDARY_EMBEDDINGS_WEIGHT, 0, 17, h);
        b.push_f32(tensor_id::INPUT_LN_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::INPUT_LN_BIAS, 0, h, Some(0.0));

        b.push_f32(tensor_id::BLOCK_LN1_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::BLOCK_LN1_BIAS, 0, h, Some(0.0));
        b.push_i8(tensor_id::BLOCK_ATTN_IN_PROJ_WEIGHT, 0, 3 * h, h, 0);
        b.push_f32(tensor_id::BLOCK_ATTN_IN_PROJ_BIAS, 0, 3 * h, None);
        b.push_u8(
            tensor_id::BLOCK_ATTN_REL_POS_BIAS,
            0,
            2 * rel_pos_max_dist + 1,
            2,
        );
        b.push_i8(tensor_id::BLOCK_ATTN_OUT_PROJ_WEIGHT, 0, h, h, 0);
        b.push_f32(tensor_id::BLOCK_ATTN_OUT_PROJ_BIAS, 0, h, None);
        b.push_f32(tensor_id::BLOCK_LN2_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::BLOCK_LN2_BIAS, 0, h, Some(0.0));
        b.push_i8(tensor_id::BLOCK_FF0_WEIGHT, 0, inter, h, 0);
        b.push_f32(tensor_id::BLOCK_FF0_BIAS, 0, inter, None);
        b.push_i8(tensor_id::BLOCK_FF3_WEIGHT, 0, h, inter, 0);
        b.push_f32(tensor_id::BLOCK_FF3_BIAS, 0, h, None);

        b.push_f32(tensor_id::FINAL_LN_WEIGHT, 0, h, Some(1.0));
        b.push_f32(tensor_id::FINAL_LN_BIAS, 0, h, Some(0.0));
        b.push_i8(tensor_id::ENVIRONMENT_HEAD_WEIGHT, 0, env_dim, h, 0);
        b.push_f32(tensor_id::ENVIRONMENT_HEAD_BIAS, 0, env_dim, None);
        b.push_i8(tensor_id::CLASSIFIER_WEIGHT, 0, num_labels, h, 0);
        b.push_f32(tensor_id::CLASSIFIER_BIAS, 0, num_labels, None);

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
        out[8..12].copy_from_slice(&model_flags.to_le_bytes());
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
        write_u32(&mut out, 1, 1);
        write_u32(&mut out, 2, 2);
        write_u32(&mut out, 3, inter as u32);
        write_u32(&mut out, 4, 16);
        write_u32(&mut out, 5, byte_vocab as u32);
        write_u32(&mut out, 6, byte_embed as u32);
        write_u32(&mut out, 7, byte_window as u32);
        write_u32(&mut out, 8, 256);
        write_u32(&mut out, 9, conv_kernels.len() as u32);
        for i in 0..MAX_BYTE_CONVS {
            write_u32(&mut out, 10 + i, *conv_kernels.get(i).unwrap_or(&0) as u32);
            write_u32(&mut out, 18 + i, *conv_out.get(i).unwrap_or(&0) as u32);
        }
        write_f32(&mut out, 33, 0.5);
        write_u32(&mut out, 34, rel_pos_max_dist as u32);
        write_u32(&mut out, 43, num_labels as u32);
        write_f32(&mut out, 47, 1e-5);
        write_u32(&mut out, 48, tensors.len() as u32);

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

    #[test]
    fn run_forward_handles_optional_case_boundary_ids_and_environment_mask() {
        let bytes = build_synthetic_v14_mwn1();
        let engine = LoadedEngine::from_bytes(&bytes).expect("load synthetic v14 MWN1");
        assert_eq!(engine.model.config.byte_window, 48);
        assert_eq!(engine.model.config.environment_dim, 8);
        assert!(engine.model.config.has_flag(flags::CASE_EMBEDDINGS));
        assert!(engine.model.config.has_flag(flags::BOUNDARY_EMBEDDINGS));

        let mut scratch = Scratchpad::new(&engine.model.config);
        let seq_len = 3usize;
        let mut byte_ids = vec![256u16; seq_len * 48];
        for (u, tok) in ["main", "st", "london"].iter().enumerate() {
            for (b, &byte) in tok.as_bytes().iter().enumerate() {
                byte_ids[u * 48 + b] = u16::from(byte);
            }
        }
        let attn_mask = vec![1u8; seq_len];

        // 1. Explicit case_ids + boundary_ids with environment mask enabled.
        let out_explicit = run_forward(
            &engine,
            &mut scratch,
            &byte_ids,
            &attn_mask,
            seq_len,
            &[],
            -1,
            -1,
            output_mask::ALL,
            Some(&[2, 3, 2]),
            Some(&[2, 10, 8]),
        )
        .expect("explicit forward");
        let env = out_explicit
            .environment_preds
            .as_ref()
            .expect("environment_preds present");
        assert_eq!(env.len(), 8);
        let regime_sum: f32 = env[2..6].iter().sum();
        assert!((regime_sum - 1.0).abs() < 1e-5);

        // 2. Omitting case_ids + boundary_ids resets pooled scratchpad slots to pad IDs (no leak from call 1).
        let out_omitted = run_forward(
            &engine,
            &mut scratch,
            &byte_ids,
            &attn_mask,
            seq_len,
            &[],
            -1,
            -1,
            output_mask::ALL,
            None,
            None,
        )
        .expect("omitted forward");
        assert_ne!(out_explicit.logits, out_omitted.logits);

        // Fresh scratchpad with explicit pad IDs must match the omitted call bit-for-bit.
        let mut fresh_scratch = Scratchpad::new(&engine.model.config);
        let out_pads = run_forward(
            &engine,
            &mut fresh_scratch,
            &byte_ids,
            &attn_mask,
            seq_len,
            &[],
            -1,
            -1,
            output_mask::ALL,
            Some(&[CASE_PAD_ID; 3]),
            Some(&[BOUNDARY_PAD_ID; 3]),
        )
        .expect("pad forward");
        assert_eq!(out_omitted.logits, out_pads.logits);
        assert_eq!(out_omitted.environment_preds, out_pads.environment_preds);

        // 3. Clearing output_mask::ENVIRONMENT returns None while keeping logits identical.
        let out_no_env = run_forward(
            &engine,
            &mut scratch,
            &byte_ids,
            &attn_mask,
            seq_len,
            &[],
            -1,
            -1,
            output_mask::ALL & !output_mask::ENVIRONMENT,
            Some(&[2, 3, 2]),
            Some(&[2, 10, 8]),
        )
        .expect("no-env forward");
        assert!(out_no_env.environment_preds.is_none());
        assert_eq!(out_no_env.logits, out_explicit.logits);
    }
}
