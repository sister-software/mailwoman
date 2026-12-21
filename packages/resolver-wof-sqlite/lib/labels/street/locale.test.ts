// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OFFICIAL_LANGUAGES } from "@mailwoman/codex/country/official-languages"
import { describe, expect, it } from "vitest"

import { streetLocaleForCountry } from "#labels/street/locale"
import {
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	parseStreetLocale,
	STREET_LOCALES,
	streetKeyRulesOf,
	streetKeyVariants,
	streetLocaleForSurface,
} from "#labels/street/normalize"

describe("streetLocaleForCountry", () => {
	it("folds a single-language country under that language's locale", () => {
		expect(streetLocaleForCountry("GB")).toBe("en")
		expect(streetLocaleForCountry("fr")).toBe("fr")
		expect(streetLocaleForCountry("DE")).toBe("de")
		expect(streetLocaleForCountry("PT")).toBe("pt")
		expect(streetLocaleForCountry("BR")).toBe("pt")
		expect(streetLocaleForCountry("NO")).toBe("no")
		expect(streetLocaleForCountry("SE")).toBe("sv")
		expect(streetLocaleForCountry("VN")).toBe("vn")
		expect(streetLocaleForCountry("TW")).toBe("zh")
		expect(streetLocaleForCountry("JP")).toBe("ja")
		expect(streetLocaleForCountry("PK")).toBe("en")
	})

	it("routes multilingual BE, CH, CA, and IN surfaces across their official languages", () => {
		const be = streetLocaleForCountry("BE")
		const ch = streetLocaleForCountry("CH")
		const ca = streetLocaleForCountry("CA")
		const india = streetLocaleForCountry("IN")

		expect(be).toBe("be")
		expect(ch).toBe("ch")
		expect(ca).toBe("en")
		expect(india).toBe("in")

		expect(streetLocaleForSurface("Rue de la Loi", be)).toBe("fr")
		expect(streetLocaleForSurface("Brusselsesteenweg", be)).toBe("nl")
		expect(streetLocaleForSurface("Bahnhofstraße", be)).toBe("de")

		expect(streetLocaleForSurface("Bahnhofstrasse", ch)).toBe("de")
		expect(streetLocaleForSurface("Rue du Rhône", ch)).toBe("fr")
		expect(streetLocaleForSurface("Via Nassa", ch)).toBe("it")

		expect(streetLocaleForSurface("Rue Sainte-Catherine", ca)).toBe("fr")
		expect(streetLocaleForSurface("Fifth Avenue", ca)).toBe("en")

		expect(streetLocaleForSurface("Gali Paranthe Wali", india)).toBe("und")
		expect(streetLocaleForSurface("Ch. Charan Singh Marg", india)).toBe("in")
	})

	it("folds the United States under us, which keys a street like en and skips the French surface route", () => {
		const locale = streetLocaleForCountry("US")

		expect(locale).toBe("us")
		expect(streetLocaleForSurface("Promenade Blvd", locale)).toBe("us")

		expect(normalizeStreetForKeyLocale("Promenade Blvd", locale)).toBe(
			normalizeStreetForKeyLocale("Promenade Blvd", parseStreetLocale("en"))
		)
	})

	it("refuses a spelling that is no street locale, and routes each surface to a locale that exists", () => {
		expect(() => parseStreetLocale("gb")).toThrow(/"gb" is no street locale/)

		for (const locale of STREET_LOCALES) {
			for (const route of streetKeyRulesOf(locale).surfaceRoute) {
				expect(STREET_LOCALES).toContain(route.locale)
			}
		}
	})

	it("answers every ISO 3166-1 country with a locale the normalizer keys under", () => {
		const locales = new Set<string>(STREET_LOCALES)

		for (const country of Object.keys(OFFICIAL_LANGUAGES)) {
			expect(locales.has(streetLocaleForCountry(country))).toBe(true)
		}

		expect(streetLocaleForCountry("KR")).toBe("und")
	})

	it("keeps Japanese keys compatible with pre-built NFKD rows while probing Kanji chōme variants", () => {
		const ja = streetLocaleForCountry("JP")
		const und = parseStreetLocale("und")
		const rules = streetKeyRulesOf(ja)

		expect(ja).toBe("ja")
		expect(rules.localityFromRegionAndSubregion).toBe(true)
		expect(rules.canonicalMorphology).toBe("han")

		expect(normalizeLocalityForKeyLocale("茨城県つくばみらい市", ja)).toBe(
			normalizeLocalityForKeyLocale("茨城県つくばみらい市", und)
		)

		expect(normalizeStreetForKeyLocale("東野町河原", ja)).toBe(normalizeStreetForKeyLocale("東野町河原", und))
		expect(streetKeyVariants("天満町3丁目", ja)).toEqual(["天満町3丁目", "天満町三丁目"])
		expect(streetKeyVariants("丸の内 12丁目", ja)).toContain("丸の内十二丁目")
	})

	it("folds an und street with the shared fold alone", () => {
		const und = streetLocaleForCountry("KR")

		expect(und).toBe("und")
		expect(normalizeStreetForKeyLocale("Rue de la Loi", und)).toBe("rue de la loi")
		expect(normalizeStreetForKeyLocale("Bahnhofstraße", und)).toBe("bahnhofstrasse")
	})
})
