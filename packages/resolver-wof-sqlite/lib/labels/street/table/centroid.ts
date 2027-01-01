// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   SQLite `StreetCentroidLookup` adapter over the merged street table (`streets.db`).
 *
 *   Kept separate from `table.ts` so browser and Worker bundles can import the SQL
 *   builders without pulling `DatabaseClient` into their graph.
 */

import type { StreetCentroidHit, StreetCentroidLookup, StreetCrossingHit } from "@mailwoman/core/resolver"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import { normalizeStreetForKey } from "#labels/street/normalize"
import {
	clampStreetPrefixLimit,
	crossingAdjStatement,
	type CrossingCompletionHit,
	type CrossingCompletionQuery,
	crossingKeys,
	crossingsNearStatement,
	crossingsStatement,
	streetH3PrefixStatement,
	streetPlacePrefixStatement,
	type StreetPrefixHit,
	type StreetPrefixQuery,
	type StreetTableDatabase,
	streetsInPlacesStatement,
	streetsNearStatement,
} from "#labels/street/table"
import { hasTable } from "#sqlite-utils"

const NEAR_SEARCH_RADIUS_M = 15_000

/**
 * Maximum distance in kilometers for a `near` fallback to accept a street that appears
 * in `street_place` under another place ID when the resolved place is point-only.
 *
 * Point-only WOF and GeoNames localities lack polygons and never hold rows in
 * `street_place`, so their streets live under Overture or containing-city polygon
 * IDs within local town distance, while neighboring municipalities farther away
 * (such as American Canyon at 8.45 km from Vallejo) stay rejected.
 */
const POINT_ONLY_ASSIGNED_STREET_MAX_KM = 5
const MIN_STREET_UNCERTAINTY_M = 50
const CROSSING_UNCERTAINTY_M = 25

interface CrossingRow {
	id?: number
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

interface StreetPrefixRow {
	place_id?: number
	street_id: number
	name_key: string
	name: string
	latitude: number
	longitude: number
	meters: number
}

interface CrossingAdjRow {
	street_id: number
	other_key: string
	other_name: string
	crossing_id: number
	latitude: number
	longitude: number
	nodes: number
}

interface ResolvedStreetSeed {
	streetID: number
	name: string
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
): { source: string; release: string; sourceSnapshotDate: string | null } {
	const fallbackSource = defaults?.source ?? "openstreetmap:planet"
	const fallbackRelease = defaults?.release ?? ""

	if (!hasTable(db, "layer_manifest")) {
		return { source: fallbackSource, release: fallbackRelease, sourceSnapshotDate: null }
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

	const sourceSnapshotDate =
		typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length
			? row.source_snapshot_date.trim()
			: null

	const release =
		typeof row?.version === "string" && row.version.trim().length
			? row.version.trim()
			: sourceSnapshotDate != null
				? sourceSnapshotDate
				: typeof row?.source_vintage === "string" && row.source_vintage.trim().length
					? row.source_vintage.trim()
					: fallbackRelease

	return { source, release, sourceSnapshotDate }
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
	readonly #hasPlacePrefixTable: boolean
	readonly #hasCrossingAdjTable: boolean
	readonly #hasH3PrefixTable: boolean
	readonly source: string
	readonly release: string
	readonly sourceSnapshotDate: string | null

	constructor(dbPath: PathBuilderLike, defaults?: { source?: string; release?: string }) {
		this.#db = new DatabaseClient<StreetTableDatabase>(dbPath, { readOnly: true })
		this.#hasTables = hasTable(this.#db, "street") && hasTable(this.#db, "street_name")
		this.#hasCrossingTable = hasTable(this.#db, "street_crossing")
		this.#hasCrossingPlaceTable = hasTable(this.#db, "street_crossing_place")
		this.#hasPlacePrefixTable = hasTable(this.#db, "street_place_prefix")
		this.#hasCrossingAdjTable = hasTable(this.#db, "street_crossing_adj")
		this.#hasH3PrefixTable = hasTable(this.#db, "street_h3_prefix")
		const manifest = readStreetTableManifest(this.#db, defaults)

		this.source = manifest.source
		this.release = manifest.release
		this.sourceSnapshotDate = manifest.sourceSnapshotDate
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

				return this.#hitOf(coord.lat, coord.lon, picked.meters, "place")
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
				// Skip streets assigned to a disjoint place when point-only `places` missed `street_place`.
				// A point-only neighborhood then cannot match a namesake street in another municipality.
				const disjointPlaceStreetIDs =
					!query.extent && query.places?.length && !query.postcode && hasTable(this.#db, "street_place")
						? this.#streetIDsAssignedInPlaceTable(key, rows)
						: null

				let bestPoint: { lat: number; lon: number; meters: number } | null = null
				let bestDist = Number.POSITIVE_INFINITY

				for (const row of rows) {
					const pt = closestPointInFlatList(row.points, query.near)

					if (!pt) continue

					// When the resolved place stores an explicit bounding box, refuse near-fallback hits
					// outside that extent so a missing street cannot match a namesake in a neighboring town.
					if (query.extent && !latLonBoundsContain(query.extent, pt.lat, pt.lon)) continue

					const dist = haversine(query.near.lat, query.near.lon, pt.lat, pt.lon)

					if (disjointPlaceStreetIDs?.has(row.id) && dist > POINT_ONLY_ASSIGNED_STREET_MAX_KM) continue

					if (dist < bestDist) {
						bestDist = dist
						bestPoint = { lat: pt.lat, lon: pt.lon, meters: row.meters }
					}
				}

				if (bestPoint) {
					return this.#hitOf(bestPoint.lat, bestPoint.lon, bestPoint.meters, "near")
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

				return ordered.map((row) => this.#crossingHitOf(row, "place"))
			}
		}

		if (query.near) {
			const [sql, params] = crossingsNearStatement(query.first, query.second, {
				lat: query.near.lat,
				lon: query.near.lon,
				radiusM: NEAR_SEARCH_RADIUS_M,
			})

			const nearRows = allRows<CrossingRow>(this.#db.prepare(sql), ...params)

			// Skip crossings assigned to a disjoint place when `street_crossing_place` missed.
			// Unplaced unincorporated crossings stay eligible for the near fallback.
			const disjointPlaceCrossingIDs =
				query.places?.length && this.#hasCrossingPlaceTable ? this.#crossingIDsAssignedInPlaceTable(nearRows) : null

			const rows = nearRows
				.filter((row) => !(typeof row.id === "number" && disjointPlaceCrossingIDs?.has(row.id)))
				.map((row) => ({
					row,
					distM: haversine(query.near!.lat, query.near!.lon, row.latitude, row.longitude, "meters"),
				}))
				.filter((entry) => entry.distM <= NEAR_SEARCH_RADIUS_M)
				.toSorted((left, right) => left.distM - right.distM)

			if (rows.length) {
				return rows.map((entry) => this.#crossingHitOf(entry.row, "near"))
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

	/**
	 * Queries schema v2 `street_place_prefix` or `street_h3_prefix` for street-name prefix completions.
	 *
	 * Degrades to `[]` on v1 street tables lacking those tables.
	 */
	findStreetPrefixes(query: StreetPrefixQuery): StreetPrefixHit[] {
		const key = String(normalizeStreetForKey(query.prefix))

		if (!key) return []

		const limit = clampStreetPrefixLimit(query.limit)
		const scanLimit = Math.min(50, limit * 3)
		const h3Cells = query.h3Cells?.length ? query.h3Cells : typeof query.h3Cell === "number" ? [query.h3Cell] : []

		let rows: StreetPrefixRow[] = []

		if (query.places?.length && this.#hasPlacePrefixTable) {
			const [sql, params] = streetPlacePrefixStatement(query.prefix, query.places, scanLimit)

			rows = allRows<StreetPrefixRow>(this.#db.prepare(sql), ...params)
		}

		if (!rows.length && h3Cells.length && this.#hasH3PrefixTable) {
			const [sql, params] = streetH3PrefixStatement(query.prefix, h3Cells, scanLimit)

			rows = allRows<StreetPrefixRow>(this.#db.prepare(sql), ...params)
		}

		if (!rows.length) return []

		const deduped = new Map<string, StreetPrefixHit>()

		for (const row of rows) {
			const existing = deduped.get(row.name_key)

			if (!existing || row.meters > existing.meters) {
				deduped.set(row.name_key, {
					streetID: row.street_id,
					name: row.name,
					nameKey: row.name_key,
					lat: row.latitude,
					lon: row.longitude,
					meters: row.meters,
					...(typeof row.place_id === "number" ? { placeID: row.place_id } : {}),
				})
			}
		}

		const hits = [...deduped.values()]

		if (query.near && hits.length > 1) {
			const near = query.near

			hits.sort((a, b) => {
				const aExact = a.nameKey === key ? 0 : 1
				const bExact = b.nameKey === key ? 0 : 1

				if (aExact !== bExact) return aExact - bExact

				return (
					haversine(near.lat, near.lon, a.lat, a.lon, "meters") - haversine(near.lat, near.lon, b.lat, b.lon, "meters")
				)
			})
		} else {
			hits.sort((a, b) => {
				const aExact = a.nameKey === key ? 0 : 1
				const bExact = b.nameKey === key ? 0 : 1

				if (aExact !== bExact) return aExact - bExact

				return b.meters - a.meters || a.nameKey.localeCompare(b.nameKey)
			})
		}

		return hits.slice(0, limit)
	}

	/**
	 * Queries schema v2 bidirectional `street_crossing_adj` for crossing completions.
	 *
	 * Degrades to `[]` on v1 street tables lacking `street_crossing_adj`.
	 */
	findCrossingCompletions(query: CrossingCompletionQuery): CrossingCompletionHit[] {
		if (!this.#hasCrossingAdjTable) return []

		const firstKey = String(normalizeStreetForKey(query.firstStreet))

		if (!firstKey) return []

		const limit = clampStreetPrefixLimit(query.limit)
		const seeds = this.#resolveFirstStreetSeeds(query.firstStreet, firstKey, query)

		if (!seeds.length) return []

		const seedByID = new Map(seeds.map((seed) => [seed.streetID, seed.name]))
		const [sql, params] = crossingAdjStatement([...seedByID.keys()], query.secondPrefix, Math.min(50, limit * 4))
		const rows = allRows<CrossingAdjRow>(this.#db.prepare(sql), ...params)

		if (!rows.length) return []

		const deduped = new Map<string, CrossingCompletionHit>()
		const near = query.near

		for (const row of rows) {
			const firstStreet = seedByID.get(row.street_id) ?? query.firstStreet.trim()

			const hit: CrossingCompletionHit = {
				crossingID: row.crossing_id,
				firstStreet,
				secondStreet: row.other_name,
				secondKey: row.other_key,
				lat: row.latitude,
				lon: row.longitude,
				nodes: row.nodes,
			}

			const existing = deduped.get(row.other_key)

			if (!existing) {
				deduped.set(row.other_key, hit)

				continue
			}

			if (near) {
				const existingDist = haversine(near.lat, near.lon, existing.lat, existing.lon, "meters")
				const nextDist = haversine(near.lat, near.lon, hit.lat, hit.lon, "meters")

				if (nextDist < existingDist) {
					deduped.set(row.other_key, hit)
				}
			} else if (hit.nodes > existing.nodes) {
				deduped.set(row.other_key, hit)
			}
		}

		const results = [...deduped.values()]

		if (near) {
			results.sort(
				(a, b) =>
					haversine(near.lat, near.lon, a.lat, a.lon, "meters") - haversine(near.lat, near.lon, b.lat, b.lon, "meters")
			)
		} else {
			results.sort((a, b) => b.nodes - a.nodes || a.secondKey.localeCompare(b.secondKey))
		}

		return results.slice(0, limit)
	}

	#resolveFirstStreetSeeds(
		firstStreet: string,
		firstKey: string,
		query: CrossingCompletionQuery
	): ResolvedStreetSeed[] {
		const seeds: ResolvedStreetSeed[] = []
		const seen = new Set<number>()

		const addSeed = (streetID: number, name: string) => {
			if (seen.has(streetID)) return
			seen.add(streetID)
			seeds.push({ streetID, name })
		}

		if (query.places?.length && hasTable(this.#db, "street_place")) {
			const [sql, params] = streetsInPlacesStatement(firstStreet, query.places)

			for (const row of allRows<StreetPlaceRow>(this.#db.prepare(sql), ...params)) {
				addSeed(row.id, row.name)
			}
		}

		if (!seeds.length && query.places?.length && this.#hasPlacePrefixTable) {
			for (const hit of this.findStreetPrefixes({ prefix: firstStreet, places: query.places, limit: 8 })) {
				addSeed(hit.streetID, hit.name)
			}
		}

		if (!seeds.length && typeof query.h3Cell === "number" && this.#hasH3PrefixTable) {
			for (const hit of this.findStreetPrefixes({ prefix: firstStreet, h3Cell: query.h3Cell, limit: 8 })) {
				addSeed(hit.streetID, hit.name)
			}
		}

		if (!seeds.length && query.near && this.#hasTables) {
			const area = {
				lat: query.near.lat,
				lon: query.near.lon,
				radiusM: "radiusM" in query.near ? query.near.radiusM : NEAR_SEARCH_RADIUS_M,
			}

			const [sql, params] = streetsNearStatement(firstStreet, area)

			for (const row of allRows<StreetNearRow>(this.#db.prepare(sql), ...params)) {
				addSeed(row.id, row.name)
			}
		}

		if (!seeds.length && !query.places?.length && !query.near && typeof query.h3Cell !== "number" && this.#hasTables) {
			const rows = allRows<{ id: number; name: string }>(
				this.#db.prepare(
					"SELECT s.id AS id, s.name AS name FROM street_name n JOIN street s ON s.id = n.street_id WHERE n.name_key = ? LIMIT 8"
				),
				firstKey
			)

			for (const row of rows) {
				addSeed(row.id, row.name)
			}
		}

		return seeds.slice(0, 12)
	}

	#streetIDsAssignedInPlaceTable(nameKey: string, rows: readonly StreetNearRow[]): Set<number> {
		if (!rows.length) return new Set()

		const placeholders = rows.map(() => "?").join(", ")

		const assigned = allRows<{ street_id: number }>(
			this.#db.prepare(
				`SELECT DISTINCT street_id FROM street_place WHERE name_key = ? AND street_id IN (${placeholders})`
			),
			nameKey,
			...rows.map((row) => row.id)
		)

		return new Set(assigned.map((row) => row.street_id))
	}

	#crossingIDsAssignedInPlaceTable(rows: readonly CrossingRow[]): Set<number> {
		const ids = rows.map((row) => row.id).filter((id): id is number => typeof id === "number")

		if (!ids.length) return new Set()

		const placeholders = ids.map(() => "?").join(", ")

		const assigned = allRows<{ crossing_id: number }>(
			this.#db.prepare(`SELECT DISTINCT crossing_id FROM street_crossing_place WHERE crossing_id IN (${placeholders})`),
			...ids
		)

		return new Set(assigned.map((row) => row.crossing_id))
	}

	#hitOf(lat: number, lon: number, meters: number, matchScope?: "place" | "near"): StreetCentroidHit {
		return {
			lat,
			lon,
			uncertaintyM: Math.max(MIN_STREET_UNCERTAINTY_M, Math.round((meters || 200) / 2)),
			source: this.source,
			release: this.release,
			...(this.sourceSnapshotDate ? { sourceSnapshotDate: this.sourceSnapshotDate } : {}),
			...(matchScope ? { matchScope } : {}),
		}
	}

	#crossingHitOf(row: CrossingRow, matchScope?: "place" | "near"): StreetCrossingHit {
		return {
			lat: row.latitude,
			lon: row.longitude,
			nodes: row.nodes,
			uncertaintyM: CROSSING_UNCERTAINTY_M,
			source: this.source,
			release: this.release,
			...(this.sourceSnapshotDate ? { sourceSnapshotDate: this.sourceSnapshotDate } : {}),
			...(matchScope ? { matchScope } : {}),
		}
	}

	[Symbol.dispose](): void {
		this.#db[Symbol.dispose]()
	}
}
