// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { type AddressKeyHit, AddressKeyLevel } from "#address/keys/lookup"
import {
	type AddressHitDetail,
	type AddressSourceInfo,
	placementRankOf,
	publisherRankOf,
	rankAddressKeyHits,
} from "#address/keys/ranking"

function hit(addressID: number, sourceID: number, lat: number, lon = -88): AddressKeyHit {
	return { addressID, sourceID, lat, lon, level: AddressKeyLevel.Postcode }
}

describe("publisherRankOf and placementRankOf", () => {
	it("orders authoritative registers ahead of OpenAddresses levels, Overture, and OpenStreetMap", () => {
		const order = [
			"usgov-nad",
			"ban:fr",
			"openaddresses:us/wi/city_of_madison",
			"openaddresses:us/wi/dane",
			"openaddresses:us/wi/statewide",
			"overture:NAD",
			"openstreetmap:us",
		].map((name) => publisherRankOf({ name }))

		expect(order[0]).toBe(0)
		expect(order[1]).toBe(0)
		expect(order[2]).toBeGreaterThan(order[1]!)
		expect(order[3]).toBeGreaterThan(order[2]!)
		expect(order[4]).toBeGreaterThan(order[3]!)
		expect(order[5]).toBeGreaterThan(order[4]!)
		expect(order[6]).toBeGreaterThan(order[5]!)
	})

	it("orders rooftop ahead of parcel, access/street, and unknown placements", () => {
		expect(placementRankOf("Structure - Rooftop")).toBe(0)
		expect(placementRankOf("bâtiment")).toBe(0)
		expect(placementRankOf("entrée")).toBe(0)
		expect(placementRankOf("Parcel - Centroid")).toBe(1)
		expect(placementRankOf("parcelle")).toBe(1)
		expect(placementRankOf("Property Access")).toBe(2)
		expect(placementRankOf("segment")).toBe(2)
		expect(placementRankOf("Unknown")).toBe(3)
		expect(placementRankOf(null)).toBe(3)
	})
})

describe("rankAddressKeyHits", () => {
	it("ranks by publisher rank, then placement, then distance, and reports disagreement across sources", () => {
		const sources = new Map<number, AddressSourceInfo>([
			[1, { sourceID: 1, name: "overture:OpenAddresses/WI", authority: null }],
			[2, { sourceID: 2, name: "usgov-nad", authority: "co.dane.wi.us" }],
			[3, { sourceID: 3, name: "openaddresses:us/wi/statewide", authority: null }],
		])

		const details = new Map<number, AddressHitDetail>([
			[10, { addressID: 10, unit: null, placement: "Structure - Rooftop" }],
			[20, { addressID: 20, unit: null, placement: "Parcel" }],
			[30, { addressID: 30, unit: null, placement: "Structure - Rooftop" }],
		])

		const ranked = rankAddressKeyHits([hit(10, 1, 43.071), hit(20, 2, 43.07), hit(30, 3, 43.0705)], {
			sources,
			details,
			near: { lat: 43.07, lon: -88 },
		})

		expect(ranked.chosen.source).toBe("usgov-nad")
		expect(ranked.chosen.chosen).toBe(true)

		expect(ranked.candidates.map((c) => [c.source, c.chosen])).toEqual([
			["usgov-nad", true],
			["openaddresses:us/wi/statewide", false],
			["overture:OpenAddresses/WI", false],
		])

		expect(ranked.sourceDisagreementM).toBeGreaterThan(100)
		expect(ranked.sourceDisagreementM).toBeLessThan(120)
	})

	it("breaks ties within one source by placement, then distance to the resolved place", () => {
		const sources = new Map<number, AddressSourceInfo>([[1, { sourceID: 1, name: "usgov-nad", authority: null }]])

		const details = new Map<number, AddressHitDetail>([
			[1, { addressID: 1, unit: null, placement: "Parcel" }],
			[2, { addressID: 2, unit: null, placement: "Structure - Rooftop" }],
			[3, { addressID: 3, unit: null, placement: "Structure - Rooftop" }],
		])

		const ranked = rankAddressKeyHits([hit(1, 1, 43.07), hit(2, 1, 43.09), hit(3, 1, 43.071)], {
			sources,
			details,
			near: { lat: 43.07, lon: -88 },
		})

		expect(ranked.chosen.hit.addressID).toBe(3)
		expect(ranked.candidates.map((c) => c.hit.addressID)).toEqual([3, 2, 1])
		expect(ranked.sourceDisagreementM).toBeNull()
	})
})
