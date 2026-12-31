// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import {
	Alpha3ToCountryRecord,
	COUNTRY_SURFACE_FORMS,
	countryRenderForms,
	isTwoLetterCountryCode,
	countrySurfaceForms,
	formatAsCountryISO2,
	isAlpha2CodeShape,
	isCountryToken,
	matchCountry,
	resolveCountryISO2,
} from "#country"

test("matchCountry: resolves alpha-2, alpha-3, and name (case-insensitive) to the iso2", () => {
	expect(matchCountry("US")?.iso2).toBe("US")
	expect(matchCountry("usa")?.iso2).toBe("US") // alpha-3, lower-case
	expect(matchCountry("DE")?.iso2).toBe("DE")
	expect(matchCountry("DEU")?.iso2).toBe("DE") // alpha-3
	expect(matchCountry("  gb ")?.iso2).toBe("GB") // trimmed
})

test("matchCountry: resolves Romania's current alpha-3 and the one ISO retired in 2002", () => {
	// The ISO table filed Romania under `ROM`, which ISO replaced with `ROU` in 2002,
	// so `matchCountry` answered `null` for a feed carrying the current code.
	// `ROU` is the ISO entry and `ROM` is a curated surface form, because address
	// data outlives a standard's revisions.
	expect(matchCountry("ROU")?.iso2).toBe("RO")
	expect(matchCountry("rou")?.iso2).toBe("RO")
	expect(matchCountry("ROM")?.iso2).toBe("RO")
	expect(matchCountry("Romania")?.iso2).toBe("RO")
})

test("matchCountry: resolves the Virgin Islands' own abbreviation to VI rather than the United States", () => {
	// `Bordeaux, St John 00830, USVI` resolved outside the territory once a model read `USVI` as the country (#3520).
	expect(matchCountry("USVI")?.iso2).toBe("VI")
	expect(matchCountry("U.S.V.I.")?.iso2).toBe("VI")
	expect(matchCountry("usvi")?.iso2).toBe("VI")
})

test("every alpha-3 code resolves to an alpha-2 this repository names", () => {
	// A code filed under a name the alpha-2 table spells differently answers `null`,
	// which is how the Romania entry stayed wrong.
	for (const [alpha3, name] of Object.entries(Alpha3ToCountryRecord)) {
		expect(matchCountry(alpha3)?.iso2, `${alpha3} (${name})`).toBeDefined()
	}
})

test("matchCountry: returns the canonical name + the matched surface; null when unknown", () => {
	const m = matchCountry("US")
	expect(m).not.toBeNull()
	expect(typeof m!.canonical).toBe("string")
	expect(m!.canonical!.length).toBeGreaterThan(0)
	expect(matchCountry("  US ")?.matched).toBe("US") // matched is the trimmed surface

	expect(matchCountry("Narnia")).toBeNull()
	expect(matchCountry("")).toBeNull()
	expect(matchCountry(null)).toBeNull()
	expect(matchCountry(null)).toBeNull()
})

test("countrySurfaceForms: curated forms round-trip back through matchCountry", () => {
	const forms = countrySurfaceForms("US")
	expect(forms.length).toBeGreaterThan(0)

	for (const form of forms) {
		expect(matchCountry(form)?.iso2).toBe("US")
	}

	// unknown / uncurated iso2 → empty
	expect(countrySurfaceForms("ZZ")).toEqual([])
})

test("isCountryToken: true for any recognized form, false otherwise", () => {
	for (const tok of ["US", "usa", "DE", "deu", "GB"]) {
		expect(isCountryToken(tok)).toBe(true)
	}

	for (const tok of ["Narnia", "", 7, null, undefined]) {
		expect(isCountryToken(tok)).toBe(false)
	}
})

test("formatAsCountryISO2 normalizes an explicit code and rejects other input", () => {
	expect(formatAsCountryISO2(" us ")).toBe("US")
	expect(() => formatAsCountryISO2("USA")).toThrow(/ISO 3166-1 alpha-2/)
	expect(() => formatAsCountryISO2("XX")).toThrow(/ISO 3166-1 alpha-2/)
})

test("isAlpha2CodeShape admits the two codes the corpus keys on that ISO does not list", () => {
	// This is why it exists beside `formatAsCountryISO2`, which rejects both.
	// `XK` is Kosovo, in the source register and the `operational-non-iso-codes` regime.
	// `ZZ` is what a corpus fragment row stores when its country is undetermined.
	expect(isAlpha2CodeShape("XK")).toBe(true)
	expect(isAlpha2CodeShape("ZZ")).toBe(true)
	expect(() => formatAsCountryISO2("XK")).toThrow(/ISO 3166-1 alpha-2/)
	expect(() => formatAsCountryISO2("ZZ")).toThrow(/ISO 3166-1 alpha-2/)
})

test("isAlpha2CodeShape refuses a case or length a country filter would match nothing with", () => {
	// WOF record 1141959953 publishes `Nl`.
	// A filter comparing it against a row's `NL` selects zero rows.
	expect(isAlpha2CodeShape("Nl")).toBe(false)
	expect(isAlpha2CodeShape("nl")).toBe(false)
	expect(isAlpha2CodeShape("NLD")).toBe(false)
	expect(isAlpha2CodeShape("N")).toBe(false)
	expect(isAlpha2CodeShape(" NL")).toBe(false)
	expect(isAlpha2CodeShape("")).toBe(false)
	expect(isAlpha2CodeShape(undefined)).toBe(false)
	expect(isAlpha2CodeShape(42)).toBe(false)
})

test("countryRenderForms writes every curated country in a form other than a two-letter code", () => {
	for (const iso2 of Object.keys(COUNTRY_SURFACE_FORMS)) {
		const forms = countryRenderForms(iso2)

		expect(forms.length, iso2).toBeGreaterThan(0)
		expect(forms.filter(isTwoLetterCountryCode), iso2).toEqual([])
	}

	expect(countryRenderForms("CA")).toEqual(["Canada", "CAN"])
	expect(countryRenderForms("US")).not.toContain("US")
	expect(countryRenderForms("US")).not.toContain("U.S.")
	expect(countryRenderForms("GB")).toEqual(["United Kingdom", "Great Britain", "Britain"])
	expect(countryRenderForms("JP")).toContain("日本")
	// The matcher still reads the codes a renderer leaves out.
	expect(matchCountry("CA")?.iso2).toBe("CA")
})

test("countryRenderForms with afterPostcode restores safe own alpha-2 codes without dotted abbreviations (#3519)", () => {
	expect(countryRenderForms("CA", { afterPostcode: true })).toEqual(["Canada", "CA", "CAN"])
	expect(countryRenderForms("MX", { afterPostcode: true })).toEqual(["Mexico", "México", "MX", "MEX"])
	// US never emits CA as a country and keeps dotted U.S. excluded.
	expect(countryRenderForms("US", { afterPostcode: true })).toContain("US")
	expect(countryRenderForms("US", { afterPostcode: true })).not.toContain("U.S.")
	expect(countryRenderForms("US", { afterPostcode: true })).not.toContain("CA")

	// GB restores its ISO alpha-2 code (GB) while keeping non-ISO UK and dotted U.K. excluded.
	expect(countryRenderForms("GB", { afterPostcode: true })).toEqual([
		"United Kingdom",
		"Great Britain",
		"Britain",
		"GB",
	])
})

test("matchCountry recognizes Mongolian, Kyrgyz, Uzbek, and Ethiopian endonyms", () => {
	expect(matchCountry("Монгол Улс")).toEqual({ iso2: "MN", canonical: "Mongolia", matched: "Монгол Улс" })
	expect(matchCountry("Монгол")).toEqual({ iso2: "MN", canonical: "Mongolia", matched: "Монгол" })
	expect(matchCountry("Кыргызстан")).toEqual({ iso2: "KG", canonical: "Kyrgyzstan", matched: "Кыргызстан" })
	expect(matchCountry("O'zbekiston")).toEqual({ iso2: "UZ", canonical: "Uzbekistan", matched: "O'zbekiston" })
	expect(matchCountry("ኢትዮጵያ")).toEqual({ iso2: "ET", canonical: "Ethiopia", matched: "ኢትዮጵያ" })
	expect(matchCountry("Vietnam")?.iso2).toBe("VN")
	expect(matchCountry("Việt Nam")?.iso2).toBe("VN")
	expect(resolveCountryISO2("Vietnam")).toBe("VN")
})

test("resolveCountryISO2 resolves all 249 ISO alpha-2 codes without expanding isCountryToken", () => {
	expect(resolveCountryISO2("RU")).toBe("RU")
	expect(resolveCountryISO2("se")).toBe("SE")
	expect(resolveCountryISO2("CZ")).toBe("CZ")
	expect(resolveCountryISO2("PL")).toBe("PL")
	expect(resolveCountryISO2("TH")).toBe("TH")
	expect(resolveCountryISO2("FRA")).toBe("FR")
	expect(resolveCountryISO2("Colômbia")).toBe("CO")
	expect(resolveCountryISO2("XX")).toBeNull()
	expect(resolveCountryISO2("ZZ")).toBeNull()
	expect(isCountryToken("RU")).toBe(false)
})
