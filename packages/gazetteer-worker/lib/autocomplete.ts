// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Prefix autocomplete over the byte-range `candidate.db` table.
 *
 *   Each request runs one B-tree range probe on `name_key` using the same
 *   normalization as `WOFCandidateTableLookup` and the Gazette explorer,
 *   returning prominent places without downloading FST binaries.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import {
	AUTOCOMPLETE_DEFAULT_LIMIT,
	AUTOCOMPLETE_MAX_LIMIT,
	type AutocompleteSuggestion,
} from "@mailwoman/resolver-wof-wasm/remote/autocomplete"

/**
 * Maximum candidate rows read per prefix range probe, bounded to a couple of 64 KiB chunks.
 */
const PREFIX_SCAN_LIMIT = 200

interface AutocompleteRow {
	name_key: string
	spr_id: number
	name: string
	country_id: number
	placetype_id: number
	neg_rank: number
	latitude: number
	longitude: number
}

interface AutocompleteCodes {
	countries: Map<number, string>
	placetypes: Map<number, string>
}

/**
 * Clamps a caller-provided limit into `[1, AUTOCOMPLETE_MAX_LIMIT]`.
 */
export function clampAutocompleteLimit(limit: number | undefined): number {
	if (typeof limit !== "number" || !Number.isFinite(limit)) return AUTOCOMPLETE_DEFAULT_LIMIT

	return Math.min(AUTOCOMPLETE_MAX_LIMIT, Math.max(1, Math.trunc(limit)))
}

/**
 * Answers prefix autocomplete queries from `candidate.db` over range reads.
 */
export class CandidateAutocompleteLookup {
	readonly #database: RangeDatabase

	readonly #codes = memoizeResettable(async (): Promise<AutocompleteCodes> => {
		const [countries, placetypes] = await Promise.all([
			this.#database.query<{ id: number; code: string }>("SELECT id, code FROM country_codes"),
			this.#database.query<{ id: number; placetype: string }>("SELECT id, placetype FROM placetype_codes"),
		])

		return {
			countries: new Map(countries.map((row) => [row.id, row.code.toUpperCase()])),
			placetypes: new Map(placetypes.map((row) => [row.id, row.placetype])),
		}
	})

	constructor(database: RangeDatabase) {
		this.#database = database
	}

	async suggest(query: string, limit = AUTOCOMPLETE_DEFAULT_LIMIT): Promise<AutocompleteSuggestion[]> {
		const key = normalizeLocalityForKey(query.trim())

		if (!key) return []

		const cappedLimit = clampAutocompleteLimit(limit)

		const [codes, rows] = await Promise.all([
			this.#codes(),
			this.#database.query<AutocompleteRow>(
				"SELECT name_key, spr_id, name, country_id, placetype_id, neg_rank, latitude, longitude " +
					"FROM candidate WHERE name_key >= ? AND name_key < ? ORDER BY name_key ASC, neg_rank ASC LIMIT ?",
				[key, `${key}\uFFFD`, PREFIX_SCAN_LIMIT]
			),
		])

		// Keep the strongest row per normalized `name_key`, then deduplicate by `spr_id`
		// so an alternate spelling of the same place doesn't consume a second slot.
		const bestByKey = new Map<string, AutocompleteRow>()

		for (const row of rows) {
			const existing = bestByKey.get(row.name_key)

			if (!existing || row.neg_rank < existing.neg_rank) {
				bestByKey.set(row.name_key, row)
			}
		}

		const ranked = [...bestByKey.values()].toSorted((a, b) => {
			const aExact = a.name_key === key ? 0 : 1
			const bExact = b.name_key === key ? 0 : 1

			if (aExact !== bExact) return aExact - bExact

			if (a.neg_rank !== b.neg_rank) return a.neg_rank - b.neg_rank

			return a.name_key.localeCompare(b.name_key)
		})

		const seenPlaceIDs = new Set<number>()
		const suggestions: AutocompleteSuggestion[] = []

		for (const row of ranked) {
			const id = Number(row.spr_id)

			if (seenPlaceIDs.has(id)) continue
			seenPlaceIDs.add(id)

			const name = String(row.name ?? "")
			const country = codes.countries.get(Number(row.country_id))
			const placetype = codes.placetypes.get(Number(row.placetype_id)) ?? ""

			suggestions.push({
				id,
				value: name,
				...(country ? { label: `${name}, ${country}`, country } : {}),
				placetype,
				lat: Number(row.latitude),
				lon: Number(row.longitude),
			})

			if (suggestions.length >= cappedLimit) break
		}

		return suggestions
	}
}
