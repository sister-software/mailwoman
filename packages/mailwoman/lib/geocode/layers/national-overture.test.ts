// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The national Overture rooftop provider answers a `zh`-keyed lookup for a
 *   registered country with its database on disk.
 *
 *   It returns `{}` when the database is missing or the country is unregistered.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import {
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	createAddressPointTable,
} from "@mailwoman/resolver-wof-sqlite/address"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { dirname } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import {
	licenseForOvertureCountry,
	nationalAddressPointsPath,
	overtureCountryLicense,
	OvertureNationalDatabaseProvider,
	streetLocaleForOvertureCountry,
	supportedOvertureCountries,
} from "#geocode"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("OvertureNationalDatabaseProvider", () => {
	it("registers supported countries under their street locales and refuses an unregistered country loudly", () => {
		for (const cc of [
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
		]) {
			expect(supportedOvertureCountries(), cc).toContain(cc)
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
		expect(streetLocaleForOvertureCountry("FI")).toBe("und")
		expect(streetLocaleForOvertureCountry("NO")).toBe("und")
		expect(streetLocaleForOvertureCountry("PT")).toBe("und")
		expect(streetLocaleForOvertureCountry("DK")).toBe("und")
		expect(streetLocaleForOvertureCountry("BE")).toBe("und")
		expect(streetLocaleForOvertureCountry("CH")).toBe("und")
		expect(streetLocaleForOvertureCountry("JP")).toBe("und")
		expect(streetLocaleForOvertureCountry("CA")).toBe("en")
		expect(streetLocaleForOvertureCountry("BR")).toBe("und")
		expect(streetLocaleForOvertureCountry("LU")).toBe("und")
		expect(streetLocaleForOvertureCountry("LV")).toBe("und")
		expect(streetLocaleForOvertureCountry("SI")).toBe("und")
		expect(streetLocaleForOvertureCountry("SG")).toBe("und")
		expect(streetLocaleForOvertureCountry("LI")).toBe("de")
		expect(() => streetLocaleForOvertureCountry("kr")).toThrow(/NATIONAL_OVERTURE_COUNTRIES/)
	})

	it("carries the upstream register's license alone, without an Overture addresses-theme grant", () => {
		// Overture declares no addresses-theme grant, so a CDLA expression here would assert a places grant.
		// Read through `overtureCountryLicense` because `licenseForOvertureCountry`
		// refuses an unsettled country.
		for (const country of supportedOvertureCountries()) {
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
		const provider = fixtures.use(await OvertureNationalDatabaseProvider.create(root))

		expect(provider.for("tw")).toEqual({})
		expect(provider.for("TW")).toEqual({})
		expect(provider.for("kr")).toEqual({})
	})

	it("opens the on-disk database with the country's street locale, so a 台/臺 query reaches the register's row", async () => {
		const root = fixtures.use(await temporaryDirectory("overture-national-")).path
		const path = nationalAddressPointsPath(root, "tw")

		await makeDirectories(dirname(path))

		{
			using kdb = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(kdb)

			const street = normalizeStreetForKeyLocale("重慶南路一段", streetLocaleForOvertureCountry("tw"))

			kdb
				.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
				.run(
					street,
					street,
					normalizeHouseNumberForKey("１２２號", streetLocaleForOvertureCountry("tw")),
					null,
					null,
					normalizeLocalityForKeyLocale("臺北市中正區", streetLocaleForOvertureCountry("tw")),
					"重慶南路一段",
					25.0399658,
					121.5124584,
					"overture:OpenAddresses/Taipei City Government Civil Affairs Bureau",
					"2026-06-17.0",
					"建國里",
					null
				)
		}

		const provider = fixtures.use(await OvertureNationalDatabaseProvider.create(root))
		const lookup = provider.for("tw").addressPoints

		expect(lookup).toBeDefined()

		expect(
			lookup?.find({ street: "重慶南路一段", number: "122號", region: "台北市", subregion: "中正區", bbox: null })
		).toMatchObject({ lat: 25.0399658, lon: 121.5124584 })

		expect(provider.for("TW")).toBe(provider.for("tw"))
	})

	it("discovers any on-disk national address-point database without a hand-kept country list", async () => {
		const root = fixtures.use(await temporaryDirectory("overture-national-any-")).path
		const path = nationalAddressPointsPath(root, "kr")

		await makeDirectories(dirname(path))

		{
			using kdb = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(kdb)

			const street = normalizeStreetForKeyLocale("Sejong-daero", streetLocaleForCountry("kr"))

			kdb
				.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
				.run(
					street,
					street,
					"110",
					null,
					"04524",
					"seoul",
					"Sejong-daero",
					37.5663,
					126.9779,
					"overture:kr",
					"2026-12-01.0",
					null,
					null
				)
		}

		const provider = fixtures.use(await OvertureNationalDatabaseProvider.create(root))
		const lookup = provider.for("KR").addressPoints

		expect(lookup).toBeDefined()

		expect(lookup?.find({ street: "Sejong-daero", number: "110", postcode: "04524", bbox: null })).toMatchObject({
			lat: 37.5663,
			lon: 126.9779,
		})
	})
})
