// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Opt-in length-bucketed micro-batching (`train.length_bucket_batching`).
//!
//! Pools `K` consecutive batches from the sampler, sorts their rows stably by sequence length into length-homogeneous
//! micro-batches, and yields those micro-batches in deterministically shuffled order. Every pooled row is yielded
//! exactly once with zero loss or duplication.

use crate::Result;
use mtf_channels::byte_units::segment_byte_units;
use mtf_sampler::Row;
use std::collections::VecDeque;

/// Default number of batches pooled before sorting by length and shuffling micro-batches.
pub const DEFAULT_POOL_BATCHES: usize = 16;

/// Deterministic SplitMix64 PRNG for shuffling length-homogeneous micro-batches within each pool.
struct SplitMix64(u64);

impl SplitMix64 {
	fn new(seed: u64) -> Self {
		Self(seed.wrapping_add(0x9E37_79B9_7F4A_7C15))
	}

	fn next_u64(&mut self) -> u64 {
		let mut z = self.0;
		self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
		z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
		z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
		z ^ (z >> 31)
	}

	fn shuffle<T>(&mut self, slice: &mut [T]) {
		for i in (1..slice.len()).rev() {
			let j = (self.next_u64() as usize) % (i + 1);
			slice.swap(i, j);
		}
	}
}

/// Estimates a row's model sequence length for length-bucket sorting.
fn estimate_row_length(row: &Row, use_byte_stem: bool) -> usize {
	if use_byte_stem {
		segment_byte_units(&row.raw).len()
	} else if !row.tokens.is_empty() {
		row.tokens.len()
	} else {
		row.raw.chars().count()
	}
}

/// Stateful micro-batch pool that groups `pool_batches` sampler batches by length and yields shuffled micro-batches.
pub struct LengthBucketPool {
	batch_size: usize,
	pool_batches: usize,
	use_byte_stem: bool,
	rng: SplitMix64,
	queue: VecDeque<Vec<Row>>,
	exhausted: bool,
}

impl LengthBucketPool {
	pub fn new(batch_size: usize, pool_batches: usize, seed: i64, use_byte_stem: bool) -> Self {
		Self {
			batch_size: batch_size.max(1),
			pool_batches: pool_batches.max(1),
			use_byte_stem,
			rng: SplitMix64::new(seed as u64),
			queue: VecDeque::new(),
			exhausted: false,
		}
	}

	/// Returns the next length-homogeneous micro-batch, refilling from `fetch` when the queue is empty.
	pub fn next_batch<F>(&mut self, mut fetch: F) -> Result<Option<Vec<Row>>>
	where
		F: FnMut() -> Result<Option<Vec<Row>>>,
	{
		if let Some(batch) = self.queue.pop_front() {
			return Ok(Some(batch));
		}
		if self.exhausted {
			return Ok(None);
		}

		let mut pooled: Vec<(usize, usize, Row)> = Vec::with_capacity(self.batch_size * self.pool_batches);
		let mut ordinal = 0usize;
		for _ in 0..self.pool_batches {
			match fetch()? {
				Some(rows) => {
					for row in rows {
						let len = estimate_row_length(&row, self.use_byte_stem);
						pooled.push((len, ordinal, row));
						ordinal += 1;
					}
				}
				None => {
					self.exhausted = true;
					break;
				}
			}
		}

		if pooled.is_empty() {
			return Ok(None);
		}

		pooled.sort_unstable_by_key(|(len, idx, _)| (*len, *idx));
		let mut chunks: Vec<Vec<Row>> = Vec::with_capacity(pooled.len().div_ceil(self.batch_size));
		let mut iter = pooled.into_iter().map(|(_, _, row)| row);
		loop {
			let chunk: Vec<Row> = iter.by_ref().take(self.batch_size).collect();
			if chunk.is_empty() {
				break;
			}
			chunks.push(chunk);
		}
		self.rng.shuffle(&mut chunks);
		self.queue.extend(chunks);
		Ok(self.queue.pop_front())
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::collections::BTreeMap;

	fn make_row(id: usize, word_count: usize) -> Row {
		let raw = (0..word_count).map(|w| format!("w{w}")).collect::<Vec<_>>().join(" ");
		Row {
			raw,
			tokens: vec![],
			labels: vec![],
			country: Some("US".to_owned()),
			source: "synthetic".to_owned(),
			source_id: Some(format!("row-{id}")),
			base_source_id: None,
			spans: None,
		}
	}

	fn synthetic_batches() -> Vec<Vec<Row>> {
		// 10 full batches of 4 plus 1 partial batch of 3 (43 rows total) with wide length spread per input batch.
		let mut rows = Vec::new();
		for i in 0..43 {
			let words = 1 + ((i * 7) % 24);
			rows.push(make_row(i, words));
		}
		rows.chunks(4).map(|c| c.to_vec()).collect()
	}

	#[test]
	fn length_bucket_pool_preserves_every_row_reduces_spread_and_is_deterministic() {
		let input_batches = synthetic_batches();
		let expected_ids: BTreeMap<String, usize> =
			input_batches.iter().flatten().fold(BTreeMap::new(), |mut acc, r| {
				*acc.entry(r.source_id.clone().unwrap()).or_insert(0) += 1;
				acc
			});
		let input_mean_spread: f64 = input_batches
			.iter()
			.map(|b| {
				let lens: Vec<usize> = b.iter().map(|r| estimate_row_length(r, true)).collect();
				(*lens.iter().max().unwrap() - *lens.iter().min().unwrap()) as f64
			})
			.sum::<f64>()
			/ input_batches.len() as f64;

		let run = |seed: i64| -> Vec<Vec<Row>> {
			let mut src = input_batches.clone().into_iter();
			let mut pool = LengthBucketPool::new(4, 4, seed, true);
			let mut out = Vec::new();
			while let Some(batch) = pool.next_batch(|| Ok(src.next())).unwrap() {
				out.push(batch);
			}
			out
		};

		let out_a = run(42);
		let out_b = run(42);
		let out_c = run(99);

		// Deterministic under identical seed; distinct order under another seed.
		assert_eq!(out_a, out_b);
		assert_ne!(out_a, out_c);

		// Exact multiset equality (zero row loss, zero duplication), including partial final batch.
		let got_ids: BTreeMap<String, usize> = out_a.iter().flatten().fold(BTreeMap::new(), |mut acc, r| {
			*acc.entry(r.source_id.clone().unwrap()).or_insert(0) += 1;
			acc
		});
		assert_eq!(got_ids, expected_ids);
		assert_eq!(out_a.iter().map(Vec::len).sum::<usize>(), 43);

		// Within-batch length spread drops substantially compared to unbucketed batches.
		let bucketed_mean_spread: f64 = out_a
			.iter()
			.map(|b| {
				let lens: Vec<usize> = b.iter().map(|r| estimate_row_length(r, true)).collect();
				(*lens.iter().max().unwrap() - *lens.iter().min().unwrap()) as f64
			})
			.sum::<f64>()
			/ out_a.len() as f64;
		assert!(
			bucketed_mean_spread < input_mean_spread * 0.5,
			"expected spread reduction: bucketed={bucketed_mean_spread:.2} vs input={input_mean_spread:.2}"
		);
	}
}
