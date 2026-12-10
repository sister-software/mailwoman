// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	parseStreetIndex,
	parseStreetLayerManifest,
	selectStreetCountriesForPoint,
	selectStreetLayerRegions,
} from "#labels/street/manifest"

describe("street-layer manifest parsing and selection", () => {
	it("parses streets/index.json, normalizes country keys, and rejects malformed payloads", () => {
		const index = parseStreetIndex({
			schemaVersion: 1,
			updatedAt: "2026-12-10T00:00:00Z",
			countries: {
				gb: {
					version: "2026-11-07b",
					manifest: "streets/gb/2026-11-07b/manifest.json",
					bbox: { minLat: 49.8, maxLat: 60.9, minLon: -8.6, maxLon: 1.8 },
				},
				us: {
					version: "2026-12-10",
					manifest: "streets/us/2026-12-10/manifest.json",
					bbox: { minLat: 24.4, maxLat: 49.4, minLon: -124.8, maxLon: -66.9 },
				},
			},
		})

		expect(index).not.toBeNull()
		expect(Object.keys(index!.countries)).toEqual(["GB", "US"])
		expect(index!.countries["US"]?.version).toBe("2026-12-10")

		expect(selectStreetCountriesForPoint(index!, { lat: 40.8639, lon: -73.1193 })).toEqual(["US"])
		expect(selectStreetCountriesForPoint(index!, { lat: 51.45, lon: -2.55 })).toEqual(["GB"])
		expect(selectStreetCountriesForPoint(index!, { lat: 49.9332, lon: 6.2065 })).toEqual([])

		expect(parseStreetIndex({ schemaVersion: 0, countries: {} })).toBeNull()
		expect(parseStreetIndex({ schemaVersion: 1, countries: { USA: { version: "1", manifest: "a" } } })).toBeNull()
	})

	it("parses per-country manifest.json and selects regions by subdivision, point bbox, or whole country", () => {
		const manifest = parseStreetLayerManifest({
			schemaVersion: 2,
			country: "us",
			version: "2026-12-10",
			source: "tiger:us",
			release: "TIGER2023",
			license: "LicenseRef-USGov-Public-Domain",
			attribution: "U.S. Census Bureau TIGER/Line",
			epistemicStatus: "designated",
			capabilities: ["streets", "crossings", "street-prefix", "crossing-adj", "h3-prefix"],
			regions: [
				{
					region: "us-ny",
					subdivision: "US-NY",
					bbox: { minLat: 40.47, maxLat: 45.02, minLon: -79.77, maxLon: -71.77 },
					file: { path: "streets/us-ny/2026-12-10/streets.db", bytes: 184_320_000, sha256: "a".repeat(64) },
				},
				{
					region: "us-wi",
					subdivision: "US-WI",
					bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
					file: { path: "streets/us-wi/2026-12-10/streets.db" },
				},
			],
		})

		expect(manifest).not.toBeNull()
		expect(manifest!.country).toBe("US")
		expect(manifest!.capabilities).toEqual(["streets", "crossings", "street-prefix", "crossing-adj", "h3-prefix"])

		expect(selectStreetLayerRegions(manifest!, { subdivision: "US-NY" }).map((r) => r.region)).toEqual(["us-ny"])

		expect(
			selectStreetLayerRegions(manifest!, { point: { lat: 40.8639, lon: -73.1193 } }).map((r) => r.region)
		).toEqual(["us-ny"])

		expect(selectStreetLayerRegions(manifest!, { point: { lat: 35, lon: -118 } })).toEqual([])

		const wholeCountry = parseStreetLayerManifest({
			schemaVersion: 1,
			country: "GB",
			version: "2026-11-07b",
			source: "os-open-roads:gb",
			release: "2026-11-07b",
			license: "OGL-UK-3.0",
			attribution: "Contains OS data © Crown copyright and database right 2026",
			epistemicStatus: "designated",
			regions: [
				{
					region: "gb",
					subdivision: null,
					file: { path: "streets/gb/2026-11-07b/streets.db" },
				},
			],
		})

		expect(selectStreetLayerRegions(wholeCountry!).map((r) => r.region)).toEqual(["gb"])
		expect(parseStreetLayerManifest({ schemaVersion: 1, country: "GB" })).toBeNull()
	})
})
