// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Walker/Vose $O(1)$ alias table for weighted discrete sampling with zero rejection waste.
//!
//! Building the table takes $O(n)$ time and memory over $n$ non-negative finite weights with positive sum.
//! Each [`AliasTable::sample`] call returns an index in `0..n` in $O(1)$ time with exact probability
//! `weights[i] / sum(weights)` and 1.0 acceptance per draw.

use crate::error::{Error, Result};
use crate::pyrandom::PyRandom;

/// Precomputed Walker/Vose alias table over a discrete weight vector.
#[derive(Debug, Clone)]
pub struct AliasTable {
	prob: Vec<f64>,
	alias: Vec<usize>,
}

impl AliasTable {
	/// Builds an alias table over `weights`. Refuses empty weights, non-finite/negative entries, or a non-positive sum.
	pub fn new(weights: &[f64]) -> Result<Self> {
		let n = weights.len();
		if n == 0 {
			return Err(Error::Input("alias table requires at least one weight".into()));
		}
		let mut total = 0.0f64;
		for (i, &w) in weights.iter().enumerate() {
			if !w.is_finite() || w < 0.0 {
				return Err(Error::Input(format!(
					"alias table weight[{i}] must be finite and non-negative, got {w:?}"
				)));
			}
			total += w;
		}
		if !(total.is_finite() && total > 0.0) {
			return Err(Error::Input(format!(
				"alias table total weight must be finite and positive, got {total:?}"
			)));
		}

		let scale = n as f64 / total;
		let mut scaled: Vec<f64> = weights.iter().map(|&w| w * scale).collect();
		let mut small = Vec::with_capacity(n);
		let mut large = Vec::with_capacity(n);
		for (i, &s) in scaled.iter().enumerate() {
			if s < 1.0 {
				small.push(i);
			} else {
				large.push(i);
			}
		}

		let mut prob = vec![1.0f64; n];
		let mut alias: Vec<usize> = (0..n).collect();

		while let (Some(l), Some(g)) = (small.pop(), large.pop()) {
			prob[l] = scaled[l];
			alias[l] = g;
			// Numerically stable update: `(scaled[g] + scaled[l]) - 1.0`.
			let remaining = (scaled[g] + scaled[l]) - 1.0;
			scaled[g] = remaining;
			if remaining < 1.0 {
				small.push(g);
			} else {
				large.push(g);
			}
		}
		// Remaining entries have scaled probability ~1.0 (modulo floating-point rounding).
		for g in large {
			prob[g] = 1.0;
			alias[g] = g;
		}
		for l in small {
			prob[l] = 1.0;
			alias[l] = l;
		}

		Ok(Self { prob, alias })
	}

	/// Number of entries in the table.
	pub fn len(&self) -> usize {
		self.prob.len()
	}

	/// Whether the table is empty (always `false` for a constructed table).
	pub fn is_empty(&self) -> bool {
		self.prob.is_empty()
	}

	/// Draws one index in `0..self.len()` in $O(1)$ time with exact weight proportions.
	pub fn sample(&self, rng: &mut PyRandom) -> usize {
		let n = self.prob.len();
		let i = rng.randbelow(n as u128) as usize;
		if rng.random() < self.prob[i] {
			i
		} else {
			self.alias[i]
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::pyrandom::Seed;

	#[test]
	fn alias_table_reproduces_heavy_skewed_weights_in_o1() {
		let weights = [1.0, 2.0, 7.0, 20.0, 0.0, 10.0];
		let total: f64 = weights.iter().sum();
		let table = AliasTable::new(&weights).unwrap();
		let mut rng = PyRandom::new(Seed::Int(42));
		let draws = 200_000usize;
		let mut counts = vec![0usize; weights.len()];
		for _ in 0..draws {
			counts[table.sample(&mut rng)] += 1;
		}
		assert_eq!(counts[4], 0, "zero-weight slot must never be sampled");
		for (i, (&w, &c)) in weights.iter().zip(&counts).enumerate() {
			let expected = w / total;
			let observed = c as f64 / draws as f64;
			assert!(
				(observed - expected).abs() < 0.004,
				"slot {i}: observed {observed:.4} vs expected {expected:.4}"
			);
		}
	}

	#[test]
	fn alias_table_refuses_invalid_weights() {
		assert!(AliasTable::new(&[]).is_err());
		assert!(AliasTable::new(&[0.0, 0.0]).is_err());
		assert!(AliasTable::new(&[1.0, -0.5]).is_err());
		assert!(AliasTable::new(&[1.0, f64::NAN]).is_err());
		assert!(AliasTable::new(&[1.0, f64::INFINITY]).is_err());
	}
}
