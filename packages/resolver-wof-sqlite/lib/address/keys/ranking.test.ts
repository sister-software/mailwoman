// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AddressPlacement } from "@mailwoman/core/resolver"
import { describe, expect, it, vi } from "vitest"

import { type AddressKeyHit, AddressKeyLevel } from "#address/keys/lookup"
import {
	type AddressHitDetail,
	type AddressSourceInfo,
	classifyPlacement,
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

	it("classifies raw placement strings into entrance, rooftop, parcel, access, and unknown", () => {
		expect(classifyPlacement("entrée")).toBe(AddressPlacement.Entrance)
		expect(classifyPlacement("Building Entrance")).toBe(AddressPlacement.Entrance)
		expect(classifyPlacement("cage d'escalier")).toBe(AddressPlacement.Entrance)
		expect(classifyPlacement("front door")).toBe(AddressPlacement.Entrance)

		expect(classifyPlacement("Structure - Rooftop")).toBe(AddressPlacement.Rooftop)
		expect(classifyPlacement("bâtiment")).toBe(AddressPlacement.Rooftop)
		expect(classifyPlacement("logement")).toBe(AddressPlacement.Rooftop)
		expect(classifyPlacement("building")).toBe(AddressPlacement.Rooftop)

		expect(classifyPlacement("Parcel - Centroid")).toBe(AddressPlacement.Parcel)
		expect(classifyPlacement("parcelle")).toBe(AddressPlacement.Parcel)
		expect(classifyPlacement("property")).toBe(AddressPlacement.Parcel)
		expect(classifyPlacement("site")).toBe(AddressPlacement.Parcel)
		expect(classifyPlacement("lot 4")).toBe(AddressPlacement.Parcel)

		expect(classifyPlacement("Property Access")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("driveway")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("street")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("segment")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("délivrance")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("interpolated")).toBe(AddressPlacement.Access)
		expect(classifyPlacement("geocoded")).toBe(AddressPlacement.Access)

		expect(classifyPlacement("Unknown")).toBe(AddressPlacement.Unknown)
		expect(classifyPlacement("custom-unrecognized")).toBe(AddressPlacement.Unknown)
		expect(classifyPlacement("")).toBe(AddressPlacement.Unknown)
		expect(classifyPlacement(null)).toBe(AddressPlacement.Unknown)
		expect(classifyPlacement(undefined)).toBe(AddressPlacement.Unknown)
	})

	it("preserves default entrance/rooftop rank parity and honors explicit positionPreference overrides", () => {
		expect(placementRankOf("entrée")).toBe(0)
		expect(placementRankOf("bâtiment")).toBe(0)
		expect(placementRankOf("entrée", "entrance")).toBe(0)
		expect(placementRankOf("bâtiment", "entrance")).toBe(1)
		expect(placementRankOf("parcelle", "parcel")).toBe(0)
		expect(placementRankOf("bâtiment", "parcel")).toBe(1)

		const sources = new Map<number, AddressSourceInfo>([
			[1, { sourceID: 1, name: "usgov-nad", authority: "co.dane.wi.us" }],
			[2, { sourceID: 2, name: "overture:OpenAddresses/WI", authority: null }],
		])

		const details = new Map<number, AddressHitDetail>([
			[10, { addressID: 10, unit: null, placement: "Parcel" }],
			[20, { addressID: 20, unit: null, placement: "Structure - Rooftop" }],
			[30, { addressID: 30, unit: null, placement: "Building Entrance" }],
		])

		const hits = [hit(10, 1, 43.07), hit(20, 2, 43.0702), hit(30, 2, 43.0704)]

		// Default ranking (no positionPreference) keeps authoritative publisher rank ahead of placement.
		const defaultRanked = rankAddressKeyHits(hits, { sources, details, near: { lat: 43.07, lon: -88 } })
		expect(defaultRanked.chosen.hit.addressID).toBe(10)
		expect(defaultRanked.chosen.placementClass).toBe(AddressPlacement.Parcel)

		// Explicit positionPreference promotes matching placement class ahead of other classes.
		const entranceRanked = rankAddressKeyHits(hits, {
			sources,
			details,
			near: { lat: 43.07, lon: -88 },
			positionPreference: "entrance",
		})

		expect(entranceRanked.chosen.hit.addressID).toBe(30)
		expect(entranceRanked.chosen.placementClass).toBe(AddressPlacement.Entrance)

		const rooftopRanked = rankAddressKeyHits(hits, {
			sources,
			details,
			near: { lat: 43.07, lon: -88 },
			positionPreference: "rooftop",
		})

		expect(rooftopRanked.chosen.hit.addressID).toBe(20)
		expect(rooftopRanked.chosen.placementClass).toBe(AddressPlacement.Rooftop)

		const parcelRanked = rankAddressKeyHits(hits, {
			sources,
			details,
			near: { lat: 43.07, lon: -88 },
			positionPreference: "parcel",
		})

		expect(parcelRanked.chosen.hit.addressID).toBe(10)
		expect(parcelRanked.chosen.placementClass).toBe(AddressPlacement.Parcel)

		// When detail.db omits placement, placementClass remains null rather than fabricated.
		const unrecorded = rankAddressKeyHits([hit(10, 1, 43.07)], { sources, details: new Map() })
		expect(unrecorded.chosen.placement).toBeNull()
		expect(unrecorded.chosen.placementClass).toBeNull()
	})

	it("matches equivalent unit spellings while refusing mismatched designators and never verifying missing units", () => {
		const sources = new Map<number, AddressSourceInfo>([[1, { sourceID: 1, name: "usgov-nad", authority: null }]])

		const rankUnit = (requestedUnit: string, storedUnit: string | null) =>
			rankAddressKeyHits([hit(1, 1, 43.0701)], {
				sources,
				details: new Map([[1, { addressID: 1, unit: storedUnit, placement: "Structure - Rooftop" }]]),
				requestedUnit,
			}).unitMatched

		expect(rankUnit("Apt 205", "APT 205")).toBe(true)
		expect(rankUnit("Apt 205", "205")).toBe(true)
		expect(rankUnit("#205", "Apt 205")).toBe(true)
		expect(rankUnit("Unit 205", "Apartment 205")).toBe(true)
		expect(rankUnit("Suite 4B", "STE 4B")).toBe(true)
		expect(rankUnit("Flat 2", "Flat 2")).toBe(true)
		expect(rankUnit("Floor 2", "Apt 2")).toBe(false)
		expect(rankUnit("Apt 205", null)).toBe(false)
		expect(rankUnit("Apt 205", "Apt 206")).toBe(false)

		const details = new Map<number, AddressHitDetail>([
			[1, { addressID: 1, unit: "Apt 1", placement: "Structure - Rooftop" }],
			[2, { addressID: 2, unit: "Apt 205", placement: "Structure - Rooftop" }],
			[3, { addressID: 3, unit: null, placement: "Structure - Rooftop" }],
		])

		const hits = [hit(1, 1, 43.0701), hit(2, 1, 43.0702), hit(3, 1, 43.07)]

		const exactUnit = rankAddressKeyHits(hits, { sources, details, requestedUnit: "Apt 205" })

		expect(exactUnit.chosen.hit.addressID).toBe(2)
		expect(exactUnit.unitMatched).toBe(true)
		expect(exactUnit.chosen.unitMatched).toBe(true)

		// Missing unit falls back to base building (unit = null) and explicitly reports unitMatched = false.
		const missingUnit = rankAddressKeyHits(hits, { sources, details, requestedUnit: "Apt 999" })

		expect(missingUnit.chosen.hit.addressID).toBe(3)
		expect(missingUnit.unitMatched).toBe(false)
		expect(missingUnit.chosen.unitMatched).toBe(false)
	})

	it("preserves singleton rooftop hits without invoking physicalCompatibility", () => {
		const sources = new Map<number, AddressSourceInfo>([[1, { sourceID: 1, name: "usgov-nad", authority: "county" }]])

		const details = new Map<number, AddressHitDetail>([
			[77, { addressID: 77, unit: null, placement: "Structure - Rooftop" }],
		])

		const scorer = vi.fn(() => -1)

		const ranked = rankAddressKeyHits([hit(77, 1, 78.222, 15.652)], {
			sources,
			details,
			physicalCompatibility: scorer,
		})

		expect(scorer).not.toHaveBeenCalled()
		expect(ranked.chosen.hit.addressID).toBe(77)
		expect(ranked.candidates).toHaveLength(1)
	})

	it("uses physicalCompatibility only to break multi-hit ties when primary ranks are equal", () => {
		const sources = new Map<number, AddressSourceInfo>([[1, { sourceID: 1, name: "usgov-nad", authority: "county" }]])

		const details = new Map<number, AddressHitDetail>([
			[10, { addressID: 10, unit: null, placement: "Structure - Rooftop" }],
			[20, { addressID: 20, unit: null, placement: "Structure - Rooftop" }],
		])

		// Without physicalCompatibility, lower addressID (10) wins deterministically.
		const baseline = rankAddressKeyHits([hit(10, 1, 43.07), hit(20, 1, 43.08)], { sources, details })
		expect(baseline.chosen.hit.addressID).toBe(10)

		// With physicalCompatibility on tied primary scores, higher compatibility (20) wins and keeps all hits.
		const tied = rankAddressKeyHits([hit(10, 1, 43.07), hit(20, 1, 43.08)], {
			sources,
			details,
			physicalCompatibility: ({ hit: candidateHit }) => (candidateHit.addressID === 20 ? 0.85 : -0.4),
		})

		expect(tied.chosen.hit.addressID).toBe(20)
		expect(tied.candidates.map((c) => c.hit.addressID)).toEqual([20, 10])

		// Non-finite or null scores fall back neutrally to addressID order.
		const neutral = rankAddressKeyHits([hit(10, 1, 43.07), hit(20, 1, 43.08)], {
			sources,
			details,
			physicalCompatibility: ({ hit: candidateHit }) => (candidateHit.addressID === 20 ? Number.NaN : null),
		})

		expect(neutral.chosen.hit.addressID).toBe(10)
	})

	it("never lets physicalCompatibility override hard unit, publisher, placement, or distance matches", () => {
		const sources = new Map<number, AddressSourceInfo>([
			[1, { sourceID: 1, name: "usgov-nad", authority: "county" }],
			[2, { sourceID: 2, name: "openstreetmap:us", authority: null }],
		])

		const unitDetails = new Map<number, AddressHitDetail>([
			[1, { addressID: 1, unit: "Apt 4B", placement: "Structure - Rooftop" }],
			[2, { addressID: 2, unit: "Apt 4A", placement: "Structure - Rooftop" }],
		])

		const scorer = vi.fn(({ hit: candidateHit }: { hit: AddressKeyHit }) => (candidateHit.addressID === 2 ? 1 : -1))

		// Hard requestedUnit match (Apt 4B) beats higher physicalCompatibility on Apt 4A.
		const unitRanked = rankAddressKeyHits([hit(1, 1, 43.07), hit(2, 1, 43.07)], {
			sources,
			details: unitDetails,
			requestedUnit: "Apt 4B",
			physicalCompatibility: scorer,
		})

		expect(unitRanked.chosen.hit.addressID).toBe(1)
		expect(unitRanked.unitMatched).toBe(true)

		// Authoritative publisher rank beats higher physicalCompatibility on OSM hit.
		const sourceRanked = rankAddressKeyHits([hit(1, 1, 43.07), hit(2, 2, 43.07)], {
			sources,
			physicalCompatibility: ({ hit: candidateHit }) => (candidateHit.addressID === 2 ? 1 : -1),
		})

		expect(sourceRanked.chosen.hit.addressID).toBe(1)
	})
})
