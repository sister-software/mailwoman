// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Fused CUDA forward-backward DP kernels for `LinearChainCrf::log_partition` and
// `SemiMarkovCrf::log_partition`.
//
// Each kernel launches one thread block per batch row and keeps all DP state in FP32
// shared memory. This file intentionally includes only `<cuda_runtime.h>` and standard
// C++ headers so `nvcc` compiles it without libtorch template headers; `csrc/crf_autograd.cpp`
// wraps these launchers in `torch::autograd::Function` and handles dtype conversion and
// stream lookup.

#include <cuda_runtime.h>

#include <cfloat>
#include <cmath>
#include <cstdint>

namespace {

constexpr float SEMI_CRF_NEG_INF = -1e4f;
constexpr int MAX_SMEM_BYTES = 44 * 1024;

__device__ __forceinline__ float safe_exp_diff(float val, float ref) {
  if (!isfinite(val) || !isfinite(ref)) {
    return 0.0f;
  }
  float d = val - ref;
  return (d < -88.0f) ? 0.0f : expf(d);
}

__device__ __forceinline__ float logsumexp_vec(const float* vals, int n) {
  float m = -INFINITY;
  for (int i = 0; i < n; ++i) {
    float v = vals[i];
    if (v > m) {
      m = v;
    }
  }
  if (!isfinite(m)) {
    return -INFINITY;
  }
  float acc = 0.0f;
  for (int i = 0; i < n; ++i) {
    float v = vals[i];
    if (isfinite(v)) {
      acc += expf(v - m);
    }
  }
  return m + logf(acc);
}

__global__ void linear_chain_crf_forward_kernel(
    const float* __restrict__ emissions,
    const float* __restrict__ transitions,
    const float* __restrict__ start_transitions,
    const float* __restrict__ end_transitions,
    const uint8_t* __restrict__ mask,
    float* __restrict__ alpha_out,
    float* __restrict__ log_z_out,
    int seq_len,
    int num_tags,
    bool cache_trans) {
  extern __shared__ float smem[];
  float* s_prev = smem;
  float* s_curr = s_prev + num_tags;
  float* s_trans = cache_trans ? (s_curr + num_tags) : nullptr;

  const int b = blockIdx.x;
  const int tid = threadIdx.x;

  if (cache_trans) {
    const int total = num_tags * num_tags;
    for (int idx = tid; idx < total; idx += blockDim.x) {
      s_trans[idx] = transitions[idx];
    }
  }
  __syncthreads();

  const float* emit_b = emissions + static_cast<size_t>(b) * seq_len * num_tags;
  float* alpha_b = alpha_out + static_cast<size_t>(b) * seq_len * num_tags;
  const uint8_t* mask_b = mask + static_cast<size_t>(b) * seq_len;

  if (tid < num_tags) {
    float a0 = start_transitions[tid] + emit_b[tid];
    s_prev[tid] = a0;
    alpha_b[tid] = a0;
  }
  __syncthreads();

  const float* trans_src = cache_trans ? s_trans : transitions;
  for (int t = 1; t < seq_len; ++t) {
    const bool active = (mask_b[t] != 0);
    if (tid < num_tags) {
      float val;
      if (!active) {
        val = s_prev[tid];
      } else {
        float max_v = -INFINITY;
        for (int p = 0; p < num_tags; ++p) {
          float v = s_prev[p] + trans_src[p * num_tags + tid];
          if (v > max_v) {
            max_v = v;
          }
        }
        if (!isfinite(max_v)) {
          val = -INFINITY;
        } else {
          float sum = 0.0f;
          for (int p = 0; p < num_tags; ++p) {
            float v = s_prev[p] + trans_src[p * num_tags + tid];
            if (isfinite(v)) {
              sum += expf(v - max_v);
            }
          }
          val = max_v + logf(sum) + emit_b[static_cast<size_t>(t) * num_tags + tid];
        }
      }
      s_curr[tid] = val;
      alpha_b[static_cast<size_t>(t) * num_tags + tid] = val;
    }
    __syncthreads();
    if (tid < num_tags) {
      s_prev[tid] = s_curr[tid];
    }
    __syncthreads();
  }

  if (tid < num_tags) {
    s_curr[tid] = s_prev[tid] + end_transitions[tid];
  }
  __syncthreads();
  if (tid == 0) {
    log_z_out[b] = logsumexp_vec(s_curr, num_tags);
  }
}

__global__ void linear_chain_crf_backward_kernel(
    const float* __restrict__ emissions,
    const float* __restrict__ transitions,
    const float* __restrict__ end_transitions,
    const uint8_t* __restrict__ mask,
    const float* __restrict__ alpha,
    const float* __restrict__ log_z,
    const float* __restrict__ grad_log_z,
    float* __restrict__ grad_emissions,
    float* __restrict__ grad_transitions,
    float* __restrict__ grad_start,
    float* __restrict__ grad_end,
    int seq_len,
    int num_tags,
    bool cache_trans,
    bool cache_grad_trans) {
  extern __shared__ float smem[];
  float* s_beta_next = smem;
  float* s_beta_curr = s_beta_next + num_tags;
  float* s_emit_beta = s_beta_curr + num_tags;
  float* s_alpha_prev = s_emit_beta + num_tags;
  float* s_trans = cache_trans ? (s_alpha_prev + num_tags) : nullptr;
  float* s_grad_trans = cache_grad_trans ? (s_trans + num_tags * num_tags) : nullptr;

  const int b = blockIdx.x;
  const int tid = threadIdx.x;

  if (cache_trans) {
    const int total = num_tags * num_tags;
    for (int idx = tid; idx < total; idx += blockDim.x) {
      s_trans[idx] = transitions[idx];
    }
  }
  if (cache_grad_trans) {
    const int total = num_tags * num_tags;
    for (int idx = tid; idx < total; idx += blockDim.x) {
      s_grad_trans[idx] = 0.0f;
    }
  }
  __syncthreads();

  const float g = grad_log_z[b];
  const float lz = log_z[b];
  const float* emit_b = emissions + static_cast<size_t>(b) * seq_len * num_tags;
  const float* alpha_b = alpha + static_cast<size_t>(b) * seq_len * num_tags;
  const uint8_t* mask_b = mask + static_cast<size_t>(b) * seq_len;
  float* grad_emit_b = grad_emissions + static_cast<size_t>(b) * seq_len * num_tags;

  if (tid < num_tags) {
    float e = end_transitions[tid];
    s_beta_next[tid] = e;
    float a_last = alpha_b[static_cast<size_t>(seq_len - 1) * num_tags + tid];
    float p_end = safe_exp_diff(a_last + e, lz);
    atomicAdd(&grad_end[tid], g * p_end);
  }
  __syncthreads();

  const float* trans_src = cache_trans ? s_trans : transitions;
  for (int t = seq_len - 1; t >= 1; --t) {
    const bool active = (mask_b[t] != 0);
    if (!active) {
      if (tid < num_tags) {
        grad_emit_b[static_cast<size_t>(t) * num_tags + tid] = 0.0f;
      }
      continue;
    }
    if (tid < num_tags) {
      float a_t = alpha_b[static_cast<size_t>(t) * num_tags + tid];
      float b_t = s_beta_next[tid];
      float p_emit = safe_exp_diff(a_t + b_t, lz);
      grad_emit_b[static_cast<size_t>(t) * num_tags + tid] = g * p_emit;
      s_emit_beta[tid] = emit_b[static_cast<size_t>(t) * num_tags + tid] + b_t;
      s_alpha_prev[tid] = alpha_b[static_cast<size_t>(t - 1) * num_tags + tid];
    }
    __syncthreads();

    if (tid < num_tags) {
      const int p = tid;
      const float a_prev = s_alpha_prev[p];
      const float* trans_row = trans_src + p * num_tags;
      float max_v = -INFINITY;
      for (int c = 0; c < num_tags; ++c) {
        float v = trans_row[c] + s_emit_beta[c];
        if (v > max_v) {
          max_v = v;
        }
      }
      if (!isfinite(max_v)) {
        s_beta_curr[p] = -INFINITY;
      } else {
        float sum = 0.0f;
        for (int c = 0; c < num_tags; ++c) {
          float v = trans_row[c] + s_emit_beta[c];
          if (isfinite(v)) {
            sum += expf(v - max_v);
          }
        }
        s_beta_curr[p] = max_v + logf(sum);
      }

      if (isfinite(a_prev) && isfinite(lz)) {
        if (cache_grad_trans) {
          float* gt_row = s_grad_trans + p * num_tags;
          for (int c = 0; c < num_tags; ++c) {
            float p_tr = safe_exp_diff(a_prev + trans_row[c] + s_emit_beta[c], lz);
            gt_row[c] += g * p_tr;
          }
        } else {
          for (int c = 0; c < num_tags; ++c) {
            float p_tr = safe_exp_diff(a_prev + trans_row[c] + s_emit_beta[c], lz);
            if (p_tr != 0.0f) {
              atomicAdd(&grad_transitions[p * num_tags + c], g * p_tr);
            }
          }
        }
      }
    }
    __syncthreads();
    if (tid < num_tags) {
      s_beta_next[tid] = s_beta_curr[tid];
    }
    __syncthreads();
  }

  if (tid < num_tags) {
    float a0 = alpha_b[tid];
    float b0 = s_beta_next[tid];
    float p0 = safe_exp_diff(a0 + b0, lz);
    float gp0 = g * p0;
    grad_emit_b[tid] = gp0;
    atomicAdd(&grad_start[tid], gp0);
  }
  if (cache_grad_trans) {
    __syncthreads();
    const int total = num_tags * num_tags;
    for (int idx = tid; idx < total; idx += blockDim.x) {
      float v = s_grad_trans[idx];
      if (v != 0.0f) {
        atomicAdd(&grad_transitions[idx], v);
      }
    }
  }
}

__global__ void semi_markov_crf_forward_kernel(
    const float* __restrict__ span_scores,
    const float* __restrict__ transitions,
    const float* __restrict__ start_transitions,
    const float* __restrict__ end_transitions,
    const int64_t* __restrict__ lengths,
    float* __restrict__ alpha_out,
    float* __restrict__ alpha_trans_out,
    float* __restrict__ log_z_out,
    int seq_len,
    int max_span,
    int num_types) {
  extern __shared__ float smem[];
  float* s_trans = smem;
  float* s_alpha_j = s_trans + num_types * num_types;
  float* s_at_ring = s_alpha_j + num_types;

  const int b = blockIdx.x;
  const int tid = threadIdx.x;

  const int trans_total = num_types * num_types;
  for (int idx = tid; idx < trans_total; idx += blockDim.x) {
    s_trans[idx] = transitions[idx];
  }
  __syncthreads();

  int64_t raw_len = lengths[b];
  if (raw_len < 0) {
    raw_len = 0;
  }
  if (raw_len > seq_len) {
    raw_len = seq_len;
  }
  const int len = static_cast<int>(raw_len);

  const float* span_b = span_scores + static_cast<size_t>(b) * seq_len * max_span * num_types;
  float* alpha_b = alpha_out + static_cast<size_t>(b) * (seq_len + 1) * num_types;
  float* at_b = alpha_trans_out + static_cast<size_t>(b) * seq_len * num_types;

  if (tid < num_types) {
    alpha_b[tid] = SEMI_CRF_NEG_INF;
    s_alpha_j[tid] = SEMI_CRF_NEG_INF;
    float st = start_transitions[tid];
    s_at_ring[tid] = st;
    if (seq_len > 0) {
      at_b[tid] = st;
    }
  }
  __syncthreads();

  for (int j = 1; j <= len; ++j) {
    const int max_l = (j < max_span) ? j : max_span;
    if (tid < num_types) {
      const int t = tid;
      float max_v = -INFINITY;
      for (int l = 1; l <= max_l; ++l) {
        const int i = j - l;
        const int slot = i % max_span;
        float sc = span_b[(static_cast<size_t>(i) * max_span + (l - 1)) * num_types + t];
        if (l > 1 && t == 0) {
          sc += SEMI_CRF_NEG_INF;
        }
        float cand = s_at_ring[slot * num_types + t] + sc;
        if (cand > max_v) {
          max_v = cand;
        }
      }
      float aj;
      if (!isfinite(max_v)) {
        aj = -INFINITY;
      } else {
        float sum = 0.0f;
        for (int l = 1; l <= max_l; ++l) {
          const int i = j - l;
          const int slot = i % max_span;
          float sc = span_b[(static_cast<size_t>(i) * max_span + (l - 1)) * num_types + t];
          if (l > 1 && t == 0) {
            sc += SEMI_CRF_NEG_INF;
          }
          float cand = s_at_ring[slot * num_types + t] + sc;
          if (isfinite(cand)) {
            sum += expf(cand - max_v);
          }
        }
        aj = max_v + logf(sum);
      }
      s_alpha_j[t] = aj;
      alpha_b[static_cast<size_t>(j) * num_types + t] = aj;
    }
    __syncthreads();

    if (j < len) {
      if (tid < num_types) {
        const int t = tid;
        float max_v = -INFINITY;
        for (int p = 0; p < num_types; ++p) {
          float v = s_alpha_j[p] + s_trans[p * num_types + t];
          if (v > max_v) {
            max_v = v;
          }
        }
        float at_val;
        if (!isfinite(max_v)) {
          at_val = -INFINITY;
        } else {
          float sum = 0.0f;
          for (int p = 0; p < num_types; ++p) {
            float v = s_alpha_j[p] + s_trans[p * num_types + t];
            if (isfinite(v)) {
              sum += expf(v - max_v);
            }
          }
          at_val = max_v + logf(sum);
        }
        s_at_ring[(j % max_span) * num_types + t] = at_val;
        at_b[static_cast<size_t>(j) * num_types + t] = at_val;
      }
      __syncthreads();
    }
  }

  if (tid < num_types) {
    s_alpha_j[tid] = s_alpha_j[tid] + end_transitions[tid];
  }
  __syncthreads();
  if (tid == 0) {
    log_z_out[b] = logsumexp_vec(s_alpha_j, num_types);
  }
}

__global__ void semi_markov_crf_backward_kernel(
    const float* __restrict__ span_scores,
    const float* __restrict__ transitions,
    const float* __restrict__ end_transitions,
    const int64_t* __restrict__ lengths,
    const float* __restrict__ alpha,
    const float* __restrict__ alpha_trans,
    const float* __restrict__ log_z,
    const float* __restrict__ grad_log_z,
    float* __restrict__ grad_span_scores,
    float* __restrict__ grad_transitions,
    float* __restrict__ grad_start,
    float* __restrict__ grad_end,
    int seq_len,
    int max_span,
    int num_types,
    bool cache_grad_trans) {
  extern __shared__ float smem[];
  float* s_trans = smem;
  float* s_grad_trans = cache_grad_trans ? (s_trans + num_types * num_types) : nullptr;
  float* tail = cache_grad_trans ? (s_grad_trans + num_types * num_types) : (s_trans + num_types * num_types);
  float* s_ring = tail;
  float* s_grad_alpha = s_ring + max_span * num_types;
  float* s_alpha_k = s_grad_alpha + num_types;
  float* s_at_k = s_alpha_k + num_types;
  float* s_gat_k = s_at_k + num_types;

  const int b = blockIdx.x;
  const int tid = threadIdx.x;

  const int trans_total = num_types * num_types;
  for (int idx = tid; idx < trans_total; idx += blockDim.x) {
    s_trans[idx] = transitions[idx];
  }
  if (cache_grad_trans) {
    for (int idx = tid; idx < trans_total; idx += blockDim.x) {
      s_grad_trans[idx] = 0.0f;
    }
  }
  const int ring_total = max_span * num_types;
  for (int idx = tid; idx < ring_total; idx += blockDim.x) {
    s_ring[idx] = 0.0f;
  }
  __syncthreads();

  int64_t raw_len = lengths[b];
  if (raw_len < 0) {
    raw_len = 0;
  }
  if (raw_len > seq_len) {
    raw_len = seq_len;
  }
  const int len = static_cast<int>(raw_len);

  const float g = grad_log_z[b];
  const float lz = log_z[b];
  const float* span_b = span_scores + static_cast<size_t>(b) * seq_len * max_span * num_types;
  const float* alpha_b = alpha + static_cast<size_t>(b) * (seq_len + 1) * num_types;
  const float* at_b = alpha_trans + static_cast<size_t>(b) * seq_len * num_types;
  float* grad_span_b = grad_span_scores + static_cast<size_t>(b) * seq_len * max_span * num_types;

  if (tid < num_types) {
    float a_last = alpha_b[static_cast<size_t>(len) * num_types + tid];
    float p_end = safe_exp_diff(a_last + end_transitions[tid], lz);
    s_grad_alpha[tid] = p_end;
    atomicAdd(&grad_end[tid], g * p_end);
  }
  __syncthreads();

  for (int j = len; j >= 1; --j) {
    const int max_l = (j < max_span) ? j : max_span;
    if (tid < num_types) {
      const int t = tid;
      const float ga_j = s_grad_alpha[t];
      const float aj = alpha_b[static_cast<size_t>(j) * num_types + t];
      for (int l = 1; l <= max_l; ++l) {
        const int i = j - l;
        const size_t span_off = (static_cast<size_t>(i) * max_span + (l - 1)) * num_types + t;
        float sc = span_b[span_off];
        if (l > 1 && t == 0) {
          sc += SEMI_CRF_NEG_INF;
        }
        const float at_i = at_b[static_cast<size_t>(i) * num_types + t];
        const float w = safe_exp_diff(at_i + sc, aj);
        const float marg = ga_j * w;
        grad_span_b[span_off] = g * marg;
        s_ring[(i % max_span) * num_types + t] += marg;
      }
    }
    __syncthreads();

    const int k = j - 1;
    const int slot = k % max_span;
    if (k == 0) {
      if (tid < num_types) {
        atomicAdd(&grad_start[tid], g * s_ring[slot * num_types + tid]);
      }
    } else {
      if (tid < num_types) {
        s_gat_k[tid] = s_ring[slot * num_types + tid];
        s_ring[slot * num_types + tid] = 0.0f;
        s_alpha_k[tid] = alpha_b[static_cast<size_t>(k) * num_types + tid];
        s_at_k[tid] = at_b[static_cast<size_t>(k) * num_types + tid];
      }
      __syncthreads();
      if (tid < num_types) {
        const int p = tid;
        const float ak_p = s_alpha_k[p];
        const float* trans_row = s_trans + p * num_types;
        float ga_k_p = 0.0f;
        if (cache_grad_trans) {
          float* gt_row = s_grad_trans + p * num_types;
          for (int t = 0; t < num_types; ++t) {
            float w_pt = safe_exp_diff(ak_p + trans_row[t], s_at_k[t]);
            float m_pt = s_gat_k[t] * w_pt;
            ga_k_p += m_pt;
            gt_row[t] += g * m_pt;
          }
        } else {
          for (int t = 0; t < num_types; ++t) {
            float w_pt = safe_exp_diff(ak_p + trans_row[t], s_at_k[t]);
            float m_pt = s_gat_k[t] * w_pt;
            ga_k_p += m_pt;
            if (m_pt != 0.0f) {
              atomicAdd(&grad_transitions[p * num_types + t], g * m_pt);
            }
          }
        }
        s_grad_alpha[p] = ga_k_p;
      }
      __syncthreads();
    }
  }

  if (cache_grad_trans) {
    __syncthreads();
    for (int idx = tid; idx < trans_total; idx += blockDim.x) {
      float v = s_grad_trans[idx];
      if (v != 0.0f) {
        atomicAdd(&grad_transitions[idx], v);
      }
    }
  }
}

int warp_aligned_threads(int n) {
  int t = ((n + 31) / 32) * 32;
  return (t < 32) ? 32 : t;
}

}  // namespace

extern "C" {

int trainer_linear_chain_crf_forward_cuda(
    const float* emissions,
    const float* transitions,
    const float* start_transitions,
    const float* end_transitions,
    const uint8_t* mask,
    float* alpha_out,
    float* log_z_out,
    int batch,
    int seq_len,
    int num_tags,
    cudaStream_t stream) {
  if (batch <= 0 || seq_len <= 0 || num_tags <= 0 || num_tags > 256) {
    return -1;
  }
  const int threads = warp_aligned_threads(num_tags);
  const size_t base_smem = static_cast<size_t>(2 * num_tags) * sizeof(float);
  const size_t trans_smem = static_cast<size_t>(num_tags) * num_tags * sizeof(float);
  const bool cache_trans = (base_smem + trans_smem <= MAX_SMEM_BYTES);
  const size_t smem = cache_trans ? (base_smem + trans_smem) : base_smem;

  linear_chain_crf_forward_kernel<<<batch, threads, smem, stream>>>(
      emissions,
      transitions,
      start_transitions,
      end_transitions,
      mask,
      alpha_out,
      log_z_out,
      seq_len,
      num_tags,
      cache_trans);
  return (cudaGetLastError() == cudaSuccess) ? 0 : -1;
}

int trainer_linear_chain_crf_backward_cuda(
    const float* emissions,
    const float* transitions,
    const float* end_transitions,
    const uint8_t* mask,
    const float* alpha,
    const float* log_z,
    const float* grad_log_z,
    float* grad_emissions,
    float* grad_transitions,
    float* grad_start,
    float* grad_end,
    int batch,
    int seq_len,
    int num_tags,
    cudaStream_t stream) {
  if (batch <= 0 || seq_len <= 0 || num_tags <= 0 || num_tags > 256) {
    return -1;
  }
  const int threads = warp_aligned_threads(num_tags);
  const size_t base_smem = static_cast<size_t>(4 * num_tags) * sizeof(float);
  const size_t trans_smem = static_cast<size_t>(num_tags) * num_tags * sizeof(float);
  const bool cache_trans = (base_smem + trans_smem <= MAX_SMEM_BYTES);
  const bool cache_grad_trans = cache_trans && (base_smem + 2 * trans_smem <= MAX_SMEM_BYTES);
  const size_t smem = base_smem + (cache_trans ? trans_smem : 0) + (cache_grad_trans ? trans_smem : 0);

  linear_chain_crf_backward_kernel<<<batch, threads, smem, stream>>>(
      emissions,
      transitions,
      end_transitions,
      mask,
      alpha,
      log_z,
      grad_log_z,
      grad_emissions,
      grad_transitions,
      grad_start,
      grad_end,
      seq_len,
      num_tags,
      cache_trans,
      cache_grad_trans);
  return (cudaGetLastError() == cudaSuccess) ? 0 : -1;
}

int trainer_semi_markov_crf_forward_cuda(
    const float* span_scores,
    const float* transitions,
    const float* start_transitions,
    const float* end_transitions,
    const int64_t* lengths,
    float* alpha_out,
    float* alpha_trans_out,
    float* log_z_out,
    int batch,
    int seq_len,
    int max_span,
    int num_types,
    cudaStream_t stream) {
  if (batch <= 0 || seq_len < 0 || max_span <= 0 || num_types <= 0 || num_types > 256) {
    return -1;
  }
  const int threads = warp_aligned_threads(num_types);
  const size_t smem =
      (static_cast<size_t>(num_types) * num_types + static_cast<size_t>(max_span + 1) * num_types) * sizeof(float);
  if (smem > MAX_SMEM_BYTES) {
    return -1;
  }

  semi_markov_crf_forward_kernel<<<batch, threads, smem, stream>>>(
      span_scores,
      transitions,
      start_transitions,
      end_transitions,
      lengths,
      alpha_out,
      alpha_trans_out,
      log_z_out,
      seq_len,
      max_span,
      num_types);
  return (cudaGetLastError() == cudaSuccess) ? 0 : -1;
}

int trainer_semi_markov_crf_backward_cuda(
    const float* span_scores,
    const float* transitions,
    const float* end_transitions,
    const int64_t* lengths,
    const float* alpha,
    const float* alpha_trans,
    const float* log_z,
    const float* grad_log_z,
    float* grad_span_scores,
    float* grad_transitions,
    float* grad_start,
    float* grad_end,
    int batch,
    int seq_len,
    int max_span,
    int num_types,
    cudaStream_t stream) {
  if (batch <= 0 || seq_len < 0 || max_span <= 0 || num_types <= 0 || num_types > 256) {
    return -1;
  }
  const int threads = warp_aligned_threads(num_types);
  const size_t trans_smem = static_cast<size_t>(num_types) * num_types * sizeof(float);
  const size_t work_smem = static_cast<size_t>(max_span + 4) * num_types * sizeof(float);
  if (trans_smem + work_smem > MAX_SMEM_BYTES) {
    return -1;
  }
  const bool cache_grad_trans = (2 * trans_smem + work_smem <= MAX_SMEM_BYTES);
  const size_t smem = trans_smem + (cache_grad_trans ? trans_smem : 0) + work_smem;

  semi_markov_crf_backward_kernel<<<batch, threads, smem, stream>>>(
      span_scores,
      transitions,
      end_transitions,
      lengths,
      alpha,
      alpha_trans,
      log_z,
      grad_log_z,
      grad_span_scores,
      grad_transitions,
      grad_start,
      grad_end,
      seq_len,
      max_span,
      num_types,
      cache_grad_trans);
  return (cudaGetLastError() == cudaSuccess) ? 0 : -1;
}

}  // extern "C"
