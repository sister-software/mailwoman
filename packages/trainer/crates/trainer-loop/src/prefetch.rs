// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Deterministic ordered multi-worker CPU batch prefetch.
//!
//! One sampler thread draws raw batches sequentially in exact sampler order and assigns monotonic sequence numbers
//! (`0, 1, 2, ...`). A pool of worker threads pulls raw batches from a shared bounded channel and runs the pure CPU
//! encode and trim step in parallel. The consumer reorders completed batches through a `BTreeMap<u64, _>` so every
//! batch reaches the training loop in strict sequence order.
//!
//! A fixed permit window (`workers * 2`) bounds total in-flight batches across the sampler, workers, completion
//! channel, and reorder buffer. That bound limits memory growth when one batch encodes slower than later ones and
//! ensures no worker blocks on a full completion channel.

use crate::{fail, Result};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};

/// Optional environment variable overriding the CPU batch-encoding worker count.
pub const PREFETCH_WORKERS_ENV: &str = "MAILWOMAN_PREFETCH_WORKERS";

const MAX_DEFAULT_CUDA_WORKERS: usize = 3;
const MAX_OVERRIDE_WORKERS: usize = 8;

/// Resolves the number of CPU batch-encoding worker threads for a training run.
///
/// When `MAILWOMAN_PREFETCH_WORKERS` parses as an integer, its value is clamped to `1..=8`. Otherwise, CUDA runs
/// default to `(available_parallelism - 1).clamp(1, 3)` and CPU runs use `1` worker to avoid oversubscribing libtorch
/// CPU threads.
pub fn resolve_prefetch_workers(is_cuda: bool) -> usize {
	let available = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
	let override_raw = std::env::var(PREFETCH_WORKERS_ENV).ok();
	resolve_prefetch_workers_with(is_cuda, override_raw.as_deref(), available)
}

fn resolve_prefetch_workers_with(is_cuda: bool, env_override: Option<&str>, available_parallelism: usize) -> usize {
	if let Some(n) = env_override.and_then(|s| s.trim().parse::<usize>().ok()) {
		return n.clamp(1, MAX_OVERRIDE_WORKERS);
	}
	if is_cuda {
		available_parallelism
			.saturating_sub(1)
			.clamp(1, MAX_DEFAULT_CUDA_WORKERS)
	} else {
		1
	}
}

enum DoneItem<T> {
	Batch { seq: u64, result: Result<T> },
	Eof { final_seq: u64 },
	WorkerPanicked,
}

struct WorkerPanicGuard<'a, T> {
	stop: &'a AtomicBool,
	done_tx: &'a mpsc::SyncSender<DoneItem<T>>,
}

impl<T> Drop for WorkerPanicGuard<'_, T> {
	fn drop(&mut self) {
		if std::thread::panicking() {
			self.stop.store(true, Ordering::Release);
			let _ = self.done_tx.try_send(DoneItem::WorkerPanicked);
		}
	}
}

/// Ordered consumer handle passed to the training loop inside [`run_ordered_prefetch`].
pub struct OrderedPrefetch<'a, T> {
	done_rx: Option<mpsc::Receiver<DoneItem<T>>>,
	permit_tx: Option<mpsc::SyncSender<()>>,
	stop: &'a AtomicBool,
	reorder: BTreeMap<u64, Result<T>>,
	next_seq: u64,
	eof_seq: Option<u64>,
}

impl<T> OrderedPrefetch<'_, T> {
	/// Returns the next encoded batch in strict sequence order (`0, 1, 2, ...`), or `Ok(None)` at clean EOF.
	pub fn next(&mut self) -> Result<Option<T>> {
		if self.eof_seq == Some(self.next_seq) {
			return Ok(None);
		}
		if let Some(result) = self.reorder.remove(&self.next_seq) {
			self.next_seq += 1;
			self.release_permit();
			return self.finish_batch(result);
		}
		loop {
			let Some(done_rx) = self.done_rx.as_ref() else {
				return Err(fail!("the batch prefetch consumer is closed"));
			};
			match done_rx.recv() {
				Ok(DoneItem::Eof { final_seq }) => {
					self.eof_seq = Some(final_seq);
					if self.next_seq == final_seq {
						return Ok(None);
					}
				}
				Ok(DoneItem::Batch { seq, result }) => {
					if seq == self.next_seq {
						self.next_seq += 1;
						self.release_permit();
						return self.finish_batch(result);
					}
					self.reorder.insert(seq, result);
				}
				Ok(DoneItem::WorkerPanicked) => {
					self.shutdown();
					return Err(fail!("a batch prefetch worker panicked"));
				}
				Err(_) => {
					self.shutdown();
					return Err(fail!("the batch thread stopped without an error"));
				}
			}
		}
	}

	/// Signals the sampler and worker threads to stop and drops the consumer channels.
	pub fn shutdown(&mut self) {
		self.stop.store(true, Ordering::Release);
		self.permit_tx.take();
		self.done_rx.take();
		self.reorder.clear();
	}

	fn release_permit(&self) {
		if let Some(tx) = self.permit_tx.as_ref() {
			let _ = tx.try_send(());
		}
	}

	fn finish_batch(&mut self, result: Result<T>) -> Result<Option<T>> {
		match result {
			Ok(batch) => Ok(Some(batch)),
			Err(err) => {
				self.shutdown();
				Err(err)
			}
		}
	}
}

impl<T> Drop for OrderedPrefetch<'_, T> {
	fn drop(&mut self) {
		self.shutdown();
	}
}

/// Runs a single sequential sampler thread and `workers` parallel encoder threads inside a scoped thread pool,
/// delivering encoded batches to `consume` in strict `0, 1, 2, ...` sequence order.
pub fn run_ordered_prefetch<Raw, Encoded, Out, Sample, Encode, Consume>(
	workers: usize,
	mut sample: Sample,
	encode: Encode,
	consume: Consume,
) -> Result<Out>
where
	Raw: Send,
	Encoded: Send,
	Sample: FnMut(&AtomicBool) -> Result<Option<Raw>> + Send,
	Encode: Fn(Raw) -> Result<Encoded> + Send + Sync,
	Consume: FnOnce(&mut OrderedPrefetch<'_, Encoded>) -> Result<Out>,
{
	let workers = workers.max(1);
	let capacity = workers * 2;
	let stop = AtomicBool::new(false);
	let (permit_tx, permit_rx) = mpsc::sync_channel::<()>(capacity);
	for _ in 0..capacity {
		permit_tx
			.try_send(())
			.expect("permit channel capacity matches initial permit count");
	}
	let (work_tx, work_rx) = mpsc::sync_channel::<(u64, Raw)>(capacity);
	let (done_tx, done_rx) = mpsc::sync_channel::<DoneItem<Encoded>>(capacity);
	let work_rx = Arc::new(Mutex::new(work_rx));

	std::thread::scope(|scope| {
		let stop_ref = &stop;
		let encode_ref = &encode;

		// Single sampler thread preserves exact sequential sampler order.
		let sampler_done_tx = done_tx.clone();
		scope.spawn(move || {
			let mut seq = 0u64;
			loop {
				if stop_ref.load(Ordering::Acquire) || permit_rx.recv().is_err() {
					break;
				}
				if stop_ref.load(Ordering::Acquire) {
					break;
				}
				match sample(stop_ref) {
					Ok(Some(raw)) => {
						if stop_ref.load(Ordering::Acquire) {
							break;
						}
						if work_tx.send((seq, raw)).is_err() {
							break;
						}
						seq += 1;
					}
					Ok(None) => {
						if !stop_ref.load(Ordering::Acquire) {
							let _ = sampler_done_tx.send(DoneItem::Eof { final_seq: seq });
						}
						break;
					}
					Err(err) => {
						if !stop_ref.load(Ordering::Acquire) {
							let _ = sampler_done_tx.send(DoneItem::Batch { seq, result: Err(err) });
						}
						break;
					}
				}
			}
		});

		// Worker threads pull `(seq, raw)` pairs and run the pure CPU encoder concurrently.
		for _ in 0..workers {
			let work_rx = Arc::clone(&work_rx);
			let worker_done_tx = done_tx.clone();
			scope.spawn(move || {
				let _panic_guard = WorkerPanicGuard {
					stop: stop_ref,
					done_tx: &worker_done_tx,
				};
				loop {
					if stop_ref.load(Ordering::Acquire) {
						break;
					}
					let item = {
						let guard = match work_rx.lock() {
							Ok(g) => g,
							Err(_) => break,
						};
						if stop_ref.load(Ordering::Acquire) {
							break;
						}
						match guard.recv() {
							Ok(item) => item,
							Err(_) => break,
						}
					};
					if stop_ref.load(Ordering::Acquire) {
						break;
					}
					let (seq, raw) = item;
					let result = encode_ref(raw);
					if stop_ref.load(Ordering::Acquire) {
						break;
					}
					if worker_done_tx.send(DoneItem::Batch { seq, result }).is_err() {
						break;
					}
				}
			});
		}

		// Drop the parent's sender so `done_rx` closes once the sampler and all workers exit.
		drop(done_tx);

		let mut consumer = OrderedPrefetch {
			done_rx: Some(done_rx),
			permit_tx: Some(permit_tx),
			stop: stop_ref,
			reorder: BTreeMap::new(),
			next_seq: 0,
			eof_seq: None,
		};
		let outcome = consume(&mut consumer);
		consumer.shutdown();
		outcome
	})
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::time::{Duration, Instant};

	#[test]
	fn resolve_prefetch_workers_respects_device_default_and_env_override() {
		assert_eq!(resolve_prefetch_workers_with(true, None, 1), 1);
		assert_eq!(resolve_prefetch_workers_with(true, None, 2), 1);
		assert_eq!(resolve_prefetch_workers_with(true, None, 4), 3);
		assert_eq!(resolve_prefetch_workers_with(true, None, 16), 3);

		assert_eq!(resolve_prefetch_workers_with(false, None, 1), 1);
		assert_eq!(resolve_prefetch_workers_with(false, None, 4), 1);
		assert_eq!(resolve_prefetch_workers_with(false, None, 16), 1);

		assert_eq!(resolve_prefetch_workers_with(true, Some("0"), 4), 1);
		assert_eq!(resolve_prefetch_workers_with(true, Some("1"), 4), 1);
		assert_eq!(resolve_prefetch_workers_with(true, Some(" 5 "), 4), 5);
		assert_eq!(resolve_prefetch_workers_with(true, Some("8"), 4), 8);
		assert_eq!(resolve_prefetch_workers_with(true, Some("32"), 4), 8);
		assert_eq!(resolve_prefetch_workers_with(false, Some("4"), 8), 4);
		assert_eq!(resolve_prefetch_workers_with(true, Some(""), 4), 3);
		assert_eq!(resolve_prefetch_workers_with(true, Some("not-a-number"), 4), 3);
		assert_eq!(resolve_prefetch_workers_with(false, Some("not-a-number"), 8), 1);
	}

	#[test]
	fn multi_worker_matches_single_worker_order_under_inverted_encode_durations() {
		let run_with = |workers: usize| -> Vec<(u64, String)> {
			let mut next = 0u64;
			run_ordered_prefetch(
				workers,
				move |_| {
					if next >= 20 {
						return Ok(None);
					}
					let id = next;
					next += 1;
					Ok(Some(id))
				},
				|id| {
					// Earlier items sleep longer than later items so workers complete out of sequence order.
					let delay_ms = match id % 4 {
						0 => 20,
						1 => 1,
						2 => 10,
						_ => 0,
					};
					if delay_ms > 0 {
						std::thread::sleep(Duration::from_millis(delay_ms));
					}
					Ok((id, format!("encoded-{id}")))
				},
				|prefetch| {
					let mut out = Vec::new();
					while let Some(item) = prefetch.next()? {
						out.push(item);
					}
					Ok(out)
				},
			)
			.expect("prefetch should succeed")
		};

		let single = run_with(1);
		let multi = run_with(3);
		let expected: Vec<(u64, String)> = (0..20u64).map(|id| (id, format!("encoded-{id}"))).collect();
		assert_eq!(single, expected);
		assert_eq!(multi, single);
	}

	#[test]
	fn early_consumer_stop_on_infinite_stream_exits_promptly_without_deadlock() {
		let started = Instant::now();
		let mut next = 0u64;
		let collected = run_ordered_prefetch(
			3,
			move |_| {
				let id = next;
				next += 1;
				Ok(Some(id))
			},
			|id| {
				std::thread::sleep(Duration::from_millis(5));
				Ok(id * 10)
			},
			|prefetch| {
				let mut out = Vec::new();
				for _ in 0..3 {
					out.push(prefetch.next()?.expect("infinite stream yields a batch"));
				}
				Ok(out)
			},
		)
		.expect("early stop should return Ok");

		assert_eq!(collected, vec![0, 10, 20]);
		assert!(
			started.elapsed() < Duration::from_secs(2),
			"early stop took too long: {:?}",
			started.elapsed()
		);
	}

	#[test]
	fn stored_order_finite_eof_delivers_all_batches_in_order_then_none() {
		for total in [0u64, 1, 2, 7, 15] {
			let mut next = 0u64;
			let (batches, after_eof) = run_ordered_prefetch(
				3,
				move |_| {
					if next >= total {
						return Ok(None);
					}
					let id = next;
					next += 1;
					Ok(Some(id))
				},
				|id| {
					if id % 2 == 0 {
						std::thread::sleep(Duration::from_millis(4));
					}
					Ok(id)
				},
				|prefetch| {
					let mut out = Vec::new();
					while let Some(id) = prefetch.next()? {
						out.push(id);
					}
					let second_eof = prefetch.next()?;
					Ok((out, second_eof))
				},
			)
			.expect("finite stream should reach EOF cleanly");

			let expected: Vec<u64> = (0..total).collect();
			assert_eq!(batches, expected);
			assert_eq!(after_eof, None);
		}
	}

	#[test]
	fn worker_error_propagates_at_exact_sequence_index_without_deadlock() {
		let started = Instant::now();
		let mut next = 0u64;
		let mut seen = Vec::new();
		let err = run_ordered_prefetch(
			3,
			move |_| {
				let id = next;
				next += 1;
				Ok(Some(id))
			},
			|id| {
				if id == 5 {
					return Err(fail!("encode failed at seq 5"));
				}
				// Make seq 4 slower than seq 5 so the error arrives in the reorder buffer first.
				if id == 4 {
					std::thread::sleep(Duration::from_millis(25));
				}
				Ok(id)
			},
			|prefetch| {
				while let Some(id) = prefetch.next()? {
					seen.push(id);
				}
				Ok(())
			},
		)
		.expect_err("encode failure at seq 5 must return Err");

		assert_eq!(seen, vec![0, 1, 2, 3, 4]);
		assert!(
			err.0.contains("encode failed at seq 5"),
			"unexpected error message: {}",
			err.0
		);
		assert!(
			started.elapsed() < Duration::from_secs(2),
			"error shutdown took too long: {:?}",
			started.elapsed()
		);
	}

	#[test]
	fn sampler_error_propagates_after_earlier_batches_without_deadlock() {
		let mut next = 0u64;
		let mut seen = Vec::new();
		let err = run_ordered_prefetch(
			3,
			move |_| {
				if next == 4 {
					return Err(fail!("sampler failed at seq 4"));
				}
				let id = next;
				next += 1;
				Ok(Some(id))
			},
			|id| {
				if id == 3 {
					std::thread::sleep(Duration::from_millis(20));
				}
				Ok(id)
			},
			|prefetch| {
				while let Some(id) = prefetch.next()? {
					seen.push(id);
				}
				Ok(())
			},
		)
		.expect_err("sampler failure at seq 4 must return Err");

		assert_eq!(seen, vec![0, 1, 2, 3]);
		assert!(
			err.0.contains("sampler failed at seq 4"),
			"unexpected error message: {}",
			err.0
		);
	}

	#[test]
	fn worker_panic_unwinds_without_deadlocking_other_threads() {
		let started = Instant::now();
		let mut next = 0u64;
		let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
			run_ordered_prefetch(
				3,
				move |_| {
					let id = next;
					next += 1;
					Ok(Some(id))
				},
				|id| {
					if id == 2 {
						panic!("simulated worker panic at seq 2");
					}
					Ok(id)
				},
				|prefetch| {
					while prefetch.next()?.is_some() {}
					Ok(())
				},
			)
		}));
		assert!(outcome.is_err(), "worker panic must propagate out of scoped pool");
		assert!(
			started.elapsed() < Duration::from_secs(2),
			"worker panic unwind took too long: {:?}",
			started.elapsed()
		);
	}
}
