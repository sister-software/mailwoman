// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Deterministic Who's On First id lookup by Wikidata QID, plus per-layer join coverage counters.

use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::Path;
use std::sync::Mutex;

use crate::layers::places::WikidataConfigs;

/// Parses a Wikidata QID (`"Q408"` or `"q408"`) into its numeric id (`408`).
pub fn parse_qid(raw: &str) -> Option<u32> {
	let trimmed = raw.trim();
	let digits = trimmed.strip_prefix('Q').or_else(|| trimmed.strip_prefix('q'))?;
	if digits.is_empty() {
		return None;
	}
	digits.parse::<u32>().ok().filter(|&id| id > 0)
}

/// Compact map from Wikidata numeric QID (`Q<n>` -> `u32`) to positive Who's On First `id`.
#[derive(Clone, Debug, Default)]
pub struct WofLookup {
	by_qid: HashMap<u32, i64>,
}

impl WofLookup {
	/// Reads a CSV with a header row and at least `wikidata,wof_id` in columns 0 and 1.
	pub fn from_csv(text: &str) -> io::Result<Self> {
		let mut by_qid = HashMap::new();
		for line in text.lines().skip(1) {
			let trimmed = line.trim();
			if trimmed.is_empty() {
				continue;
			}
			let mut columns = trimmed.split(',');
			let Some(raw_qid) = columns.next() else {
				continue;
			};
			let Some(raw_wof) = columns.next() else {
				return Err(io::Error::other(format!("wof-wikidata.csv row {line:?} lacks wof_id")));
			};
			let Some(qid) = parse_qid(raw_qid) else {
				continue;
			};
			let wof_id = raw_wof
				.trim()
				.parse::<i64>()
				.ok()
				.filter(|&id| id > 0)
				.ok_or_else(|| io::Error::other(format!("wof-wikidata.csv row {line:?} has invalid wof_id")))?;
			by_qid.insert(qid, wof_id);
		}
		Ok(Self { by_qid })
	}

	pub fn from_path(path: &Path) -> io::Result<Self> {
		Self::from_csv(&std::fs::read_to_string(path)?)
	}

	/// Seeds entries from any `wof_id` column present in `places.csv` without overwriting existing entries.
	pub fn extend_from_places(&mut self, places: &WikidataConfigs) {
		for (wikidata, wof_id) in places.wof_entries() {
			if let Some(qid) = parse_qid(wikidata) {
				self.by_qid.entry(qid).or_insert(wof_id);
			}
		}
	}

	pub fn get(&self, wikidata: &str) -> Option<i64> {
		self.by_qid.get(&parse_qid(wikidata)?).copied()
	}

	pub fn len(&self) -> usize {
		self.by_qid.len()
	}

	pub fn is_empty(&self) -> bool {
		self.by_qid.is_empty()
	}
}

type WofJoinCountMap = BTreeMap<(&'static str, String), (u64, u64)>;

/// Thread-safe join coverage counters keyed by `(layer, kind)`.
#[derive(Debug, Default)]
pub struct WofJoinStats {
	counts: Mutex<WofJoinCountMap>,
}

impl WofJoinStats {
	pub fn record(&self, layer: &'static str, kind: &str, matched: bool) {
		let mut guard = self.counts.lock().unwrap();
		let entry = guard.entry((layer, kind.to_owned())).or_insert((0, 0));
		if matched {
			entry.0 += 1;
		} else {
			entry.1 += 1;
		}
	}

	/// Returns `(layer, kind, matched, unmatched)` rows in deterministic order.
	pub fn snapshot(&self) -> Vec<(&'static str, String, u64, u64)> {
		self.counts
			.lock()
			.unwrap()
			.iter()
			.map(|((layer, kind), &(matched, unmatched))| (*layer, kind.clone(), matched, unmatched))
			.collect()
	}

	pub fn is_empty(&self) -> bool {
		self.counts.lock().unwrap().is_empty()
	}

	/// Formats a concise per-layer, per-placetype coverage summary.
	pub fn format_report(&self) -> String {
		let rows = self.snapshot();
		if rows.is_empty() {
			return String::new();
		}
		let mut lines = Vec::with_capacity(rows.len() + 1);
		let mut total_matched = 0u64;
		let mut total_unmatched = 0u64;
		for (layer, kind, matched, unmatched) in rows {
			total_matched += matched;
			total_unmatched += unmatched;
			let total = matched + unmatched;
			let pct = if total > 0 {
				(matched as f64 / total as f64) * 100.0
			} else {
				0.0
			};
			lines.push(format!(
				"wof:id {layer}/{kind}: {matched}/{total} ({pct:.1}%, {unmatched} unmatched)"
			));
		}
		let grand_total = total_matched + total_unmatched;
		let grand_pct = if grand_total > 0 {
			(total_matched as f64 / grand_total as f64) * 100.0
		} else {
			0.0
		};
		lines.push(format!(
			"wof:id total: {total_matched}/{grand_total} ({grand_pct:.1}%, {total_unmatched} unmatched)"
		));
		lines.join("\n")
	}
}

/// Borrowed lookup and optional coverage tracker passed into layer processors.
#[derive(Clone, Copy)]
pub struct WofContext<'a> {
	pub lookup: &'a WofLookup,
	pub stats: Option<&'a WofJoinStats>,
}

impl<'a> WofContext<'a> {
	pub fn new(lookup: &'a WofLookup, stats: Option<&'a WofJoinStats>) -> Self {
		Self { lookup, stats }
	}

	pub fn record(&self, layer: &'static str, kind: &str, matched: bool) {
		if let Some(stats) = self.stats {
			stats.record(layer, kind, matched);
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parses_qids_and_concordance_csv() {
		assert_eq!(parse_qid("Q408"), Some(408));
		assert_eq!(parse_qid(" q1490 "), Some(1490));
		assert_eq!(parse_qid("Q0"), None);
		assert_eq!(parse_qid("408"), None);

		let lookup =
			WofLookup::from_csv("wikidata,wof_id,placetype\nQ84,101750367,locality\nQ145,85633159,country\n").unwrap();
		assert_eq!(lookup.len(), 2);
		assert_eq!(lookup.get("Q84"), Some(101_750_367));
		assert_eq!(lookup.get("q145"), Some(85_633_159));
		assert_eq!(lookup.get("Q999"), None);
	}

	#[test]
	fn stats_aggregate_per_layer_and_kind() {
		let stats = WofJoinStats::default();
		stats.record("places", "locality", true);
		stats.record("places", "locality", false);
		stats.record("boundaries", "country", true);

		assert_eq!(
			stats.snapshot(),
			vec![
				("boundaries", "country".to_string(), 1, 0),
				("places", "locality".to_string(), 1, 1),
			]
		);
		let report = stats.format_report();
		assert!(report.contains("wof:id places/locality: 1/2 (50.0%, 1 unmatched)"));
		assert!(report.contains("wof:id total: 2/3 (66.7%, 1 unmatched)"));
	}
}
