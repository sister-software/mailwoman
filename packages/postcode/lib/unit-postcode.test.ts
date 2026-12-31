// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The CA urban/rural split is encoded in the postcode's second character.
 *
 *   Canada Post puts a `0` in the second position of a rural forward sortation area. The two populations measure a
 *   granularity apart — urban 78 m p50, rural 2.08 km — so admitting CA wholesale would have claimed a tier for half
 *   the country that only the other half qualifies for. These cases pin the boundary at the one character that separates the halves.
 */

import { describe, expect, it } from "vitest"

import { isUnitGradePostcodeHit, UNIT_GRADE_POSTCODE } from "#systems"

const shapeAccepts = (code: string): boolean => UNIT_GRADE_POSTCODE.some((re) => re.test(code))

describe("CA urban LDU", () => {
	it("accepts an urban code in both spacings", () => {
		for (const code of ["M1J 1A8", "M1J1A8", "m1j 1a8", "V6B 1A1", "H3Z 2Y7", "T2P 5H1"]) {
			expect(shapeAccepts(code)).toBe(true)
		}
	})

	it("REFUSES a rural code — the `0` in the second position", () => {
		// T0H 1M0 is the worked case: 0.29 km from its locality centroid, 43.18 km from its own postcode.
		for (const code of ["T0H 1M0", "T0H1M0", "B0P 1E0", "G0X 2S8", "R0J 1W0"]) {
			expect(shapeAccepts(code)).toBe(false)
		}
	})

	it("refuses an FSA alone — there is no unit to be exact about", () => {
		for (const code of ["M1J", "M1J 1", "M1J 1A"]) {
			expect(shapeAccepts(code)).toBe(false)
		}
	})

	it("promotes only on an EXACT hit, never on a coarsened one", () => {
		expect(isUnitGradePostcodeHit("M1J 1A8", "m1j1a8")).toBe(true)
		expect(isUnitGradePostcodeHit("M1J 1A8", "M1J1A8")).toBe(true)
		// The resolver answered with the FSA.
		// The resolver returned the area class.
		// The epoch convention forbids a narrower classification here.
		expect(isUnitGradePostcodeHit("M1J 1A8", "m1j")).toBe(false)
		expect(isUnitGradePostcodeHit("M1J 1A8", null)).toBe(false)
	})

	it("does not collide with the systems already in the tier", () => {
		// A GB unit and an NL PC6 keep matching.
		// A US ZIP, a DE PLZ and a JP code stay out.
		expect(shapeAccepts("N7 0BT")).toBe(true)
		expect(shapeAccepts("1012 LG")).toBe(true)

		for (const code of ["62701", "12623", "100-0001", "2000"]) {
			expect(shapeAccepts(code)).toBe(false)
		}
	})
})

describe("country-qualified and unit-grade postcode hits", () => {
	it("admits a Singapore six-digit building postcode only when the resolved country is SG", () => {
		expect(isUnitGradePostcodeHit("217988", "217988", "SG")).toBe(true)
		expect(isUnitGradePostcodeHit("049178", "049178", "sg")).toBe(true)
		expect(isUnitGradePostcodeHit("217988", "21", "SG")).toBe(false)
		expect(isUnitGradePostcodeHit("217988", "217988")).toBe(false)
		expect(isUnitGradePostcodeHit("217988", "217988", "CN")).toBe(false)
		expect(isUnitGradePostcodeHit("217988", "217988", "IN")).toBe(false)
		expect(isUnitGradePostcodeHit("217988", "217988", "RU")).toBe(false)
	})

	it("accepts full GB unit postcodes and refuses outward-only or coarsened GB hits", () => {
		expect(isUnitGradePostcodeHit("W12 8PY", "W128PY", "GB")).toBe(true)
		expect(isUnitGradePostcodeHit("SW1A 1AA", "sw1a1aa", "GB")).toBe(true)
		expect(isUnitGradePostcodeHit("SW1A", "SW1A", "GB")).toBe(false)
		expect(isUnitGradePostcodeHit("SW1A 1AA", "SW1A", "GB")).toBe(false)
	})

	it("accepts full IE Eircodes and refuses bare routing keys", () => {
		expect(isUnitGradePostcodeHit("D02 AF30", "D02AF30", "IE")).toBe(true)
		expect(isUnitGradePostcodeHit("A65 F4E2", "a65f4e2")).toBe(true)
		expect(isUnitGradePostcodeHit("D02", "D02", "IE")).toBe(false)
		expect(isUnitGradePostcodeHit("D02 AF30", "D02", "IE")).toBe(false)
	})

	it("keeps coarse area-grade postcodes in US, DE, and FR out of the unit-grade tier", () => {
		expect(isUnitGradePostcodeHit("90210", "90210", "US")).toBe(false)
		expect(isUnitGradePostcodeHit("12623", "12623", "DE")).toBe(false)
		expect(isUnitGradePostcodeHit("75008", "75008", "FR")).toBe(false)
	})
})
