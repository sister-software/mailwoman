// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `nn/crf.py`'s `LinearChainCRF`: the BIO-masked linear-chain CRF and its negative log-likelihood.

use crate::init;
use crate::store::Store;
use crate::{fail, Result};
use tch::{Kind, Tensor};

/// Whether `prev → curr` is a valid BIO transition: anything into `O` or a `B-`, and `I-x` only after `B-x` or `I-x`.
fn valid_transition(prev: &str, curr: &str) -> bool {
	if curr == "O" {
		return true;
	}
	let Some((curr_prefix, curr_tag)) = curr.split_once('-') else {
		return false;
	};
	if curr_prefix == "B" {
		return true;
	}
	if curr_prefix != "I" || prev == "O" {
		return false;
	}
	match prev.split_once('-') {
		Some((p, tag)) if p == "B" || p == "I" => tag == curr_tag,
		_ => false,
	}
}

/// How the per-sequence NLL is reduced.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reduction {
	Mean,
	Sum,
	PerToken,
}

pub struct LinearChainCrf {
	pub transitions: Tensor,
	pub start_transitions: Tensor,
	pub end_transitions: Tensor,
	pub transition_mask: Tensor,
	pub start_mask: Tensor,
}

impl LinearChainCrf {
	pub fn new(store: &mut Store, prefix: &str, labels: &[String]) -> Self {
		let n = labels.len() as i64;
		let empty = |shape: &[i64]| Tensor::empty(shape, (Kind::Float, tch::Device::Cpu));
		let transitions = store.param(&format!("{prefix}.transitions"), empty(&[n, n]));
		let start_transitions = store.param(&format!("{prefix}.start_transitions"), empty(&[n]));
		let end_transitions = store.param(&format!("{prefix}.end_transitions"), empty(&[n]));
		init::uniform_(&transitions, -0.1, 0.1);
		init::uniform_(&start_transitions, -0.1, 0.1);
		init::uniform_(&end_transitions, -0.1, 0.1);
		let mut mask = vec![0f32; (n * n) as usize];
		for (p, prev) in labels.iter().enumerate() {
			for (c, curr) in labels.iter().enumerate() {
				if !valid_transition(prev, curr) {
					mask[p * n as usize + c] = f32::NEG_INFINITY;
				}
			}
		}
		let start: Vec<f32> = labels
			.iter()
			.map(|l| {
				if l != "O" && l.starts_with("I-") {
					f32::NEG_INFINITY
				} else {
					0.0
				}
			})
			.collect();
		let transition_mask = store.buffer(
			&format!("{prefix}.transition_mask"),
			Tensor::from_slice(&mask).view([n, n]),
			true,
		);
		let start_mask = store.buffer(&format!("{prefix}.start_mask"), Tensor::from_slice(&start), true);
		Self {
			transitions,
			start_transitions,
			end_transitions,
			transition_mask,
			start_mask,
		}
	}

	pub fn masked_transitions(&self) -> Tensor {
		&self.transitions + &self.transition_mask
	}

	pub fn masked_start_transitions(&self) -> Tensor {
		&self.start_transitions + &self.start_mask
	}

	/// The NLL of `tags` under `emissions` `(B, S, N)`, reduced. `mask` is `(B, S)` in the emissions' dtype.
	pub fn nll(&self, emissions: &Tensor, tags: &Tensor, mask: &Tensor, reduction: Reduction) -> Result<Tensor> {
		if emissions.dim() != 3 {
			return Err(fail!("emissions must be (B, S, N), got {:?}", emissions.size()));
		}
		let safe = tags.clamp_min(0);
		let numerator = self.score_sequence(emissions, &safe, mask);
		let denominator = self.log_partition(emissions, mask);
		let nll = denominator - numerator;
		Ok(match reduction {
			Reduction::Mean => nll.mean(None),
			Reduction::Sum => nll.sum(None),
			Reduction::PerToken => nll.sum(None) / mask.sum(None).clamp_min(1),
		})
	}

	fn score_sequence(&self, emissions: &Tensor, tags: &Tensor, mask: &Tensor) -> Tensor {
		let size = emissions.size();
		let (batch, seq_len, num_tags) = (size[0], size[1], size[2]);
		let first = tags.select(1, 0);
		let all_emit = emissions.gather(2, &tags.unsqueeze(2), false).squeeze_dim(2);
		let mut score = self.masked_start_transitions().index(&[Some(&first)]) + all_emit.select(1, 0);
		if seq_len > 1 {
			let tail_mask = mask.narrow(1, 1, seq_len - 1);
			let tail_emit = (all_emit.narrow(1, 1, seq_len - 1) * &tail_mask).sum_dim_intlist(&[1i64][..], false, None);
			let prev = tags.narrow(1, 0, seq_len - 1);
			let curr = tags.narrow(1, 1, seq_len - 1);
			let flat_idx = (prev * num_tags + curr).reshape([-1]);
			let masked = self.masked_transitions().reshape([num_tags * num_tags]);
			let trans = masked.index(&[Some(&flat_idx)]).view([batch, seq_len - 1]);
			let trans_sum = (trans * &tail_mask).sum_dim_intlist(&[1i64][..], false, None);
			score = score + tail_emit + trans_sum;
		}
		let last = Self::last_valid_tag(tags, mask);
		score + self.end_transitions.index(&[Some(&last)])
	}

	fn log_partition(&self, emissions: &Tensor, mask: &Tensor) -> Tensor {
		let masked_trans = self.masked_transitions();
		let masked_start = self.masked_start_transitions();
		match crate::fused_crf::linear_chain_log_partition(
			emissions,
			&masked_trans,
			&masked_start,
			&self.end_transitions,
			mask,
		) {
			Ok(Some(out)) => out,
			Ok(None) => self.log_partition_tch(emissions, mask),
			Err(err) => panic!("{err}"),
		}
	}

	/// Pure-`tch` linear-chain CRF log-partition over `emissions` `(B, S, N)` and `mask` `(B, S)`.
	pub fn log_partition_tch(&self, emissions: &Tensor, mask: &Tensor) -> Tensor {
		let seq_len = emissions.size()[1];
		let mut alpha = self.masked_start_transitions().unsqueeze(0) + emissions.select(1, 0);
		let masked = self.masked_transitions();
		for t in 1..seq_len {
			let broadcast = alpha.unsqueeze(2) + masked.unsqueeze(0) + emissions.select(1, t).unsqueeze(1);
			let new_alpha = broadcast.logsumexp([1], false);
			let keep = mask.select(1, t).unsqueeze(1).to_kind(Kind::Bool);
			alpha = new_alpha.where_self(&keep, &alpha);
		}
		let alpha = alpha + self.end_transitions.unsqueeze(0);
		alpha.logsumexp([1], false)
	}

	fn last_valid_tag(tags: &Tensor, mask: &Tensor) -> Tensor {
		let seq_len = tags.size()[1];
		let lengths = (mask.sum_dim_intlist(&[1i64][..], false, None).to_kind(Kind::Int64) - 1).clamp(0, seq_len - 1);
		tags.gather(1, &lengths.unsqueeze(1), false).squeeze_dim(1)
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use tch::Device;

	fn score_sequence_reference(crf: &LinearChainCrf, emissions: &Tensor, tags: &Tensor, mask: &Tensor) -> Tensor {
		let seq_len = emissions.size()[1];
		let first = tags.select(1, 0);
		let mut score = crf.masked_start_transitions().index(&[Some(&first)])
			+ emissions
				.select(1, 0)
				.gather(1, &first.unsqueeze(1), false)
				.squeeze_dim(1);
		let masked = crf.masked_transitions();
		for t in 1..seq_len {
			let prev = tags.select(1, t - 1);
			let curr = tags.select(1, t);
			let trans = masked.index(&[Some(&prev), Some(&curr)]);
			let emit = emissions
				.select(1, t)
				.gather(1, &curr.unsqueeze(1), false)
				.squeeze_dim(1);
			let step = trans + emit;
			score = score + step * mask.select(1, t);
		}
		let last = LinearChainCrf::last_valid_tag(tags, mask);
		score + crf.end_transitions.index(&[Some(&last)])
	}

	fn assert_close(name: &str, a: &Tensor, b: &Tensor, tol: f64) {
		let diff = (a - b).abs().max().double_value(&[]);
		assert!(diff < tol, "{name} max abs diff {diff} >= {tol}");
	}

	fn assert_grad_close(name: &str, a: &Tensor, b: &Tensor, tol: f64) {
		assert_eq!(a.defined(), b.defined(), "{name}: defined mismatch");
		if a.defined() {
			assert_close(name, a, b, tol);
		}
	}

	#[test]
	fn vectorized_score_sequence_matches_loop_reference_forward_and_backward() {
		tch::manual_seed(37);
		let labels: Vec<String> = vec!["O", "B-street", "I-street", "B-locality", "I-locality"]
			.into_iter()
			.map(str::to_owned)
			.collect();
		let n = labels.len() as i64;
		let cases = vec![
			(1i64, vec![1i64, 0, 3], vec![1.0f32, 1.0, 1.0]),
			(
				5i64,
				vec![
					1, 2, 0, 3, 4, // full valid BIO row
					3, 4, 0, 0, 0, // masked tail
					0, 0, 0, 0, 0, // single-token row
				],
				vec![
					1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0,
				],
			),
		];
		for (seq_len, tag_data, mask_data) in cases {
			let batch = (tag_data.len() as i64) / seq_len;
			let mut s_fast = Store::default();
			let crf_fast = LinearChainCrf::new(&mut s_fast, "crf", &labels);
			let mut s_ref = Store::default();
			let crf_ref = LinearChainCrf::new(&mut s_ref, "crf", &labels);
			tch::no_grad(|| {
				crf_ref.transitions.shallow_clone().copy_(&crf_fast.transitions);
				crf_ref
					.start_transitions
					.shallow_clone()
					.copy_(&crf_fast.start_transitions);
				crf_ref.end_transitions.shallow_clone().copy_(&crf_fast.end_transitions);
			});

			let base_emit = Tensor::randn([batch, seq_len, n], (Kind::Float, Device::Cpu));
			let emit_fast = base_emit.detach().copy().set_requires_grad(true);
			let emit_ref = base_emit.detach().copy().set_requires_grad(true);
			let tags = Tensor::from_slice(&tag_data).view([batch, seq_len]);
			let mask = Tensor::from_slice(&mask_data).view([batch, seq_len]);
			let weights = Tensor::linspace(0.6, 1.4, batch, (Kind::Float, Device::Cpu));

			let out_fast = crf_fast.score_sequence(&emit_fast, &tags, &mask);
			let out_ref = score_sequence_reference(&crf_ref, &emit_ref, &tags, &mask);
			assert_close("score_sequence", &out_fast, &out_ref, 1e-5);

			(&out_fast * &weights).sum(Kind::Float).backward();
			(&out_ref * &weights).sum(Kind::Float).backward();

			assert_grad_close("grad emissions", &emit_fast.grad(), &emit_ref.grad(), 1e-5);
			assert_grad_close(
				"grad transitions",
				&crf_fast.transitions.grad(),
				&crf_ref.transitions.grad(),
				1e-5,
			);
			assert_grad_close(
				"grad start_transitions",
				&crf_fast.start_transitions.grad(),
				&crf_ref.start_transitions.grad(),
				1e-5,
			);
			assert_grad_close(
				"grad end_transitions",
				&crf_fast.end_transitions.grad(),
				&crf_ref.end_transitions.grad(),
				1e-5,
			);
		}
	}
}
