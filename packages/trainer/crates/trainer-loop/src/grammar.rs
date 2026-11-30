// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Structural grammar-family partition of `address_systems.json` (`packages/trainer/data/grammar_families.json`).
//!
//! Maps each `address_system_id` (`0..58`) to its structural grammar archetype id (`0..10`), or [`IGNORE_INDEX`] when
//! the row has no known address system.

use crate::{fail, Result};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;
use trainer_model::encoder::IGNORE_INDEX;

#[derive(Deserialize)]
struct FamilyEntry {
	id: i64,
	key: String,
	systems: Vec<i64>,
}

#[derive(Deserialize)]
struct GrammarTable {
	version: u32,
	families: Vec<FamilyEntry>,
}

/// The loaded grammar-family partition table.
#[derive(Clone, Debug)]
pub struct GrammarFamilies {
	pub count: i64,
	pub keys: Vec<String>,
	system_to_family: HashMap<i64, i64>,
}

impl GrammarFamilies {
	pub fn load(path: &Path) -> Result<Self> {
		let text = std::fs::read_to_string(path).map_err(|e| fail!("{}: {e}", path.display()))?;
		let table: GrammarTable = serde_json::from_str(&text).map_err(|e| fail!("{}: {e}", path.display()))?;
		if table.version != 1 {
			return Err(fail!(
				"{}: grammar_families version {}, expected 1",
				path.display(),
				table.version
			));
		}
		if table.families.is_empty() {
			return Err(fail!("{}: families is empty", path.display()));
		}
		let mut keys = vec![String::new(); table.families.len()];
		let mut seen_ids = vec![false; table.families.len()];
		let mut system_to_family = HashMap::new();
		for entry in table.families {
			let idx = usize::try_from(entry.id)
				.ok()
				.filter(|&i| i < keys.len())
				.ok_or_else(|| {
					fail!(
						"{}: family id {} is outside 0..{}",
						path.display(),
						entry.id,
						keys.len()
					)
				})?;
			if seen_ids[idx] {
				return Err(fail!("{}: duplicate family id {}", path.display(), entry.id));
			}
			seen_ids[idx] = true;
			keys[idx] = entry.key;
			for sys in entry.systems {
				if let Some(prev) = system_to_family.insert(sys, entry.id) {
					return Err(fail!(
						"{}: address system {sys} assigned to both family {prev} and {}",
						path.display(),
						entry.id
					));
				}
			}
		}
		Ok(Self {
			count: keys.len() as i64,
			keys,
			system_to_family,
		})
	}

	/// Maps an `address_system_id` to its grammar family id (`0..count`), or [`IGNORE_INDEX`] when unknown.
	pub fn family_of(&self, address_system_id: i64) -> i64 {
		if address_system_id == IGNORE_INDEX {
			return IGNORE_INDEX;
		}
		self.system_to_family
			.get(&address_system_id)
			.copied()
			.unwrap_or(IGNORE_INDEX)
	}

	/// Dense lookup table of length `num_address_systems`, mapping each system id `s` to its family id (or `count` for
	/// `no_hint` if unmapped).
	pub fn system_to_family_table(&self, num_address_systems: i64) -> Vec<i64> {
		(0..num_address_systems)
			.map(|s| self.system_to_family.get(&s).copied().unwrap_or(self.count))
			.collect()
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::config::DataFiles;

	#[test]
	fn loads_repository_grammar_families_partition() {
		let files = DataFiles::discover();
		let gf = GrammarFamilies::load(&files.grammar_families).unwrap();
		assert_eq!(gf.count, 10);
		assert_eq!(gf.keys[0], "top_down_admin");
		assert_eq!(gf.family_of(IGNORE_INDEX), IGNORE_INDEX);
		for sys in 0..58 {
			let fam = gf.family_of(sys);
			assert!((0..10).contains(&fam), "system {sys} mapped to {fam}");
		}
		let table = gf.system_to_family_table(58);
		assert_eq!(table.len(), 58);
		assert!(table.iter().all(|&f| (0..10).contains(&f)));
	}
}
