// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { layoutCitationForCountry } from "#address/layouts"
import { designatorsInText, designatorTableFor } from "#designators/tables"
import { formatDualRegimeAddress, K_ADDRESS_CONVENTIONS, kAddressConventionFor } from "#k-address/conventions"
import { AddressingRegime, type KAddressPartnerCountry } from "#k-address/types"

const PARTNER_COUNTRIES: readonly KAddressPartnerCountry[] = ["BW", "ET", "KG", "MN", "TZ", "UZ"]

describe("K-Address international rollout dual-regime conventions", () => {
	it("covers all six partner countries with verified primary citations and designator tables", () => {
		for (const cc of PARTNER_COUNTRIES) {
			const convention = kAddressConventionFor(cc)

			expect(convention, cc).not.toBeNull()
			expect(convention!.country).toBe(cc)
			expect(convention!.primaryCitation).toEqual(layoutCitationForCountry(cc))
			expect(convention!.primaryCitation.sha256).toMatch(/^[0-9a-f]{64}$/u)
			expect(convention!.legacyRegime.examples.length).toBeGreaterThan(0)
			expect(convention!.kAddressRegime.examples.length).toBeGreaterThan(0)
			expect(designatorTableFor(cc), cc).not.toBeNull()
		}

		expect(kAddressConventionFor("ZZ")).toBeNull()
		expect(kAddressConventionFor("")).toBeNull()
		expect(kAddressConventionFor(null)).toBeNull()
		expect(formatDualRegimeAddress({ locality: "Nowhere" }, "ZZ")).toBe("")
	})

	it("attaches archived UPU S42 SAFD SHA-256 receipts for BW, MN, TZ, and UZ without fabricating ET or KG", () => {
		expect(K_ADDRESS_CONVENTIONS.BW.s42Record?.sha256).toBe(
			"a70cb45bee8574bbe50dee7ae03f24ac4da4140dc49e802579678b0b6a26479c"
		)

		expect(K_ADDRESS_CONVENTIONS.MN.s42Record?.sha256).toBe(
			"86e32fc2990e1aefd3f527fbbcec32f944316dc0d78c7ddf0ea172c49081f30a"
		)

		expect(K_ADDRESS_CONVENTIONS.TZ.s42Record?.sha256).toBe(
			"b1aff63b6cb605436c8099bdc91eff1404d080fa479a01741e3d4607acc0e475"
		)

		expect(K_ADDRESS_CONVENTIONS.UZ.s42Record?.sha256).toBe(
			"968d2ecfeccf2d4c03159ec709d4108f49eada91e674ca6d97636077196c5979"
		)

		// Ethiopia and Kyrgyzstan have no UPU S42 SAFD.
		// Both cite UPU PAS descriptions directly.
		expect(K_ADDRESS_CONVENTIONS.ET.s42Record).toBeNull()
		expect(K_ADDRESS_CONVENTIONS.ET.primaryCitation.url).toContain("ethEn.pdf")
		expect(K_ADDRESS_CONVENTIONS.KG.s42Record).toBeNull()
		expect(K_ADDRESS_CONVENTIONS.KG.primaryCitation.url).toContain("kgzEn.pdf")
	})

	it("validates postcodes and scripts across all six partner countries", () => {
		expect(K_ADDRESS_CONVENTIONS.BW.postcodePattern).toBeNull()
		expect(K_ADDRESS_CONVENTIONS.ET.postcodePattern?.test("1000")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.ET.scripts).toEqual(expect.arrayContaining(["Ethi", "Latn"]))
		expect(K_ADDRESS_CONVENTIONS.KG.postcodePattern?.test("720001")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.KG.scripts).toEqual(expect.arrayContaining(["Cyrl", "Latn"]))
		expect(K_ADDRESS_CONVENTIONS.MN.postcodePattern?.test("14560")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.MN.postcodePattern?.test("14190-0007")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.MN.scripts).toEqual(expect.arrayContaining(["Cyrl", "Latn"]))
		expect(K_ADDRESS_CONVENTIONS.TZ.postcodePattern?.test("11101")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.UZ.postcodePattern?.test("100047")).toBe(true)
		expect(K_ADDRESS_CONVENTIONS.UZ.scripts).toEqual(expect.arrayContaining(["Cyrl", "Latn"]))
	})

	it("formats both legacy and K-Address forms for every partner country", () => {
		expect(
			formatDualRegimeAddress({ house_number: "1234", locality: "Gaborone" }, "BW", {
				regime: AddressingRegime.Legacy,
				singleLine: true,
			})
		).toBe("Plot 1234, Gaborone")

		expect(
			formatDualRegimeAddress(
				{
					street: "Bole Road",
					house_number: "14-2",
					dependent_locality: "Bole Sub-City",
					postcode: "1000",
					locality: "Addis Ababa",
				},
				"ET",
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("Bole Road 14-2, Bole Sub-City, 1000 Addis Ababa")

		expect(
			formatDualRegimeAddress(
				{
					street: "Chingis Avenue",
					house_number: "23",
					dependent_locality: "2-r khoroo",
					subregion: "Khan-Uul District",
					locality: "Ulaanbaatar",
					postcode: "17040-0046",
				},
				"MN",
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("Chingis Avenue 23, 2-r khoroo, Khan-Uul District, Ulaanbaatar 17040-0046")

		expect(
			formatDualRegimeAddress(
				{
					house_number: "22",
					street: "Samora Avenue",
					postcode: "11101",
					locality: "Kivukoni",
					region: "Dar es Salaam",
				},
				"TZ",
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("22 Samora Avenue, 11101 Kivukoni, Dar es Salaam")

		expect(
			formatDualRegimeAddress(
				{
					street: "Amir Temur shohko'chasi",
					house_number: "18",
					postcode: "100047",
					locality: "Toshkent",
				},
				"UZ",
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("Amir Temur shohko'chasi 18, 100047 Toshkent")

		expect(
			formatDualRegimeAddress(
				{
					street: "Chuy Avenue",
					house_number: "193",
					postcode: "720001",
					locality: "Bishkek",
				},
				"KG",
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("Chuy Avenue 193, 720001 Bishkek")
	})

	it("matches country-specific designators in Cyrillic, Ge'ez, Swahili, Uzbek, and English inputs", () => {
		expect(
			designatorsInText("K. 3 W.47 house no 268, ቀበሌ 03 ወረዳ 05", designatorTableFor("ET")!).map((r) => r.spelling)
		).toEqual(expect.arrayContaining(["Kebele", "Woreda", "House No", "ቀበሌ", "ወረዳ"]))

		expect(
			designatorsInText("7 микрорайон, д. 24, кв. 12, батир 5", designatorTableFor("KG")!).map((r) => r.spelling)
		).toEqual(expect.arrayContaining(["микрорайон", "дом", "квартира", "батир"]))

		expect(
			designatorsInText("10-р хороолол, 8-р хороо, 11 давхар 1102 тоот", designatorTableFor("MN")!).map(
				(r) => r.spelling
			)
		).toEqual(expect.arrayContaining(["хороолол", "хороо", "давхар", "тоот"]))

		expect(
			designatorsInText("S.L.P. 3002, Block A, Fl 2, Jumba la Ushirika", designatorTableFor("TZ")!).map(
				(r) => r.spelling
			)
		).toEqual(expect.arrayContaining(["S.L.P.", "Block", "Fl", "Jumba"]))

		expect(
			designatorsInText("Chilonzor mahalla, 18 uy, 35 xonadon, 4 korp.", designatorTableFor("UZ")!).map(
				(r) => r.spelling
			)
		).toEqual(expect.arrayContaining(["mahalla", "uy", "xonadon", "korpus"]))
	})
})
