// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Byte-range administrative reverse geocoder over `admin-h3.db` and `wof-polygons.db`.
 *
 * Runs without SQLite R*Tree virtual tables so Cloudflare Workers and browser isolates can confirm
 * polygon containment and assemble administrative hierarchies over plain clustered H3 B-tree probes.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import { placetypeDepth } from "@mailwoman/resolver-wof-sqlite/ancestry/depth"
import type { ContainmentKind } from "@mailwoman/resolver-wof-sqlite/lookup/reverse"
import {
	ADMIN_CENTROID_H3_RESOLUTION,
	ADMIN_H3_RESOLUTIONS,
} from "@mailwoman/resolver-wof-sqlite/reverse/admin-h3/schema"
import { shortCellToInt } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { arealPolygons, pointInMultiPolygon } from "@mailwoman/spatial/geometries/polygon"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { gridDisk, latLngToCell } from "@sister.software/h3"

import type { RangeDatabase } from "#httpvfs/database"

const MAX_ABS_LATITUDE = 90
const MAX_ABS_LONGITUDE = 180
const FULL_CIRCLE_DEG = 360
const DEFAULT_MAX_CANDIDATES = 128
const DEFAULT_MAX_APPROXIMATE_KM = 25
const CENTROID_DISK_RADIUS = 2
const CENTROID_QUERY_LIMIT = 64
const MAX_PARENT_WALK_DEPTH = 16

/**
 * One administrative place in a byte-range reverse-geocoded hierarchy.
 */
export interface RangeReversePlace {
	id: number
	name: string
	placetype: string
	country: string
	lat: number
	lon: number
	distanceKm: number | null
}

/**
 * Result of {@link RangeReverseGeocoder.reverseGeocode}.
 */
export interface RangeReverseResult {
	containment: ContainmentKind
	hierarchy: RangeReversePlace[]
}

/**
 * Polygon geometry reader backed by `wof-polygons.db`.
 */
export interface RangeReversePolygonLookup {
	get(sprID: number): Promise<AreaGeometry | null>
}

/**
 * Optional ancestor closure reader backed by `candidate_ancestor` in `candidate.db`.
 */
export interface RangeReverseAncestorLookup {
	ancestorsForPlace(sprID: number): Promise<Array<{ id: number; name: string; placetype: string; isPrimary: boolean }>>
}

/**
 * Options for {@link RangeReverseGeocoder.reverseGeocode}.
 */
export interface RangeReverseOptions {
	placetypes?: readonly string[]
	maxCandidates?: number
	maxApproximateKm?: number
}

interface AdminPlaceRow {
	spr_id: number
	name: string
	placetype_id: number
	country_id: number
	parent_id: number | null
	lat: number
	lon: number
	area_deg2: number
	has_polygon: number
}

interface AdminCentroidRow {
	spr_id: number
	placetype_id: number
	lat: number
	lon: number
}

interface CodeMaps {
	idToCountry: Map<number, string>
	idToPlacetype: Map<number, string>
}

/**
 * Resolves `(lat, lon)` coordinates to their containing administrative hierarchy over
 * `admin-h3.db`, confirming polygon containment through `wof-polygons.db`.
 */
export class RangeReverseGeocoder {
	readonly #database: RangeDatabase
	readonly #polygons: RangeReversePolygonLookup | null
	readonly #ancestors: RangeReverseAncestorLookup | null

	readonly #codeMaps = memoizeResettable(async (): Promise<CodeMaps> => {
		const [countries, placetypes] = await Promise.all([
			this.#database.query<{ id: number; code: string }>("SELECT id, code FROM country_codes"),
			this.#database.query<{ id: number; placetype: string }>("SELECT id, placetype FROM placetype_codes"),
		])

		return {
			idToCountry: new Map(countries.map((row) => [Number(row.id), String(row.code).toUpperCase()])),
			idToPlacetype: new Map(placetypes.map((row) => [Number(row.id), String(row.placetype)])),
		}
	})

	constructor(options: {
		database: RangeDatabase
		polygons?: RangeReversePolygonLookup | null
		ancestors?: RangeReverseAncestorLookup | null
	}) {
		this.#database = options.database
		this.#polygons = options.polygons ?? null
		this.#ancestors = options.ancestors ?? null
	}

	async reverseGeocode(lat: number, lon: number, options: RangeReverseOptions = {}): Promise<RangeReverseResult> {
		if (
			!Number.isFinite(lat) ||
			!Number.isFinite(lon) ||
			Math.abs(lat) > MAX_ABS_LATITUDE ||
			Math.abs(lon) > MAX_ABS_LONGITUDE
		) {
			throw new RangeError(`RangeReverseGeocoder.reverseGeocode: (${lat}, ${lon}) is not a WGS-84 coordinate`)
		}

		const maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES
		const maxApproximateKm = options.maxApproximateKm ?? DEFAULT_MAX_APPROXIMATE_KM
		const codeMaps = await this.#codeMaps()
		const candidates = await this.#queryH3Candidates(lat, lon, maxCandidates)

		let winner: AdminPlaceRow | null = null
		let winnerConfirmed = false
		const pointOnly: AdminPlaceRow[] = []

		for (const candidate of candidates) {
			const contains = await this.#containsPoint(candidate, lon, lat)

			if (contains === true) {
				winner = candidate
				winnerConfirmed = true

				break
			}

			if (contains === null) {
				pointOnly.push(candidate)
			}
		}

		if (!winner) {
			let bestKm = Infinity

			for (const candidate of pointOnly) {
				const km = haversine(lat, lon, candidate.lat, candidate.lon)

				if (km < bestKm) {
					bestKm = km
					winner = candidate
				}
			}
		}

		let current = winner
		let currentConfirmed = winnerConfirmed
		let currentDistanceKm = current && !currentConfirmed ? haversine(lat, lon, current.lat, current.lon) : null

		// Refine into a polygon-less child locality within `maxApproximateKm` when one exists.
		const refined = await this.#refineCentroidChild(lat, lon, current, codeMaps, maxApproximateKm, options.placetypes)

		if (refined) {
			current = refined.row
			currentConfirmed = false
			currentDistanceKm = refined.distanceKm
		}

		if (!current) {
			return { containment: "approximate", hierarchy: [] }
		}

		const hierarchy = await this.#assembleHierarchy(current, winner, currentDistanceKm, codeMaps)

		const filtered = options.placetypes?.length
			? hierarchy.filter((place) => options.placetypes!.includes(place.placetype))
			: hierarchy

		filtered.sort((a, b) => placetypeDepth(b.placetype) - placetypeDepth(a.placetype) || a.id - b.id)

		return {
			containment: currentConfirmed ? "polygon" : "approximate",
			hierarchy: filtered,
		}
	}

	async #queryH3Candidates(lat: number, lon: number, limit: number): Promise<AdminPlaceRow[]> {
		const cells = ADMIN_H3_RESOLUTIONS.map((resolution) => shortCellToInt(latLngToCell(lat, lon, resolution)))
		const placeholders = cells.map(() => "?").join(", ")

		const sql =
			`SELECT p.spr_id, p.name, p.placetype_id, p.country_id, p.parent_id, p.lat, p.lon, p.area_deg2, p.has_polygon ` +
			`FROM admin_h3_cell c JOIN admin_place p ON p.spr_id = c.spr_id ` +
			`WHERE c.h3_cell IN (${placeholders}) ` +
			`AND ? BETWEEN c.min_lat AND c.max_lat ` +
			`AND ((c.min_lon <= c.max_lon AND ? BETWEEN c.min_lon AND c.max_lon) ` +
			`OR (c.min_lon > c.max_lon AND (? >= c.min_lon OR ? <= c.max_lon))) ` +
			`ORDER BY c.area_deg2 ASC, c.spr_id ASC LIMIT ?`

		const rawRows = await this.#database.query<AdminPlaceRow>(sql, [...cells, lat, lon, lon, lon, limit * 2])
		const seen = new Set<number>()
		const deduplicated: AdminPlaceRow[] = []

		for (const row of rawRows) {
			const sprID = Number(row.spr_id)

			if (seen.has(sprID)) continue

			seen.add(sprID)

			deduplicated.push({
				spr_id: sprID,
				name: String(row.name),
				placetype_id: Number(row.placetype_id),
				country_id: Number(row.country_id),
				parent_id: row.parent_id != null ? Number(row.parent_id) : null,
				lat: Number(row.lat),
				lon: Number(row.lon),
				area_deg2: Number(row.area_deg2),
				has_polygon: Number(row.has_polygon),
			})

			if (deduplicated.length >= limit) break
		}

		return deduplicated
	}

	async #containsPoint(candidate: AdminPlaceRow, lon: number, lat: number): Promise<boolean | null> {
		if (!this.#polygons || candidate.has_polygon === 0) return null

		const geometry = await this.#polygons.get(candidate.spr_id)

		if (!geometry) return null

		const rings = arealPolygons(geometry)

		if (!rings?.length) return null

		if (pointInMultiPolygon(lon, lat, rings)) return true

		// Handle unsplit rings crossing ±180° by shifting negative longitudes into [180, 360].
		const hasWrappedEdge = rings.some((polygon) =>
			polygon.some((ring) => {
				for (let i = 1; i < ring.length; i++) {
					if (Math.abs((ring[i]![0] ?? 0) - (ring[i - 1]![0] ?? 0)) > MAX_ABS_LONGITUDE) {
						return true
					}
				}

				return false
			})
		)

		if (!hasWrappedEdge) return false

		const shiftedLon = lon < 0 ? lon + FULL_CIRCLE_DEG : lon

		const shiftedRings = rings.map((polygon) =>
			polygon.map((ring) =>
				ring.map(([x, y]) => [x != null && x < 0 ? x + FULL_CIRCLE_DEG : (x ?? 0), y ?? 0] as const)
			)
		)

		return pointInMultiPolygon(shiftedLon, lat, shiftedRings)
	}

	async #refineCentroidChild(
		lat: number,
		lon: number,
		parent: AdminPlaceRow | null,
		codeMaps: CodeMaps,
		maxApproximateKm: number,
		allowedPlacetypes?: readonly string[]
	): Promise<{ row: AdminPlaceRow; distanceKm: number } | null> {
		const parentDepth = parent ? placetypeDepth(codeMaps.idToPlacetype.get(parent.placetype_id) ?? "") : 0
		const origin = latLngToCell(lat, lon, ADMIN_CENTROID_H3_RESOLUTION)
		const cells = gridDisk(origin, CENTROID_DISK_RADIUS).map((cell) => shortCellToInt(cell))
		const placeholders = cells.map(() => "?").join(", ")

		const candidates = await this.#database.query<AdminCentroidRow>(
			`SELECT spr_id, placetype_id, lat, lon FROM admin_centroid_h3 WHERE h3_res5 IN (${placeholders}) LIMIT ?`,
			[...cells, CENTROID_QUERY_LIMIT]
		)

		if (!candidates.length) return null

		const ranked = candidates
			.map((row) => ({
				sprID: Number(row.spr_id),
				placetype: codeMaps.idToPlacetype.get(Number(row.placetype_id)) ?? "",
				distanceKm: haversine(lat, lon, Number(row.lat), Number(row.lon)),
			}))
			.filter((entry) => {
				if (entry.distanceKm > maxApproximateKm) return false

				if (placetypeDepth(entry.placetype) <= parentDepth) return false

				if (allowedPlacetypes?.length && !allowedPlacetypes.includes(entry.placetype)) return false

				return true
			})
			.toSorted((a, b) => placetypeDepth(b.placetype) - placetypeDepth(a.placetype) || a.distanceKm - b.distanceKm)

		if (!ranked.length) return null

		const ids = ranked.map((entry) => entry.sprID)
		const rowsByID = await this.#loadPlacesByID(ids)

		for (const entry of ranked) {
			const row = rowsByID.get(entry.sprID)

			if (!row) continue

			if (!parent) {
				return { row, distanceKm: entry.distanceKm }
			}

			if (row.country_id !== parent.country_id) continue

			if (await this.#descendsFrom(row, parent.spr_id)) {
				return { row, distanceKm: entry.distanceKm }
			}
		}

		return null
	}

	async #descendsFrom(row: AdminPlaceRow, ancestorID: number): Promise<boolean> {
		if (row.parent_id === ancestorID) return true

		if (this.#ancestors) {
			const ancestors = await this.#ancestors.ancestorsForPlace(row.spr_id)

			if (ancestors.some((entry) => entry.id === ancestorID)) return true
		}

		let cursor = row.parent_id
		const visited = new Set<number>([row.spr_id])

		for (let step = 0; step < MAX_PARENT_WALK_DEPTH && cursor != null; step++) {
			if (cursor === ancestorID) return true

			if (visited.has(cursor)) break

			visited.add(cursor)
			const loaded = (await this.#loadPlacesByID([cursor])).get(cursor)

			cursor = loaded?.parent_id ?? null
		}

		return false
	}

	async #assembleHierarchy(
		deepest: AdminPlaceRow,
		rootWinner: AdminPlaceRow | null,
		deepestDistanceKm: number | null,
		codeMaps: CodeMaps
	): Promise<RangeReversePlace[]> {
		const byID = new Map<number, RangeReversePlace>()

		const toPlace = (row: AdminPlaceRow, distanceKm: number | null): RangeReversePlace => ({
			id: row.spr_id,
			name: row.name,
			placetype: codeMaps.idToPlacetype.get(row.placetype_id) ?? "",
			country: codeMaps.idToCountry.get(row.country_id) ?? "",
			lat: row.lat,
			lon: row.lon,
			distanceKm,
		})

		byID.set(deepest.spr_id, toPlace(deepest, deepestDistanceKm))

		const roots = rootWinner && rootWinner.spr_id !== deepest.spr_id ? [deepest, rootWinner] : [deepest]

		for (const seed of roots) {
			if (!byID.has(seed.spr_id)) {
				byID.set(seed.spr_id, toPlace(seed, null))
			}

			await this.#appendAncestors(seed, byID, codeMaps)
		}

		return [...byID.values()]
	}

	async #appendAncestors(seed: AdminPlaceRow, byID: Map<number, RangeReversePlace>, codeMaps: CodeMaps): Promise<void> {
		const country = codeMaps.idToCountry.get(seed.country_id) ?? ""

		if (this.#ancestors) {
			const ancestors = await this.#ancestors.ancestorsForPlace(seed.spr_id)
			const missingIDs = ancestors.map((entry) => entry.id).filter((id) => !byID.has(id))
			const hydrated = missingIDs.length ? await this.#loadPlacesByID(missingIDs) : new Map<number, AdminPlaceRow>()

			for (const entry of ancestors) {
				if (byID.has(entry.id)) continue

				const row = hydrated.get(entry.id)

				byID.set(entry.id, {
					id: entry.id,
					name: row?.name ?? entry.name,
					placetype: row ? (codeMaps.idToPlacetype.get(row.placetype_id) ?? entry.placetype) : entry.placetype,
					country: row ? (codeMaps.idToCountry.get(row.country_id) ?? country) : country,
					lat: row?.lat ?? seed.lat,
					lon: row?.lon ?? seed.lon,
					distanceKm: null,
				})
			}
		}

		// Also walk `admin_place.parent_id` so hierarchies stay complete when `candidate.db` lacks a row.
		let cursor = seed.parent_id
		const visited = new Set<number>([seed.spr_id])

		for (let step = 0; step < MAX_PARENT_WALK_DEPTH && cursor != null; step++) {
			if (visited.has(cursor)) break

			visited.add(cursor)
			const row = (await this.#loadPlacesByID([cursor])).get(cursor)

			if (!row) break

			if (!byID.has(row.spr_id)) {
				byID.set(row.spr_id, {
					id: row.spr_id,
					name: row.name,
					placetype: codeMaps.idToPlacetype.get(row.placetype_id) ?? "",
					country: codeMaps.idToCountry.get(row.country_id) ?? "",
					lat: row.lat,
					lon: row.lon,
					distanceKm: null,
				})
			}

			cursor = row.parent_id
		}
	}

	async #loadPlacesByID(ids: readonly number[]): Promise<Map<number, AdminPlaceRow>> {
		if (!ids.length) return new Map()

		const unique = [...new Set(ids)]
		const placeholders = unique.map(() => "?").join(", ")

		const rows = await this.#database.query<AdminPlaceRow>(
			`SELECT spr_id, name, placetype_id, country_id, parent_id, lat, lon, area_deg2, has_polygon ` +
				`FROM admin_place WHERE spr_id IN (${placeholders})`,
			unique
		)

		const map = new Map<number, AdminPlaceRow>()

		for (const row of rows) {
			const sprID = Number(row.spr_id)

			map.set(sprID, {
				spr_id: sprID,
				name: String(row.name),
				placetype_id: Number(row.placetype_id),
				country_id: Number(row.country_id),
				parent_id: row.parent_id != null ? Number(row.parent_id) : null,
				lat: Number(row.lat),
				lon: Number(row.lon),
				area_deg2: Number(row.area_deg2),
				has_polygon: Number(row.has_polygon),
			})
		}

		return map
	}
}
