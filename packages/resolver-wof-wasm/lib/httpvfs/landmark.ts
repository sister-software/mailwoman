// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LandmarkHit, LandmarkLookup } from "@mailwoman/core/resolver"
import {
	LANDMARK_BY_NAME_SQL,
	LANDMARK_BY_PREFIX_SQL,
	LANDMARK_PREFIX_SCAN_LIMIT,
	landmarkHitsFromRows,
	landmarkNameKey,
	type LandmarkNameTable,
	rankLandmarkPrefixRows,
} from "@mailwoman/resolver-wof-sqlite/landmark/rows"

import type { RangeDatabase } from "#httpvfs/database"

/**
 * Reads a sealed landmark database over range requests, as a Worker reads it from R2.
 *
 * `limit` bounds the rows one name reads, because OpenStreetMap holds thousands
 * of rows under its commonest names.
 */
export class RangeLandmarkLookup implements LandmarkLookup {
	readonly #database: RangeDatabase

	readonly #limit: number

	constructor(database: RangeDatabase, limit: number) {
		this.#database = database
		this.#limit = limit
	}

	async find(name: string): Promise<LandmarkHit[]> {
		const rows = await this.#database.query<LandmarkNameTable>(`${LANDMARK_BY_NAME_SQL} LIMIT ?`, [
			landmarkNameKey(name),
			this.#limit,
		])

		return landmarkHitsFromRows(rows, name)
	}

	/**
	 * Prefix search over `landmark_name` for autocomplete (`"Eiffel"` -> Eiffel Tower),
	 * deduplicated by `qid` and ranked by primary flag, sitelinks, and importance.
	 */
	async findPrefixes(prefix: string, limit = 8): Promise<LandmarkHit[]> {
		const key = landmarkNameKey(prefix)

		if (!key || key.length < 2) return []

		const rows = await this.#database.query<LandmarkNameTable>(LANDMARK_BY_PREFIX_SQL, [
			key,
			`${key}\uFFFD`,
			LANDMARK_PREFIX_SCAN_LIMIT,
		])

		return rankLandmarkPrefixRows(rows, prefix, limit)
	}
}
