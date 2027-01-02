// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builder for the `admin-h3.db` reverse-geocoding sidecar.
 *
 * Indexes polygon-backed administrative places into `admin_h3_cell` using the multi-resolution H3
 * ladder `{ 0, 2, 4, 6 }` and indexes polygon-less places into `admin_centroid_h3` at H3 resolution 5.
 */

import { shortCellToInt } from "@mailwoman/spatial"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { latLngToCell } from "@sister.software/h3"
import type { PathBuilderLike } from "path-ts"

import {
	ADMIN_CENTROID_H3_RESOLUTION,
	ADMIN_H3_SCHEMA_STATEMENTS,
	indexPolygonForAdminH3,
} from "#reverse/admin-h3/schema"

const DEFAULT_POINT_AREA_DEG2 = 0.0001

/**
 * One administrative place record fed into {@link writeAdminH3Database}.
 *
 * @public
 */
export interface AdminH3PlaceInput {
	sprID: number
	name: string
	placetype: string
	country: string
	parentID?: number | null
	lat: number
	lon: number
	geometry?: AreaGeometry | null
}

/**
 * Row counts written by {@link writeAdminH3Database}.
 *
 * @public
 */
export interface AdminH3WriteStats {
	places: number
	polygonPlaces: number
	centroidPlaces: number
	h3Cells: number
}

/**
 * Populates an `admin-h3.db` SQLite database from `places` and returns row counts.
 *
 * Creates the schema on an open {@link DatabaseClient} or at `target`.
 *
 * @public
 */
export function writeAdminH3Database(
	target: PathBuilderLike | DatabaseClient<Record<string, unknown>>,
	places: Iterable<AdminH3PlaceInput>
): AdminH3WriteStats {
	const ownsDB = !(target instanceof DatabaseClient)
	const db = ownsDB ? new DatabaseClient<Record<string, unknown>>(target) : target

	try {
		applyBulkWritePragmas(db)

		for (const statement of ADMIN_H3_SCHEMA_STATEMENTS) {
			db.exec(statement)
		}

		const countryIDs = new Map<string, number>()
		const placetypeIDs = new Map<string, number>()

		const insertCountry = db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)")
		const insertPlacetype = db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)")

		const insertPlace = db.prepare(
			"INSERT INTO admin_place (spr_id, name, placetype_id, country_id, parent_id, lat, lon, area_deg2, has_polygon) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		const insertCell = db.prepare(
			"INSERT OR IGNORE INTO admin_h3_cell (h3_cell, area_deg2, spr_id, min_lat, max_lat, min_lon, max_lon) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?)"
		)

		const insertCentroid = db.prepare(
			"INSERT OR IGNORE INTO admin_centroid_h3 (h3_res5, spr_id, placetype_id, lat, lon) VALUES (?, ?, ?, ?, ?)"
		)

		const internCountry = (rawCode: string): number => {
			const code = rawCode.trim().toUpperCase()
			const existing = countryIDs.get(code)

			if (existing != null) return existing

			const nextID = countryIDs.size + 1

			countryIDs.set(code, nextID)
			insertCountry.run(nextID, code)

			return nextID
		}

		const internPlacetype = (rawPlacetype: string): number => {
			const placetype = rawPlacetype.trim().toLowerCase()
			const existing = placetypeIDs.get(placetype)

			if (existing != null) return existing

			const nextID = placetypeIDs.size + 1

			placetypeIDs.set(placetype, nextID)
			insertPlacetype.run(nextID, placetype)

			return nextID
		}

		let placeCount = 0
		let polygonCount = 0
		let centroidCount = 0
		let cellCount = 0

		db.exec("BEGIN")

		try {
			for (const place of places) {
				if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) continue

				const countryID = internCountry(place.country)
				const placetypeID = internPlacetype(place.placetype)
				const indexed = place.geometry ? indexPolygonForAdminH3(place.geometry, place.lat, place.lon) : null
				const hasPolygon = indexed != null ? 1 : 0
				const areaDeg2 = indexed ? indexed.bounds.areaDeg2 : DEFAULT_POINT_AREA_DEG2

				insertPlace.run(
					place.sprID,
					place.name,
					placetypeID,
					countryID,
					place.parentID ?? null,
					place.lat,
					place.lon,
					areaDeg2,
					hasPolygon
				)

				placeCount++

				if (indexed) {
					polygonCount++

					for (const cell of indexed.cells) {
						insertCell.run(
							cell,
							indexed.bounds.areaDeg2,
							place.sprID,
							indexed.bounds.minLat,
							indexed.bounds.maxLat,
							indexed.bounds.minLon,
							indexed.bounds.maxLon
						)

						cellCount++
					}
				} else {
					centroidCount++

					const res5 = shortCellToInt(latLngToCell(place.lat, place.lon, ADMIN_CENTROID_H3_RESOLUTION))

					insertCentroid.run(res5, place.sprID, placetypeID, place.lat, place.lon)
				}
			}

			db.exec("COMMIT")
		} catch (error) {
			db.exec("ROLLBACK")
			throw error
		}

		db.exec("PRAGMA optimize")

		return {
			places: placeCount,
			polygonPlaces: polygonCount,
			centroidPlaces: centroidCount,
			h3Cells: cellCount,
		}
	} finally {
		if (ownsDB) {
			db.destroy()
		}
	}
}
