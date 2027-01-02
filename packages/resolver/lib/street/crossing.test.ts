// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { StreetCentroidLookup, StreetCrossingHit } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test, vi } from "vitest"

import { applyAddressPointStreetCentroid, applyStreetCentroid, applyStreetCrossing, extractCrossingPair } from "#street"

function node(over: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
	return {
		start: 0,
		end: over.value.length,
		confidence: 0.95,
		children: [],
		...over,
	}
}

describe("extractCrossingPair", () => {
	test("extracts intersection_a and intersection_b with target set to intersection_a", () => {
		const a = node({ tag: "intersection_a", value: "Market St", start: 0, end: 9 })
		const b = node({ tag: "intersection_b", value: "Castro St", start: 12, end: 21 })
		const pair = extractCrossingPair([a, b])

		expect(pair).toEqual({ first: "Market St", second: "Castro St", target: a })
	})

	test("splits an ampersand-joined single street without house_number and skips single-letter initialisms", () => {
		const rivoli = node({
			tag: "street",
			value: "de Rivoli & Boulevard de Sébastopol",
			start: 4,
			end: 39,
			children: [node({ tag: "street_prefix", value: "Rue", start: 0, end: 3 })],
		})

		expect(extractCrossingPair([rivoli])).toEqual({
			first: "Rue de Rivoli",
			second: "Boulevard de Sébastopol",
			target: rivoli,
		})

		expect(extractCrossingPair([node({ tag: "street", value: "A & M Rd" })])).toBeNull()

		expect(
			extractCrossingPair([
				node({ tag: "house_number", value: "10" }),
				node({ tag: "street", value: "Main St & Oak Ave" }),
			])
		).toBeNull()
	})
})

describe("applyStreetCrossing", () => {
	test("resolves intersection_a + intersection_b using the deepest locality coordinate rather than parent region", () => {
		const intersectionA = node({ tag: "intersection_a", value: "Market St", start: 0, end: 9 })
		const intersectionB = node({ tag: "intersection_b", value: "Castro St", start: 12, end: 21 })

		const locality = node({
			tag: "locality",
			value: "San Francisco",
			lat: 37.7749,
			lon: -122.4194,
			placeID: "wof:85922583",
			metadata: { resolver_country: "US" },
			children: [intersectionA, intersectionB],
		})

		const region = node({
			tag: "region",
			value: "CA",
			lat: 36.7783,
			lon: -119.4179,
			placeID: "wof:85688637",
			metadata: { resolver_country: "US" },
			children: [locality],
		})

		const findCrossings = vi.fn((): StreetCrossingHit[] => [
			{
				lat: 37.76267,
				lon: -122.4352,
				nodes: 2,
				uncertaintyM: 25,
				source: "openstreetmap:planet",
				release: "2026-10-26",
			},
		])

		const lookup: StreetCentroidLookup = { find: () => null, findCrossings }

		applyStreetCrossing([region], (cc) => (cc === "us" ? lookup : null), [])

		expect(findCrossings).toHaveBeenCalledWith({
			first: "Market St",
			second: "Castro St",
			places: [85_922_583],
			near: { lat: 37.7749, lon: -122.4194 },
		})

		expect(intersectionA.metadata).toMatchObject({
			resolution_tier: "intersection",
			uncertainty_m: 25,
			street_crossing: {
				lat: 37.76267,
				lon: -122.4352,
				nodes: 2,
				source: "openstreetmap:planet",
				release: "2026-10-26",
			},
		})
	})

	test("runs ahead of a resolved unit-grade postcode and blocks subsequent street-centroid overwrites", async () => {
		const intersectionA = node({ tag: "intersection_a", value: "High Street" })
		const intersectionB = node({ tag: "intersection_b", value: "Church Lane" })

		const postcode = node({
			tag: "postcode",
			value: "BS1 1AA",
			lat: 51.454,
			lon: -2.587,
			placeID: "wof:999",
			metadata: { resolver_country: "GB", resolver_name: "BS11AA" },
		})

		const locality = node({
			tag: "locality",
			value: "Bristol",
			lat: 51.4545,
			lon: -2.5879,
			placeID: "wof:85786019",
			metadata: { resolver_country: "GB" },
			children: [intersectionA, intersectionB, postcode],
		})

		const streetFind = vi.fn(() => ({
			lat: 51.4,
			lon: -2.5,
			uncertaintyM: 400,
			source: "os-open-roads",
			release: "",
		}))

		const lookup: StreetCentroidLookup = {
			find: streetFind,
			findCrossings: () => [
				{
					lat: 51.451,
					lon: -2.592,
					nodes: 1,
					uncertaintyM: 25,
					source: "os-open-roads",
					release: "2026-11-07",
				},
			],
		}

		applyStreetCrossing([locality], () => lookup, ["gb"])
		applyStreetCentroid([locality], "High Street & Church Lane, Bristol BS1 1AA", () => lookup, ["gb"])

		const addressPointStreetSpy = vi.fn()

		await applyAddressPointStreetCentroid([locality], {
			find: () => null,
			findStreetCentroid: addressPointStreetSpy,
		})

		expect(intersectionA.metadata?.["resolution_tier"]).toBe("intersection")
		expect(streetFind).not.toHaveBeenCalled()
		expect(addressPointStreetSpy).not.toHaveBeenCalled()
	})

	test("skips bare intersections that have no resolved place or local coordinate", () => {
		const findCrossings = vi.fn(() => [])

		const roots = [node({ tag: "intersection_a", value: "Main St" }), node({ tag: "intersection_b", value: "5th Ave" })]

		applyStreetCrossing(roots, () => ({ find: () => null, findCrossings }), ["us"])

		expect(findCrossings).not.toHaveBeenCalled()
	})
})
