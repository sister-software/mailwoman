// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { CountryISO2 } from "#country/codes"
import { OFFICIAL_LANGUAGES } from "#country/official-languages"
import {
	countriesDeclaredBy,
	countriesOfAddressSystem,
	countriesOfGrouping,
	countriesOfScript,
	countriesOfWeightsFamily,
	countriesSupportedToAtLeast,
	countriesWithSupportTarget,
	type CountrySet,
	dependentTerritories,
	hasCountry,
	intersect,
	type ISODateString,
	minus,
	union,
	worldCountries,
} from "#country/sets"
import { COUNTRY_SCRIPTS, SCRIPT_CODES } from "#country/writing-systems"
import { SUPPORT_DEPTHS, SUPPORT_TARGETS } from "#support"

/**
 * Stands in for a signature that states the set it needs.
 */
function takesWorld(countries: CountrySet<{ world: true }>): number {
	return countries.size
}

describe("worldCountries", () => {
	it("refuses a literal array or an unbranded set at compile time", () => {
		expect(takesWorld(worldCountries())).toBe(Object.values(CountryISO2).length)

		// @ts-expect-error A literal array is not a CountrySet.
		expect(() => takesWorld(["US", "FR"])).not.toThrow()

		// @ts-expect-error A plain Set carries no brand.
		expect(takesWorld(new Set(["US", "FR"]))).toBe(2)

		// @ts-expect-error A set from another source does not satisfy a world-set parameter.
		expect(takesWorld(countriesOfScript("Latn"))).toBeGreaterThan(0)
	})
})

describe("countriesOfScript", () => {
	it("places a country in every script its official languages are written in", () => {
		for (const script of ["Latn", "Cyrl"] as const) {
			expect(hasCountry(countriesOfScript(script), "RS")).toBe(true)
		}

		for (const script of ["Hani", "Hira", "Kana"] as const) {
			expect(hasCountry(countriesOfScript(script), "JP")).toBe(true)
		}

		for (const script of ["Hani", "Latn"] as const) {
			expect(hasCountry(countriesOfScript(script), "HK")).toBe(true)
			expect(hasCountry(countriesOfScript(script), "MO")).toBe(true)
		}
	})

	it("agrees with COUNTRY_SCRIPTS for every ISO country and script", () => {
		for (const script of SCRIPT_CODES) {
			const members = countriesOfScript(script)

			for (const code of Object.values(CountryISO2)) {
				expect(members.has(code)).toBe(COUNTRY_SCRIPTS[code]?.includes(script) ?? false)
			}
		}
	})

	it("covers every territory OFFICIAL_LANGUAGES gives an official language", () => {
		const withOfficial = Object.entries(OFFICIAL_LANGUAGES)
			.filter(([, entry]) => entry.official.length)
			.map(([code]) => code)

		expect(Object.keys(COUNTRY_SCRIPTS).toSorted()).toEqual(withOfficial.toSorted())
	})
})

describe("dependentTerritories", () => {
	it("reads the dependency column, and the sovereign states are the rest of the world", () => {
		const sovereign = minus(worldCountries(), dependentTerritories())

		expect(sovereign.size + dependentTerritories().size).toBe(worldCountries().size)
		expect(hasCountry(sovereign, "FR")).toBe(true)
		expect(hasCountry(sovereign, "PR")).toBe(false)
	})
})

describe("countriesOfAddressSystem", () => {
	const table = { members: { "US/local": 3, "CA/local": 3, "PR/latin": 3, "FR/local": 1, "XX/local": 3 } }

	it("collects every ISO country whose member shares the system country's id", () => {
		expect([...countriesOfAddressSystem("us", table)].toSorted()).toEqual(["CA", "PR", "US"])
	})

	it("refuses a table without the system country's local member", () => {
		expect(() => countriesOfAddressSystem("jp", table)).toThrow(/JP\/local/)
	})
})

describe("countriesOfWeightsFamily", () => {
	it("joins locale regions and languages through OFFICIAL_LANGUAGES", () => {
		const cjk = countriesOfWeightsFamily({ family: "cjk", locales: ["cjk", "ja-jp", "zh-cn"], languages: ["ko"] })

		for (const code of ["JP", "CN", "TW", "HK", "MO", "SG", "KR", "KP"]) {
			expect(hasCountry(cjk, code)).toBe(true)
		}

		expect(hasCountry(cjk, "US")).toBe(false)
	})
})

describe("countriesDeclaredBy", () => {
	it("keeps the declaration's order and refuses a non-ISO code", () => {
		expect([...countriesDeclaredBy("test", ["NL", "DE"])]).toEqual(["NL", "DE"])
		expect(() => countriesDeclaredBy("test", ["NL", "QQ", "ZZ"])).toThrow(/test lists .*QQ, ZZ/)
	})
})

describe("countriesOfGrouping", () => {
	it("returns the ISO members as a set and the codes CountryISO2 can't hold in outside", () => {
		const { set, outside } = countriesOfGrouping("wb-high-income", "2026-11-24", [
			{ code: "NL" },
			{ code: "JG" },
			{ code: "SU" },
		])

		expect([...set]).toEqual(["NL"])
		expect(outside).toEqual(["JG", "SU"])
		// @ts-expect-error A bare year is not an ISO YYYY-MM-DD date string.
		expect(() => countriesOfGrouping("eu", "2026", [])).toThrow(TypeError)
		expect(() => countriesOfGrouping("eu", "2026" as ISODateString, [])).toThrow(TypeError)
	})

	it("composes continent grouping members with optional transcontinental filtering", () => {
		const members = [
			{ code: "GB", transcontinental: false },
			{ code: "TR", transcontinental: true },
			{ code: "RU", transcontinental: true },
		]

		const allEurope = countriesOfGrouping("europe", "2026-12-10", members)

		const coreEurope = countriesOfGrouping(
			"europe",
			"2026-12-10",
			members.filter((member) => !member.transcontinental)
		)

		expect([...allEurope.set].toSorted()).toEqual(["GB", "RU", "TR"])
		expect([...coreEurope.set]).toEqual(["GB"])
	})
})

describe("support-target sets", () => {
	it("collects every country appearing in SUPPORT_TARGETS and enforces brand isolation", () => {
		const targeted = countriesWithSupportTarget()
		const expected = [...new Set(SUPPORT_TARGETS.map((target) => target.country))].toSorted()

		expect([...targeted].toSorted()).toEqual(expected)
		expect(hasCountry(targeted, "US")).toBe(true)
		expect(hasCountry(targeted, "JP")).toBe(true)
		expect(hasCountry(targeted, "AQ")).toBe(false)

		// @ts-expect-error A support-target set does not satisfy a world-set parameter.
		takesWorld(targeted)
	})

	it("filters SUPPORT_TARGETS monotonically by SUPPORT_DEPTHS order", () => {
		const rooftop = countriesSupportedToAtLeast("address-point")
		const street = countriesSupportedToAtLeast("street")
		const postcode = countriesSupportedToAtLeast("postcode")
		const locality = countriesSupportedToAtLeast("locality")
		const country = countriesSupportedToAtLeast("country")

		expect([...country].toSorted()).toEqual([...countriesWithSupportTarget()].toSorted())

		for (const depth of SUPPORT_DEPTHS) {
			const maxIndex = SUPPORT_DEPTHS.indexOf(depth)

			const expected = [
				...new Set(
					SUPPORT_TARGETS.filter((target) => SUPPORT_DEPTHS.indexOf(target.depth) <= maxIndex).map(
						(target) => target.country
					)
				),
			].toSorted()

			expect([...countriesSupportedToAtLeast(depth)].toSorted()).toEqual(expected)
		}

		expect(hasCountry(rooftop, "US")).toBe(true)
		expect(hasCountry(rooftop, "JP")).toBe(false)
		expect(hasCountry(street, "CA")).toBe(true)
		expect(hasCountry(street, "JP")).toBe(false)
		expect(hasCountry(postcode, "JP")).toBe(true)
		expect(hasCountry(locality, "GB")).toBe(true)

		for (const code of rooftop) {
			expect(street.has(code)).toBe(true)
		}

		for (const code of street) {
			expect(postcode.has(code)).toBe(true)
		}

		for (const code of postcode) {
			expect(locality.has(code)).toBe(true)
		}

		const requiresRooftop = (set: CountrySet<{ supportDepthAtLeast: "address-point" }>): number => set.size

		expect(requiresRooftop(rooftop)).toBeGreaterThan(0)
		// @ts-expect-error A shallower depth brand does not satisfy a deeper requirement.
		expect(requiresRooftop(street)).toBeGreaterThan(0)
	})
})

describe("set operations", () => {
	it("keep the brand and combine members", () => {
		const latin = countriesOfScript("Latn")
		const cyrillic = countriesOfScript("Cyrl")
		const both = intersect(latin, cyrillic)

		expect(hasCountry(both, "RS")).toBe(true)
		expect(hasCountry(both, "FR")).toBe(false)
		expect(union(latin, cyrillic).size).toBe(latin.size + cyrillic.size - both.size)
		expect(hasCountry(minus(cyrillic, latin), "RU")).toBe(true)

		// @ts-expect-error A union's spec records the operation, so it is not a world set.
		takesWorld(union(latin, cyrillic))
	})
})
