// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The national Overture rooftop provider answers a `zh`-keyed lookup for a
 *   registered country with its database on disk.
 *
 *   It returns `{}` when the database is missing or the country is unregistered.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { dirname, resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import {
	licenseForOvertureCountry,
	nationalAddressLayerPath,
	overtureCountryLicense,
	streetLocaleForOvertureCountry,
} from "#geocode"
import { openNationalRegisterDatabases } from "#geocode/layers/registers"

const LICENSED_COUNTRIES = [
	"tw",
	"it",
	"es",
	"nl",
	"mx",
	"nz",
	"cz",
	"fi",
	"no",
	"pt",
	"dk",
	"be",
	"at",
	"ch",
	"pl",
	"jp",
	"ca",
	"br",
	"lu",
	"lv",
	"si",
	"sg",
	"li",
] as const

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("NationalRegisterDatabaseProvider (Overture metadata)", () => {
	it("maps countries dynamically to their street locales and records Overture country licenses", () => {
		for (const cc of LICENSED_COUNTRIES) {
			expect(overtureCountryLicense(cc), cc).toBeDefined()
		}

		expect(streetLocaleForOvertureCountry("TW")).toBe("zh")
		expect(streetLocaleForOvertureCountry("IT")).toBe("it")
		expect(streetLocaleForOvertureCountry("ES")).toBe("es")
		expect(streetLocaleForOvertureCountry("NL")).toBe("nl")
		expect(streetLocaleForOvertureCountry("MX")).toBe("es")
		expect(streetLocaleForOvertureCountry("NZ")).toBe("en")
		expect(streetLocaleForOvertureCountry("AT")).toBe("de")
		expect(streetLocaleForOvertureCountry("PL")).toBe("pl")
		expect(streetLocaleForOvertureCountry("CZ")).toBe("und")
		expect(streetLocaleForOvertureCountry("FI")).toBe("sv")
		expect(streetLocaleForOvertureCountry("NO")).toBe("no")
		expect(streetLocaleForOvertureCountry("PT")).toBe("pt")
		expect(streetLocaleForOvertureCountry("DK")).toBe("und")
		expect(streetLocaleForOvertureCountry("BE")).toBe("be")
		expect(streetLocaleForOvertureCountry("CH")).toBe("ch")
		expect(streetLocaleForOvertureCountry("JP")).toBe("ja")
		expect(streetLocaleForOvertureCountry("CA")).toBe("en")
		expect(streetLocaleForOvertureCountry("BR")).toBe("pt")
		expect(streetLocaleForOvertureCountry("LU")).toBe("und")
		expect(streetLocaleForOvertureCountry("LV")).toBe("und")
		expect(streetLocaleForOvertureCountry("SI")).toBe("und")
		expect(streetLocaleForOvertureCountry("SG")).toBe("und")
		expect(streetLocaleForOvertureCountry("LI")).toBe("de")
		expect(streetLocaleForOvertureCountry("kr")).toBe("und")
	})

	it("carries the upstream register's license alone, without an Overture addresses-theme grant", () => {
		// Overture declares no addresses-theme grant, so a CDLA expression here would assert a places grant.
		// Read through `overtureCountryLicense` because `licenseForOvertureCountry`
		// refuses an unsettled country.
		for (const country of LICENSED_COUNTRIES) {
			const entry = overtureCountryLicense(country)

			expect(entry, country).toBeDefined()
			expect(entry?.expression, country).toBeDefined()
			expect(entry?.expression ?? "", country).not.toMatch(/CDLA/)
			expect((entry?.candidates ?? []).join(" "), country).not.toMatch(/CDLA/)

			const summary = summarizeLicense(entry!.expression!)

			expect(summary.recognized, country).toBe(true)
			expect(summary.obligations, country).not.toContain(LicenseObligation.ShareAlike)
		}

		expect(licenseForOvertureCountry("es")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("IT")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("nl")).toBe("CC0-1.0")
		expect(licenseForOvertureCountry("NL")).toBe("CC0-1.0")
		expect(overtureCountryLicense("nl")?.register).toBe("OpenAddresses/NGR")
		expect(licenseForOvertureCountry("mx")).toBe("LicenseRef-INEGI-Terms")
		expect(licenseForOvertureCountry("MX")).toBe("LicenseRef-INEGI-Terms")
		expect(overtureCountryLicense("mx")?.register).toBe("OpenAddresses/AddressForAll/INEGI")
		expect(licenseForOvertureCountry("nz")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("cz")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("fi")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("no")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("pt")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("dk")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("be")).toBe("CC-BY-4.0 AND LicenseRef-Vlaanderen-Gratis-Hergebruik-1.0")
		expect(licenseForOvertureCountry("at")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("ch")).toBe("LicenseRef-swisstopo-OGD")
		expect(licenseForOvertureCountry("pl")).toBe("LicenseRef-PL-GUGiK-Open")
		expect(licenseForOvertureCountry("jp")).toBe("LicenseRef-PDL-1.0 OR CC-BY-4.0")

		expect(licenseForOvertureCountry("ca")).toBe(
			"LicenseRef-StatCan-Open-Licence AND CC-BY-4.0 AND LicenseRef-OGL-Yukon-2.0"
		)

		expect(licenseForOvertureCountry("CA")).toBe(
			"LicenseRef-StatCan-Open-Licence AND CC-BY-4.0 AND LicenseRef-OGL-Yukon-2.0"
		)

		expect(licenseForOvertureCountry("br")).toBe("LicenseRef-BR-IBGE-Open-Data")
		expect(licenseForOvertureCountry("BR")).toBe("LicenseRef-BR-IBGE-Open-Data")
		expect(overtureCountryLicense("br")?.register).toBe("br_ibge")
		expect(licenseForOvertureCountry("lu")).toBe("CC0-1.0")
		expect(overtureCountryLicense("lu")?.register).toBe("OpenAddresses/data.public.lu")
		expect(licenseForOvertureCountry("lv")).toBe("CC-BY-4.0")
		expect(licenseForOvertureCountry("si")).toBe("CC-BY-4.0")
		expect(overtureCountryLicense("si")?.register).toBe("GURS")
		expect(licenseForOvertureCountry("sg")).toBe("LicenseRef-Singapore-Open-Data-1.0")
		expect(licenseForOvertureCountry("li")).toBe("LicenseRef-LI-LLV-OGD-2")
		expect(() => licenseForOvertureCountry("kr")).toThrow(/COUNTRY_LICENSES/)
	})

	it("answers {} for a registered country whose database is not on disk, and for an unregistered one", async () => {
		const root = fixtures.use(await temporaryDirectory("overture-national-")).path
		const provider = fixtures.use(await openNationalRegisterDatabases(root))

		expect(provider.for("tw")).toEqual({})
		expect(provider.for("TW")).toEqual({})
		expect(provider.for("kr")).toEqual({})
	})

	it("opens the on-disk database with the country's street locale, so a 台/臺 query reaches the register's row", async () => {
		const root = fixtures.use(await temporaryDirectory("overture-national-")).path
		const lookupPath = nationalAddressLayerPath(root, "tw")
		const detailPath = resolvePath(dirname(lookupPath), "detail.db")
		const twLocale = streetLocaleForOvertureCountry("tw")
		const streetKey = normalizeStreetForKeyLocale("重慶南路一段", twLocale)

		await buildAddressLayer({
			records: (async function* () {
				yield {
					source: "overture:OpenAddresses/Taipei City Government Civil Affairs Bureau",
					sourceRecordID: "tw-1",
					country: "TW",
					subdivision: null,
					number: normalizeHouseNumberForKey("１２２號", twLocale),
					unit: null,
					streetRaw: "重慶南路一段",
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: null,
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "臺北市中正區",
							key: normalizeLocalityForKeyLocale("臺北市中正區", twLocale),
						},
					],
					adminCode: "建國里",
					lat: 25.0399658,
					lon: 121.5124584,
					placement: null,
					authority: null,
				}
			})(),
			sources: new Map([
				[
					"overture:OpenAddresses/Taipei City Government Civil Affairs Bureau",
					{ license: "CC-BY-4.0 AND OGDL-Taiwan-1.0", authority: null },
				],
			]),
			manifest: {
				name: "address-points-tw",
				version: "2026-06-17.0",
				tier: LayerTier.BuildLocal,
				license: "CC-BY-4.0 AND OGDL-Taiwan-1.0",
				attribution: null,
				source: "overture-addresses",
				sourceVintage: "2026-06-17.0",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath,
			detailPath,
		})

		const provider = fixtures.use(await openNationalRegisterDatabases(root))
		const lookup = provider.for("tw").addressPoints

		expect(lookup).toBeDefined()

		expect(
			await lookup?.find({ street: "重慶南路一段", number: "122號", region: "台北市", subregion: "中正區", bbox: null })
		).toMatchObject({ lat: 25.0399658, lon: 121.5124584 })

		expect(provider.for("TW")).toBe(provider.for("tw"))
	})

	it("discovers any on-disk national address-point database without a hand-kept country list", async () => {
		const root = fixtures.use(await temporaryDirectory("overture-national-any-")).path
		const lookupPath = nationalAddressLayerPath(root, "kr")
		const detailPath = resolvePath(dirname(lookupPath), "detail.db")
		const krLocale = streetLocaleForCountry("kr")
		const streetKey = normalizeStreetForKeyLocale("Sejong-daero", krLocale)

		await buildAddressLayer({
			records: (async function* () {
				yield {
					source: "overture:kr",
					sourceRecordID: "kr-1",
					country: "KR",
					subdivision: null,
					number: "110",
					unit: null,
					streetRaw: "Sejong-daero",
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: "04524",
					names: [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: "Seoul",
							key: normalizeLocalityForKeyLocale("Seoul", krLocale),
						},
					],
					adminCode: null,
					lat: 37.5663,
					lon: 126.9779,
					placement: null,
					authority: null,
				}
			})(),
			sources: new Map([["overture:kr", { license: "CC-BY-4.0", authority: null }]]),
			manifest: {
				name: "address-points-kr",
				version: "2026-12-01.0",
				tier: LayerTier.BuildLocal,
				license: "CC-BY-4.0",
				attribution: null,
				source: "overture-addresses",
				sourceVintage: "2026-12-01.0",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath,
			detailPath,
		})

		const provider = fixtures.use(await openNationalRegisterDatabases(root))
		const lookup = provider.for("KR").addressPoints

		expect(lookup).toBeDefined()

		expect(await lookup?.find({ street: "Sejong-daero", number: "110", postcode: "04524", bbox: null })).toMatchObject({
			lat: 37.5663,
			lon: 126.9779,
		})
	})
})
