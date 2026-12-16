// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Hilbert-run compression and lockstep merge for uniform filled polygon tiles.
//!
//! Large polygons (oceans, continents, biomes, forests) fill thousands to millions of interior tiles with an identical
//! square geometry and attribute list. Recording those filled tiles as sorted Hilbert-ID runs per template lets the
//! pipeline skip sorting, encoding, and gzipping every pure interior tile while materializing any tile that also carries
//! clipped geometry or another overlapping fill template.

use std::collections::HashMap;
use std::io;

use hrt_e::Value;
use hrt_pmtiles::tile_id;
use hrt_render::commands::encode_fill;
use hrt_render::FilledBatch;
use hrt_sort::{encode_key, FeatureRecord, TileFeatures};

use crate::pipeline::TileScope;

/// Canonical description of one filled polygon tile's feature record before tile-level post-processing.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct FillTemplate {
	pub layer: u8,
	pub sort_key: i32,
	pub record_bytes: Vec<u8>,
}

/// A contiguous Hilbert-ID interval `[start, start + len)` at a single `zoom` covered by `template_id`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FillRun {
	pub start: u64,
	pub len: u32,
	pub zoom: u8,
	pub template_id: u32,
}

impl FillRun {
	#[inline]
	pub fn end(self) -> u64 {
		self.start + u64::from(self.len)
	}
}

/// Per-worker collector that interns fill templates and compresses each polygon's filled tiles into Hilbert runs.
#[derive(Default)]
pub struct ThreadFillCollector {
	templates: Vec<FillTemplate>,
	template_index: HashMap<FillTemplate, u32>,
	runs: Vec<FillRun>,
	scratch_ids: Vec<u64>,
	scratch_bytes: Vec<u8>,
}

impl ThreadFillCollector {
	/// Records all filled tiles from `batch` accepted by `scope` into Hilbert runs.
	pub fn record(&mut self, batch: FilledBatch<'_>, attributes: &[(String, Value)], scope: Option<TileScope>) {
		self.scratch_ids.clear();
		let zoom = batch.zoom;
		batch.sliced.for_each_filled_tile(|x, y| {
			let (ux, uy) = (x as u32, y as u32);
			if let Some(scope) = scope {
				if !scope.accepts(zoom, ux, uy) {
					return;
				}
			}
			self.scratch_ids.push(tile_id(zoom, ux, uy));
		});
		if self.scratch_ids.is_empty() {
			return;
		}
		self.scratch_bytes.clear();
		FeatureRecord {
			group: None,
			id: batch.id,
			geometry: encode_fill(batch.buffer_pixels),
			attributes: attributes.to_vec(),
		}
		.encode(&mut self.scratch_bytes);
		let template = FillTemplate {
			layer: batch.layer as u8,
			sort_key: batch.sort_key,
			record_bytes: self.scratch_bytes.clone(),
		};
		let template_id = match self.template_index.get(&template) {
			Some(&id) => id,
			None => {
				let id = self.templates.len() as u32;
				self.template_index.insert(template.clone(), id);
				self.templates.push(template);
				id
			}
		};

		self.scratch_ids.sort_unstable();
		let mut run_start = self.scratch_ids[0];
		let mut run_len = 1u32;
		for &id in &self.scratch_ids[1..] {
			if id == run_start + u64::from(run_len) && run_len < u32::MAX {
				run_len += 1;
			} else {
				self.runs.push(FillRun {
					start: run_start,
					len: run_len,
					zoom,
					template_id,
				});
				run_start = id;
				run_len = 1;
			}
		}
		self.runs.push(FillRun {
			start: run_start,
			len: run_len,
			zoom,
			template_id,
		});
	}
}

/// Global merged fill templates and sorted Hilbert runs ready for lockstep merging with sorted tile records.
#[derive(Default)]
pub struct FillIndex {
	pub templates: Vec<FillTemplate>,
	pub runs: Vec<FillRun>,
}

impl FillIndex {
	/// Merges per-thread collectors into one deduplicated template table and sorted run list.
	///
	/// Strictly adjacent runs (`prev.end() == next.start`) with matching `(zoom, template_id)` coalesce into one run.
	/// Overlapping runs never coalesce, preserving duplicate feature counts for downstream polygon merges.
	pub fn from_collectors(collectors: Vec<ThreadFillCollector>) -> Self {
		let mut templates: Vec<FillTemplate> = Vec::new();
		let mut template_index: HashMap<FillTemplate, u32> = HashMap::new();
		let total_runs: usize = collectors.iter().map(|c| c.runs.len()).sum();
		let mut runs: Vec<FillRun> = Vec::with_capacity(total_runs);

		for collector in collectors {
			let remap: Vec<u32> = collector
				.templates
				.into_iter()
				.map(|template| match template_index.get(&template) {
					Some(&id) => id,
					None => {
						let id = templates.len() as u32;
						template_index.insert(template.clone(), id);
						templates.push(template);
						id
					}
				})
				.collect();
			for mut run in collector.runs {
				run.template_id = remap[run.template_id as usize];
				runs.push(run);
			}
		}

		runs.sort_unstable_by_key(|run| (run.start, run.template_id, run.zoom, run.len));

		let mut coalesced: Vec<FillRun> = Vec::with_capacity(runs.len());
		for run in runs {
			if let Some(last) = coalesced.last_mut() {
				if last.zoom == run.zoom && last.template_id == run.template_id && last.end() == run.start {
					if let Some(combined) = last.len.checked_add(run.len) {
						last.len = combined;
						continue;
					}
				}
			}
			coalesced.push(run);
		}

		FillIndex {
			templates,
			runs: coalesced,
		}
	}

	pub fn total_filled_tiles(&self) -> u64 {
		self.runs.iter().map(|run| u64::from(run.len)).sum()
	}
}

/// One unit of work emitted by [`LockstepTiles`] in strictly ascending Hilbert tile-ID order.
pub enum TileWork {
	/// A contiguous run of tiles at a single `zoom` covered solely by `template_id`, with no sorter records and no
	/// overlapping fill runs.
	PureFillRun {
		start: u64,
		len: u32,
		zoom: u8,
		template_id: u32,
	},
	/// A single tile carrying sorter records, two or more overlapping fill templates, or both.
	Materialized(TileFeatures),
}

/// Merges sorted non-fill tiles from `sorter` with compressed [`FillRun`] intervals in ascending tile-ID order.
pub struct LockstepTiles<I> {
	sorter: I,
	next_sorter: Option<TileFeatures>,
	templates: Vec<FillTemplate>,
	runs: Vec<FillRun>,
	run_idx: usize,
	active: Vec<FillRun>,
	cursor: u64,
}

impl<I: Iterator<Item = io::Result<TileFeatures>>> LockstepTiles<I> {
	pub fn new(mut sorter: I, fills: FillIndex) -> io::Result<Self> {
		let next_sorter = sorter.next().transpose()?;
		Ok(LockstepTiles {
			sorter,
			next_sorter,
			templates: fills.templates,
			runs: fills.runs,
			run_idx: 0,
			active: Vec::new(),
			cursor: 0,
		})
	}

	pub fn template(&self, template_id: u32) -> &FillTemplate {
		&self.templates[template_id as usize]
	}

	fn take_sorter(&mut self) -> io::Result<TileFeatures> {
		let tile = self.next_sorter.take().expect("sorter tile must exist");
		self.next_sorter = self.sorter.next().transpose()?;
		Ok(tile)
	}

	/// Advances to the next pure fill run or materialized tile in ascending tile-ID order.
	pub fn next_work(&mut self) -> io::Result<Option<TileWork>> {
		self.active.retain(|run| run.end() > self.cursor);

		if self.active.is_empty() {
			let next_sort_id = self.next_sorter.as_ref().map(|tile| tile.tile_id);
			let next_run_start = self.runs.get(self.run_idx).map(|run| run.start);
			match (next_sort_id, next_run_start) {
				(None, None) => return Ok(None),
				(Some(sid), None) => {
					let tile = self.take_sorter()?;
					self.cursor = sid + 1;
					return Ok(Some(TileWork::Materialized(tile)));
				}
				(Some(sid), Some(rstart)) if sid < rstart => {
					let tile = self.take_sorter()?;
					self.cursor = sid + 1;
					return Ok(Some(TileWork::Materialized(tile)));
				}
				(_, Some(rstart)) => {
					self.cursor = rstart;
				}
			}
		}

		while let Some(&run) = self.runs.get(self.run_idx) {
			if run.start > self.cursor {
				break;
			}
			if run.end() > self.cursor {
				self.active.push(run);
			}
			self.run_idx += 1;
		}

		let sorter_matches = self
			.next_sorter
			.as_ref()
			.is_some_and(|tile| tile.tile_id == self.cursor);
		if self.active.len() == 1 && !sorter_matches {
			let run = self.active[0];
			let mut limit = run.end();
			if let Some(tile) = self.next_sorter.as_ref() {
				limit = limit.min(tile.tile_id);
			}
			if let Some(upcoming) = self.runs.get(self.run_idx) {
				limit = limit.min(upcoming.start);
			}
			let start = self.cursor;
			let len = (limit - start) as u32;
			self.cursor = limit;
			return Ok(Some(TileWork::PureFillRun {
				start,
				len,
				zoom: run.zoom,
				template_id: run.template_id,
			}));
		}

		let mut processed = 0u64;
		let mut entries = if sorter_matches {
			let tile = self.take_sorter()?;
			processed = tile.processed;
			tile.entries
		} else {
			Vec::with_capacity(self.active.len())
		};
		for run in &self.active {
			let tmpl = &self.templates[run.template_id as usize];
			let key = encode_key(self.cursor, tmpl.layer, tmpl.sort_key, false);
			entries.push((key, tmpl.record_bytes.clone()));
			processed += 1;
		}
		entries.sort();
		let tile_id = self.cursor;
		self.cursor += 1;
		Ok(Some(TileWork::Materialized(TileFeatures {
			tile_id,
			entries,
			processed,
		})))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn make_template(layer: u8, sort_key: i32, tag: u8) -> FillTemplate {
		FillTemplate {
			layer,
			sort_key,
			record_bytes: vec![tag],
		}
	}

	fn sorter_tile(tile_id: u64, layer: u8, sort_key: i32, tag: u8) -> io::Result<TileFeatures> {
		Ok(TileFeatures {
			tile_id,
			entries: vec![(encode_key(tile_id, layer, sort_key, false), vec![tag])],
			processed: 1,
		})
	}

	#[test]
	fn coalesces_adjacent_runs_but_preserves_overlapping_identical_runs() {
		let tmpl = make_template(0, 10, 1);
		let mut c1 = ThreadFillCollector::default();
		c1.templates.push(tmpl.clone());
		c1.runs.push(FillRun {
			start: 10,
			len: 5,
			zoom: 4,
			template_id: 0,
		});
		let mut c2 = ThreadFillCollector::default();
		c2.templates.push(tmpl);
		// Strictly adjacent to [10, 15) -> coalesces to [10, 20).
		c2.runs.push(FillRun {
			start: 15,
			len: 5,
			zoom: 4,
			template_id: 0,
		});
		// Overlaps [10, 20) at [18, 22) -> must NOT coalesce.
		c2.runs.push(FillRun {
			start: 18,
			len: 4,
			zoom: 4,
			template_id: 0,
		});

		let index = FillIndex::from_collectors(vec![c1, c2]);
		assert_eq!(index.templates.len(), 1);
		assert_eq!(index.runs.len(), 2);
		assert_eq!(
			index.runs[0],
			FillRun {
				start: 10,
				len: 10,
				zoom: 4,
				template_id: 0
			}
		);
		assert_eq!(
			index.runs[1],
			FillRun {
				start: 18,
				len: 4,
				zoom: 4,
				template_id: 0
			}
		);
	}

	#[test]
	fn lockstep_splits_pure_runs_around_sorter_collisions_and_overlaps() {
		let index = FillIndex {
			templates: vec![make_template(0, 1, 10), make_template(1, 2, 20)],
			runs: vec![
				FillRun {
					start: 100,
					len: 20,
					zoom: 5,
					template_id: 0,
				},
				FillRun {
					start: 115,
					len: 10,
					zoom: 5,
					template_id: 1,
				},
			],
		};
		let sorter = vec![
			sorter_tile(50, 0, 0, 99),
			sorter_tile(105, 0, 0, 98),
			sorter_tile(116, 0, 0, 97),
			sorter_tile(200, 0, 0, 96),
		]
		.into_iter();

		let mut stream = LockstepTiles::new(sorter, index).unwrap();
		let mut items = Vec::new();
		while let Some(work) = stream.next_work().unwrap() {
			items.push(work);
		}

		// Expected sequence:
		// 50: Materialized(1 entry)
		// 100..105: PureFillRun(len 5, t0)
		// 105: Materialized(sorter + t0)
		// 106..115: PureFillRun(len 9, t0)
		// 115: Materialized(t0 + t1)
		// 116: Materialized(sorter + t0 + t1)
		// 117, 118, 119: Materialized(t0 + t1)
		// 120..125: PureFillRun(len 5, t1)
		// 200: Materialized(1 entry)
		assert_eq!(items.len(), 11);
		assert!(matches!(&items[0], TileWork::Materialized(t) if t.tile_id == 50 && t.entries.len() == 1));
		assert!(matches!(
			items[1],
			TileWork::PureFillRun {
				start: 100,
				len: 5,
				template_id: 0,
				..
			}
		));
		assert!(matches!(&items[2], TileWork::Materialized(t) if t.tile_id == 105 && t.entries.len() == 2));
		assert!(matches!(
			items[3],
			TileWork::PureFillRun {
				start: 106,
				len: 9,
				template_id: 0,
				..
			}
		));
		assert!(matches!(&items[4], TileWork::Materialized(t) if t.tile_id == 115 && t.entries.len() == 2));
		assert!(matches!(&items[5], TileWork::Materialized(t) if t.tile_id == 116 && t.entries.len() == 3));
		assert!(matches!(&items[6], TileWork::Materialized(t) if t.tile_id == 117 && t.entries.len() == 2));
		assert!(matches!(&items[7], TileWork::Materialized(t) if t.tile_id == 118 && t.entries.len() == 2));
		assert!(matches!(&items[8], TileWork::Materialized(t) if t.tile_id == 119 && t.entries.len() == 2));
		assert!(matches!(
			items[9],
			TileWork::PureFillRun {
				start: 120,
				len: 5,
				template_id: 1,
				..
			}
		));
		assert!(matches!(&items[10], TileWork::Materialized(t) if t.tile_id == 200 && t.entries.len() == 1));
	}
}
