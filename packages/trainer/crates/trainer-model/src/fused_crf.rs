// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Fused CUDA `torch::autograd::Function` CRF partition functions (`csrc/crf_cuda.cu` + `csrc/crf_autograd.cpp`).
//!
//! When built against a CUDA libtorch with `nvcc` available (`cfg(trainer_fused_crf)`), CUDA tensors dispatch to the
//! fused single-block-per-sequence shared-memory kernels unless `MAILWOMAN_DISABLE_FUSED_CRF=1` is set or the tag/type
//! dimensions exceed the shared-memory bounds. CPU builds and oversized shapes return `Ok(None)` so callers fall back
//! to the pure-`tch` implementation.

#[cfg(trainer_fused_crf)]
use crate::fail;
use crate::Result;
use std::sync::OnceLock;
use tch::Tensor;

/// Maximum tag/type cardinality accepted by the fused shared-memory kernels.
const MAX_FUSED_STATES: i64 = 256;
/// Shared-memory ceiling (`44 KiB`) matching `MAX_SMEM_BYTES` in `csrc/crf_cuda.cu`.
const MAX_SMEM_BYTES: usize = 44 * 1024;

#[cfg(trainer_fused_crf)]
mod shim {
	use crate::multi_tensor::message;
	use crate::{fail, Result};
	use std::ffi::c_char;
	use tch::Tensor;

	const ERROR_BYTES: usize = 1024;

	extern "C" {
		fn trainer_linear_chain_crf_log_partition_cuda(
			emissions: *const torch_sys::C_tensor,
			transitions: *const torch_sys::C_tensor,
			start_transitions: *const torch_sys::C_tensor,
			end_transitions: *const torch_sys::C_tensor,
			mask: *const torch_sys::C_tensor,
			err: *mut c_char,
			err_len: usize,
		) -> *mut torch_sys::C_tensor;

		fn trainer_semi_markov_crf_log_partition_cuda(
			span_scores: *const torch_sys::C_tensor,
			transitions: *const torch_sys::C_tensor,
			start_transitions: *const torch_sys::C_tensor,
			end_transitions: *const torch_sys::C_tensor,
			lengths: *const torch_sys::C_tensor,
			err: *mut c_char,
			err_len: usize,
		) -> *mut torch_sys::C_tensor;
	}

	pub fn linear_chain(
		emissions: &Tensor,
		transitions: &Tensor,
		start_transitions: &Tensor,
		end_transitions: &Tensor,
		mask: &Tensor,
	) -> Result<Tensor> {
		let mut err = vec![0 as c_char; ERROR_BYTES];
		// SAFETY: each tensor pointer borrows a live `at::Tensor` for the call and `err` holds `ERROR_BYTES` bytes.
		let ptr = unsafe {
			trainer_linear_chain_crf_log_partition_cuda(
				emissions.as_ptr(),
				transitions.as_ptr(),
				start_transitions.as_ptr(),
				end_transitions.as_ptr(),
				mask.as_ptr(),
				err.as_mut_ptr(),
				ERROR_BYTES,
			)
		};
		if ptr.is_null() {
			return Err(fail!("fused linear-chain CRF CUDA kernel failed: {}", message(&err)));
		}
		// SAFETY: the shim returns an owned heap `at::Tensor`.
		Ok(unsafe { Tensor::from_ptr(ptr) })
	}

	pub fn semi_markov(
		span_scores: &Tensor,
		transitions: &Tensor,
		start_transitions: &Tensor,
		end_transitions: &Tensor,
		lengths: &Tensor,
	) -> Result<Tensor> {
		let mut err = vec![0 as c_char; ERROR_BYTES];
		// SAFETY: each tensor pointer borrows a live `at::Tensor` for the call and `err` holds `ERROR_BYTES` bytes.
		let ptr = unsafe {
			trainer_semi_markov_crf_log_partition_cuda(
				span_scores.as_ptr(),
				transitions.as_ptr(),
				start_transitions.as_ptr(),
				end_transitions.as_ptr(),
				lengths.as_ptr(),
				err.as_mut_ptr(),
				ERROR_BYTES,
			)
		};
		if ptr.is_null() {
			return Err(fail!("fused semi-Markov CRF CUDA kernel failed: {}", message(&err)));
		}
		// SAFETY: the shim returns an owned heap `at::Tensor`.
		Ok(unsafe { Tensor::from_ptr(ptr) })
	}
}

/// Whether this binary compiled the fused CUDA CRF kernels (`nvcc` + CUDA libtorch).
pub const fn compiled() -> bool {
	cfg!(trainer_fused_crf)
}

/// Whether `MAILWOMAN_DISABLE_FUSED_CRF=1` disables dispatch to the fused CUDA CRF kernels.
pub fn disabled_by_env() -> bool {
	static DISABLED: OnceLock<bool> = OnceLock::new();
	*DISABLED.get_or_init(|| std::env::var("MAILWOMAN_DISABLE_FUSED_CRF").as_deref() == Ok("1"))
}

/// Whether `SemiMarkovCrf` dimensions fit inside the fused CUDA kernel's shared-memory budget.
pub fn semi_markov_fits_smem(max_span: i64, num_types: i64) -> bool {
	if max_span <= 0 || num_types <= 0 || num_types > MAX_FUSED_STATES {
		return false;
	}
	let t = num_types as usize;
	let l = max_span as usize;
	let fwd_smem = (t * t + (l + 1) * t) * std::mem::size_of::<f32>();
	let bwd_min_smem = (t * t + (l + 4) * t) * std::mem::size_of::<f32>();
	fwd_smem <= MAX_SMEM_BYTES && bwd_min_smem <= MAX_SMEM_BYTES
}

/// Runs the fused CUDA linear-chain CRF log-partition when available and eligible, returning `Ok(None)` when the
/// caller should fall back to the pure-`tch` implementation.
pub fn linear_chain_log_partition(
	emissions: &Tensor,
	masked_transitions: &Tensor,
	masked_start: &Tensor,
	end_transitions: &Tensor,
	mask: &Tensor,
) -> Result<Option<Tensor>> {
	if !compiled() || disabled_by_env() || !emissions.device().is_cuda() {
		return Ok(None);
	}
	let size = emissions.size();
	if size.len() != 3 {
		return Ok(None);
	}
	let (batch, seq_len, num_tags) = (size[0], size[1], size[2]);
	if batch <= 0 || seq_len <= 0 || num_tags <= 0 || num_tags > MAX_FUSED_STATES {
		return Ok(None);
	}
	#[cfg(trainer_fused_crf)]
	{
		let out = shim::linear_chain(emissions, masked_transitions, masked_start, end_transitions, mask)?;
		Ok(Some(out))
	}
	#[cfg(not(trainer_fused_crf))]
	{
		let _ = (masked_transitions, masked_start, end_transitions, mask);
		Ok(None)
	}
}

/// Runs the fused CUDA semi-Markov CRF log-partition when available and eligible, returning `Ok(None)` when the
/// caller should fall back to the pure-`tch` implementation.
pub fn semi_markov_log_partition(
	span_scores: &Tensor,
	transitions: &Tensor,
	start_transitions: &Tensor,
	end_transitions: &Tensor,
	lengths: &Tensor,
) -> Result<Option<Tensor>> {
	if !compiled() || disabled_by_env() || !span_scores.device().is_cuda() {
		return Ok(None);
	}
	let size = span_scores.size();
	if size.len() != 4 {
		return Ok(None);
	}
	let (batch, seq_len, max_span, num_types) = (size[0], size[1], size[2], size[3]);
	if batch <= 0 || seq_len < 0 || !semi_markov_fits_smem(max_span, num_types) {
		return Ok(None);
	}
	#[cfg(trainer_fused_crf)]
	{
		let out = shim::semi_markov(span_scores, transitions, start_transitions, end_transitions, lengths)?;
		Ok(Some(out))
	}
	#[cfg(not(trainer_fused_crf))]
	{
		let _ = (transitions, start_transitions, end_transitions, lengths);
		Ok(None)
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::crf::LinearChainCrf;
	use crate::span::SemiMarkovCrf;
	use crate::store::Store;
	use tch::{Device, Kind};

	const SEMI_CRF_NEG_INF: f32 = -1e4;

	fn safe_exp_diff(val: f32, r: f32) -> f32 {
		if !val.is_finite() || !r.is_finite() {
			return 0.0;
		}
		let d = val - r;
		if d < -88.0 {
			0.0
		} else {
			d.exp()
		}
	}

	fn logsumexp_slice(vals: &[f32]) -> f32 {
		let m = vals.iter().copied().fold(f32::NEG_INFINITY, f32::max);
		if !m.is_finite() {
			return f32::NEG_INFINITY;
		}
		let sum: f32 = vals
			.iter()
			.copied()
			.filter(|v| v.is_finite())
			.map(|v| (v - m).exp())
			.sum();
		m + sum.ln()
	}

	/// Direct CPU mirror of `csrc/crf_cuda.cu`'s linear-chain CRF forward-backward equations.
	#[allow(clippy::type_complexity, clippy::too_many_arguments, clippy::needless_range_loop)]
	fn cpu_linear_chain_fwd_bwd(
		emissions: &[f32],
		transitions: &[f32],
		start: &[f32],
		end: &[f32],
		mask: &[u8],
		grad_log_z: &[f32],
		batch: usize,
		seq_len: usize,
		num_tags: usize,
	) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
		let mut alpha = vec![0.0f32; batch * seq_len * num_tags];
		let mut log_z = vec![0.0f32; batch];
		for b in 0..batch {
			let e_off = b * seq_len * num_tags;
			let m_off = b * seq_len;
			for c in 0..num_tags {
				alpha[e_off + c] = start[c] + emissions[e_off + c];
			}
			for t in 1..seq_len {
				let active = mask[m_off + t] != 0;
				for c in 0..num_tags {
					let prev_idx = e_off + (t - 1) * num_tags;
					let cur_idx = e_off + t * num_tags + c;
					if !active {
						alpha[cur_idx] = alpha[prev_idx + c];
					} else {
						let vals: Vec<f32> = (0..num_tags)
							.map(|p| alpha[prev_idx + p] + transitions[p * num_tags + c])
							.collect();
						alpha[cur_idx] = logsumexp_slice(&vals) + emissions[cur_idx];
					}
				}
			}
			let last_off = e_off + (seq_len - 1) * num_tags;
			let end_vals: Vec<f32> = (0..num_tags).map(|c| alpha[last_off + c] + end[c]).collect();
			log_z[b] = logsumexp_slice(&end_vals);
		}

		let mut grad_emit = vec![0.0f32; batch * seq_len * num_tags];
		let mut grad_trans = vec![0.0f32; num_tags * num_tags];
		let mut grad_start = vec![0.0f32; num_tags];
		let mut grad_end = vec![0.0f32; num_tags];
		for b in 0..batch {
			let g = grad_log_z[b];
			let lz = log_z[b];
			let e_off = b * seq_len * num_tags;
			let m_off = b * seq_len;
			let mut beta_next = end.to_vec();
			let last_off = e_off + (seq_len - 1) * num_tags;
			for c in 0..num_tags {
				grad_end[c] += g * safe_exp_diff(alpha[last_off + c] + end[c], lz);
			}
			for t in (1..seq_len).rev() {
				if mask[m_off + t] == 0 {
					continue;
				}
				let mut emit_beta = vec![0.0f32; num_tags];
				for c in 0..num_tags {
					let idx = e_off + t * num_tags + c;
					grad_emit[idx] = g * safe_exp_diff(alpha[idx] + beta_next[c], lz);
					emit_beta[c] = emissions[idx] + beta_next[c];
				}
				let mut beta_curr = vec![0.0f32; num_tags];
				let prev_off = e_off + (t - 1) * num_tags;
				for p in 0..num_tags {
					let vals: Vec<f32> = (0..num_tags)
						.map(|c| transitions[p * num_tags + c] + emit_beta[c])
						.collect();
					beta_curr[p] = logsumexp_slice(&vals);
					for c in 0..num_tags {
						let p_tr =
							safe_exp_diff(alpha[prev_off + p] + transitions[p * num_tags + c] + emit_beta[c], lz);
						grad_trans[p * num_tags + c] += g * p_tr;
					}
				}
				beta_next = beta_curr;
			}
			for c in 0..num_tags {
				let gp0 = g * safe_exp_diff(alpha[e_off + c] + beta_next[c], lz);
				grad_emit[e_off + c] = gp0;
				grad_start[c] += gp0;
			}
		}
		(log_z, grad_emit, grad_trans, grad_start, grad_end)
	}

	/// Direct CPU mirror of `csrc/crf_cuda.cu`'s semi-Markov CRF forward-backward equations.
	#[allow(clippy::type_complexity, clippy::too_many_arguments, clippy::needless_range_loop)]
	fn cpu_semi_markov_fwd_bwd(
		span_scores: &[f32],
		transitions: &[f32],
		start: &[f32],
		end: &[f32],
		lengths: &[i64],
		grad_log_z: &[f32],
		batch: usize,
		seq_len: usize,
		max_span: usize,
		num_types: usize,
	) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
		let mut alpha = vec![SEMI_CRF_NEG_INF; batch * (seq_len + 1) * num_types];
		let mut alpha_trans = vec![0.0f32; batch * seq_len * num_types];
		let mut log_z = vec![0.0f32; batch];
		for b in 0..batch {
			let len = lengths[b].clamp(0, seq_len as i64) as usize;
			let s_off = b * seq_len * max_span * num_types;
			let a_off = b * (seq_len + 1) * num_types;
			let at_off = b * seq_len * num_types;
			if seq_len > 0 {
				alpha_trans[at_off..at_off + num_types].copy_from_slice(start);
			}
			for j in 1..=len {
				let max_l = j.min(max_span);
				for t in 0..num_types {
					let cands: Vec<f32> = (1..=max_l)
						.map(|l| {
							let i = j - l;
							let mut sc = span_scores[s_off + (i * max_span + (l - 1)) * num_types + t];
							if l > 1 && t == 0 {
								sc += SEMI_CRF_NEG_INF;
							}
							alpha_trans[at_off + i * num_types + t] + sc
						})
						.collect();
					alpha[a_off + j * num_types + t] = logsumexp_slice(&cands);
				}
				if j < len {
					for t in 0..num_types {
						let vals: Vec<f32> = (0..num_types)
							.map(|p| alpha[a_off + j * num_types + p] + transitions[p * num_types + t])
							.collect();
						alpha_trans[at_off + j * num_types + t] = logsumexp_slice(&vals);
					}
				}
			}
			let end_vals: Vec<f32> = (0..num_types)
				.map(|t| alpha[a_off + len * num_types + t] + end[t])
				.collect();
			log_z[b] = logsumexp_slice(&end_vals);
		}

		let mut grad_span = vec![0.0f32; batch * seq_len * max_span * num_types];
		let mut grad_trans = vec![0.0f32; num_types * num_types];
		let mut grad_start = vec![0.0f32; num_types];
		let mut grad_end = vec![0.0f32; num_types];
		for b in 0..batch {
			let len = lengths[b].clamp(0, seq_len as i64) as usize;
			let g = grad_log_z[b];
			let lz = log_z[b];
			let s_off = b * seq_len * max_span * num_types;
			let a_off = b * (seq_len + 1) * num_types;
			let at_off = b * seq_len * num_types;
			let mut ring = vec![0.0f32; max_span * num_types];
			let mut grad_alpha = vec![0.0f32; num_types];
			for t in 0..num_types {
				let p_end = safe_exp_diff(alpha[a_off + len * num_types + t] + end[t], lz);
				grad_alpha[t] = p_end;
				grad_end[t] += g * p_end;
			}
			for j in (1..=len).rev() {
				let max_l = j.min(max_span);
				for t in 0..num_types {
					let aj = alpha[a_off + j * num_types + t];
					let ga_j = grad_alpha[t];
					for l in 1..=max_l {
						let i = j - l;
						let off = s_off + (i * max_span + (l - 1)) * num_types + t;
						let mut sc = span_scores[off];
						if l > 1 && t == 0 {
							sc += SEMI_CRF_NEG_INF;
						}
						let w = safe_exp_diff(alpha_trans[at_off + i * num_types + t] + sc, aj);
						let marg = ga_j * w;
						grad_span[off] = g * marg;
						ring[(i % max_span) * num_types + t] += marg;
					}
				}
				let k = j - 1;
				let slot = k % max_span;
				if k == 0 {
					for t in 0..num_types {
						grad_start[t] += g * ring[slot * num_types + t];
					}
				} else {
					let gat_k: Vec<f32> = ring[slot * num_types..(slot + 1) * num_types].to_vec();
					ring[slot * num_types..(slot + 1) * num_types].fill(0.0);
					let mut next_ga = vec![0.0f32; num_types];
					for p in 0..num_types {
						let ak_p = alpha[a_off + k * num_types + p];
						for t in 0..num_types {
							let w_pt = safe_exp_diff(
								ak_p + transitions[p * num_types + t],
								alpha_trans[at_off + k * num_types + t],
							);
							let m_pt = gat_k[t] * w_pt;
							next_ga[p] += m_pt;
							grad_trans[p * num_types + t] += g * m_pt;
						}
					}
					grad_alpha = next_ga;
				}
			}
		}
		(log_z, grad_span, grad_trans, grad_start, grad_end)
	}

	fn grad_vec_or_zeros(t: &Tensor) -> Vec<f32> {
		let g = t.grad();
		if g.defined() {
			Vec::<f32>::try_from(g.contiguous().view([-1])).unwrap()
		} else {
			vec![0.0f32; t.numel()]
		}
	}

	fn assert_close(label: &str, got: &[f32], expected: &[f32], tol: f32) {
		assert_eq!(got.len(), expected.len(), "{label}: length mismatch");
		let max_err = got
			.iter()
			.zip(expected)
			.map(|(a, b)| (a - b).abs())
			.fold(0.0f32, f32::max);
		assert!(max_err < tol, "{label}: max abs error {max_err} >= {tol}");
	}

	#[test]
	fn analytical_linear_chain_crf_matches_autograd_across_masks_and_single_step() {
		tch::manual_seed(123);
		let labels: Vec<String> = vec![
			"O",
			"B-street",
			"I-street",
			"B-locality",
			"I-locality",
			"B-postcode",
			"I-postcode",
		]
		.into_iter()
		.map(str::to_owned)
		.collect();
		let n = labels.len();
		for (seq_len, mask_data) in [
			(1usize, vec![1u8, 1, 1]),
			(6usize, vec![1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]),
		] {
			let batch = 3usize;
			let mut store = Store::default();
			let crf = LinearChainCrf::new(&mut store, "crf", &labels);
			let emissions = Tensor::randn([batch as i64, seq_len as i64, n as i64], (Kind::Float, Device::Cpu))
				.set_requires_grad(true);
			let mask_f = Tensor::from_slice(&mask_data.iter().map(|&v| f32::from(v)).collect::<Vec<_>>())
				.view([batch as i64, seq_len as i64]);
			let weights = Tensor::from_slice(&[0.7f32, -1.3, 0.45]);

			let log_z_tch = crf.log_partition_tch(&emissions, &mask_f);
			let loss = (&log_z_tch * &weights).sum(Kind::Float);
			loss.backward();

			let emit_vec = Vec::<f32>::try_from(emissions.detach().contiguous().view([-1])).unwrap();
			let trans_vec = Vec::<f32>::try_from(crf.masked_transitions().detach().contiguous().view([-1])).unwrap();
			let start_vec =
				Vec::<f32>::try_from(crf.masked_start_transitions().detach().contiguous().view([-1])).unwrap();
			let end_vec = Vec::<f32>::try_from(crf.end_transitions.detach().contiguous().view([-1])).unwrap();
			let w_vec = vec![0.7f32, -1.3, 0.45];

			let (lz_ana, g_emit_ana, g_trans_ana, g_start_ana, g_end_ana) = cpu_linear_chain_fwd_bwd(
				&emit_vec, &trans_vec, &start_vec, &end_vec, &mask_data, &w_vec, batch, seq_len, n,
			);

			let lz_ref = Vec::<f32>::try_from(log_z_tch.detach().view([-1])).unwrap();
			let g_emit_ref = grad_vec_or_zeros(&emissions);
			let g_trans_ref = grad_vec_or_zeros(&crf.transitions);
			let g_start_ref = grad_vec_or_zeros(&crf.start_transitions);
			let g_end_ref = grad_vec_or_zeros(&crf.end_transitions);

			assert_close("linear log_z", &lz_ana, &lz_ref, 1e-5);
			assert_close("linear grad_emissions", &g_emit_ana, &g_emit_ref, 1e-5);
			assert_close("linear grad_transitions", &g_trans_ana, &g_trans_ref, 1e-5);
			assert_close("linear grad_start", &g_start_ana, &g_start_ref, 1e-5);
			assert_close("linear grad_end", &g_end_ana, &g_end_ref, 1e-5);
		}
	}

	#[test]
	fn analytical_semi_markov_crf_matches_autograd_across_lengths_and_zero_len() {
		tch::manual_seed(456);
		let (types, max_span) = (5usize, 4usize);
		for (seq_len, lengths_data) in [(1usize, vec![1i64, 0, 1]), (7usize, vec![7i64, 3, 1, 0])] {
			let batch = lengths_data.len();
			let mut store = Store::default();
			let crf = SemiMarkovCrf::new(&mut store, "semi_crf", max_span as i64, types as i64);
			tch::no_grad(|| {
				let _ = crf.transitions.shallow_clone().uniform_(-0.8, 0.8);
				let _ = crf.start_transitions.shallow_clone().uniform_(-0.8, 0.8);
				let _ = crf.end_transitions.shallow_clone().uniform_(-0.8, 0.8);
			});
			let span_scores = Tensor::randn(
				[batch as i64, seq_len as i64, max_span as i64, types as i64],
				(Kind::Float, Device::Cpu),
			)
			.set_requires_grad(true);
			let lengths = Tensor::from_slice(&lengths_data);
			let w_vec: Vec<f32> = (0..batch).map(|i| 0.5 + 0.35 * i as f32).collect();
			let weights = Tensor::from_slice(&w_vec);

			let log_z_tch = crf.log_partition_tch(&span_scores, &lengths);
			let loss = (&log_z_tch * &weights).sum(Kind::Float);
			loss.backward();

			let span_vec = Vec::<f32>::try_from(span_scores.detach().contiguous().view([-1])).unwrap();
			let trans_vec = Vec::<f32>::try_from(crf.transitions.detach().contiguous().view([-1])).unwrap();
			let start_vec = Vec::<f32>::try_from(crf.start_transitions.detach().contiguous().view([-1])).unwrap();
			let end_vec = Vec::<f32>::try_from(crf.end_transitions.detach().contiguous().view([-1])).unwrap();

			let (lz_ana, g_span_ana, g_trans_ana, g_start_ana, g_end_ana) = cpu_semi_markov_fwd_bwd(
				&span_vec,
				&trans_vec,
				&start_vec,
				&end_vec,
				&lengths_data,
				&w_vec,
				batch,
				seq_len,
				max_span,
				types,
			);

			let lz_ref = Vec::<f32>::try_from(log_z_tch.detach().view([-1])).unwrap();
			let g_span_ref = grad_vec_or_zeros(&span_scores);
			let g_trans_ref = grad_vec_or_zeros(&crf.transitions);
			let g_start_ref = grad_vec_or_zeros(&crf.start_transitions);
			let g_end_ref = grad_vec_or_zeros(&crf.end_transitions);

			assert_close("semi log_z", &lz_ana, &lz_ref, 1e-5);
			assert_close("semi grad_span_scores", &g_span_ana, &g_span_ref, 1e-5);
			assert_close("semi grad_transitions", &g_trans_ana, &g_trans_ref, 1e-5);
			assert_close("semi grad_start", &g_start_ana, &g_start_ref, 1e-5);
			assert_close("semi grad_end", &g_end_ana, &g_end_ref, 1e-5);
		}
	}

	#[test]
	fn semi_markov_smem_budget_accepts_stage3_intl_and_rejects_oversized() {
		assert!(semi_markov_fits_smem(8, 25));
		assert!(semi_markov_fits_smem(8, 49));
		assert!(!semi_markov_fits_smem(8, 257));
		assert!(!semi_markov_fits_smem(0, 25));
	}
}
