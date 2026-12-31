// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `bare-postcode` — a postcode without another address component. These tests pin that every surface
 *   the recipe renders is one the legacy-formats table reads as a postcode over its whole span, because a surface
 *   the detector refuses would train the model on a string the query-shape prior cannot then support.
 */

import { describe, expect, it } from "vitest"

import {
	detectedAsPostcode,
	findMissingPostcodeSources,
	renderBarePostcode,
	selectPostcodes,
} from "#tools/recipes/bare/postcode"
import { BARE_POSTCODE_EVAL_CASES, isReservedBarePostcode } from "#tools/recipes/bare/postcode/eval"

describe("renderBarePostcode", () => {
	it("writes the NNN NN countries with the space, and keeps the compact form too", () => {
		expect(renderBarePostcode("CZ", "11900")).toEqual(["119 00", "11900"])
		expect(renderBarePostcode("SK", "81101")).toEqual(["811 01", "81101"])
		expect(renderBarePostcode("SE", "16268")).toEqual(["162 68", "16268"])
	})

	it("accepts a code the source already spaced", () => {
		// OpenAddresses stores Swedish codes spaced ("162 68") and Czech ones compact ("11900").
		// The rendering must not depend on which spelling the publisher chose.
		expect(renderBarePostcode("SE", "162 68")).toEqual(["162 68", "16268"])
	})

	it("writes the Dutch letters form both ways", () => {
		expect(renderBarePostcode("NL", "1012LG")).toEqual(["1012 LG", "1012LG"])
		expect(renderBarePostcode("NL", "1012 lg")).toEqual(["1012 LG", "1012LG"])
	})

	it("renders nothing for a country whose bare postcode was never in doubt", () => {
		// GB opens with letters, so it is deliberately absent from the written-form table.
		expect(renderBarePostcode("GB", "SW1A 1AA")).toEqual([])
	})

	it("keeps Greece's written form even though no source carries Greek postcodes", () => {
		// The shape is known (`gr_postcode` is `NNN NN` like its neighbors) while the data
		// is absent — the only Greek member declares a postcode column with no values over
		// 10,877 rows — so the rendering answers and `sources` names no Greek file.
		expect(renderBarePostcode("GR", "55131")).toEqual(["551 31", "55131"])
	})

	it("renders nothing for a code that does not fit the country's shape", () => {
		expect(renderBarePostcode("CZ", "1190")).toEqual([])
		expect(renderBarePostcode("NL", "1012")).toEqual([])
	})
})

describe("selectPostcodes", () => {
	it("samples reproducibly across the complete sorted input", () => {
		const codes = Array.from({ length: 100 }, (_, index) => `${String(1000 + index).padStart(4, "0")}AA`)

		const selected = selectPostcodes(codes, 10, 42)

		expect(selected).toHaveLength(10)
		expect(new Set(selected)).toHaveLength(10)
		expect(selected).toEqual(selectPostcodes(codes.toReversed(), 10, 42))
		expect(selected).not.toEqual(codes.slice(0, 10))
		expect(selectPostcodes(codes, 10, 43)).not.toEqual(selected)
	})

	it("keeps every distinct code when the cap exceeds supply", () => {
		expect(selectPostcodes(["11900", "15000", "11900"], 10, 42)).toEqual(["11900", "15000"])
	})
})

describe("findMissingPostcodeSources", () => {
	it("checks every declared input and returns all absent paths in declaration order", async () => {
		const checked: string[] = []

		const missing = await findMissingPostcodeSources(["cz.csv", "sk.csv", "se.csv"], async (path) => {
			checked.push(path)

			return path === "cz.csv"
		})

		expect(checked).toEqual(["cz.csv", "sk.csv", "se.csv"])
		expect(missing).toEqual(["sk.csv", "se.csv"])
	})
})

describe("bare-postcode capability reservation", () => {
	it("keeps 32 NNN NN and 24 NNNN LL inputs exclusively for evaluation", () => {
		expect(BARE_POSTCODE_EVAL_CASES.filter(({ family }) => family === "nnn_nn")).toHaveLength(32)
		expect(BARE_POSTCODE_EVAL_CASES.filter(({ family }) => family === "nnnn_ll")).toHaveLength(24)
		expect(new Set(BARE_POSTCODE_EVAL_CASES.map(({ input }) => input.replaceAll(" ", ""))).size).toBe(56)
	})

	it("reserves both written forms without depending on country", () => {
		expect(isReservedBarePostcode("120 00")).toBe(true)
		expect(isReservedBarePostcode("12000")).toBe(true)
		expect(isReservedBarePostcode("1011 ab")).toBe(true)
		expect(isReservedBarePostcode("999 99")).toBe(false)
	})

	// The Netherlands issues no code that ends in SA, SD or SS, and the `postal` family states that rule.
	const UNISSUED_NL_ENDINGS = /(SA|SD|SS)$/u

	it("keeps every reserved input recognizable as a postcode, except the endings the Netherlands never issues", () => {
		for (const { input } of BARE_POSTCODE_EVAL_CASES) {
			expect(detectedAsPostcode(input), input).toBe(!UNISSUED_NL_ENDINGS.test(input))
		}
	})
})

describe("the rendering agrees with known-formats", () => {
	// One code per included country, in the publisher's own spelling.
	const SAMPLES: Array<[string, string]> = [
		["CZ", "11900"],
		["CZ", "60200"],
		["SK", "81101"],
		["SE", "162 68"],
		["SE", "11120"],
		["NL", "1012LG"],
		["NL", "5801CR"],
	]

	for (const [country, postcode] of SAMPLES) {
		it(`every surface for ${country} ${postcode} is read as a postcode`, () => {
			const surfaces = renderBarePostcode(country, postcode)

			expect(surfaces.length).toBeGreaterThan(0)

			for (const surface of surfaces) {
				expect(detectedAsPostcode(surface), `${surface} is not read as a postcode`).toBe(true)
			}
		})
	}

	it("refuses a surface the detector reads as something else", () => {
		// The guard's own polarity: a four-digit group by itself isn't a postcode shape any
		// pattern claims over its whole span, so the recipe would refuse it rather than emit it.
		expect(detectedAsPostcode("1012")).toBe(false)
		expect(detectedAsPostcode("119 000")).toBe(false)
	})
})
