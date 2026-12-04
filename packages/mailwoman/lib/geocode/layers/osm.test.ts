// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { createLayerManifestTable, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import {
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterEach, describe, expect, it, vi } from "vitest"

import { openOSMPOIs, openOSMStreets } from "#geocode/layers/osm"
import { loadForkEntityDeps } from "#geocode/session/layers"

function osmManifest(name: string) {
	return {
		name,
		version: "2026-10-26",
		schemaVersion: 1,
		tier: LayerTier.BuildLocal,
		license: "ODbL-1.0",
		attribution: "© OpenStreetMap contributors",
		source: "openstreetmap:lu",
		sourceVintage: "2026-10-26",
		buildCmd: "test",
		buildSHA: "0123456789abcdef",
		freshnessPolicy: "sealed" as const,
		spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
		createdAt: "2026-12-04T00:00:00Z",
		sourceRecords: null,
		sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
		sourceSHA256: "b".repeat(64),
		sourceFilename: "planet-261026.osm.pbf",
		sourceSnapshotDate: "2026-10-26",
		transformations: ["test"],
	}
}

async function seedOSMStreetsAndPOIs(dataRoot: ReturnType<Awaited<ReturnType<typeof temporaryDirectory>>["path"]>) {
	const osmDir = dataRoot("db", "osm")

	await makeDirectories(osmDir)

	{
		using db = new DatabaseClient<StreetTableDatabase>(osmDir("streets.db"))

		db.exec(STREET_TABLE_DDL)

		db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
			1,
			"Grand-Rue",
			49.9332,
			6.2065,
			400,
			stringifyJSON([49.9332, 6.2065])
		)

		const grandRueKey = String(normalizeStreetForKey("Grand-Rue"))

		db.prepare(
			"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
		).run(grandRueKey, 1, 49.93, 49.94, 6.2, 6.21)

		db.prepare(
			"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
		).run(grandRueKey, 101_811_727, 1, 49.9332, 6.2065)

		await createLayerManifestTable(db)
		await writeLayerManifest(db, osmManifest("osm-streets-lu"))
	}

	{
		using db = new DatabaseClient<POIDatabase>(osmDir("poi-osm.db"))

		await createPOIStagingTables(db)
		await createPOITable(db)
		createPOISearchFTS(db)

		db.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)").run(1, "hotel")

		db.prepare(
			"INSERT INTO poi (h3_cell, category_id, neg_rank, rowid_key, name, name_key, brand_wikidata, latitude, longitude, country, confidence, gers_id, street) " +
				"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		).run(
			556_614_073_712_639,
			1,
			-1,
			1,
			"Hôtel Wemperhardt",
			"hotel wemperhardt",
			null,
			50.14937,
			6.05557,
			"LU",
			1,
			null,
			null
		)

		db.prepare("INSERT INTO poi_search (name_key) VALUES (?)").run("hotel wemperhardt")

		await createLayerManifestTable(db)
		await writeLayerManifest(db, osmManifest("osm-poi-lu"))
	}
}

describe("OSM streets.db and poi-osm.db auto-wiring and obligation refusal", () => {
	afterEach(() => {
		vi.unstubAllEnvs()
	})

	it("auto-opens db/osm/streets.db and db/osm/poi-osm.db with manifest release tags via loadForkEntityDeps", async () => {
		await using dir = await temporaryDirectory("osm-layer-auto-")
		const dataRoot = dir.path("data")

		await seedOSMStreetsAndPOIs(dataRoot)

		const probe = await loadForkEntityDeps({ dataRoot, forkEntity: true })

		try {
			const streetLookup = probe.deps.osmStreetTable?.("lu")

			expect(streetLookup).not.toBeNull()

			expect(streetLookup?.find({ street: "Grand-Rue", places: [101_811_727] })).toMatchObject({
				lat: 49.9332,
				source: "openstreetmap:lu",
				release: "2026-10-26",
			})

			expect(probe.deps.osmPOILookup).toBeDefined()
			expect(probe.deps.osmPOILookup?.release).toBe("2026-10-26")

			const hits = probe.deps.osmPOILookup?.search({ name: "Hôtel Wemperhardt", country: "LU", limit: 5 })

			expect(hits).toHaveLength(1)
			expect(hits?.[0]?.name).toBe("Hôtel Wemperhardt")
		} finally {
			probe.handle?.[Symbol.dispose]()
		}
	})

	it("refuses db/osm/streets.db and db/osm/poi-osm.db when MAILWOMAN_REFUSE_OBLIGATIONS=share-alike", async () => {
		await using dir = await temporaryDirectory("osm-layer-refuse-")
		const dataRoot = dir.path("data")

		await seedOSMStreetsAndPOIs(dataRoot)

		vi.stubEnv("MAILWOMAN_REFUSE_OBLIGATIONS", "share-alike")

		await expect(openOSMStreets(dataRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(openOSMPOIs(dataRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(loadForkEntityDeps({ dataRoot, forkEntity: true })).rejects.toThrow(/ODbL-1\.0|share-alike/i)
	})
})
