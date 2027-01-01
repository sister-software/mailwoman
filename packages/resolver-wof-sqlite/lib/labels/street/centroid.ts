// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file SQLite implementation of core's `StreetCentroidLookup`.
 */

import type { StreetCentroidHit, StreetCentroidLookup } from "@mailwoman/core/resolver"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import type { StreetCentroidDatabase } from "#labels/street/centroid/schema"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	type NameKey,
	type StreetKey,
	streetLocaleForSurface,
	type StreetLocale,
	stripArrondissement,
} from "#labels/street/normalize"
import { hasTable, layerSnapshotDate, prepareGet, type PreparedGet } from "#sqlite-utils"

/**
 * The weighted centroid, extent and provenance an aggregate probe returns;
 * `lat` is null when no row matched.
 */
interface AggRow {
	lat: number | null
	lon: number | null
	min_lat: number | null
	max_lat: number | null
	min_lon: number | null
	max_lon: number | null
	source: string | null
	release: string | null
}

/**
 * The aggregate columns that weight each row's centroid by `point_count` to
 * reconstruct the combined centroid.
 */
const AGG_SELECT =
	"SUM(lat * point_count) / SUM(point_count) AS lat, " +
	"SUM(lon * point_count) / SUM(point_count) AS lon, " +
	"MIN(min_lat) AS min_lat, MAX(max_lat) AS max_lat, MIN(min_lon) AS min_lon, MAX(max_lon) AS max_lon, " +
	"MAX(source) AS source, MAX(release) AS release"

/**
 * Half the bounding-box diagonal in meters, used as a coarse uncertainty radius for a street centroid.
 */
function extentRadiusM(minLat: number, maxLat: number, minLon: number, maxLon: number): number {
	return Math.round(haversine(minLat, minLon, maxLat, maxLon) * 500)
}

/**
 * Finds a street's centroid and extent-based uncertainty by street name,
 * scoped by postcode and then by base commune.
 */
export class StreetCentroidSqliteLookup implements StreetCentroidLookup {
	readonly #db: DatabaseClient<StreetCentroidDatabase>
	readonly #locale: StreetLocale
	readonly #sourceSnapshotDate: string | null
	readonly #byPostcode: PreparedGet<[postcode: string, street: StreetKey], AggRow> | undefined
	readonly #byLocality: PreparedGet<[locality: NameKey, street: StreetKey], AggRow> | undefined
	readonly #streetsByPostcode: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #streetsByLocality: ReturnType<DatabaseClient["prepare"]> | undefined

	/**
	 * @param opts.streetLocale The street locale the extract was built under.
	 * A mismatch makes every key miss.
	 */
	constructor(dbPath: PathBuilderLike, opts: { streetLocale: StreetLocale }) {
		this.#db = new DatabaseClient<StreetCentroidDatabase>(dbPath, { readOnly: true })
		this.#locale = opts.streetLocale
		this.#sourceSnapshotDate = layerSnapshotDate(this.#db)

		// An extract without a `street_centroid` table makes every lookup miss.
		if (hasTable(this.#db, "street_centroid")) {
			this.#byPostcode = prepareGet(
				this.#db,
				`SELECT ${AGG_SELECT} FROM street_centroid WHERE postcode = ? AND street_norm = ?`
			)

			this.#byLocality = prepareGet(
				this.#db,
				`SELECT ${AGG_SELECT} FROM street_centroid WHERE locality_base = ? AND street_norm = ?`
			)

			this.#streetsByPostcode = this.#db.prepare(
				"SELECT DISTINCT street_norm FROM street_centroid WHERE postcode = ? LIMIT 500"
			)

			this.#streetsByLocality = this.#db.prepare(
				"SELECT DISTINCT street_norm FROM street_centroid WHERE locality_base = ? LIMIT 500"
			)
		}
	}

	find(query: { street: string; postcode?: string; locality?: string }): StreetCentroidHit | null {
		if (!this.#byPostcode || !this.#byLocality) return null
		const streetNorm = normalizeStreetForKeyLocale(query.street, streetLocaleForSurface(query.street, this.#locale))

		if (!streetNorm) return null

		let row: AggRow | null = null

		if (query.postcode?.trim()) {
			row = this.#byPostcode(query.postcode.trim(), streetNorm)
		}

		if ((!row || row.lat == null) && query.locality?.trim()) {
			const base = stripArrondissement(normalizeLocalityForKey(query.locality))
			row = this.#byLocality(base, streetNorm)
		}

		if (!row || row.lat == null || row.lon == null) return null

		return {
			lat: row.lat,
			lon: row.lon,
			uncertaintyM: extentRadiusM(row.min_lat!, row.max_lat!, row.min_lon!, row.max_lon!),
			source: row.source ?? "",
			release: row.release ?? "",
			...(this.#sourceSnapshotDate ? { sourceSnapshotDate: this.#sourceSnapshotDate } : {}),
		}
	}

	listStreets(scope: { postcode?: string; locality?: string }): string[] {
		if (!this.#streetsByPostcode || !this.#streetsByLocality) return []

		if (scope.postcode?.trim()) {
			const rows = allRows<{ street_norm: string }>(this.#streetsByPostcode, scope.postcode.trim())

			if (rows.length) return rows.map((row) => String(row.street_norm))
		}

		if (scope.locality?.trim()) {
			const base = stripArrondissement(normalizeLocalityForKey(scope.locality))

			if (base) {
				const rows = allRows<{ street_norm: string }>(this.#streetsByLocality, base)

				return rows.map((row) => String(row.street_norm))
			}
		}

		return []
	}

	[Symbol.dispose](): void {
		this.#db[Symbol.dispose]()
	}
}
