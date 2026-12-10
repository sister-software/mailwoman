// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from Arnis `src/climate.rs` at commit d8e8b662 (github.com/louis-e/arnis, Apache-2.0): the `Climate`
// classes, lazy per-tile decoding of the 0.1 degree Koppen-Geiger grid (Beck et al. 2023, CC BY 4.0), and the fold
// from Koppen-Geiger classes.

//! The climate axis of the style decisions: arid classes damp pitched roofs and favor light walls, boreal classes
//! add timber. Temperate leaves decisions unchanged.

use std::sync::{LazyLock, OnceLock};

use crate::geo_grid::TiledGrid;

static KOPPEN_BYTES: &[u8] = include_bytes!("../../../../structures/data/facade/koppen.grid");
static KOPPEN_GRID: LazyLock<Option<TiledGrid>> = LazyLock::new(|| TiledGrid::parse(KOPPEN_BYTES));
type KoppenTile = OnceLock<Option<Box<[u8]>>>;
static KOPPEN_TILES: LazyLock<Vec<KoppenTile>> = LazyLock::new(|| {
	let tiles = KOPPEN_GRID.as_ref().map_or(0, TiledGrid::tile_count);
	(0..tiles).map(|_| OnceLock::new()).collect()
});

/// Returns the raw Beck et al. 2023 Koppen-Geiger class (`1..=30`, or `0` for ocean/nodata) at `(lat, lon)` degrees.
pub fn koppen_class(lat: f64, lon: f64) -> u8 {
	let Some(grid) = KOPPEN_GRID.as_ref() else {
		return 0;
	};
	let (col, row) = grid.position(lat, lon);
	let cell = grid.cell(col, row);
	let Some(slot) = KOPPEN_TILES.get(grid.tile_of(cell)) else {
		return 0;
	};
	let tile = slot.get_or_init(|| grid.decode(grid.tile_of(cell)).map(Vec::into_boxed_slice));
	tile.as_deref()
		.map_or(0, |t| grid.value(t, grid.index_in_tile(cell)) as u8)
}

/// The ten climate groups the style decisions distinguish.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Climate {
	/// C*, humid-continental D*, tropical rainforest, and ocean or no data.
	Temperate,
	TropicalSavanna,
	HotDesert,
	HotSteppe,
	ColdDesert,
	ColdSteppe,
	DryContinental,
	Boreal,
	Tundra,
	IceCap,
}

impl Climate {
	/// Deserts, steppes and dry-summer continental climates.
	pub fn is_dry(self) -> bool {
		matches!(
			self,
			Climate::HotDesert
				| Climate::ColdDesert
				| Climate::HotSteppe
				| Climate::ColdSteppe
				| Climate::DryContinental
		)
	}

	/// The group of a Koppen-Geiger class, numbered 1 to 30 as Beck et al. 2023 number them; 0 is ocean or no data.
	pub fn from_class(c: u8) -> Climate {
		match c {
			3 => Climate::TropicalSavanna,
			4 => Climate::HotDesert,
			5 => Climate::ColdDesert,
			6 => Climate::HotSteppe,
			7 => Climate::ColdSteppe,
			17 | 18 => Climate::DryContinental,
			19 | 20 | 23 | 24 | 27 | 28 => Climate::Boreal,
			29 => Climate::Tundra,
			30 => Climate::IceCap,
			_ => Climate::Temperate,
		}
	}

	/// Samples the bundled 0.1 degree Koppen-Geiger grid at `(lat, lon)` degrees.
	pub fn at(lat: f64, lon: f64) -> Climate {
		Climate::from_class(koppen_class(lat, lon))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn classes_fold_into_groups() {
		assert_eq!(Climate::from_class(4), Climate::HotDesert);
		assert_eq!(Climate::from_class(7), Climate::ColdSteppe);
		assert_eq!(Climate::from_class(30), Climate::IceCap);
		assert_eq!(Climate::from_class(15), Climate::Temperate);
		assert_eq!(Climate::from_class(21), Climate::Temperate);
		assert_eq!(Climate::from_class(18), Climate::DryContinental);
	}

	#[test]
	fn bundled_koppen_grid_classifies_global_cities_and_ocean() {
		assert_eq!(Climate::at(33.45, -112.07), Climate::HotDesert); // Phoenix
		assert_eq!(Climate::at(24.71, 46.67), Climate::HotDesert); // Riyadh
		assert_eq!(Climate::at(51.51, -0.13), Climate::Temperate); // London
		assert_eq!(Climate::at(35.68, 139.77), Climate::Temperate); // Tokyo
		assert_eq!(Climate::at(37.98, 23.73), Climate::Temperate); // Athens (Csa -> Temperate)
		assert_eq!(Climate::at(-12.46, 130.84), Climate::TropicalSavanna); // Darwin
		assert_eq!(Climate::at(66.50, 25.72), Climate::Boreal); // Rovaniemi (Dfc)
		assert_eq!(Climate::at(62.03, 129.73), Climate::Boreal); // Yakutsk (Dfd)
		assert_eq!(Climate::at(72.58, -38.46), Climate::IceCap); // Greenland Ice Sheet (EF)
		assert_eq!(Climate::at(30.0, -40.0), Climate::Temperate); // Mid-Atlantic Ocean (class 0)
		assert_eq!(koppen_class(30.0, -40.0), 0);
		assert!(Climate::at(33.45, -112.07).is_dry());
		assert!(!Climate::at(51.51, -0.13).is_dry());
	}
}
