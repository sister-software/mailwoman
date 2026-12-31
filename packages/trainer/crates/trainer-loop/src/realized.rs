// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The rows a supervised run trained on, written for the realized-draws stage of the exposure report.
//!
//! The Python loop counted each consumed row with `exposure/report.py`'s `StageCounter` and wrote
//! `exposure-realized-from-<step>.json`. The Rust loop writes the rows instead, and
//! `packages/mailwoman/tools/training/exposure/realized.run.ts` counts them with the TypeScript phenomena and writes
//! the same report, so the phenomenon predicates keep one implementation.
//!
//! The run writes `exposure-realized-from-<step>.rows.jsonl.zst`, one JSON object per consumed row with its `raw`,
//! `country` and span triple, and when it ends `exposure-realized-from-<step>.rows.json`, which records the stream's
//! file name, its row count and the report's inputs. The second file is written last, so its presence marks a complete stream. A
//! resumed process counts only what it trains and writes its own segment from the step it resumed at, as the Python
//! loop did.
//!
//! JSON serialization, zstd compression, and `shape_key` counting run on a bounded background writer thread so zero
//! compression work blocks the main GPU-dispatch loop. Checkpoints (`write_shape_counts`) and shutdown (`finish`)
//! synchronize through the FIFO command channel so every previously added batch is flushed before the snapshot or
//! manifest is written.

use crate::{fail, Result};
use mtf_sampler::Row;
use serde::Serialize;
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;

/// The schema the stream's description declares.
pub const REALIZED_ROWS_SCHEMA: &str = "mailwoman.realized-rows/v1";
/// The schema of a checkpoint's country–shape counts.
pub const SHAPE_COUNTS_SCHEMA: &str = "mailwoman.exposure-shapes/v1";

/// The separator `shapeKeyOf` joins a shape's tags with.
const SHAPE_SEPARATOR: &str = " -> ";

/// Bounded capacity (in batches) of the background writer channel.
const WRITER_QUEUE_CAPACITY: usize = 32;

/// The retention table's key for a row: `<country>|<tag> -> <tag> -> …`.
fn shape_key(country: &str, tags: &[String]) -> String {
	format!("{country}|{}", tags.join(SHAPE_SEPARATOR))
}

/// zstd's default level.
const LEVEL: i32 = 3;

/// One consumed row, as `StageCounter.add_span_row` read it, with its source and stable identity.
#[derive(Serialize)]
struct RowRecord<'a> {
	raw: &'a str,
	country: Option<&'a str>,
	source: &'a str,
	source_id: Option<&'a str>,
	span_starts: Option<&'a [i64]>,
	span_ends: Option<&'a [i64]>,
	span_tags: Option<&'a [String]>,
}

/// The stream's two file names for a segment that starts at `resume_step`.
pub fn realized_paths(output_dir: &Path, resume_step: i64) -> (PathBuf, PathBuf) {
	let stem = format!("exposure-realized-from-{resume_step}.rows");
	(
		output_dir.join(format!("{stem}.jsonl.zst")),
		output_dir.join(format!("{stem}.json")),
	)
}

enum WriterCmd {
	Add(Vec<Row>),
	WriteShapes {
		output_dir: PathBuf,
		step: i64,
		reply: mpsc::SyncSender<Result<PathBuf>>,
	},
	Finish {
		output_dir: PathBuf,
		corpus_dir: String,
		label_set: String,
		final_step: i64,
		reply: mpsc::SyncSender<Result<PathBuf>>,
	},
}

struct SharedError {
	failed: AtomicBool,
	message: Mutex<Option<String>>,
}

impl SharedError {
	fn new() -> Arc<Self> {
		Arc::new(Self {
			failed: AtomicBool::new(false),
			message: Mutex::new(None),
		})
	}

	fn record(&self, msg: String) {
		let mut guard = self.message.lock().unwrap_or_else(|e| e.into_inner());
		if guard.is_none() {
			*guard = Some(msg);
		}
		self.failed.store(true, Ordering::Release);
	}

	fn check(&self) -> Result<()> {
		if !self.failed.load(Ordering::Acquire) {
			return Ok(());
		}
		let guard = self.message.lock().unwrap_or_else(|e| e.into_inner());
		let msg = guard.as_deref().unwrap_or("realized-rows background writer failed");
		Err(fail!("{msg}"))
	}
}

/// The open stream of one run segment, backed by a bounded background writer thread.
pub struct RealizedRows {
	sender: Option<mpsc::SyncSender<WriterCmd>>,
	worker: Option<JoinHandle<()>>,
	error: Arc<SharedError>,
}

impl RealizedRows {
	pub fn create(output_dir: &Path, resume_step: i64) -> Result<Self> {
		let (rows_path, meta_path) = realized_paths(output_dir, resume_step);
		let staged = PathBuf::from(format!("{}.partial", rows_path.display()));
		let file = File::create(&staged).map_err(|e| fail!("{}: {e}", staged.display()))?;
		Self::create_with_writer(BufWriter::new(file), staged, rows_path, meta_path, resume_step, true)
	}

	fn create_with_writer<W: Write + Send + 'static>(
		sink: W,
		staged: PathBuf,
		rows_path: PathBuf,
		meta_path: PathBuf,
		resume_step: i64,
		rename_on_finish: bool,
	) -> Result<Self> {
		let encoder = zstd::Encoder::new(sink, LEVEL)?;
		let (tx, rx) = mpsc::sync_channel::<WriterCmd>(WRITER_QUEUE_CAPACITY);
		let error = SharedError::new();
		let worker_error = Arc::clone(&error);
		let worker = std::thread::Builder::new()
			.name("realized-rows-writer".to_owned())
			.spawn(move || {
				run_writer(
					encoder,
					staged,
					rows_path,
					meta_path,
					resume_step,
					rename_on_finish,
					rx,
					worker_error,
				);
			})
			.map_err(|e| fail!("failed to spawn realized-rows writer thread: {e}"))?;
		Ok(Self {
			sender: Some(tx),
			worker: Some(worker),
			error,
		})
	}

	/// Appends a consumed batch's rows by cloning the slice into the background writer queue.
	pub fn add(&mut self, rows: &[Row]) -> Result<()> {
		self.add_owned(rows.to_vec())
	}

	/// Appends an owned batch of consumed rows without cloning them on the main thread.
	pub fn add_owned(&mut self, rows: Vec<Row>) -> Result<()> {
		self.error.check()?;
		let sender = self
			.sender
			.as_ref()
			.ok_or_else(|| fail!("realized-rows stream is already closed"))?;
		sender
			.send(WriterCmd::Add(rows))
			.map_err(|_| self.closed_error("add rows"))?;
		self.error.check()
	}

	/// Flushes all queued rows and writes the consumed-row count of every country–shape key so far,
	/// as `exposure-shapes-<step>.json`.
	///
	/// A checkpoint writes one, so the run's exposure to each retained form can be compared with the retention table
	/// while the run continues. The keys are `shapeKeyOf`'s from `packages/corpus/lib/utils/retention.ts`.
	pub fn write_shape_counts(&self, output_dir: &Path, step: i64) -> Result<PathBuf> {
		self.error.check()?;
		let sender = self
			.sender
			.as_ref()
			.ok_or_else(|| fail!("realized-rows stream is already closed"))?;
		let (reply_tx, reply_rx) = mpsc::sync_channel(1);
		sender
			.send(WriterCmd::WriteShapes {
				output_dir: output_dir.to_path_buf(),
				step,
				reply: reply_tx,
			})
			.map_err(|_| self.closed_error("write shape counts"))?;
		reply_rx
			.recv()
			.map_err(|_| self.closed_error("receive shape counts reply"))?
	}

	/// Flushes every queued batch, closes the compressed stream, joins the writer thread, and writes the stream's
	/// manifest description, which the report's `inputs` and `label_set` come from.
	pub fn finish(mut self, output_dir: &Path, corpus_dir: &str, label_set: &str, final_step: i64) -> Result<PathBuf> {
		let (reply_tx, reply_rx) = mpsc::sync_channel(1);
		let send_res = self
			.sender
			.as_ref()
			.ok_or_else(|| fail!("realized-rows stream is already closed"))?
			.send(WriterCmd::Finish {
				output_dir: output_dir.to_path_buf(),
				corpus_dir: corpus_dir.to_owned(),
				label_set: label_set.to_owned(),
				final_step,
				reply: reply_tx,
			});
		drop(self.sender.take());
		let reply = match send_res {
			Ok(()) => reply_rx.recv().map_err(|_| self.closed_error("receive finish reply"))?,
			Err(_) => Err(self.closed_error("finish stream")),
		};
		if let Some(handle) = self.worker.take() {
			if handle.join().is_err() {
				return Err(fail!("realized-rows background writer thread panicked"));
			}
		}
		reply
	}

	fn closed_error(&self, op: &str) -> crate::Error {
		match self.error.check() {
			Err(err) => err,
			Ok(()) => fail!("realized-rows background writer stopped unexpectedly during {op}"),
		}
	}
}

impl Drop for RealizedRows {
	fn drop(&mut self) {
		drop(self.sender.take());
		if let Some(handle) = self.worker.take() {
			let _ = handle.join();
		}
	}
}

#[allow(clippy::too_many_arguments)]
fn run_writer<W: Write>(
	mut encoder: zstd::Encoder<'static, W>,
	staged: PathBuf,
	rows_path: PathBuf,
	meta_path: PathBuf,
	resume_step: i64,
	rename_on_finish: bool,
	rx: mpsc::Receiver<WriterCmd>,
	error: Arc<SharedError>,
) {
	let mut count = 0u64;
	let mut shapes: HashMap<String, u64> = HashMap::new();
	let mut failed: Option<String> = None;

	while let Ok(cmd) = rx.recv() {
		match cmd {
			WriterCmd::Add(rows) => {
				if failed.is_some() {
					continue;
				}
				if let Err(err) = write_batch(&mut encoder, &rows, &mut count, &mut shapes) {
					let msg = err.to_string();
					error.record(msg.clone());
					failed = Some(msg);
				}
			}
			WriterCmd::WriteShapes {
				output_dir,
				step,
				reply,
			} => {
				let res = if let Some(msg) = &failed {
					Err(fail!("{msg}"))
				} else {
					write_shapes_file(&output_dir, resume_step, step, count, &shapes)
				};
				let _ = reply.send(res);
			}
			WriterCmd::Finish {
				output_dir,
				corpus_dir,
				label_set,
				final_step,
				reply,
			} => {
				let res = if let Some(msg) = &failed {
					Err(fail!("{msg}"))
				} else {
					finish_stream(
						encoder,
						&staged,
						&rows_path,
						&meta_path,
						&output_dir,
						&corpus_dir,
						&label_set,
						resume_step,
						final_step,
						count,
						rename_on_finish,
					)
				};
				if let Err(err) = &res {
					error.record(err.to_string());
				}
				let _ = reply.send(res);
				return;
			}
		}
	}
}

fn write_batch<W: Write>(
	encoder: &mut zstd::Encoder<'static, W>,
	rows: &[Row],
	count: &mut u64,
	shapes: &mut HashMap<String, u64>,
) -> Result<()> {
	for row in rows {
		let spans = row.spans.as_ref();
		let record = RowRecord {
			raw: &row.raw,
			country: row.country.as_deref(),
			source: &row.source,
			source_id: row.source_id.as_deref(),
			span_starts: spans.map(|s| s.starts.as_slice()),
			span_ends: spans.map(|s| s.ends.as_slice()),
			span_tags: spans.map(|s| s.tags.as_slice()),
		};
		serde_json::to_writer(&mut *encoder, &record)?;
		encoder.write_all(b"\n")?;
		*count += 1;
		if let (Some(country), Some(spans)) = (row.country.as_deref(), spans) {
			*shapes.entry(shape_key(country, &spans.tags)).or_insert(0) += 1;
		}
	}
	Ok(())
}

fn write_shapes_file(
	output_dir: &Path,
	resume_step: i64,
	step: i64,
	count: u64,
	shapes: &HashMap<String, u64>,
) -> Result<PathBuf> {
	let path = output_dir.join(format!("exposure-shapes-{step}.json"));
	let ordered: BTreeMap<&str, u64> = shapes.iter().map(|(k, v)| (k.as_str(), *v)).collect();
	let body = json!({
		"schema": SHAPE_COUNTS_SCHEMA,
		"counted_from_step": resume_step,
		"counted_to_step": step,
		"row_count": count,
		"shapes": ordered,
	});
	std::fs::write(&path, serde_json::to_string(&body)? + "\n")?;
	Ok(path)
}

#[allow(clippy::too_many_arguments)]
fn finish_stream<W: Write>(
	encoder: zstd::Encoder<'static, W>,
	staged: &Path,
	rows_path: &Path,
	meta_path: &Path,
	output_dir: &Path,
	corpus_dir: &str,
	label_set: &str,
	resume_step: i64,
	final_step: i64,
	count: u64,
	rename_on_finish: bool,
) -> Result<PathBuf> {
	let mut writer = encoder.finish()?;
	writer.flush()?;
	drop(writer);
	if rename_on_finish {
		std::fs::rename(staged, rows_path)?;
	}
	let name = rows_path
		.file_name()
		.and_then(|n| n.to_str())
		.ok_or_else(|| fail!("{} has no file name", rows_path.display()))?;
	let meta = json!({
		"schema": REALIZED_ROWS_SCHEMA,
		"rows": name,
		"row_count": count,
		"label_set": label_set,
		"inputs": {
			"output_dir": output_dir.display().to_string(),
			"corpus_dir": corpus_dir,
			"counted_from_step": resume_step.to_string(),
			"counted_to_step": final_step.to_string(),
		},
	});
	std::fs::write(meta_path, serde_json::to_string_pretty(&meta)? + "\n")?;
	Ok(meta_path.to_path_buf())
}

#[cfg(test)]
mod tests {
	use super::*;
	use mtf_sampler::SpanTriple;

	fn sample_row(idx: usize, country: &str, tag: &str) -> Row {
		Row {
			raw: format!("row-{idx}"),
			tokens: vec![],
			labels: vec![],
			country: Some(country.to_owned()),
			source: "test".to_owned(),
			source_id: Some(format!("id-{idx}")),
			base_source_id: None,
			spans: Some(SpanTriple {
				starts: vec![0],
				ends: vec![4],
				tags: vec![tag.to_owned()],
			}),
		}
	}

	#[test]
	fn async_writer_preserves_batch_order_and_flushes_at_checkpoints_and_finish() {
		let dir = tempfile::tempdir().unwrap();
		let mut stream = RealizedRows::create(dir.path(), 0).unwrap();
		for batch_idx in 0..48 {
			let batch: Vec<Row> = (0..4).map(|j| sample_row(batch_idx * 4 + j, "US", "street")).collect();
			stream.add_owned(batch).unwrap();
			if batch_idx == 23 {
				let shapes_path = stream.write_shape_counts(dir.path(), 24).unwrap();
				let doc: serde_json::Value =
					serde_json::from_str(&std::fs::read_to_string(shapes_path).unwrap()).unwrap();
				assert_eq!(doc["row_count"], 96);
				assert_eq!(doc["shapes"]["US|street"], 96);
			}
		}
		let meta_path = stream.finish(dir.path(), "/corpus", "stage3-intl", 48).unwrap();
		let (rows_path, _) = realized_paths(dir.path(), 0);
		let decoded = String::from_utf8(zstd::decode_all(File::open(&rows_path).unwrap()).unwrap()).unwrap();
		let lines: Vec<serde_json::Value> = decoded.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
		assert_eq!(lines.len(), 192);
		for (i, line) in lines.iter().enumerate() {
			assert_eq!(line["raw"], format!("row-{i}"));
			assert_eq!(line["source_id"], format!("id-{i}"));
		}
		let meta: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(meta_path).unwrap()).unwrap();
		assert_eq!(meta["row_count"], 192);
	}

	struct FailingWriter {
		remaining: usize,
	}

	impl Write for FailingWriter {
		fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
			if self.remaining == 0 {
				return Err(std::io::Error::new(
					std::io::ErrorKind::WriteZero,
					"simulated disk full",
				));
			}
			let n = buf.len().min(self.remaining);
			self.remaining -= n;
			Ok(n)
		}

		fn flush(&mut self) -> std::io::Result<()> {
			Err(std::io::Error::new(
				std::io::ErrorKind::WriteZero,
				"simulated flush failure",
			))
		}
	}

	#[test]
	fn async_writer_propagates_background_io_errors() {
		let dir = tempfile::tempdir().unwrap();
		let (rows_path, meta_path) = realized_paths(dir.path(), 0);
		let staged = PathBuf::from(format!("{}.partial", rows_path.display()));
		let mut stream =
			RealizedRows::create_with_writer(FailingWriter { remaining: 0 }, staged, rows_path, meta_path, 0, false)
				.unwrap();
		// Push enough rows to exceed zstd's internal frame buffer and force an underlying write.
		let big_batch: Vec<Row> = (0..1024).map(|i| sample_row(i, "DE", "locality")).collect();
		let _ = stream.add_owned(big_batch);
		let err = stream
			.finish(dir.path(), "/corpus", "stage3-intl", 1)
			.unwrap_err()
			.to_string();
		assert!(
			err.contains("simulated disk full") || err.contains("simulated flush failure"),
			"unexpected error message: {err}"
		);
	}
}
