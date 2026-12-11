// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! An external merge sort of `(key, value)` records, ordered by key and then by value bytes.
//!
//! Each writer collects records until it holds `chunk_bytes`, sorts them and writes them to ZSTD-1 compressed chunk
//! files (optionally partitioned by monotonic coarse key prefix `key >> partition_shift`, such as coarse Hilbert cell
//! ranges). Reading merges one partition at a time with a binary heap and deletes each partition's chunk files as soon
//! as its last record is yielded.

use std::cmp::{Ordering, Reverse};
use std::collections::{BTreeMap, BinaryHeap, VecDeque};
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering as AtomicOrdering};
use std::sync::Mutex;

use rayon::prelude::*;

/// Fast ZSTD compression level for temporary sort chunks.
const CHUNK_ZSTD_LEVEL: i32 = 1;
/// Maximum number of chunk files opened simultaneously during a single merge batch.
/// Keeps open file descriptors well below Linux's default 1024 soft limit and caps merge-buffer memory to ~85 MiB.
pub const MAX_MERGE_FANIN: usize = 128;
/// Maximum number of merge batches executed concurrently during multi-pass chunk reduction.
/// Four waves of 128 stay within Linux's default 1024 soft limit (~516 FDs) while parallelizing ZSTD merge passes.
const MAX_PARALLEL_MERGE_BATCHES: usize = 4;

/// The sort's shared state: where chunks go and which chunks exist per monotonic key partition.
pub struct Sorter {
	dir: PathBuf,
	chunk_bytes: usize,
	partition_shift: Option<u32>,
	partitions: Mutex<BTreeMap<u64, Vec<PathBuf>>>,
	next_chunk: AtomicUsize,
	records: AtomicU64,
}

/// A single thread's buffer of records not yet written to a chunk.
pub struct ChunkWriter<'a> {
	sorter: &'a Sorter,
	entries: Vec<(u64, u32, u32)>,
	data: Vec<u8>,
}

impl Sorter {
	/// Creates a sort that writes ZSTD-1 compressed chunk files into `dir`, each holding about `chunk_bytes` of values.
	pub fn new(dir: impl Into<PathBuf>, chunk_bytes: usize) -> Self {
		Sorter {
			dir: dir.into(),
			chunk_bytes,
			partition_shift: None,
			partitions: Mutex::new(BTreeMap::new()),
			next_chunk: AtomicUsize::new(0),
			records: AtomicU64::new(0),
		}
	}

	/// Creates a sort that partitions flushed runs by `key >> shift` (monotonic in `key`, so merging partitions in
	/// ascending order yields the exact global key order while bounding open chunk files and deleting finished
	/// partitions early).
	pub fn with_key_partition_shift(dir: impl Into<PathBuf>, chunk_bytes: usize, shift: u32) -> Self {
		assert!(shift < 64, "partition shift must be < 64");
		Sorter {
			dir: dir.into(),
			chunk_bytes,
			partition_shift: Some(shift),
			partitions: Mutex::new(BTreeMap::new()),
			next_chunk: AtomicUsize::new(0),
			records: AtomicU64::new(0),
		}
	}

	/// Returns a buffer for one thread to add records through.
	pub fn writer(&self) -> ChunkWriter<'_> {
		ChunkWriter {
			sorter: self,
			entries: Vec::new(),
			data: Vec::new(),
		}
	}

	/// Returns the number of records written to chunks.
	pub fn records(&self) -> u64 {
		self.records.load(AtomicOrdering::Relaxed)
	}

	/// Opens the first partition's chunks and returns an iterator over all records in ascending sorted order,
	/// reducing any partition with more than [`MAX_MERGE_FANIN`] chunks through intermediate merge passes first.
	pub fn merge(self) -> io::Result<Merged> {
		self.merge_with_fanin(MAX_MERGE_FANIN)
	}

	/// Like [`Self::merge`], with an explicit per-pass open-file cap (`max_fanin >= 2`).
	pub fn merge_with_fanin(self, max_fanin: usize) -> io::Result<Merged> {
		assert!(max_fanin >= 2, "merge fan-in must be >= 2");
		let dir = self.dir;
		let next_merge_chunk = self.next_chunk.into_inner();
		let partitions = self.partitions.into_inner().unwrap();
		let pending: VecDeque<Vec<PathBuf>> = partitions.into_values().collect();
		let mut merged = Merged {
			dir,
			max_fanin,
			next_merge_chunk,
			readers: Vec::new(),
			heap: BinaryHeap::new(),
			active_paths: Vec::new(),
			pending_partitions: pending,
		};
		merged.advance_partition()?;
		Ok(merged)
	}
}

fn write_chunk_slice(path: &PathBuf, entries: &[(u64, u32, u32)], data: &[u8]) -> io::Result<()> {
	let file = File::create(path)?;
	let buffered = BufWriter::with_capacity(256 << 10, file);
	let mut encoder = zstd::stream::write::Encoder::new(buffered, CHUNK_ZSTD_LEVEL)?;
	for &(key, offset, length) in entries {
		let bytes = &data[offset as usize..(offset + length) as usize];
		encoder.write_all(&key.to_le_bytes())?;
		encoder.write_all(&length.to_le_bytes())?;
		encoder.write_all(bytes)?;
	}
	let mut buffered = encoder.finish()?;
	buffered.flush()
}

impl ChunkWriter<'_> {
	/// Adds a record, writing a chunk when the buffer is full.
	///
	/// The full buffer is sorted on the calling thread. A caller adds records while holding the writer's lock on a
	/// rayon worker, and a sort that waited on rayon's pool would let that worker take another job that asks for the
	/// same lock.
	pub fn add(&mut self, key: u64, value: &[u8]) -> io::Result<()> {
		self.entries.push((key, self.data.len() as u32, value.len() as u32));
		self.data.extend_from_slice(value);
		if self.data.len() >= self.sorter.chunk_bytes {
			self.flush(false)?;
		}
		Ok(())
	}

	/// Sorts the buffer and writes it to one or more ZSTD-1 compressed chunk files. Records that compare equal have
	/// equal bytes, so the sequential and parallel sorts write identical runs.
	fn flush(&mut self, parallel: bool) -> io::Result<()> {
		if self.entries.is_empty() {
			return Ok(());
		}
		let data = &self.data;
		let value = |&(_, offset, length): &(u64, u32, u32)| &data[offset as usize..(offset + length) as usize];
		let order = |a: &(u64, u32, u32), b: &(u64, u32, u32)| a.0.cmp(&b.0).then_with(|| value(a).cmp(value(b)));
		if parallel {
			self.entries.par_sort_unstable_by(order);
		} else {
			self.entries.sort_unstable_by(order);
		}

		let mut written: Vec<(u64, PathBuf)> = Vec::new();
		if let Some(shift) = self.sorter.partition_shift {
			let mut start = 0usize;
			while start < self.entries.len() {
				let partition = self.entries[start].0 >> shift;
				let mut end = start + 1;
				while end < self.entries.len() && (self.entries[end].0 >> shift) == partition {
					end += 1;
				}
				let index = self.sorter.next_chunk.fetch_add(1, AtomicOrdering::Relaxed);
				let path = self.sorter.dir.join(format!("chunk-p{partition:06}-{index:06}.zst"));
				write_chunk_slice(&path, &self.entries[start..end], data)?;
				written.push((partition, path));
				start = end;
			}
		} else {
			let index = self.sorter.next_chunk.fetch_add(1, AtomicOrdering::Relaxed);
			let path = self.sorter.dir.join(format!("chunk-{index:06}.zst"));
			write_chunk_slice(&path, &self.entries, data)?;
			written.push((0, path));
		}

		self.sorter
			.records
			.fetch_add(self.entries.len() as u64, AtomicOrdering::Relaxed);
		let mut partitions = self.sorter.partitions.lock().unwrap();
		for (partition, path) in written {
			partitions.entry(partition).or_default().push(path);
		}
		drop(partitions);

		self.entries.clear();
		self.data.clear();
		Ok(())
	}

	/// Writes the remaining records to final chunk(s), sorting them on rayon's threads.
	///
	/// The caller must not hold a lock that a rayon job may ask for.
	pub fn finish(mut self) -> io::Result<()> {
		self.flush(true)
	}
}

fn read_record(reader: &mut impl Read) -> io::Result<Option<(u64, Vec<u8>)>> {
	let mut key = [0u8; 8];
	match reader.read_exact(&mut key) {
		Ok(()) => {}
		Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
		Err(error) => return Err(error),
	}
	let mut length = [0u8; 4];
	reader.read_exact(&mut length)?;
	let mut value = vec![0u8; u32::from_le_bytes(length) as usize];
	reader.read_exact(&mut value)?;
	Ok(Some((u64::from_le_bytes(key), value)))
}

#[derive(PartialEq, Eq)]
struct Head {
	key: u64,
	value: Vec<u8>,
	source: usize,
}

impl Ord for Head {
	fn cmp(&self, other: &Self) -> Ordering {
		self.key
			.cmp(&other.key)
			.then_with(|| self.value.cmp(&other.value))
			.then(self.source.cmp(&other.source))
	}
}

impl PartialOrd for Head {
	fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
		Some(self.cmp(other))
	}
}

type ChunkReader = BufReader<zstd::stream::read::Decoder<'static, BufReader<File>>>;

fn open_chunk_reader(path: &PathBuf) -> io::Result<ChunkReader> {
	let file = BufReader::with_capacity(256 << 10, File::open(path)?);
	let decoder = zstd::stream::read::Decoder::with_buffer(file)?;
	Ok(BufReader::with_capacity(256 << 10, decoder))
}

/// Merges a bounded batch of sorted chunk files into one sorted ZSTD-1 chunk file.
fn merge_chunk_batch(inputs: &[PathBuf], output: &PathBuf) -> io::Result<()> {
	let mut readers = Vec::with_capacity(inputs.len());
	let mut heap = BinaryHeap::with_capacity(inputs.len());
	for (source, path) in inputs.iter().enumerate() {
		let mut reader = open_chunk_reader(path)?;
		if let Some((key, value)) = read_record(&mut reader)? {
			heap.push(Reverse(Head { key, value, source }));
		}
		readers.push(reader);
	}
	let file = File::create(output)?;
	let buffered = BufWriter::with_capacity(256 << 10, file);
	let mut encoder = zstd::stream::write::Encoder::new(buffered, CHUNK_ZSTD_LEVEL)?;
	while let Some(Reverse(head)) = heap.pop() {
		encoder.write_all(&head.key.to_le_bytes())?;
		encoder.write_all(&(head.value.len() as u32).to_le_bytes())?;
		encoder.write_all(&head.value)?;
		if let Some((key, value)) = read_record(&mut readers[head.source])? {
			heap.push(Reverse(Head {
				key,
				value,
				source: head.source,
			}));
		}
	}
	drop(readers);
	let mut buffered = encoder.finish()?;
	buffered.flush()
}

/// The merged records, in key then value order. Dropping it deletes any remaining chunk files.
pub struct Merged {
	dir: PathBuf,
	max_fanin: usize,
	next_merge_chunk: usize,
	readers: Vec<ChunkReader>,
	heap: BinaryHeap<Reverse<Head>>,
	active_paths: Vec<PathBuf>,
	pending_partitions: VecDeque<Vec<PathBuf>>,
}

impl Merged {
	fn cleanup_active(&mut self) {
		self.readers.clear();
		self.heap.clear();
		for path in self.active_paths.drain(..) {
			let _ = std::fs::remove_file(path);
		}
	}

	/// Reduces a partition's chunk list in passes of at most `self.max_fanin` open files until one final merge pass
	/// fits within the descriptor budget. Independent batches run in bounded parallel waves and consumed input chunks
	/// are deleted immediately after each wave finishes.
	fn reduce_chunks(&mut self, mut chunks: Vec<PathBuf>) -> io::Result<Vec<PathBuf>> {
		while chunks.len() > self.max_fanin {
			let mut planned: Vec<(Vec<PathBuf>, Option<PathBuf>)> =
				Vec::with_capacity(chunks.len().div_ceil(self.max_fanin));
			let mut iter = chunks.into_iter();
			while iter.len() > 0 {
				let batch: Vec<PathBuf> = iter.by_ref().take(self.max_fanin).collect();
				if batch.len() == 1 {
					planned.push((batch, None));
				} else {
					let index = self.next_merge_chunk;
					self.next_merge_chunk += 1;
					let out_path = self.dir.join(format!("chunk-merge-{index:06}.zst"));
					planned.push((batch, Some(out_path)));
				}
			}
			let mut next_level = Vec::with_capacity(planned.len());
			let mut planned_iter = planned.into_iter();
			while planned_iter.len() > 0 {
				let wave: Vec<(Vec<PathBuf>, Option<PathBuf>)> =
					planned_iter.by_ref().take(MAX_PARALLEL_MERGE_BATCHES).collect();
				let results: Vec<io::Result<()>> = wave
					.par_iter()
					.map(|(batch, out_path)| match out_path {
						Some(path) => merge_chunk_batch(batch, path),
						None => Ok(()),
					})
					.collect();
				let first_error = results.into_iter().find_map(Result::err);
				if let Some(error) = first_error {
					for (batch, out_path) in wave.into_iter().chain(planned_iter) {
						if let Some(path) = out_path {
							let _ = std::fs::remove_file(path);
						}
						for path in batch {
							let _ = std::fs::remove_file(path);
						}
					}
					for path in next_level {
						let _ = std::fs::remove_file(path);
					}
					return Err(error);
				}
				for (batch, out_path) in wave {
					match out_path {
						Some(path) => {
							for input_path in batch {
								let _ = std::fs::remove_file(input_path);
							}
							next_level.push(path);
						}
						None => {
							next_level.push(batch.into_iter().next().unwrap());
						}
					}
				}
			}
			chunks = next_level;
		}
		Ok(chunks)
	}

	fn advance_partition(&mut self) -> io::Result<bool> {
		self.cleanup_active();
		let Some(chunks) = self.pending_partitions.pop_front() else {
			return Ok(false);
		};
		let chunks = self.reduce_chunks(chunks)?;
		self.readers.reserve(chunks.len());
		self.heap.reserve(chunks.len());
		self.active_paths = chunks;
		for (source, path) in self.active_paths.iter().enumerate() {
			let mut reader = open_chunk_reader(path)?;
			if let Some((key, value)) = read_record(&mut reader)? {
				self.heap.push(Reverse(Head { key, value, source }));
			}
			self.readers.push(reader);
		}
		Ok(true)
	}
}

impl Iterator for Merged {
	type Item = io::Result<(u64, Vec<u8>)>;

	fn next(&mut self) -> Option<Self::Item> {
		loop {
			if let Some(Reverse(head)) = self.heap.pop() {
				match read_record(&mut self.readers[head.source]) {
					Ok(Some((key, value))) => self.heap.push(Reverse(Head {
						key,
						value,
						source: head.source,
					})),
					Ok(None) => {}
					Err(error) => return Some(Err(error)),
				}
				return Some(Ok((head.key, head.value)));
			}
			match self.advance_partition() {
				Ok(true) => continue,
				Ok(false) => return None,
				Err(error) => return Some(Err(error)),
			}
		}
	}
}

impl Drop for Merged {
	fn drop(&mut self) {
		self.cleanup_active();
		while let Some(paths) = self.pending_partitions.pop_front() {
			for path in paths {
				let _ = std::fs::remove_file(path);
			}
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn records_from_several_chunks_merge_in_key_then_value_order() {
		let dir = tempfile::tempdir().unwrap();
		let sorter = Sorter::new(dir.path(), 16);
		std::thread::scope(|scope| {
			for thread in 0..3u64 {
				let sorter = &sorter;
				scope.spawn(move || {
					let mut writer = sorter.writer();
					for i in 0..50u64 {
						let key = (i * 7 + thread * 13) % 40;
						writer.add(key, &[(i % 3) as u8, thread as u8]).unwrap();
					}
					writer.finish().unwrap();
				});
			}
		});
		assert_eq!(sorter.records(), 150);
		let merged: Vec<(u64, Vec<u8>)> = sorter.merge().unwrap().map(Result::unwrap).collect();
		assert_eq!(merged.len(), 150);
		assert!(merged.windows(2).all(|pair| pair[0] <= pair[1]));
		assert_eq!(
			std::fs::read_dir(dir.path()).unwrap().count(),
			0,
			"chunk files are removed after merging"
		);
	}

	/// The pipeline holds a writer's lock while it adds records from a rayon worker. A flush that waited on rayon's
	/// pool would let the worker take another job that locks the same writer, and the worker would wait on itself.
	#[test]
	fn writers_locked_from_rayon_workers_flush_without_waiting_on_the_pool() {
		let dir = tempfile::tempdir().unwrap();
		let (done, finished) = std::sync::mpsc::channel();
		let path = dir.path().to_path_buf();
		std::thread::spawn(move || {
			// rayon sorts a slice of 2,000 or fewer elements on the calling thread, so each flush holds about 8,000
			// one-byte records.
			let sorter = Sorter::new(path, 8_192);
			let pool = rayon::ThreadPoolBuilder::new().num_threads(8).build().unwrap();
			let threads = pool.current_num_threads();
			let writers: Vec<Mutex<ChunkWriter<'_>>> = (0..=threads).map(|_| Mutex::new(sorter.writer())).collect();
			pool.install(|| {
				// One job per item leaves work in every queue for a waiting thread to steal, as pass 2's blocks do.
				(0..100_000u32).into_par_iter().with_max_len(1).for_each(|i| {
					let slot = rayon::current_thread_index().map_or(threads, |index| index.min(threads));
					let mut writer = writers[slot].lock().unwrap();
					for j in 0..8u64 {
						writer.add((u64::from(i) * 31 + j) % 997, &[j as u8]).unwrap();
					}
				});
			});
			for writer in writers {
				writer.into_inner().unwrap().finish().unwrap();
			}
			done.send(sorter.records()).unwrap();
		});
		let records = finished
			.recv_timeout(std::time::Duration::from_secs(60))
			.expect("the writers finished within 60 s");
		assert_eq!(records, 800_000);
	}

	#[test]
	fn partitioned_zstd_merge_matches_unpartitioned_order_and_frees_finished_partitions() {
		let dir_plain = tempfile::tempdir().unwrap();
		let dir_part = tempfile::tempdir().unwrap();
		let plain = Sorter::new(dir_plain.path(), 64);
		let part = Sorter::with_key_partition_shift(dir_part.path(), 64, 4);

		let mut w_plain = plain.writer();
		let mut w_part = part.writer();
		for i in 0..400u64 {
			let key = (i * 29 + 17) % 128;
			let value = [(i % 251) as u8, ((i * 3) % 251) as u8, (key as u8)];
			w_plain.add(key, &value).unwrap();
			w_part.add(key, &value).unwrap();
		}
		w_plain.finish().unwrap();
		w_part.finish().unwrap();

		let expected: Vec<(u64, Vec<u8>)> = plain.merge().unwrap().map(Result::unwrap).collect();
		let mut iter = part.merge().unwrap();
		let initial_files = std::fs::read_dir(dir_part.path()).unwrap().count();
		assert!(initial_files > 1);
		let mut actual = Vec::with_capacity(expected.len());
		let mut mid_files = initial_files;
		for item in &mut iter {
			let rec = item.unwrap();
			if actual.len() == expected.len() / 2 {
				mid_files = std::fs::read_dir(dir_part.path()).unwrap().count();
			}
			actual.push(rec);
		}
		assert_eq!(actual, expected);
		assert!(
			mid_files < initial_files,
			"finished partition chunks are deleted mid-merge"
		);
		assert_eq!(std::fs::read_dir(dir_part.path()).unwrap().count(), 0);
	}

	#[test]
	fn multi_pass_merge_caps_fanin_and_preserves_exact_order() {
		let dir = tempfile::tempdir().unwrap();
		let sorter = Sorter::new(dir.path(), 32);
		let mut expected = Vec::new();
		let mut writer = sorter.writer();
		for i in 0..300u64 {
			let key = (i * 41 + 19) % 73;
			let value = vec![(i % 251) as u8, ((i * 7) % 251) as u8, (key as u8), (i / 10) as u8];
			writer.add(key, &value).unwrap();
			expected.push((key, value));
		}
		writer.finish().unwrap();
		let chunk_count = std::fs::read_dir(dir.path()).unwrap().count();
		assert!(
			chunk_count > 16,
			"expected >16 chunks to exercise multi-pass reduction, got {chunk_count}"
		);

		expected.sort();
		let actual: Vec<(u64, Vec<u8>)> = sorter.merge_with_fanin(4).unwrap().map(Result::unwrap).collect();
		assert_eq!(actual, expected);
		assert_eq!(
			std::fs::read_dir(dir.path()).unwrap().count(),
			0,
			"intermediate and final merge chunks are removed after merging"
		);
	}
}
