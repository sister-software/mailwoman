// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Bounded name lookup over `poi-osm.db` through byte-range reads.
 *
 *   Probes the `poi_name_key` secondary index with normalized keys, optionally scoping
 *   by country, radial distance, or a Who's On First boundary polygon.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import type { POIRouteHit, POIRouteQuery } from "@mailwoman/resolver-wof-wasm/remote/poi"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { arealPolygons, pointInMultiPolygon } from "@mailwoman/spatial/geometries/polygon"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"

/**
 * Default number of POI hits returned when `limit` is omitted.
 */
export const POI_DEFAULT_LIMIT = 20

/**
 * Maximum number of POI hits returned by one lookup.
 */
export const POI_MAX_LIMIT = 50

/**
 * Maximum raw `poi` rows read from `poi_name_key` before spatial filtering and slicing.
 */
const POI_SCAN_LIMIT = 200

/**
 * Minimum normalized prefix length required before querying the POI name index.
 */
const POI_PREFIX_MIN_LENGTH = 3

interface POIRow {
	name: string | null
	category_id: number
	brand_wikidata: string | null
	latitude: number
	longitude: number
	country: string
	confidence: number
	neg_rank: number
	street?: string | null
}

/**
 * Reads `poi-osm.db` over R2 byte ranges using exact `name_key` probes.
 */
export class RangePOILookup {
	readonly #database: RangeDatabase

	readonly #categories = memoizeResettable(async (): Promise<Map<number, string>> => {
		const rows = await this.#database.query<{ id: number; category: string }>(
			"SELECT id, category FROM poi_category_codes"
		)

		return new Map(rows.map((row) => [Number(row.id), String(row.category)]))
	})

	readonly #hasStreet = memoizeResettable(async (): Promise<boolean> => {
		const rows = await this.#database.query<{ name: string }>("SELECT name FROM pragma_table_info('poi')")

		return rows.some((row) => row.name === "street")
	})

	constructor(database: RangeDatabase) {
		this.#database = database
	}

	async find(query: POIRouteQuery & { placeGeometry?: AreaGeometry | null }): Promise<POIRouteHit[]> {
		const nameKey = normalizeLocalityForKey(query.name.trim())

		if (!nameKey) return []

		const limit = Math.min(POI_MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? POI_DEFAULT_LIMIT)))
		const country = query.country?.trim() ? query.country.trim().toUpperCase() : null

		const [categories, hasStreet] = await Promise.all([this.#categories(), this.#hasStreet()])

		const columns = hasStreet
			? "name, category_id, brand_wikidata, latitude, longitude, country, confidence, neg_rank, street"
			: "name, category_id, brand_wikidata, latitude, longitude, country, confidence, neg_rank"

		const sql = country
			? `SELECT ${columns} FROM poi WHERE name_key = ? AND country = ? ORDER BY neg_rank ASC LIMIT ?`
			: `SELECT ${columns} FROM poi WHERE name_key = ? ORDER BY neg_rank ASC LIMIT ?`

		const parameters = country ? [nameKey, country, POI_SCAN_LIMIT] : [nameKey, POI_SCAN_LIMIT]
		const rows = await this.#database.query<POIRow>(sql, parameters)
		const polygons = query.placeGeometry ? arealPolygons(query.placeGeometry) : null

		const hits: Array<{ hit: POIRouteHit; negRank: number }> = []

		for (const row of rows) {
			if (!row.name) continue

			const lat = Number(row.latitude)
			const lon = Number(row.longitude)

			if (polygons && !pointInMultiPolygon(lon, lat, polygons)) continue

			const distanceM = query.near ? haversine(query.near.lat, query.near.lon, lat, lon, "meters") : null

			if (query.near && distanceM !== null && distanceM > query.near.radiusM) continue

			hits.push({
				negRank: Number(row.neg_rank),
				hit: {
					name: String(row.name),
					categoryID: row.category_id !== 0 ? (categories.get(Number(row.category_id)) ?? null) : null,
					brandWikidata: row.brand_wikidata ? String(row.brand_wikidata) : null,
					lat,
					lon,
					country: String(row.country ?? ""),
					confidence: Number(row.confidence),
					distanceM,
					street: hasStreet && typeof row.street === "string" ? row.street : null,
				},
			})
		}

		const sorted = query.near
			? hits.toSorted((a, b) => (a.hit.distanceM ?? Infinity) - (b.hit.distanceM ?? Infinity))
			: hits.toSorted((a, b) => a.negRank - b.negRank)

		return sorted.slice(0, limit).map(({ hit }) => hit)
	}

	/**
	 * Bounded prefix lookup over `poi_name_key` for autocomplete (`"Eiffel"` -> Eiffel Tower).
	 */
	async findPrefixes(query: {
		prefix: string
		near?: { lat: number; lon: number; radiusM?: number }
		country?: string
		limit?: number
	}): Promise<POIRouteHit[]> {
		const nameKey = normalizeLocalityForKey(query.prefix.trim())

		if (!nameKey || nameKey.length < POI_PREFIX_MIN_LENGTH) return []

		const limit = Math.min(POI_MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? 5)))
		const country = query.country?.trim() ? query.country.trim().toUpperCase() : null
		const [categories, hasStreet] = await Promise.all([this.#categories(), this.#hasStreet()])

		const columns = hasStreet
			? "name, category_id, brand_wikidata, latitude, longitude, country, confidence, neg_rank, street"
			: "name, category_id, brand_wikidata, latitude, longitude, country, confidence, neg_rank"

		const sql = country
			? `SELECT ${columns} FROM poi WHERE name_key >= ? AND name_key < ? AND country = ? LIMIT ?`
			: `SELECT ${columns} FROM poi WHERE name_key >= ? AND name_key < ? LIMIT ?`

		const parameters = country ? [nameKey, `${nameKey}\uFFFD`, country, 60] : [nameKey, `${nameKey}\uFFFD`, 60]
		const rows = await this.#database.query<POIRow>(sql, parameters)

		const hits: Array<{ hit: POIRouteHit; negRank: number }> = []

		for (const row of rows) {
			if (!row.name) continue

			const lat = Number(row.latitude)
			const lon = Number(row.longitude)
			const distanceM = query.near ? haversine(query.near.lat, query.near.lon, lat, lon, "meters") : null

			if (query.near?.radiusM && distanceM !== null && distanceM > query.near.radiusM) continue

			hits.push({
				negRank: Number(row.neg_rank),
				hit: {
					name: String(row.name),
					categoryID: row.category_id !== 0 ? (categories.get(Number(row.category_id)) ?? null) : null,
					brandWikidata: row.brand_wikidata ? String(row.brand_wikidata) : null,
					lat,
					lon,
					country: String(row.country ?? ""),
					confidence: Number(row.confidence),
					distanceM,
					street: hasStreet && typeof row.street === "string" ? row.street : null,
				},
			})
		}

		const sorted = query.near
			? hits.toSorted((a, b) => (a.hit.distanceM ?? Infinity) - (b.hit.distanceM ?? Infinity))
			: hits.toSorted((a, b) => a.negRank - b.negRank)

		return sorted.slice(0, limit).map(({ hit }) => hit)
	}
}
