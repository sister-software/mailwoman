// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build the nuts polygon DB from a Eurostat gisco nuts GeoJSON (`NUTS_RG_*_4326.geojson`:
 *   features of `{ properties: { NUTS_ID, LEVL_CODE }, geometry: Polygon|MultiPolygon }`).
 *
 *   One row per region, with its level and bounding box for the lookup's prefilter.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { GeoFeature, InferGeoFeatureCollection, MultiPolygonLiteral, PolygonLiteral } from "@mailwoman/spatial"
import type { MultiPolygonRings } from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import type { NUTSDatabase } from "#schema"

interface NUTSProperties {
	NUTS_ID: string
	LEVL_CODE: number
}

export type NUTSFeature = GeoFeature<PolygonLiteral | MultiPolygonLiteral, NUTSProperties>

/**
 * Read the nuts GeoJSON at `geojsonPath` and write the polygon DB to `dbPath`.
 */
export async function buildNUTSDB(geojsonPath: string, dbPath: string): Promise<{ regions: number }> {
	const data = await readLocalJSONFile<InferGeoFeatureCollection<NUTSFeature>>(geojsonPath)

	using db = new DatabaseClient<NUTSDatabase>(dbPath)

	db.exec("DROP TABLE IF EXISTS nuts_regions")

	// `nutsId` is a string interface with every shipped nuts.db — the acronym-casing convention
	// applies to TS identifiers rather than DB columns (readers alias it: `select nutsId AS nutsID`).
	db.exec(
		"CREATE TABLE nuts_regions (nutsId TEXT NOT NULL, level INTEGER, minLat REAL, maxLat REAL, minLon REAL, maxLon REAL, geom TEXT NOT NULL)"
	)

	const insert = db.prepare(
		"INSERT INTO nuts_regions (nutsId, level, minLat, maxLat, minLon, maxLon, geom) VALUES (?,?,?,?,?,?,?)"
	)

	db.exec("BEGIN")

	for (const feature of data.features) {
		const polygons: MultiPolygonRings =
			feature.geometry.type === "Polygon" ? [feature.geometry.coordinates] : feature.geometry.coordinates

		let minLat = 90
		let maxLat = -90
		let minLon = 180
		let maxLon = -180

		for (const polygon of polygons) {
			for (const ring of polygon) {
				for (const point of ring) {
					const lon = point[0]!
					const lat = point[1]!

					if (lat < minLat) {
						minLat = lat
					}

					if (lat > maxLat) {
						maxLat = lat
					}

					if (lon < minLon) {
						minLon = lon
					}

					if (lon > maxLon) {
						maxLon = lon
					}
				}
			}
		}

		insert.run(
			feature.properties.NUTS_ID,
			feature.properties.LEVL_CODE,
			minLat,
			maxLat,
			minLon,
			maxLon,
			stringifyJSON(polygons)
		)
	}

	db.exec("COMMIT")
	db.exec("CREATE INDEX idx_nuts_level_bbox ON nuts_regions (level, minLat, maxLat, minLon, maxLon)")

	return { regions: data.features.length }
}
