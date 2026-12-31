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
///
/// Runs entirely on-device with zero host reads (`.int64_value()`, `.nonzero()`, `Vec::try_from`) so a training step
/// never stalls the CUDA stream.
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
	if bsz == 0 || seq == 0 {
		return Ok((features.shallow_clone(), conf.shallow_clone()));
	}
	let device = conf.device();
	let pos = Tensor::arange(seq, (Kind::Int64, device)).unsqueeze(0);
	let row_len = attention_mask
		.ne(0)
		.to_kind(Kind::Int64)
		.sum_dim_intlist(&[1i64][..], false, None)
		.clamp(0, seq);
	let in_prefix = pos.lt_tensor(&row_len.unsqueeze(1));

	let noised = Tensor::rand([bsz], (Kind::Float, device)).lt(p_noise * ramp);
	let has_painted = conf.gt(0.0).logical_and(&in_prefix).any_dim(1, false);
	let do_shift = noised.logical_and(&has_painted).logical_and(&row_len.gt(1));
	let do_false_hit = noised
		.logical_and(&has_painted.logical_not())
		.logical_and(&row_len.gt(0));

	// Circular shift inside each painted row's own active prefix `[0, row_len)` by `shift in 1..row_len`.
	// Positions `>= row_len` map to themselves so padding never leaks into active tokens and never mutates.
	let safe_len = row_len.clamp_min(1);
	let shift_span = (&row_len - 1).clamp_min(1);
	let shift = Tensor::randint_low(0, 1_000_000_000, [bsz], (Kind::Int64, device)).remainder_tensor(&shift_span) + 1;
	let safe_len_2d = safe_len.unsqueeze(1);
	let rolled_pos = (&pos + &safe_len_2d - shift.unsqueeze(1)).remainder_tensor(&safe_len_2d);
	let shift_idx = rolled_pos.where_self(&in_prefix, &pos);

	let conf_shifted = conf.gather(1, &shift_idx, false);
	let feat_shifted = features.gather(1, &shift_idx.unsqueeze(-1).expand_as(features), false);
	let shift_row_2d = do_shift.unsqueeze(1);
	let conf_mid = conf_shifted.where_self(&shift_row_2d, conf);
	let feat_mid = feat_shifted.where_self(&shift_row_2d.unsqueeze(2), features);

	// One-token false hit inside `[0, row_len)` on clean rows (`conf == 0` in active positions).
	let hit_pos = Tensor::randint_low(0, 1_000_000_000, [bsz], (Kind::Int64, device)).remainder_tensor(&safe_len);
	let hit_mask = pos
		.eq_tensor(&hit_pos.unsqueeze(1))
		.logical_and(&do_false_hit.unsqueeze(1));
	let conf_out = conf_mid.masked_fill(&hit_mask, 1.0);
	let feat_out = feat_mid.masked_fill(&hit_mask.unsqueeze(-1), 1.0);

	Ok((feat_out, conf_out))
}

/// Drops postcode anchor confidence on rows carrying `geo_prior_head` or `environment_head` supervision
/// with probability `drop_prob`, independent of the global anchor dropout ramp.
///
/// Runs entirely on-device with zero host reads so CUDA graph capture and training steps never stall.
pub fn drop_geo_prior_anchor(
	conf: &Tensor,
	geo_mask: Option<&Tensor>,
	env_mask: Option<&Tensor>,
	drop_prob: f64,
) -> Tensor {
	if drop_prob <= 0.0 {
		return conf.shallow_clone();
	}
	let supervised = match (geo_mask, env_mask) {
		(Some(gm), Some(em)) => gm.gt(0.0).logical_or(&em.gt(0.0).any_dim(1, false)),
		(Some(gm), None) => gm.gt(0.0),
		(None, Some(em)) => em.gt(0.0).any_dim(1, false),
		(None, None) => return conf.shallow_clone(),
	};
	let rows = Tensor::rand([conf.size()[0]], (Kind::Float, conf.device()));
	let drop_rows = rows.lt(drop_prob).logical_and(&supervised).unsqueeze(1);
	conf.masked_fill(&drop_rows, 0.0)
}

/// The curriculum switches `apply_curricula` reads.
#[derive(Clone, Copy, Debug)]
pub struct Curricula {
	pub gazetteer: bool,
	pub evidence: bool,
	pub evidence_noise_prob: f64,
	pub geo_prior_anchor_drop_prob: f64,
	pub max_steps: i64,
}

/// `apply_curricula`: the anchor's curriculum always, the gazetteer's and the evidence channels' when configured.
pub fn apply_curricula(c: &Curricula, batch: &mut TensorBatch, step: i64) -> Result<()> {
	let geo_mask = batch.geo_mask.as_ref().map(Tensor::shallow_clone);
	let env_mask = batch.env_mask.as_ref().map(Tensor::shallow_clone);
	if let Some(ch) = batch.channel_mut("anchor") {
		ch.2 = perturb_confidence(&ch.2, step, c.max_steps);
		ch.2 = drop_geo_prior_anchor(
			&ch.2,
			geo_mask.as_ref(),
			env_mask.as_ref(),
			c.geo_prior_anchor_drop_prob,
		);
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
	use std::sync::Mutex;
	use tch::Device;

	static RNG_LOCK: Mutex<()> = Mutex::new(());

	#[test]
	fn evidence_noise_never_writes_to_padding_and_preserves_painted_evidence_inside_row_len() {
		let _guard = RNG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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

	#[test]
	fn evidence_noise_preserves_nonzero_padding_is_seeded_deterministic_and_respects_ramp() {
		let _guard = RNG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let mask = Tensor::from_slice(&[
			1i64, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
		])
		.view([4, 6]);
		let features = Tensor::zeros([4, 6, 3], (Kind::Float, Device::Cpu));
		let conf = Tensor::zeros([4, 6], (Kind::Float, Device::Cpu));
		// Sentinel non-zero padding values must neither leak into active positions nor be modified.
		let _ = features.narrow(1, 4, 2).fill_(9.0);
		let _ = conf.narrow(1, 4, 2).fill_(7.0);
		// Row 0: painted at pos 0 and 2 inside len 4.
		let _ = features.get(0).get(0).fill_(0.25);
		let _ = conf.get(0).get(0).fill_(0.6);
		let _ = features.get(0).get(2).fill_(0.5);
		let _ = conf.get(0).get(2).fill_(0.4);
		// Row 1: clean inside len 2 (only padding holds sentinel 7.0).
		// Row 2: len 1 painted at pos 0.
		let _ = features.get(2).get(0).fill_(0.3);
		let _ = conf.get(2).get(0).fill_(0.8);

		// Pre-ramp step or p_noise == 0 is a no-op.
		let (f_pre, c_pre) = perturb_evidence_noise(&features, &conf, &mask, 0, 1000, 1.0).unwrap();
		assert!(f_pre.equal(&features) && c_pre.equal(&conf));
		let (f_zero, c_zero) = perturb_evidence_noise(&features, &conf, &mask, 1000, 1000, 0.0).unwrap();
		assert!(f_zero.equal(&features) && c_zero.equal(&conf));

		// Seeded determinism.
		tch::manual_seed(777);
		let (f1, c1) = perturb_evidence_noise(&features, &conf, &mask, 1000, 1000, 1.0).unwrap();
		tch::manual_seed(777);
		let (f2, c2) = perturb_evidence_noise(&features, &conf, &mask, 1000, 1000, 1.0).unwrap();
		assert!(f1.equal(&f2) && c1.equal(&c2));

		// Padding sentinels untouched and never leaked into active prefixes.
		assert!(f1.narrow(1, 4, 2).equal(&features.narrow(1, 4, 2)));
		assert!(c1.narrow(1, 4, 2).equal(&conf.narrow(1, 4, 2)));
		assert!(c1.get(0).narrow(0, 0, 4).max().double_value(&[]) < 1.0);
		assert!((c1.get(0).narrow(0, 0, 4).sum(Kind::Float).double_value(&[]) - 1.0).abs() < 1e-6);
		// Row 1 was clean in [0..2) despite sentinel 7.0 in padding, so it gets one false hit of 1.0 inside [0..2).
		assert!((c1.get(1).narrow(0, 0, 2).sum(Kind::Float).double_value(&[]) - 1.0).abs() < 1e-6);
		// Row 2 (len 1) and row 3 (len 0) unchanged.
		assert!(c1.get(2).equal(&conf.get(2)));
		assert!(c1.get(3).equal(&conf.get(3)));
	}

	#[test]
	fn geo_prior_anchor_drop_zeros_only_geo_and_env_supervised_rows() {
		let _guard = RNG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		tch::manual_seed(42);
		// 4 rows:
		// row 0: geo-supervised only (geo_mask = 1.0, env_mask = 0.0)
		// row 1: env-supervised only (geo_mask = 0.0, env_mask = [0.0, 1.0])
		// row 2: both geo- and env-supervised
		// row 3: unsupervised (geo_mask = 0.0, env_mask = [0.0, 0.0])
		let anchor_feat = Tensor::ones([4, 3, 2], (Kind::Float, Device::Cpu));
		let anchor_conf =
			Tensor::from_slice(&[0.9f32, 0.8, 0.0, 0.7, 0.6, 0.0, 0.5, 0.4, 0.0, 0.95, 0.85, 0.0]).view([4, 3]);
		let geo_mask = Tensor::from_slice(&[1.0f32, 0.0, 1.0, 0.0]);
		let env_mask = Tensor::from_slice(&[0.0f32, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0]).view([4, 2]);
		let mut batch = TensorBatch {
			input_ids: Tensor::zeros([4, 3], (Kind::Int64, Device::Cpu)),
			attention_mask: Tensor::ones([4, 3], (Kind::Int64, Device::Cpu)),
			labels: Tensor::zeros([4, 3], (Kind::Int64, Device::Cpu)),
			locale_ids: Tensor::zeros([4], (Kind::Int64, Device::Cpu)),
			address_system_ids: Tensor::zeros([4], (Kind::Int64, Device::Cpu)),
			outcome_ids: Tensor::zeros([4], (Kind::Int64, Device::Cpu)),
			channels: vec![("anchor".to_owned(), anchor_feat, anchor_conf.shallow_clone())],
			char_ids: None,
			byte_ids: None,
			case_ids: None,
			boundary_ids: None,
			env_targets: None,
			env_mask: Some(env_mask),
			geo_targets: None,
			geo_mask: Some(geo_mask),
			grammar_family_ids: None,
			outcome_soft_targets: None,
			outcome_soft_mask: None,
			gold_span_starts: None,
			gold_span_lens: None,
			gold_span_types: None,
			gold_span_mask: None,
		};

		// step = 0 keeps the global anchor dropout curriculum at 0.0, isolating geo_prior_anchor_drop_prob = 1.0.
		let curricula = Curricula {
			gazetteer: false,
			evidence: false,
			evidence_noise_prob: 0.0,
			geo_prior_anchor_drop_prob: 1.0,
			max_steps: 1000,
		};
		apply_curricula(&curricula, &mut batch, 0).unwrap();

		let out_conf = &batch.channels[0].2;
		// 100% of geo- or env-supervised rows (0, 1, 2) have zeroed anchor confidence.
		for row in 0..3 {
			assert_eq!(
				out_conf.get(row).abs().sum(Kind::Float).double_value(&[]),
				0.0,
				"supervised row {row} must drop anchor confidence"
			);
		}
		// Unsupervised row 3 retains its anchor channel untouched.
		assert!(
			out_conf.get(3).equal(&anchor_conf.get(3)),
			"unsupervised row 3 must retain its anchor confidence"
		);

		// With geo_prior_anchor_drop_prob = 0.0, supervised rows retain their anchor confidence too.
		let retained = drop_geo_prior_anchor(&anchor_conf, batch.geo_mask.as_ref(), batch.env_mask.as_ref(), 0.0);
		assert!(retained.equal(&anchor_conf));
	}
}
