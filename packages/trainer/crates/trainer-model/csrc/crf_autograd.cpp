// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Custom `torch::autograd::Function` wrappers for the fused CUDA CRF kernels in `csrc/crf_cuda.cu`.
//
// Compiled with the host C++ compiler (not `nvcc`) alongside `csrc/graph.cpp` when linking against
// a CUDA libtorch and `nvcc` is available. Inputs may be FP32 or BF16; the DP runs in FP32 and
// casts analytical gradients back to each input tensor's dtype.

#include <cuda.h>
#include <cuda_runtime_api.h>

#include <ATen/ATen.h>
#include <c10/cuda/CUDAGuard.h>
#include <c10/cuda/CUDAStream.h>
#include <torch/csrc/autograd/custom_function.h>

#include <cstdint>
#include <cstring>
#include <exception>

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
    cudaStream_t stream);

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
    cudaStream_t stream);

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
    cudaStream_t stream);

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
    cudaStream_t stream);
}  // extern "C"

namespace {

void write_error(const std::exception& e, char* err, size_t err_len) {
  if (err == nullptr || err_len == 0) {
    return;
  }
  std::strncpy(err, e.what(), err_len - 1);
  err[err_len - 1] = '\0';
}

struct LinearChainCrfLogPartitionFn : public torch::autograd::Function<LinearChainCrfLogPartitionFn> {
  static at::Tensor forward(
      torch::autograd::AutogradContext* ctx,
      at::Tensor emissions,
      at::Tensor transitions,
      at::Tensor start_transitions,
      at::Tensor end_transitions,
      at::Tensor mask) {
    c10::cuda::CUDAGuard device_guard(emissions.device());
    auto stream = c10::cuda::getCurrentCUDAStream(emissions.device().index()).stream();

    const auto emit_dtype = emissions.scalar_type();
    const auto trans_dtype = transitions.scalar_type();
    const auto start_dtype = start_transitions.scalar_type();
    const auto end_dtype = end_transitions.scalar_type();

    auto emit_f = emissions.to(at::kFloat).contiguous();
    auto trans_f = transitions.to(at::kFloat).contiguous();
    auto start_f = start_transitions.to(at::kFloat).contiguous();
    auto end_f = end_transitions.to(at::kFloat).contiguous();
    auto mask_u8 = mask.ne(0).to(at::kByte).contiguous();

    const int batch = static_cast<int>(emit_f.size(0));
    const int seq_len = static_cast<int>(emit_f.size(1));
    const int num_tags = static_cast<int>(emit_f.size(2));

    auto opts = emit_f.options();
    auto alpha = at::empty({batch, seq_len, num_tags}, opts);
    auto log_z = at::empty({batch}, opts);

    int status = trainer_linear_chain_crf_forward_cuda(
        emit_f.data_ptr<float>(),
        trans_f.data_ptr<float>(),
        start_f.data_ptr<float>(),
        end_f.data_ptr<float>(),
        mask_u8.data_ptr<uint8_t>(),
        alpha.data_ptr<float>(),
        log_z.data_ptr<float>(),
        batch,
        seq_len,
        num_tags,
        stream);
    TORCH_CHECK(status == 0, "linear_chain_crf_forward_cuda kernel launch failed");

    ctx->save_for_backward({emit_f, trans_f, end_f, mask_u8, alpha, log_z});
    ctx->saved_data["emit_dtype"] = static_cast<int64_t>(emit_dtype);
    ctx->saved_data["trans_dtype"] = static_cast<int64_t>(trans_dtype);
    ctx->saved_data["start_dtype"] = static_cast<int64_t>(start_dtype);
    ctx->saved_data["end_dtype"] = static_cast<int64_t>(end_dtype);
    return log_z;
  }

  static torch::autograd::variable_list backward(
      torch::autograd::AutogradContext* ctx,
      torch::autograd::variable_list grad_outputs) {
    auto saved = ctx->get_saved_variables();
    const auto& emit_f = saved[0];
    const auto& trans_f = saved[1];
    const auto& end_f = saved[2];
    const auto& mask_u8 = saved[3];
    const auto& alpha = saved[4];
    const auto& log_z = saved[5];

    c10::cuda::CUDAGuard device_guard(emit_f.device());
    auto stream = c10::cuda::getCurrentCUDAStream(emit_f.device().index()).stream();

    auto grad_log_z = grad_outputs[0].to(at::kFloat).contiguous();
    const int batch = static_cast<int>(emit_f.size(0));
    const int seq_len = static_cast<int>(emit_f.size(1));
    const int num_tags = static_cast<int>(emit_f.size(2));

    auto opts = emit_f.options();
    auto grad_emit = at::empty_like(emit_f);
    auto grad_trans = at::zeros({num_tags, num_tags}, opts);
    auto grad_start = at::zeros({num_tags}, opts);
    auto grad_end = at::zeros({num_tags}, opts);

    int status = trainer_linear_chain_crf_backward_cuda(
        emit_f.data_ptr<float>(),
        trans_f.data_ptr<float>(),
        end_f.data_ptr<float>(),
        mask_u8.data_ptr<uint8_t>(),
        alpha.data_ptr<float>(),
        log_z.data_ptr<float>(),
        grad_log_z.data_ptr<float>(),
        grad_emit.data_ptr<float>(),
        grad_trans.data_ptr<float>(),
        grad_start.data_ptr<float>(),
        grad_end.data_ptr<float>(),
        batch,
        seq_len,
        num_tags,
        stream);
    TORCH_CHECK(status == 0, "linear_chain_crf_backward_cuda kernel launch failed");

    auto emit_dtype = static_cast<at::ScalarType>(ctx->saved_data["emit_dtype"].toInt());
    auto trans_dtype = static_cast<at::ScalarType>(ctx->saved_data["trans_dtype"].toInt());
    auto start_dtype = static_cast<at::ScalarType>(ctx->saved_data["start_dtype"].toInt());
    auto end_dtype = static_cast<at::ScalarType>(ctx->saved_data["end_dtype"].toInt());

    return {
        ctx->needs_input_grad(0) ? grad_emit.to(emit_dtype) : at::Tensor(),
        ctx->needs_input_grad(1) ? grad_trans.to(trans_dtype) : at::Tensor(),
        ctx->needs_input_grad(2) ? grad_start.to(start_dtype) : at::Tensor(),
        ctx->needs_input_grad(3) ? grad_end.to(end_dtype) : at::Tensor(),
        at::Tensor(),
    };
  }
};

struct SemiMarkovCrfLogPartitionFn : public torch::autograd::Function<SemiMarkovCrfLogPartitionFn> {
  static at::Tensor forward(
      torch::autograd::AutogradContext* ctx,
      at::Tensor span_scores,
      at::Tensor transitions,
      at::Tensor start_transitions,
      at::Tensor end_transitions,
      at::Tensor lengths) {
    c10::cuda::CUDAGuard device_guard(span_scores.device());
    auto stream = c10::cuda::getCurrentCUDAStream(span_scores.device().index()).stream();

    const auto span_dtype = span_scores.scalar_type();
    const auto trans_dtype = transitions.scalar_type();
    const auto start_dtype = start_transitions.scalar_type();
    const auto end_dtype = end_transitions.scalar_type();

    auto span_f = span_scores.to(at::kFloat).contiguous();
    auto trans_f = transitions.to(at::kFloat).contiguous();
    auto start_f = start_transitions.to(at::kFloat).contiguous();
    auto end_f = end_transitions.to(at::kFloat).contiguous();
    auto len_i64 = lengths.to(span_f.device(), at::kLong).contiguous();

    const int batch = static_cast<int>(span_f.size(0));
    const int seq_len = static_cast<int>(span_f.size(1));
    const int max_span = static_cast<int>(span_f.size(2));
    const int num_types = static_cast<int>(span_f.size(3));

    auto opts = span_f.options();
    auto alpha = at::empty({batch, seq_len + 1, num_types}, opts);
    auto alpha_trans = at::empty({batch, seq_len, num_types}, opts);
    auto log_z = at::empty({batch}, opts);

    int status = trainer_semi_markov_crf_forward_cuda(
        span_f.data_ptr<float>(),
        trans_f.data_ptr<float>(),
        start_f.data_ptr<float>(),
        end_f.data_ptr<float>(),
        len_i64.data_ptr<int64_t>(),
        alpha.data_ptr<float>(),
        alpha_trans.data_ptr<float>(),
        log_z.data_ptr<float>(),
        batch,
        seq_len,
        max_span,
        num_types,
        stream);
    TORCH_CHECK(status == 0, "semi_markov_crf_forward_cuda kernel launch failed");

    ctx->save_for_backward({span_f, trans_f, end_f, len_i64, alpha, alpha_trans, log_z});
    ctx->saved_data["span_dtype"] = static_cast<int64_t>(span_dtype);
    ctx->saved_data["trans_dtype"] = static_cast<int64_t>(trans_dtype);
    ctx->saved_data["start_dtype"] = static_cast<int64_t>(start_dtype);
    ctx->saved_data["end_dtype"] = static_cast<int64_t>(end_dtype);
    return log_z;
  }

  static torch::autograd::variable_list backward(
      torch::autograd::AutogradContext* ctx,
      torch::autograd::variable_list grad_outputs) {
    auto saved = ctx->get_saved_variables();
    const auto& span_f = saved[0];
    const auto& trans_f = saved[1];
    const auto& end_f = saved[2];
    const auto& len_i64 = saved[3];
    const auto& alpha = saved[4];
    const auto& alpha_trans = saved[5];
    const auto& log_z = saved[6];

    c10::cuda::CUDAGuard device_guard(span_f.device());
    auto stream = c10::cuda::getCurrentCUDAStream(span_f.device().index()).stream();

    auto grad_log_z = grad_outputs[0].to(at::kFloat).contiguous();
    const int batch = static_cast<int>(span_f.size(0));
    const int seq_len = static_cast<int>(span_f.size(1));
    const int max_span = static_cast<int>(span_f.size(2));
    const int num_types = static_cast<int>(span_f.size(3));

    auto opts = span_f.options();
    auto grad_span = at::zeros_like(span_f);
    auto grad_trans = at::zeros({num_types, num_types}, opts);
    auto grad_start = at::zeros({num_types}, opts);
    auto grad_end = at::zeros({num_types}, opts);

    int status = trainer_semi_markov_crf_backward_cuda(
        span_f.data_ptr<float>(),
        trans_f.data_ptr<float>(),
        end_f.data_ptr<float>(),
        len_i64.data_ptr<int64_t>(),
        alpha.data_ptr<float>(),
        alpha_trans.data_ptr<float>(),
        log_z.data_ptr<float>(),
        grad_log_z.data_ptr<float>(),
        grad_span.data_ptr<float>(),
        grad_trans.data_ptr<float>(),
        grad_start.data_ptr<float>(),
        grad_end.data_ptr<float>(),
        batch,
        seq_len,
        max_span,
        num_types,
        stream);
    TORCH_CHECK(status == 0, "semi_markov_crf_backward_cuda kernel launch failed");

    auto span_dtype = static_cast<at::ScalarType>(ctx->saved_data["span_dtype"].toInt());
    auto trans_dtype = static_cast<at::ScalarType>(ctx->saved_data["trans_dtype"].toInt());
    auto start_dtype = static_cast<at::ScalarType>(ctx->saved_data["start_dtype"].toInt());
    auto end_dtype = static_cast<at::ScalarType>(ctx->saved_data["end_dtype"].toInt());

    return {
        ctx->needs_input_grad(0) ? grad_span.to(span_dtype) : at::Tensor(),
        ctx->needs_input_grad(1) ? grad_trans.to(trans_dtype) : at::Tensor(),
        ctx->needs_input_grad(2) ? grad_start.to(start_dtype) : at::Tensor(),
        ctx->needs_input_grad(3) ? grad_end.to(end_dtype) : at::Tensor(),
        at::Tensor(),
    };
  }
};

}  // namespace

extern "C" {

at::Tensor* trainer_linear_chain_crf_log_partition_cuda(
    const at::Tensor* emissions,
    const at::Tensor* transitions,
    const at::Tensor* start_transitions,
    const at::Tensor* end_transitions,
    const at::Tensor* mask,
    char* err,
    size_t err_len) {
  try {
    auto out = LinearChainCrfLogPartitionFn::apply(
        *emissions,
        *transitions,
        *start_transitions,
        *end_transitions,
        *mask);
    return new at::Tensor(std::move(out));
  } catch (const std::exception& e) {
    write_error(e, err, err_len);
    return nullptr;
  }
}

at::Tensor* trainer_semi_markov_crf_log_partition_cuda(
    const at::Tensor* span_scores,
    const at::Tensor* transitions,
    const at::Tensor* start_transitions,
    const at::Tensor* end_transitions,
    const at::Tensor* lengths,
    char* err,
    size_t err_len) {
  try {
    auto out = SemiMarkovCrfLogPartitionFn::apply(
        *span_scores,
        *transitions,
        *start_transitions,
        *end_transitions,
        *lengths);
    return new at::Tensor(std::move(out));
  } catch (const std::exception& e) {
    write_error(e, err, err_len);
    return nullptr;
  }
}

}  // extern "C"
