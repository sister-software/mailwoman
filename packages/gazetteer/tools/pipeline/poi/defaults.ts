// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The POI build's tunable defaults, kept import-free so command specifications can
 *   interpolate them without loading DuckDB, the H3 library, or the resolver schema layer.
 */

/**
 * Default for `--min-rows`.
 *
 * This value keeps the table to real chains rather than one-off name collisions.
 */
export const DEFAULT_MIN_ROWS = 25

/**
 * `--dominance` default, the fraction of a QID's total rows its modal name must cover to qualify.
 *
 * Below it the QID is dropped as systematically mistagged rather than demoted
 * like a sub-noise-floor variant.
 */
export const DEFAULT_DOMINANCE = 0.5
