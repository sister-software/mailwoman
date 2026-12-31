// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `nn/span_scorer.py`: the semi-Markov span scorer, its segment-transition CRF and the gold segmentation.
//!
//! The scorer gives every `(start, length, type)` span a score, `(B, S, max_span, T)`, from the classifier's input.
//! The segment types are `trainer_export::span::segment_types` of the label set, which the exported sidecar names
//! too: `O` and then each tag in the order its BIO labels first name it. The CRF's
//! negative log-likelihood is the span loss. A span of length above 1 cannot be `O`: the length mask adds `-1e4` to
//! those scores before the partition function and the decode, but not to the gold path's score.

use crate::layers::Linear;
use crate::store::Store;
use crate::{fail, Result};
use tch::{Device, Kind, Tensor};

/// The score the length mask and the empty forward variables carry, `_NEG_INF`.
const NEG_INF: f64 = -1e4;

/// One gold segment: `(start, length, type id)`.
pub type Segment = (usize, usize, usize);

/// `gold_segments`: the row's labels read as segments up to its first ignored position, and whether every entity
/// segment fits within `max_span`. An `O` position is a segment of its own.
pub fn gold_segments(
	row: &[i64],
	labels: &[String],
	types: &[String],
	ignore_index: i64,
	max_span: usize,
) -> Result<(Vec<Segment>, bool)> {
	let label = |id: i64| -> Result<&str> {
		usize::try_from(id)
			.ok()
			.and_then(|i| labels.get(i))
			.map(String::as_str)
			.ok_or_else(|| fail!("label id {id} is outside the label set"))
	};
	let type_id = |component: &str| -> Result<usize> {
		types
			.iter()
			.position(|t| t == component)
			.ok_or_else(|| fail!("segment type {component} is not in the segment types"))
	};
	let (mut segments, mut representable, mut i) = (Vec::new(), true, 0usize);
	let n = row.len();
	while i < n {
		if row[i] == ignore_index {
			break;
		}
		let current = label(row[i])?;
		if current == "O" {
			segments.push((i, 1, 0));
			i += 1;
			continue;
		}
		let component = current.split_once('-').map_or(current, |(_, c)| c);
		let inside = format!("I-{component}");
		let mut length = 1;
		while i + length < n && row[i + length] != ignore_index && label(row[i + length])? == inside {
			length += 1;
		}
		if length > max_span {
			representable = false;
		}
		segments.push((i, length, type_id(component)?));
		i += length;
	}
	Ok((segments, representable))
}

/// `SpanScorer`: a start and an end projection, and a type projection of their sum's `tanh`.
pub struct SpanScorer {
	pub max_span: i64,
	start_proj: Linear,
	end_proj: Linear,
	type_out: Linear,
}

impl SpanScorer {
	pub fn new(store: &mut Store, prefix: &str, hidden: i64, span_dim: i64, max_span: i64, types: i64) -> Self {
		Self {
			max_span,
			start_proj: Linear::new(store, &format!("{prefix}.start_proj"), hidden, span_dim, true),
			end_proj: Linear::new(store, &format!("{prefix}.end_proj"), hidden, span_dim, true),
			type_out: Linear::new(store, &format!("{prefix}.type_out"), span_dim, types, true),
		}
	}

	/// The span scores `(B, S, max_span, T)`: position `[b, i, l]` scores the span of `l + 1` units starting at `i`.
	/// A span that runs past the sequence reads zeros for its end projection, as `F.pad` writes them.
	pub fn forward(&self, h: &Tensor) -> Tensor {
		let starts = self.start_proj.forward(h);
		let ends = self.end_proj.forward(h);
		let shifted: Vec<Tensor> = (0..self.max_span)
			.map(|offset| ends.constant_pad_nd([0, 0, 0, offset]).slice(1, offset, None, 1))
			.collect();
		let shifted = Tensor::stack(&shifted, 2);
		let span_h = (starts.unsqueeze(2) + shifted).tanh();
		self.type_out.forward(&span_h)
	}
}

/// `SemiMarkovCRF`: the segment-type transitions with their start and end scores.
pub struct SemiMarkovCrf {
	pub max_span: i64,
	pub transitions: Tensor,
	pub start_transitions: Tensor,
	pub end_transitions: Tensor,
}

impl SemiMarkovCrf {
	pub fn new(store: &mut Store, prefix: &str, max_span: i64, types: i64) -> Self {
		let zeros = |shape: &[i64]| Tensor::zeros(shape, (Kind::Float, Device::Cpu));
		Self {
			max_span,
			transitions: store.param(&format!("{prefix}.transitions"), zeros(&[types, types])),
			start_transitions: store.param(&format!("{prefix}.start_transitions"), zeros(&[types])),
			end_transitions: store.param(&format!("{prefix}.end_transitions"), zeros(&[types])),
		}
	}

	/// `_length_mask`: `-1e4` on every `O` span longer than one unit.
	fn length_mask(&self, types: i64, device: Device) -> Tensor {
		let mask = Tensor::zeros([self.max_span, types], (Kind::Float, device));
		if self.max_span > 1 {
			let _ = mask.narrow(0, 1, self.max_span - 1).select(1, 0).fill_(NEG_INF);
		}
		mask
	}

	/// `log_partition`: the log of the sum over every segmentation of `[0, length)` of its score.
	///
	/// On CUDA builds with the fused kernel compiled and eligible, dispatches to the shared-memory CUDA kernel;
	/// otherwise runs the cached pure-`tch` dynamic program.
	pub fn log_partition(&self, span_scores: &Tensor, lengths: &Tensor) -> Tensor {
		match crate::fused_crf::semi_markov_log_partition(
			span_scores,
			&self.transitions,
			&self.start_transitions,
			&self.end_transitions,
			lengths,
		) {
			Ok(Some(out)) => out,
			Ok(None) => self.log_partition_tch(span_scores, lengths),
			Err(err) => panic!("{err}"),
		}
	}

	/// Pure-`tch` semi-Markov log-partition with cached per-start transition summaries (`alpha_trans[i]`) and an
	/// append-only `alphas` vector so backward retains `O(S)` tensors instead of `O(S^2)` full-table copies.
	pub fn log_partition_tch(&self, span_scores: &Tensor, lengths: &Tensor) -> Tensor {
		let size = span_scores.size();
		let (batch, seq_len, types) = (size[0], size[1], size[3]);
		let device = span_scores.device();
		let scores = span_scores.to_kind(Kind::Float) + self.length_mask(types, device);
		let trans_b = self.transitions.to_kind(Kind::Float).unsqueeze(0);
		let start_b = self
			.start_transitions
			.to_kind(Kind::Float)
			.unsqueeze(0)
			.expand([batch, types], false);

		let mut alphas = Vec::with_capacity(seq_len as usize + 1);
		alphas.push(Tensor::full([batch, types], NEG_INF, (Kind::Float, device)));

		let mut alpha_trans = Vec::with_capacity(seq_len as usize);
		if seq_len > 0 {
			alpha_trans.push(start_b);
		}

		for j in 1..=seq_len {
			let max_l = self.max_span.min(j);
			let mut candidates = Vec::with_capacity(max_l as usize);
			for span_len in 1..=max_l {
				let i = j - span_len;
				let segment = scores.select(1, i).select(1, span_len - 1);
				candidates.push(&alpha_trans[i as usize] + segment);
			}
			let value = if candidates.len() == 1 {
				candidates.pop().expect("single candidate")
			} else {
				Tensor::stack(&candidates, 0).logsumexp([0], false)
			};
			if j < seq_len {
				alpha_trans.push((value.unsqueeze(2) + &trans_b).logsumexp([1], false));
			}
			alphas.push(value);
		}

		let alpha = Tensor::stack(&alphas, 1);
		let idx = lengths
			.to_device(device)
			.view([batch, 1, 1])
			.expand([batch, 1, types], false);
		let last = alpha.gather(1, &idx, false).squeeze_dim(1);
		(last + self.end_transitions.to_kind(Kind::Float).unsqueeze(0)).logsumexp([1], false)
	}

	/// `score_segmentation`: each row's gold path score, its span scores plus its transitions.
	pub fn score_segmentation(&self, span_scores: &Tensor, segments: &[Vec<Segment>]) -> Tensor {
		let scores = span_scores.to_kind(Kind::Float);
		let start = self.start_transitions.to_kind(Kind::Float);
		let trans = self.transitions.to_kind(Kind::Float);
		let end = self.end_transitions.to_kind(Kind::Float);
		let totals: Vec<Tensor> = segments
			.iter()
			.enumerate()
			.map(|(b, segmentation)| {
				let mut total = Tensor::zeros([], (Kind::Float, scores.device()));
				let mut prev: Option<usize> = None;
				for &(i, length, t) in segmentation {
					total = total
						+ scores
							.select(0, b as i64)
							.select(0, i as i64)
							.select(0, length as i64 - 1)
							.select(0, t as i64);
					total = total
						+ match prev {
							None => start.select(0, t as i64),
							Some(p) => trans.select(0, p as i64).select(0, t as i64),
						};
					prev = Some(t);
				}
				if let Some(p) = prev {
					total = total + end.select(0, p as i64);
				}
				total
			})
			.collect();
		Tensor::stack(&totals, 0)
	}

	/// `nll`: the partition function less the gold path's score, per row.
	pub fn nll(&self, span_scores: &Tensor, segments: &[Vec<Segment>], lengths: &Tensor) -> Tensor {
		self.log_partition(span_scores, lengths) - self.score_segmentation(span_scores, segments)
	}

	/// Vectorized gold-path score from precomputed segment tensors `(B, K)` with zero host syncs.
	///
	/// Valid segments for each row `b` must be packed contiguously in `0..num_segs[b]` with `seg_mask[b, k] != 0`.
	/// `lens_minus_1` holds `length - 1` (`0..max_span`). Rows with zero valid segments score `0.0`.
	pub fn score_segmentation_tensors(
		&self,
		span_scores: &Tensor,
		starts: &Tensor,
		lens_minus_1: &Tensor,
		types: &Tensor,
		seg_mask: &Tensor,
	) -> Tensor {
		let size = span_scores.size();
		let (batch, seq_len, max_span, num_types) = (size[0], size[1], size[2], size[3]);
		let device = span_scores.device();
		let k_width = starts.size()[1];
		if k_width == 0 || seq_len == 0 {
			return Tensor::zeros([batch], (Kind::Float, device));
		}
		let scores = span_scores.to_kind(Kind::Float).contiguous();
		let mask_bool = seg_mask.to_kind(Kind::Bool);
		let mask_f = mask_bool.to_kind(Kind::Float);
		let safe_starts = starts.clamp(0, (seq_len - 1).max(0));
		let safe_lens = lens_minus_1.clamp(0, (max_span - 1).max(0));
		let safe_types = types.clamp(0, (num_types - 1).max(0));

		let flat_scores = scores.view([batch, seq_len * max_span * num_types]);
		let flat_idx = (&safe_starts * max_span + &safe_lens) * num_types + &safe_types;
		let emit = flat_scores.gather(1, &flat_idx, false);
		let emit_sum = (emit * &mask_f).sum_dim_intlist(&[1i64][..], false, None);

		let has_seg = mask_f.select(1, 0);
		let start_score = self
			.start_transitions
			.to_kind(Kind::Float)
			.index(&[Some(&safe_types.select(1, 0))])
			* &has_seg;

		let trans_sum = if k_width > 1 {
			let prev = safe_types.narrow(1, 0, k_width - 1);
			let curr = safe_types.narrow(1, 1, k_width - 1);
			let t_idx = (prev * num_types + curr).reshape([-1]);
			let trans_flat = self.transitions.to_kind(Kind::Float).reshape([num_types * num_types]);
			let trans = trans_flat.index(&[Some(&t_idx)]).view([batch, k_width - 1]);
			(trans * mask_f.narrow(1, 1, k_width - 1)).sum_dim_intlist(&[1i64][..], false, None)
		} else {
			Tensor::zeros([batch], (Kind::Float, device))
		};

		let num_segs = mask_bool.sum_dim_intlist(&[1i64][..], false, None).to_kind(Kind::Int64);
		let last_k = (&num_segs - 1).clamp_min(0);
		let last_type = safe_types.gather(1, &last_k.unsqueeze(1), false).squeeze_dim(1);
		let end_score = self.end_transitions.to_kind(Kind::Float).index(&[Some(&last_type)]) * &has_seg;

		emit_sum + start_score + trans_sum + end_score
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	/// Reference loop implementation of `SemiMarkovCrf::log_partition` (pre-caching copy-based DP).
	fn log_partition_reference(crf: &SemiMarkovCrf, span_scores: &Tensor, lengths: &Tensor) -> Tensor {
		let size = span_scores.size();
		let (batch, seq_len, types) = (size[0], size[1], size[3]);
		let scores = span_scores.to_kind(Kind::Float) + crf.length_mask(types, span_scores.device());
		let trans = crf.transitions.to_kind(Kind::Float);
		let mut alpha = Tensor::full([batch, seq_len + 1, types], NEG_INF, (Kind::Float, scores.device()));
		for j in 1..=seq_len {
			let mut candidates = Vec::new();
			for span_len in 1..=crf.max_span.min(j) {
				let i = j - span_len;
				let segment = scores.select(1, i).select(1, span_len - 1);
				let prev = if i == 0 {
					crf.start_transitions
						.to_kind(Kind::Float)
						.unsqueeze(0)
						.expand([batch, types], false)
				} else {
					(alpha.select(1, i).unsqueeze(2) + trans.unsqueeze(0)).logsumexp([1], false)
				};
				candidates.push(prev + segment);
			}
			alpha = alpha.copy();
			let value = Tensor::stack(&candidates, 0).logsumexp([0], false);
			alpha.select(1, j).copy_(&value);
		}
		let idx = lengths
			.to_device(alpha.device())
			.view([batch, 1, 1])
			.expand([batch, 1, types], false);
		let last = alpha.gather(1, &idx, false).squeeze_dim(1);
		(last + crf.end_transitions.to_kind(Kind::Float).unsqueeze(0)).logsumexp([1], false)
	}

	fn assert_tensor_close(name: &str, a: &Tensor, b: &Tensor, tol: f64) {
		let diff = (a - b).abs().max().double_value(&[]);
		assert!(diff < tol, "{name} max abs diff {diff} >= {tol}");
	}

	fn assert_grad_close(name: &str, a: &Tensor, b: &Tensor, tol: f64) {
		assert_eq!(a.defined(), b.defined(), "{name}: defined mismatch");
		if a.defined() {
			assert_tensor_close(name, a, b, tol);
		}
	}

	#[test]
	fn cached_semi_markov_log_partition_matches_reference_forward_and_backward() {
		tch::manual_seed(29);
		let (types, max_span) = (6i64, 4i64);
		for (seq_len, lengths_data) in [
			(1i64, vec![1i64, 0, 1]),
			(8i64, vec![8i64, 5, 1, 3, 0]),
			(3i64, vec![2i64, 3]),
		] {
			let batch = lengths_data.len() as i64;
			let mut store_fast = Store::default();
			let crf_fast = SemiMarkovCrf::new(&mut store_fast, "semi_crf", max_span, types);
			let mut store_ref = Store::default();
			let crf_ref = SemiMarkovCrf::new(&mut store_ref, "semi_crf", max_span, types);
			tch::no_grad(|| {
				let _ = crf_fast.transitions.shallow_clone().uniform_(-0.7, 0.7);
				let _ = crf_fast.start_transitions.shallow_clone().uniform_(-0.7, 0.7);
				let _ = crf_fast.end_transitions.shallow_clone().uniform_(-0.7, 0.7);
				crf_ref.transitions.shallow_clone().copy_(&crf_fast.transitions);
				crf_ref
					.start_transitions
					.shallow_clone()
					.copy_(&crf_fast.start_transitions);
				crf_ref.end_transitions.shallow_clone().copy_(&crf_fast.end_transitions);
			});

			let base_scores = Tensor::randn([batch, seq_len, max_span, types], (Kind::Float, Device::Cpu));
			let scores_fast = base_scores.detach().copy().set_requires_grad(true);
			let scores_ref = base_scores.detach().copy().set_requires_grad(true);
			let lengths = Tensor::from_slice(&lengths_data);
			let weights = Tensor::linspace(0.5, 1.5, batch, (Kind::Float, Device::Cpu));

			let out_fast = crf_fast.log_partition(&scores_fast, &lengths);
			let out_ref = log_partition_reference(&crf_ref, &scores_ref, &lengths);
			assert_tensor_close("log_partition", &out_fast, &out_ref, 1e-5);

			(&out_fast * &weights).sum(Kind::Float).backward();
			(&out_ref * &weights).sum(Kind::Float).backward();

			assert_grad_close("grad span_scores", &scores_fast.grad(), &scores_ref.grad(), 1e-5);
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
