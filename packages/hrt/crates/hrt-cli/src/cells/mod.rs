// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Single-pass Hilbert cell extraction (`hrt extract-cells`) and incremental, input-cached per-cell map tile builds
//! (`hrt build-cells`).

mod build;
mod extract;
mod format;
mod manifest;

pub use build::build_cells;
pub use extract::extract_cells;

/// Default coarse Hilbert partition zoom (~600 km equatorial cells; ~1,200–1,500 non-empty land cells globally).
pub const DEFAULT_CELL_ZOOM: u8 = 6;
