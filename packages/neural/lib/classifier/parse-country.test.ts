// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { containmentCountry, parsePairPrior } from "#classifier/parse-country"
import type { PlacetypePairPriorOpts } from "#placetype/pair-prior"

const pairIndexOf = (country: string): PlacetypePairPriorOpts => ({ index: { country, probe: () => null } })

const US_PAIRS = pairIndexOf("us")

describe("parsePairPrior", () => {
	it("inherits the configured prior by default", () => {
		expect(parsePairPrior(US_PAIRS, {})).toBe(US_PAIRS)
		expect(parsePairPrior(US_PAIRS, { placetypePair: "inherit" })).toBe(US_PAIRS)
	})

	it("disables the prior when placetypePair is off", () => {
		expect(parsePairPrior(US_PAIRS, { placetypePair: "off" })).toBeUndefined()
	})

	it("replaces the configured prior with an explicit override", () => {
		const nz = pairIndexOf("nz")

		expect(parsePairPrior(US_PAIRS, { placetypePair: nz })).toBe(nz)
	})
})

describe("containmentCountry", () => {
	it("prefers the declared country over the locale head", () => {
		expect(containmentCountry({ country: "GB", confidence: 0.99 }, "nz")).toBe("NZ")
		expect(containmentCountry({ country: "GB", confidence: 0.99 }, null)).toBe("GB")
		expect(containmentCountry(null, null)).toBeNull()
	})
})
