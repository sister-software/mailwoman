// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The register row behind a coordinate reaches the geocode result under its own stamp. The street
 *   tier writes the row's `source` onto the street node, and the extractor copies that value into
 *   `coordinate_source` unchanged, so an OpenStreetMap row keeps `openstreetmap:<cc>` and no other row
 *   gains it.
 */

import { GeocodeResultSchema, isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import {
	type AddressPointHit,
	type AddressPointLookup,
	EMPTY_PLACE_FIELDS,
	type InterpolatedPointHit,
	type InterpolationLookup,
	type ResolvedPlace,
} from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createWOFResolver } from "@mailwoman/resolver"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { decorateNode } from "@mailwoman/resolver/decorate-node"
import { applyExtentAdminWinner } from "@mailwoman/resolver/extent-winner"
import { applyAddressPoint, applyInterpolation } from "@mailwoman/resolver/street/tier"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { geocodeAddress } from "#geocode/core"
import { extractGeocodeResult } from "#geocode/result"

const INPUT = "620B Pollen Street, Thames"

function addressTree(): AddressTree {
	const houseNumber: AddressNode = { tag: "house_number", value: "620B", start: 0, end: 4, confidence: 1, children: [] }

	return {
		raw: INPUT,
		roots: [
			{ tag: "street", value: "Pollen Street", start: 5, end: 18, confidence: 1, children: [houseNumber] },
			{
				tag: "locality",
				value: "Thames",
				start: 20,
				end: 26,
				confidence: 1,
				children: [],
				lat: -37.1368,
				lon: 175.6056,
			},
		],
	}
}

function lookupAnswering(hit: AddressPointHit): AddressPointLookup {
	return { find: () => hit }
}

async function geocodeThrough(hit: AddressPointHit | null): Promise<ReturnType<typeof extractGeocodeResult>> {
	const tree = addressTree()

	if (hit) {
		await applyAddressPoint(tree.roots, lookupAnswering(hit))
	}

	return extractGeocodeResult(INPUT, tree)
}

const ROW = { lat: -37.137364, lon: 175.541779, localityNorm: null, postcode: null }

describe("the admin ladder and a contained dependent locality (#2804)", () => {
	const DISTRICT = "Didsbury, Manchester"

	function districtTree(stamp: Record<string, unknown> | undefined): AddressTree {
		return {
			raw: DISTRICT,
			roots: [
				{
					tag: "locality",
					value: "Manchester",
					start: 10,
					end: 20,
					confidence: 1,
					children: [
						{
							tag: "dependent_locality",
							value: "Didsbury",
							start: 0,
							end: 8,
							confidence: 1,
							children: [],
							lat: 53.4166,
							lon: -2.2311,
							...(stamp ? { metadata: stamp } : {}),
						},
					],
					lat: 53.4794,
					lon: -2.2453,
				},
			],
		}
	}

	it("answers the dependent locality's point when the resolver stamped it as contained", () => {
		const result = extractGeocodeResult(DISTRICT, districtTree({ contained_by_parent: true }))

		expect(result.lat).toBeCloseTo(53.4166, 4)
		expect(result.lon).toBeCloseTo(-2.2311, 4)
		expect(result.resolution_tier).toBe("admin")
	})

	it("answers the locality's point without the stamp, as the ladder orders today", () => {
		const result = extractGeocodeResult(DISTRICT, districtTree(undefined))

		expect(result.lat).toBeCloseTo(53.4794, 4)
		expect(result.lon).toBeCloseTo(-2.2453, 4)
	})
})

describe("two localities in one tree (#3057)", () => {
	const OXNARD = "Federal Building Oxnard Post Office, Oxnard, CA"

	function twoLocalities(): AddressTree {
		// The parse tags the venue's first word as a locality beside the town written as its own segment.
		return {
			raw: OXNARD,
			roots: [
				{ tag: "locality", value: "Federal", start: 0, end: 7, confidence: 0.6, children: [], lat: 36.4, lon: -119.8 },
				{ tag: "venue", value: "Building Oxnard Post Office", start: 8, end: 35, confidence: 0.8, children: [] },
				{
					tag: "locality",
					value: "Oxnard",
					start: 37,
					end: 43,
					confidence: 0.9,
					children: [],
					lat: 34.1975,
					lon: -119.1771,
				},
				{ tag: "region", value: "CA", start: 45, end: 47, confidence: 0.9, children: [], lat: 37.2, lon: -119.4 },
			],
		}
	}

	it("answers the locality written as a whole comma segment", () => {
		const result = extractGeocodeResult(OXNARD, twoLocalities())

		expect(result.lat).toBeCloseTo(34.1975, 4)
		expect(result.lon).toBeCloseTo(-119.1771, 4)
		expect(result.locality).toBe("Oxnard")
	})

	it("keeps the first locality when no venue shares its segment", () => {
		// The parse tags the state as a locality.
		// That locality resolves to a namesake in another state.
		const input = "Avenida Country Club, Barcelona 6001, Anzoátegui, Venezuela"

		const tree: AddressTree = {
			raw: input,
			roots: [
				{
					tag: "locality",
					value: "Barcelona",
					start: 22,
					end: 31,
					confidence: 0.9,
					children: [],
					lat: 10.133,
					lon: -64.692,
				},
				{
					tag: "locality",
					value: "Anzoátegui",
					start: 38,
					end: 48,
					confidence: 0.6,
					children: [],
					lat: 9.603,
					lon: -69.898,
				},
			],
		}

		const result = extractGeocodeResult(input, tree)

		expect(result.lat).toBeCloseTo(10.133, 3)
		expect(result.locality).toBe("Barcelona")
	})

	it("promotes a containing parent locality ahead of a contained suburb locality", () => {
		const input = "BLOCK B, SAM LEVY OFFICE PARK, PIERS ROAD, BORROWDALE, HARARE, Zimbabwe"

		const tree: AddressTree = {
			raw: input,
			roots: [
				{
					tag: "country",
					value: "Zimbabwe",
					start: 63,
					end: 71,
					confidence: 1,
					placeID: "wof:85632243",
					lat: -18.9195,
					lon: 29.9466,
					children: [
						{
							tag: "locality",
							value: "BORROWDALE",
							start: 43,
							end: 53,
							confidence: 0.9,
							placeID: "geonames:9000000894873",
							lat: -17.75667,
							lon: 31.10361,
							children: [],
						},
						{
							tag: "locality",
							value: "HARARE",
							start: 55,
							end: 61,
							confidence: 0.9,
							placeID: "wof:421201479",
							lat: -17.82772,
							lon: 31.05337,
							metadata: {
								resolver_name: "Harare",
								resolver_bbox: { minLat: -18.050072, maxLat: -17.665572, minLon: 30.878537, maxLon: 31.220937 },
							},
							children: [],
						},
					],
				},
			],
		}

		const result = extractGeocodeResult(input, tree)

		expect(result.locality).toBe("HARARE")
		expect(result.lat).toBeCloseTo(-17.82772, 4)
		expect(result.lon).toBeCloseTo(31.05337, 4)
	})

	it("promotes a postcode-consistent locality ahead of a postcode-mismatched earlier locality", () => {
		const input = "La Rambla, 51-59 Barcelona  08002 Spain"

		const tree: AddressTree = {
			raw: input,
			roots: [
				{
					tag: "country",
					value: "Spain",
					start: 34,
					end: 39,
					confidence: 1,
					placeID: "wof:85633129",
					lat: 40.0912,
					lon: -3.4591,
					children: [
						{
							tag: "locality",
							value: "La Rambla",
							start: 0,
							end: 9,
							confidence: 0.8,
							placeID: "wof:404333767",
							lat: 37.63851,
							lon: -4.771033,
							metadata: {
								resolver_name: "La Rambla",
								postcode_city_mismatch: true,
								postcode_move_refused_km: 726.58,
							},
							children: [],
						},
						{
							tag: "locality",
							value: "Barcelona",
							start: 17,
							end: 26,
							confidence: 0.9,
							placeID: "wof:101748323",
							lat: 41.403614,
							lon: 2.153082,
							metadata: {
								resolver_name: "Barcelona",
								resolver_bbox: { minLat: 41.3171, maxLat: 41.4683, minLon: 2.0523, maxLon: 2.2296 },
							},
							children: [
								{
									tag: "postcode",
									value: "08002",
									start: 28,
									end: 33,
									confidence: 0.9,
									placeID: "wof:554830185",
									lat: 41.3823,
									lon: 2.176,
									children: [],
								},
							],
						},
					],
				},
			],
		}

		const result = extractGeocodeResult(input, tree)

		expect(result.locality).toBe("Barcelona")
		expect(result.lat).toBeCloseTo(41.4036, 3)
		expect(result.lon).toBeCloseTo(2.1531, 3)
	})
})

describe("candidate scores", () => {
	const SPRINGFIELD = "Springfield"

	function springfieldTree(winnerMetadata: Record<string, unknown>): AddressTree {
		return {
			raw: SPRINGFIELD,
			roots: [
				{
					tag: "locality",
					value: SPRINGFIELD,
					start: 0,
					end: 11,
					confidence: 1,
					children: [],
					lat: 39.7817,
					lon: -89.6501,
					placeID: "wof:85940429",
					metadata: { resolver_name: "Springfield", resolver_country: "us", ...winnerMetadata },
					alternatives: [
						{
							name: "Springfield",
							placetype: "locality",
							lat: 42.1015,
							lon: -72.5898,
							country: "US",
							id: 85_950_361,
							score: 5.1,
						},
						{ name: "Springfield", placetype: "locality", lat: 37.2153, lon: -93.2982, country: "US", id: 85_948_219 },
					],
				} as AddressNode,
			],
		}
	}

	it("reads the winner's resolver score and each runner-up's own score", () => {
		const { candidates } = extractGeocodeResult(SPRINGFIELD, springfieldTree({ resolver_score: 6.3 }))

		expect(candidates.map((candidate) => [candidate.placeID, candidate.score])).toEqual([
			["wof:85940429", 6.3],
			["wof:85950361", 5.1],
			["wof:85948219", null],
		])
	})

	it("answers null for a winner whose resolver recorded no score", () => {
		const { candidates } = extractGeocodeResult(SPRINGFIELD, springfieldTree({}))

		expect(candidates[0]?.score).toBeNull()
	})

	it("reports a score ranked from an unrecorded population as null with the reason", () => {
		const { candidates } = extractGeocodeResult(
			SPRINGFIELD,
			springfieldTree({ resolver_score: 0, resolver_score_unmeasured: "population_unrecorded" })
		)

		expect(candidates[0]).toMatchObject({ score: null, scoreUnmeasured: "population_unrecorded" })
		expect(candidates[1]).toMatchObject({ score: 5.1 })
		expect(candidates[1]).not.toHaveProperty("scoreUnmeasured")
	})

	it("states an alias win on the winner and leaves a primary-name win without the field", () => {
		const alias = extractGeocodeResult(SPRINGFIELD, springfieldTree({ resolver_matched_alias: true }))
		const primary = extractGeocodeResult(SPRINGFIELD, springfieldTree({}))

		expect(alias.candidates[0]?.matchedAlias).toBe(true)
		expect(primary.candidates[0]).not.toHaveProperty("matchedAlias")
	})
})

describe("candidates across spans and re-picks", () => {
	const CAMDEN_NJ = "Camden, New Jersey"

	const camden = (id: number, placetype: string, lat: number, lon: number): ResolvedPlace => ({
		...EMPTY_PLACE_FIELDS,
		id,
		name: "Camden",
		placetype,
		country: "US",
		lat,
		lon,
		score: 4.85,
	})

	function tree(): AddressTree {
		const locality: AddressNode = { tag: "locality", value: "Camden", start: 0, end: 6, confidence: 1, children: [] }
		const region: AddressNode = { tag: "region", value: "New Jersey", start: 8, end: 18, confidence: 1, children: [] }

		// The walk's pick, with a localadmin runner-up at the same coordinate.
		decorateNode(locality, camden(85_921_237, "locality", 33.567931, -92.839659), [
			camden(404_477_989, "localadmin", 39.936906, -75.11261),
		])

		// A later pass replaces the pick.
		decorateNode(locality, camden(85_975_673, "locality", 39.936906, -75.11261), [])

		decorateNode(
			region,
			{ ...camden(85_688_747, "region", 40.1, -74.6), name: "New Jersey" },
			[],
			[{ ...camden(1_108_804_011, "county", 40.5, -74.3), name: "New Jersey County" }]
		)

		return { raw: CAMDEN_NJ, roots: [locality, region] }
	}

	it("lists the replaced pick, a same-coordinate runner-up, and another span's probe loser under their own spans", () => {
		const { candidates } = extractGeocodeResult(CAMDEN_NJ, tree())

		expect(candidates.map((c) => [c.tag, c.value, c.placetype, c.placeID])).toEqual([
			["locality", "Camden", "locality", "wof:85975673"],
			["locality", "Camden", "locality", "wof:85921237"],
			["locality", "Camden", "localadmin", "wof:404477989"],
			["region", "New Jersey", "county", "wof:1108804011"],
		])
	})

	it("prefers the finest resolved admin node over an earlier country node on address_point hits", () => {
		const raw = "United States, 15860 NE One Microsoft Way, Redmond, WA 98052"

		const country: AddressNode = {
			tag: "country",
			value: "United States",
			start: 0,
			end: 13,
			confidence: 0.99,
			children: [],
		}

		const street: AddressNode = {
			tag: "street",
			value: "NE One Microsoft Way",
			start: 21,
			end: 41,
			confidence: 0.99,
			children: [{ tag: "house_number", value: "15860", start: 15, end: 20, confidence: 0.99, children: [] }],
			metadata: {
				resolution_tier: "address_point",
				address_point: {
					lat: 47.640115,
					lon: -122.128886,
					source: "usgov-nad",
					release: "2026-12-21",
				},
			},
		}

		const locality: AddressNode = {
			tag: "locality",
			value: "Redmond",
			start: 43,
			end: 50,
			confidence: 0.99,
			children: [],
		}

		const region: AddressNode = {
			tag: "region",
			value: "WA",
			start: 52,
			end: 54,
			confidence: 0.99,
			children: [],
		}

		decorateNode(country, { ...camden(85_633_793, "country", 39.8, -98.5), name: "United States", score: 8.5 }, [])

		decorateNode(region, { ...camden(85_688_623, "region", 47.4, -120.5), name: "Washington", score: 6.8 }, [])
		decorateNode(locality, { ...camden(101_729_803, "locality", 47.674, -122.1215), name: "Redmond", score: 4.9 }, [])

		const result = extractGeocodeResult(raw, { raw, roots: [country, street, region, locality] })

		expect(result.resolution_tier).toBe("address_point")
		expect(result.lat).toBeCloseTo(47.640115, 5)
		expect(result.candidates[0]?.placetype).toBe("locality")
		expect(result.candidates[0]?.name).toBe("Redmond")
		expect(result.candidates[0]?.placeID).toBe("wof:101729803")
	})
})

describe("coordinate_source", () => {
	it("keeps an OpenStreetMap row's stamp and release", async () => {
		const result = await geocodeThrough({ ...ROW, source: "openstreetmap:nz", release: "2026-08-06" })

		expect(result.resolution_tier).toBe("address_point")
		expect(result.coordinate_source).toEqual({ source: "openstreetmap:nz", release: "2026-08-06" })
	})

	it("keeps a street-recovered OpenStreetMap row's stamp verbatim", async () => {
		const result = await geocodeThrough({ ...ROW, source: "openstreetmap:nz#recovered", release: "2026-08-06" })

		expect(result.coordinate_source?.source).toBe("openstreetmap:nz#recovered")
		expect(isOpenStreetMapSource(result.coordinate_source?.source)).toBe(true)
	})

	it("reports a non-OSM row under its own stamp and never as OpenStreetMap", async () => {
		const result = await geocodeThrough({ ...ROW, source: "overture:NAD", release: "2026-05-20.0" })

		expect(result.coordinate_source).toEqual({ source: "overture:NAD", release: "2026-05-20.0" })
		expect(isOpenStreetMapSource(result.coordinate_source?.source)).toBe(false)
	})

	it("is null when the gazetteer's admin ladder placed the coordinate", async () => {
		const result = await geocodeThrough(null)

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(-37.1368)
		expect(result.coordinate_source).toBeNull()
	})
})

describe("matched_key provenance and unfollowed_components (#3511, #3509)", () => {
	function parisTree(): AddressTree {
		const houseNumber: AddressNode = {
			tag: "house_number",
			value: "3bis",
			start: 0,
			end: 4,
			confidence: 1,
			children: [],
		}

		return {
			raw: "3bis Rue des Lyonnais, 75005 Paris, France",
			roots: [
				{
					tag: "street",
					value: "Rue des Lyonnais",
					start: 5,
					end: 21,
					confidence: 1,
					children: [houseNumber],
				},
				{ tag: "postcode", value: "75005", start: 23, end: 28, confidence: 1, children: [] },
				{ tag: "locality", value: "Paris", start: 29, end: 34, confidence: 1, children: [], lat: 48.8566, lon: 2.3522 },
			],
		}
	}

	function tonopahTree(): AddressTree {
		const houseNumber: AddressNode = {
			tag: "house_number",
			value: "521",
			start: 0,
			end: 3,
			confidence: 1,
			children: [],
		}

		const prefix: AddressNode = { tag: "street_prefix", value: "N", start: 4, end: 5, confidence: 1, children: [] }
		const suffix: AddressNode = { tag: "street_suffix", value: "St", start: 11, end: 13, confidence: 1, children: [] }

		return {
			raw: "521 N Main St, Tonopah, NV 89049",
			roots: [
				{
					tag: "street",
					value: "Main",
					start: 6,
					end: 10,
					confidence: 1,
					children: [houseNumber, prefix, suffix],
				},
				{
					tag: "locality",
					value: "Tonopah",
					start: 15,
					end: 22,
					confidence: 1,
					children: [],
					lat: 38.067,
					lon: -117.23,
				},
				{ tag: "postcode", value: "89049", start: 27, end: 32, confidence: 1, children: [] },
			],
		}
	}

	const interpAnswering = (hit: InterpolatedPointHit): InterpolationLookup => ({
		radiusCalibration: null,
		find: () => hit,
	})

	it("projects written and respelled address-point matches without flagging unfollowed_components", async () => {
		const tree = parisTree()

		await applyAddressPoint(
			tree.roots,
			lookupAnswering({
				lat: 48.838023,
				lon: 2.347122,
				source: "ban:fr",
				release: "2026-11-01",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "respelled",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")
		expect(result.matched_key).toEqual({ matchedNumber: "3 b", numberMatch: "respelled" })
		expect(result.unfollowed_components).toBeNull()
	})

	it("flags a base-number address-point fallback in unfollowed_components while keeping address_point tier", async () => {
		const tree = parisTree()

		await applyAddressPoint(
			tree.roots,
			lookupAnswering({
				lat: 48.837955,
				lon: 2.347238,
				source: "ban:fr",
				release: "2026-11-01",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3",
				numberMatch: "base",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")
		expect(result.matched_key).toEqual({ matchedNumber: "3", numberMatch: "base" })

		expect(result.unfollowed_components).toEqual([
			{ tag: "house_number", value: "3bis", reason: "house_number_base_fallback" },
		])
	})

	it("projects written and respelled interpolated matches without flagging unfollowed_components", () => {
		const tree = tonopahTree()

		applyInterpolation(
			tree.roots,
			interpAnswering({
				lat: 38.072,
				lon: -117.237,
				interpolated: true,
				method: "tiger_range",
				parityMatched: true,
				bracket: null,
				uncertaintyM: 80,
				source: "tiger:edges",
				release: "TIGER2023",
				matchedStreet: "north main street",
				streetMatch: "written",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("interpolated")
		expect(result.matched_key).toEqual({ matchedStreet: "north main street", streetMatch: "written" })
		expect(result.unfollowed_components).toBeNull()
	})

	it("flags a directional-relaxed interpolated match in unfollowed_components while keeping interpolated tier", () => {
		const tree = tonopahTree()

		applyInterpolation(
			tree.roots,
			interpAnswering({
				lat: 38.072,
				lon: -117.237,
				interpolated: true,
				method: "tiger_range",
				parityMatched: true,
				bracket: null,
				uncertaintyM: 80,
				source: "tiger:edges",
				release: "TIGER2023",
				matchedStreet: "main street",
				streetMatch: "directional-relaxed",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("interpolated")
		expect(result.matched_key).toEqual({ matchedStreet: "main street", streetMatch: "directional-relaxed" })

		expect(result.unfollowed_components).toEqual([
			{ tag: "street", value: "N Main St", reason: "street_directional_relaxed" },
		])
	})

	it("projects canonical-alias street provenance on address_point without flagging unfollowed_components", async () => {
		const tree = parisTree()

		await applyAddressPoint(
			tree.roots,
			lookupAnswering({
				lat: 48.838023,
				lon: 2.347122,
				source: "ban:fr",
				release: "2026-11-01",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "respelled",
				matchedStreet: "rue des lyonnais",
				streetMatch: "canonical-alias",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")

		expect(result.matched_key).toEqual({
			matchedNumber: "3 b",
			numberMatch: "respelled",
			matchedStreet: "rue des lyonnais",
			streetMatch: "canonical-alias",
		})

		expect(result.unfollowed_components).toBeNull()
	})

	it("projects matched_status and current_street onto rooftop when an address_point matches a historical street alias", async () => {
		const tree = parisTree()

		await applyAddressPoint(
			tree.roots,
			lookupAnswering({
				lat: 48.838023,
				lon: 2.347122,
				source: "ban:fr",
				release: "2026-12-10",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "written",
				matchedStreet: "avenue de la liberte",
				streetMatch: "canonical-alias",
				matchedStatus: "historical",
				currentStreet: "Avenue de la Liberté",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")

		expect(result.rooftop).toEqual({
			localityNorm: "paris",
			postcode: "75005",
			matched_status: "historical",
			current_street: "Avenue de la Liberté",
		})
	})

	it("flags a fuzzy-edit1 address-point street match in unfollowed_components while keeping address_point tier", async () => {
		const tree = parisTree()

		await applyAddressPoint(
			tree.roots,
			lookupAnswering({
				lat: 48.838023,
				lon: 2.347122,
				source: "ban:fr",
				release: "2026-11-01",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "written",
				matchedStreet: "rue des lyonnais",
				streetMatch: "fuzzy-edit1",
			})
		)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")

		expect(result.matched_key).toEqual({
			matchedNumber: "3 b",
			numberMatch: "written",
			matchedStreet: "rue des lyonnais",
			streetMatch: "fuzzy-edit1",
		})

		expect(result.unfollowed_components).toEqual([
			{ tag: "street", value: "Rue des Lyonnais", reason: "street_fuzzy_edit1" },
		])
	})

	it("flags directional-relaxed and bare-core address-point matches in unfollowed_components", async () => {
		const dirTree = tonopahTree()

		await applyAddressPoint(
			dirTree.roots,
			lookupAnswering({
				lat: 38.072,
				lon: -117.237,
				source: "usgov-nad",
				release: "2026-12-21",
				localityNorm: "tonopah",
				postcode: "89049",
				matchedNumber: "521",
				numberMatch: "written",
				matchedStreet: "main street",
				streetMatch: "directional-relaxed",
			})
		)

		const dirResult = GeocodeResultSchema.parse(extractGeocodeResult(dirTree.raw, dirTree))

		expect(dirResult.resolution_tier).toBe("address_point")

		expect(dirResult.matched_key).toEqual({
			matchedNumber: "521",
			numberMatch: "written",
			matchedStreet: "main street",
			streetMatch: "directional-relaxed",
		})

		expect(dirResult.unfollowed_components).toEqual([
			{ tag: "street", value: "N Main St", reason: "street_directional_relaxed" },
		])

		const bareTree = parisTree()

		await applyAddressPoint(
			bareTree.roots,
			lookupAnswering({
				lat: 48.838023,
				lon: 2.347122,
				source: "ban:fr",
				release: "2026-12-21",
				localityNorm: "paris",
				postcode: "75005",
				matchedNumber: "3 b",
				numberMatch: "written",
				matchedStreet: "rue des lyonnais",
				streetMatch: "bare-core",
			})
		)

		const bareResult = GeocodeResultSchema.parse(extractGeocodeResult(bareTree.raw, bareTree))

		expect(bareResult.resolution_tier).toBe("address_point")

		expect(bareResult.matched_key).toEqual({
			matchedNumber: "3 b",
			numberMatch: "written",
			matchedStreet: "rue des lyonnais",
			streetMatch: "bare-core",
		})

		expect(bareResult.unfollowed_components).toEqual([
			{ tag: "street", value: "Rue des Lyonnais", reason: "street_bare_core" },
		])
	})

	it("projects street_match and unfollowed_components for bare-core street centroids", () => {
		const tree: AddressTree = {
			raw: "Blanchard, Wauwatosa, WI 53213",
			roots: [
				{
					tag: "street",
					value: "Blanchard",
					start: 0,
					end: 9,
					confidence: 1,
					children: [],
					metadata: {
						resolution_tier: "street",
						uncertainty_m: 120,
						street_centroid: {
							lat: 43.051,
							lon: -87.99,
							source: "usgov-nad",
							release: "2026-12-21",
							matched_street: "blanchard street",
							street_match: "bare-core",
						},
					},
				},
				{
					tag: "locality",
					value: "Wauwatosa",
					start: 11,
					end: 20,
					confidence: 1,
					children: [],
					lat: 43.05,
					lon: -88.01,
					placeID: "wof:1",
				},
				{
					tag: "postcode",
					value: "53213",
					start: 25,
					end: 30,
					confidence: 1,
					children: [],
					lat: 43.05,
					lon: -88.01,
				},
			],
		}

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("street")
		expect(result.matched_key).toEqual({ matchedStreet: "blanchard street", streetMatch: "bare-core" })
		expect(result.unfollowed_components).toEqual([{ tag: "street", value: "Blanchard", reason: "street_bare_core" }])
	})
})

describe("unit-grade postcode vs un-interpolated street centroid ranking (#3512, #3515)", () => {
	function treeWithStreetAndPostcode(opts: {
		raw: string
		street: string
		postcode: string
		postcodeResolverName: string
		country: string
		postcodeCoord: { lat: number; lon: number }
		streetTier: "street" | "address_point" | "interpolated"
		streetCoord: { lat: number; lon: number }
	}): AddressTree {
		const streetMetadata =
			opts.streetTier === "address_point"
				? {
						resolution_tier: "address_point",
						address_point: { ...opts.streetCoord, source: "openstreetmap", release: "2026-10-26" },
					}
				: opts.streetTier === "interpolated"
					? {
							resolution_tier: "interpolated",
							interpolated_point: { ...opts.streetCoord, source: "tiger:edges", release: "2026" },
							uncertainty_m: 40,
						}
					: {
							resolution_tier: "street",
							street_centroid: { ...opts.streetCoord, source: "openstreetmap", release: "2026-10-26" },
							uncertainty_m: 500,
						}

		return {
			raw: opts.raw,
			roots: [
				{
					tag: "street",
					value: opts.street,
					start: 0,
					end: opts.street.length,
					confidence: 1,
					children: [],
					metadata: streetMetadata,
				},
				{
					tag: "postcode",
					value: opts.postcode,
					start: 20,
					end: 20 + opts.postcode.length,
					confidence: 1,
					children: [],
					lat: opts.postcodeCoord.lat,
					lon: opts.postcodeCoord.lon,
					placeID: "wof:1",
					metadata: { resolver_name: opts.postcodeResolverName, resolver_country: opts.country },
				},
			],
		}
	}

	it("keeps exact SG building and GB unit postcode coordinates ahead of an un-interpolated street centroid", () => {
		const sg = extractGeocodeResult(
			"Blk 83 Serangoon Rd #05-270 Singapore 217988",
			treeWithStreetAndPostcode({
				raw: "Blk 83 Serangoon Rd #05-270 Singapore 217988",
				street: "Serangoon Rd",
				postcode: "217988",
				postcodeResolverName: "217988",
				country: "SG",
				postcodeCoord: { lat: 1.3067342, lon: 103.8518154 },
				streetTier: "street",
				streetCoord: { lat: 1.318, lon: 103.857 },
			})
		)

		expect(sg.resolution_tier).toBe("postcode")
		expect(sg.lat).toBeCloseTo(1.3067342, 6)
		expect(sg.lon).toBeCloseTo(103.8518154, 6)

		const gb = extractGeocodeResult(
			"17 Middle St, Yeovil W12 8PY",
			treeWithStreetAndPostcode({
				raw: "17 Middle St, Yeovil W12 8PY",
				street: "Middle St",
				postcode: "W12 8PY",
				postcodeResolverName: "W128PY",
				country: "GB",
				postcodeCoord: { lat: 50.94158, lon: -2.63077 },
				streetTier: "street",
				streetCoord: { lat: 50.9429, lon: -2.6325 },
			})
		)

		expect(gb.resolution_tier).toBe("postcode")
		expect(gb.lat).toBeCloseTo(50.94158, 5)
		expect(gb.lon).toBeCloseTo(-2.63077, 5)
	})

	it("still ranks address_point and interpolated hits ahead of an exact unit postcode", () => {
		const rooftop = extractGeocodeResult(
			"17 Middle St, Yeovil W12 8PY",
			treeWithStreetAndPostcode({
				raw: "17 Middle St, Yeovil W12 8PY",
				street: "Middle St",
				postcode: "W12 8PY",
				postcodeResolverName: "W128PY",
				country: "GB",
				postcodeCoord: { lat: 50.94158, lon: -2.63077 },
				streetTier: "address_point",
				streetCoord: { lat: 50.94162, lon: -2.63071 },
			})
		)

		expect(rooftop.resolution_tier).toBe("address_point")
		expect(rooftop.lat).toBeCloseTo(50.94162, 5)

		const interp = extractGeocodeResult(
			"17 Middle St, Yeovil W12 8PY",
			treeWithStreetAndPostcode({
				raw: "17 Middle St, Yeovil W12 8PY",
				street: "Middle St",
				postcode: "W12 8PY",
				postcodeResolverName: "W128PY",
				country: "GB",
				postcodeCoord: { lat: 50.94158, lon: -2.63077 },
				streetTier: "interpolated",
				streetCoord: { lat: 50.94161, lon: -2.63072 },
			})
		)

		expect(interp.resolution_tier).toBe("interpolated")
		expect(interp.lat).toBeCloseTo(50.94161, 5)
	})

	it.each([
		["GB outward-only", "GB", "SW1A", "SW1A"],
		["GB coarsened", "GB", "SW1A 1AA", "SW1A"],
		["US ZIP", "US", "90210", "90210"],
		["DE PLZ", "DE", "10115", "10115"],
		["FR code postal", "FR", "75008", "75008"],
	] as const)("keeps street centroid ahead of %s postcode", (_label, country, postcode, resolverName) => {
		const result = extractGeocodeResult(
			`10 Main St, ${postcode}`,
			treeWithStreetAndPostcode({
				raw: `10 Main St, ${postcode}`,
				street: "Main St",
				postcode,
				postcodeResolverName: resolverName,
				country,
				postcodeCoord: { lat: 51.5, lon: -0.1 },
				streetTier: "street",
				streetCoord: { lat: 51.505, lon: -0.105 },
			})
		)

		expect(result.resolution_tier).toBe("street")
		expect(result.lat).toBeCloseTo(51.505, 5)
	})

	it("extracts intersection tier with OSM coordinate_source ahead of a resolved unit postcode", () => {
		const tree: AddressTree = {
			raw: "High Street & Church Lane, Bristol BS1 1AA",
			roots: [
				{
					tag: "locality",
					value: "Bristol",
					start: 27,
					end: 34,
					confidence: 1,
					lat: 51.4545,
					lon: -2.5879,
					placeID: "wof:85786019",
					metadata: { resolver_country: "GB", resolver_name: "Bristol" },
					children: [
						{
							tag: "intersection_a",
							value: "High Street",
							start: 0,
							end: 11,
							confidence: 1,
							metadata: {
								resolution_tier: "intersection",
								uncertainty_m: 25,
								street_crossing: {
									lat: 51.451,
									lon: -2.592,
									source: "openstreetmap:planet",
									release: "2026-10-26",
									nodes: 2,
								},
							},
							children: [],
						},
						{
							tag: "intersection_b",
							value: "Church Lane",
							start: 14,
							end: 25,
							confidence: 1,
							children: [],
						},
						{
							tag: "postcode",
							value: "BS1 1AA",
							start: 35,
							end: 42,
							confidence: 1,
							lat: 51.454,
							lon: -2.587,
							metadata: { resolver_country: "GB", resolver_name: "BS11AA" },
							children: [],
						},
					],
				},
			],
		}

		const result = extractGeocodeResult(tree.raw, tree)

		expect(() => GeocodeResultSchema.parse(result)).not.toThrow()
		expect(result.resolution_tier).toBe("intersection")
		expect(result.epistemic_status).toBe("derived")
		expect(result.lat).toBeCloseTo(51.451, 5)
		expect(result.lon).toBeCloseTo(-2.592, 5)
		expect(result.uncertainty_m).toBe(25)
		expect(result.coordinate_source).toEqual({ source: "openstreetmap:planet", release: "2026-10-26" })
		expect(isOpenStreetMapSource(result.coordinate_source?.source)).toBe(true)
	})
})

describe("admin_choice provenance (#3508)", () => {
	const NY_LOCALITY_BBOX = { minLat: 40.496134, maxLat: 40.915533, minLon: -74.255591, maxLon: -73.700009 }
	const ZIP_10112_BBOX = { minLat: 40.758436, maxLat: 40.759899, minLon: -73.980886, maxLon: -73.97845 }
	const TONOPAH_BBOX = { minLat: 38.047894, maxLat: 38.15232, minLon: -117.315655, maxLon: -117.186046 }
	const ZIP_89049_BBOX = { minLat: 37.863911, maxLat: 39.161793, minLon: -117.625891, maxLon: -115.421581 }
	const PARIS_BBOX = { minLat: 48.815607, maxLat: 48.902008, minLon: 2.224225, maxLon: 2.469769 }
	const ZIP_75005_BBOX = { minLat: 48.836836, maxLat: 48.853993, minLon: 2.336591, maxLon: 2.365944 }

	function rockefellerTree(): AddressTree {
		return {
			raw: "30 Rockefeller Plaza, New York, NY 10112",
			roots: [
				{
					tag: "locality",
					value: "New York",
					start: 22,
					end: 30,
					confidence: 1,
					children: [],
					placeID: "wof:85977539",
					lat: 40.68295,
					lon: -73.9708,
					metadata: { resolver_country: "US", resolver_name: "New York", resolver_bbox: NY_LOCALITY_BBOX },
				},
				{
					tag: "postcode",
					value: "10112",
					start: 35,
					end: 40,
					confidence: 1,
					children: [],
					placeID: "wof:554785745",
					lat: 40.759167,
					lon: -73.979668,
					metadata: { resolver_country: "US", resolver_name: "10112", resolver_bbox: ZIP_10112_BBOX },
				},
			],
		}
	}

	function tonopahExtentTree(): AddressTree {
		return {
			raw: "Clown Motel, 521 N Main St, Tonopah, NV 89049",
			roots: [
				{
					tag: "locality",
					value: "Tonopah",
					start: 28,
					end: 35,
					confidence: 1,
					children: [],
					placeID: "wof:85974973",
					lat: 38.082202,
					lon: -117.227635,
					metadata: { resolver_country: "US", resolver_name: "Tonopah", resolver_bbox: TONOPAH_BBOX },
				},
				{
					tag: "postcode",
					value: "89049",
					start: 40,
					end: 45,
					confidence: 1,
					children: [],
					placeID: "wof:554751569",
					lat: 38.364434,
					lon: -116.261483,
					metadata: { resolver_country: "US", resolver_name: "89049", resolver_bbox: ZIP_89049_BBOX },
				},
			],
		}
	}

	it("reports admin_choice as null when extent selection did not run", () => {
		const result = GeocodeResultSchema.parse(extractGeocodeResult(rockefellerTree().raw, rockefellerTree()))

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(40.68295, 5)
		expect(result.admin_choice).toBeNull()
	})

	it("records smaller_extent provenance when postcode 10112 wins over New York locality", () => {
		const tree = rockefellerTree()
		applyExtentAdminWinner(tree.roots)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("postcode")
		expect(result.lat).toBeCloseTo(40.759167, 5)
		expect(result.lon).toBeCloseTo(-73.979668, 5)

		expect(result.admin_choice).toMatchObject({
			chosen_tier: "postcode",
			chosen_name: "10112",
			over_tier: "locality",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})

		expect(result.admin_choice?.chosen_area_km2).toBeLessThan(0.1)
		expect(result.admin_choice?.over_area_km2).toBeGreaterThan(1500)
	})

	it("records smaller_extent provenance when Tonopah locality wins over 89049 postcode", () => {
		const tree = tonopahExtentTree()
		applyExtentAdminWinner(tree.roots)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(38.082202, 5)
		expect(result.lon).toBeCloseTo(-117.227635, 5)

		expect(result.admin_choice).toMatchObject({
			chosen_tier: "locality",
			chosen_name: "Tonopah",
			over_tier: "postcode",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})

		expect(result.admin_choice?.chosen_area_km2).toBeLessThan(200)
		expect(result.admin_choice?.over_area_km2).toBeGreaterThan(20_000)
	})

	it("records smaller_extent provenance when a street centroid answers inside postcode and locality boxes", () => {
		const tree: AddressTree = {
			raw: "3bis Rue des Lyonnais, 75005 Paris, France",
			roots: [
				{
					tag: "street",
					value: "Rue des Lyonnais",
					start: 5,
					end: 21,
					confidence: 1,
					children: [],
					metadata: {
						resolution_tier: "street",
						street_centroid: { lat: 48.83836125, lon: 2.34668021875, source: "ban:fr", release: "2026-05-18" },
						uncertainty_m: 75,
					},
				},
				{
					tag: "postcode",
					value: "75005",
					start: 23,
					end: 28,
					confidence: 1,
					children: [],
					placeID: "wof:554000001",
					lat: 48.844509,
					lon: 2.349859,
					metadata: { resolver_country: "FR", resolver_name: "75005", resolver_bbox: ZIP_75005_BBOX },
				},
				{
					tag: "locality",
					value: "Paris",
					start: 29,
					end: 34,
					confidence: 1,
					children: [],
					placeID: "wof:101751119",
					lat: 48.858705,
					lon: 2.342865,
					metadata: { resolver_country: "FR", resolver_name: "Paris", resolver_bbox: PARIS_BBOX },
				},
			],
		}

		applyExtentAdminWinner(tree.roots)

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("street")

		expect(result.admin_choice).toMatchObject({
			chosen_tier: "street",
			chosen_name: "Rue des Lyonnais",
			over_tier: "postcode",
			rule: "smaller_extent",
			containment: "point_in_bbox",
		})
	})

	it("keeps admin_choice null when an address_point hit answers", async () => {
		const result = GeocodeResultSchema.parse(
			await geocodeThrough({ ...ROW, source: "overture:NAD", release: "2026-05-20.0" })
		)

		expect(result.resolution_tier).toBe("address_point")
		expect(result.admin_choice).toBeNull()
	})

	it("prefers a resolved Japanese district contained inside its municipality bounding box over the ward centroid", () => {
		const tree: AddressTree = {
			raw: "東京都中央区日本橋本石町",
			roots: [
				{
					tag: "prefecture",
					value: "東京都",
					start: 0,
					end: 3,
					confidence: 1,
					placeID: "wof:85672817",
					lat: 35.675099,
					lon: 139.393288,
					metadata: { resolver_country: "JP", resolver_name: "Tokyo" },
					children: [],
				},
				{
					tag: "municipality",
					value: "中央区",
					start: 3,
					end: 6,
					confidence: 1,
					placeID: "wof:1762721405",
					lat: 35.668049,
					lon: 139.776745,
					metadata: {
						resolver_country: "JP",
						resolver_name: "Chūō",
						resolver_bbox: { minLat: 35.646, maxLat: 35.696331, minLon: 139.758102, maxLon: 139.792801 },
					},
					children: [],
				},
				{
					tag: "district",
					value: "日本橋本石町",
					start: 6,
					end: 12,
					confidence: 1,
					placeID: "wof:85910275",
					lat: 35.684536,
					lon: 139.771479,
					metadata: { resolver_country: "JP", resolver_name: "１丁目" },
					children: [],
				},
			],
		}

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(35.684536, 5)
		expect(result.lon).toBeCloseTo(139.771479, 5)
	})

	it("extracts address_point coordinates from a Japanese block-addressed district node while keeping street null", () => {
		const tree: AddressTree = {
			raw: "愛知県江南市東野町河原55-7",
			roots: [
				{
					tag: "prefecture",
					value: "愛知県",
					start: 0,
					end: 3,
					confidence: 1,
					placeID: "wof:85672731",
					lat: 35.18,
					lon: 136.9,
					metadata: { resolver_country: "JP", resolver_name: "Aichi" },
					children: [],
				},
				{
					tag: "municipality",
					value: "江南市",
					start: 3,
					end: 6,
					confidence: 1,
					placeID: "wof:102031597",
					lat: 35.345763,
					lon: 136.886428,
					metadata: { resolver_country: "JP", resolver_name: "Kōnan" },
					children: [],
				},
				{
					tag: "district",
					value: "東野町河原",
					start: 6,
					end: 11,
					confidence: 1,
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: 35.337069,
							lon: 136.850966,
							source: "overture:OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport",
							release: "2026-06-17.0",
							locality_norm: "愛知県江南市",
							postcode: null,
							granularity: "block",
							matched_number: "55-7",
							number_match: "written",
							matched_street: "東野町河原",
							street_match: "written",
						},
					},
					children: [
						{
							tag: "house_number",
							value: "55-7",
							start: 11,
							end: 15,
							confidence: 1,
							metadata: { resolution_tier: "address_point" },
							children: [],
						},
					],
				},
			],
		}

		const result = GeocodeResultSchema.parse(extractGeocodeResult(tree.raw, tree))

		expect(result.resolution_tier).toBe("address_point")
		expect(result.lat).toBeCloseTo(35.337069, 6)
		expect(result.lon).toBeCloseTo(136.850966, 6)
		expect(result.street).toBeNull()
		expect(result.house_number).toBe("55-7")
		expect(result.rooftop).toEqual({ localityNorm: "愛知県江南市", postcode: null })
	})
})

describe("typed placement, opt-in multi-position candidates, and source_snapshot_date", () => {
	async function* streamRecords(records: AddressRecord[]) {
		yield* records
	}

	function parsedMilwaukeeTree(): AddressTree {
		return {
			raw: "50 Main St, Milwaukee, WI 53211",
			roots: [
				{
					tag: "street",
					value: "Main St",
					start: 3,
					end: 10,
					confidence: 1,
					children: [{ tag: "house_number", value: "50", start: 0, end: 2, confidence: 1, children: [] }],
				},
				{ tag: "locality", value: "Milwaukee", start: 12, end: 21, confidence: 1, children: [] },
				{ tag: "region", value: "WI", start: 23, end: 25, confidence: 1, children: [] },
				{ tag: "postcode", value: "53211", start: 26, end: 31, confidence: 1, children: [] },
			],
		}
	}

	function stubResolver() {
		return createWOFResolver({
			findPlace: async ({ placetype }) => {
				if (placetype === "locality") {
					return [
						{
							...EMPTY_PLACE_FIELDS,
							id: 85_952_505,
							name: "Milwaukee",
							placetype: "locality",
							country: "US",
							lat: 43.07,
							lon: -88,
							score: 6,
						},
					]
				}

				if (placetype === "region") {
					return [
						{
							...EMPTY_PLACE_FIELDS,
							id: 85_688_517,
							name: "Wisconsin",
							placetype: "region",
							country: "US",
							lat: 44.5,
							lon: -89.5,
							score: 6,
						},
					]
				}

				if (placetype === "postalcode") {
					return [
						{
							...EMPTY_PLACE_FIELDS,
							id: 421_111_111,
							name: "53211",
							placetype: "postalcode",
							country: "US",
							lat: 43.07,
							lon: -88,
							score: 5,
						},
					]
				}

				return []
			},
		})
	}

	function stubClassifier() {
		return { parse: async () => parsedMilwaukeeTree() }
	}

	it("surfaces normalized placement, source_snapshot_date, positionPreference, and opt-in positions end to end", async () => {
		await using dir = await temporaryDirectory("geocode-placement-e2e-")
		const streetKey = normalizeStreetForKey("Main St")

		const makeRecord = (id: string, lat: number, placement: string | null): AddressRecord => ({
			source: "usgov-nad",
			sourceRecordID: id,
			country: "US",
			subdivision: "US-WI",
			number: "50",
			unit: null,
			streetRaw: "Main St",
			streetKey,
			routeKey: canonicalizeRouteKey(streetKey),
			postcode: "53211",
			names: [
				{
					level: "locality",
					form: AddressNameForm.Written,
					value: "Milwaukee",
					key: normalizeLocalityForKey("Milwaukee"),
				},
			],
			adminCode: null,
			lat,
			lon: -88,
			placement,
			authority: "co.milwaukee.wi.us",
		})

		await buildAddressLayer({
			records: streamRecords([
				makeRecord("parcel-1", 43.0701, "Parcel - Centroid"),
				makeRecord("rooftop-1", 43.0703, "Structure - Rooftop"),
				makeRecord("entrance-1", 43.0705, "Building Entrance"),
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: "co.milwaukee.wi.us" }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-01",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				sourceSnapshotDate: "2026-11-15",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-01T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const baseDeps = {
			classifier: stubClassifier(),
			resolver: stubResolver(),
			databases: () => ({ addressPoints: lookup }),
			placeCountry: "none" as const,
		}

		// Default call keeps entrance/rooftop rank parity (rooftop is closer to near 43.07) and omits positions.
		const defaultRes = GeocodeResultSchema.parse(
			await geocodeAddress("50 Main St, Milwaukee, WI 53211", { ...baseDeps, parsedTree: parsedMilwaukeeTree() })
		)

		expect(defaultRes.lat).toBe(43.0703)
		expect(defaultRes.placement).toBe("rooftop")
		expect(defaultRes.rooftop?.placement).toBe("rooftop")

		expect(defaultRes.coordinate_source).toEqual({
			source: "usgov-nad",
			release: "2026-12-01",
			source_snapshot_date: "2026-11-15",
		})

		expect(defaultRes.positions).toBeUndefined()

		// Explicit positionPreference + includePositions selects entrance and exposes all 3 ranked positions.
		const entranceRes = GeocodeResultSchema.parse(
			await geocodeAddress("50 Main St, Milwaukee, WI 53211", {
				...baseDeps,
				parsedTree: parsedMilwaukeeTree(),
				positionPreference: "entrance",
				includePositions: true,
			})
		)

		expect(entranceRes.lat).toBe(43.0705)
		expect(entranceRes.placement).toBe("entrance")
		expect(entranceRes.rooftop?.placement).toBe("entrance")
		expect(entranceRes.positions).toHaveLength(3)

		expect(entranceRes.positions?.[0]).toEqual({
			lat: 43.0705,
			lon: -88,
			placement: "entrance",
			rawPlacement: "Building Entrance",
			source: "usgov-nad",
			authority: "co.milwaukee.wi.us",
			unit: null,
			distanceM: expect.any(Number),
			chosen: true,
		})

		expect(entranceRes.positions?.slice(1).map((position) => [position.placement, position.chosen])).toEqual([
			["rooftop", false],
			["parcel", false],
		])

		// Explicit positionPreference: "parcel" selects the parcel centroid.
		const parcelRes = GeocodeResultSchema.parse(
			await geocodeAddress("50 Main St, Milwaukee, WI 53211", {
				...baseDeps,
				parsedTree: parsedMilwaukeeTree(),
				positionPreference: "parcel",
			})
		)

		expect(parcelRes.lat).toBe(43.0701)
		expect(parcelRes.placement).toBe("parcel")
		expect(parcelRes.positions).toBeUndefined()
	})

	it("omits placement and source_snapshot_date when unrecorded in detail.db and layer_manifest", async () => {
		await using dir = await temporaryDirectory("geocode-placement-unrecorded-")
		const streetKey = normalizeStreetForKey("Main St")

		await buildAddressLayer({
			records: streamRecords([
				{
					source: "usgov-nad",
					sourceRecordID: "unrecorded-1",
					country: "US",
					subdivision: "US-WI",
					number: "50",
					unit: null,
					streetRaw: "Main St",
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: "53211",
					names: [],
					adminCode: null,
					lat: 43.0701,
					lon: -88,
					placement: null,
					authority: null,
				},
			]),
			sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-01",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-01T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using lookup = openAddressLayerLookup(dir.path("lookup.db"), "US")

		const res = GeocodeResultSchema.parse(
			await geocodeAddress("50 Main St, Milwaukee, WI 53211", {
				classifier: stubClassifier(),
				resolver: stubResolver(),
				databases: () => ({ addressPoints: lookup }),
				placeCountry: "none",
				parsedTree: parsedMilwaukeeTree(),
				includePositions: true,
			})
		)

		expect(res.placement).toBeUndefined()
		expect(res.rooftop?.placement).toBeUndefined()
		expect(res.coordinate_source).toEqual({ source: "usgov-nad", release: "2026-12-01" })
		expect(res.coordinate_source?.source_snapshot_date).toBeUndefined()

		expect(res.positions).toEqual([
			{
				lat: 43.0701,
				lon: -88,
				placement: null,
				rawPlacement: null,
				source: "usgov-nad",
				authority: null,
				unit: null,
				distanceM: expect.any(Number),
				chosen: true,
			},
		])
	})
})
