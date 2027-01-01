// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { parseGeoPackagePolyline, streamGeoPackageFeatures } from "#tools/pipeline/streets/geopackage"
import { encodeWKBLineString, encodeWKBMultiLineString, wrapGeoPackageBlob } from "#tools/pipeline/streets/test-kit"

describe("streamGeoPackageFeatures", () => {
	it("decodes GeoPackage LineString, LineStringZ, MultiLineString, EWKB SRID, and big-endian blobs via node:sqlite", async () => {
		await using directory = await temporaryDirectory("gpkg-streets-")
		const gpkgPath = directory.path("nz-roads.gpkg")

		{
			using db = new DatabaseClient<Record<string, unknown>>(gpkgPath)

			db.exec(`
				CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL);
				CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL);
				INSERT INTO gpkg_contents VALUES ('nz_road_centrelines', 'features');
				INSERT INTO gpkg_geometry_columns VALUES ('nz_road_centrelines', 'geom');
				CREATE TABLE nz_road_centrelines (
					id INTEGER PRIMARY KEY,
					full_road_name TEXT,
					full_road_name_ascii TEXT,
					geom BLOB
				);
			`)

			const insert = db.prepare("INSERT INTO nz_road_centrelines VALUES (?, ?, ?, ?)")

			insert.run(
				1,
				"Te Ara o Te Rā",
				"Te Ara o Te Ra",
				wrapGeoPackageBlob(
					encodeWKBLineString(
						[
							[174.7762, -41.2865],
							[174.7772, -41.2855],
						],
						{ hasZ: true }
					),
					{ withEnvelope: true }
				)
			)

			insert.run(
				2,
				"Lambton Quay",
				null,
				wrapGeoPackageBlob(
					encodeWKBMultiLineString(
						[
							[
								[174.7762, -41.2865],
								[174.776, -41.284],
							],
							[
								[174.776, -41.284],
								[174.7758, -41.282],
							],
						],
						{ littleEndian: false }
					)
				)
			)

			insert.run(3, "Empty Track", null, wrapGeoPackageBlob(Buffer.alloc(0), { empty: true }))
		}

		const features = await Array.fromAsync(streamGeoPackageFeatures(gpkgPath))

		expect(features).toHaveLength(3)
		expect(features[0]?.properties["full_road_name"]).toBe("Te Ara o Te Rā")
		expect(features[0]?.geometry?.start).toEqual({ lat: -41.2865, lon: 174.7762 })
		expect(features[0]?.geometry?.meters).toBeGreaterThan(100)
		expect(features[1]?.properties["full_road_name"]).toBe("Lambton Quay")
		expect(features[1]?.geometry?.start).toEqual({ lat: -41.2865, lon: 174.7762 })
		expect(features[1]?.geometry?.end).toEqual({ lat: -41.282, lon: 174.7758 })
		expect(features[2]?.geometry).toBeNull()

		const ewkb = parseGeoPackagePolyline(
			encodeWKBLineString(
				[
					[2.33, 48.86],
					[2.34, 48.87],
				],
				{ hasZ: true, srid: 4326 }
			)
		)

		expect(ewkb?.start).toEqual({ lat: 48.86, lon: 2.33 })
		expect(ewkb?.end).toEqual({ lat: 48.87, lon: 2.34 })
	})
})
