// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	applyCountryCode,
	applyExplicitCountryScope,
	readRegionCodeAsCountry,
	retagTrailingCountryLocality,
	writtenCountryCode,
} from "#resolve/country-code"

const RUSSIA: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 85_632_685,
	name: "Russia",
	placetype: "country",
	country: "RU",
	lat: 61,
	lon: 97,
	score: 8,
	exactMatch: true,
}

function node(tag: string, value: string, start: number): AddressNode {
	return { tag, value, start, end: start + value.length, confidence: 0.9, children: [] } as AddressNode
}

const backendOf = (places: ResolvedPlace[]): ResolverBackend => ({ findPlace: async () => places })

describe("writtenCountryCode", () => {
	it.each([
		["USA", "US"],
		["RUS", "RU"],
		["RMI", "MH"],
		["UAE", "AE"],
		["U.A.E.", "AE"],
		["PNG", "PG"],
		["AUS", "AU"],
		["HND", "HN"],
		["MEX", "MX"],
		["CAN", "CA"],
		["GER", "DE"],
	])("reads %s, ahead of any airport holding the code", (written, iso2) => {
		expect(writtenCountryCode(written)).toBe(iso2)
	})

	it.each(["Usa", "CA", "IN", "DTW", "SFO", "LHR", "Russia"])("reads %s as no country code", (written) => {
		expect(writtenCountryCode(written)).toBeNull()
	})
})

describe("readRegionCodeAsCountry", () => {
	const tree = (...roots: AddressNode[]): AddressTree => ({ raw: "", roots })

	it("reads a region code as the country on a copy", () => {
		const input = tree(node("locality", "Likiep Atoll", 0), node("region", "RMI", 14))
		const read = readRegionCodeAsCountry(input)

		expect(read.roots[1]!.tag).toBe("country")
		expect(input.roots[1]!.tag).toBe("region")
	})

	it("reads a subregion country abbreviation as the country on a copy", () => {
		const input = tree(node("locality", "Bordeaux", 0), node("locality", "St John", 10), node("subregion", "USVI", 19))

		const read = readRegionCodeAsCountry(input)

		expect(read.roots[2]!.tag).toBe("country")
		expect(input.roots[2]!.tag).toBe("subregion")
	})

	it("leaves a region written as an ISO code", () => {
		const input = tree(node("locality", "Fort Wayne", 0), node("region", "IND", 12))

		expect(readRegionCodeAsCountry(input)).toBe(input)
	})

	it("leaves a tree that states a country", () => {
		const input = tree(node("region", "RMI", 0), node("country", "Marshall Islands", 5))

		expect(readRegionCodeAsCountry(input)).toBe(input)
	})
})

describe("applyCountryCode", () => {
	it("replaces another reading of the whole input with the country", async () => {
		const roots = [node("venue", "RUS", 0)]

		await applyCountryCode(roots, "RUS", backendOf([RUSSIA]))

		expect(roots).toHaveLength(1)
		expect(roots[0]).toMatchObject({ tag: "country", value: "RUS", placeID: "wof:85632685" })
	})

	it("leaves the parse when the gazetteer holds no such country", async () => {
		const roots = [node("venue", "RUS", 0)]

		await applyCountryCode(roots, "RUS", backendOf([{ ...RUSSIA, country: "BY" }]))

		expect(roots[0]!.tag).toBe("venue")
	})

	it("leaves an input with more than the code", async () => {
		const roots = [node("venue", "FRA", 0), node("country", "Germany", 5)]

		await applyCountryCode(roots, "FRA, Germany", backendOf([RUSSIA]))

		expect(roots).toHaveLength(2)
	})
})

describe("applyExplicitCountryScope", () => {
	it("pre-scopes unambiguous alpha-2 codes such as RU and ES while leaving US and AU subdivision homographs unscoped", () => {
		expect(applyExplicitCountryScope([node("country", "RU", 0)], { defaultCountry: null })).toBe("RU")
		expect(applyExplicitCountryScope([node("country", "ES", 0)], { defaultCountry: null })).toBe("ES")
		expect(applyExplicitCountryScope([node("country", "DE", 0)], { defaultCountry: null })).toBeNull()
		expect(applyExplicitCountryScope([node("country", "CA", 0)], { defaultCountry: null })).toBeNull()
		expect(applyExplicitCountryScope([node("country", "SA", 0)], { defaultCountry: null })).toBeNull()
	})
})

describe("retagTrailingCountryLocality", () => {
	function place(
		id: number,
		name: string,
		placetype: string,
		country: string,
		lat: number,
		lon: number,
		bbox?: { minLat: number; maxLat: number; minLon: number; maxLon: number }
	): ResolvedPlace {
		return {
			...EMPTY_PLACE_FIELDS,
			id,
			name,
			placetype,
			country,
			lat,
			lon,
			...(bbox ? { bbox } : {}),
			score: 5,
			exactMatch: true,
		}
	}

	const GAZETTEER: ResolvedPlace[] = [
		place(1, "62500", "postalcode", "FR", 50.76, 2.23),
		place(2, "Fr", "locality", "UG", 1.44, 31.14),
		place(3, "111 47", "postalcode", "SE", 59.33, 18.06),
		place(4, "Sé", "locality", "MO", 22.19, 113.54),
		place(5, "97600", "postalcode", "YT", -12.73, 45.2),
		place(6, "France", "locality", "CI", 5.2, -3.74),
		place(7, "97337", "postalcode", "DE", 49.8, 10.17),
		place(8, "Dé", "locality", "BF", 11.44, -5.16),
		place(9, "19801", "postalcode", "US", 39.73, -75.54),
		place(10, "Delaware", "region", "US", 39, -75.5, { minLat: 38.45, maxLat: 39.84, minLon: -75.79, maxLon: -75.05 }),
		place(11, "17042", "postalcode", "US", 40.34, -76.41),
		place(12, "Lebanon", "locality", "US", 40.34, -76.41),
		place(13, "2346", "postalcode", "LU", 49.61, 6.13),
		place(14, "Luxembourg", "locality", "LU", 49.61, 6.13),
		place(15, "52100", "postalcode", "HR", 44.88, 13.88),
		place(16, "Hrvatska", "country", "HR", 45.1, 15.2),
		place(17, "03100", "postalcode", "FR", 46.34, 2.6),
		place(18, "03100", "postalcode", "IT", 41.64, 13.35),
		place(19, "Frosinone", "locality", "IT", 41.64, 13.35),
	]

	const lookupBackend: ResolverBackend = {
		findPlace: async (q) =>
			GAZETTEER.filter((p) => {
				if (q.placetype && p.placetype !== q.placetype) return false

				if (q.country && p.country !== q.country) return false

				return p.name.toLowerCase() === q.text.trim().toLowerCase()
			}),
	}

	it("retags a trailing ISO-2, ISO-3, overseas-territory, or endonym country after a corroborating postcode", async () => {
		const frTree: AddressTree = {
			raw: "19 Rue Saint-Omer 62500 FR",
			roots: [node("postcode", "62500", 18), node("locality", "FR", 24)],
		}

		const frOut = await retagTrailingCountryLocality(frTree, lookupBackend)

		expect(frOut.roots[1]!.tag).toBe("country")
		expect(frTree.roots[1]!.tag).toBe("locality")

		const seTree: AddressTree = {
			raw: "Regeringsgatan 48 Stockholm 111 47 SE",
			roots: [node("postcode", "111 47", 28), node("locality", "SE", 35)],
		}

		const seOut = await retagTrailingCountryLocality(seTree, lookupBackend)

		expect(seOut.roots[1]!.tag).toBe("country")

		const ytTree: AddressTree = {
			raw: "6 Rue Mamoudzou Mayotte 97600 France",
			roots: [node("locality", "Mayotte", 16), node("postcode", "97600", 24), node("locality", "France", 30)],
		}

		const ytOut = await retagTrailingCountryLocality(ytTree, lookupBackend)

		expect(ytOut.roots[2]!.tag).toBe("country")

		const deTree: AddressTree = {
			raw: "Mainstockheimer Str. 3 Dettelbach 97337 DE",
			roots: [node("postcode", "97337", 34), node("locality", "DE", 40)],
		}

		const deOut = await retagTrailingCountryLocality(deTree, lookupBackend)

		expect(deOut.roots[1]!.tag).toBe("country")
		expect(applyExplicitCountryScope(deOut.roots, { defaultCountry: null })).toBe("DE")

		const hrTree: AddressTree = {
			raw: "Bože Gumpca 70 Pula 52100 Hrvatska",
			roots: [node("postcode", "52100", 20), node("locality", "Hrvatska", 26)],
		}

		const hrOut = await retagTrailingCountryLocality(hrTree, lookupBackend)

		expect(hrOut.roots[1]!.tag).toBe("country")
	})

	it("keeps US state homographs and real-city homographs untouched", async () => {
		const delawareTree: AddressTree = {
			raw: "123 Main St Wilmington 19801 DE",
			roots: [node("postcode", "19801", 23), node("locality", "DE", 29)],
		}

		expect(await retagTrailingCountryLocality(delawareTree, lookupBackend)).toBe(delawareTree)

		const lebanonTree: AddressTree = {
			raw: "123 Main St 17042 Lebanon",
			roots: [node("postcode", "17042", 12), node("locality", "Lebanon", 18)],
		}

		expect(await retagTrailingCountryLocality(lebanonTree, lookupBackend)).toBe(lebanonTree)

		const luxTree: AddressTree = {
			raw: "10 Rue de la Poste 2346 Luxembourg",
			roots: [node("postcode", "2346", 19), node("locality", "Luxembourg", 24)],
		}

		expect(await retagTrailingCountryLocality(luxTree, lookupBackend)).toBe(luxTree)

		// Italian province code `FR` (Frosinone) stays untouched because `Frosinone` already pairs with `03100` in IT.
		const italianProvinceTree: AddressTree = {
			raw: "Via Roma 10 03100 Frosinone FR",
			roots: [node("postcode", "03100", 12), node("locality", "Frosinone", 18), node("locality", "FR", 28)],
		}

		expect(await retagTrailingCountryLocality(italianProvinceTree, lookupBackend)).toBe(italianProvinceTree)
	})
})
