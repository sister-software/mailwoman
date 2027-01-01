// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { stampLayerManifest } from "@mailwoman/gazetteer/tools/pipeline/manifest/stamp-manifest"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import {
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { loadForkEntityDeps, STRUCTURES_DATABASE_FILE } from "#geocode/session/layers"

async function buildPOIFixture(
	path: PathBuilder,
	row: { name: string; lat: number; lon: number; country: string },
	manifest: { name: string; version: string; source: string; license: string }
): Promise<void> {
	{
		using db = new DatabaseClient<POIDatabase>(path)

		await createPOITable(db)
		await createPOIStagingTables(db)

		const cell = shortCellToInt(latLngToCell(row.lat, row.lon, 9))

		await db.insertInto("poi_category_codes").values({ id: 1, category: "public_building" }).execute()

		await db
			.insertInto("poi")
			.values({
				h3_cell: cell,
				category_id: 1,
				rowid_key: 1,
				brand_wikidata: null,
				name: row.name,
				name_key: normalizeLocalityForKey(row.name),
				latitude: row.lat,
				longitude: row.lon,
				country: row.country,
				confidence: 0.95,
				neg_rank: -1,
				gers_id: null,
			})
			.execute()

		createPOISearchFTS(db)
	}

	await stampLayerManifest(path, {
		name: manifest.name,
		version: manifest.version,
		schemaVersion: 1,
		tier: LayerTier.Shipped,
		license: manifest.license,
		source: manifest.source,
		sourceVintage: manifest.version,
		buildCmd: "test",
		buildSHA: "abc1234",
		freshnessPolicy: LayerFreshnessPolicy.Sealed,
		spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
		createdAt: "2026-12-01T00:00:00Z",
		attribution: null,
		sourceRecords: null,
	})
}

describe("loadForkEntityDeps merged lookup provenance", () => {
	it("preserves per-hit source and license when merging poi.db and structures.db", async () => {
		await using scratch = await temporaryDirectory("mw-layers-provenance-")
		const poiDir = scratch.path("db", "poi")

		await makeDirectories(poiDir)

		const poiPath = poiDir("poi.db")
		const structuresPath = poiDir(STRUCTURES_DATABASE_FILE)

		await buildPOIFixture(
			poiPath,
			{ name: "Overture Cafe", lat: 47.61, lon: -122.33, country: "US" },
			{ name: "poi", version: "2026-11-18", source: "overture:places", license: "CDLA-Permissive-2.0" }
		)

		await buildPOIFixture(
			structuresPath,
			{ name: "Federal Courthouse", lat: 47.62, lon: -122.34, country: "US" },
			{ name: "structures", version: "2026-12-01", source: "structures:us-hifld", license: "CC0-1.0" }
		)

		const loaded = await loadForkEntityDeps({ dataRoot: scratch.path, forkEntity: true })

		try {
			const lookup = loaded.deps.poiLookup

			expect(lookup).toBeDefined()
			// Distinct sources/licenses/releases across merged layers must not stamp [0]'s metadata globally.
			expect(lookup?.source).toBeNull()
			expect(lookup?.license).toBeNull()
			expect(lookup?.release).toBeNull()

			const overtureHits = lookup!.search({ name: "Overture Cafe" })
			const structureHits = lookup!.search({ name: "Federal Courthouse" })

			expect(overtureHits).toHaveLength(1)
			expect(overtureHits[0]?.source).toBe("overture:places")
			expect(overtureHits[0]?.license).toBe("CDLA-Permissive-2.0")

			expect(structureHits).toHaveLength(1)
			expect(structureHits[0]?.source).toBe("structures:us-hifld")
			expect(structureHits[0]?.license).toBe("CC0-1.0")
		} finally {
			loaded.handle?.[Symbol.dispose]()
		}
	})
})
