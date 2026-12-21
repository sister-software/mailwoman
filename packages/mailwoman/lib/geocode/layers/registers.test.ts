// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies that `NationalRegisterDatabaseProvider` and `openNationalRegisterDatabases`
 *   serve Australia's G-NAF database under `db/address-points/address-points-au.db`,
 *   admit `LicenseRef-Open-GNAF-EULA-2016` under `share-alike` and `unresolved` refusals,
 *   and reject share-alike or unmanifested databases under an obligation refusal.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { createLayerManifestTable, LayerFreshnessPolicy, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { GNAF_ATTRIBUTION, GNAF_LICENSE, GNAF_SOURCE_NAME } from "@mailwoman/corpus/au/adapters/gnaf/source"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import {
	ADDRESS_POINT_COLUMNS,
	createAddressPointIndexes,
	createAddressPointTable,
	createStreetScopeIndex,
	type AddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { nationalAddressLayerPath, nationalAddressPointsPath } from "#geocode/layers/national-overture"
import { NationalRegisterDatabaseProvider, openNationalRegisterDatabases } from "#geocode/layers/registers"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function writeAUFixture(root: string, options: { license?: string | null } = {}): Promise<string> {
	const path = nationalAddressPointsPath(root, "au")

	await makeDirectories(dirname(path))

	using kdb = new DatabaseClient<AddressPointDatabase>(path)

	await createAddressPointTable(kdb)

	kdb
		.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
		.run(
			"bunda street",
			"bunda street",
			"125",
			"83",
			"2601",
			"city",
			"Bunda Street",
			-35.27776335,
			149.13254498,
			"gnaf:au",
			"may26-gda2020",
			null,
			null
		)

	await createAddressPointIndexes(kdb)
	await createStreetScopeIndex(kdb, streetLocaleForCountry("AU"), { country: "AU" })

	if (options.license !== null) {
		await createLayerManifestTable(kdb)

		await writeLayerManifest(kdb, {
			name: "gnaf-address-points-au",
			version: "may26-gda2020",
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: options.license ?? GNAF_LICENSE,
			attribution: GNAF_ATTRIBUTION,
			source: `${GNAF_SOURCE_NAME}:au`,
			sourceVintage: "may26-gda2020",
			sourceURL: "https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf",
			localityLevel: "finest",
			buildCmd: "mailwoman gazetteer build gnaf-rooftop",
			buildSHA: "0000000000000000000000000000000000000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
			createdAt: "2026-12-02T00:00:00.000Z",
			sourceRecords: null,
		})
	}

	return path
}

describe("NationalRegisterDatabaseProvider", () => {
	it("answers {} when the database is absent or the country is unregistered", async () => {
		const root = fixtures.use(await temporaryDirectory("national-registers-empty-")).path
		const provider = fixtures.use(await openNationalRegisterDatabases(root))

		expect(provider.for("au")).toEqual({})
		expect(provider.for("AU")).toEqual({})
		expect(provider.for("nz")).toEqual({})
		expect(provider.layerDatabases("au")).toEqual([])
	})

	it("opens db/address-points/address-points-au.db with en street keying and finest locality level", async () => {
		const root = fixtures.use(await temporaryDirectory("national-registers-au-")).path
		const path = await writeAUFixture(root.toString())
		const provider = fixtures.use(await openNationalRegisterDatabases(root))
		const lookup = provider.for("AU").addressPoints

		expect(lookup).toBeDefined()
		expect(provider.for("au")).toBe(provider.for("AU"))

		// Matches both the G-NAF suburb (`City`) and the parent city (`Canberra`) via `localityLevel: "finest"`.
		expect(
			lookup?.find({
				street: "Bunda St",
				number: "125",
				postcode: "2601",
				locality: "Canberra",
				bbox: { minLat: -35.35, maxLat: -35.2, minLon: 149.05, maxLon: 149.2 },
			})
		).toMatchObject({ lat: -35.27776335, lon: 149.13254498, source: "gnaf:au" })

		expect(provider.layerDatabases("au")).toEqual([
			{
				tier: "addressPoints",
				path,
				sourceLocations: {
					"gnaf:au": {
						title: GNAF_ATTRIBUTION,
						url: "https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf",
					},
				},
			},
		])
	})

	it("admits LicenseRef-Open-GNAF-EULA-2016 under share-alike and unresolved refusals", async () => {
		const root = fixtures.use(await temporaryDirectory("national-registers-admit-")).path

		await writeAUFixture(root.toString(), { license: GNAF_LICENSE })

		const refuse = [ObligationRefusal.ShareAlike, ObligationRefusal.Unresolved]

		const provider = fixtures.use(
			await NationalRegisterDatabaseProvider.create(root, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse),
			})
		)

		expect(provider.for("au").addressPoints).toBeDefined()
	})

	it("refuses a share-alike or unmanifested database when an obligation refusal is active", async () => {
		const shareAlikeRoot = fixtures.use(await temporaryDirectory("national-registers-odbl-")).path

		await writeAUFixture(shareAlikeRoot.toString(), { license: "ODbL-1.0" })

		await expect(
			NationalRegisterDatabaseProvider.create(shareAlikeRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/ODbL-1\.0 carries share-alike/u)

		const unmanifestedRoot = fixtures.use(await temporaryDirectory("national-registers-nomani-")).path

		await writeAUFixture(unmanifestedRoot.toString(), { license: null })

		await expect(
			NationalRegisterDatabaseProvider.create(unmanifestedRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/MAILWOMAN_DATA_POLICY is set/u)
	})

	it("prefers keyed db/address-points/address-points-au/lookup.db ahead of legacy flat address-points-au.db", async () => {
		const root = fixtures.use(await temporaryDirectory("national-registers-keyed-au-")).path
		const lookupPath = nationalAddressLayerPath(root, "au")
		const detailPath = resolvePath(dirname(lookupPath), "detail.db")
		const streetKey = normalizeStreetForKeyLocale("Bunda Street", streetLocaleForCountry("AU"))

		// Write both a legacy flat file and a keyed layer at slightly distinct coordinates.
		await writeAUFixture(root.toString())

		await buildAddressLayer({
			records: (async function* () {
				yield {
					source: "gnaf:au",
					sourceRecordID: "GAACT714845933",
					country: "AU",
					subdivision: "AU-ACT",
					number: "125",
					unit: "83",
					streetRaw: "Bunda Street",
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: "2601",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "City",
							key: normalizeLocalityForKey("City"),
						},
					],
					adminCode: null,
					lat: -35.2781,
					lon: 149.1329,
					placement: "rooftop",
					authority: "Geoscape Australia",
				}
			})(),
			sources: new Map([["gnaf:au", { license: GNAF_LICENSE, authority: "Geoscape Australia" }]]),
			manifest: {
				name: "gnaf-address-points-au",
				version: "may26-gda2020",
				tier: LayerTier.BuildLocal,
				license: GNAF_LICENSE,
				attribution: GNAF_ATTRIBUTION,
				source: `${GNAF_SOURCE_NAME}:au`,
				sourceVintage: "may26-gda2020",
				sourceURL: "https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf",
				buildCmd: "mailwoman gazetteer build gnaf-rooftop",
				buildSHA: "0000000000000000000000000000000000000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00.000Z",
			},
			lookupPath,
			detailPath,
		})

		const provider = fixtures.use(await openNationalRegisterDatabases(root))

		const hit = await provider.for("AU").addressPoints?.find({
			street: "Bunda St",
			number: "125",
			unit: "83",
			postcode: "2601",
			bbox: null,
		})

		expect(hit).toMatchObject({
			lat: -35.2781,
			lon: 149.1329,
			source: "gnaf:au",
			unitMatched: true,
		})

		expect(provider.layerDatabases("au")[0]?.path).toBe(lookupPath)
	})
})
