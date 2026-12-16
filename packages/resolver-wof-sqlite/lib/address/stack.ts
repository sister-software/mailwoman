// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Counts the distinct addresses one source places at one point.
 */

/**
 * Lists every stacked point of an `address` table by source and 1e-5 degree point.
 *
 * Counts distinct street-and-number pairs `n` per source point where `n` exceeds `minimum`.
 * Excludes rows with `NULL` coordinates so missing coordinates never form a stack.
 *
 * Selects `source_id`, `la`, `lo`, and `n` for layer builds and register audits.
 */
export function addressPointStacksSQL(minimum: number): string {
	return `SELECT source_id, round(lat, 5) AS la, round(lon, 5) AS lo, count(DISTINCT street_raw || '|' || number) AS n
		FROM address
		WHERE lat IS NOT NULL AND lon IS NOT NULL
		GROUP BY 1, 2, 3 HAVING n > ${Math.trunc(minimum)}`
}
