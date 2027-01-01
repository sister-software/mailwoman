// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies that `NationalRegisterDatabaseProvider` and `openNationalRegisterDatabases` serve
 * Australia's keyed G-NAF layer under `db/address-points/address-points-au/lookup.db`.
 *
 * Checks that `LicenseRef-Open-GNAF-EULA-2016` passes `share-alike` and `unresolved` refusals,
 * while share-alike or unmanifested databases fail under an obligation refusal.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import {
	type AddressLookupDatabase,
	createAddressScopedKeyTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { GNAF_ATTRIBUTION, GNAF_LICENSE, GNAF_SOURCE_NAME } from "@mailwoman/source-register/sources/gnaf"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname, resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { nationalAddressLayerPath } from "#geocode/layers/national-overture"
import { NationalRegisterDatabaseProvider, openNationalRegisterDatabases } from "#geocode/layers/registers"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function writeAUFixture(root: string, options: { license?: string | null } = {}): Promise<string> {
	const lookupPath = nationalAddressLayerPath(root, "au")
	const detailPath = resolvePath(dirname(lookupPath), "detail.db")

	if (options.license === null) {
		await makeDirectories(dirname(lookupPath))

		using db = new DatabaseClient<AddressLookupDatabase>(lookupPath)

		await createAddressScopedKeyTable(db, "key_postcode")

		return lookupPath
	}

	const streetKey = normalizeStreetForKeyLocale("Bunda Street", streetLocaleForCountry("AU"))
	const license = options.license ?? GNAF_LICENSE

	await buildAddressLayer({
		records: (async function* () {
			yield {
				source: `${GNAF_SOURCE_NAME}:au`,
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
				lat: -35.27776335,
				lon: 149.13254498,
				placement: "rooftop",
				authority: "Geoscape Australia",
			}
		})(),
		sources: new Map([[`${GNAF_SOURCE_NAME}:au`, { license, authority: "Geoscape Australia" }]]),
		manifest: {
			name: "gnaf-address-points-au",
			version: "may26-gda2020",
			tier: LayerTier.BuildLocal,
			license,
			attribution: GNAF_ATTRIBUTION,
			source: `${GNAF_SOURCE_NAME}:au`,
			sourceVintage: "may26-gda2020",
			sourceURL: "https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf",
			localityLevel: "finest",
			buildCmd: "mailwoman gazetteer build gnaf-rooftop",
			buildSHA: "0000000000000000000000000000000000000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-12-21T00:00:00.000Z",
		},
		lookupPath,
		detailPath,
	})

	return lookupPath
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

	it("opens keyed db/address-points/address-points-au/lookup.db with en street keying and unit matching", async () => {
		const root = fixtures.use(await temporaryDirectory("national-registers-au-")).path
		const path = await writeAUFixture(root.toString())
		const provider = fixtures.use(await openNationalRegisterDatabases(root))
		const lookup = provider.for("AU").addressPoints

		expect(lookup).toBeDefined()
		expect(provider.for("au")).toBe(provider.for("AU"))

		expect(
			await lookup?.find({
				street: "Bunda St",
				number: "125",
				unit: "83",
				postcode: "2601",
				locality: "Canberra",
				bbox: { minLat: -35.35, maxLat: -35.2, minLon: 149.05, maxLon: 149.2 },
			})
		).toMatchObject({ lat: -35.27776335, lon: 149.13254498, source: "gnaf:au", unitMatched: true })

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
})
