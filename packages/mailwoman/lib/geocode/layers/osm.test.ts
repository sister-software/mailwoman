// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import {
	ACTIVE_SELECTION_FORMAT,
	ArtifactFormat,
	createLayerManifestTable,
	ServingRole,
	writeLayerManifest,
	type ActiveSelection,
	type ArtifactID,
	type ArtifactManifest,
	type LayerInstallation,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import {
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	type POIDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, relative, type PathBuilderLike } from "path-ts"
import { afterEach, describe, expect, it, vi } from "vitest"

import { catalogPaths, LayerCatalog } from "#data/catalog"
import { openOSMPlaces, openOSMPOIs, openOSMStreets } from "#geocode/layers/osm"
import { loadForkEntityDeps } from "#geocode/session/layers"

function osmManifest(name: string, version = "2026-10-26") {
	return {
		name,
		version,
		schemaVersion: 1,
		tier: LayerTier.BuildLocal,
		license: "ODbL-1.0",
		attribution: "© OpenStreetMap contributors",
		source: "openstreetmap:lu",
		sourceVintage: version,
		buildCmd: "test",
		buildSHA: "0123456789abcdef",
		freshnessPolicy: "sealed" as const,
		spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
		createdAt: "2026-12-04T00:00:00Z",
		sourceRecords: null,
		sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
		sourceSHA256: "b".repeat(64),
		sourceFilename: "planet-261026.osm.pbf",
		sourceSnapshotDate: version,
		transformations: ["test"],
	}
}

async function writeOSMStreetsDB(path: PathBuilderLike, options: { street?: string; version?: string } = {}) {
	const streetName = options.street ?? "Grand-Rue"
	const version = options.version ?? "2026-10-26"

	await makeDirectories(dirname(path.toString()))

	using db = new DatabaseClient<StreetTableDatabase>(path)

	db.exec(STREET_TABLE_DDL)

	db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
		1,
		streetName,
		49.9332,
		6.2065,
		400,
		stringifyJSON([49.9332, 6.2065])
	)

	const streetKey = String(normalizeStreetForKey(streetName))

	db.prepare(
		"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
	).run(streetKey, 1, 49.93, 49.94, 6.2, 6.21)

	db.prepare(
		"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
	).run(streetKey, 101_811_727, 1, 49.9332, 6.2065)

	await createLayerManifestTable(db)
	await writeLayerManifest(db, osmManifest("osm-streets-lu", version))
}

async function writeOSMPOIsDB(path: PathBuilderLike, options: { name?: string; version?: string } = {}) {
	const poiName = options.name ?? "Hôtel Wemperhardt"
	const version = options.version ?? "2026-10-26"

	await makeDirectories(dirname(path.toString()))

	using db = new DatabaseClient<POIDatabase>(path)

	await createPOIStagingTables(db)
	await createPOITable(db)
	createPOISearchFTS(db)

	db.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)").run(1, "hotel")

	const nameKey = poiName.toLowerCase().normalize("NFD").replaceAll(/\p{M}/gu, "")

	db.prepare(
		"INSERT INTO poi (h3_cell, category_id, neg_rank, rowid_key, name, name_key, brand_wikidata, latitude, longitude, country, confidence, gers_id, street) " +
			"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
	).run(556_614_073_712_639, 1, -1, 1, poiName, nameKey, null, 50.14937, 6.05557, "LU", 1, null, null)

	db.prepare("INSERT INTO poi_search (name_key) VALUES (?)").run(nameKey)

	await createLayerManifestTable(db)
	await writeLayerManifest(db, osmManifest("osm-poi-lu", version))
}

async function writeOSMPlacesDB(path: PathBuilderLike, options: { name?: string; version?: string } = {}) {
	const placeName = options.name ?? "Piedmont Park"
	const version = options.version ?? "2026-10-26"

	await makeDirectories(dirname(path.toString()))

	using db = new DatabaseClient<never>(path)

	db.exec(`
		CREATE TABLE landmark_name (
			name_key TEXT NOT NULL,
			qid TEXT NOT NULL,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			country TEXT,
			latitude REAL NOT NULL,
			longitude REAL NOT NULL,
			sitelinks INTEGER NOT NULL,
			code TEXT,
			is_primary INTEGER NOT NULL,
			importance REAL,
			h3_cell INTEGER,
			PRIMARY KEY (name_key, qid)
		) WITHOUT ROWID;
	`)

	db.prepare("INSERT INTO landmark_name VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
		placeName.toLowerCase(),
		"W1",
		placeName,
		"venue",
		"US",
		33.78,
		-84.37,
		0,
		null,
		1,
		0.43,
		1
	)

	await createLayerManifestTable(db)
	await writeLayerManifest(db, osmManifest("osm-places", version))
}

async function seedOSMStreetsAndPOIs(dataRoot: ReturnType<Awaited<ReturnType<typeof temporaryDirectory>>["path"]>) {
	const osmDir = dataRoot("db", "osm")

	await writeOSMStreetsDB(osmDir("streets.db"))
	await writeOSMPOIsDB(osmDir("poi-osm.db"))
}

describe("OSM streets.db, poi-osm.db, and places-osm.db discovery and obligation refusal", () => {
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

	it("discovers osm-planet/<OSM_RELEASE>/<file> and falls back to the latest dated osm-planet/<YYYY-MM-DD>/<file>", async () => {
		await using dir = await temporaryDirectory("osm-planet-discover-")
		const dataRoot = dir.path("data")

		// Seed pinned OSM_RELEASE artifacts without db/osm/ symlinks.
		const pinnedDir = dataRoot("osm-planet", OSM_RELEASE)

		await writeOSMStreetsDB(pinnedDir("streets.db"), { street: "Pinned Street", version: OSM_RELEASE })
		await writeOSMPOIsDB(pinnedDir("poi-osm.db"), { name: "Pinned Cafe", version: OSM_RELEASE })
		await writeOSMPlacesDB(pinnedDir("places-osm.db"), { name: "Pinned Park", version: OSM_RELEASE })

		{
			using streets = await openOSMStreets(dataRoot)
			using pois = await openOSMPOIs(dataRoot)
			using places = await openOSMPlaces(dataRoot)

			expect(streets?.find({ street: "Pinned Street", places: [101_811_727] })).toMatchObject({ release: OSM_RELEASE })
			expect(pois?.search({ name: "Pinned Cafe", country: "LU", limit: 5 })).toHaveLength(1)
			expect(places?.find("Pinned Park")).toHaveLength(1)
		}

		// When pinned OSM_RELEASE is absent, falls back to the latest dated YYYY-MM-DD directory under osm-planet/.
		const fallbackRoot = dir.path("fallback")

		await writeOSMStreetsDB(fallbackRoot("osm-planet", "2026-08-01", "streets.db"), {
			street: "Older Street",
			version: "2026-08-01",
		})

		await writeOSMStreetsDB(fallbackRoot("osm-planet", "2026-11-15", "streets.db"), {
			street: "Newest Street",
			version: "2026-11-15",
		})

		await writeOSMPOIsDB(fallbackRoot("osm-planet", "2026-11-15", "poi-osm.db"), {
			name: "Newest Cafe",
			version: "2026-11-15",
		})

		await writeOSMPlacesDB(fallbackRoot("osm-planet", "2026-11-15", "places-osm.db"), {
			name: "Newest Park",
			version: "2026-11-15",
		})

		{
			using streets = await openOSMStreets(fallbackRoot)
			using pois = await openOSMPOIs(fallbackRoot)
			using places = await openOSMPlaces(fallbackRoot)

			expect(streets?.find({ street: "Newest Street", places: [101_811_727] })).toMatchObject({
				release: "2026-11-15",
			})

			expect(pois?.search({ name: "Newest Cafe", country: "LU", limit: 5 })).toHaveLength(1)
			expect(places?.find("Newest Park")).toHaveLength(1)
		}

		// Obligation refusal still applies on osm-planet/<date>/ discovery.
		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")

		await expect(openOSMStreets(fallbackRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(openOSMPOIs(fallbackRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(openOSMPlaces(fallbackRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
	})

	it("prefers active OSM selections in LayerCatalog ahead of db/osm/ and osm-planet/", async () => {
		await using dir = await temporaryDirectory("osm-catalog-priority-")
		const dataRoot = dir.path("data")
		const paths = catalogPaths(dataRoot)

		// Also seed conventional db/osm/ files with different names to verify catalog takes precedence.
		await writeOSMStreetsDB(dataRoot("db", "osm", "streets.db"), { street: "Conventional Street" })
		await writeOSMPOIsDB(dataRoot("db", "osm", "poi-osm.db"), { name: "Conventional Cafe" })
		await writeOSMPlacesDB(dataRoot("db", "osm", "places-osm.db"), { name: "Conventional Park" })

		const streetsArtifactID = `sha256:${"1".repeat(64)}` as ArtifactID
		const poisArtifactID = `sha256:${"2".repeat(64)}` as ArtifactID
		const placesArtifactID = `sha256:${"3".repeat(64)}` as ArtifactID

		const streetsDir = paths.artifactDirectory(ServingRole.StreetCentroids, streetsArtifactID)
		const poisDir = paths.artifactDirectory(ServingRole.POI, poisArtifactID)
		const placesDir = paths.artifactDirectory(ServingRole.POI, placesArtifactID)

		const streetsPath = streetsDir("streets.db")
		const poisPath = poisDir("poi-osm.db")
		const placesPath = placesDir("places-osm.db")

		await writeOSMStreetsDB(streetsPath, { street: "Catalog Street", version: "2026-12-01" })
		await writeOSMPOIsDB(poisPath, { name: "Catalog Cafe", version: "2026-12-01" })
		await writeOSMPlacesDB(placesPath, { name: "Catalog Park", version: "2026-12-01" })

		const writeArtifactManifest = async (
			directory: PathBuilderLike,
			filePath: PathBuilderLike,
			id: ArtifactID,
			role: ServingRole,
			recipe: string
		) => {
			const stats = await statPath(filePath)

			const manifest: ArtifactManifest = {
				id,
				role,
				format: ArtifactFormat.SQLite,
				schemaVersion: 1,
				bytes: stats.size,
				normalization:
					role === ServingRole.StreetCentroids ? { algorithm: "street-key", version: "1", locale: "en" } : null,
				scope: { countries: [], subdivisions: null },
				observedCountries: [],
				coverageEvidence: true,
				sources: [{ publisher: "OpenStreetMap", release: "2026-12-01", url: null, sha256: null, md5: null }],
				recipe,
				builderSHA: null,
				license: "ODbL-1.0",
				createdAt: "2026-12-01T00:00:00Z",
			}

			await writeLocalJSONFileAtomically(manifest, `${directory}/manifest.json`)
		}

		await writeArtifactManifest(streetsDir, streetsPath, streetsArtifactID, ServingRole.StreetCentroids, "osm-streets")
		await writeArtifactManifest(poisDir, poisPath, poisArtifactID, ServingRole.POI, "osm-poi")
		await writeArtifactManifest(placesDir, placesPath, placesArtifactID, ServingRole.POI, "osm-places")

		const installation: LayerInstallation = {
			id: `inst-${"a".repeat(16)}` as LayerInstallation["id"],
			artifactSet: `set-${"b".repeat(16)}` as LayerInstallation["artifactSet"],
			installedAt: "2026-12-01T00:00:00Z",
			origin: { kind: "built", recipe: "osm-planet", buildID: "2026-12-01" },
			artifacts: [
				{
					artifactID: streetsArtifactID,
					role: ServingRole.StreetCentroids,
					path: relative(dataRoot.toString(), streetsPath.toString()),
				},
				{
					artifactID: poisArtifactID,
					role: ServingRole.POI,
					path: relative(dataRoot.toString(), poisPath.toString()),
				},
				{
					artifactID: placesArtifactID,
					role: ServingRole.POI,
					path: relative(dataRoot.toString(), placesPath.toString()),
				},
			],
		}

		await writeLocalJSONFileAtomically(installation, paths.installations(`${installation.id}.json`))

		const selection: ActiveSelection = {
			format: ACTIVE_SELECTION_FORMAT,
			generation: 1,
			previousGeneration: null,
			createdAt: "2026-12-01T00:00:00Z",
			entries: [
				{
					role: ServingRole.StreetCentroids,
					scope: { country: null, subdivision: null },
					order: [{ installationID: installation.id, artifactID: streetsArtifactID }],
				},
				{
					role: ServingRole.POI,
					scope: { country: null, subdivision: null },
					order: [
						{ installationID: installation.id, artifactID: poisArtifactID },
						{ installationID: installation.id, artifactID: placesArtifactID },
					],
				},
			],
		}

		await writeLocalJSONFileAtomically(selection, paths.activeSelection)

		const catalog = await LayerCatalog.read(dataRoot)

		using streets = await openOSMStreets(dataRoot, catalog)
		using pois = await openOSMPOIs(dataRoot, catalog)
		using places = await openOSMPlaces(dataRoot, catalog)

		expect(streets?.find({ street: "Catalog Street", places: [101_811_727] })).toMatchObject({ release: "2026-12-01" })
		expect(pois?.search({ name: "Catalog Cafe", country: "LU", limit: 5 })).toHaveLength(1)
		expect(places?.find("Catalog Park")).toHaveLength(1)
	})

	it("refuses db/osm/streets.db and db/osm/poi-osm.db when MAILWOMAN_DATA_POLICY=no-share-alike", async () => {
		await using dir = await temporaryDirectory("osm-layer-refuse-")
		const dataRoot = dir.path("data")

		await seedOSMStreetsAndPOIs(dataRoot)

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")

		await expect(openOSMStreets(dataRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(openOSMPOIs(dataRoot)).rejects.toThrow(/ODbL-1\.0|share-alike/i)
		await expect(loadForkEntityDeps({ dataRoot, forkEntity: true })).rejects.toThrow(/ODbL-1\.0|share-alike/i)
	})

	it("refuses db/poi/stations.db when MAILWOMAN_DATA_POLICY=no-share-alike", async () => {
		await using dir = await temporaryDirectory("osm-stations-refuse-")
		const dataRoot = dir.path("data")

		await writeOSMPOIsDB(dir.path("data", "db", "poi", "stations.db"), {
			name: "Central Station",
			version: "2026-10-26",
		})

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")

		await expect(loadForkEntityDeps({ dataRoot, forkEntity: true })).rejects.toThrow(/ODbL-1\.0|share-alike/i)
	})

	it("opens only an explicit poiDB when provided, and skips POI loading when forkEntity is false", async () => {
		await using dir = await temporaryDirectory("explicit-poi-db-")

		const dataRoot = dir.path("data")
		const defaultPOIPath = dir.path("data", "db", "poi", "poi.db")
		const explicitPOIPath = dir.path("custom", "venues.db")

		await writeOSMPOIsDB(defaultPOIPath, { name: "Default Root Venue", version: "2026-10-26" })
		await writeOSMPOIsDB(explicitPOIPath, { name: "Explicit Custom Venue", version: "2026-11-18" })

		const disabled = await loadForkEntityDeps({ dataRoot, forkEntity: false })

		try {
			expect(disabled.deps.poiLookup).toBeUndefined()
			expect(disabled.deps.osmPOILookup).toBeUndefined()
		} finally {
			disabled.handle?.[Symbol.dispose]()
		}

		const explicit = await loadForkEntityDeps({ dataRoot, forkEntity: true, poiDB: explicitPOIPath })

		try {
			expect(explicit.deps.poiLookup).toBeDefined()
			expect(explicit.deps.osmPOILookup).toBeUndefined()
			expect(explicit.deps.poiLookup?.release).toBe("2026-11-18")

			const explicitHits = explicit.deps.poiLookup?.search({ name: "Explicit Custom Venue", country: "LU", limit: 5 })
			const defaultHits = explicit.deps.poiLookup?.search({ name: "Default Root Venue", country: "LU", limit: 5 })

			expect(explicitHits?.map((hit) => hit.name)).toContain("Explicit Custom Venue")
			expect(defaultHits ?? []).toEqual([])
		} finally {
			explicit.handle?.[Symbol.dispose]()
		}
	})
})
