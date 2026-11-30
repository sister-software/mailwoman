// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `train/noise.py`'s evidence curricula and `loop.py`'s `apply_curricula`, drawing from the global generator in
//! Python's order.

use crate::batch::TensorBatch;
use crate::Result;
use tch::{Kind, Tensor};

const START_FRAC: f64 = 0.25;
const RAMP_FRAC: f64 = 0.50;
const ZERO_OUT_MAX: f64 = 0.15;

/// How far into the curriculum `step` is, or `None` before it starts.
fn ramp(step: i64, max_steps: i64) -> Option<f64> {
	let start = START_FRAC * max_steps as f64;
	if (step as f64) < start {
		return None;
	}
	let span = (RAMP_FRAC - START_FRAC) * max_steps as f64;
	Some(1.0f64.min((step as f64 - start) / span.max(1.0)))
}

/// `perturb_anchor_confidence` (and `perturb_gazetteer_confidence`, the same curriculum).
pub fn perturb_confidence(conf: &Tensor, step: i64, max_steps: i64) -> Tensor {
	let Some(ramp) = ramp(step, max_steps) else {
		return conf.shallow_clone();
	};
	let alpha = conf.rand_like() * 0.4 + 0.8;
	let out = (conf * alpha).clamp(0.0, 1.0);
	let rows = Tensor::rand([conf.size()[0]], (Kind::Float, conf.device()));
	let row_zero = rows.lt(ZERO_OUT_MAX * ramp).unsqueeze(1);
	out.masked_fill(&row_zero, 0.0)
}

/// `perturb_evidence_noise`: a roll of a row's painted evidence inside `[0..row_len)`, or a one-token false hit inside
/// `[0..row_len)` on a clean row. Zero noise ever lands on padding positions (`attention_mask == 0`).
pub fn perturb_evidence_noise(
	features: &Tensor,
	conf: &Tensor,
	attention_mask: &Tensor,
	step: i64,
	max_steps: i64,
	p_noise: f64,
) -> Result<(Tensor, Tensor)> {
	if p_noise <= 0.0 {
		return Ok((features.shallow_clone(), conf.shallow_clone()));
	}
	let Some(ramp) = ramp(step, max_steps) else {
		return Ok((features.shallow_clone(), conf.shallow_clone()));
	};
	let size = conf.size();
	let (bsz, seq) = (size[0], size[1]);
	let noised = Tensor::rand([bsz], (Kind::Float, conf.device())).lt(p_noise * ramp);
	if noised.any().int64_value(&[]) == 0 {
		return Ok((features.shallow_clone(), conf.shallow_clone()));
	}
	let features = features.copy();
	let conf = conf.copy();
	let rows: Vec<i64> = Vec::try_from(noised.nonzero().flatten(0, -1))?;
	for i in rows {
		let row_len = attention_mask
			.get(i)
			.ne(0)
			.sum(Kind::Int64)
			.int64_value(&[])
			.clamp(0, seq);
		if row_len == 0 {
			continue;
		}
		if conf.get(i).narrow(0, 0, row_len).gt(0).any().int64_value(&[]) != 0 {
			if row_len <= 1 {
				continue;
			}
			let shift = Tensor::randint_low(1, row_len, [1], (Kind::Int64, conf.device())).int64_value(&[0]);
			let f = features.get(i).narrow(0, 0, row_len).roll([shift], [0]);
			let c = conf.get(i).narrow(0, 0, row_len).roll([shift], [0]);
			features.get(i).narrow(0, 0, row_len).copy_(&f);
			conf.get(i).narrow(0, 0, row_len).copy_(&c);
		} else {
			let pos = Tensor::randint_low(0, row_len, [1], (Kind::Int64, conf.device())).int64_value(&[0]);
			let _ = features.get(i).get(pos).fill_(1.0);
			let _ = conf.get(i).get(pos).fill_(1.0);
		}
	}
	Ok((features, conf))
}

/// The curriculum switches `apply_curricula` reads.
#[derive(Clone, Copy, Debug)]
pub struct Curricula {
	pub gazetteer: bool,
	pub evidence: bool,
	pub evidence_noise_prob: f64,
	pub max_steps: i64,
}

/// `apply_curricula`: the anchor's curriculum always, the gazetteer's and the evidence channels' when configured.
pub fn apply_curricula(c: &Curricula, batch: &mut TensorBatch, step: i64) -> Result<()> {
	if let Some(ch) = batch.channel_mut("anchor") {
		ch.2 = perturb_confidence(&ch.2, step, c.max_steps);
	}
	if c.gazetteer {
		if let Some(ch) = batch.channel_mut("gazetteer") {
			ch.2 = perturb_confidence(&ch.2, step, c.max_steps);
		}
	}
	if c.evidence {
		if c.evidence_noise_prob > 0.0 {
			let mask = batch.attention_mask.shallow_clone();
			for prefix in ["street_type", "locality_surface"] {
				if let Some(ch) = batch.channel_mut(prefix) {
					let (f, conf) =
						perturb_evidence_noise(&ch.1, &ch.2, &mask, step, c.max_steps, c.evidence_noise_prob)?;
					ch.1 = f;
					ch.2 = conf;
				}
			}
		}
		for prefix in ["street_type", "locality_surface"] {
			if let Some(ch) = batch.channel_mut(prefix) {
				ch.2 = perturb_confidence(&ch.2, step, c.max_steps);
			}
		}
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;
	use tch::Device;

	#[test]
	fn evidence_noise_never_writes_to_padding_and_preserves_painted_evidence_inside_row_len() {
		tch::manual_seed(42);
		// 4 rows, padded width 16:
		// row 0: len 4, painted at pos 1
		// row 1: len 3, clean (receives false hit inside [0..3))
		// row 2: len 1, painted at pos 0 (shift skipped because row_len <= 1)
		// row 3: len 0, all padding (skipped completely)
		let mask = Tensor::from_slice(&[
			1i64, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0,
			0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		])
		.view([4, 16]);
		let features = Tensor::zeros([4, 16, 2], (Kind::Float, Device::Cpu));
		let conf = Tensor::zeros([4, 16], (Kind::Float, Device::Cpu));
		let _ = features.get(0).get(1).fill_(0.75);
		let _ = conf.get(0).get(1).fill_(0.9);
		let _ = features.get(2).get(0).fill_(0.5);
		let _ = conf.get(2).get(0).fill_(0.8);

		let pad_mask = mask.eq(0);
		let mut row0_moved = false;
		for _ in 0..32 {
			let (f_out, c_out) = perturb_evidence_noise(&features, &conf, &mask, 1000, 1000, 1.0).unwrap();
			// Zero noise ever lands on padding positions.
			assert_eq!(
				c_out.masked_select(&pad_mask).abs().sum(Kind::Float).double_value(&[]),
				0.0
			);
			assert_eq!(
				f_out
					.masked_select(&pad_mask.unsqueeze(-1).expand_as(&f_out))
					.abs()
					.sum(Kind::Float)
					.double_value(&[]),
				0.0
			);
			// Row 0 keeps its painted evidence strictly inside [0..4) with identical total confidence.
			let r0_sum = c_out.get(0).narrow(0, 0, 4).sum(Kind::Float).double_value(&[]);
			assert!((r0_sum - 0.9).abs() < 1e-6, "row 0 sum {r0_sum}");
			if c_out.get(0).double_value(&[1]) == 0.0 {
				row0_moved = true;
			}
			// Row 1 gets exactly one false hit of 1.0 inside [0..3).
			let r1_sum = c_out.get(1).narrow(0, 0, 3).sum(Kind::Float).double_value(&[]);
			assert!((r1_sum - 1.0).abs() < 1e-6, "row 1 sum {r1_sum}");
			// Row 2 (row_len == 1) is unchanged at pos 0.
			assert!((c_out.get(2).double_value(&[0]) - 0.8).abs() < 1e-6);
		}
		assert!(row0_moved, "row 0 should have shifted within [0..4)");
	}
}
