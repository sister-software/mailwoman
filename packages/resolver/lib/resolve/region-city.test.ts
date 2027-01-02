// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	EMPTY_PLACE_FIELDS,
	type LandmarkLookup,
	type ResolvedPlace,
	type ResolverBackend,
} from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { decorateNode } from "#decorate-node"
import {
	applyCountryAsRegion,
	applyCountryRegionCity,
	applyLocalityAsRegion,
	applyRegionCity,
	applyStreetAsSublocality,
	applyStreetAsTown,
	applyTownVsLandmarkArbitration,
	applyVenueAsSublocality,
	applyVenueAsTown,
} from "#resolve/region-city"

const CITY: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 8_962_610_550_807,
	name: "Thành phố Hồ Chí Minh",
	placetype: "locality",
	country: "VN",
	lat: 10.7737261,
	lon: 106.7166008,
	score: 7,
	exactMatch: true,
}

function node(tag: string, value: string, start: number, extra: Partial<AddressNode> = {}): AddressNode {
	return { tag, value, start, end: start + value.length, confidence: 0.9, children: [], ...extra } as AddressNode
}

const backendOf = (places: ResolvedPlace[]): ResolverBackend => ({ findPlace: async () => places })

const streetAddress = () => [
	node("house_number", "34", 0),
	node("street", "Lê Duẩn", 3),
	node("region", "Hồ Chí Minh", 12, { placeID: "wof:8638961045712", lat: 9.78361575, lon: 107.539162 }),
]

describe("applyRegionCity with a resolved district", () => {
	const HAMBURG = {
		...CITY,
		id: 101_748_175,
		name: "Hamburg",
		country: "DE",
		lat: 53.55,
		lon: 10,
		bbox: { minLat: 53.39, maxLat: 53.74, minLon: 9.73, maxLon: 10.33 },
	}

	it("reads the region as its city when a district sits beside it, and lets the district answer", async () => {
		const roots = [
			node("dependent_locality", "Altona", 0, { placeID: "wof:1847524011", lat: 53.577, lon: 9.876 }),
			node("region", "Hamburg", 8, { placeID: "wof:85682505" }),
		]

		await applyRegionCity(roots, backendOf([HAMBURG]))

		expect(roots[1]).toMatchObject({ tag: "locality", placeID: "wof:101748175" })
		expect(roots[0]!.metadata).toMatchObject({ contained_by_parent: true })
	})

	it("keeps a bare region beside an unresolved district", async () => {
		const roots = [node("dependent_locality", "Nowhere", 0), node("region", "Hamburg", 9, { placeID: "wof:85682505" })]

		await applyRegionCity(roots, backendOf([HAMBURG]))

		expect(roots[1]!.tag).toBe("region")
	})
})

describe("applyRegionCity with an unresolved locality", () => {
	it("reads the region as its city when the parsed locality found no row", async () => {
		const roots = [node("locality", "Nowhere", 8), ...streetAddress()]

		await applyRegionCity(roots, backendOf([CITY]))

		expect(roots.find((root) => root.value === "Hồ Chí Minh")).toMatchObject({ tag: "locality", lat: CITY.lat })
	})
})

describe("a country the input names beside a town", () => {
	const place = (name: string, placetype: string, id: number, country: string): ResolvedPlace => ({
		...CITY,
		id,
		name,
		placetype,
		country,
		exactMatch: true,
	})

	const GEORGIA_STATE = place("Georgia", "region", 85_688_535, "US")
	const SAVANNAH = place("Savannah", "locality", 85_936_429, "US")
	const TBILISI = place("Tbilisi", "locality", 421_174_763, "GE")

	const atlas: ResolverBackend = {
		findPlace: async ({ text, placetype, country, parentID }) => {
			if (placetype === "region") return text === "Georgia" ? [GEORGIA_STATE] : []

			if (text === "Tbilisi" && country === "GE") return [TBILISI]

			if (text === "Savannah" && parentID === GEORGIA_STATE.id) return [SAVANNAH]

			return []
		},
	}

	const georgia = () =>
		node("country", "Georgia", 10, { placeID: "wof:85632361", metadata: { resolver_country: "GE" } })

	it("reads the country as the region of that name when only the region holds the town", async () => {
		const roots = [node("locality", "Savannah", 0), georgia()]

		await applyCountryAsRegion(roots, atlas)

		expect(roots[1]).toMatchObject({ tag: "region", placeID: `wof:${GEORGIA_STATE.id}` })
		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${SAVANNAH.id}` })
	})

	it("reads an unresolved country as the region of that name, as a US scope leaves Georgia", async () => {
		const roots = [node("locality", "Savannah", 0), node("country", "Georgia", 10)]

		await applyCountryAsRegion(roots, atlas)

		expect(roots[1]).toMatchObject({ tag: "region", placeID: `wof:${GEORGIA_STATE.id}` })
	})

	it("keeps the country when the country holds the town", async () => {
		const roots = [node("locality", "Tbilisi", 0), georgia()]

		await applyCountryAsRegion(roots, atlas)

		expect(roots[1]!.tag).toBe("country")
	})

	it("keeps the country when no region of that name holds the town", async () => {
		const roots = [node("locality", "Nowhere", 0), georgia()]

		await applyCountryAsRegion(roots, atlas)

		expect(roots[1]!.tag).toBe("country")
	})
})

describe("applyStreetAsTown", () => {
	const CROCKETTS_BLUFF = {
		...CITY,
		id: 1_243_286_477,
		name: "Crocketts Bluff",
		country: "US",
		lat: 34.44399,
		lon: -91.22012,
	}

	const postcodeAt = (lat: number, lon: number) =>
		node("postcode", "72038", 20, { placeID: "wof:554741891", lat, lon, metadata: { resolver_country: "US" } })

	const unnumbered = (lat: number, lon: number) => [
		node("street", "Crocketts", 0),
		node("street_suffix", "Bluff", 10),
		node("region", "AR", 17, { placeID: "wof:85688585" }),
		postcodeAt(lat, lon),
	]

	it("reads the street's spans as the town that holds the postcode", async () => {
		const roots = unnumbered(34.446308, -91.243804)

		await applyStreetAsTown(roots, backendOf([CROCKETTS_BLUFF]))

		expect(roots.map(({ tag, value }) => `${tag}:${value}`)).toEqual([
			"locality:Crocketts Bluff",
			"region:AR",
			"postcode:72038",
		])

		expect(roots[0]).toMatchObject({ end: 15, lat: CROCKETTS_BLUFF.lat, placeID: "wof:1243286477" })
	})

	it("keeps the street when the town sits far from the postcode", async () => {
		const roots = unnumbered(36, -94)

		await applyStreetAsTown(roots, backendOf([CROCKETTS_BLUFF]))

		expect(roots[0]!.tag).toBe("street")
	})

	it("keeps a numbered street", async () => {
		const roots = [node("house_number", "12", 0), ...unnumbered(34.446308, -91.243804)]

		await applyStreetAsTown(roots, backendOf([CROCKETTS_BLUFF]))

		expect(roots[1]!.tag).toBe("street")
	})
})

describe("applyVenueAsTown", () => {
	const ROAD_TOWN: ResolvedPlace = { ...CITY, id: 421_199_000, name: "Road Town", country: "VG" }

	const territory = () =>
		node("country", "British Virgin Islands", 11, { placeID: "wof:85632161", metadata: { resolver_country: "VG" } })

	it("reads a venue as the town of that name in the stated country", async () => {
		const roots = [node("venue", "Road Town", 0), territory()]

		await applyVenueAsTown(roots, backendOf([ROAD_TOWN]))

		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${ROAD_TOWN.id}` })
	})

	it("reads each form of a slash-doubled name until one names a town", async () => {
		const DERRY: ResolvedPlace = { ...CITY, id: 101_752_123, name: "Derry", country: "GB" }
		const asked: string[] = []

		const backend: ResolverBackend = {
			findPlace: async ({ text }) => {
				asked.push(text)

				return text === "Londonderry" ? [DERRY] : [{ ...DERRY, exactMatch: false }]
			},
		}

		const roots = [
			node("venue", "Derry/Londonderry", 0),
			node("country", "United Kingdom", 19, { placeID: "wof:85633159", metadata: { resolver_country: "GB" } }),
		]

		await applyVenueAsTown(roots, backend)

		expect(asked).toEqual(["Derry/Londonderry", "Derry", "Londonderry"])
		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${DERRY.id}` })
	})

	it("keeps the venue when the country's only match is a correction", async () => {
		const roots = [node("venue", "Roed Town", 0), territory()]

		await applyVenueAsTown(roots, backendOf([{ ...ROAD_TOWN, exactMatch: false }]))

		expect(roots[0]!.tag).toBe("venue")
	})

	it("keeps a venue that sits beside a street", async () => {
		const roots = [node("venue", "Road Town", 0), node("street", "Main Street", 11), territory()]

		await applyVenueAsTown(roots, backendOf([ROAD_TOWN]))

		expect(roots[0]!.tag).toBe("venue")
	})
})

describe("applyLocalityAsRegion", () => {
	const ATOLL: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_681_000,
		name: "Likiep Atoll",
		placetype: "region",
		country: "MH",
		lat: 9.88333,
		lon: 169.15,
		score: 3,
		exactMatch: true,
	}

	it("reads an unresolved locality as the region of that name in the stated country", async () => {
		const roots = [node("locality", "Likiep Atoll", 0)]

		await applyLocalityAsRegion(roots, backendOf([ATOLL]), "MH")

		expect(roots[0]).toMatchObject({ tag: "region", lat: 9.88333 })
	})

	it("leaves a resolved locality", async () => {
		const roots = [node("locality", "Likiep Atoll", 0, { placeID: "wof:1" })]

		await applyLocalityAsRegion(roots, backendOf([ATOLL]), "MH")

		expect(roots[0]!.tag).toBe("locality")
	})

	it("leaves a locality when the region is in another country", async () => {
		const roots = [node("locality", "Likiep Atoll", 0)]

		await applyLocalityAsRegion(roots, backendOf([ATOLL]), "FM")

		expect(roots[0]!.tag).toBe("locality")
	})
})

describe("applyRegionCity", () => {
	it("reads a street address's region as the city of that name inside it", async () => {
		const roots = streetAddress()

		await applyRegionCity(roots, backendOf([CITY]))

		expect(roots[2]).toMatchObject({ tag: "locality", lat: 10.7737261, placeID: "overture:8962610550807" })
	})

	it("leaves a region that holds no such city", async () => {
		const roots = streetAddress()

		await applyRegionCity(roots, backendOf([]))

		expect(roots[2]).toMatchObject({ tag: "region", lat: 9.78361575 })
	})

	it("leaves a region when only an alias matches", async () => {
		const roots = streetAddress()

		await applyRegionCity(roots, backendOf([{ ...CITY, exactMatch: false }]))

		expect(roots[2]!.tag).toBe("region")
	})

	it("leaves a region when the name exists only outside it", async () => {
		const roots = streetAddress()

		await applyRegionCity(roots, backendOf([{ ...CITY, regionScopeMiss: true }]))

		expect(roots[2]!.tag).toBe("region")
	})

	it("leaves a bare region", async () => {
		const roots = [node("region", "Hồ Chí Minh", 0, { placeID: "wof:8638961045712" })]

		await applyRegionCity(roots, backendOf([CITY]))

		expect(roots[0]!.tag).toBe("region")
	})

	it("leaves an address whose stated locality resolved", async () => {
		const roots = [...streetAddress(), node("locality", "Quận 1", 30, { placeID: "wof:7" })]

		await applyRegionCity(roots, backendOf([CITY]))

		expect(roots[2]!.tag).toBe("region")
	})
})

describe("applyVenueAsSublocality", () => {
	const LA_SALLAZ: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_800_129,
		name: "La Sallaz",
		placetype: "neighbourhood",
		country: "CH",
		lat: 46.533343,
		lon: 6.647512,
		score: 7,
		exactMatch: true,
	}

	const switzerlandNode = () =>
		node("country", "Switzerland", 11, { placeID: "wof:85633051", metadata: { resolver_country: "CH" } })

	it("reads an unresolved venue beside a country as an exact sub-locality in that country", async () => {
		const roots = [node("venue", "La Sallaz", 0), switzerlandNode()]

		await applyVenueAsSublocality(roots, backendOf([LA_SALLAZ]))

		expect(roots[0]).toMatchObject({ tag: "locality", lat: 46.533343, placeID: "wof:85800129" })
	})

	it("leaves a venue already resolved by the landmark layer", async () => {
		const roots = [node("venue", "La Sallaz", 0, { placeID: "landmark:1", lat: 1, lon: 2 }), switzerlandNode()]

		await applyVenueAsSublocality(roots, backendOf([LA_SALLAZ]))

		expect(roots[0]).toMatchObject({ tag: "venue", placeID: "landmark:1" })
	})

	it("leaves an unresolved venue when only a fuzzy sub-locality matches", async () => {
		const roots = [node("venue", "La Sallaz", 0), switzerlandNode()]

		await applyVenueAsSublocality(roots, backendOf([{ ...LA_SALLAZ, exactMatch: false }]))

		expect(roots[0]!.tag).toBe("venue")
		expect(roots[0]!.placeID).toBeUndefined()
	})
})

describe("applyCountryRegionCity", () => {
	const TO_TOWN: ResolvedPlace = {
		...CITY,
		id: 1_511_683_519,
		name: "Tó",
		placetype: "localadmin",
		country: "PT",
		lat: 41.3294,
		lon: -6.5585,
		population: 154,
	}

	const RIYADH_CITY: ResolvedPlace = {
		...CITY,
		id: 421_204_501,
		name: "Riyadh",
		placetype: "locality",
		country: "SA",
		lat: 24.6641,
		lon: 46.8142,
		population: 4_205_961,
	}

	const CA_TOWN: ResolvedPlace = {
		...CITY,
		id: 85_950_053,
		name: "California",
		placetype: "locality",
		country: "US",
		lat: 38.3004,
		lon: -76.5074,
		population: 13_193,
	}

	it("resolves an unresolved region beside a country to its exact locality (Tó, Portugal)", async () => {
		const roots = [
			node("region", "Tó", 0),
			node("country", "Portugal", 4, { placeID: "wof:85633735", metadata: { resolver_country: "PT" } }),
		]

		await applyCountryRegionCity(roots, backendOf([TO_TOWN]))

		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${TO_TOWN.id}`, lat: TO_TOWN.lat })
	})

	it("repicks a resolved capital region beside its country to the capital locality (Riyadh, Saudi Arabia)", async () => {
		const regionNode = node("region", "Riyadh", 0)

		decorateNode(
			regionNode,
			{
				...EMPTY_PLACE_FIELDS,
				id: 85_676_813,
				name: "Riyadh",
				placetype: "region",
				country: "SA",
				lat: 23.1987,
				lon: 45.6482,
				score: 6.81,
				prominence: 6.81,
				population: 6_505_509,
				exactMatch: true,
			},
			[]
		)

		const roots = [
			regionNode,
			node("country", "Saudi Arabia", 8, { placeID: "wof:85632253", metadata: { resolver_country: "SA" } }),
		]

		await applyCountryRegionCity(roots, backendOf([RIYADH_CITY]), () => 2)

		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${RIYADH_CITY.id}`, lat: RIYADH_CITY.lat })
	})

	it("keeps a non-eponymous state beside its country as a region (California, United States)", async () => {
		const regionNode = node("region", "California", 0)

		decorateNode(
			regionNode,
			{
				...EMPTY_PLACE_FIELDS,
				id: 85_688_637,
				name: "California",
				placetype: "region",
				country: "US",
				lat: 36.5315,
				lon: -119.5862,
				score: 7.59,
				prominence: 7.59,
				population: 38_965_193,
				exactMatch: true,
			},
			[]
		)

		const roots = [
			regionNode,
			node("country", "United States", 12, { placeID: "wof:85633793", metadata: { resolver_country: "US" } }),
		]

		await applyCountryRegionCity(roots, backendOf([CA_TOWN]), () => 0)

		expect(roots[0]).toMatchObject({ tag: "region", placeID: "wof:85688637" })
	})
})

describe("applyVenueAsTown with region extent and landmark prominence", () => {
	const ST_DAVIDS: ResolvedPlace = {
		...CITY,
		id: 101_852_989,
		name: "St David's",
		country: "GB",
		lat: 51.880221,
		lon: -5.265329,
		population: 1751,
		importance: 0.354,
	}

	const ALHAMBRA_TOWN: ResolvedPlace = {
		...CITY,
		id: 101_904_575,
		name: "Alhambra",
		country: "ES",
		lat: 38.8448,
		lon: -3.1284,
		population: 1177,
		importance: 0.33,
	}

	const BIGGIN_HILL: ResolvedPlace = {
		...CITY,
		id: 101_854_619,
		name: "Biggin Hill",
		country: "GB",
		lat: 51.3136,
		lon: 0.0307,
		population: 10_817,
		importance: 0.391,
	}

	it("resolves a venue beside a resolved region when the locality lies inside the region's bounding box (St David's, Pembrokeshire)", async () => {
		const roots = [
			node("venue", "St David's", 0),
			node("region", "Pembrokeshire", 12, {
				placeID: "wof:1880772959",
				lat: 51.8884,
				lon: -4.8792,
				metadata: {
					resolver_country: "GB",
					resolver_bbox: { minLat: 51.59, maxLat: 52.12, minLon: -5.67, maxLon: -4.48 },
				},
			}),
		]

		await applyVenueAsTown(roots, backendOf([ST_DAVIDS]))

		expect(roots[0]).toMatchObject({ tag: "locality", placeID: `wof:${ST_DAVIDS.id}` })
	})

	it("yields to a prominent primary venue landmark (Alhambra, Spain) while keeping a town over an alias landmark (Biggin Hill)", async () => {
		const landmarks: LandmarkLookup = {
			find(name) {
				if (name === "Alhambra") {
					return [
						{
							qid: "Q47476",
							name: "Alhambra",
							kind: "venue",
							country: "ES",
							lat: 37.17634,
							lon: -3.58821,
							sitelinks: 96,
							code: false,
							primary: true,
						},
					]
				}

				if (name === "Biggin Hill") {
					return [
						{
							qid: "Q1431935",
							name: "London Biggin Hill Airport",
							kind: "venue",
							country: "GB",
							lat: 51.3308,
							lon: 0.0325,
							sitelinks: 26,
							code: false,
							primary: false,
						},
					]
				}

				return []
			},
		}

		const alhambraRoots = [
			node("venue", "Alhambra", 0),
			node("country", "Spain", 10, { placeID: "wof:85633129", metadata: { resolver_country: "ES" } }),
		]

		await applyVenueAsTown(alhambraRoots, backendOf([ALHAMBRA_TOWN]), landmarks)
		expect(alhambraRoots[0]!.tag).toBe("venue")
		expect(alhambraRoots[0]!.placeID).toBeUndefined()

		const bigginRoots = [
			node("venue", "Biggin Hill", 0),
			node("country", "United Kingdom", 13, { placeID: "wof:85633159", metadata: { resolver_country: "GB" } }),
		]

		await applyVenueAsTown(bigginRoots, backendOf([BIGGIN_HILL]), landmarks)
		expect(bigginRoots[0]).toMatchObject({ tag: "locality", placeID: `wof:${BIGGIN_HILL.id}` })
	})

	it("releases a locality-tagged minor town when a primary venue landmark outranks it (applyTownVsLandmarkArbitration)", async () => {
		const landmarks: LandmarkLookup = {
			find: () => [
				{
					qid: "Q202730",
					name: "Copacabana",
					kind: "venue",
					country: "BR",
					lat: -22.967,
					lon: -43.1807,
					sitelinks: 62,
					code: false,
					primary: true,
				},
			],
		}

		const locNode = node("locality", "Copacabana", 0)

		decorateNode(
			locNode,
			{
				...EMPTY_PLACE_FIELDS,
				id: 1_260_266_459,
				name: "Copacabana",
				placetype: "locality",
				country: "BR",
				lat: -14.0652,
				lon: -39.9237,
				score: 0,
				exactMatch: true,
			},
			[]
		)

		const roots = [
			locNode,
			node("country", "Brazil", 12, { placeID: "wof:85633009", metadata: { resolver_country: "BR" } }),
		]

		await applyTownVsLandmarkArbitration(roots, landmarks)

		expect(roots[0]!.tag).toBe("venue")
		expect(roots[0]!.placeID).toBeUndefined()
	})

	it("releases a fuzzy locality approximation for a multi-country primary landmark (Matterhorn, Italy)", async () => {
		const landmarks: LandmarkLookup = {
			find: () => [
				{
					qid: "Q1374",
					name: "Matterhorn",
					kind: "venue",
					country: "CH",
					countries: ["CH", "IT"],
					lat: 45.9763,
					lon: 7.6586,
					sitelinks: 95,
					code: false,
					primary: true,
				},
			],
		}

		const locNode = node("locality", "Matterhorn", 0)

		decorateNode(
			locNode,
			{
				...EMPTY_PLACE_FIELDS,
				id: 1_259_993_183,
				name: "Mattere",
				placetype: "locality",
				country: "IT",
				lat: 42.7249,
				lon: 13.5076,
				score: 1.6,
				exactMatch: false,
			},
			[]
		)

		const roots = [
			locNode,
			node("country", "Italy", 12, { placeID: "wof:85633253", metadata: { resolver_country: "IT" } }),
		]

		await applyTownVsLandmarkArbitration(roots, landmarks)

		expect(roots[0]!.tag).toBe("venue")
		expect(roots[0]!.placeID).toBeUndefined()
	})

	it("releases a bare fuzzy locality approximation when an exact primary GeoNames venue exists (Eldgjá)", async () => {
		const landmarks: LandmarkLookup = {
			find: () => [
				{
					qid: "gn:2632071",
					name: "Eldgjá",
					kind: "venue",
					country: "IS",
					lat: 63.9622,
					lon: -18.6077,
					sitelinks: 0,
					code: false,
					primary: true,
				},
			],
		}

		const locNode = node("locality", "Eldgjá", 0)

		decorateNode(
			locNode,
			{
				...EMPTY_PLACE_FIELDS,
				id: 9_999_999,
				name: "Elgia",
				placetype: "locality",
				country: "PK",
				lat: 27.93,
				lon: 66.27,
				score: 1.2,
				exactMatch: false,
			},
			[]
		)

		const roots = [locNode]

		await applyTownVsLandmarkArbitration(roots, landmarks)

		expect(roots[0]!.tag).toBe("venue")
		expect(roots[0]!.placeID).toBeUndefined()
	})
})

describe("applyStreetAsSublocality", () => {
	const DES_HALLES: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_873_785,
		name: "Des Halles",
		placetype: "neighbourhood",
		country: "FR",
		lat: 48.862211,
		lon: 2.344937,
		score: 0,
		exactMatch: false,
		matchedAlias: true,
		nameRole: "abbr",
	}

	it("resolves an unnumbered unresolved street beside a locality and postcode to an extent-verified neighborhood (Les Halles, 75001 Paris)", async () => {
		const roots = [
			node("street", "Les Halles", 0),
			node("postcode", "75001", 12, {
				placeID: "wof:1",
				lat: 48.8626,
				lon: 2.3363,
				metadata: { resolver_country: "FR" },
			}),
			node("locality", "Paris", 18, {
				placeID: "wof:101751119",
				lat: 48.8587,
				lon: 2.3429,
				metadata: {
					resolver_country: "FR",
					resolver_bbox: { minLat: 48.81, maxLat: 48.91, minLon: 2.22, maxLon: 2.47 },
				},
			}),
		]

		await applyStreetAsSublocality(roots, backendOf([DES_HALLES]))

		expect(roots[0]).toMatchObject({
			tag: "dependent_locality",
			placeID: `wof:${DES_HALLES.id}`,
			lat: DES_HALLES.lat,
		})

		expect(roots[0]!.metadata).toMatchObject({ contained_by_parent: true, street_as_sublocality: true })
	})

	it("leaves numbered streets and streets with a street_suffix untouched", async () => {
		const numbered = [
			node("house_number", "10", 0),
			node("street", "Les Halles", 3),
			node("locality", "Paris", 15, {
				placeID: "wof:101751119",
				lat: 48.8587,
				lon: 2.3429,
				metadata: { resolver_country: "FR" },
			}),
		]

		await applyStreetAsSublocality(numbered, backendOf([DES_HALLES]))
		expect(numbered[1]!.tag).toBe("street")

		const thoroughfare = [
			node("street", "Independence Avenue Southwest", 0),
			node("locality", "Independence", 0, {
				placeID: "wof:85971449",
				lat: 39.0775,
				lon: -94.3608,
				metadata: { resolver_country: "US" },
			}),
		]

		await applyStreetAsSublocality(
			thoroughfare,
			backendOf([
				{
					...DES_HALLES,
					id: 85_816_457,
					name: "East Independence",
					country: "US",
					lat: 39.085,
					lon: -94.3659,
				},
			])
		)

		expect(thoroughfare[0]!.tag).toBe("street")
	})
})
