// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { monthlyCost, oldestReading, ProviderRates, type ProviderRate } from "./rates.ts"

const google = ProviderRates.find((rate) => rate.id === "google-geocoding-api")!
const googleValidation = ProviderRates.find((rate) => rate.id === "google-address-validation")!
const mapboxPermanent = ProviderRates.find((rate) => rate.id === "mapbox-permanent")!
const smarty = ProviderRates.find((rate) => rate.id === "smarty-us-verification")!
const postcoder = ProviderRates.find((rate) => rate.id === "postcoder-uk-address")!
const geocodeEarth = ProviderRates.find((rate) => rate.id === "geocode-earth")!
const openCage = ProviderRates.find((rate) => rate.id === "opencage")!
const openGeocoding = ProviderRates.find((rate) => rate.id === "opengeocoding")!
const geoapify = ProviderRates.find((rate) => rate.id === "geoapify")!
const geocodio = ProviderRates.find((rate) => rate.id === "geocodio")!
const here = ProviderRates.find((rate) => rate.id === "here-geocoding")!
const locationIQ = ProviderRates.find((rate) => rate.id === "locationiq")!
const olaMapsGeocoding = ProviderRates.find((rate) => rate.id === "ola-maps-geocoding")!
const olaMapsValidation = ProviderRates.find((rate) => rate.id === "ola-maps-validation")!

describe("monthlyCost", () => {
	test("bills nothing inside the free allowance", () => {
		expect(monthlyCost(google, 10_000)).toBe(0)
	})

	test("takes the allowance off the first band", () => {
		// 90,000 billed at $5 per 1,000.
		expect(monthlyCost(google, 100_000)).toBe(450)
	})

	test("walks every band", () => {
		// 450 + 400,000 × 4 + 500,000 × 3 + 4,000,000 × 1.5 + 5,000,000 × 0.38, per 1,000.
		expect(monthlyCost(google, 10_000_000)).toBeCloseTo(450 + 1600 + 1500 + 6000 + 1900)
	})

	test("prices a flat rate", () => {
		const flat: ProviderRate = { ...google, freePerMonth: 0, bands: [{ upTo: Infinity, perThousand: 0.5 }] }

		expect(monthlyCost(flat, 2_000_000)).toBe(1000)
	})

	test("selects the lowest monthly tier that covers volume", () => {
		expect(monthlyCost(geocodeEarth, 100_000)).toBe(100)
		expect(monthlyCost(geocodeEarth, 400_000)).toBe(200)
		expect(monthlyCost(geocodeEarth, 1_000_000)).toBe(500)
		expect(monthlyCost(geocodeEarth, 2_500_000)).toBeNull()

		expect(monthlyCost(openCage, 300_000)).toBe(50)
		expect(monthlyCost(openCage, 1_000_000)).toBe(500)
		expect(monthlyCost(openCage, 10_000_000)).toBeNull()

		expect(monthlyCost(locationIQ, 150_000)).toBe(0)
		expect(monthlyCost(locationIQ, 500_000)).toBe(100)
		expect(monthlyCost(locationIQ, 1_000_000)).toBe(200)
		expect(monthlyCost(locationIQ, 2_000_000)).toBeNull()

		expect(monthlyCost(openGeocoding, 50_000)).toBe(0)
		expect(monthlyCost(openGeocoding, 300_000)).toBe(29)
		expect(monthlyCost(openGeocoding, 1_000_000)).toBe(99)
		expect(monthlyCost(openGeocoding, 2_000_000)).toBeNull()

		expect(monthlyCost(geoapify, 90_000)).toBe(0)
		expect(monthlyCost(geoapify, 300_000)).toBe(59)
		expect(monthlyCost(geoapify, 1_000_000)).toBe(179)
		expect(monthlyCost(geoapify, 2_000_000)).toBe(299)
		expect(monthlyCost(geoapify, 10_000_000)).toBeNull()

		expect(monthlyCost(geocodio, 75_000)).toBe(0)
		expect(monthlyCost(geocodio, 1_000_000)).toBe(925)

		expect(monthlyCost(here, 30_000)).toBe(0)
		expect(monthlyCost(here, 1_000_000)).toBeCloseTo(970 * 0.88)

		// Ola Maps Geocoding (at ₹85/$1): 100K free, then $1.16/1K to 5M and $0.29/1K above.
		expect(monthlyCost(olaMapsGeocoding, 100_000)).toBe(0)
		expect(monthlyCost(olaMapsGeocoding, 1_000_000)).toBeCloseTo(900 * 1.16)
		expect(monthlyCost(olaMapsGeocoding, 10_000_000)).toBeCloseTo(4900 * 1.16 + 5000 * 0.29)

		// Ola Maps Validation (at ₹85/$1): 100K free, then $3.99/1K to 5M and $1/1K above.
		expect(monthlyCost(olaMapsValidation, 100_000)).toBe(0)
		expect(monthlyCost(olaMapsValidation, 1_000_000)).toBeCloseTo(900 * 3.99)
		expect(monthlyCost(olaMapsValidation, 10_000_000)).toBeCloseTo(4900 * 3.99 + 5000 * 1)
	})

	test("prices validation and permanent-storage SKUs", () => {
		// Google Address Validation: 5K free, 95K × $17 + 400K × $13.60 + 500K × $10.20 = $12,155 at 1M.
		expect(monthlyCost(googleValidation, 5000)).toBe(0)
		expect(monthlyCost(googleValidation, 1_000_000)).toBeCloseTo(1615 + 5440 + 5100)

		// Mapbox Permanent: 500K × $5 + 500K × $4 = $4,500 at 1M.
		expect(monthlyCost(mapboxPermanent, 1_000_000)).toBe(4500)

		// Smarty US Address Verification monthly caps: 85K = $380, 170K = $485, >170K = quote.
		expect(monthlyCost(smarty, 85_000)).toBe(380)
		expect(monthlyCost(smarty, 170_000)).toBe(485)
		expect(monthlyCost(smarty, 200_000)).toBeNull()

		// Postcoder UK PAF monthly credit plans (converted at $1.26/£1): 50K = $1,589, >50K = quote.
		expect(monthlyCost(postcoder, 50_000)).toBe(1589)
		expect(monthlyCost(postcoder, 100_000)).toBeNull()
	})

	test("returns null for a quote", () => {
		expect(monthlyCost({ ...google, bands: null }, 1_000_000)).toBeNull()
	})

	test("applies a published free allowance even when the paid rate needs a quote", () => {
		const quoted = { ...google, bands: null }

		expect(monthlyCost(quoted, quoted.freePerMonth)).toBe(0)
		expect(monthlyCost(quoted, quoted.freePerMonth + 1)).toBeNull()
	})
})

test("every rate was read within 120 days", () => {
	const age = (Date.now() - Date.parse(oldestReading())) / 86_400_000

	expect(age, `the oldest rate was read on ${oldestReading()}; re-read every source in rates.ts`).toBeLessThan(120)
})
