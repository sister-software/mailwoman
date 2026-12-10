// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { COMPACT_POSTCODE_RULES, compactPostcodeKey, isCompactablePostcodeCountry } from "#labels/postcode/compact"

describe("compact postcode truncation table", () => {
	it("covers GB, NL, CA, IE, and SG unit-grade postal systems", () => {
		expect(Object.keys(COMPACT_POSTCODE_RULES).toSorted()).toEqual(["CA", "GB", "IE", "NL", "SG"])
		expect(isCompactablePostcodeCountry("gb")).toBe(true)
		expect(isCompactablePostcodeCountry("NL")).toBe(true)
		expect(isCompactablePostcodeCountry("ca")).toBe(true)
		expect(isCompactablePostcodeCountry("IE")).toBe(true)
		expect(isCompactablePostcodeCountry("SG")).toBe(true)
		expect(isCompactablePostcodeCountry("US")).toBe(false)
	})

	it("truncates unambiguous unit postcodes without requiring a country hint", () => {
		expect(compactPostcodeKey("SW1A 1AA")).toEqual({ country: "GB", key: "SW1A1", coarserKey: "SW1A" })
		expect(compactPostcodeKey("m1 1ae")).toEqual({ country: "GB", key: "M11", coarserKey: "M1" })
		expect(compactPostcodeKey("1012 LG")).toEqual({ country: "NL", key: "1012", coarserKey: null })
		expect(compactPostcodeKey("M5V 2T6")).toEqual({ country: "CA", key: "M5V", coarserKey: null })
		expect(compactPostcodeKey("D02 AF30")).toEqual({ country: "IE", key: "D02", coarserKey: null })
		expect(compactPostcodeKey("SW1A")).toBeNull()
		expect(compactPostcodeKey("94105")).toBeNull()
	})

	it("requires an explicit country hint for ambiguous 6-digit SG postcodes", () => {
		expect(compactPostcodeKey("217988")).toBeNull()
		expect(compactPostcodeKey("217988", "SG")).toEqual({ country: "SG", key: "21", coarserKey: null })
		expect(compactPostcodeKey("217988", "IN")).toBeNull()
	})
})
