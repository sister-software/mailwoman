// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	type AddressLayerManifestLike,
	parseAddressLayerManifest,
	selectAddressLayerRegion,
	subdivisionFromRegionName,
	subdivisionOfResolvedTree,
} from "#address/keys/select"

const US_MANIFEST: AddressLayerManifestLike = {
	country: "US",
	version: "2026-11-21",
	regions: [
		{
			region: "us-dc",
			subdivision: "US-DC",
			records: 150_000,
			lookup: { path: "addresses/us-dc/2026-11-21/lookup.db" },
			detail: { path: "addresses/us-dc/2026-11-21/detail.db" },
			bbox: { minLat: 38.79, maxLat: 39, minLon: -77.12, maxLon: -76.9 },
		},
		{
			region: "us-wi",
			subdivision: "US-WI",
			records: 2_394_297,
			lookup: { path: "addresses/us-wi/2026-11-21/lookup.db" },
			detail: { path: "addresses/us-wi/2026-11-21/detail.db" },
			bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
		},
	],
}

describe("selectAddressLayerRegion", () => {
	it("selects a region by ISO 3166-2 subdivision or region segment", () => {
		expect(selectAddressLayerRegion(US_MANIFEST, { subdivision: "us-wi" })?.region).toBe("us-wi")
		expect(selectAddressLayerRegion(US_MANIFEST, { subdivision: "US-DC" })?.region).toBe("us-dc")
		expect(selectAddressLayerRegion(US_MANIFEST, { subdivision: "US-TX" })).toBeNull()
	})

	it("selects a region by point containment when no subdivision is stated", () => {
		expect(selectAddressLayerRegion(US_MANIFEST, { point: { lat: 38.8977, lon: -77.0365 } })?.region).toBe("us-dc")
		expect(selectAddressLayerRegion(US_MANIFEST, { point: { lat: 43.07, lon: -89.4 } })?.region).toBe("us-wi")
		expect(selectAddressLayerRegion(US_MANIFEST, { point: { lat: 30.27, lon: -97.74 } })).toBeNull()
	})

	it("falls back to a whole-country region entry when the country is unsplit", () => {
		const twManifest: AddressLayerManifestLike = {
			country: "TW",
			version: "2026-11-21",
			regions: [
				{
					region: "tw",
					subdivision: null,
					records: 9_700_000,
					lookup: { path: "addresses/tw/2026-11-21/lookup.db" },
				},
			],
		}

		expect(selectAddressLayerRegion(twManifest, { subdivision: null })?.region).toBe("tw")
	})
})

describe("parseAddressLayerManifest", () => {
	it("parses valid manifests and refuses malformed payloads", () => {
		const parsed = parseAddressLayerManifest({
			country: "us",
			version: "2026-11-21",
			regions: [
				{
					region: "us-dc",
					subdivision: "US-DC",
					records: 10,
					lookup: { path: "addresses/us-dc/2026-11-21/lookup.db", bytes: 4096 },
				},
			],
		})

		expect(parsed?.country).toBe("US")
		expect(parsed?.regions[0]?.lookup.path).toBe("addresses/us-dc/2026-11-21/lookup.db")
		expect(parseAddressLayerManifest(null)).toBeNull()
		expect(parseAddressLayerManifest({ country: "US", regions: "bad" })).toBeNull()
	})
})

describe("subdivisionOfResolvedTree", () => {
	it("reads US and CA subdivisions scoped to the resolved country without misclassifying foreign codes", () => {
		const wiNode: AddressNode = {
			tag: "region",
			value: "Wisconsin",
			start: 0,
			end: 9,
			confidence: 1,
			children: [],
			metadata: { resolver_country: "US" },
		}

		const itMilan: AddressNode = {
			tag: "region",
			value: "MI",
			start: 0,
			end: 2,
			confidence: 1,
			children: [],
			metadata: { resolver_country: "IT", resolver_name: "Milano" },
		}

		expect(subdivisionOfResolvedTree([wiNode])).toBe("US-WI")
		expect(subdivisionOfResolvedTree([itMilan])).toBeNull()
	})

	it("derives the subdivision from a resolved locality's region ancestor when no region node is written", () => {
		const nycNode: AddressNode = {
			tag: "locality",
			value: "nyc",
			start: 0,
			end: 3,
			confidence: 1,
			children: [],
			metadata: {
				resolver_country: "US",
				resolver_name: "New York",
				ancestors: [
					{ id: 85_688_543, placetype: "region", name: "New York" },
					{ id: 85_633_793, placetype: "country", name: "United States" },
				],
			},
		}

		expect(subdivisionOfResolvedTree([nycNode])).toBe("US-NY")
		expect(subdivisionFromRegionName("US", "New York")).toBe("US-NY")
		expect(subdivisionFromRegionName("US", "Not A State")).toBeNull()
	})
})
