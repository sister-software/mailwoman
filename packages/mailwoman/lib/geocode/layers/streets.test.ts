// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies `NationalStreetDatabaseProvider` and `openNationalStreetDatabases` across
 * `<data-root>/db/streets/index.json`, per-country manifests under `db/streets/<cc>/`,
 * `LayerCatalog`, and deprecated `db/wof/streets-<cc>-*.db` compatibility files.
 */

import {
	ArtifactFormat,
	BuildRecipeName,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	ServingRole,
	writeLayerManifest,
	type ArtifactManifest,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { databaseRootPath } from "@mailwoman/platform-node/data-root"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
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

async function writeStreetTableFixture(
	path: string,
	options: {
		street: string
		placeID: number
		lat: number
		lon: number
		name: string
		source: string
		version: string
		license?: string | null
		attribution?: string
		sourceURL?: string
	}
): Promise<string> {
	await makeDirectories(dirname(path))

	using db = new DatabaseClient<StreetTableDatabase>(path)

	db.exec(STREET_TABLE_DDL)

	const key = String(normalizeStreetForKey(options.street))

	db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
		1,
		options.street,
		options.lat,
		options.lon,
		220,
		stringifyJSON([options.lat, options.lon])
	)

	db.prepare(
		"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
	).run(key, 1, options.lat - 0.002, options.lat + 0.002, options.lon - 0.002, options.lon + 0.002)

	db.prepare(
		"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
	).run(key, options.placeID, 1, options.lat, options.lon)

	if (options.license !== null) {
		await createLayerManifestTable(db)

		const license = options.license ?? "OGL-UK-3.0"

		await writeLayerManifest(db, {
			name: options.name,
			version: options.version,
			schemaVersion: 1,
			tier: license === "ODbL-1.0" ? LayerTier.BuildLocal : LayerTier.Shipped,
			license,
			attribution: options.attribution ?? "Test attribution",
			source: options.source,
			sourceVintage: options.version,
			buildCmd: "mailwoman gazetteer build streets",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { street: { column: "name_key" }, wofID: "place_id", h3: { column: "h3_cell", resolution: 6 } },
			createdAt: "2026-12-09T00:00:00.000Z",
			sourceRecords: null,
			...(options.sourceURL ? { sourceURL: options.sourceURL } : {}),
		})
	}

	return path
}

describe("NationalStreetDatabaseProvider", () => {
	it("answers {} when no street tables exist on disk", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-empty-")).path
		const provider = fixtures.use(await openNationalStreetDatabases(root))

		expect(provider.for("gb")).toEqual({})
		expect(provider.for("us")).toEqual({})
		expect(provider.for("de")).toEqual({})
		expect(provider.layerDatabases("gb")).toEqual([])
	})

	it("discovers multi-country and multi-region permissive street tables from db/streets/index.json", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-index-")).path
		const dbRoot = databaseRootPath(root)

		const nyPath = await writeStreetTableFixture(dbRoot("streets", "us-ny", "2026-12-10", "streets.db").toString(), {
			street: "Astor Ct",
			placeID: 85_978_479,
			lat: 40.8637,
			lon: -73.1194,
			name: "streets-us-ny-tiger",
			source: "tiger:us",
			version: "TIGER2023",
			license: "LicenseRef-USGov-Public-Domain",
			attribution: "U.S. Census Bureau TIGER/Line",
			sourceURL: "https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html",
		})

		const wiPath = await writeStreetTableFixture(dbRoot("streets", "us-wi", "2026-12-10", "streets.db").toString(), {
			street: "11th Ave",
			placeID: 85_937_141,
			lat: 44.5042,
			lon: -88.0468,
			name: "streets-us-wi-tiger",
			source: "tiger:us",
			version: "TIGER2023",
			license: "LicenseRef-USGov-Public-Domain",
			attribution: "U.S. Census Bureau TIGER/Line",
		})

		await writeLocalJSONFileAtomically(
			{
				schemaVersion: 2,
				country: "US",
				version: "2026-12-10",
				source: "tiger:us",
				release: "TIGER2023",
				license: "LicenseRef-USGov-Public-Domain",
				attribution: "U.S. Census Bureau TIGER/Line",
				epistemicStatus: "designated",
				capabilities: ["streets", "crossings", "street-prefix", "crossing-adj", "h3-prefix"],
				regions: [
					{
						region: "us-ny",
						subdivision: "US-NY",
						bbox: { minLat: 40.47, maxLat: 45.02, minLon: -79.77, maxLon: -71.77 },
						file: { path: "streets/us-ny/2026-12-10/streets.db" },
					},
					{
						region: "us-wi",
						subdivision: "US-WI",
						bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
						file: { path: "streets/us-wi/2026-12-10/streets.db" },
					},
				],
			},
			dbRoot("streets", "us", "2026-12-10", "manifest.json")
		)

		await writeLocalJSONFileAtomically(
			{
				schemaVersion: 1,
				updatedAt: "2026-12-10T00:00:00Z",
				countries: {
					US: {
						version: "2026-12-10",
						manifest: "streets/us/2026-12-10/manifest.json",
						bbox: { minLat: 24.4, maxLat: 49.4, minLon: -124.8, maxLon: -66.9 },
					},
				},
			},
			dbRoot("streets", "index.json")
		)

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike,no-unresolved")

		const provider = fixtures.use(await openNationalStreetDatabases(root))
		const usLookup = provider.for("US").streetCentroids

		expect(usLookup).toBeDefined()

		expect(
			usLookup?.find({ street: "Astor Ct", places: [85_978_479], near: { lat: 40.86, lon: -73.12 } })
		).toMatchObject({
			lat: 40.8637,
			lon: -73.1194,
			source: "tiger:us",
			release: "TIGER2023",
		})

		expect(
			usLookup?.find({ street: "11th Ave", places: [85_937_141], near: { lat: 44.5, lon: -88.04 } })
		).toMatchObject({
			lat: 44.5042,
			lon: -88.0468,
			source: "tiger:us",
			release: "TIGER2023",
		})

		expect(provider.layerDatabases("us").map((entry) => entry.path)).toEqual([nyPath, wiPath])
	})

	it("discovers per-country manifests directly under db/streets/<cc>/<version>/manifest.json without index.json", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-dir-")).path
		const dbRoot = databaseRootPath(root)

		await writeStreetTableFixture(dbRoot("streets", "nz", "2026-12-10", "streets.db").toString(), {
			street: "Lambton Quay",
			placeID: 101_914_269,
			lat: -41.281,
			lon: 174.776,
			name: "streets-nz-linz",
			source: "linz:nz",
			version: "2026-12-10",
			license: "CC-BY-4.0",
			attribution: "Land Information New Zealand",
		})

		await writeLocalJSONFileAtomically(
			{
				schemaVersion: 2,
				country: "NZ",
				version: "2026-12-10",
				source: "linz:nz",
				release: "2026-12-10",
				license: "CC-BY-4.0",
				attribution: "Land Information New Zealand",
				epistemicStatus: "designated",
				regions: [{ region: "nz", subdivision: null, file: { path: "streets/nz/2026-12-10/streets.db" } }],
			},
			dbRoot("streets", "nz", "2026-12-10", "manifest.json")
		)

		const provider = fixtures.use(await openNationalStreetDatabases(root))

		expect(provider.for("NZ").streetCentroids?.find({ street: "Lambton Quay", places: [101_914_269] })).toMatchObject({
			lat: -41.281,
			lon: 174.776,
			source: "linz:nz",
			release: "2026-12-10",
		})
	})

	it("discovers deprecated db/wof/streets-<cc>-*.db files generically and reads all provenance from layer_manifest", async () => {
		const root = fixtures.use(await temporaryDirectory("national-streets-compat-")).path

		const gbPath = await writeStreetTableFixture(wofDatabaseRoot(root)("streets-gb-os-open-roads.db").toString(), {
			street: "Downing Street",
			placeID: 101_750_367,
			lat: 51.50339,
			lon: -0.12764,
			name: "streets-gb-os-open-roads",
			source: "os-open-roads:gb",
			version: "2026-04",
			license: "OGL-UK-3.0",
			attribution: "Contains Ordnance Survey data © Crown copyright and database right 2026.",
			sourceURL: "https://osdatahub.os.uk/downloads/open/OpenRoads",
		})

		await writeStreetTableFixture(wofDatabaseRoot(root)("streets-jp-gsi.db").toString(), {
			street: "Chuo-dori",
			placeID: 102_030_657,
			lat: 35.6762,
			lon: 139.7703,
			name: "streets-jp-gsi",
			source: "gsi:jp",
			version: "2026-06",
			license: "CC-BY-4.0",
			attribution: "Geospatial Information Authority of Japan",
		})

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike,no-unresolved")

		const provider = fixtures.use(await openNationalStreetDatabases(root))
		const gbLookup = provider.for("GB").streetCentroids

		expect(gbLookup).toBeDefined()
		expect(provider.for("gb")).toBe(provider.for("GB"))

		expect(gbLookup?.find({ street: "Downing Street", places: [101_750_367] })).toEqual({
			lat: 51.50339,
			lon: -0.12764,
			uncertaintyM: 110,
			source: "os-open-roads:gb",
			release: "2026-04",
			matchScope: "place",
		})

		expect(provider.for("JP").streetCentroids?.find({ street: "Chuo-dori", places: [102_030_657] })).toMatchObject({
			source: "gsi:jp",
			release: "2026-06",
		})

		expect(provider.layerDatabases("gb")).toEqual([
			{
				tier: "streetCentroids",
				path: gbPath,
				sourceLocations: {
					"os-open-roads:gb": {
						title: "Contains Ordnance Survey data © Crown copyright and database right 2026.",
						url: "https://osdatahub.os.uk/downloads/open/OpenRoads",
					},
				},
			},
		])
	})

	it("refuses an ODbL-1.0 or unmanifested database when MAILWOMAN_DATA_POLICY=no-share-alike", async () => {
		const shareAlikeRoot = fixtures.use(await temporaryDirectory("national-streets-odbl-")).path

		await writeStreetTableFixture(wofDatabaseRoot(shareAlikeRoot)("streets-gb-os-open-roads.db").toString(), {
			street: "Downing Street",
			placeID: 101_750_367,
			lat: 51.50339,
			lon: -0.12764,
			name: "streets-gb-os-open-roads",
			source: "os-open-roads:gb",
			version: "2026-04",
			license: "ODbL-1.0",
		})

		await expect(
			NationalStreetDatabaseProvider.create(shareAlikeRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/ODbL-1\.0 carries share-alike/u)

		const unmanifestedRoot = fixtures.use(await temporaryDirectory("national-streets-nomani-")).path

		await writeStreetTableFixture(wofDatabaseRoot(unmanifestedRoot)("streets-gb-os-open-roads.db").toString(), {
			street: "Downing Street",
			placeID: 101_750_367,
			lat: 51.50339,
			lon: -0.12764,
			name: "streets-gb-os-open-roads",
			source: "os-open-roads:gb",
			version: "2026-04",
			license: null,
		})

		await expect(
			NationalStreetDatabaseProvider.create(unmanifestedRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/MAILWOMAN_DATA_POLICY is set/u)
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
