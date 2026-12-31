// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	isCoarseGeocodeResult,
	isFinerGeocodeResult,
	rewriteGluedHouseNumber,
} from "#geocode/rewrites/glued-house-number"

describe("rewriteGluedHouseNumber", () => {
	it("splits glued house numbers before title-case, uppercase, lowercase, and accented street words", () => {
		expect(rewriteGluedHouseNumber("Carroll Township Municipal Building, 130Baird Street, Monongahela, PA 15063")).toBe(
			"Carroll Township Municipal Building, 130 Baird Street, Monongahela, PA 15063"
		)

		expect(rewriteGluedHouseNumber("130Baird Street")).toBe("130 Baird Street")
		expect(rewriteGluedHouseNumber("130BAIRD STREET")).toBe("130 BAIRD STREET")
		expect(rewriteGluedHouseNumber("130BAIRD")).toBe("130 BAIRD")
		expect(rewriteGluedHouseNumber("500Oak Ave")).toBe("500 Oak Ave")
		expect(rewriteGluedHouseNumber("42main St")).toBe("42 main St")
		expect(rewriteGluedHouseNumber("130Baird, Monongahela, PA 15063")).toBe("130 Baird, Monongahela, PA 15063")
		expect(rewriteGluedHouseNumber("12Überlingen Strasse")).toBe("12 Überlingen Strasse")
		expect(rewriteGluedHouseNumber("15Étoile Rue")).toBe("15 Étoile Rue")
	})

	it("preserves single-letter and two-letter unit suffixes", () => {
		expect(rewriteGluedHouseNumber("12A Main St")).toBeNull()
		expect(rewriteGluedHouseNumber("12a High Street")).toBeNull()
		expect(rewriteGluedHouseNumber("12AB Main St")).toBeNull()
		expect(rewriteGluedHouseNumber("12B")).toBeNull()
	})

	it("preserves English, French, and Dutch ordinals and repetition indexes", () => {
		for (const intact of [
			"1st Ave",
			"2nd St",
			"3rd Pl",
			"4th Rd",
			"21st Street",
			"22nd St",
			"23rd Ave",
			"100th Blvd",
			"1ST AVE",
			"3bis Rue des Lyonnais",
			"3BIS Rue des Lyonnais",
			"3ter Rue de Rivoli",
			"3quater Avenue Victor Hugo",
			"1ère Avenue",
			"1ere Avenue",
			"2ème Rue",
			"2eme Rue",
			"1ste Straat",
		]) {
			expect(rewriteGluedHouseNumber(intact), intact).toBeNull()
		}
	})

	it("preserves grid addresses, postcodes, and alphanumeric codes", () => {
		for (const intact of [
			"W330N4361 Lakeland Drive",
			"N12W34 Main St",
			"330N4361 Lakeland Drive",
			"SW1A 1AA",
			"K1A 0B1",
			"20500",
			"4413ND",
			"4413ND Middelburg",
			"123ABC-45",
			"130 Baird Street",
		]) {
			expect(rewriteGluedHouseNumber(intact), intact).toBeNull()
		}
	})

	it("splits only qualifying tokens when mixed with excluded forms", () => {
		expect(rewriteGluedHouseNumber("3bis 130Baird Street")).toBe("3bis 130 Baird Street")
		expect(rewriteGluedHouseNumber("130Baird 42Main")).toBe("130 Baird 42 Main")
	})
})

describe("isCoarseGeocodeResult and isFinerGeocodeResult", () => {
	const unresolved = { lat: null, lon: null, resolution_tier: "admin" as const }
	const admin = { lat: 40.19, lon: -79.92, resolution_tier: "admin" as const }
	const postcode = { lat: 40.19, lon: -79.92, resolution_tier: "postcode" as const }
	const street = { lat: 40.17, lon: -79.91, resolution_tier: "street" as const }
	const interpolated = { lat: 40.17, lon: -79.91, resolution_tier: "interpolated" as const }
	const addressPoint = { lat: 40.17, lon: -79.91, resolution_tier: "address_point" as const }
	const venue = { lat: 40.17, lon: -79.91, resolution_tier: "venue" as const }
	const plusCode = { lat: 40.17, lon: -79.91, resolution_tier: "plus_code" as const }

	it("marks unresolved, admin, and postcode results as coarse and finer tiers as non-coarse", () => {
		expect(isCoarseGeocodeResult(unresolved)).toBe(true)
		expect(isCoarseGeocodeResult(admin)).toBe(true)
		expect(isCoarseGeocodeResult(postcode)).toBe(true)

		expect(isCoarseGeocodeResult(street)).toBe(false)
		expect(isCoarseGeocodeResult(interpolated)).toBe(false)
		expect(isCoarseGeocodeResult(addressPoint)).toBe(false)
		expect(isCoarseGeocodeResult(venue)).toBe(false)
		expect(isCoarseGeocodeResult(plusCode)).toBe(false)
	})

	it("accepts street, interpolated, address_point, venue, and plus_code over coarse baselines", () => {
		for (const baseline of [unresolved, admin, postcode]) {
			expect(isFinerGeocodeResult(street, baseline)).toBe(true)
			expect(isFinerGeocodeResult(interpolated, baseline)).toBe(true)
			expect(isFinerGeocodeResult(addressPoint, baseline)).toBe(true)
			expect(isFinerGeocodeResult(venue, baseline)).toBe(true)
			expect(isFinerGeocodeResult(plusCode, baseline)).toBe(true)
		}
	})

	it("rejects candidates that stay coarse or unresolved", () => {
		for (const baseline of [unresolved, admin, postcode]) {
			expect(isFinerGeocodeResult(unresolved, baseline)).toBe(false)
			expect(isFinerGeocodeResult(admin, baseline)).toBe(false)
			expect(isFinerGeocodeResult(postcode, baseline)).toBe(false)
		}
	})
})
