// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A register can key a borough's or neighborhood's addresses to the city that contains it. The address-point
 *   tier retries such a miss with the resolved locality's WOF ancestors, and both street tiers hold the answer to the
 *   resolved locality's bounding box.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, collectNodes } from "@mailwoman/core/decoder"
import type { DecoderToken } from "@mailwoman/core/decoder/types"
import type { AddressPointLookup, Ancestor, InterpolationLookup, StreetCentroidLookup } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import { applyAddressPoint, applyAddressPointStreetCentroid, applyInterpolation, applyStreetCentroid } from "#street"

function tok(piece: string, start: number, end: number, label: BIOLabel): DecoderToken {
	return { piece, start, end, label, confidence: 0.9 }
}

const PLACE_ID = 100
const PLACE_BOX = { minLat: 40.72, maxLat: 40.77, minLon: -73.97, maxLon: -73.9 }
const INSIDE = { lat: 40.752, lon: -73.916 }
const OUTSIDE = { lat: 40.651, lon: -74.018 }

const ANCESTORS: Record<number, Ancestor[]> = {
	[PLACE_ID]: [
		{ id: 200, placetype: "borough", name: "Borough" },
		{ id: 300, placetype: "locality", name: "City" },
		{ id: 400, placetype: "county", name: "County" },
		{ id: 500, placetype: "region", name: "Region" },
	],
}

const ancestorsOf = (id: number | string): Ancestor[] => ANCESTORS[Number(id)] ?? []

/**
 * Builds `<number> Main St, Hood` with the locality resolved to {@link PLACE_ID},
 * optionally with a postcode.
 */
function hoodTree(opts: { box?: boolean; postcode?: boolean } = {}) {
	const raw = opts.postcode ? "34 Main St, Hood 11101" : "34 Main St, Hood"

	const tree = buildAddressTree(raw, [
		tok("34", 0, 2, "B-house_number"),
		tok("Main", 3, 7, "B-street"),
		tok("St", 8, 10, "I-street"),
		tok("Hood", 12, 16, "B-locality"),
		...(opts.postcode ? [tok("11101", 17, 22, "B-postcode")] : []),
	])

	const [locality] = collectNodes(tree.roots, (n) => n.tag === "locality")

	locality!.placeID = `wof:${PLACE_ID}`
	locality!.lat = 40.75
	locality!.lon = -73.94

	if (opts.box !== false) {
		locality!.metadata = { ...locality!.metadata, resolver_bbox: PLACE_BOX }
	}

	return tree
}

function streetOf(roots: AddressNode[]): AddressNode {
	return collectNodes(roots, (n) => n.tag === "street")[0]!
}

/**
 * An address-point register that stores every row under one locality name.
 */
function registerKeyedTo(stored: string, at: { lat: number; lon: number }) {
	const localities: Array<string | null | undefined> = []

	const lookup = {
		find(query) {
			localities.push(query.locality)

			return query.locality === stored
				? { ...at, source: "test", release: "r", localityNorm: stored.toLowerCase(), postcode: null }
				: null
		},
	} as AddressPointLookup

	return { lookup, localities }
}

describe("applyAddressPoint's scoping box", () => {
	const queryOf = async (opts: { postcode?: boolean; box?: boolean }) => {
		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = []
		const lookup = { find: (query) => (queries.push(query), null) } as AddressPointLookup

		await applyAddressPoint(hoodTree(opts).roots, lookup)

		return queries[0]!
	}

	test("is the town's own extent when the input states no postcode", async () => {
		const query = await queryOf({ postcode: false })

		expect(query.bbox).toEqual(PLACE_BOX)
		expect(query.extent).toEqual(PLACE_BOX)
	})

	test("widens bbox past the town's extent when the input states a postcode while preserving extent separately", async () => {
		const query = await queryOf({ postcode: true })

		expect(query.bbox!.minLat).toBeLessThan(PLACE_BOX.minLat)
		expect(query.bbox!.maxLon).toBeGreaterThan(PLACE_BOX.maxLon)
		expect(query.extent).toEqual(PLACE_BOX)
	})

	test("omits extent when the resolved locality has no bounding box", async () => {
		const query = await queryOf({ postcode: true, box: false })

		expect(query.bbox).not.toBeNull()
		expect(query.extent).toBeUndefined()
	})
})

describe("applyAddressPoint's ancestor retry", () => {
	test("answers from the nearest ancestor the register keys its rows to", async () => {
		const tree = hoodTree()
		const { lookup, localities } = registerKeyedTo("City", INSIDE)

		await applyAddressPoint(tree.roots, lookup, ancestorsOf)

		expect(localities).toEqual(["Hood", "Borough", "City"])

		const street = streetOf(tree.roots)
		expect(street.metadata?.["resolution_tier"]).toBe("address_point")
		expect(street.metadata?.["address_point_ancestor_locality"]).toBe("City")
	})

	test("never retries with a county or region ancestor", async () => {
		const tree = hoodTree()
		const { lookup, localities } = registerKeyedTo("County", INSIDE)

		await applyAddressPoint(tree.roots, lookup, ancestorsOf)

		expect(localities).not.toContain("County")
		expect(localities).not.toContain("Region")
		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("refuses an ancestor-keyed row outside the resolved locality's box", async () => {
		const tree = hoodTree()
		const { lookup } = registerKeyedTo("City", OUTSIDE)

		await applyAddressPoint(tree.roots, lookup, ancestorsOf)

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("does not retry when the resolved locality has no box to hold the row to", async () => {
		const tree = hoodTree({ box: false })
		const { lookup, localities } = registerKeyedTo("City", INSIDE)

		await applyAddressPoint(tree.roots, lookup, ancestorsOf)

		expect(localities).toEqual(["Hood"])
		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("does not retry when the backend gives no lineage", async () => {
		const tree = hoodTree()
		const { lookup, localities } = registerKeyedTo("City", INSIDE)

		await applyAddressPoint(tree.roots, lookup)

		expect(localities).toEqual(["Hood"])
	})

	test("keeps a row the parsed locality's own key answers without consulting the ancestors", async () => {
		const tree = hoodTree()
		const { lookup, localities } = registerKeyedTo("Hood", OUTSIDE)

		await applyAddressPoint(tree.roots, lookup, ancestorsOf)

		expect(localities).toEqual(["Hood"])

		const street = streetOf(tree.roots)
		expect(street.metadata?.["resolution_tier"]).toBe("address_point")
		expect(street.metadata?.["address_point_ancestor_locality"]).toBeUndefined()
	})
})

function interpolatorAt(at: { lat: number; lon: number }): InterpolationLookup {
	return {
		radiusCalibration: null,
		find: () => ({
			...at,
			interpolated: true,
			method: "tiger_range",
			parityMatched: true,
			bracket: null,
			uncertaintyM: 100,
			source: "test",
			release: "r",
		}),
	} as InterpolationLookup
}

describe("applyStreetCentroid for a numbered address (#3508)", () => {
	const centroid = { lat: 40.751, lon: -73.93 }
	const provider = () => ({ find: () => ({ ...centroid, uncertaintyM: 200, source: "test", release: "r" }) })

	test("answers with the street centroid when every address tier missed the number", () => {
		const tree = hoodTree({ postcode: true })

		applyStreetCentroid(tree.roots, tree.raw, provider, ["us"])

		const street = streetOf(tree.roots)

		expect(street.metadata?.["resolution_tier"]).toBe("street")
		expect(street.metadata?.["street_centroid"]).toMatchObject(centroid)
	})

	test("leaves an address that an address point answered", () => {
		const tree = hoodTree({ postcode: true })

		applyInterpolation(tree.roots, interpolatorAt(INSIDE))
		applyStreetCentroid(tree.roots, tree.raw, provider, ["us"])

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBe("interpolated")
		expect(streetOf(tree.roots).metadata?.["street_centroid"]).toBeUndefined()
	})
})

describe("applyInterpolation's containment check", () => {
	test("refuses a locality-scoped estimate outside the resolved locality's box", () => {
		const tree = hoodTree()

		applyInterpolation(tree.roots, interpolatorAt(OUTSIDE))

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("keeps a locality-scoped estimate inside the box", () => {
		const tree = hoodTree()

		applyInterpolation(tree.roots, interpolatorAt(INSIDE))

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBe("interpolated")
	})

	test("keeps a postcode-scoped estimate outside the box, since the postcode scoped the probe", () => {
		const tree = hoodTree({ postcode: true })

		applyInterpolation(tree.roots, interpolatorAt(OUTSIDE))

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBe("interpolated")
	})

	test("keeps an estimate when the resolved locality has no box", () => {
		const tree = hoodTree({ box: false })

		applyInterpolation(tree.roots, interpolatorAt(OUTSIDE))

		expect(streetOf(tree.roots).metadata?.["resolution_tier"]).toBe("interpolated")
	})
})

describe("matched-key provenance in street tier metadata (#3511, #3509)", () => {
	test("writes matched_number and number_match onto address_point metadata", async () => {
		const tree = hoodTree({ postcode: true })

		const lookup: AddressPointLookup = {
			find: () => ({
				...INSIDE,
				source: "ban:fr",
				release: "2026-11-01",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "respelled",
				matchedStreet: "rue des lyonnais",
				streetMatch: "canonical-alias",
			}),
		}

		await applyAddressPoint(tree.roots, lookup)

		expect(streetOf(tree.roots).metadata?.["address_point"]).toMatchObject({
			matched_number: "3 b",
			number_match: "respelled",
			matched_street: "rue des lyonnais",
			street_match: "canonical-alias",
		})
	})

	test("writes matched_street and street_match onto interpolated_point metadata", () => {
		const tree = hoodTree({ postcode: true })

		const lookup: InterpolationLookup = {
			radiusCalibration: null,
			find: () => ({
				...INSIDE,
				interpolated: true,
				method: "tiger_range",
				parityMatched: true,
				bracket: null,
				uncertaintyM: 100,
				source: "tiger:edges",
				release: "TIGER2023",
				matchedStreet: "main street",
				streetMatch: "directional-relaxed",
			}),
		}

		applyInterpolation(tree.roots, lookup)

		expect(streetOf(tree.roots).metadata?.["interpolated_point"]).toMatchObject({
			matched_street: "main street",
			street_match: "directional-relaxed",
		})
	})
})

describe("applyAddressPointStreetCentroid", () => {
	test("stamps street_centroid, resolution_tier, and uncertainty_m from an async lookup", async () => {
		const tree = hoodTree({ postcode: true })

		const lookup: AddressPointLookup = {
			find: () => null,
			findStreetCentroid: async () => ({
				lat: 42.04616,
				lon: -88.03769,
				uncertaintyM: 266,
				source: "usgov-nad",
				release: "2026-11-21",
			}),
		}

		await applyAddressPointStreetCentroid(tree.roots, lookup)

		expect(streetOf(tree.roots).metadata).toMatchObject({
			resolution_tier: "street",
			street_centroid_from_address_points: true,
			uncertainty_m: 266,
			street_centroid: {
				lat: 42.04616,
				lon: -88.03769,
				source: "usgov-nad",
				release: "2026-11-21",
			},
		})
	})

	test("skips when an address_point, interpolated, or street tier is already stamped", async () => {
		const tree = hoodTree({ postcode: true })
		let called = false

		streetOf(tree.roots).metadata = { resolution_tier: "address_point" }

		const lookup: AddressPointLookup = {
			find: () => null,
			findStreetCentroid: () => {
				called = true

				return { lat: 0, lon: 0, uncertaintyM: 50, source: "s", release: "r" }
			},
		}

		await applyAddressPointStreetCentroid(tree.roots, lookup)

		expect(called).toBe(false)
	})

	test("skips a bare street with neither postcode nor locality", async () => {
		const roots: AddressNode[] = [
			{ tag: "street", value: "Woodfield Mall", start: 0, end: 14, confidence: 1, children: [] },
		]

		let called = false

		const lookup: AddressPointLookup = {
			find: () => null,
			findStreetCentroid: () => {
				called = true

				return { lat: 0, lon: 0, uncertaintyM: 50, source: "s", release: "r" }
			},
		}

		await applyAddressPointStreetCentroid(roots, lookup)

		expect(called).toBe(false)
	})
})

describe("applyStreetCentroid country ordering", () => {
	test("consults resolved node countries ahead of pre-resolve hints", () => {
		const consulted: string[] = []

		const roots: AddressNode[] = [
			{ tag: "street", value: "Rue de Rivoli", start: 0, end: 13, confidence: 1, children: [] },
			{
				tag: "locality",
				value: "Paris",
				start: 15,
				end: 20,
				confidence: 1,
				children: [],
				lat: 48.8566,
				lon: 2.3522,
				metadata: { resolver_country: "FR" },
			},
		]

		applyStreetCentroid(
			roots,
			"Rue de Rivoli, Paris",
			(country) => {
				consulted.push(country)

				return country === "fr"
					? {
							find: () => ({ lat: 48.86, lon: 2.34, uncertaintyM: 90, source: "ban:fr", release: "2026" }),
						}
					: {
							find: () => ({ lat: 33.66, lon: -95.55, uncertaintyM: 90, source: "osm:us", release: "2026" }),
						}
			},
			["us"]
		)

		expect(consulted).toEqual(["fr", "us"])
		expect(roots[0]!.metadata?.["street_centroid"]).toMatchObject({ lat: 48.86, lon: 2.34, source: "ban:fr" })
	})

	test("reads postcode_country_scope and explicit_country_scope ahead of pre-resolve hints", () => {
		const consulted: string[] = []

		const roots: AddressNode[] = [
			{ tag: "street", value: "Rue de Rivoli", start: 0, end: 13, confidence: 1, children: [] },
			{
				tag: "postcode",
				value: "75001",
				start: 15,
				end: 20,
				confidence: 1,
				children: [],
				metadata: { postcode_country_scope: "FR" },
			},
		]

		applyStreetCentroid(
			roots,
			"Rue de Rivoli, 75001",
			(country) => {
				consulted.push(country)

				return country === "fr"
					? {
							find: () => ({ lat: 48.86, lon: 2.34, uncertaintyM: 90, source: "ban:fr", release: "2026" }),
						}
					: null
			},
			["us"]
		)

		expect(consulted).toEqual(["fr", "us"])
		expect(roots[0]!.metadata?.["street_centroid"]).toMatchObject({ lat: 48.86, lon: 2.34, source: "ban:fr" })
	})
})

describe("unit-grade postcode precedence over un-interpolated street centroids (#3512, #3515)", () => {
	const streetHit = { lat: 1.32, lon: 103.86, uncertaintyM: 600, source: "osm:sg", release: "2026-10-26" }

	function numberedRoots(opts: {
		street: string
		number: string
		postcode: string
		postcodeResolverName: string
		country: string
		postcodeCoord?: { lat: number; lon: number } | null
	}): AddressNode[] {
		const houseNumber: AddressNode = {
			tag: "house_number",
			value: opts.number,
			start: 0,
			end: opts.number.length,
			confidence: 1,
			children: [],
		}

		const street: AddressNode = {
			tag: "street",
			value: opts.street,
			start: opts.number.length + 1,
			end: opts.number.length + 1 + opts.street.length,
			confidence: 1,
			children: [houseNumber],
		}

		const postcode: AddressNode = {
			tag: "postcode",
			value: opts.postcode,
			start: 30,
			end: 30 + opts.postcode.length,
			confidence: 1,
			children: [],
			metadata: { resolver_name: opts.postcodeResolverName, resolver_country: opts.country },
			...(opts.postcodeCoord ? { lat: opts.postcodeCoord.lat, lon: opts.postcodeCoord.lon } : {}),
		}

		return [street, postcode]
	}

	test("skips applyStreetCentroid and applyAddressPointStreetCentroid when an SG building postcode resolved", async () => {
		const roots = numberedRoots({
			street: "Serangoon Rd",
			number: "83",
			postcode: "217988",
			postcodeResolverName: "217988",
			country: "SG",
			postcodeCoord: { lat: 1.3067342, lon: 103.8518154 },
		})

		let streetCalled = false

		applyStreetCentroid(
			roots,
			"Blk 83 Serangoon Rd #05-270 Singapore 217988",
			() => ({
				find: () => {
					streetCalled = true

					return streetHit
				},
			}),
			["sg"]
		)

		let apCentroidCalled = false

		await applyAddressPointStreetCentroid(roots, {
			find: () => null,
			findStreetCentroid: () => {
				apCentroidCalled = true

				return streetHit
			},
		})

		expect(streetCalled).toBe(false)
		expect(apCentroidCalled).toBe(false)
		expect(roots[0]!.metadata?.["resolution_tier"]).toBeUndefined()
		expect(roots[0]!.metadata?.["street_centroid"]).toBeUndefined()
	})

	test("skips applyStreetCentroid when a full GB unit postcode resolved, but runs for outward-only or coarsened GB codes", () => {
		const fullGB = numberedRoots({
			street: "Middle St",
			number: "17",
			postcode: "W12 8PY",
			postcodeResolverName: "W128PY",
			country: "GB",
			postcodeCoord: { lat: 50.94158, lon: -2.63077 },
		})

		applyStreetCentroid(
			fullGB,
			"17 Middle St, Yeovil W12 8PY",
			() => ({
				find: () => ({ lat: 50.9429, lon: -2.6325, uncertaintyM: 250, source: "osm:gb", release: "2026-10-26" }),
			}),
			["gb"]
		)

		expect(fullGB[0]!.metadata?.["resolution_tier"]).toBeUndefined()

		const outwardGB = numberedRoots({
			street: "Whitehall",
			number: "10",
			postcode: "SW1A",
			postcodeResolverName: "SW1A",
			country: "GB",
			postcodeCoord: { lat: 51.503, lon: -0.127 },
		})

		applyStreetCentroid(
			outwardGB,
			"10 Whitehall, London SW1A",
			() => ({
				find: () => ({ lat: 51.504, lon: -0.126, uncertaintyM: 180, source: "osm:gb", release: "2026-10-26" }),
			}),
			["gb"]
		)

		expect(outwardGB[0]!.metadata?.["resolution_tier"]).toBe("street")

		const coarsenedGB = numberedRoots({
			street: "Whitehall",
			number: "10",
			postcode: "SW1A 2AA",
			postcodeResolverName: "SW1A",
			country: "GB",
			postcodeCoord: { lat: 51.503, lon: -0.127 },
		})

		applyStreetCentroid(
			coarsenedGB,
			"10 Whitehall, London SW1A 2AA",
			() => ({
				find: () => ({ lat: 51.504, lon: -0.126, uncertaintyM: 180, source: "osm:gb", release: "2026-10-26" }),
			}),
			["gb"]
		)

		expect(coarsenedGB[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test("runs applyStreetCentroid when an SG postcode has no resolved coordinate", () => {
		const unresolvedSG = numberedRoots({
			street: "Kallang Ave",
			number: "12",
			postcode: "123456",
			postcodeResolverName: "123456",
			country: "SG",
			postcodeCoord: null,
		})

		applyStreetCentroid(unresolvedSG, "Blk 12 Kallang Ave, Singapore 123456", () => ({ find: () => streetHit }), ["sg"])

		expect(unresolvedSG[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test.each([
		["US", "90210", "Main St"],
		["DE", "10115", "Friedrichstrasse"],
		["FR", "75008", "Rue de la Republique"],
	] as const)("keeps street centroid ahead of coarse %s area postcode", (country, postcode, street) => {
		const roots = numberedRoots({
			street,
			number: "10",
			postcode,
			postcodeResolverName: postcode,
			country,
			postcodeCoord: { lat: 48.87, lon: 2.31 },
		})

		applyStreetCentroid(
			roots,
			`10 ${street}, ${postcode}`,
			() => ({
				find: () => ({
					lat: 48.872,
					lon: 2.312,
					uncertaintyM: 150,
					source: `osm:${country.toLowerCase()}`,
					release: "2026-10-26",
				}),
			}),
			[country.toLowerCase()]
		)

		expect(roots[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test("still allows rooftop address_point and interpolated hits to outrank a resolved unit postcode", async () => {
		const gbRooftop = numberedRoots({
			street: "Middle St",
			number: "17",
			postcode: "W12 8PY",
			postcodeResolverName: "W128PY",
			country: "GB",
			postcodeCoord: { lat: 50.94158, lon: -2.63077 },
		})

		await applyAddressPoint(gbRooftop, {
			find: () => ({
				lat: 50.9416,
				lon: -2.6308,
				source: "openstreetmap:gb",
				release: "2026-10-26",
				localityNorm: "yeovil",
				postcode: "W12 8PY",
			}),
		})

		expect(gbRooftop[0]!.metadata?.["resolution_tier"]).toBe("address_point")

		const gbInterp = numberedRoots({
			street: "Middle St",
			number: "17",
			postcode: "W12 8PY",
			postcodeResolverName: "W128PY",
			country: "GB",
			postcodeCoord: { lat: 50.94158, lon: -2.63077 },
		})

		applyInterpolation(gbInterp, interpolatorAt({ lat: 50.94161, lon: -2.63079 }))

		expect(gbInterp[0]!.metadata?.["resolution_tier"]).toBe("interpolated")
	})

	test("forwards resolved Who's On First placeIDs into lookup.findStreetCentroid", async () => {
		const roots: AddressNode[] = [
			{ tag: "street", value: "Pariser Platz", start: 0, end: 13, confidence: 0.9, children: [] },
			{
				tag: "locality",
				value: "Berlin",
				start: 15,
				end: 21,
				confidence: 0.9,
				placeID: "wof:101748779",
				children: [],
			},
		]

		let seenPlaceIDs: readonly number[] | undefined

		await applyAddressPointStreetCentroid(roots, {
			find: () => null,
			findStreetCentroid: async (query) => {
				seenPlaceIDs = query.placeIDs

				return {
					lat: 52.5163,
					lon: 13.3777,
					uncertaintyM: 80,
					source: "openstreetmap:de",
					release: "2026-10-26",
				}
			},
		})

		expect(seenPlaceIDs).toEqual([101_748_779])
		expect(roots[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test("abstains on unanchored single-segment street fragments such as Flat 4 and Door 9", () => {
		let called = false

		const roots: AddressNode[] = [
			{
				tag: "street",
				value: "Flat",
				start: 0,
				end: 4,
				confidence: 0.9,
				children: [{ tag: "house_number", value: "4", start: 5, end: 6, confidence: 0.9, children: [] }],
			},
		]

		applyStreetCentroid(
			roots,
			"Flat 4",
			() => ({
				find() {
					called = true

					return { lat: 44.2278, lon: -121.9991, uncertaintyM: 100, source: "openstreetmap:planet", release: "2026" }
				},
			}),
			["nl"]
		)

		expect(called).toBe(false)
		expect(roots[0]!.metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("prefers the finest resolved anchor for near, extent, and place IDs in applyStreetCentroid", () => {
		let captured: Parameters<StreetCentroidLookup["find"]>[0] | null = null

		const roots: AddressNode[] = [
			{
				tag: "region",
				value: "Berlin",
				start: 0,
				end: 6,
				confidence: 0.9,
				placeID: "wof:85682499",
				lat: 52.5,
				lon: 13.4,
				metadata: { resolver_country: "DE" },
				children: [
					{
						tag: "locality",
						value: "Berlin",
						start: 22,
						end: 28,
						confidence: 0.9,
						children: [],
						placeID: "wof:101909779",
						lat: 52.5249,
						lon: 13.407,
						metadata: {
							resolver_country: "DE",
							resolver_bbox: { minLat: 52.34, maxLat: 52.68, minLon: 13.09, maxLon: 13.76 },
						},
					},
					{
						tag: "postcode",
						value: "13595",
						start: 16,
						end: 21,
						confidence: 0.9,
						children: [],
						placeID: "wof:421231251",
						lat: 52.5116,
						lon: 13.1962,
						metadata: {
							resolver_country: "DE",
							resolver_bbox: { minLat: 52.49, maxLat: 52.53, minLon: 13.16, maxLon: 13.23 },
						},
					},
					{
						tag: "street",
						value: "Heerstraße",
						start: 0,
						end: 10,
						confidence: 0.9,
						children: [],
					},
				],
			},
		]

		applyStreetCentroid(
			roots,
			"Heerstraße 255, 13595 Berlin",
			() => ({
				find(query) {
					captured = query

					return { lat: 52.5129, lon: 13.1973, uncertaintyM: 100, source: "openstreetmap:planet", release: "2026" }
				},
			}),
			["de"]
		)

		expect(captured).toMatchObject({
			places: [101_909_779, 421_231_251],
			near: { lat: 52.5116, lon: 13.1962 },
			extent: { minLat: 52.49, maxLat: 52.53, minLon: 13.16, maxLon: 13.23 },
		})
	})

	test("recovers a road from a comma-merged street span after the full surface misses", () => {
		const queried: string[] = []

		const roots: AddressNode[] = [
			{
				tag: "street",
				value: "Brigade Gateway Campus, Dr, Dr Rajkumar Rd, W, Malleshwaram",
				start: 0,
				end: 58,
				confidence: 0.8,
				children: [],
			},
			{
				tag: "locality",
				value: "Bengaluru",
				start: 60,
				end: 69,
				confidence: 0.9,
				placeID: "wof:102030819",
				lat: 12.970541,
				lon: 77.604785,
				metadata: { resolver_country: "IN" },
				children: [],
			},
		]

		applyStreetCentroid(
			roots,
			"UG-K06, ORION MALL, Brigade Gateway Campus, Dr, Dr Rajkumar Rd, W, Malleshwaram, Bengaluru, Karnataka 560055",
			() => ({
				find(query) {
					queried.push(query.street)

					if (query.street === "Dr Rajkumar Rd") {
						return { lat: 13.01233, lon: 77.55449, uncertaintyM: 1764, source: "openstreetmap:planet", release: "2026" }
					}

					return null
				},
			}),
			["in"]
		)

		expect(queried).toContain("Dr Rajkumar Rd")
		expect(queried).not.toContain("Dr")
		expect(queried).not.toContain("W")
		expect(roots[0]!.metadata?.["resolution_tier"]).toBe("street")
		expect(roots[0]!.metadata?.["street_centroid"]).toMatchObject({ lat: 13.01233, lon: 77.55449 })
	})

	test("trims trailing locality tokens after an unambiguous road suffix on miss across multi-street trees", () => {
		const queried: string[] = []

		const mallStreet: AddressNode = {
			tag: "street",
			value: "Mall of Asia",
			start: 6,
			end: 18,
			confidence: 0.6,
			children: [],
		}

		const bellaryStreet: AddressNode = {
			tag: "street",
			value: "Bellary Rd Yelahanka",
			start: 32,
			end: 52,
			confidence: 0.8,
			children: [],
		}

		const roots: AddressNode[] = [
			mallStreet,
			bellaryStreet,
			{
				tag: "locality",
				value: "Bengaluru",
				start: 84,
				end: 93,
				confidence: 0.9,
				placeID: "wof:102030819",
				lat: 12.970541,
				lon: 77.604785,
				metadata: { resolver_country: "IN" },
				children: [],
			},
		]

		applyStreetCentroid(
			roots,
			"89/1, Mall of Asia 239/240/275, Bellary Rd Yelahanka, Byatarayanapura, Bengaluru, Karnataka 560092",
			() => ({
				find(query) {
					queried.push(query.street)

					if (query.street === "Bellary Rd") {
						return { lat: 13.06541, lon: 77.59335, uncertaintyM: 1430, source: "openstreetmap:planet", release: "2026" }
					}

					return null
				},
			}),
			["in"]
		)

		expect(queried.indexOf("Bellary Rd Yelahanka")).toBeLessThan(queried.indexOf("Bellary Rd"))
		expect(bellaryStreet.metadata?.["resolution_tier"]).toBe("street")
		expect(mallStreet.metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("preserves directional suffixes and multi-word road names without trimming", () => {
		const queried: string[] = []

		for (const streetName of ["Main St NW", "1st Cross Road"]) {
			queried.length = 0

			const roots: AddressNode[] = [
				{ tag: "street", value: streetName, start: 0, end: streetName.length, confidence: 0.9, children: [] },
				{
					tag: "locality",
					value: "Washington",
					start: 20,
					end: 30,
					confidence: 0.9,
					placeID: "wof:85931779",
					lat: 38.9,
					lon: -77.03,
					metadata: { resolver_country: "US" },
					children: [],
				},
			]

			applyStreetCentroid(
				roots,
				`${streetName}, Washington`,
				() => ({
					find(query) {
						queried.push(query.street)

						return null
					},
				}),
				["us"]
			)

			expect(queried).toEqual([streetName])
		}
	})

	test("recovers an unambiguous road segment from dependent_locality when streetNode is absent", () => {
		const queried: Array<{ street: string; locality?: string }> = []

		const roots: AddressNode[] = [
			{
				tag: "dependent_locality",
				value: "Bellary Rd",
				start: 18,
				end: 28,
				confidence: 0.6,
				placeID: "wof:1779865975",
				lat: 13.04691,
				lon: 77.59146,
				metadata: { resolver_country: "IN" },
				children: [],
			},
			{
				tag: "locality",
				value: "Bengaluru",
				start: 59,
				end: 68,
				confidence: 0.9,
				placeID: "wof:102030819",
				lat: 12.970541,
				lon: 77.604785,
				metadata: { resolver_country: "IN" },
				children: [],
			},
		]

		applyStreetCentroid(
			roots,
			"Sammys Dreamland, Bellary Rd, yelahanka, Bengaluru, Karnataka 562157, India",
			() => ({
				find(query) {
					queried.push({ street: query.street, ...(query.locality ? { locality: query.locality } : {}) })

					if (query.street === "Bellary Rd") {
						return { lat: 13.09108, lon: 77.59676, uncertaintyM: 5472, source: "openstreetmap:planet", release: "2026" }
					}

					return null
				},
			}),
			["in"]
		)

		expect(queried.some((q) => q.street === "Bellary Rd")).toBe(true)
		expect(queried.every((q) => q.locality !== "Bellary Rd")).toBe(true)
		expect(roots.some((n) => n.tag === "street" && n.metadata?.["resolution_tier"] === "street")).toBe(true)
	})

	test("does not hijack settlement names ending in dual-use words such as Park, Hill, Cross, or Green", () => {
		let called = false

		const failLookup = () => ({
			find() {
				called = true

				return { lat: 51.5, lon: -0.1, uncertaintyM: 100, source: "openstreetmap:planet", release: "2026" }
			},
		})

		for (const [place, region] of [
			["Overland Park", "KS"],
			["Notting Hill", "London"],
			["King's Cross", "London"],
			["Chapel Hill", "NC"],
			["Bowling Green", "KY"],
		] as const) {
			const roots: AddressNode[] = [
				{
					tag: "dependent_locality",
					value: place,
					start: 0,
					end: place.length,
					confidence: 0.9,
					placeID: "wof:1",
					lat: 51.5,
					lon: -0.1,
					metadata: { resolver_country: "GB" },
					children: [],
				},
				{
					tag: "locality",
					value: region,
					start: place.length + 2,
					end: place.length + 2 + region.length,
					confidence: 0.9,
					placeID: "wof:2",
					lat: 51.5,
					lon: -0.1,
					metadata: { resolver_country: "GB" },
					children: [],
				},
			]

			applyStreetCentroid(roots, `${place}, ${region}`, failLookup, ["gb"])
		}

		expect(called).toBe(false)
	})

	test("anchors on a contained dependent_locality extent when a point-only postcode falls outside it", () => {
		let captured: Parameters<StreetCentroidLookup["find"]>[0] | null = null

		const depBbox = { minLat: 13.038163, maxLat: 13.086582, minLon: 77.581181, maxLon: 77.613702 }

		const roots: AddressNode[] = [
			{
				tag: "dependent_locality",
				value: "Indra Nagar",
				start: 12,
				end: 23,
				confidence: 0.7,
				placeID: "wof:1813780451",
				lat: 17.16917,
				lon: 77.335551,
				metadata: { resolver_country: "IN" },
				children: [],
			},
			{
				tag: "dependent_locality",
				value: "Byatarayanapura",
				start: 25,
				end: 40,
				confidence: 0.8,
				placeID: "wof:85927611",
				lat: 13.066587,
				lon: 77.594952,
				metadata: { resolver_country: "IN", contained_by_parent: true, resolver_bbox: depBbox },
				children: [],
			},
			{
				tag: "postcode",
				value: "560092",
				start: 62,
				end: 68,
				confidence: 0.95,
				placeID: "wof:9500000114204",
				lat: 13.2257,
				lon: 77.575,
				metadata: {
					resolver_country: "IN",
					resolver_bbox: { minLat: 13.2257, maxLat: 13.2257, minLon: 77.575, maxLon: 77.575 },
				},
				children: [],
			},
			{ tag: "street", value: "Bellary Rd", start: 0, end: 10, confidence: 0.9, children: [] },
		]

		applyStreetCentroid(
			roots,
			"Bellary Rd, Indra Nagar, Byatarayanapura, Bengaluru, Karnataka 560092",
			() => ({
				find(query) {
					captured = query

					return { lat: 13.06541, lon: 77.59335, uncertaintyM: 1430, source: "openstreetmap:planet", release: "2026" }
				},
			}),
			["in"]
		)

		expect(captured).toMatchObject({
			near: { lat: 13.066587, lon: 77.594952 },
			extent: depBbox,
		})
	})

	test("keeps a point-only postcode anchor when it lies inside the dependent_locality extent", () => {
		const captured: Array<Parameters<StreetCentroidLookup["find"]>[0]> = []

		const depBbox = { minLat: 52.45, maxLat: 52.56, minLon: 13.15, maxLon: 13.28 }

		const roots: AddressNode[] = [
			{
				tag: "dependent_locality",
				value: "Spandau",
				start: 20,
				end: 27,
				confidence: 0.8,
				placeID: "wof:101909780",
				lat: 52.535,
				lon: 13.2,
				metadata: { resolver_country: "DE", contained_by_parent: true, resolver_bbox: depBbox },
				children: [],
			},
			{
				tag: "postcode",
				value: "13595",
				start: 14,
				end: 19,
				confidence: 0.95,
				placeID: "wof:421231251",
				lat: 52.5116,
				lon: 13.1962,
				metadata: { resolver_country: "DE" },
				children: [],
			},
			{ tag: "street", value: "Heerstraße", start: 0, end: 10, confidence: 0.9, children: [] },
		]

		applyStreetCentroid(
			roots,
			"Heerstraße, 13595 Spandau",
			() => ({
				find(query) {
					captured.push(query)

					return { lat: 52.5129, lon: 13.1973, uncertaintyM: 100, source: "openstreetmap:planet", release: "2026" }
				},
			}),
			["de"]
		)

		expect(captured[0]).toMatchObject({
			near: { lat: 52.5116, lon: 13.1962 },
		})

		expect(captured[0]?.extent).toBeUndefined()
	})

	test("retries numbered district localities with their base city in applyAddressPointStreetCentroid", async () => {
		const roots: AddressNode[] = [
			{ tag: "street", value: "Nýrská", start: 9, end: 15, confidence: 0.9, children: [] },
			{ tag: "locality", value: "Praha 5", start: 0, end: 7, confidence: 0.9, children: [] },
		]

		const queriedLocalities: Array<string | undefined> = []

		await applyAddressPointStreetCentroid(roots, {
			find: () => null,
			findStreetCentroid: async (query) => {
				queriedLocalities.push(query.locality)

				if (query.locality === "Praha") {
					return {
						lat: 49.977,
						lon: 14.333,
						uncertaintyM: 90,
						source: "overture:cz",
						release: "2026-11-18.0",
					}
				}

				return null
			},
		})

		expect(queriedLocalities).toEqual(["Praha 5", "Praha"])
		expect(roots[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test("probes an unresolved subregion span as a street candidate when no street node exists", () => {
		const roots: AddressNode[] = [
			{
				tag: "locality",
				value: "Berlin",
				start: 15,
				end: 21,
				confidence: 0.9,
				lat: 52.52,
				lon: 13.4,
				children: [],
				metadata: { resolver_country: "DE" },
			},
			{ tag: "subregion", value: "grolmanstraße", start: 0, end: 13, confidence: 0.7, children: [] },
		]

		applyStreetCentroid(
			roots,
			"grolmanstraße, berlin, germany",
			() => ({
				find: (q) =>
					q.street === "grolmanstraße"
						? { lat: 52.50393, lon: 13.32403, uncertaintyM: 120, source: "openstreetmap:planet", release: "2026-10-26" }
						: null,
			}),
			["de"]
		)

		const injected = roots.find((n) => n.tag === "street")

		expect(injected?.metadata?.["resolution_tier"]).toBe("street")
	})
})

describe("Italian comune/provincia and unresolved-locality street recovery (#3803)", () => {
	test("recovers street and slash house_number from an unresolved locality beside subregion and resolved province, probing the closer comune first", async () => {
		const raw = "Via Fratelli Rosselli 14/b, Colle di Val d'Elsa, Siena, Italy"

		const roots: AddressNode[] = [
			{
				tag: "country",
				value: "Italy",
				start: 56,
				end: 61,
				confidence: 0.99,
				placeID: "wof:85633253",
				children: [
					{
						tag: "subregion",
						value: "Colle di Val d'Elsa",
						start: 28,
						end: 47,
						confidence: 0.9,
						children: [
							{
								tag: "locality",
								value: "Via Fratelli Rosselli 14/b",
								start: 0,
								end: 26,
								confidence: 0.6,
								children: [],
							},
							{
								tag: "locality",
								value: "Siena",
								start: 49,
								end: 54,
								confidence: 0.5,
								placeID: "wof:101836949",
								lat: 43.3208,
								lon: 11.3242,
								children: [],
							},
						],
					},
				],
			},
		]

		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(roots, {
			find: (query) => {
				queries.push(query)

				if (
					query.street === "Via Fratelli Rosselli" &&
					query.number === "14/b" &&
					query.locality === "Colle di Val d'Elsa"
				) {
					return {
						lat: 43.41439,
						lon: 11.1309,
						source: "anncsu:it",
						release: "r",
						localityNorm: "colle di val delsa",
						postcode: null,
						matchedNumber: "14",
						numberMatch: "base",
					}
				}

				return null
			},
		})

		expect(queries).toHaveLength(1)

		expect(queries[0]).toMatchObject({
			street: "Via Fratelli Rosselli",
			number: "14/b",
			locality: "Colle di Val d'Elsa",
			localities: ["Colle di Val d'Elsa", "Siena"],
			bbox: null,
		})

		const street = streetOf(roots)
		const [hn] = collectNodes(roots, (n) => n.tag === "house_number")

		expect(street.value).toBe("Via Fratelli Rosselli")
		expect(raw.slice(street.start, street.end)).toBe("Via Fratelli Rosselli")
		expect(street.metadata?.["resolution_tier"]).toBe("address_point")
		expect(hn?.value).toBe("14/b")
		expect(raw.slice(hn!.start, hn!.end)).toBe("14/b")
		expect(hn?.metadata?.["resolution_tier"]).toBe("address_point")
	})

	test("does not rewrite a resolved locality or a bare unresolved locality without another place scope", async () => {
		const resolvedLocalityRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Via Roma 12",
				start: 0,
				end: 11,
				confidence: 0.8,
				placeID: "wof:12345",
				lat: 45,
				lon: 9,
				children: [],
			},
			{ tag: "subregion", value: "Govone", start: 13, end: 19, confidence: 0.8, children: [] },
		]

		const bareUnresolvedRoots: AddressNode[] = [
			{ tag: "locality", value: "Via Roma 12", start: 0, end: 11, confidence: 0.8, children: [] },
		]

		let calls = 0

		const lookup: AddressPointLookup = {
			find: () => {
				calls++

				return { lat: 45, lon: 9, source: "test", release: "r", localityNorm: "govone", postcode: null }
			},
		}

		await applyAddressPoint(resolvedLocalityRoots, lookup)
		await applyAddressPoint(bareUnresolvedRoots, lookup)

		expect(calls).toBe(0)
		expect(resolvedLocalityRoots[0]!.tag).toBe("locality")
		expect(bareUnresolvedRoots[0]!.tag).toBe("locality")
	})

	test("probes the explicitly parsed subregion before a region_city-promoted locality while preserving primary locality when not region_city", async () => {
		const promotedRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Pavia",
				start: 28,
				end: 33,
				confidence: 0.9,
				placeID: "wof:1",
				lat: 45.18,
				lon: 9.15,
				metadata: { region_city: true },
				children: [
					{
						tag: "subregion",
						value: "San Zenone al Po",
						start: 10,
						end: 26,
						confidence: 0.8,
						children: [
							{
								tag: "street",
								value: "Via Roma",
								start: 0,
								end: 8,
								confidence: 0.9,
								children: [{ tag: "house_number", value: "16", start: 9, end: 11, confidence: 0.9, children: [] }],
							},
						],
					},
				],
			},
		]

		const promotedQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(promotedRoots, {
			find: (query) => {
				promotedQueries.push(query)

				return {
					lat: 45.11,
					lon: 9.36,
					source: "anncsu:it",
					release: "r",
					localityNorm: "san zenone al po",
					postcode: null,
				}
			},
		})

		expect(promotedQueries[0]?.locality).toBe("San Zenone al Po")
		expect(promotedQueries[0]?.localities).toContain("Pavia")

		// Direct locality (not region_city) stays primary and is never overridden by subregion.
		const directRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Asti",
				start: 20,
				end: 24,
				confidence: 0.9,
				placeID: "wof:2",
				lat: 44.9,
				lon: 8.2,
				children: [
					{
						tag: "subregion",
						value: "Govone",
						start: 12,
						end: 18,
						confidence: 0.8,
						children: [
							{
								tag: "street",
								value: "Via Roma",
								start: 0,
								end: 8,
								confidence: 0.9,
								children: [{ tag: "house_number", value: "10", start: 9, end: 11, confidence: 0.9, children: [] }],
							},
						],
					},
				],
			},
		]

		const directQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(directRoots, {
			find: (query) => {
				directQueries.push(query)

				return { lat: 44.9, lon: 8.2, source: "anncsu:it", release: "r", localityNorm: "asti", postcode: null }
			},
		})

		expect(directQueries[0]?.locality).toBe("Asti")
	})

	test("recovers multi-word unresolved locality street centroids and skips single-word unknown towns in applyAddressPointStreetCentroid", async () => {
		const multiWordRoots: AddressNode[] = [
			{
				tag: "region",
				value: "Grosseto",
				start: 31,
				end: 39,
				confidence: 0.9,
				placeID: "wof:85685433",
				children: [
					{
						tag: "subregion",
						value: "Roccastrada",
						start: 18,
						end: 29,
						confidence: 0.8,
						children: [
							{ tag: "locality", value: "Via della Lastra", start: 0, end: 16, confidence: 0.6, children: [] },
						],
					},
				],
			},
		]

		await applyAddressPointStreetCentroid(multiWordRoots, {
			find: () => null,
			findStreetCentroid: (query) =>
				query.street === "Via della Lastra" && query.locality === "Roccastrada"
					? { lat: 43.0095, lon: 11.1666, uncertaintyM: 120, source: "anncsu:it", release: "r" }
					: null,
		})

		const promotedStreet = streetOf(multiWordRoots)
		expect(promotedStreet.value).toBe("Via della Lastra")
		expect(promotedStreet.metadata?.["resolution_tier"]).toBe("street")

		const singleWordRoots: AddressNode[] = [
			{ tag: "locality", value: "Nowhere", start: 0, end: 7, confidence: 0.6, children: [] },
			{ tag: "subregion", value: "Roccastrada", start: 9, end: 20, confidence: 0.8, children: [] },
		]

		let singleWordCalls = 0

		await applyAddressPointStreetCentroid(singleWordRoots, {
			find: () => null,
			findStreetCentroid: () => {
				singleWordCalls++

				return { lat: 43, lon: 11.1, uncertaintyM: 120, source: "anncsu:it", release: "r" }
			},
		})

		expect(singleWordCalls).toBe(0)
		expect(singleWordRoots[0]!.tag).toBe("locality")
	})

	test("appends joined dependent_locality + locality scope and retries adjacent trailing dependent_locality or unit into street within outer scope", async () => {
		// Case 1: compound `dependent_locality + locality` scope (`Bhara Kahu Islamabad`).
		const rawCompound = "3 ST NO. 40G Bhara Kahu Islamabad"

		const compoundTree = buildAddressTree(rawCompound, [
			tok("3", 0, 1, "B-house_number"),
			tok("ST", 2, 4, "B-street"),
			tok("NO.", 5, 8, "I-street"),
			tok("40G", 9, 12, "I-street"),
			tok("Bhara", 13, 18, "B-dependent_locality"),
			tok("Kahu", 19, 23, "I-dependent_locality"),
			tok("Islamabad", 24, 33, "B-locality"),
		])

		const compoundQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(compoundTree.roots, {
			find: (query) => {
				compoundQueries.push(query)

				return query.localities?.includes("Bhara Kahu Islamabad")
					? { lat: 33.7465, lon: 73.1866, source: "osm:pk", release: "r", localityNorm: null, postcode: null }
					: null
			},
		})

		expect(compoundQueries[0]?.localities).toEqual(["Bhara Kahu", "Islamabad", "Bhara Kahu Islamabad"])
		expect(streetOf(compoundTree.roots).metadata?.["resolution_tier"]).toBe("address_point")

		// Case 2: adjacent trailing `dependent_locality` absorbed into street strictly inside outer scope (`bbox: null`).
		const rawTail = "207 Street 5 Sector U Phase 2, Lahore"

		const tailTree = buildAddressTree(rawTail, [
			tok("207", 0, 3, "B-house_number"),
			tok("Street", 4, 10, "B-street"),
			tok("5", 11, 12, "I-street"),
			tok("Sector", 13, 19, "B-dependent_locality"),
			tok("U", 20, 21, "I-dependent_locality"),
			tok("Phase", 22, 27, "I-dependent_locality"),
			tok("2", 28, 29, "I-dependent_locality"),
			tok("Lahore", 31, 37, "B-locality"),
		])

		const [lahore] = collectNodes(tailTree.roots, (n) => n.tag === "locality")

		lahore!.placeID = "wof:421204525"
		lahore!.lat = 31.5297
		lahore!.lon = 74.3473

		const tailQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(tailTree.roots, {
			find: (query) => {
				tailQueries.push(query)

				if (query.street === "Street 5 Sector U Phase 2" && query.number === "207" && query.bbox === null) {
					return { lat: 31.464, lon: 74.415, source: "osm:pk", release: "r", localityNorm: null, postcode: null }
				}

				return null
			},
		})

		expect(tailQueries).toHaveLength(2)

		expect(tailQueries[1]).toMatchObject({
			street: "Street 5 Sector U Phase 2",
			number: "207",
			locality: "Lahore",
			localities: ["Lahore"],
			placeIDs: [421_204_525],
			bbox: null,
		})

		expect(streetOf(tailTree.roots).metadata?.["resolution_tier"]).toBe("address_point")

		// Case 3: adjacent trailing `unit` absorbed into street when postcode/locality scope remains.
		const rawUnit = "126v St 3 Sec V Ph 2, Lahore 54792"

		const unitTree = buildAddressTree(rawUnit, [
			tok("126v", 0, 4, "B-house_number"),
			tok("St", 5, 7, "B-street"),
			tok("3", 8, 9, "I-street"),
			tok("Sec", 10, 13, "I-street"),
			tok("V", 14, 15, "I-street"),
			tok("Ph", 16, 18, "B-unit"),
			tok("2", 19, 20, "I-unit"),
			tok("Lahore", 22, 28, "B-locality"),
			tok("54792", 29, 34, "B-postcode"),
		])

		const unitQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(unitTree.roots, {
			find: (query) => {
				unitQueries.push(query)

				if (
					query.street === "St 3 Sec V Ph 2" &&
					query.postcode === "54792" &&
					query.unit == null &&
					query.bbox === null
				) {
					return { lat: 31.47, lon: 74.41, source: "osm:pk", release: "r", localityNorm: null, postcode: "54792" }
				}

				return null
			},
		})

		expect(unitQueries).toHaveLength(2)
		expect(streetOf(unitTree.roots).metadata?.["resolution_tier"]).toBe("address_point")
	})

	test("forwards matched_status and current_street onto address_point metadata when a historical alias matches", async () => {
		const tree = hoodTree({ postcode: true })

		await applyAddressPoint(tree.roots, {
			find: () => ({
				lat: 48.861,
				lon: 2.34,
				source: "ban:fr",
				release: "2026-12-10",
				localityNorm: "paris",
				postcode: "75001",
				matchedStreet: "avenue de la liberte",
				streetMatch: "canonical-alias",
				matchedStatus: "historical",
				currentStreet: "Avenue de la Liberté",
			}),
		})

		expect(streetOf(tree.roots).metadata?.["address_point"]).toMatchObject({
			matched_status: "historical",
			current_street: "Avenue de la Liberté",
		})
	})
})

describe("placement, opt-in positions, and source_snapshot_date forwarding", () => {
	test("forwards placement, source_snapshot_date, positionPreference, and opt-in positions on applyAddressPoint", async () => {
		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		const lookup: AddressPointLookup = {
			find: (query) => {
				queries.push(query)

				return {
					lat: 40.7521,
					lon: -73.9162,
					source: "usgov-nad",
					release: "2026-12-01",
					sourceSnapshotDate: "2026-11-15",
					placement: "entrance",
					rawPlacement: "Building Entrance",
					localityNorm: "hood",
					postcode: "11101",
					candidates: [
						{
							lat: 40.7521,
							lon: -73.9162,
							source: "usgov-nad",
							authority: "nyc.gov",
							unit: null,
							placement: "Building Entrance",
							placementClass: "entrance",
							distanceM: 12.4,
							chosen: true,
						},
						{
							lat: 40.7523,
							lon: -73.9164,
							source: "overture:NAD",
							authority: null,
							unit: null,
							placement: "Structure - Rooftop",
							placementClass: "rooftop",
							distanceM: 18.1,
							chosen: false,
						},
					],
				}
			},
		}

		// Default call forwards placement and source_snapshot_date, and omits positions.
		const defaultTree = hoodTree({ postcode: true })
		await applyAddressPoint(defaultTree.roots, lookup)

		const defaultMeta = streetOf(defaultTree.roots).metadata?.["address_point"] as Record<string, unknown>

		expect(defaultMeta["placement"]).toBe("entrance")
		expect(defaultMeta["source_snapshot_date"]).toBe("2026-11-15")
		expect(defaultMeta["positions"]).toBeUndefined()
		expect(queries[0]?.positionPreference).toBeUndefined()
		expect(queries[0]?.includePositions).toBeUndefined()

		// Opt-in call forwards positionPreference and includePositions and attaches typed positions.
		const optInTree = hoodTree({ postcode: true })

		await applyAddressPoint(optInTree.roots, lookup, undefined, {
			positionPreference: "entrance",
			includePositions: true,
		})

		const optInMeta = streetOf(optInTree.roots).metadata?.["address_point"] as Record<string, unknown>

		expect(queries[1]?.positionPreference).toBe("entrance")
		expect(queries[1]?.includePositions).toBe(true)

		expect(optInMeta["positions"]).toEqual([
			{
				lat: 40.7521,
				lon: -73.9162,
				placement: "entrance",
				rawPlacement: "Building Entrance",
				source: "usgov-nad",
				authority: "nyc.gov",
				unit: null,
				distanceM: 12.4,
				chosen: true,
			},
			{
				lat: 40.7523,
				lon: -73.9164,
				placement: "rooftop",
				rawPlacement: "Structure - Rooftop",
				source: "overture:NAD",
				authority: null,
				unit: null,
				distanceM: 18.1,
				chosen: false,
			},
		])
	})

	test("omits placement and source_snapshot_date when unrecorded on address, interpolation, and street hits", async () => {
		const bareTree = hoodTree({ postcode: true })

		await applyAddressPoint(
			bareTree.roots,
			{
				find: () => ({
					lat: 40.752,
					lon: -73.916,
					source: "legacy",
					release: "r1",
					localityNorm: null,
					postcode: null,
				}),
			},
			undefined,
			{ includePositions: true }
		)

		const apMeta = streetOf(bareTree.roots).metadata?.["address_point"] as Record<string, unknown>

		expect(apMeta["placement"]).toBeUndefined()
		expect(apMeta["source_snapshot_date"]).toBeUndefined()

		expect(apMeta["positions"]).toEqual([
			{
				lat: 40.752,
				lon: -73.916,
				placement: null,
				rawPlacement: null,
				source: "legacy",
				authority: null,
				unit: null,
				distanceM: null,
				chosen: true,
			},
		])

		const interpTree = hoodTree({ postcode: true })

		applyInterpolation(interpTree.roots, {
			radiusCalibration: null,
			find: () => ({
				...INSIDE,
				interpolated: true,
				method: "tiger_range",
				parityMatched: true,
				bracket: null,
				uncertaintyM: 80,
				source: "usgov-tiger",
				release: "2023",
				sourceSnapshotDate: "2023-09-01",
			}),
		})

		const interpMeta = streetOf(interpTree.roots).metadata?.["interpolated_point"] as Record<string, unknown>

		expect(interpMeta["source_snapshot_date"]).toBe("2023-09-01")

		const streetTree = hoodTree({ postcode: true })

		applyStreetCentroid(
			streetTree.roots,
			streetTree.raw,
			() => ({
				find: () => ({
					...INSIDE,
					uncertaintyM: 120,
					source: "usgov-tiger",
					release: "2026-12-10",
					sourceSnapshotDate: "2023-09-01",
				}),
			}),
			["us"]
		)

		const streetMeta = streetOf(streetTree.roots).metadata?.["street_centroid"] as Record<string, unknown>

		expect(streetMeta["source_snapshot_date"]).toBe("2023-09-01")
	})

	test("recovers exact address points and street centroids when a trailing city name is glued to the street under a postcode", async () => {
		// Exact 4-way join: (postcode, locality, street, number).
		const pantinRoots: AddressNode[] = [
			{
				tag: "street",
				value: "du Général Leclerc Pantin",
				start: 11,
				end: 36,
				confidence: 0.85,
				children: [
					{ tag: "house_number", value: "100", start: 0, end: 3, confidence: 0.96, children: [] },
					{ tag: "street_prefix", value: "Avenue", start: 4, end: 10, confidence: 0.74, children: [] },
				],
			},
			{ tag: "postcode", value: "93500", start: 37, end: 42, confidence: 0.96, children: [] },
		]

		await applyAddressPoint(pantinRoots, {
			find: (q) =>
				q.postcode === "93500" &&
				q.locality === "Pantin" &&
				q.street === "Avenue du Général Leclerc" &&
				q.number === "100"
					? {
							lat: 48.89735,
							lon: 2.40484,
							source: "ban:fr",
							release: "2026-10",
							localityNorm: "pantin",
							postcode: "93500",
						}
					: null,
		})

		expect(pantinRoots[0]!.metadata?.["resolution_tier"]).toBe("address_point")

		// Merged commune fallback: `Machecoul` matches `localityNorm: "machecoul saint meme"`.
		const machecoulRoots: AddressNode[] = [
			{
				tag: "street",
				value: "des Halles Machecoul",
				start: 9,
				end: 29,
				confidence: 0.85,
				children: [
					{ tag: "house_number", value: "14", start: 0, end: 2, confidence: 0.96, children: [] },
					{ tag: "street_prefix", value: "Place", start: 3, end: 8, confidence: 0.74, children: [] },
				],
			},
			{ tag: "postcode", value: "44270", start: 30, end: 35, confidence: 0.96, children: [] },
		]

		await applyAddressPoint(machecoulRoots, {
			find: (q) =>
				q.postcode === "44270" && q.locality == null && q.street === "Place des Halles" && q.number === "14"
					? {
							lat: 46.99238,
							lon: -1.81907,
							source: "ban:fr",
							release: "2026-10",
							localityNorm: "machecoul saint meme",
							postcode: "44270",
						}
					: null,
		})

		expect(machecoulRoots[0]!.metadata?.["resolution_tier"]).toBe("address_point")

		// Directional suffix `Sud` must never be stripped even if the shorter street exists under the postcode.
		const directionalRoots: AddressNode[] = [
			{
				tag: "street",
				value: "du Général Leclerc Sud",
				start: 11,
				end: 33,
				confidence: 0.85,
				children: [
					{ tag: "house_number", value: "100", start: 0, end: 3, confidence: 0.96, children: [] },
					{ tag: "street_prefix", value: "Avenue", start: 4, end: 10, confidence: 0.74, children: [] },
				],
			},
			{ tag: "postcode", value: "93500", start: 34, end: 39, confidence: 0.96, children: [] },
		]

		await applyAddressPoint(directionalRoots, {
			find: (q) =>
				q.postcode === "93500" && q.street === "Avenue du Général Leclerc" && q.number === "100"
					? {
							lat: 48.89735,
							lon: 2.40484,
							source: "ban:fr",
							release: "2026-10",
							localityNorm: "pantin",
							postcode: "93500",
						}
					: null,
		})

		expect(directionalRoots[0]!.metadata?.["resolution_tier"]).toBeUndefined()

		// Street centroid recovery for unnumbered `Boulevard Vauban Lille 59000`.
		const lilleRoots: AddressNode[] = [
			{
				tag: "street",
				value: "Vauban Lille",
				start: 10,
				end: 22,
				confidence: 0.85,
				children: [{ tag: "street_prefix", value: "Boulevard", start: 0, end: 9, confidence: 0.8, children: [] }],
			},
			{ tag: "postcode", value: "59000", start: 23, end: 28, confidence: 0.96, children: [] },
		]

		await applyAddressPointStreetCentroid(lilleRoots, {
			find: () => null,
			findStreetCentroid: (q) =>
				q.postcode === "59000" && q.locality === "Lille" && q.street === "Boulevard Vauban"
					? { lat: 50.6301, lon: 3.044, uncertaintyM: 120, source: "ban:fr", release: "2026-10" }
					: null,
		})

		expect(lilleRoots[0]!.metadata?.["resolution_tier"]).toBe("street")
	})

	test("passes resolved canonical locality name alongside written alias in localities", async () => {
		const seenLocalities: Array<readonly string[] | undefined> = []

		const nycRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "nyc",
				start: 13,
				end: 16,
				confidence: 0.99,
				placeID: "wof:85977539",
				lat: 40.68295,
				lon: -73.9708,
				metadata: { resolver_country: "US", resolver_name: "New York" },
				children: [
					{
						tag: "street",
						value: "5th",
						start: 4,
						end: 7,
						confidence: 0.99,
						children: [
							{ tag: "house_number", value: "350", start: 0, end: 3, confidence: 0.99, children: [] },
							{ tag: "street_suffix", value: "ave", start: 8, end: 11, confidence: 0.99, children: [] },
						],
					},
				],
			},
		]

		await applyAddressPoint(nycRoots, {
			find: (q) => {
				seenLocalities.push(q.localities)

				return q.localities?.includes("New York")
					? {
							lat: 40.7483768,
							lon: -73.984854,
							source: "usgov-nad",
							release: "2026-11-21",
							localityNorm: "new york",
							postcode: "10001",
						}
					: null
			},
		})

		expect(seenLocalities[0]).toEqual(["nyc", "New York"])
		expect(streetOf(nycRoots).metadata?.["resolution_tier"]).toBe("address_point")
	})

	test("falls back spatial bbox and extent to a resolved dependent_locality when locality is unresolved or absent", async () => {
		const wardBounds = { minLat: 20.8, maxLat: 20.86, minLon: 106.68, maxLon: 106.76 }
		let capturedQuery: Parameters<AddressPointLookup["find"]>[0] | null = null

		const roots: AddressNode[] = [
			{
				tag: "street",
				value: "Cát Bi",
				start: 4,
				end: 10,
				confidence: 0.9,
				children: [{ tag: "house_number", value: "309", start: 0, end: 3, confidence: 0.95, children: [] }],
			},
			{
				tag: "dependent_locality",
				value: "Phường Hải An",
				start: 12,
				end: 25,
				confidence: 0.9,
				lat: 20.83,
				lon: 106.72,
				placeID: "wof:123456",
				metadata: { resolver_bbox: wardBounds },
				children: [],
			},
			{
				tag: "locality",
				value: "Thành phố Hải Phòng",
				start: 27,
				end: 46,
				confidence: 0.9,
				children: [],
			},
		]

		await applyAddressPoint(roots, {
			find: (q) => {
				capturedQuery = q

				return {
					lat: 20.829,
					lon: 106.715,
					source: "osm:vn",
					release: "2026-12",
					localityNorm: null,
					postcode: null,
				}
			},
		})

		expect(capturedQuery).not.toBeNull()
		expect(capturedQuery!.extent).toEqual(wardBounds)
		expect(capturedQuery!.bbox).toEqual(wardBounds)
		expect(capturedQuery!.near).toEqual({ lat: 20.83, lon: 106.72 })
	})

	test("retries address-point lookup after stripping a comma-separated secondary unit from house_number or street", async () => {
		const mxQueries: Array<{ street: string; number: string; unit?: string }> = []

		const mxRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Gomez Palacio",
				start: 27,
				end: 40,
				confidence: 0.99,
				children: [
					{
						tag: "street",
						value: "Calle 21",
						start: 0,
						end: 8,
						confidence: 0.99,
						children: [
							{ tag: "house_number", value: "539, Piso 3B", start: 9, end: 21, confidence: 0.95, children: [] },
						],
					},
					{ tag: "postcode", value: "35010", start: 22, end: 27, confidence: 0.99, children: [] },
				],
			},
		]

		await applyAddressPoint(mxRoots, {
			find: (q) => {
				mxQueries.push({ street: q.street, number: q.number, ...(q.unit ? { unit: q.unit } : {}) })

				return q.street === "Calle 21" && q.number === "539"
					? {
							lat: 25.584,
							lon: -103.488,
							source: "inegi:mx",
							release: "2026-10",
							localityNorm: "gomez palacio",
							postcode: "35010",
						}
					: null
			},
		})

		expect(mxQueries).toEqual([
			{ street: "Calle 21", number: "539, Piso 3B" },
			{ street: "Calle 21", number: "539", unit: "Piso 3B" },
		])

		expect(streetOf(mxRoots).metadata?.["resolution_tier"]).toBe("address_point")

		const frQueries: Array<{ street: string; number: string; unit?: string }> = []

		const frRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Gramat",
				start: 51,
				end: 57,
				confidence: 0.99,
				children: [
					{
						tag: "street",
						value: "Avenue du 11 Novembre 1918, Bât B App 4",
						start: 3,
						end: 42,
						confidence: 0.99,
						children: [{ tag: "house_number", value: "12", start: 0, end: 2, confidence: 0.99, children: [] }],
					},
					{ tag: "postcode", value: "46500", start: 44, end: 49, confidence: 0.99, children: [] },
				],
			},
		]

		await applyAddressPoint(frRoots, {
			find: (q) => {
				frQueries.push({ street: q.street, number: q.number, ...(q.unit ? { unit: q.unit } : {}) })

				return q.street === "Avenue du 11 Novembre 1918" && q.number === "12"
					? {
							lat: 44.781,
							lon: 1.725,
							source: "ban:fr",
							release: "2026-10",
							localityNorm: "gramat",
							postcode: "46500",
						}
					: null
			},
		})

		expect(frQueries).toEqual([
			{ street: "Avenue du 11 Novembre 1918, Bât B App 4", number: "12" },
			{ street: "Avenue du 11 Novembre 1918", number: "12", unit: "Bât B App 4" },
		])

		expect(streetOf(frRoots).metadata?.["resolution_tier"]).toBe("address_point")
	})

	test("inherits co-located polygon twin placeIDs and extent for point-only localities in applyStreetCentroid", () => {
		const kharkivBox = { minLat: 49.888, maxLat: 50.096, minLon: 36.13, maxLon: 36.4 }
		const seenQueries: Array<{ places?: readonly number[]; extent?: unknown }> = []

		const roots: AddressNode[] = [
			{
				tag: "locality",
				value: "Kharkiv",
				start: 19,
				end: 26,
				confidence: 0.99,
				placeID: "wof:1125888989",
				lat: 49.98081,
				lon: 36.25272,
				metadata: { resolver_country: "UA" },
				alternatives: [
					{
						id: 101_752_963,
						name: "Харків",
						placetype: "locality",
						country: "UA",
						lat: 49.98081,
						lon: 36.25272,
						bbox: kharkivBox,
						score: 0.95,
						exactMatch: true,
						population: 1_430_885,
						importance: null,
						ancestors: [],
					},
				],
				children: [{ tag: "street", value: "проспект Слави", start: 0, end: 14, confidence: 0.99, children: [] }],
			},
		]

		applyStreetCentroid(
			roots,
			"проспект Слави, 3, Kharkiv, Ukraine",
			() => ({
				find: (q) => {
					seenQueries.push({ places: q.places, extent: q.extent })

					return q.places?.includes(101_752_963)
						? { lat: 49.9837, lon: 36.1568, uncertaintyM: 120, source: "osm:planet", release: "2026-10-26" }
						: null
				},
			}),
			["ua"]
		)

		expect(seenQueries[0]?.places).toEqual([1_125_888_989, 101_752_963])
		expect(seenQueries[0]?.extent).toEqual(kharkivBox)
		expect(streetOf(roots).metadata?.["resolution_tier"]).toBe("street")
	})

	test("passes the locality's WOF county ancestor as fallback subregion in applyAddressPoint without altering locality", async () => {
		const tree = hoodTree()
		const seenQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		await applyAddressPoint(
			tree.roots,
			{
				find(query) {
					seenQueries.push(query)

					return {
						lat: 40.752,
						lon: -73.916,
						source: "test",
						release: "r",
						localityNorm: "neighbor",
						postcode: "11102",
						neighborSuburb: true,
						neighborSuburbDistanceKm: 1.8,
					}
				},
			},
			ancestorsOf
		)

		expect(seenQueries[0]?.locality).toBe("Hood")
		expect(seenQueries[0]?.subregion).toBe("County")

		const street = streetOf(tree.roots)
		expect(street.metadata?.["resolution_tier"]).toBe("address_point")

		expect(street.metadata?.["address_point"]).toMatchObject({
			neighbor_suburb: true,
			neighbor_suburb_distance_km: 1.8,
		})
	})
})
