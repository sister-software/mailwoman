// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `@mailwoman/un-locode-lookup` — place → UN/locode (unece Code for Trade and Transport Locations).
 *
 *   Two ways in: by country + place name (exact, diacritic-folded), or by nearest
 *   coordinate (for the ~⅓ of entries that have one).
 *   Backed by a `node:sqlite` table built from the unece code list.
 *   An `@mailwoman/annotations` `Annotator`.
 */

import type { AnnotationSet, Annotator } from "@mailwoman/annotations"
import { bboxAround } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { SQLiteLookup, type SQLiteLookupOptions } from "@mailwoman/sqlite/lookup"

import type { UNLocodeDatabase } from "#schema"

/**
 * Fold a place name to its match key: strip diacritics, lowercase, collapse whitespace.
 */
export function foldName(name: string): string {
	return name.normalize("NFD").replaceAll(/[̀-ͯ]/g, "").toLowerCase().trim().replaceAll(/\s+/g, " ")
}

/**
 * Parse a UN/locode coordinate (`"4923N 01522E"`) to decimal degrees, or null if absent/malformed.
 */
export function parseUNLocodeCoords(raw: string): { lat: number; lon: number } | null {
	const m = raw.trim().match(/^(\d{2})(\d{2})([NS])\s+(\d{3})(\d{2})([EW])$/)

	if (!m) return null
	const lat = (Number(m[1]) + Number(m[2]) / 60) * (m[3] === "S" ? -1 : 1)
	const lon = (Number(m[4]) + Number(m[5]) / 60) * (m[6] === "W" ? -1 : 1)

	return { lat, lon }
}

/**
 * Where a {@link UNLocodeLookup} reads from.
 */
export type UNLocodeLookupOptions = SQLiteLookupOptions<UNLocodeDatabase>

/**
 * A UN/locode lookup over a built `node:sqlite` table.
 */
export class UNLocodeLookup extends SQLiteLookup<UNLocodeDatabase> {
	#byName: ReturnType<DatabaseClient["prepare"]>
	#byBox: ReturnType<DatabaseClient["prepare"]>
	#columns: ReadonlySet<string>

	constructor(opts: UNLocodeLookupOptions) {
		super(opts)

		const info = this.database.prepare("PRAGMA table_info(un_locode)").all() as Array<{ name: string }>
		this.#columns = new Set(info.map((col) => col.name))

		this.#byName = this.database.prepare(
			"SELECT country, location FROM un_locode WHERE country = ? AND nameNorm = ? LIMIT 1"
		)

		this.#byBox = this.database.prepare(
			"SELECT location, country, lat, lon FROM un_locode WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?"
		)
	}

	/**
	 * Returns `true` when the opened `un-locode.db` table includes `column`.
	 */
	hasColumn(column: string): boolean {
		return this.#columns.has(column)
	}

	/**
	 * The UN/locode (`"US NYC"`) for a country + place name, or null.
	 */
	byName(country: string, name: string): string | null {
		const row = this.#byName.get(country.toUpperCase(), foldName(name)) as
			| { country: string; location: string }
			| undefined

		return row ? `${row.country} ${row.location}` : null
	}

	/**
	 * The nearest coordinate-containing UN/locode within `maxKm`, or null.
	 */
	nearest(lat: number, lon: number, maxKm = 25): string | null {
		const { minLat, maxLat, minLon, maxLon } = bboxAround(lat, lon, maxKm)

		const rows = this.#byBox.all(minLat, maxLat, minLon, maxLon) as Array<{
			location: string
			country: string
			lat: number
			lon: number
		}>

		let best: { code: string; km: number } | null = null

		for (const r of rows) {
			const km = haversine(lat, lon, r.lat, r.lon)

			if (km <= maxKm && (!best || km < best.km)) {
				best = { code: `${r.country} ${r.location}`, km }
			}
		}

		return best?.code ?? null
	}
}

/**
 * Build an `Annotator` filling `AnnotationSet.unLocode`.
 *
 * Prefers a country + place-name match (when the resolver supplies them via `countryCode` / `placeName`),
 * and falls back to the nearest coordinate.
 */
export function makeUNLocodeAnnotator(lookup: UNLocodeLookup, opts: { maxKm?: number } = {}): Annotator {
	return ({ lat, lon, countryCode, placeName }): Partial<AnnotationSet> => {
		const byName = countryCode && placeName ? lookup.byName(countryCode, placeName) : null
		const code = byName ?? lookup.nearest(lat, lon, opts.maxKm)

		return code ? { unLocode: code } : {}
	}
}
