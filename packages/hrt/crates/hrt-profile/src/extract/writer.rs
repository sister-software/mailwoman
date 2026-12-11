// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Bounded-memory, thread-safe partitioned ZSTD Parquet writer for `hrt extract`.
//!
//! Each `(kind, country)` pair buffers typed rows until reaching `flush_rows`, then swaps the buffer out under a short
//! lock and encodes a ZSTD-compressed `part-<NNNNN>.parquet` file outside the lock so rayon workers compress in
//! parallel without keeping open file handles across partitions.

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use arrow_array::RecordBatch;
use parquet::arrow::ArrowWriter;
use parquet::basic::{Compression, ZstdLevel};
use parquet::file::properties::WriterProperties;
use serde::Serialize;

use crate::extract::schema::{
	build_address_batch, build_feature_batch, build_place_batch, build_poi_batch, build_road_batch, AddressRow,
	ExtractKind, FeatureRow, PlaceRow, PoiRow, RoadRow,
};

/// Default rows buffered per `(kind, country)` partition before flushing a part file.
pub const DEFAULT_FLUSH_ROWS: usize = 524_288;

/// Default row group size inside each Parquet part file.
pub const DEFAULT_ROW_GROUP_ROWS: usize = 65_536;

/// Default global cap on buffered rows across all open partitions before evicting the largest partition.
/// Sized for ~1,250 simultaneous `(kind, country)` planet partitions so eviction does not fragment staging into
/// ~100k tiny files.
pub const DEFAULT_MAX_BUFFERED_ROWS: usize = 16_777_216;

/// Default ZSTD compression level (good ratio vs speed for staging Parquet).
pub const DEFAULT_ZSTD_LEVEL: i32 = 3;

/// Configuration for [`PartitionedWriter`].
#[derive(Clone, Debug)]
pub struct WriterConfig {
	pub staging_dir: PathBuf,
	pub flush_rows: usize,
	pub row_group_rows: usize,
	pub max_buffered_rows: usize,
	pub zstd_level: i32,
}

impl WriterConfig {
	pub fn new(staging_dir: PathBuf) -> Self {
		WriterConfig {
			staging_dir,
			flush_rows: DEFAULT_FLUSH_ROWS,
			row_group_rows: DEFAULT_ROW_GROUP_ROWS,
			max_buffered_rows: DEFAULT_MAX_BUFFERED_ROWS,
			zstd_level: DEFAULT_ZSTD_LEVEL,
		}
	}
}

/// Row, file, and byte counts for one partition, kind, country, or total staging set.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct PartitionStats {
	pub rows: u64,
	pub files: u64,
	pub bytes: u64,
}

impl PartitionStats {
	pub fn add(&mut self, other: PartitionStats) {
		self.rows += other.rows;
		self.files += other.files;
		self.bytes += other.bytes;
	}
}

/// Summary of every Parquet file written by [`PartitionedWriter::finish`].
#[derive(Clone, Debug, Default)]
pub struct WriteSummary {
	pub totals: PartitionStats,
	pub by_kind: BTreeMap<String, PartitionStats>,
	pub by_country: BTreeMap<String, CountrySummary>,
}

/// Country-level totals broken down by staging kind.
#[derive(Clone, Debug, Default, Serialize)]
pub struct CountrySummary {
	pub rows: u64,
	pub files: u64,
	pub bytes: u64,
	pub by_kind: BTreeMap<String, PartitionStats>,
}

enum TypedBuffer {
	Address(Vec<AddressRow>),
	Road(Vec<RoadRow>),
	Poi(Vec<PoiRow>),
	Place(Vec<PlaceRow>),
	Feature(Vec<FeatureRow>),
}

impl TypedBuffer {
	fn new(kind: ExtractKind) -> Self {
		match kind {
			ExtractKind::Address => TypedBuffer::Address(Vec::new()),
			ExtractKind::Road => TypedBuffer::Road(Vec::new()),
			ExtractKind::Poi => TypedBuffer::Poi(Vec::new()),
			ExtractKind::Place => TypedBuffer::Place(Vec::new()),
			ExtractKind::Feature => TypedBuffer::Feature(Vec::new()),
		}
	}

	fn len(&self) -> usize {
		match self {
			TypedBuffer::Address(v) => v.len(),
			TypedBuffer::Road(v) => v.len(),
			TypedBuffer::Poi(v) => v.len(),
			TypedBuffer::Place(v) => v.len(),
			TypedBuffer::Feature(v) => v.len(),
		}
	}

	fn is_empty(&self) -> bool {
		self.len() == 0
	}

	fn kind(&self) -> ExtractKind {
		match self {
			TypedBuffer::Address(_) => ExtractKind::Address,
			TypedBuffer::Road(_) => ExtractKind::Road,
			TypedBuffer::Poi(_) => ExtractKind::Poi,
			TypedBuffer::Place(_) => ExtractKind::Place,
			TypedBuffer::Feature(_) => ExtractKind::Feature,
		}
	}

	fn take(&mut self) -> Self {
		let empty = TypedBuffer::new(self.kind());
		std::mem::replace(self, empty)
	}

	fn to_record_batch(&self) -> Result<RecordBatch, arrow_schema::ArrowError> {
		match self {
			TypedBuffer::Address(rows) => build_address_batch(rows),
			TypedBuffer::Road(rows) => build_road_batch(rows),
			TypedBuffer::Poi(rows) => build_poi_batch(rows),
			TypedBuffer::Place(rows) => build_place_batch(rows),
			TypedBuffer::Feature(rows) => build_feature_batch(rows),
		}
	}
}

struct PartitionState {
	buffer: TypedBuffer,
	next_part: u32,
	stats: PartitionStats,
}

impl PartitionState {
	fn new(kind: ExtractKind) -> Self {
		PartitionState {
			buffer: TypedBuffer::new(kind),
			next_part: 0,
			stats: PartitionStats::default(),
		}
	}
}

struct PendingFlush {
	kind: ExtractKind,
	country: String,
	part_index: u32,
	buffer: TypedBuffer,
}

/// Partitioned Parquet writer that safely accepts rows from rayon worker threads.
pub struct PartitionedWriter {
	config: WriterConfig,
	properties: WriterProperties,
	partitions: Mutex<HashMap<(ExtractKind, String), PartitionState>>,
	buffered_rows: AtomicUsize,
	failure: Mutex<Option<io::Error>>,
}

impl PartitionedWriter {
	pub fn new(config: WriterConfig) -> io::Result<Self> {
		fs::create_dir_all(&config.staging_dir)?;
		let level = ZstdLevel::try_new(config.zstd_level).map_err(io::Error::other)?;
		let properties = WriterProperties::builder()
			.set_compression(Compression::ZSTD(level))
			.set_max_row_group_row_count(Some(config.row_group_rows.max(1)))
			.build();
		Ok(PartitionedWriter {
			config,
			properties,
			partitions: Mutex::new(HashMap::new()),
			buffered_rows: AtomicUsize::new(0),
			failure: Mutex::new(None),
		})
	}

	pub fn push_address(&self, country_partition: &str, row: AddressRow) {
		self.push(ExtractKind::Address, country_partition, |buf| {
			if let TypedBuffer::Address(rows) = buf {
				rows.push(row);
			}
		});
	}

	pub fn push_road(&self, country_partition: &str, row: RoadRow) {
		self.push(ExtractKind::Road, country_partition, |buf| {
			if let TypedBuffer::Road(rows) = buf {
				rows.push(row);
			}
		});
	}

	pub fn push_poi(&self, country_partition: &str, row: PoiRow) {
		self.push(ExtractKind::Poi, country_partition, |buf| {
			if let TypedBuffer::Poi(rows) = buf {
				rows.push(row);
			}
		});
	}

	pub fn push_place(&self, country_partition: &str, row: PlaceRow) {
		self.push(ExtractKind::Place, country_partition, |buf| {
			if let TypedBuffer::Place(rows) = buf {
				rows.push(row);
			}
		});
	}

	pub fn push_feature(&self, country_partition: &str, row: FeatureRow) {
		self.push(ExtractKind::Feature, country_partition, |buf| {
			if let TypedBuffer::Feature(rows) = buf {
				rows.push(row);
			}
		});
	}

	fn push(&self, kind: ExtractKind, country_partition: &str, append: impl FnOnce(&mut TypedBuffer)) {
		let mut flushes: Vec<PendingFlush> = Vec::new();
		{
			let mut map = self.partitions.lock().unwrap();
			let key = (kind, country_partition.to_owned());
			let entry = map.entry(key).or_insert_with(|| PartitionState::new(kind));
			append(&mut entry.buffer);
			let total = self.buffered_rows.fetch_add(1, Ordering::Relaxed) + 1;

			if entry.buffer.len() >= self.config.flush_rows.max(1) {
				let taken = entry.buffer.take();
				let count = taken.len();
				let part_index = entry.next_part;
				entry.next_part += 1;
				self.buffered_rows.fetch_sub(count, Ordering::Relaxed);
				flushes.push(PendingFlush {
					kind,
					country: country_partition.to_owned(),
					part_index,
					buffer: taken,
				});
			} else if total >= self.config.max_buffered_rows.max(1) {
				// Evict the largest partition to enforce the global memory bound.
				if let Some(((evict_kind, evict_country), state)) = map
					.iter_mut()
					.filter(|(_, state)| !state.buffer.is_empty())
					.max_by_key(|(_, state)| state.buffer.len())
				{
					let taken = state.buffer.take();
					let count = taken.len();
					let part_index = state.next_part;
					state.next_part += 1;
					self.buffered_rows.fetch_sub(count, Ordering::Relaxed);
					flushes.push(PendingFlush {
						kind: *evict_kind,
						country: evict_country.clone(),
						part_index,
						buffer: taken,
					});
				}
			}
		}

		for flush in flushes {
			self.write_flush(flush);
		}
	}

	fn write_flush(&self, flush: PendingFlush) {
		match self.write_part(&flush.kind, &flush.country, flush.part_index, &flush.buffer) {
			Ok(written_stats) => {
				let mut map = self.partitions.lock().unwrap();
				if let Some(entry) = map.get_mut(&(flush.kind, flush.country)) {
					entry.stats.add(written_stats);
				}
			}
			Err(error) => {
				let mut guard = self.failure.lock().unwrap();
				guard.get_or_insert(error);
			}
		}
	}

	fn write_part(
		&self,
		kind: &ExtractKind,
		country: &str,
		part_index: u32,
		buffer: &TypedBuffer,
	) -> io::Result<PartitionStats> {
		let rows = buffer.len() as u64;
		if rows == 0 {
			return Ok(PartitionStats::default());
		}
		let dir = self
			.config
			.staging_dir
			.join(format!("kind={}", kind.as_str()))
			.join(format!("country={country}"));
		fs::create_dir_all(&dir)?;

		let final_path = dir.join(format!("part-{part_index:05}.parquet"));
		let tmp_path = dir.join(format!(".part-{part_index:05}.parquet.tmp"));
		let batch = buffer.to_record_batch().map_err(io::Error::other)?;
		let bytes = write_parquet_file(&tmp_path, &batch, self.properties.clone())?;
		fs::rename(&tmp_path, &final_path)?;

		Ok(PartitionStats { rows, files: 1, bytes })
	}

	/// Flushes every remaining buffered partition and returns exact row, file, and byte counts.
	pub fn finish(self) -> io::Result<WriteSummary> {
		if let Some(error) = self.failure.lock().unwrap().take() {
			return Err(error);
		}

		let remaining: Vec<PendingFlush> = {
			let mut map = self.partitions.lock().unwrap();
			let mut pending = Vec::new();
			for ((kind, country), state) in map.iter_mut() {
				if !state.buffer.is_empty() {
					let taken = state.buffer.take();
					let count = taken.len();
					let part_index = state.next_part;
					state.next_part += 1;
					self.buffered_rows.fetch_sub(count, Ordering::Relaxed);
					pending.push(PendingFlush {
						kind: *kind,
						country: country.clone(),
						part_index,
						buffer: taken,
					});
				}
			}
			pending
		};

		for flush in remaining {
			let stats = self.write_part(&flush.kind, &flush.country, flush.part_index, &flush.buffer)?;
			let mut map = self.partitions.lock().unwrap();
			if let Some(entry) = map.get_mut(&(flush.kind, flush.country)) {
				entry.stats.add(stats);
			}
		}

		if let Some(error) = self.failure.into_inner().unwrap() {
			return Err(error);
		}

		let map = self.partitions.into_inner().unwrap();
		let mut summary = WriteSummary::default();
		for kind in ExtractKind::ALL {
			summary
				.by_kind
				.insert(kind.as_str().to_owned(), PartitionStats::default());
		}
		for ((kind, country), state) in map {
			if state.stats.rows == 0 {
				continue;
			}
			let kind_name = kind.as_str().to_owned();
			summary.totals.add(state.stats);
			summary.by_kind.entry(kind_name.clone()).or_default().add(state.stats);
			let country_entry = summary.by_country.entry(country).or_default();
			country_entry.rows += state.stats.rows;
			country_entry.files += state.stats.files;
			country_entry.bytes += state.stats.bytes;
			country_entry.by_kind.entry(kind_name).or_default().add(state.stats);
		}
		Ok(summary)
	}
}

fn write_parquet_file(path: &Path, batch: &RecordBatch, properties: WriterProperties) -> io::Result<u64> {
	let file = File::create(path)?;
	let mut writer = ArrowWriter::try_new(file, batch.schema(), Some(properties)).map_err(io::Error::other)?;
	writer.write(batch).map_err(io::Error::other)?;
	writer.close().map_err(io::Error::other)?;
	Ok(fs::metadata(path)?.len())
}
