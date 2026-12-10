// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// Ported from Arnis `src/geo_grid.rs` at commit d8e8b662 (github.com/louis-e/arnis, Apache-2.0).

//! Reader for ZSTD-tiled geographic grids in the `AGRD` v1 container format.

const HEADER_BYTES: usize = 24;

/// A tiled geographic raster stored as ZSTD-compressed square tiles row-major from the north-west corner.
pub struct TiledGrid {
	data: &'static [u8],
	cell_bytes: usize,
	tile: usize,
	cols: usize,
	rows: usize,
	cell_deg: f64,
	frames_at: usize,
}

impl TiledGrid {
	/// Parses an `AGRD` v1 grid buffer, returning `None` if the header or frame table is malformed.
	pub fn parse(data: &'static [u8]) -> Option<Self> {
		if data.len() < HEADER_BYTES || &data[..4] != b"AGRD" || data[4] != 1 {
			return None;
		}
		let u16_at = |i: usize| u16::from_le_bytes([data[i], data[i + 1]]) as usize;
		let u32_at = |i: usize| u32::from_le_bytes(data[i..i + 4].try_into().unwrap()) as usize;
		let cell_bytes = data[5] as usize;
		let tile = u16_at(6);
		let (cols, rows) = (u32_at(8), u32_at(12));
		let cell_deg = f64::from_le_bytes(data[16..24].try_into().unwrap());
		if !matches!(cell_bytes, 1 | 2) || tile == 0 || cols % tile != 0 || rows % tile != 0 {
			return None;
		}
		let grid = Self {
			data,
			cell_bytes,
			tile,
			cols,
			rows,
			cell_deg,
			frames_at: HEADER_BYTES + 4 * ((cols / tile) * (rows / tile) + 1),
		};
		if grid.frames_at > data.len() {
			return None;
		}
		let last = grid.offset(grid.tile_count());
		(grid.frames_at + last == data.len()).then_some(grid)
	}

	pub fn tile_count(&self) -> usize {
		(self.cols / self.tile) * (self.rows / self.tile)
	}

	fn offset(&self, index: usize) -> usize {
		let at = HEADER_BYTES + 4 * index;
		u32::from_le_bytes(self.data[at..at + 4].try_into().unwrap()) as usize
	}

	/// Fractional `(col, row)` from the north-west corner (`-180°, +90°`).
	pub fn position(&self, lat: f64, lon: f64) -> (f64, f64) {
		((lon + 180.0) / self.cell_deg, (90.0 - lat) / self.cell_deg)
	}

	/// Integer `(col, row)` cell coordinates; longitude wraps across +/-180 degrees and latitude clamps to the poles.
	pub fn cell(&self, col: f64, row: f64) -> (usize, usize) {
		let c = (col.floor() as i64).rem_euclid(self.cols as i64) as usize;
		let r = (row.floor() as i64).clamp(0, self.rows as i64 - 1) as usize;
		(c, r)
	}

	pub fn tile_of(&self, (col, row): (usize, usize)) -> usize {
		(row / self.tile) * (self.cols / self.tile) + col / self.tile
	}

	pub fn index_in_tile(&self, (col, row): (usize, usize)) -> usize {
		(row % self.tile) * self.tile + col % self.tile
	}

	/// Decompresses one tile's cells in little-endian layout, returning `None` for an all-zero (ocean/nodata) tile.
	pub fn decode(&self, tile: usize) -> Option<Vec<u8>> {
		let (start, end) = (self.offset(tile), self.offset(tile + 1));
		if start == end {
			return None;
		}
		let frame = &self.data[self.frames_at + start..self.frames_at + end];
		let cap = self.tile * self.tile * self.cell_bytes;
		zstd::bulk::decompress(frame, cap).ok().filter(|v| v.len() == cap)
	}

	/// Reads the unsigned cell value at `index` inside a decoded tile buffer.
	pub fn value(&self, tile: &[u8], index: usize) -> u16 {
		match self.cell_bytes {
			1 => u16::from(tile[index]),
			_ => u16::from_le_bytes([tile[2 * index], tile[2 * index + 1]]),
		}
	}
}
