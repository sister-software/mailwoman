// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   SQLite `StreetCentroidLookup` adapter over the merged street table (`streets.db`).
 *
 *   Kept separate from `table.ts` so browser and Worker bundles can import the SQL
 *   builders without pulling `DatabaseClient` into their graph.
 */

import type { StreetCentroidHit, StreetCentroidLookup, StreetCrossingHit } from "@mailwoman/core/resolver"
import { allRows } from "@mailwoman/core/utils"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import { normalizeStreetForKey } from "#labels/street/normalize"
import {
	crossingKeys,
	crossingsNearStatement,
	crossingsStatement,
	type StreetTableDatabase,
	streetsInPlacesStatement,
	streetsNearStatement,
} from "#labels/street/table"
import { hasTable } from "#sqlite-utils"

const NEAR_SEARCH_RADIUS_M = 15_000
const MIN_STREET_UNCERTAINTY_M = 50
const CROSSING_UNCERTAINTY_M = 25

interface CrossingRow {
	latitude: number
	longitude: number
	nodes: number
}

interface StreetPlaceRow {
	id: number
	name: string
	latitude: number
	longitude: number
	meters: number
	points: string
}

interface StreetNearRow {
	id: number
	name: string
	points: string
	meters: number
}

interface StreetNameRow {
	id: number
	latitude: number
	longitude: number
	meters: number
}

function closestPointInFlatList(
	pointsJSON: string,
	near: { lat: number; lon: number }
): { lat: number; lon: number } | null {
	const parsed = tryParsingJSON<unknown>(pointsJSON)

	if (!Array.isArray(parsed) || parsed.length < 2) return null

	let bestLat = Number(parsed[0])
	let bestLon = Number(parsed[1])
	let bestDist = Number.POSITIVE_INFINITY

	for (let i = 0; i + 1 < parsed.length; i += 2) {
		const lat = Number(parsed[i])
		const lon = Number(parsed[i + 1])

		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue

		const dist = haversine(near.lat, near.lon, lat, lon)

		if (dist < bestDist) {
			bestDist = dist
			bestLat = lat
			bestLon = lon
		}
	}

	return Number.isFinite(bestDist) ? { lat: bestLat, lon: bestLon } : null
}

function readStreetTableManifest(
	db: DatabaseClient<StreetTableDatabase>,
	defaults?: { source?: string; release?: string }
): { source: string; release: string } {
	const fallbackSource = defaults?.source ?? "openstreetmap:planet"
	const fallbackRelease = defaults?.release ?? ""

	if (!hasTable(db, "layer_manifest")) {
		return { source: fallbackSource, release: fallbackRelease }
	}

	const row = db.prepare("SELECT * FROM layer_manifest LIMIT 1").get() as
		| {
				source?: string | null
				version?: string | null
				source_snapshot_date?: string | null
				source_vintage?: string | null
		  }
		| undefined

	const source = typeof row?.source === "string" && row.source.trim().length ? row.source.trim() : fallbackSource

	const release =
		typeof row?.version === "string" && row.version.trim().length
			? row.version.trim()
			: typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length
				? row.source_snapshot_date.trim()
				: typeof row?.source_vintage === "string" && row.source_vintage.trim().length
					? row.source_vintage.trim()
					: fallbackRelease

	return { source, release }
}

/**
 * Returns German `ß` spelling variants (`strasse` → `straße`, `str.`/`str` → `straße`).
 *
 * Runs when a primary `streets.db` lookup misses because `street_name.name_key` preserves `ß`.
 */
function streetKeyFallbacks(street: string): string[] {
	const trimmed = street.trim()
	const out: string[] = []

	if (/strasse$/iu.test(trimmed)) {
		out.push(trimmed.replace(/strasse$/iu, "straße"))
	} else if (/(?:\p{L}|\s)str\.?$/iu.test(trimmed)) {
		out.push(trimmed.replace(/str\.?$/iu, "straße"))
	}

	return out
}

/**
 * Adapts a sealed `streets.db` (`street`, `street_name`, `street_place`, `street_crossing`,
 * `street_crossing_place`) to `StreetCentroidLookup`.
 *
 * Queries `street_place` or `street_crossing_place` by resolved Who's On First place IDs first,
 * then falls back to a 15 km search around `query.near`, and finally to a unique match when unscoped.
 */
export class StreetTableCentroidLookup implements StreetCentroidLookup, Disposable {
	readonly #db: DatabaseClient<StreetTableDatabase>
	readonly #hasTables: boolean
	readonly #hasCrossingTable: boolean
	readonly #hasCrossingPlaceTable: boolean
	readonly source: string
	readonly release: string

	constructor(dbPath: PathBuilderLike, defaults?: { source?: string; release?: string }) {
		this.#db = new DatabaseClient<StreetTableDatabase>(dbPath, { readOnly: true })
		this.#hasTables = hasTable(this.#db, "street") && hasTable(this.#db, "street_name")
		this.#hasCrossingTable = hasTable(this.#db, "street_crossing")
		this.#hasCrossingPlaceTable = hasTable(this.#db, "street_crossing_place")
		const manifest = readStreetTableManifest(this.#db, defaults)

		this.source = manifest.source
		this.release = manifest.release
	}

	find(query: {
		street: string
		postcode?: string
		locality?: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
		extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
	}): StreetCentroidHit | null {
		if (!this.#hasTables) return null

		const primary = this.#findExact(query.street, query)

		if (primary) return primary

		for (const variant of streetKeyFallbacks(query.street)) {
			const hit = this.#findExact(variant, query)

			if (hit) return hit
		}

		return null
	}

	#findExact(
		street: string,
		query: {
			postcode?: string
			locality?: string
			places?: readonly number[]
			near?: { lat: number; lon: number }
			extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		}
	): StreetCentroidHit | null {
		const key = String(normalizeStreetForKey(street))

		if (!key) return null

		if (query.places?.length && hasTable(this.#db, "street_place")) {
			const [sql, params] = streetsInPlacesStatement(street, query.places)
			const rows = allRows<StreetPlaceRow>(this.#db.prepare(sql), ...params)

			if (rows.length) {
				let picked = rows[0]!

				let pickedSnapped: { lat: number; lon: number } | null = query.near
					? closestPointInFlatList(picked.points, query.near)
					: null

				if (query.near && rows.length > 1) {
					const initialPoint = pickedSnapped ?? { lat: picked.latitude, lon: picked.longitude }
					let bestDist = haversine(query.near.lat, query.near.lon, initialPoint.lat, initialPoint.lon)

					for (let i = 1; i < rows.length; i++) {
						const candidate = rows[i]!
						const snapped = closestPointInFlatList(candidate.points, query.near)
						const point = snapped ?? { lat: candidate.latitude, lon: candidate.longitude }
						const dist = haversine(query.near.lat, query.near.lon, point.lat, point.lon)

						if (dist < bestDist) {
							bestDist = dist
							picked = candidate
							pickedSnapped = snapped
						}
					}
				}

				// When a postcode narrows the segment along a long street, snap to the polyline point
				// closest to the postcode anchor instead of returning the whole-city street midpoint.
				const coord = query.postcode && pickedSnapped ? pickedSnapped : { lat: picked.latitude, lon: picked.longitude }

				return this.#hitOf(coord.lat, coord.lon, picked.meters)
			}
		}

		if (query.near) {
			const [sql, params] = streetsNearStatement(street, {
				lat: query.near.lat,
				lon: query.near.lon,
				radiusM: NEAR_SEARCH_RADIUS_M,
			})

			const rows = allRows<StreetNearRow>(this.#db.prepare(sql), ...params)

			if (rows.length) {
				let bestPoint: { lat: number; lon: number; meters: number } | null = null
				let bestDist = Number.POSITIVE_INFINITY

				for (const row of rows) {
					const pt = closestPointInFlatList(row.points, query.near)

					if (!pt) continue

					// When the resolved place stores an explicit bounding box, refuse near-fallback hits
					// outside that extent so a missing street cannot match a namesake in a neighboring town.
					if (query.extent && !latLonBoundsContain(query.extent, pt.lat, pt.lon)) continue

					const dist = haversine(query.near.lat, query.near.lon, pt.lat, pt.lon)

					if (dist < bestDist) {
						bestDist = dist
						bestPoint = { lat: pt.lat, lon: pt.lon, meters: row.meters }
					}
				}

				if (bestPoint) {
					return this.#hitOf(bestPoint.lat, bestPoint.lon, bestPoint.meters)
				}
			}
		}

		// When the query states no place, anchor, locality, or postcode, answer only on a globally unique street name.
		if (!query.places?.length && !query.near && !query.locality && !query.postcode) {
			const rows = allRows<StreetNameRow>(
				this.#db.prepare(
					"SELECT s.id AS id, s.latitude AS latitude, s.longitude AS longitude, s.meters AS meters " +
						"FROM street_name n JOIN street s ON s.id = n.street_id WHERE n.name_key = ? LIMIT 2"
				),
				key
			)

			if (rows.length === 1) {
				return this.#hitOf(rows[0]!.latitude, rows[0]!.longitude, rows[0]!.meters)
			}
		}

		return null
	}

	findCrossings(query: {
		first: string
		second: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
	}): StreetCrossingHit[] {
		if (!this.#hasCrossingTable) return []

		const [a, b] = crossingKeys(query.first, query.second)

		if (!a || !b || a === b) return []

		if (query.places?.length && this.#hasCrossingPlaceTable) {
			const [sql, params] = crossingsStatement({ first: query.first, second: query.second, places: query.places })
			const rows = allRows<CrossingRow>(this.#db.prepare(sql), ...params)

			if (rows.length) {
				const ordered =
					query.near && rows.length > 1
						? rows.toSorted(
								(left, right) =>
									haversine(query.near!.lat, query.near!.lon, left.latitude, left.longitude, "meters") -
									haversine(query.near!.lat, query.near!.lon, right.latitude, right.longitude, "meters")
							)
						: rows

				return ordered.map((row) => this.#crossingHitOf(row))
			}
		}

		if (query.near) {
			const [sql, params] = crossingsNearStatement(query.first, query.second, {
				lat: query.near.lat,
				lon: query.near.lon,
				radiusM: NEAR_SEARCH_RADIUS_M,
			})

			const rows = allRows<CrossingRow>(this.#db.prepare(sql), ...params)
				.map((row) => ({
					row,
					distM: haversine(query.near!.lat, query.near!.lon, row.latitude, row.longitude, "meters"),
				}))
				.filter((entry) => entry.distM <= NEAR_SEARCH_RADIUS_M)
				.toSorted((left, right) => left.distM - right.distM)

			if (rows.length) {
				return rows.map((entry) => this.#crossingHitOf(entry.row))
			}
		}

		if (!query.places?.length && !query.near) {
			const rows = allRows<CrossingRow>(
				this.#db.prepare(
					"SELECT latitude, longitude, nodes FROM street_crossing WHERE a_key = ? AND b_key = ? LIMIT 2"
				),
				a,
				b
			)

			if (rows.length === 1) {
				return [this.#crossingHitOf(rows[0]!)]
			}
		}

		return []
	}

	#hitOf(lat: number, lon: number, meters: number): StreetCentroidHit {
		return {
			lat,
			lon,
			uncertaintyM: Math.max(MIN_STREET_UNCERTAINTY_M, Math.round((meters || 200) / 2)),
			source: this.source,
			release: this.release,
		}
	}

	#crossingHitOf(row: CrossingRow): StreetCrossingHit {
		return {
			lat: row.latitude,
			lon: row.longitude,
			nodes: row.nodes,
			uncertaintyM: CROSSING_UNCERTAINTY_M,
			source: this.source,
			release: this.release,
		}
	}

	[Symbol.dispose](): void {
		this.#db[Symbol.dispose]()
	}
}
