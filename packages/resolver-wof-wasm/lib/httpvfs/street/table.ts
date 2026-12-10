// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	clampStreetPrefixLimit,
	crossingAdjStatement,
	crossingsNearStatement,
	crossingsStatement,
	streetH3PrefixStatement,
	streetPlacePrefixStatement,
	streetsInPlacesStatement,
	streetsNearStatement,
	type CrossingCompletionHit,
	type CrossingCompletionQuery,
	type CrossingHit,
	type CrossingTableQuery,
	type StreetPrefixHit,
	type StreetPrefixQuery,
	type StreetTableArea,
	type StreetTableHit,
	type StreetTableLookup,
	type StreetTableQuery,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { RangeDatabase } from "#httpvfs/database"

const DEFAULT_CROSSING_NEAR_RADIUS_M = 15_000

interface StreetInPlaceRow {
	id: number
	name: string
	latitude: number
	longitude: number
	meters: number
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

/**
 * Optional manifest-supplied capabilities so cold Workers avoid probing `sqlite_master`.
 */
export interface RangeStreetTableOptions {
	capabilities?: readonly string[]
}

/**
 * Reads a street's stored link midpoints and returns the one nearest the area's center,
 * when it lies inside the area.
 */
function nearestPoint({ id, name, points, meters }: StreetNearRow, area: StreetTableArea): StreetTableHit | null {
	const flat = parseJSONStrict<number[]>(points)
	let best: StreetTableHit | null = null

	for (let index = 0; index + 1 < flat.length; index += 2) {
		const lat = flat[index]!
		const lon = flat[index + 1]!
		const distanceM = haversine(area.lat, area.lon, lat, lon, "meters")

		if (distanceM <= area.radiusM && (!best || distanceM < best.distanceM!)) {
			best = { streetID: id, name, lat, lon, meters, distanceM }
		}
	}

	return best
}

interface V2TablePresence {
	placePrefix: boolean
	crossingAdj: boolean
	h3Prefix: boolean
}

/**
 * Reads a sealed street table over range requests, as a Worker reads it from R2.
 */
export class RangeStreetTable implements StreetTableLookup {
	readonly #database: RangeDatabase
	#v2PresencePromise: Promise<V2TablePresence> | null = null

	constructor(database: RangeDatabase, options: RangeStreetTableOptions = {}) {
		this.#database = database

		if (options.capabilities) {
			const caps = new Set(options.capabilities)

			this.#v2PresencePromise = Promise.resolve({
				placePrefix: caps.has("street-prefix"),
				crossingAdj: caps.has("crossing-adj"),
				h3Prefix: caps.has("h3-prefix"),
			})
		}
	}

	async #v2Tables(): Promise<V2TablePresence> {
		this.#v2PresencePromise ??= (async () => {
			const rows = await this.#database.query<{ name: string }>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('street_place_prefix', 'street_crossing_adj', 'street_h3_prefix')"
			)

			const names = new Set(rows.map((row) => row.name))

			return {
				placePrefix: names.has("street_place_prefix"),
				crossingAdj: names.has("street_crossing_adj"),
				h3Prefix: names.has("street_h3_prefix"),
			}
		})().catch((error: unknown) => {
			this.#v2PresencePromise = null
			throw error
		})

		return this.#v2PresencePromise
	}

	async findStreets({ street, places, near }: StreetTableQuery): Promise<StreetTableHit[]> {
		if (places?.length) {
			const rows = await this.#database.query<StreetInPlaceRow>(...streetsInPlacesStatement(street, places))

			return rows.map(({ id, name, latitude, longitude, meters }) => ({
				streetID: id,
				name,
				lat: latitude,
				lon: longitude,
				meters,
				distanceM: null,
			}))
		}

		if (!near) return []

		const rows = await this.#database.query<StreetNearRow>(...streetsNearStatement(street, near))

		return rows
			.map((row) => nearestPoint(row, near))
			.filter((hit): hit is StreetTableHit => hit !== null)
			.toSorted((a, b) => a.distanceM! - b.distanceM!)
	}

	async findCrossings(query: CrossingTableQuery): Promise<CrossingHit[]> {
		if (query.places?.length) {
			const rows = await this.#database.query<{ latitude: number; longitude: number; nodes: number }>(
				...crossingsStatement({ first: query.first, second: query.second, places: query.places })
			)

			if (rows.length) {
				const hits = rows.map(({ latitude, longitude, nodes }) => ({ lat: latitude, lon: longitude, nodes }))

				if (query.near && hits.length > 1) {
					return hits.toSorted(
						(left, right) =>
							haversine(query.near!.lat, query.near!.lon, left.lat, left.lon, "meters") -
							haversine(query.near!.lat, query.near!.lon, right.lat, right.lon, "meters")
					)
				}

				return hits
			}
		}

		if (query.near) {
			const rows = await this.#database.query<{ latitude: number; longitude: number; nodes: number }>(
				...crossingsNearStatement(query.first, query.second, query.near)
			)

			return rows
				.map(({ latitude, longitude, nodes }) => ({
					hit: { lat: latitude, lon: longitude, nodes },
					distanceM: haversine(query.near!.lat, query.near!.lon, latitude, longitude, "meters"),
				}))
				.filter(({ distanceM }) => distanceM <= query.near!.radiusM)
				.toSorted((left, right) => left.distanceM - right.distanceM)
				.map(({ hit }) => hit)
		}

		if (query.places?.length) return []

		const rows = await this.#database.query<{ latitude: number; longitude: number; nodes: number }>(
			...crossingsStatement(query)
		)

		return rows.map(({ latitude, longitude, nodes }) => ({ lat: latitude, lon: longitude, nodes }))
	}

	/**
	 * Queries schema v2 `street_place_prefix` or `street_h3_prefix` over range reads.
	 *
	 * Degrades gracefully to `[]` on v1 tables lacking those tables.
	 */
	async findStreetPrefixes(query: StreetPrefixQuery): Promise<StreetPrefixHit[]> {
		const key = String(normalizeStreetForKey(query.prefix))

		if (!key) return []

		const tables = await this.#v2Tables()
		const limit = clampStreetPrefixLimit(query.limit)
		const scanLimit = Math.min(50, limit * 3)
		const h3Cells = query.h3Cells?.length ? query.h3Cells : typeof query.h3Cell === "number" ? [query.h3Cell] : []

		let rows: StreetPrefixRow[] = []

		if (query.places?.length && tables.placePrefix) {
			rows = await this.#database.query<StreetPrefixRow>(
				...streetPlacePrefixStatement(query.prefix, query.places, scanLimit)
			)
		}

		if (!rows.length && h3Cells.length && tables.h3Prefix) {
			rows = await this.#database.query<StreetPrefixRow>(...streetH3PrefixStatement(query.prefix, h3Cells, scanLimit))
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
	 * Queries schema v2 bidirectional `street_crossing_adj` over range reads.
	 *
	 * Degrades gracefully to `[]` on v1 tables lacking `street_crossing_adj`.
	 */
	async findCrossingCompletions(query: CrossingCompletionQuery): Promise<CrossingCompletionHit[]> {
		const firstKey = String(normalizeStreetForKey(query.firstStreet))

		if (!firstKey) return []

		const tables = await this.#v2Tables()

		if (!tables.crossingAdj) return []

		const limit = clampStreetPrefixLimit(query.limit)
		const seeds = await this.#resolveFirstStreetSeeds(query.firstStreet, firstKey, query, tables)

		if (!seeds.length) return []

		const seedByID = new Map(seeds.map((seed) => [seed.streetID, seed.name]))

		const rows = await this.#database.query<CrossingAdjRow>(
			...crossingAdjStatement([...seedByID.keys()], query.secondPrefix, Math.min(50, limit * 4))
		)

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

	async #resolveFirstStreetSeeds(
		firstStreet: string,
		firstKey: string,
		query: CrossingCompletionQuery,
		tables: V2TablePresence
	): Promise<Array<{ streetID: number; name: string }>> {
		const seeds: Array<{ streetID: number; name: string }> = []
		const seen = new Set<number>()

		const addSeed = (streetID: number, name: string) => {
			if (seen.has(streetID)) return
			seen.add(streetID)
			seeds.push({ streetID, name })
		}

		if (query.places?.length) {
			const hits = await this.findStreets({ street: firstStreet, places: query.places })

			for (const hit of hits) {
				addSeed(hit.streetID, hit.name)
			}

			if (!seeds.length && tables.placePrefix) {
				for (const hit of await this.findStreetPrefixes({ prefix: firstStreet, places: query.places, limit: 8 })) {
					addSeed(hit.streetID, hit.name)
				}
			}
		}

		if (!seeds.length && typeof query.h3Cell === "number" && tables.h3Prefix) {
			for (const hit of await this.findStreetPrefixes({ prefix: firstStreet, h3Cell: query.h3Cell, limit: 8 })) {
				addSeed(hit.streetID, hit.name)
			}
		}

		if (!seeds.length && query.near) {
			const area: StreetTableArea = {
				lat: query.near.lat,
				lon: query.near.lon,
				radiusM: "radiusM" in query.near ? query.near.radiusM : DEFAULT_CROSSING_NEAR_RADIUS_M,
			}

			for (const hit of await this.findStreets({ street: firstStreet, near: area })) {
				addSeed(hit.streetID, hit.name)
			}
		}

		if (!seeds.length && !query.places?.length && !query.near && typeof query.h3Cell !== "number") {
			const rows = await this.#database.query<{ id: number; name: string }>(
				"SELECT s.id AS id, s.name AS name FROM street_name n JOIN street s ON s.id = n.street_id WHERE n.name_key = ? LIMIT 8",
				[firstKey]
			)

			for (const row of rows) {
				addSeed(row.id, row.name)
			}
		}

		return seeds.slice(0, 12)
	}
}
