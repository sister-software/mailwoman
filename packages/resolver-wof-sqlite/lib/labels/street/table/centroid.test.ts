// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { createLayerManifestTable, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { normalizeStreetForKey } from "#labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "#labels/street/table"
import { StreetTableCentroidLookup } from "#labels/street/table/centroid"

describe("StreetTableCentroidLookup", () => {
	it("scopes streets.db lookups by WOF place ID, falls back to near coordinates, and reads layer_manifest release", async () => {
		await using dir = await temporaryDirectory("street-table-centroid-")
		const dbPath = dir.path("streets.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(STREET_TABLE_DDL)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Grand-Rue",
				49.9332,
				6.2065,
				400,
				stringifyJSON([49.9332, 6.2065])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				2,
				"Grand-Rue",
				49.612,
				6.1291,
				500,
				stringifyJSON([49.612, 6.1291])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				3,
				"Rue Unique",
				49.615,
				6.135,
				180,
				stringifyJSON([49.615, 6.135])
			)

			const grandRueKey = String(normalizeStreetForKey("Grand-Rue"))
			const uniqueKey = String(normalizeStreetForKey("Rue Unique"))

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(grandRueKey, 1, 49.93, 49.94, 6.2, 6.21)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(grandRueKey, 2, 49.61, 49.62, 6.12, 6.14)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(uniqueKey, 3, 49.61, 49.62, 6.13, 6.14)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(grandRueKey, 101_811_727, 1, 49.9332, 6.2065)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(grandRueKey, 101_751_765, 2, 49.612, 6.1291)

			await createLayerManifestTable(db)

			await writeLayerManifest(db, {
				name: "osm-streets-lu",
				version: "2026-10-26",
				schemaVersion: 1,
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: "© OpenStreetMap contributors",
				source: "openstreetmap:lu",
				sourceVintage: "2026-10-26",
				buildCmd: "test",
				buildSHA: "0123456789abcdef",
				freshnessPolicy: "sealed",
				spineKeys: { street: { column: "name_key" } },
				createdAt: "2026-12-04T00:00:00Z",
				sourceRecords: null,
				sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
				sourceSHA256: "a".repeat(64),
				sourceFilename: "planet-261026.osm.pbf",
				sourceSnapshotDate: "2026-10-26",
				transformations: ["test"],
			})
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		expect(lookup.source).toBe("openstreetmap:lu")
		expect(lookup.release).toBe("2026-10-26")

		// WOF place ID picks Vianden's Grand-Rue rather than Luxembourg City's.
		const byPlace = lookup.find({ street: "Grand-Rue", places: [101_811_727] })

		expect(byPlace).toEqual({
			lat: 49.9332,
			lon: 6.2065,
			uncertaintyM: 200,
			source: "openstreetmap:lu",
			release: "2026-10-26",
		})

		// Near coordinate picks Luxembourg City's Grand-Rue when WOF place IDs are absent.
		const byNear = lookup.find({ street: "Grand-Rue", near: { lat: 49.6116, lon: 6.1319 } })

		expect(byNear).toEqual({
			lat: 49.612,
			lon: 6.1291,
			uncertaintyM: 250,
			source: "openstreetmap:lu",
			release: "2026-10-26",
		})

		// An ambiguous unscoped lookup returns null, while a unique unscoped lookup succeeds.
		expect(lookup.find({ street: "Grand-Rue" })).toBeNull()
		expect(lookup.find({ street: "Rue Unique" })?.lat).toBe(49.615)
	})
})
