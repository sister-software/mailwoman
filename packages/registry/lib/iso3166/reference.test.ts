// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest"

import { ISO3166_1_REFERENCE, lookupCountryReference } from "#iso3166/reference"

describe("iso3166/reference", () => {
	it("loads Wikidata CC0 calling codes, currencies, and dependency flags", () => {
		expect(Object.keys(ISO3166_1_REFERENCE).length).toBeGreaterThanOrEqual(249)
		expect(lookupCountryReference("us")).toEqual({
			callingCode: 1,
			currency: { isoCode: "USD", name: "United States dollar", symbol: "$" },
		})
		expect(lookupCountryReference("GB")?.callingCode).toBe(44)
		expect(lookupCountryReference("GB")?.currency?.isoCode).toBe("GBP")
		expect(lookupCountryReference("VA")?.callingCode).toBe(379)
		expect(lookupCountryReference("EH")?.callingCode).toBe(212)
		expect(lookupCountryReference("FR")?.dependency).toBeUndefined()
		expect(lookupCountryReference("PR")?.dependency).toBe(true)
		expect(lookupCountryReference("PR")?.callingCode).toBe(1)
	})

	it("returns undefined for invalid or unknown codes", () => {
		expect(lookupCountryReference("USA")).toBeUndefined()
		expect(lookupCountryReference("1")).toBeUndefined()
		expect(lookupCountryReference("")).toBeUndefined()
	})
})
