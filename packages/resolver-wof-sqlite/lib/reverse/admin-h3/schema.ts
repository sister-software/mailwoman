// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Schema and multi-resolution H3 indexing helpers for the `admin-h3.db` reverse sidecar.
 *
 * `admin-h3.db` replaces SQLite R*Tree virtual tables with plain clustered B-trees
 * so `wa-sqlite` in Cloudflare Workers and browsers can answer polygon-confirmed
 * administrative reverse geocoding over byte-range reads.
 */

import { shortCellToInt } from "@mailwoman/spatial"
import { arealPolygons } from "@mailwoman/spatial/geometries/polygon"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { type H3Cell, latLngToCell, POLYGON_TO_CELLS_FLAGS, polygonToCellsExperimental } from "@sister.software/h3"

/**
 * Multi-resolution H3 ladder queried on every reverse lookup, coarsest to finest.
 *
 * `shortCellToInt` encodes the resolution in trailing `0b111` digits, so cells from all
 * four resolutions share one `admin_h3_cell` primary key without collisions.
 */
export const ADMIN_H3_RESOLUTIONS = [0, 2, 4, 6] as const

/**
 * Resolution ladder tried from finest to coarsest during build so small features stay tight
 * at res 6 while larger counties, states, and countries step up to keep fan-out bounded.
 */
const BUILD_RESOLUTIONS_FINEST_FIRST = [6, 4, 2, 0] as const

/**
 * Maximum cells emitted for one polygon before stepping up to the next coarser resolution.
 */
export const ADMIN_H3_MAX_CELLS = 24

/**
 * H3 resolution used in `admin_centroid_h3` for polygon-less child locality refinement.
 */
export const ADMIN_CENTROID_H3_RESOLUTION = 5

const ANTIMERIDIAN_JUMP_DEG = 180
const FULL_CIRCLE_DEG = 360
const MIN_AREA_DEG2 = 1e-10

/**
 * DDL statements that create an empty `admin-h3.db` schema.
 */
export const ADMIN_H3_SCHEMA_STATEMENTS: readonly string[] = [
	`CREATE TABLE country_codes (
		id INTEGER PRIMARY KEY,
		code TEXT NOT NULL UNIQUE
	)`,
	`CREATE TABLE placetype_codes (
		id INTEGER PRIMARY KEY,
		placetype TEXT NOT NULL UNIQUE
	)`,
	`CREATE TABLE admin_place (
		spr_id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		placetype_id INTEGER NOT NULL,
		country_id INTEGER NOT NULL,
		parent_id INTEGER,
		lat REAL NOT NULL,
		lon REAL NOT NULL,
		area_deg2 REAL NOT NULL,
		has_polygon INTEGER NOT NULL
	) WITHOUT ROWID`,
	`CREATE TABLE admin_h3_cell (
		h3_cell INTEGER NOT NULL,
		area_deg2 REAL NOT NULL,
		spr_id INTEGER NOT NULL,
		min_lat REAL NOT NULL,
		max_lat REAL NOT NULL,
		min_lon REAL NOT NULL,
		max_lon REAL NOT NULL,
		PRIMARY KEY (h3_cell, area_deg2, spr_id)
	) WITHOUT ROWID`,
	`CREATE TABLE admin_centroid_h3 (
		h3_res5 INTEGER NOT NULL,
		spr_id INTEGER NOT NULL,
		placetype_id INTEGER NOT NULL,
		lat REAL NOT NULL,
		lon REAL NOT NULL,
		PRIMARY KEY (h3_res5, spr_id)
	) WITHOUT ROWID`,
]

/**
 * Antimeridian-aware bounding box for one indexed place.
 *
 * When `minLon > maxLon`, the box wraps across `±180°` longitude and contains
 * every longitude `lon >= minLon || lon <= maxLon`.
 */
export interface AdminPlaceBounds {
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
	areaDeg2: number
}

/**
 * Computed multi-resolution H3 index entry for one polygon-backed place.
 */
export interface IndexedAdminPolygon {
	resolution: number
	cells: number[]
	bounds: AdminPlaceBounds
}

/**
 * Computes an antimeridian-aware bounding box and degree-squared area from `geometry`.
 */
export function computeAdminPolygonBounds(geometry: AreaGeometry): AdminPlaceBounds | null {
	const polygons = arealPolygons(geometry)

	if (!polygons?.length) return null

	let minLat = Infinity
	let maxLat = -Infinity
	let minLonRegular = Infinity
	let maxLonRegular = -Infinity
	let minLonShifted = Infinity
	let maxLonShifted = -Infinity
	let crossesAntimeridian = false
	let vertexCount = 0

	for (const polygon of polygons) {
		const outer = polygon[0]

		if (!outer?.length) continue

		for (let i = 0; i < outer.length; i++) {
			const point = outer[i]
			const lon = point?.[0]
			const lat = point?.[1]

			if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) {
				continue
			}

			vertexCount++

			if (lat < minLat) {
				minLat = lat
			}

			if (lat > maxLat) {
				maxLat = lat
			}

			if (lon < minLonRegular) {
				minLonRegular = lon
			}

			if (lon > maxLonRegular) {
				maxLonRegular = lon
			}

			const shifted = lon < 0 ? lon + FULL_CIRCLE_DEG : lon

			if (shifted < minLonShifted) {
				minLonShifted = shifted
			}

			if (shifted > maxLonShifted) {
				maxLonShifted = shifted
			}

			if (i > 0) {
				const prevLon = outer[i - 1]?.[0]

				if (typeof prevLon === "number" && Math.abs(lon - prevLon) > ANTIMERIDIAN_JUMP_DEG) {
					crossesAntimeridian = true
				}
			}
		}
	}

	if (!vertexCount || !Number.isFinite(minLat) || !Number.isFinite(maxLat)) {
		return null
	}

	const regularSpan = maxLonRegular - minLonRegular
	const shiftedSpan = maxLonShifted - minLonShifted
	const useWrapped = crossesAntimeridian || (regularSpan > ANTIMERIDIAN_JUMP_DEG && shiftedSpan < regularSpan)

	const minLon = useWrapped
		? minLonShifted > ANTIMERIDIAN_JUMP_DEG
			? minLonShifted - FULL_CIRCLE_DEG
			: minLonShifted
		: minLonRegular

	const maxLon = useWrapped
		? maxLonShifted > ANTIMERIDIAN_JUMP_DEG
			? maxLonShifted - FULL_CIRCLE_DEG
			: maxLonShifted
		: maxLonRegular

	const lonSpan = useWrapped ? shiftedSpan : regularSpan
	const latSpan = maxLat - minLat
	const areaDeg2 = Math.max(MIN_AREA_DEG2, Math.max(0, latSpan) * Math.max(0, lonSpan))

	return { minLat, maxLat, minLon, maxLon, areaDeg2 }
}

function collectCellsAtResolution(
	geometry: AreaGeometry,
	resolution: number,
	centroidLat: number,
	centroidLon: number
): H3Cell[] {
	const polygons = arealPolygons(geometry)
	const cells = new Set<H3Cell>()

	if (polygons) {
		for (const polygon of polygons) {
			const mutableRings: number[][][] = polygon.map((ring) => ring.map((point) => [point[0] ?? 0, point[1] ?? 0]))

			try {
				const filled = polygonToCellsExperimental(
					mutableRings,
					resolution,
					POLYGON_TO_CELLS_FLAGS.containmentOverlapping,
					true
				)

				for (const cell of filled) {
					cells.add(cell)
				}
			} catch {
				// Fall back to vertex and centroid sampling below if a degenerate ring rejects polyfill.
			}

			const outer = polygon[0]

			if (outer?.length) {
				for (const point of outer) {
					const lon = point[0]
					const lat = point[1]

					if (typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon)) {
						cells.add(latLngToCell(lat, lon, resolution))
					}
				}
			}
		}
	}

	if (Number.isFinite(centroidLat) && Number.isFinite(centroidLon)) {
		cells.add(latLngToCell(centroidLat, centroidLon, resolution))
	}

	return [...cells]
}

/**
 * Indexes one polygon-backed place at the finest resolution in `{ 6, 4, 2, 0 }` that
 * emits at most {@link ADMIN_H3_MAX_CELLS} cells, always emitting at least one cell.
 */
export function indexPolygonForAdminH3(
	geometry: AreaGeometry,
	centroidLat: number,
	centroidLon: number
): IndexedAdminPolygon | null {
	const bounds = computeAdminPolygonBounds(geometry)

	if (!bounds) return null

	let chosenResolution = 0
	let chosenCells: H3Cell[] = []

	for (const resolution of BUILD_RESOLUTIONS_FINEST_FIRST) {
		const candidateCells = collectCellsAtResolution(geometry, resolution, centroidLat, centroidLon)

		chosenResolution = resolution
		chosenCells = candidateCells

		if (candidateCells.length && candidateCells.length <= ADMIN_H3_MAX_CELLS) {
			break
		}
	}

	if (!chosenCells.length && Number.isFinite(centroidLat) && Number.isFinite(centroidLon)) {
		chosenResolution = 6
		chosenCells = [latLngToCell(centroidLat, centroidLon, 6)]
	}

	const uniqueShort = [...new Set(chosenCells.map((cell) => shortCellToInt(cell)))].toSorted((a, b) => a - b)

	return {
		resolution: chosenResolution,
		cells: uniqueShort,
		bounds,
	}
}
