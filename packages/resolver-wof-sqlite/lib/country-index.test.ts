// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { parseCountryLayerIndex, selectIndexCountriesForPoint, unionLayerBounds } from "#country-index"

describe("CountryLayerIndex", () => {
	it("parses valid per-country index catalogs and normalizes country codes", () => {
		const parsed = parseCountryLayerIndex({
			schemaVersion: 1,
			updatedAt: "2026-12-10T00:00:00Z",
			countries: {
				us: {
					version: "2026-12-03",
					manifest: "addresses/us/2026-12-03/manifest.json",
					bbox: { minLat: 24.4, maxLat: 49.4, minLon: -125, maxLon: -66.9 },
				},
				fr: {
					version: "2026-12-03",
					manifest: "addresses/fr/2026-12-03/manifest.json",
					bbox: { minLat: 41.3, maxLat: 51.1, minLon: -5.2, maxLon: 9.6 },
				},
			},
		})

		expect(parsed).toEqual({
			schemaVersion: 1,
			updatedAt: "2026-12-10T00:00:00Z",
			countries: {
				US: {
					version: "2026-12-03",
					manifest: "addresses/us/2026-12-03/manifest.json",
					bbox: { minLat: 24.4, maxLat: 49.4, minLon: -125, maxLon: -66.9 },
				},
				FR: {
					version: "2026-12-03",
					manifest: "addresses/fr/2026-12-03/manifest.json",
					bbox: { minLat: 41.3, maxLat: 51.1, minLon: -5.2, maxLon: 9.6 },
				},
			},
		})

		expect(selectIndexCountriesForPoint(parsed!, { lat: 48.8566, lon: 2.3522 })).toEqual(["FR"])
		expect(selectIndexCountriesForPoint(parsed!, { lat: 38.8977, lon: -77.0365 })).toEqual(["US"])
		expect(selectIndexCountriesForPoint(parsed!, { lat: 35.6762, lon: 139.6503 })).toEqual([])
	})

	it("rejects malformed catalogs", () => {
		expect(parseCountryLayerIndex(null)).toBeNull()
		expect(parseCountryLayerIndex({ schemaVersion: 0, countries: {} })).toBeNull()
		expect(parseCountryLayerIndex({ schemaVersion: 1, countries: { USA: { version: "1", manifest: "x" } } })).toBeNull()
		expect(parseCountryLayerIndex({ schemaVersion: 1, countries: { US: { version: "", manifest: "x" } } })).toBeNull()
	})

	it("computes union bounding boxes across regions", () => {
		expect(unionLayerBounds([undefined])).toBeUndefined()

		expect(
			unionLayerBounds([
				{ minLat: 42, maxLat: 47, minLon: -93, maxLon: -86 },
				{ minLat: 38, maxLat: 40, minLon: -78, maxLon: -76 },
			])
		).toEqual({ minLat: 38, maxLat: 47, minLon: -93, maxLon: -76 })
	})
})
