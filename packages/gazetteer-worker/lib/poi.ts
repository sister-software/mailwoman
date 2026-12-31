// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Bounded name lookup over `poi-osm.db` through byte-range reads.
 *
 *   Exact lookups probe `poi_name_key` with normalized keys, optionally scoping by country,
 *   radial distance, or a Who's On First boundary polygon.
 *   Autocomplete prefix lookups scan only the local H3 res-8 disk along the clustered `h3_cell`
 *   primary key so R2 chunk reads stay bounded and reusable across consecutive keystrokes.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import type { POIRouteHit, POIRouteQuery } from "@mailwoman/resolver-wof-wasm/remote/poi"
import { shortCellToInt } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { arealPolygons, pointInMultiPolygon } from "@mailwoman/spatial/geometries/polygon"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { gridDisk, type H3Cell, latLngToCell } from "@sister.software/h3"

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
 * Minimum normalized prefix length required before scanning local POI rows.
 */
const POI_PREFIX_MIN_LENGTH = 3

/**
 * H3 parent resolution used for clustered prefix scans over res-9 `poi.h3_cell` rows.
 *
 * One res-8 cell covers ~0.74 km² (7 contiguous res-9 children in the clustered B-tree).
 */
const POI_PREFIX_H3_PARENT_RESOLUTION = 8

/**
 * H3 k-ring radius at res 8 for local POI prefix scans (7 cells, ~5.16 km², ~1.3 km radius).
 */
const POI_PREFIX_H3_RING_RADIUS = 1

/**
 * Below this requested radius, only the origin res-8 cell (ring 0) is scanned.
 */
const POI_PREFIX_SMALL_RADIUS_M = 500

/**
 * Maximum matching rows read from the local clustered H3 prefix scan before distance sorting.
 */
const POI_PREFIX_ROW_LIMIT = 40

/**
 * Default radius in meters for nearest-POI reverse lookups when omitted.
 */
export const POI_NEAREST_DEFAULT_RADIUS_M = 500

/**
 * Maximum radius in meters for nearest-POI reverse lookups.
 */
export const POI_NEAREST_MAX_RADIUS_M = 5000

/**
 * Default number of nearest-POI reverse hits returned when `limit` is omitted.
 */
const POI_NEAREST_DEFAULT_LIMIT = 5

/**
 * Maximum number of nearest-POI reverse hits returned by one lookup.
 */
const POI_NEAREST_MAX_LIMIT = 20

/**
 * Maximum clustered rows scanned per nearest-POI reverse lookup before distance sorting.
 */
const POI_NEAREST_ROW_LIMIT = 120

/**
 * Threshold above which nearest-POI reverse expands from ring 1 to ring 2 at H3 res 8.
 */
const POI_NEAREST_MEDIUM_RADIUS_M = 1500

/**
 * Maximum H3 res-8 disk radius scanned for nearest-POI reverse (19 cells, ~14 km²).
 */
const POI_NEAREST_MAX_RING_RADIUS = 2

/**
 * Pure-data isolate cache for static `poi-osm.db` schema metadata.
 */
export interface POIMetadataCache {
	categories?: Map<number, string>
	hasStreet?: boolean
}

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
 * Computes the inclusive short-cell integer range `[lo, hi]` covering every
 * finer-resolution H3 descendant of `parentCell` at `parentResolution`.
 *
 * Short H3 cells store the 7-bit base cell followed by fifteen 3-bit digits with
 * unused trailing digits set to `7` (`0b111`).
 * All res-9 children of a res-8 parent therefore occupy one contiguous B-tree span.
 */
function h3ParentShortCellRange(parentCell: H3Cell, parentResolution: number): [number, number] {
	const shift = BigInt((15 - parentResolution) * 3)
	const mask = (1n << shift) - 1n
	const parentShort = BigInt(shortCellToInt(parentCell))

	return [Number(parentShort & ~mask), Number(parentShort | mask)]
}

/**
 * Reads `poi-osm.db` over R2 byte ranges using exact `name_key` probes and local clustered H3 prefix scans.
 */
export class RangePOILookup {
	readonly #database: RangeDatabase
	readonly #metadataCache: POIMetadataCache

	readonly #categories = memoizeResettable(async (): Promise<Map<number, string>> => {
		if (this.#metadataCache.categories) return this.#metadataCache.categories

		const rows = await this.#database.query<{ id: number; category: string }>(
			"SELECT id, category FROM poi_category_codes"
		)

		const categories = new Map(rows.map((row) => [Number(row.id), String(row.category)]))

		this.#metadataCache.categories = categories

		return categories
	})

	readonly #hasStreet = memoizeResettable(async (): Promise<boolean> => {
		if (typeof this.#metadataCache.hasStreet === "boolean") return this.#metadataCache.hasStreet

		const rows = await this.#database.query<{ name: string }>("SELECT name FROM pragma_table_info('poi')")
		const hasStreet = rows.some((row) => row.name === "street")

		this.#metadataCache.hasStreet = hasStreet

		return hasStreet
	})

	constructor(database: RangeDatabase, metadataCache: POIMetadataCache = {}) {
		this.#database = database
		this.#metadataCache = metadataCache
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
	 * Bounded local prefix lookup along the clustered `h3_cell` primary key.
	 *
	 * Requires a `near` point so autocomplete never scans the unclustered global
	 * `poi_name_key` secondary index over R2.
	 * Global prominent landmarks are answered by `landmarks.db`.
	 */
	async findPrefixes(query: {
		prefix: string
		near?: { lat: number; lon: number; radiusM?: number }
		country?: string
		limit?: number
	}): Promise<POIRouteHit[]> {
		if (!query.near) return []

		const nameKey = normalizeLocalityForKey(query.prefix.trim())

		if (!nameKey || nameKey.length < POI_PREFIX_MIN_LENGTH) return []

		const limit = Math.min(POI_MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? 5)))
		const country = query.country?.trim() ? query.country.trim().toUpperCase() : null
		const [categories, hasStreet] = await Promise.all([this.#categories(), this.#hasStreet()])

		const origin = latLngToCell(query.near.lat, query.near.lon, POI_PREFIX_H3_PARENT_RESOLUTION)

		const ringRadius =
			typeof query.near.radiusM === "number" && query.near.radiusM <= POI_PREFIX_SMALL_RADIUS_M
				? 0
				: POI_PREFIX_H3_RING_RADIUS

		const ranges = gridDisk(origin, ringRadius)
			.map((cell) => h3ParentShortCellRange(cell, POI_PREFIX_H3_PARENT_RESOLUTION))
			.toSorted((a, b) => a[0] - b[0])

		const valuesClause = ranges.map(() => "(?, ?)").join(", ")

		const columns = hasStreet
			? "p.name, p.category_id, p.brand_wikidata, p.latitude, p.longitude, p.country, p.confidence, p.neg_rank, p.street"
			: "p.name, p.category_id, p.brand_wikidata, p.latitude, p.longitude, p.country, p.confidence, p.neg_rank"

		// Unary `+p.name_key` forces SQLite to seek along the clustered `h3_cell` primary key
		// rather than hopping randomly through the non-covering `poi_name_key` secondary index.
		const sql = country
			? `WITH ranges(lo, hi) AS (VALUES ${valuesClause}) ` +
				`SELECT ${columns} FROM ranges JOIN poi p ON p.h3_cell BETWEEN ranges.lo AND ranges.hi ` +
				`WHERE +p.name_key >= ? AND +p.name_key < ? AND p.country = ? LIMIT ?`
			: `WITH ranges(lo, hi) AS (VALUES ${valuesClause}) ` +
				`SELECT ${columns} FROM ranges JOIN poi p ON p.h3_cell BETWEEN ranges.lo AND ranges.hi ` +
				`WHERE +p.name_key >= ? AND +p.name_key < ? LIMIT ?`

		const rangeParams = ranges.flatMap(([lo, hi]) => [lo, hi])

		const parameters = country
			? [...rangeParams, nameKey, `${nameKey}\uFFFD`, country, POI_PREFIX_ROW_LIMIT]
			: [...rangeParams, nameKey, `${nameKey}\uFFFD`, POI_PREFIX_ROW_LIMIT]

		const rows = await this.#database.query<POIRow>(sql, parameters)

		const hits: Array<{ hit: POIRouteHit; negRank: number }> = []

		for (const row of rows) {
			if (!row.name) continue

			const lat = Number(row.latitude)
			const lon = Number(row.longitude)
			const distanceM = haversine(query.near.lat, query.near.lon, lat, lon, "meters")

			if (query.near.radiusM && distanceM > query.near.radiusM) continue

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

		const sorted = hits.toSorted((a, b) => (a.hit.distanceM ?? Infinity) - (b.hit.distanceM ?? Infinity))

		return sorted.slice(0, limit).map(({ hit }) => hit)
	}

	/**
	 * Prefix-free nearest-POI reverse lookup along the clustered `h3_cell` primary key.
	 *
	 * Scans at most a ring-2 H3 res-8 disk (19 contiguous B-tree spans) and sorts
	 * matching rows within `radiusM` by haversine distance ascending.
	 */
	async findNearest(query: { lat: number; lon: number; radiusM?: number; limit?: number }): Promise<POIRouteHit[]> {
		if (!Number.isFinite(query.lat) || !Number.isFinite(query.lon)) return []

		const radiusM = Math.min(
			POI_NEAREST_MAX_RADIUS_M,
			Math.max(
				1,
				Number.isFinite(query.radiusM) ? (query.radiusM ?? POI_NEAREST_DEFAULT_RADIUS_M) : POI_NEAREST_DEFAULT_RADIUS_M
			)
		)

		const limit = Math.min(POI_NEAREST_MAX_LIMIT, Math.max(1, Math.trunc(query.limit ?? POI_NEAREST_DEFAULT_LIMIT)))

		const [categories, hasStreet] = await Promise.all([this.#categories(), this.#hasStreet()])
		const origin = latLngToCell(query.lat, query.lon, POI_PREFIX_H3_PARENT_RESOLUTION)

		const ringRadius =
			radiusM <= POI_PREFIX_SMALL_RADIUS_M
				? 0
				: radiusM <= POI_NEAREST_MEDIUM_RADIUS_M
					? POI_PREFIX_H3_RING_RADIUS
					: POI_NEAREST_MAX_RING_RADIUS

		const columns = hasStreet
			? "p.name, p.category_id, p.brand_wikidata, p.latitude, p.longitude, p.country, p.confidence, p.neg_rank, p.street"
			: "p.name, p.category_id, p.brand_wikidata, p.latitude, p.longitude, p.country, p.confidence, p.neg_rank"

		const seenCells = new Set<H3Cell>()
		const ringCellLists: H3Cell[][] = []

		for (let ring = 0; ring <= ringRadius; ring++) {
			const ringCells = gridDisk(origin, ring).filter((cell) => {
				if (seenCells.has(cell)) return false
				seenCells.add(cell)

				return true
			})

			if (ringCells.length) {
				ringCellLists.push(ringCells)
			}
		}

		// Query ring 0 first, then ring 1, then ring 2 so a dense lower-ID neighbor cell can
		// never fill `LIMIT` before the origin cell containing `(lat, lon)` is scanned.
		const rows: POIRow[] = []

		for (const ringCells of ringCellLists) {
			const ranges = ringCells
				.map((cell) => h3ParentShortCellRange(cell, POI_PREFIX_H3_PARENT_RESOLUTION))
				.toSorted((a, b) => a[0] - b[0])

			const valuesClause = ranges.map(() => "(?, ?)").join(", ")

			const sql =
				`WITH ranges(lo, hi) AS (VALUES ${valuesClause}) ` +
				`SELECT ${columns} FROM ranges JOIN poi p ON p.h3_cell BETWEEN ranges.lo AND ranges.hi LIMIT ?`

			const parameters = [...ranges.flatMap(([lo, hi]) => [lo, hi]), POI_NEAREST_ROW_LIMIT]
			const ringRows = await this.#database.query<POIRow>(sql, parameters)

			rows.push(...ringRows)
		}

		const hits: Array<{ hit: POIRouteHit; negRank: number }> = []

		for (const row of rows) {
			if (!row.name) continue

			const lat = Number(row.latitude)
			const lon = Number(row.longitude)
			const distanceM = haversine(query.lat, query.lon, lat, lon, "meters")

			if (distanceM > radiusM) continue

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

		const sorted = hits.toSorted(
			(a, b) => (a.hit.distanceM ?? Infinity) - (b.hit.distanceM ?? Infinity) || a.negRank - b.negRank
		)

		return sorted.slice(0, limit).map(({ hit }) => hit)
	}
}
