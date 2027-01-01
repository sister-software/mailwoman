// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The shared ancestor-lineage walk over the WOF `ancestors` table: one place's
 *   containment chain joined with `spr` for canonical names and centroids,
 *   ordered nearest-first with the deepest placetype first and the country last.
 *
 *   The reverse geocoder and other admin-DB readers share this walk.
 *   Placetype specificity lives here in `PLACETYPE_DEPTH`, a single TypeScript map that extends
 *   below `localadmin` so locality, borough, neighborhood and microhood rank correctly.
 *
 *   Forward resolution rarely sees those as ancestor placetypes, while reverse geocoding always does.
 */

import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import { placetypeDepth } from "#ancestry/depth"

export { PLACETYPE_DEPTH, placetypeDepth } from "#ancestry/depth"

/**
 * One ancestor row, enriched with the `spr` columns both consumers need.
 */
export interface AncestorPlaceRow {
	id: number
	placetype: string
	name: string
	country: string
	lat: number
	lon: number
}

/**
 * The ancestor lineage of `id`, self excluded, nearest-first.
 *
 * @returns `[]` when the place has no recorded ancestry.
 * Not memoized here.
 */
export function ancestorLineage<DB>(db: DatabaseClient<DB>, id: number, schemaName = "main"): AncestorPlaceRow[] {
	const rows = allRows<AncestorPlaceRow>(
		db.prepare(
			`SELECT a.ancestor_id AS id, a.ancestor_placetype AS placetype, s.name AS name,
				s.country AS country, s.latitude AS lat, s.longitude AS lon
			FROM ${schemaName}.ancestors a JOIN ${schemaName}.spr s ON s.id = a.ancestor_id
			WHERE a.id = ? AND a.ancestor_id != a.id`
		),
		id
	)

	rows.sort((a, b) => placetypeDepth(b.placetype) - placetypeDepth(a.placetype) || a.id - b.id)

	return rows
}

export * from "#ancestry/backfill"
