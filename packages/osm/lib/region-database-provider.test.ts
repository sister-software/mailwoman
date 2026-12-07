// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { LayerFreshnessPolicy, LayerTier, writeLayerManifest, type LayerManifest } from "@mailwoman/core/layers"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { createAddressPointTable, type AddressPointDatabase } from "@mailwoman/resolver-wof-sqlite/address/point/schema"
import {
	createSpineAddressPointTables,
	ADDRESS_POINT_H3_RESOLUTION,
	type SpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { OSM_ATTRIBUTION, OSM_LICENSE } from "#license"
import { osmDatabaseRoot } from "#paths"
import {
	DEFAULT_OSM_CACHE_SIZE_KIB,
	DEFAULT_OSM_MAX_OPEN_FILES,
	OSMRegionDatabaseProvider,
} from "#region-database-provider"

const MANIFEST: LayerManifest = {
	name: "osm-address-points-nz-nz",
	version: "fixture",
	schemaVersion: 1,
	tier: "build-local",
	license: OSM_LICENSE,
	attribution: OSM_ATTRIBUTION,
	source: "openstreetmap:nz",
	sourceVintage: "2026-08-06",
	buildCmd: "fixture",
	buildSHA: "fixture",
	freshnessPolicy: "sealed",
	spineKeys: { h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION } },
	createdAt: "2026-08-07T00:00:00.000Z",
	sourceRecords: null,
	sourceURL: "https://download.geofabrik.de/australia-oceania/new-zealand-latest.osm.pbf",
	sourceSHA256: "c".repeat(64),
}

/**
 * A data root holding one New Zealand extract with {@link MANIFEST} and no rows.
 */
async function dataRootWithExtract(directory: Awaited<ReturnType<typeof temporaryDirectory>>): Promise<void> {
	const root = osmDatabaseRoot(directory.path)

	await makeDirectories(root)

	using db = new DatabaseClient<SpineAddressPointDatabase>(root("address-points-nz-nz.db").toString())

	await createSpineAddressPointTables(db)
	await writeLayerManifest(db, MANIFEST)
}

describe("OSMRegionDatabaseProvider admission", () => {
	it("passes each on-disk extract's manifest to admit and attaches the extracts it accepts", async () => {
		await using directory = await temporaryDirectory("mw-osm-provider-")

		await dataRootWithExtract(directory)

		const seen: Array<{ name: string; license: string; sourceSHA256: string | null | undefined }> = []

		using provider = await OSMRegionDatabaseProvider.create(directory.path, {
			admit: (manifest) => {
				seen.push({ name: manifest.name, license: manifest.license, sourceSHA256: manifest.sourceSHA256 })
			},
		})

		expect(seen).toEqual([{ name: MANIFEST.name, license: OSM_LICENSE, sourceSHA256: MANIFEST.sourceSHA256 }])
		expect(provider.for("NZ").addressPoints).toBeDefined()
	})

	it("propagates the refusal admit throws instead of answering as if the country had no extract", async () => {
		await using directory = await temporaryDirectory("mw-osm-provider-")

		await dataRootWithExtract(directory)

		await expect(
			OSMRegionDatabaseProvider.create(directory.path, {
				admit: (manifest, path) => {
					throw new Error(`refused ${manifest.license} at ${path}`)
				},
			})
		).rejects.toThrow(/refused ODbL-1\.0 at .*address-points-nz-nz\.db/)
	})

	it("lists an extract without a layer_manifest table as unread and attaches the others", async () => {
		await using directory = await temporaryDirectory("mw-osm-provider-")

		await dataRootWithExtract(directory)

		const unmanifested = osmDatabaseRoot(directory.path)("address-points-fr-fr.db").toString()

		// The table layout of an extract built before the layer interface, with no `layer_manifest`.
		{
			using db = new DatabaseClient<AddressPointDatabase>(unmanifested)

			await createAddressPointTable(db)
		}

		const admitted: string[] = []

		using provider = await OSMRegionDatabaseProvider.create(directory.path, {
			admit: (manifest) => {
				admitted.push(manifest.name)
			},
		})

		expect(admitted).toEqual([MANIFEST.name])

		expect(provider.unreadExtracts).toEqual([
			{ country: "fr", path: unmanifested, reason: expect.stringMatching(/no layer_manifest table/) },
		])

		expect(provider.for("fr")).toEqual({})
		expect(provider.layerDatabases("fr")).toEqual([])
		expect(provider.for("nz").addressPoints).toBeDefined()
	})

	it("reads no manifest when no admission is set", async () => {
		await using directory = await temporaryDirectory("mw-osm-provider-")

		await dataRootWithExtract(directory)

		using provider = await OSMRegionDatabaseProvider.create(directory.path)

		expect(provider.for("nz").addressPoints).toBeDefined()
		expect(provider.for("fr")).toEqual({})
	})

	it("discovers any ISO country extract on disk without a hand-kept country list", async () => {
		await using directory = await temporaryDirectory("mw-osm-any-country-")

		await seedCountryExtract(directory, "lu", {
			street_raw: "Grand-Rue",
			number: "12",
			postcode: "1660",
			locality: "Luxembourg",
			lat: 49.6116,
			lon: 6.1319,
		})

		using provider = await OSMRegionDatabaseProvider.create(directory.path)
		const lookup = provider.for("LU").addressPoints

		expect(lookup).toBeDefined()

		expect(await lookup?.find({ street: "Grand-Rue", number: "12", postcode: "1660", bbox: null })).toMatchObject({
			lat: 49.6116,
			lon: 6.1319,
			source: "openstreetmap:lu",
		})

		expect(provider.layerDatabases("lu")).toHaveLength(1)
	})

	it("discovers keyed db/osm/address/<cc>/lookup.db extracts, prefers them over flat extracts, and enforces admit", async () => {
		await using directory = await temporaryDirectory("mw-osm-keyed-")

		// Seed a legacy flat extract at a different coordinate to verify precedence.
		await seedCountryExtract(directory, "de", {
			street_raw: "Schmitzweg",
			number: "109",
			postcode: "13437",
			locality: "Berlin",
			lat: 52.5,
			lon: 13.3,
		})

		const keyedDir = osmDatabaseRoot(directory.path)("address", "de")

		await makeDirectories(keyedDir)

		const streetKey = normalizeStreetForKeyLocale("Schmitzweg", streetLocaleForCountry("DE"))

		const records: AddressRecord[] = [
			{
				source: "openstreetmap:de",
				sourceRecordID: "node/1",
				country: "DE",
				subdivision: null,
				number: "109",
				unit: null,
				streetRaw: "Schmitzweg",
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode: "13437",
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Berlin",
						key: normalizeLocalityForKey("Berlin"),
					},
				],
				adminCode: null,
				lat: 52.5852,
				lon: 13.33845,
				placement: "rooftop",
				authority: null,
			},
		]

		async function* stream(items: readonly AddressRecord[]): AsyncGenerator<AddressRecord> {
			for (const item of items) {
				yield item
			}
		}

		await buildAddressLayer({
			records: stream(records),
			sources: new Map([["openstreetmap:de", { license: OSM_LICENSE, authority: null }]]),
			manifest: {
				name: "osm-address-points-de-de",
				version: "2026-10-26",
				tier: LayerTier.BuildLocal,
				license: OSM_LICENSE,
				attribution: OSM_ATTRIBUTION,
				source: "openstreetmap:de",
				sourceVintage: "2026-10-26",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-10-26T00:00:00Z",
			},
			lookupPath: keyedDir("lookup.db"),
			detailPath: keyedDir("detail.db"),
		})

		// Admission refusal applies to keyed lookup.db manifests.
		await expect(
			OSMRegionDatabaseProvider.create(directory.path, {
				admit: (manifest, path) => {
					throw new Error(`refused ${manifest.license} at ${path}`)
				},
			})
		).rejects.toThrow(/refused ODbL-1\.0 at .*address\/de\/lookup\.db/u)

		using provider = await OSMRegionDatabaseProvider.create(directory.path)
		const lookup = provider.for("DE").addressPoints

		expect(lookup).toBeDefined()

		expect(
			await lookup?.find({ street: "Schmitzweg", number: "109", postcode: "13437", locality: "Berlin", bbox: null })
		).toMatchObject({
			lat: 52.5852,
			lon: 13.33845,
			source: "openstreetmap:de",
		})

		expect(provider.layerDatabases("de")).toEqual([
			expect.objectContaining({ tier: "addressPoints", path: keyedDir("lookup.db").toString() }),
		])
	})
})

async function seedCountryExtract(
	directory: Awaited<ReturnType<typeof temporaryDirectory>>,
	country: string,
	row: { street_raw: string; number: string; postcode: string; locality: string; lat: number; lon: number }
): Promise<void> {
	const root = osmDatabaseRoot(directory.path)
	const locale = streetLocaleForCountry(country)
	const streetNorm = normalizeStreetForKeyLocale(row.street_raw, locale)

	await makeDirectories(root)

	using db = new DatabaseClient<AddressPointDatabase>(root(`address-points-${country}-${country}.db`).toString())

	await createAddressPointTable(db)

	await db
		.insertInto("address_point")
		.values({
			street_norm: streetNorm,
			street_key: canonicalizeRouteKey(streetNorm),
			street_raw: row.street_raw,
			number: row.number,
			unit: null,
			postcode: row.postcode,
			locality_norm: normalizeLocalityForKey(row.locality),
			lat: row.lat,
			lon: row.lon,
			source: `openstreetmap:${country}`,
			release: "2026-12-01",
			admin_code: null,
			certified: null,
		})
		.execute()
}

describe("OSMRegionDatabaseProvider LRU handle cap", () => {
	it("defaults to 16 open files at 8 MiB (8192 KiB) page cache each", () => {
		expect(DEFAULT_OSM_MAX_OPEN_FILES).toBe(16)
		expect(DEFAULT_OSM_CACHE_SIZE_KIB).toBe(8192)
	})

	it("evicts and synchronously disposes the least recently used handle beyond maxOpenFiles, and reopens it cleanly", async () => {
		await using directory = await temporaryDirectory("mw-osm-lru-")

		await seedCountryExtract(directory, "nz", {
			street_raw: "Pollen Street",
			number: "620",
			postcode: "3500",
			locality: "Thames",
			lat: -37.1373,
			lon: 175.5417,
		})

		await seedCountryExtract(directory, "fr", {
			street_raw: "Rue de Rivoli",
			number: "10",
			postcode: "75004",
			locality: "Paris",
			lat: 48.8556,
			lon: 2.3578,
		})

		await seedCountryExtract(directory, "de", {
			street_raw: "Friedrichstraße",
			number: "1",
			postcode: "10117",
			locality: "Berlin",
			lat: 52.52,
			lon: 13.3888,
		})

		const disposeSpy = vi.spyOn(AddressPointSqliteLookup.prototype, Symbol.dispose)

		try {
			using provider = await OSMRegionDatabaseProvider.create(directory.path, { maxOpenFiles: 2, cacheSizeKiB: 8192 })

			expect(provider.openFileCount).toBe(0)

			// A country without an extract on disk consumes zero LRU slots.
			expect(provider.for("gb")).toEqual({})
			expect(provider.openFileCount).toBe(0)

			const nzFirst = provider.for("nz").addressPoints
			const frFirst = provider.for("fr").addressPoints

			expect(nzFirst).toBeDefined()
			expect(frFirst).toBeDefined()
			expect(provider.openFileCount).toBe(2)

			const frHitBefore = await frFirst!.find({ street: "Rue de Rivoli", number: "10", postcode: "75004", bbox: null })

			expect(frHitBefore?.lat).toBeCloseTo(48.8556, 4)

			// Refresh NZ so FR becomes the least recently used handle.
			expect(provider.for("nz").addressPoints).toBe(nzFirst)
			expect(disposeSpy).toHaveBeenCalledTimes(0)

			// A third country exceeds maxOpenFiles=2 and evicts FR synchronously.
			const deFirst = provider.for("de").addressPoints

			expect(deFirst).toBeDefined()
			expect(provider.openFileCount).toBe(2)
			expect(disposeSpy).toHaveBeenCalledTimes(1)
			expect(disposeSpy.mock.instances[0]).toBe(frFirst)
			expect(provider.for("nz").addressPoints).toBe(nzFirst)

			// A fresh lookup for FR evicts DE and returns the same address-point row.
			const frReopened = provider.for("fr").addressPoints

			expect(frReopened).toBeDefined()
			expect(frReopened).not.toBe(frFirst)
			expect(provider.openFileCount).toBe(2)
			expect(disposeSpy).toHaveBeenCalledTimes(2)
			expect(disposeSpy.mock.instances[1]).toBe(deFirst)

			const frHitAfter = await frReopened!.find({
				street: "Rue de Rivoli",
				number: "10",
				postcode: "75004",
				bbox: null,
			})

			expect(frHitAfter).toEqual(frHitBefore)
		} finally {
			disposeSpy.mockRestore()
		}
	})

	it("rejects non-positive or non-integer maxOpenFiles and cacheSizeKiB options", async () => {
		await using directory = await temporaryDirectory("mw-osm-invalid-")

		expect(() => new OSMRegionDatabaseProvider(directory.path, { maxOpenFiles: 0 })).toThrow(RangeError)
		expect(() => new OSMRegionDatabaseProvider(directory.path, { maxOpenFiles: 1.5 })).toThrow(RangeError)
		expect(() => new OSMRegionDatabaseProvider(directory.path, { cacheSizeKiB: 0 })).toThrow(RangeError)
		expect(() => new OSMRegionDatabaseProvider(directory.path, { cacheSizeKiB: -8192 })).toThrow(RangeError)
	})
})
