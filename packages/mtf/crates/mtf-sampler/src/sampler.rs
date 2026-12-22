// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The sampler: the rows a split yields, in order, and the batches built from them.
//!
//! Every stage draws from one CPython-compatible generator seeded with the caller's seed: the file order, the row
//! group and row order, the country acceptance test, the source multinomial, the shuffle buffer and each
//! augmentation. Adding, dropping or reordering a draw anywhere reshuffles the corpus a seeded run trains on, so each
//! stage draws exactly where the Python sampler it replaced drew.
//!
//! After the source mixture, a buffer of `shuffle_buffer` rows mixes rows across row groups: it fills, then for each
//! further upstream row it swaps the row in at a random slot and emits the row it replaced, and once the upstream is
//! exhausted it emits what remains in shuffled order. The emit step applies augmentation and the affix relabel on the
//! train split only; a held-out split reads its rows unweighted and unaugmented. Rows whose UTF-16 span offsets run
//! past their code-point length are skipped and reported, and the rest are yielded.
//!
//! A train split opened under `read_order: stored` replaces the mixture with [`Stored`], hands each upstream row
//! straight to the emit step without the shuffle buffer, and ends when the files end.

use crate::augment::postcode_move::PostcodeLayouts;
use crate::config::{AugmentMode, ReadOrder, SamplerConfig, Weights};
use crate::corpus_files::{corpus_split_files, corpus_split_files_listed};
use crate::emit::EmitPolicy;
use crate::error::{Error, Result};
pub use crate::file_rows::RowDrops;
use crate::mixture::{HeldOut, Mixture, Stored, Stratified, Upstream, MIN_VISIT_ROWS};
use crate::pyrandom::{PyRandom, Seed};
use crate::relabel::AffixRelabelLexicon;
use crate::row::Row;
use crate::source_reps;
use rustc_hash::{FxHashMap, FxHashSet};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Why a sampled row was not yielded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SkipReason {
	/// A span end runs past the row's code-point length: the corpus stored UTF-16 offsets for an astral-plane row.
	AstralOffsets,
}

/// What the sampler reports while it streams.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
	/// A row was yielded; `index` counts the yielded rows from 0.
	RowEmitted {
		index: u64,
		source: String,
		country: Option<String>,
	},
	/// A row was dropped before it was yielded.
	RowSkipped {
		reason: SkipReason,
		source: String,
		raw: String,
	},
	/// A train source finished a pass and started another; `passes` counts its completed passes.
	SourceRestarted { source: String, passes: u64 },
	/// Every train source completed a pass, which ends the epoch. `realized` lists the draws per source.
	EpochComplete { realized: Vec<(String, u64)> },
}

/// What a stored-order train split has read: the rows each source yielded and the rows each check refused.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StoredSummary {
	/// The upstream rows each positively weighted source yielded, in read order.
	pub read: Vec<(String, u64)>,
	pub drops: RowDrops,
	/// Rows skipped after the emit step because a span end runs past the row's code-point length.
	pub astral_skipped: u64,
	/// The rows the stream yielded.
	pub yielded: u64,
}

impl std::fmt::Display for StoredSummary {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		let read = self
			.read
			.iter()
			.map(|(s, n)| format!("{s} {n}"))
			.collect::<Vec<_>>()
			.join(", ");
		write!(
			f,
			"{} rows yielded; read {read}; dropped {} by the row filter, {} by country_weights, {} by the coarse \
			 filter, {} for astral span offsets",
			self.yielded, self.drops.filtered, self.drops.country, self.drops.coarse, self.astral_skipped
		)
	}
}

/// Receives the sampler's events. An observer may travel with its sampler to another thread.
pub trait Observer: Send + Sync {
	fn event(&mut self, event: &Event);
}

/// A flag a caller sets to stop a stream; the stream returns [`Error::Cancelled`] at its next row.
#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
	pub fn cancel(&self) {
		self.0.store(true, Ordering::Relaxed);
	}

	pub fn is_cancelled(&self) -> bool {
		self.0.load(Ordering::Relaxed)
	}
}

/// What every stage of one stream reads.
pub struct Shared {
	pub country_weights: Weights,
	pub max_country_weight: f64,
	pub coarse_filter: bool,
	pub active_tags: FxHashSet<String>,
	pub source_weights: Option<Weights>,
	/// The run seed and epoch of a train epoch opened by [`TrainingBatches`], or `None` for a stream opened alone.
	pub epoch_cursor: Option<EpochCursor>,
	pub cancel: CancelToken,
	pub observer: Option<Box<dyn Observer>>,
}

/// Where one train epoch sits in its run.
///
/// A spread source seeds each row group's order from `run_seed` rather than from the epoch, and each epoch starts
/// a group where the run's earlier epochs stopped reading it (`RunPositions`). The epochs of a run then read one
/// order per group in turn, so a row repeats only after every row of its group was read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpochCursor {
	pub run_seed: i128,
	/// The epoch, counted from 1.
	pub epoch: u64,
	pub positions: RunPositions,
}

/// Where a run stands in each spread source: the rows read from each row group's run-wide order, keyed by file and
/// group, and the visits each source's sweep over its groups has made.
///
/// An epoch reads as many rows as its row limit admits, and the limit counts emitted rows, augmented copies
/// included. So an epoch draws fewer rows from a source than its weight share of the limit, and usually ends part
/// way through a sweep. A position derived from the expected draws would skip rows in every epoch and wrap early, and
/// a sweep restarted in a fresh order each epoch would visit some groups in more epochs than others, so those groups
/// wrap while others are never read to the end. The epochs of a run share one table, and a resumed run rebuilds it
/// by replaying the batches it skips.
#[derive(Debug, Clone, Default)]
pub struct RunPositions {
	reads: Arc<Mutex<FxHashMap<(PathBuf, usize), u64>>>,
	sweeps: Arc<Mutex<FxHashMap<String, u64>>>,
}

impl RunPositions {
	/// The rows read so far from group `group` of `path`.
	pub fn get(&self, path: &Path, group: usize) -> u64 {
		let table = self.reads.lock().expect("no reader panics while holding the table");
		table.get(&(path.to_path_buf(), group)).copied().unwrap_or(0)
	}

	/// Records `rows` more rows read from group `group` of `path`.
	pub fn advance(&self, path: &Path, group: usize, rows: u64) {
		if rows == 0 {
			return;
		}
		let mut table = self.reads.lock().expect("no reader panics while holding the table");
		*table.entry((path.to_path_buf(), group)).or_insert(0) += rows;
	}

	/// The visits `source`'s sweep has made so far, counted over the run.
	pub fn sweep(&self, source: &str) -> u64 {
		let table = self.sweeps.lock().expect("no reader panics while holding the table");
		table.get(source).copied().unwrap_or(0)
	}

	/// Records one more step of `source`'s sweep.
	pub fn advance_sweep(&self, source: &str) {
		let mut table = self.sweeps.lock().expect("no reader panics while holding the table");
		*table.entry(source.to_owned()).or_insert(0) += 1;
	}
}

/// Two cursors share a table when they hold the same one.
impl PartialEq for RunPositions {
	fn eq(&self, other: &Self) -> bool {
		Arc::ptr_eq(&self.reads, &other.reads)
	}
}

impl Eq for RunPositions {}

impl Shared {
	pub fn check_cancelled(&self) -> Result<()> {
		if self.cancel.is_cancelled() {
			Err(Error::Cancelled)
		} else {
			Ok(())
		}
	}

	pub fn emit(&mut self, event: Event) {
		if let Some(observer) = self.observer.as_mut() {
			observer.event(&event);
		}
	}

	/// Whether one of a row's labels has an active tag: the tag after the first `-` of each label except `O`.
	pub fn active_components_present(&self, labels: &[String]) -> bool {
		labels.iter().any(|label| {
			label != "O"
				&& label
					.split_once('-')
					.is_some_and(|(_, tag)| self.active_tags.contains(tag))
		})
	}

	/// Whether one of a span-schema row's span tags is active. Unspaced CJK rows have `["O"]` for their
	/// word-level BIO labels and place their authoritative tags in `span_tags`.
	pub fn active_span_tags_present(&self, span_tags: &[String]) -> bool {
		span_tags.iter().any(|tag| self.active_tags.contains(tag.as_str()))
	}
}

/// PRNG ownership for a stream: one shared generator in legacy v8 mode, or three isolated salted generators in v9
/// `AugmentMode::InPlace` mode so augmentation probabilities and shuffle-buffer sizing never perturb mixture draws.
enum StreamRngs {
	Shared(Box<PyRandom>),
	Isolated {
		mix: Box<PyRandom>,
		shuffle: Box<PyRandom>,
		augment: Box<PyRandom>,
	},
}

impl StreamRngs {
	fn new(seed: i128, mode: AugmentMode) -> Self {
		match mode {
			AugmentMode::LegacyCopy => Self::Shared(Box::new(PyRandom::new(Seed::Int(seed)))),
			AugmentMode::InPlace => Self::Isolated {
				mix: Box::new(PyRandom::new(Seed::Str(&format!("v9:mix:{seed}")))),
				shuffle: Box::new(PyRandom::new(Seed::Str(&format!("v9:shuffle:{seed}")))),
				augment: Box::new(PyRandom::new(Seed::Str(&format!("v9:augment:{seed}")))),
			},
		}
	}

	fn mix(&mut self) -> &mut PyRandom {
		match self {
			Self::Shared(rng) => rng,
			Self::Isolated { mix, .. } => mix,
		}
	}

	fn shuffle(&mut self) -> &mut PyRandom {
		match self {
			Self::Shared(rng) => rng,
			Self::Isolated { shuffle, .. } => shuffle,
		}
	}

	fn augment(&mut self) -> &mut PyRandom {
		match self {
			Self::Shared(rng) => rng,
			Self::Isolated { augment, .. } => augment,
		}
	}
}

/// The shuffle buffer and emit step over one split's upstream rows.
struct Stream {
	upstream: Upstream,
	buffer: Vec<Row>,
	filled: bool,
	draining: Option<std::vec::IntoIter<Row>>,
	pending: VecDeque<Result<Row>>,
	policy: EmitPolicy,
	augment_mode: AugmentMode,
	shuffle_buffer: usize,
	/// Hand each upstream row straight to the emit step, as a stored-order train split does.
	unbuffered: bool,
	row_limit: Option<u64>,
	emitted: u64,
	finished: bool,
}

impl Stream {
	fn record_emitted(&mut self, row: Row) -> Row {
		self.emitted += 1;
		if self.row_limit.is_some_and(|limit| self.emitted >= limit) {
			self.finished = true;
			self.pending.clear();
		}
		row
	}

	fn next(&mut self, rngs: &mut StreamRngs, shared: &mut Shared) -> Result<Option<Row>> {
		loop {
			if self.finished {
				return Ok(None);
			}
			if let Some(item) = self.pending.pop_front() {
				let row = item?;
				return Ok(Some(self.record_emitted(row)));
			}
			shared.check_cancelled()?;
			if self.unbuffered {
				match self.upstream.next(rngs.mix(), shared)? {
					Some(row) => match self.augment_mode {
						AugmentMode::LegacyCopy => self.pending.extend(self.policy.emit(row, rngs.augment())),
						AugmentMode::InPlace => {
							let emitted = self.policy.emit_in_place(row, rngs.augment())?;
							return Ok(Some(self.record_emitted(emitted)));
						}
					},
					None => {
						self.finished = true;
						return Ok(None);
					}
				}
				continue;
			}
			if !self.filled {
				self.filled = true;
				while self.buffer.len() < self.shuffle_buffer {
					match self.upstream.next(rngs.mix(), shared)? {
						Some(row) => self.buffer.push(row),
						None => break,
					}
				}
			}
			let out = if let Some(drain) = self.draining.as_mut() {
				match drain.next() {
					Some(row) => row,
					None => {
						self.finished = true;
						return Ok(None);
					}
				}
			} else {
				match self.upstream.next(rngs.mix(), shared)? {
					Some(row) => {
						let j = rngs.shuffle().randbelow(self.buffer.len() as u128) as usize;
						std::mem::replace(&mut self.buffer[j], row)
					}
					None => {
						let mut rest = std::mem::take(&mut self.buffer);
						rngs.shuffle().shuffle(&mut rest);
						self.draining = Some(rest.into_iter());
						continue;
					}
				}
			};
			match self.augment_mode {
				AugmentMode::LegacyCopy => self.pending.extend(self.policy.emit(out, rngs.augment())),
				AugmentMode::InPlace => {
					let emitted = self.policy.emit_in_place(out, rngs.augment())?;
					return Ok(Some(self.record_emitted(emitted)));
				}
			}
		}
	}
}

/// One split's sampled rows, in the order the trainer reads them.
pub struct Sampler {
	rngs: StreamRngs,
	shared: Shared,
	stream: Stream,
	drop_spans: bool,
	yielded: u64,
	astral_skipped: u64,
}

/// The cap of the source-weight ratio's denominator a held-out stream reads: every country's weight.
fn max_weight(weights: &Weights) -> f64 {
	weights.0.iter().map(|&(_, w)| w).fold(f64::NEG_INFINITY, f64::max)
}

impl Sampler {
	/// Opens `split` of the configured corpus with a generator seeded as `random.Random(seed)`.
	///
	/// `row_limit` caps the rows the stream emits, counted before the astral skip, as the Python stream counted them.
	/// A held-out split also uses it to draw rows from every file in proportion to its size, and the train split to
	/// spread each source the epoch reads in part over that source's row groups.
	pub fn open(config: &SamplerConfig, split: &str, seed: i128, row_limit: Option<u64>) -> Result<Self> {
		Self::open_with(config, split, seed, row_limit, CancelToken::default(), None)
	}

	pub fn open_with(
		config: &SamplerConfig,
		split: &str,
		seed: i128,
		row_limit: Option<u64>,
		cancel: CancelToken,
		observer: Option<Box<dyn Observer>>,
	) -> Result<Self> {
		Self::open_epoch(config, split, seed, row_limit, cancel, observer, None)
	}

	/// Opens `split` as [`Sampler::open_with`] does, placing a train epoch in its run by `epoch_cursor`.
	pub fn open_epoch(
		config: &SamplerConfig,
		split: &str,
		seed: i128,
		row_limit: Option<u64>,
		cancel: CancelToken,
		observer: Option<Box<dyn Observer>>,
		epoch_cursor: Option<EpochCursor>,
	) -> Result<Self> {
		let parts = StreamParts::open(config, split, row_limit, cancel, observer, true, epoch_cursor)?;
		Ok(Self {
			rngs: StreamRngs::new(seed, config.augment_mode),
			shared: parts.shared,
			stream: Stream {
				upstream: parts.upstream,
				buffer: Vec::new(),
				filled: false,
				draining: None,
				pending: VecDeque::new(),
				policy: parts.policy,
				augment_mode: config.augment_mode,
				shuffle_buffer: config.shuffle_buffer,
				unbuffered: parts.stored,
				row_limit,
				emitted: 0,
				finished: false,
			},
			drop_spans: config.drop_spans,
			yielded: 0,
			astral_skipped: 0,
		})
	}
}

/// What a split's stream is built from: the shared stage settings, the upstream rows and the emit policy.
struct StreamParts {
	shared: Shared,
	upstream: Upstream,
	policy: EmitPolicy,
	/// The upstream is a stored-order train split.
	stored: bool,
}

impl StreamParts {
	/// `check_exclusions` refuses an `augment_exclude_sources` entry no train source carries, as the training stream
	/// does. The audits' raw stream leaves the list unchecked, as the Python `_raw_row_stream` did.
	fn open(
		config: &SamplerConfig,
		split: &str,
		row_limit: Option<u64>,
		cancel: CancelToken,
		observer: Option<Box<dyn Observer>>,
		check_exclusions: bool,
		epoch_cursor: Option<EpochCursor>,
	) -> Result<Self> {
		config.validate()?;
		let train = split == "train";
		let stored = train && config.read_order == ReadOrder::Stored;
		let stratified = train && config.read_order == ReadOrder::Stratified;
		// A reps target asks the mixture for a number of draws per row, and a stored-order read reads each row once.
		if stored && (config.source_reps.is_some() || config.source_emit_factors.is_some()) {
			return Err(Error::Input(
				"read_order: stored reads each train row once, so it takes no source_reps or source_emit_factors; \
				 remove them from the config"
					.into(),
			));
		}
		if stratified && (config.source_reps.is_some() || config.source_emit_factors.is_some()) {
			return Err(Error::Input(
				"read_order: stratified uses two-tier temperature smoothing, so it takes no source_reps or \
				 source_emit_factors; remove them from the config"
					.into(),
			));
		}
		// The relabel lexicon is read for every split, so a missing file fails a validation stream too.
		let relabel = config
			.affix_relabel_lexicon_path
			.as_deref()
			.map(AffixRelabelLexicon::load)
			.transpose()?
			.map(Arc::new);
		let source_weights = if train {
			if stratified {
				config.source_weights.clone()
			} else {
				source_reps::resolved_source_weights(config)?
			}
		} else {
			None
		};
		if let Some(weights) = source_weights.as_ref().filter(|_| check_exclusions && !stratified) {
			let mut unmatched: Vec<&str> = config
				.augment_exclude_sources
				.iter()
				.map(String::as_str)
				.filter(|s| !weights.contains(s))
				.collect();
			unmatched.sort_unstable();
			unmatched.dedup();
			if !unmatched.is_empty() {
				return Err(Error::Input(format!(
					"augment_exclude_sources names {} source(s) that no row carries: {}. Each one leaves its \
					 intended rows augmented while the run reports a clean pass. Check for a retired spelling: \
					 `packages/source-register/lib/source-names.ts` maps the retired `synth-` names to their current ones.",
					unmatched.len(),
					unmatched.join(", ")
				)));
			}
		}
		let augment = if train { config.augment } else { Default::default() };
		let layouts = if augment.postcode_move > 0.0 {
			let path = config.postcode_layouts_path.as_deref().ok_or_else(|| {
				Error::Input("augment.postcode_move is positive and no postcode_layouts_path is configured".into())
			})?;
			Some(Arc::new(PostcodeLayouts::load(path)?))
		} else {
			None
		};
		let shared = Shared {
			max_country_weight: max_weight(&config.country_weights),
			country_weights: config.country_weights.clone(),
			coarse_filter: config.coarse_filter,
			active_tags: config.active_tags.iter().cloned().collect(),
			source_weights,
			epoch_cursor: if train { epoch_cursor } else { None },
			cancel,
			observer,
		};
		let upstream = if stored {
			let files = corpus_split_files_listed(config, split)?;
			Upstream::Stored(Box::new(Stored::open(files, &shared, &config.augment_exclude_sources)?))
		} else if stratified {
			let files = corpus_split_files(config, split)?;
			Upstream::Stratified(Box::new(Stratified::open(files, &shared, config, row_limit)?))
		} else if train {
			let visit_floor = config.spread_visit_rows.unwrap_or(MIN_VISIT_ROWS);
			let use_alias = config.effective_use_alias_draw_weights();
			Upstream::Train(Mixture::open_with_options(
				corpus_split_files(config, split)?,
				&shared,
				row_limit,
				visit_floor,
				use_alias,
			)?)
		} else {
			let files = corpus_split_files(config, split)?;
			Upstream::HeldOut(Box::new(HeldOut::new(files, split, row_limit.map(|n| n as usize))))
		};
		shared.check_cancelled()?;
		Ok(Self {
			shared,
			upstream,
			policy: EmitPolicy {
				augment,
				excluded_sources: config.augment_exclude_sources.clone(),
				relabel: if train { relabel } else { None },
				layouts,
				postcode_move_outcomes: Default::default(),
			},
			stored,
		})
	}
}

/// A split's rows before the shuffle buffer, with the emit step available on the same generator.
///
/// The audits count what the source mixture draws and what the emit step makes of it. They read the upstream
/// rows directly, as the Python audits read `_raw_row_stream`: no shuffle buffer, no astral skip, and the
/// `augment_exclude_sources` list unchecked. [`RawRows::next_emitted`] draws a row and emits it with the one
/// generator (or the isolated augment generator under `AugmentMode::InPlace`), so a pass that emits consumes the
/// generator as the trainer's emit step does.
pub struct RawRows {
	rngs: StreamRngs,
	shared: Shared,
	upstream: Upstream,
	policy: EmitPolicy,
	augment_mode: AugmentMode,
	row_limit: Option<u64>,
	drawn: u64,
}

impl RawRows {
	pub fn open(
		config: &SamplerConfig,
		split: &str,
		seed: i128,
		row_limit: Option<u64>,
		cancel: CancelToken,
		observer: Option<Box<dyn Observer>>,
	) -> Result<Self> {
		let parts = StreamParts::open(config, split, row_limit, cancel, observer, false, None)?;
		Ok(Self {
			rngs: StreamRngs::new(seed, config.augment_mode),
			shared: parts.shared,
			upstream: parts.upstream,
			policy: parts.policy,
			augment_mode: config.augment_mode,
			row_limit,
			drawn: 0,
		})
	}

	/// The next upstream row, or `None` at exhaustion. A held-out split draws to its row limit as the stream does.
	pub fn next_raw(&mut self) -> Result<Option<Row>> {
		self.shared.check_cancelled()?;
		let row = self.upstream.next(self.rngs.mix(), &mut self.shared)?;
		if row.is_some() {
			self.drawn += 1;
		}
		Ok(row)
	}

	/// The next upstream row and the rows the emit step makes of it, or `None` at exhaustion.
	pub fn next_emitted(&mut self) -> Result<Option<(Row, Vec<Row>)>> {
		let Some(row) = self.next_raw()? else {
			return Ok(None);
		};
		let emitted = match self.augment_mode {
			AugmentMode::LegacyCopy => self
				.policy
				.emit(row.clone(), self.rngs.augment())
				.into_iter()
				.collect::<Result<Vec<_>>>()?,
			AugmentMode::InPlace => vec![self.policy.emit_in_place(row.clone(), self.rngs.augment())?],
		};
		Ok(Some((row, emitted)))
	}

	/// The upstream rows drawn so far.
	pub fn drawn(&self) -> u64 {
		self.drawn
	}

	/// The row limit the stream was opened with.
	pub fn row_limit(&self) -> Option<u64> {
		self.row_limit
	}

	/// Each postcode-move draw so far, as moved or under its skip reason.
	pub fn postcode_move_outcomes(&self) -> Vec<(&'static str, u64)> {
		sorted_outcomes(&self.policy)
	}

	/// Takes the observer back, so a caller can read what it collected.
	pub fn take_observer(&mut self) -> Option<Box<dyn Observer>> {
		self.shared.observer.take()
	}
}

fn sorted_outcomes(policy: &EmitPolicy) -> Vec<(&'static str, u64)> {
	let mut out: Vec<(&'static str, u64)> = policy.postcode_move_outcomes.0.iter().map(|(&k, &v)| (k, v)).collect();
	out.sort_unstable();
	out
}

impl Sampler {
	/// The next row, or `None` once the split is exhausted or the row limit is reached.
	pub fn next_row(&mut self) -> Result<Option<Row>> {
		loop {
			let Some(mut row) = self.stream.next(&mut self.rngs, &mut self.shared)? else {
				return Ok(None);
			};
			if self.drop_spans {
				row.spans = None;
			}
			let code_points = row.raw.chars().count() as i64;
			if let Some(spans) = &row.spans {
				if spans.ends.iter().max().is_some_and(|&end| end > code_points) {
					self.astral_skipped += 1;
					self.shared.emit(Event::RowSkipped {
						reason: SkipReason::AstralOffsets,
						source: row.source.clone(),
						raw: row.raw.clone(),
					});
					continue;
				}
			}
			self.shared.emit(Event::RowEmitted {
				index: self.yielded,
				source: row.source.clone(),
				country: row.country.clone(),
			});
			self.yielded += 1;
			return Ok(Some(row));
		}
	}

	/// The sampled rows, ending at exhaustion or at the first error.
	pub fn rows(&mut self) -> impl Iterator<Item = Result<Row>> + '_ {
		std::iter::from_fn(move || self.next_row().transpose())
	}

	/// The next `batch_size` rows, fewer at exhaustion, and `None` once no row remains.
	pub fn next_batch(&mut self, batch_size: usize) -> Result<Option<Vec<Row>>> {
		let mut rows = Vec::with_capacity(batch_size);
		while rows.len() < batch_size {
			match self.next_row()? {
				Some(row) => rows.push(row),
				None => break,
			}
		}
		Ok((!rows.is_empty()).then_some(rows))
	}

	/// The rows in batches of `batch_size`, the last one partial.
	pub fn batches(&mut self, batch_size: usize) -> impl Iterator<Item = Result<Vec<Row>>> + '_ {
		std::iter::from_fn(move || self.next_batch(batch_size).transpose())
	}

	/// The rows yielded so far.
	pub fn yielded(&self) -> u64 {
		self.yielded
	}

	/// The rows skipped for UTF-16 span offsets so far.
	pub fn astral_skipped(&self) -> u64 {
		self.astral_skipped
	}

	/// What a stored-order train split has read so far, or `None` for any other stream.
	pub fn stored_summary(&self) -> Option<StoredSummary> {
		let Upstream::Stored(stored) = &self.stream.upstream else {
			return None;
		};
		Some(StoredSummary {
			read: stored.realized().to_vec(),
			drops: stored.drops(),
			astral_skipped: self.astral_skipped,
			yielded: self.yielded,
		})
	}

	/// Each postcode-move draw so far, as moved or under its skip reason.
	pub fn postcode_move_outcomes(&self) -> Vec<(&'static str, u64)> {
		sorted_outcomes(&self.stream.policy)
	}

	/// Takes the observer back, so a caller can read what it collected.
	pub fn take_observer(&mut self) -> Option<Box<dyn Observer>> {
		self.shared.observer.take()
	}
}

/// The train split's batches without end, reopening the stream with `seed + epoch` for epochs 1, 2, ….
///
/// A resumed run passes the number of batches its earlier attempts consumed as `skip_batches`. Those batches are
/// sampled in order and dropped, so the stream continues with the batch an uninterrupted run would read next. An
/// epoch that yields no row is an error, because the stream would otherwise spin.
///
/// Under `read_order: stored` the split is opened once, without an [`EpochCursor`]: the last batch may hold fewer
/// than `batch_size` rows, and the batches end when the files end.
pub struct TrainingBatches {
	config: SamplerConfig,
	batch_size: usize,
	seed: i128,
	row_limit: Option<u64>,
	remaining_skip: u64,
	epoch: u64,
	positions: RunPositions,
	drawn: u64,
	current: Option<Sampler>,
	/// What the ended stored-order split read, set when its files end.
	ended: Option<StoredSummary>,
	cancel: CancelToken,
}

impl TrainingBatches {
	pub fn new(
		config: SamplerConfig,
		batch_size: usize,
		seed: i128,
		row_limit: Option<u64>,
		skip_batches: u64,
		cancel: CancelToken,
	) -> Self {
		Self {
			config,
			batch_size,
			seed,
			row_limit,
			remaining_skip: skip_batches,
			epoch: 0,
			positions: RunPositions::default(),
			drawn: 0,
			current: None,
			ended: None,
			cancel,
		}
	}

	/// The epoch the last batch came from, counted from 1.
	pub fn epoch(&self) -> u64 {
		self.epoch
	}

	/// What a stored-order split has read, the open stream or the ended one; `None` under the mixture.
	pub fn stored_summary(&self) -> Option<StoredSummary> {
		self.ended
			.clone()
			.or_else(|| self.current.as_ref().and_then(Sampler::stored_summary))
	}

	/// The next batch the trainer reads, or `None` once a stored-order split has ended. A mixture never ends.
	pub fn next_batch(&mut self) -> Result<Option<Vec<Row>>> {
		let stored = self.config.read_order == ReadOrder::Stored;
		loop {
			if self.ended.is_some() {
				return Ok(None);
			}
			if self.current.is_none() {
				self.epoch += 1;
				self.drawn = 0;
				let seed = self.seed + i128::from(self.epoch);
				let cursor = (!stored).then(|| EpochCursor {
					run_seed: self.seed,
					epoch: self.epoch,
					positions: self.positions.clone(),
				});
				self.current = Some(Sampler::open_epoch(
					&self.config,
					"train",
					seed,
					self.row_limit,
					self.cancel.clone(),
					None,
					cursor,
				)?);
			}
			match self
				.current
				.as_mut()
				.expect("opened above")
				.next_batch(self.batch_size)?
			{
				Some(rows) => {
					self.drawn += 1;
					if self.remaining_skip > 0 {
						self.remaining_skip -= 1;
						continue;
					}
					return Ok(Some(rows));
				}
				None => {
					if self.drawn == 0 {
						return Err(Error::Input(format!(
							"the train split yielded no rows in epoch {} (seed {})",
							self.epoch,
							self.seed + i128::from(self.epoch)
						)));
					}
					let ended = self.current.take().expect("read above");
					if stored {
						self.ended = Some(ended.stored_summary().expect("a stored-order stream"));
					}
				}
			}
		}
	}
}
