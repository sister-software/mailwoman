// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies `NationalStreetDatabaseProvider` and `openNationalStreetDatabases` on GB OS Open Roads.
 *
 * Admits `OGL-UK-3.0` under `share-alike` and `unresolved` refusals.
 * Rejects share-alike or unmanifested databases under an obligation refusal.
 *
 * Records `os-open-roads:gb` on resolved street-centroid hits.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import {
	ArtifactFormat,
	BuildRecipeName,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	LayerTier,
	ServingRole,
	writeLayerManifest,
	type ArtifactManifest,
} from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname } from "path-ts"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"

import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { isNationalStreetArtifact } from "#geocode/layers/osm"
import { NationalStreetDatabaseProvider, openNationalStreetDatabases } from "#geocode/layers/streets"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

afterEach(() => {
	vi.unstubAllEnvs()
})

async function writeGBStreetsFixture(root: string, options: { license?: string | null } = {}): Promise<string> {
	const path = wofDatabaseRoot(root)("streets-gb-os-open-roads.db").toString()

	await makeDirectories(dirname(path))

	using db = new DatabaseClient<StreetTableDatabase>(path)

	db.exec(STREET_TABLE_DDL)

	const key = String(normalizeStreetForKey("Downing Street"))

	db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
		1,
		"Downing Street",
		51.50339,
		-0.12764,
		220,
		stringifyJSON([51.50339, -0.12764])
	)

	db.prepare(
		"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
	).run(key, 1, 51.502, 51.504, -0.129, -0.126)

	db.prepare(
		"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
	).run(key, 101_750_367, 1, 51.50339, -0.12764)

	if (options.license !== null) {
		await createLayerManifestTable(db)

		const license = options.license ?? "OGL-UK-3.0"

		await writeLayerManifest(db, {
			name: "streets-gb-os-open-roads",
			version: "2026-04",
			schemaVersion: 1,
			tier: license === "ODbL-1.0" ? LayerTier.BuildLocal : LayerTier.Shipped,
			license,
			attribution: "Contains Ordnance Survey data © Crown copyright and database right 2026.",
			source: "os-open-roads:gb",
			sourceVintage: "2026-04",
			buildCmd: "mailwoman gazetteer build streets",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { street: { column: "name_key" }, wofID: "place_id", h3: { column: "h3_cell", resolution: 6 } },
			createdAt: "2026-12-09T00:00:00.000Z",
			sourceRecords: null,
		})
	}

	return path
}

describe("NationalStreetDatabaseProvider", () => {
	it("answers {} when the database is absent or the country is unregistered", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-empty-")).path
		const provider = fixtures.use(await openNationalStreetDatabases(root))

		expect(provider.for("gb")).toEqual({})
		expect(provider.for("GB")).toEqual({})
		expect(provider.for("de")).toEqual({})
		expect(provider.layerDatabases("gb")).toEqual([])
	})

	it("opens db/wof/streets-gb-os-open-roads.db under share-alike refusal and stamps os-open-roads:gb", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-gb-")).path
		const path = await writeGBStreetsFixture(root.toString(), { license: "OGL-UK-3.0" })

		vi.stubEnv("MAILWOMAN_REFUSE_OBLIGATIONS", "share-alike,unresolved")

		const provider = fixtures.use(await openNationalStreetDatabases(root))
		const lookup = provider.for("GB").streetCentroids

		expect(lookup).toBeDefined()
		expect(provider.for("gb")).toBe(provider.for("GB"))

		expect(lookup?.find({ street: "Downing Street", places: [101_750_367] })).toEqual({
			lat: 51.50339,
			lon: -0.12764,
			uncertaintyM: 110,
			source: "os-open-roads:gb",
			release: "2026-04",
		})

		expect(provider.layerDatabases("gb")).toEqual([
			{
				tier: "streetCentroids",
				path,
				sourceLocations: {
					"os-open-roads": {
						title: "Ordnance Survey OS Open Roads",
						url: "https://osdatahub.os.uk/downloads/open/OpenRoads",
					},
				},
			},
		])
	})

	it("refuses an ODbL-1.0 or unmanifested database when MAILWOMAN_REFUSE_OBLIGATIONS=share-alike", async () => {
		const shareAlikeRoot = fixtures.use(await temporaryDirectory("national-streets-odbl-")).path

		await writeGBStreetsFixture(shareAlikeRoot.toString(), { license: "ODbL-1.0" })

		await expect(
			NationalStreetDatabaseProvider.create(shareAlikeRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/ODbL-1\.0 carries share-alike/u)

		const unmanifestedRoot = fixtures.use(await temporaryDirectory("national-streets-nomani-")).path

		await writeGBStreetsFixture(unmanifestedRoot.toString(), { license: null })

		await expect(
			NationalStreetDatabaseProvider.create(unmanifestedRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/MAILWOMAN_REFUSE_OBLIGATIONS is set/u)
	})
})

describe("isNationalStreetArtifact", () => {
	const baseManifest: ArtifactManifest = {
		id: `sha256:${"a".repeat(64)}`,
		role: ServingRole.StreetCentroids,
		format: ArtifactFormat.SQLite,
		schemaVersion: 1,
		bytes: 1024,
		normalization: { algorithm: "street-key", version: "1", locale: "en" },
		scope: { countries: ["GB"], subdivisions: null },
		observedCountries: ["GB"],
		coverageEvidence: true,
		sources: [
			{
				publisher: "Ordnance Survey",
				release: "2026-04",
				url: null,
				sha256: null,
				md5: null,
			},
		],
		recipe: null,
		builderSHA: null,
		license: "OGL-UK-3.0",
		createdAt: "2026-12-09T00:00:00.000Z",
	}

	it("admits permissive national street artifacts and rejects OpenStreetMap or customer builds", () => {
		expect(isNationalStreetArtifact(baseManifest)).toBe(true)

		expect(
			isNationalStreetArtifact({
				...baseManifest,
				sources: [{ ...baseManifest.sources[0]!, publisher: "OpenStreetMap" }],
			})
		).toBe(false)

		expect(isNationalStreetArtifact({ ...baseManifest, recipe: "osm-streets" })).toBe(false)
		expect(isNationalStreetArtifact({ ...baseManifest, recipe: BuildRecipeName.CustomAddressPoints })).toBe(false)
	})
})
