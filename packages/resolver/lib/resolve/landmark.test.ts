// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LandmarkHit, LandmarkLookup } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { applyLandmark } from "#resolve/landmark"

function hit(overrides: Partial<LandmarkHit> & Pick<LandmarkHit, "qid" | "name">): LandmarkHit {
	return {
		kind: "venue",
		country: "US",
		lat: 40.78,
		lon: -73.96,
		sitelinks: 50,
		primary: true,
		code: false,
		...overrides,
	}
}

const LONDON_PARK = hit({ qid: "Q123738", name: "Hyde Park", country: "GB", lat: 51.5, lon: -0.16, sitelinks: 63 })
const CHICAGO_AREA = hit({ qid: "Q3143666", name: "Hyde Park", lat: 41.8, lon: -87.59, sitelinks: 13 })
const lookup = (hits: LandmarkHit[]): LandmarkLookup => ({ find: () => hits })

function node(tag: string, value: string, start: number, extra: Partial<AddressNode> = {}): AddressNode {
	return { tag, value, start, end: start + value.length, confidence: 0.9, children: [], ...extra } as AddressNode
}

describe("applyLandmark", () => {
	it("replaces a wrong parse of a bare name with the leader and its alternatives", async () => {
		const roots = [node("street", "Hyde", 0), node("street_suffix", "Park", 5)]

		await applyLandmark(roots, "Hyde Park", lookup([LONDON_PARK, CHICAGO_AREA]))

		expect(roots).toHaveLength(1)
		expect(roots[0]).toMatchObject({ tag: "venue", value: "Hyde Park", lat: 51.5, placeID: "wikidata:Q123738" })
		expect(roots[0]!.alternatives).toHaveLength(1)
	})

	it("states prominence as log10 sitelinks, the scale the ambiguity margin reads", async () => {
		const roots = [node("venue", "Hyde Park", 0)]

		await applyLandmark(roots, "Hyde Park", lookup([hit({ qid: "Q1", name: "Hyde Park", sitelinks: 99 })]))

		expect(roots[0]!.metadata?.["resolver_prominence"]).toBeCloseTo(2)
	})

	it("leaves a name a settlement leads to the admin ladder", async () => {
		const roots = [node("locality", "Paris", 0)]

		await applyLandmark(roots, "Paris", lookup([hit({ qid: "Q90", name: "Paris", kind: "settlement" })]))

		expect(roots[0]!.tag).toBe("locality")
	})

	it("leaves an address alone", async () => {
		const roots = [node("venue", "Hyde Park", 0), node("postcode", "W2 2UH", 11)]

		await applyLandmark(roots, "Hyde Park, W2 2UH", lookup([LONDON_PARK]))

		expect(roots).toHaveLength(2)
		expect(roots[0]!.lat).toBeUndefined()
	})

	it("keeps an alias from taking a name the gazetteer resolved", async () => {
		const resolved = node("locality", "Hamburg", 0, { placeID: "wof:1", lat: 53.5, lon: 10 })
		const alias = hit({ qid: "Q27706", name: "Hamburg Airport", country: "DE", primary: false })
		const roots = [resolved]

		await applyLandmark(roots, "Hamburg", lookup([alias]))

		expect(roots[0]).toBe(resolved)
	})

	it("lets a code written in its own case take a name the gazetteer resolved", async () => {
		const roots = [node("locality", "Lax", 0, { placeID: "wof:1", lat: 46.4, lon: 8.1 })]
		const airport = hit({ qid: "Q8731", name: "Los Angeles International Airport", primary: false, code: true })

		await applyLandmark(roots, "LAX", lookup([airport]))

		expect(roots[0]!.placeID).toBe("wikidata:Q8731")
	})

	describe("with a code a country claims", () => {
		const AUSTRALIA = { placeID: "wof:85632793", lat: -25, lon: 134, metadata: { resolver_country: "AU" } }
		const AUSTIN = hit({ qid: "Q1430913", name: "Austin-Bergstrom International Airport", code: true, sitelinks: 34 })

		it("keeps the country as the answer and lists the airport holding the code", async () => {
			const roots = [node("country", "AUS", 0, AUSTRALIA)]

			await applyLandmark(roots, "AUS", lookup([AUSTIN]))

			expect(roots).toHaveLength(1)
			expect(roots[0]!.placeID).toBe("wof:85632793")
			expect(roots[0]!.alternatives).toMatchObject([{ id: "Q1430913", placetype: "venue", country: "US" }])
			expect(roots[0]!.metadata?.["code_collision"]).toBe(true)
		})

		it("records the registry's verdict when no landmark holds the code", async () => {
			const roots = [node("country", "GBR", 0, { ...AUSTRALIA, metadata: { resolver_country: "GB" } })]

			await applyLandmark(roots, "GBR", lookup([]))

			expect(roots[0]!.metadata?.["code_collision"]).toBe(true)
			expect(roots[0]!.alternatives).toBeUndefined()
		})

		it("lists no word spelled like the code", async () => {
			const roots = [node("country", "USA", 0, { ...AUSTRALIA, metadata: { resolver_country: "US" } })]
			const usa = hit({ qid: "Q1041977", name: "Usa", kind: "settlement", country: "JP", code: false })

			await applyLandmark(roots, "USA", lookup([usa]))

			expect(roots[0]!.alternatives).toBeUndefined()
		})

		it("leaves an unresolved country alone", async () => {
			const roots = [node("venue", "AUS", 0)]

			await applyLandmark(roots, "AUS", lookup([AUSTIN]))

			expect(roots[0]).toMatchObject({ tag: "venue", value: "AUS" })
			expect(roots[0]!.placeID).toBeUndefined()
		})
	})

	it("lets an alias answer a name the gazetteer left unresolved", async () => {
		const roots = [node("locality", "Dtw", 0)]
		const airport = hit({ qid: "Q1", name: "Detroit Metropolitan Wayne County Airport", primary: false })

		await applyLandmark(roots, "DTW", lookup([airport]))

		expect(roots[0]!.placeID).toBe("wikidata:Q1")
	})

	it("writes a name's value with its spacing and Unicode form normalized", async () => {
		const roots = [node("venue", "Hyde  Park", 0)]

		await applyLandmark(roots, "Hyde  Park", lookup([LONDON_PARK]))

		expect(roots[0]!.value).toBe("Hyde Park")
	})

	describe("with a name the parser reads as a street", () => {
		const street = (value: string, suffix: string) => [
			node("street", value, 0),
			node("street_suffix", suffix, value.length + 1),
		]

		it("answers a famous street from Wikidata and keeps it a street", async () => {
			const roots = street("Downing", "Street")

			await applyLandmark(roots, "Downing Street", lookup([hit({ qid: "Q1", name: "Downing Street" })]))

			expect(roots[0]).toMatchObject({ tag: "street", value: "Downing Street", lat: 40.78 })
		})

		it("keeps the street when the hit is an alias of another place", async () => {
			const roots = street("Baker", "Street")

			await applyLandmark(
				roots,
				"Baker Street",
				lookup([hit({ qid: "Q2", name: "Baker Street tube station", primary: false })])
			)

			expect(roots[0]).toMatchObject({ tag: "street", value: "Baker" })
		})

		it("keeps the street over an OpenStreetMap place of that spelling", async () => {
			const roots = street("Wall", "Street")

			await applyLandmark(roots, "Wall Street", lookup([hit({ qid: "osm:W7", name: "Wall Street" })]))

			expect(roots[0]).toMatchObject({ tag: "street", value: "Wall" })
		})

		it("answers a park the parser read as a street with the suffix Park", async () => {
			const roots = street("Piedmont", "Park")

			await applyLandmark(roots, "Piedmont Park", lookup([hit({ qid: "osm:W8", name: "Piedmont Park" })]))

			expect(roots[0]).toMatchObject({ tag: "venue", value: "Piedmont Park" })
		})
	})

	describe("an OpenStreetMap place", () => {
		const park = hit({ qid: "osm:W1", name: "Piedmont Park", primary: false, importance: 0.3, lat: 33.79, lon: -84.37 })

		it("answers a name the walk resolved only in part, crediting OpenStreetMap", async () => {
			const roots = [node("locality", "Piedmont", 0, { placeID: "wof:1" })]

			await applyLandmark(roots, "Piedmont Park", lookup([park]))

			expect(roots[0]).toMatchObject({ placeID: "openstreetmap:W1", tag: "venue" })
			expect(roots[0]!.metadata?.["landmark_source"]).toBe("openstreetmap:planet")
		})

		it("leaves a bare name alone when several places hold it, as `bus stop` is held in India and Kiribati", async () => {
			const roots = [node("venue", "Bus Stop", 0)]

			await applyLandmark(
				roots,
				"bus stop",
				lookup([
					hit({ qid: "osm:N1", name: "Bus stop", country: "IN", lat: 10.274, lon: 76.245 }),
					hit({ qid: "osm:N2", name: "BUS STOP", country: "KI", lat: 1.355, lon: 172.934 }),
				])
			)

			expect(roots[0]!.placeID).toBeUndefined()
		})

		it("keeps a place with no measured population unless the parser read a park", async () => {
			const vogel = [node("locality", "Vogel", 0, { placeID: "wof:6", metadata: { resolver_score: 0 } })]

			await applyLandmark(vogel, "Vogel", lookup([hit({ qid: "osm:W9", name: "Vogel" })]))

			expect(vogel[0]!.placeID).toBe("wof:6")
		})

		it("answers a park over a row with no measured population holding the whole name", async () => {
			const roots = [
				node("locality", "Piedmont Park", 0, {
					placeID: "wof:5",
					metadata: { resolver_score: 0 },
					children: [node("street_suffix", "Park", 9)],
				}),
			]

			await applyLandmark(roots, "Piedmont Park", lookup([park]))

			expect(roots[0]!.placeID).toBe("openstreetmap:W1")
		})

		it("leaves a town nested under its region that holds the whole name", async () => {
			const town = node("locality", "New York", 0, { placeID: "wof:2", metadata: { resolver_score: 6.9 } })
			const region = node("region", "NY", 10, { placeID: "wof:3", children: [town] })

			await applyLandmark([region], "New York, NY", lookup([hit({ ...park, name: "New York" })]))

			expect(region.tag).toBe("region")
			expect(town.tag).toBe("locality")
		})

		it("stays inside a stated town's extent, and takes the nearest namesake there", async () => {
			const fondDuLac = {
				placeID: "wof:4",
				lat: 43.77,
				lon: -88.44,
				metadata: {
					resolver_country: "US",
					resolver_bbox: { minLat: 43.74, maxLat: 43.81, minLon: -88.5, maxLon: -88.4 },
				},
			}

			const near = hit({
				qid: "osm:W2",
				name: "Lakeside Park",
				primary: false,
				importance: 0.1,
				lat: 43.795,
				lon: -88.442,
			})

			const out = hit({
				qid: "osm:W3",
				name: "Lakeside Park",
				primary: false,
				importance: 0.5,
				lat: 43.9,
				lon: -88.442,
			})

			const roots = [node("venue", "Lakeside Park", 0), node("locality", "Fond du Lac", 15, fondDuLac)]

			await applyLandmark(roots, "Lakeside Park, Fond du Lac", lookup([out, near]))

			expect(roots[0]!.placeID).toBe("openstreetmap:W2")
		})
	})

	describe("with context beside the name", () => {
		const CHICAGO = { placeID: "wof:2", lat: 41.88, lon: -87.63, metadata: { resolver_country: "US" } }

		it("reads the namesake inside the stated locality", async () => {
			const roots = [node("venue", "Hyde Park", 0), node("locality", "Chicago", 11, CHICAGO)]

			await applyLandmark(roots, "Hyde Park, Chicago", lookup([LONDON_PARK, CHICAGO_AREA]))

			expect(roots[0]!.placeID).toBe("wikidata:Q3143666")
			expect(roots[1]!.tag).toBe("locality")
		})

		it("answers no namesake outside the stated country", async () => {
			const roots = [node("venue", "Hyde Park", 0), node("locality", "Chicago", 11, CHICAGO)]

			await applyLandmark(roots, "Hyde Park, Chicago", lookup([LONDON_PARK]))

			expect(roots[0]!.placeID).toBeUndefined()
		})

		it("leaves the parse alone when the context resolved no place", async () => {
			const roots = [node("venue", "Hyde Park", 0), node("locality", "Nowhere", 11)]

			await applyLandmark(roots, "Hyde Park, Nowhere", lookup([LONDON_PARK]))

			expect(roots).toHaveLength(2)
			expect(roots[0]!.placeID).toBeUndefined()
		})

		it("refuses a namesake outside the stated region's bounding box when no locality resolved", async () => {
			const pembrokeshire = {
				placeID: "wof:1880772959",
				lat: 51.888379,
				lon: -4.879242,
				metadata: {
					resolver_country: "GB",
					resolver_bbox: { minLat: 51.595934, maxLat: 52.118059, minLon: -5.670345, maxLon: -4.485614 },
				},
			}

			const scotlandHit = hit({
				qid: "osm:N99",
				name: "St David's",
				country: "GB",
				lat: 55.8907688,
				lon: -3.075641,
			})

			const pembrokeshireHit = hit({
				qid: "osm:N100",
				name: "St David's",
				country: "GB",
				lat: 51.8819,
				lon: -5.2677,
			})

			const rejectedRoots = [node("locality", "St David's", 0), node("region", "Pembrokeshire", 12, pembrokeshire)]

			await applyLandmark(rejectedRoots, "St David's, Pembrokeshire", lookup([scotlandHit]))

			expect(rejectedRoots[0]!.placeID).toBeUndefined()

			const acceptedRoots = [node("locality", "St David's", 0), node("region", "Pembrokeshire", 12, pembrokeshire)]

			await applyLandmark(acceptedRoots, "St David's, Pembrokeshire", lookup([scotlandHit, pembrokeshireHit]))

			expect(acceptedRoots[0]!.placeID).toBe("openstreetmap:N100")
		})
	})

	describe("when the admin match used name_role === foreign-script", () => {
		const MOUNT_TABOR_IL = hit({
			qid: "Q193785",
			name: "Mount Tabor",
			country: "IL",
			lat: 32.68625,
			lon: 35.392917,
			sitelinks: 58,
			primary: false,
		})

		it("replaces a bare foreign-script admin match with a non-primary landmark hit (Фавор)", async () => {
			const roots = [
				node("locality", "Фавор", 0, {
					placeID: "wof:404527057",
					lat: 43.348996,
					lon: -72.928151,
					metadata: { resolver_country: "US", resolver_name_role: "foreign-script" },
				}),
			]

			await applyLandmark(roots, "Фавор", lookup([MOUNT_TABOR_IL]))

			expect(roots).toHaveLength(1)
			expect(roots[0]).toMatchObject({ tag: "venue", placeID: "wikidata:Q193785", lat: 32.68625 })
		})

		it("never replaces a qualified foreign-script admin match (הר תבור, ורמונט)", async () => {
			const vtLocality = node("locality", "הר תבור", 0, {
				placeID: "wof:404527057",
				lat: 43.348996,
				lon: -72.928151,
				metadata: { resolver_country: "US", resolver_name_role: "foreign-script" },
			})

			const vtRegion = node("region", "ורמונט", 9, {
				placeID: "wof:85688913",
				lat: 44,
				lon: -72.7,
				metadata: { resolver_country: "US" },
			})

			// Even if a US-country non-primary landmark hit existed, the qualified query keeps its admin match.
			const usLandmarkAlias = hit({
				qid: "Q999999",
				name: "Mount Tabor Park",
				country: "US",
				lat: 45.51,
				lon: -122.59,
				sitelinks: 12,
				primary: false,
			})

			const roots = [vtLocality, vtRegion]

			await applyLandmark(roots, "הר תבור, ורמונט", lookup([MOUNT_TABOR_IL, usLandmarkAlias]))

			expect(roots[0]).toBe(vtLocality)
			expect(roots[0]!.placeID).toBe("wof:404527057")
		})

		it("never lets an uncurated OpenStreetMap place replace a prominent foreign-script city exonym", async () => {
			const munich = node("locality", "ミュンヘン", 0, {
				placeID: "wof:101748479",
				sourceID: "locality:101748479",
				lat: 48.1521,
				lon: 11.5445,
				metadata: {
					resolver_country: "DE",
					resolver_name_role: "foreign-script",
					resolver_score: 6.17,
					resolver_importance: 0.811,
				},
			})

			const osmVenue = hit({
				qid: "osm:N123456",
				name: "ミュンヘン",
				country: "JP",
				lat: 34.6927,
				lon: 135.7837,
				sitelinks: 0,
				primary: false,
			})

			const roots = [munich]

			await applyLandmark(roots, "ミュンヘン", lookup([osmVenue]))

			expect(roots[0]).toBe(munich)
			expect(roots[0]!.placeID).toBe("wof:101748479")
		})
	})

	describe("border landmarks spanning multiple countries", () => {
		const ITALY = { placeID: "wof:85633253", lat: 41.9, lon: 12.5, metadata: { resolver_country: "IT" } }
		const BRAZIL = { placeID: "wof:85633009", lat: -14.2, lon: -51.9, metadata: { resolver_country: "BR" } }

		it("matches a border landmark under every country in its countries array", async () => {
			const matterhorn = hit({
				qid: "Q1374",
				name: "Matterhorn",
				country: "CH",
				countries: ["CH", "IT"],
				lat: 45.9763,
				lon: 7.6586,
				sitelinks: 92,
			})

			const matterhornRoots = [node("venue", "Matterhorn", 0), node("country", "Italy", 12, ITALY)]

			await applyLandmark(matterhornRoots, "Matterhorn, Italy", lookup([matterhorn]))

			expect(matterhornRoots[0]!.placeID).toBe("wikidata:Q1374")

			const iguacu = hit({
				qid: "Q36332",
				name: "Iguaçu Falls",
				country: "AR",
				countries: ["AR", "BR"],
				lat: -25.6953,
				lon: -54.4367,
				sitelinks: 99,
			})

			const iguacuRoots = [node("venue", "Iguaçu Falls", 0), node("country", "Brazil", 14, BRAZIL)]

			await applyLandmark(iguacuRoots, "Iguaçu Falls, Brazil", lookup([iguacu]))

			expect(iguacuRoots[0]!.placeID).toBe("wikidata:Q36332")
		})

		it("resolves a GeoNames physical feature with geonames placeID without displacing resolved towns", async () => {
			const geyser = hit({
				qid: "gn:5820753",
				name: "Castle Geyser",
				country: "US",
				countries: ["US"],
				lat: 44.4637,
				lon: -110.8365,
				sitelinks: 0,
			})

			const usCountry = { placeID: "wof:85633793", lat: 39.8, lon: -98.6, metadata: { resolver_country: "US" } }
			const roots = [node("venue", "Castle Geyser", 0), node("country", "United States", 15, usCountry)]

			await applyLandmark(roots, "Castle Geyser, United States", lookup([geyser]))

			expect(roots[0]!.placeID).toBe("geonames:5820753")
		})
	})

	describe("applyOSMPlaceName — place-name tier with concorded WOF IDs", () => {
		const wofLuxembourg = {
			id: 101_751_119,
			name: "Luxembourg",
			placetype: "locality",
			country: "LU",
			lat: 49.6116,
			lon: 6.1319,
			parent_id: 85_633_275,
			score: 5.1,
			prominence: 5.1,
			population: 125_000,
			referential: 5.1,
			encyclopedic: 0.9,
			importance: 0.9,
			exactMatch: true,
		}

		const backend = {
			findPlace: async () => [],
			place: (id: number) => (id === wofLuxembourg.id ? wofLuxembourg : null),
			ancestors: (id: number | string) =>
				Number(id) === wofLuxembourg.id ? [{ id: 85_633_275, placetype: "country", name: "Luxembourg" }] : [],
		}

		it("preserves WOF placeID and ancestors for a concorded OSM place under osm-first and osm-first-strict", async () => {
			const osmHit = hit({
				qid: "osm:R407489",
				name: "Luxembourg",
				kind: "settlement",
				country: "LU",
				lat: 49.6117,
				lon: 6.1319,
				sitelinks: 0,
				concordedWOFID: wofLuxembourg.id,
			})

			const osmFirstRoots = [node("locality", "Luxembourg", 0)]

			await applyLandmark(osmFirstRoots, "Luxembourg", lookup([osmHit]), null, {
				backend,
				order: "osm-first",
				corroborate: false,
				includeAncestors: true,
			})

			expect(osmFirstRoots[0]!.placeID).toBe(`wof:${wofLuxembourg.id}`)
			expect(osmFirstRoots[0]!.lat).toBe(wofLuxembourg.lat)

			expect(osmFirstRoots[0]!.metadata?.["ancestors"]).toEqual([
				{ id: 85_633_275, placetype: "country", name: "Luxembourg" },
			])

			expect(osmFirstRoots[0]!.metadata?.["place_corroboration"]).toMatchObject({
				status: "corroborated",
				primary: { source: { source: "gazetteer:wof", release: null } },
				secondary: { source: { source: "openstreetmap:lu", release: null } },
			})

			const strictRoots = [
				node("locality", "Luxembourg", 0, {
					placeID: `wof:${wofLuxembourg.id}`,
					lat: wofLuxembourg.lat,
					lon: wofLuxembourg.lon,
					metadata: { resolver_country: "LU" },
				}),
			]

			await applyLandmark(strictRoots, "Luxembourg", lookup([osmHit]), null, {
				backend,
				order: "osm-first-strict",
				corroborate: false,
				includeAncestors: true,
			})

			expect(strictRoots[0]!.placeID).toBe(`wof:${wofLuxembourg.id}`)
			expect(strictRoots[0]!.lat).toBe(osmHit.lat)
			expect(strictRoots[0]!.metadata?.["osm_place_source"]).toBe("openstreetmap:lu")

			expect(strictRoots[0]!.metadata?.["place_corroboration"]).toMatchObject({
				status: "corroborated",
				primary: { source: { source: "openstreetmap:lu", release: null } },
				secondary: { source: { source: "gazetteer:wof", release: null } },
			})
		})

		it("answers from an unconcorded OSM settlement when the gazetteer lacks the place", async () => {
			const osmHit = hit({
				qid: "osm:N991",
				name: "Schrassig",
				kind: "settlement",
				country: "LU",
				lat: 49.6095,
				lon: 6.2602,
				sitelinks: 0,
				concordedWOFID: null,
			})

			const roots = [node("locality", "Schrassig", 0)]

			await applyLandmark(roots, "Schrassig", lookup([osmHit]), null, {
				backend,
				order: "osm-first",
				corroborate: false,
			})

			expect(roots[0]!.placeID).toBe("openstreetmap:N991")
			expect(roots[0]!.lat).toBe(osmHit.lat)
			expect(roots[0]!.metadata?.["osm_place_source"]).toBe("openstreetmap:lu")

			expect(roots[0]!.metadata?.["place_corroboration"]).toMatchObject({
				status: "observed_only",
				primary: { source: { source: "openstreetmap:lu", release: null } },
				secondary: null,
			})
		})

		it("attaches corroboration without changing the gazetteer winner under registers-first with corroborate=true", async () => {
			const osmHit = hit({
				qid: "osm:R407489",
				name: "Luxembourg",
				kind: "settlement",
				country: "LU",
				lat: 49.615,
				lon: 6.1319,
				sitelinks: 0,
				concordedWOFID: wofLuxembourg.id,
			})

			const roots = [
				node("locality", "Luxembourg", 0, {
					placeID: `wof:${wofLuxembourg.id}`,
					lat: wofLuxembourg.lat,
					lon: wofLuxembourg.lon,
					metadata: { resolver_country: "LU" },
				}),
			]

			await applyLandmark(roots, "Luxembourg", lookup([osmHit]), null, {
				backend,
				order: "registers-first",
				corroborate: true,
			})

			expect(roots[0]!.lat).toBe(wofLuxembourg.lat)
			expect(roots[0]!.metadata?.["osm_place_source"]).toBeUndefined()

			expect(roots[0]!.metadata?.["place_corroboration"]).toMatchObject({
				status: "disputed",
				primary: { source: { source: "gazetteer:wof", release: null } },
				secondary: { source: { source: "openstreetmap:lu", release: null } },
			})
		})

		it("refuses bare non-Wikidata OSM places when POI layers prove the name is ambiguous", async () => {
			const urgentCare = hit({
				qid: "osm:N14140593904",
				name: "Urgent Care",
				kind: "venue",
				country: "US",
				lat: 39.7776,
				lon: -94.8027,
				sitelinks: 0,
				importance: 0.35,
			})

			const haast = hit({
				qid: "osm:W12345",
				name: "Haast Aerodrome",
				kind: "venue",
				country: "NZ",
				lat: -43.8667,
				lon: 169.04,
				sitelinks: 0,
				wikidata: "Q507683",
				importance: 0.65,
			})

			const ambiguousRoots = [node("venue", "Urgent Care", 0)]

			await applyLandmark(ambiguousRoots, "urgent care", lookup([urgentCare]), null, {
				backend,
				isAmbiguousPOIName: (name) => name.toLowerCase() === "urgent care",
			})

			expect(ambiguousRoots[0]!.placeID).toBeUndefined()
			expect(ambiguousRoots[0]!.lat).toBeUndefined()

			const wikidataRoots = [node("venue", "Haast Aerodrome", 0)]

			await applyLandmark(wikidataRoots, "Haast Aerodrome", lookup([haast]), null, {
				backend,
				isAmbiguousPOIName: () => true,
			})

			expect(wikidataRoots[0]!.placeID).toBe("openstreetmap:W12345")
			expect(wikidataRoots[0]!.lat).toBe(haast.lat)
		})

		it("answers an unresolved leading settlement from OSM inside a resolved admin context (Jabal Amman, Amman)", async () => {
			const osmHit = hit({
				qid: "osm:N5628210121",
				name: "Jabal Amman",
				kind: "settlement",
				country: "JO",
				lat: 31.9507,
				lon: 35.9215,
				sitelinks: 0,
				concordedWOFID: null,
			})

			const roots = [
				node("venue", "Jabal Amman", 0),
				node("region", "Amman", 13, {
					placeID: "wof:85672627",
					lat: 31.544,
					lon: 36.327,
					metadata: {
						resolver_country: "JO",
						resolver_bbox: { minLat: 31.1, maxLat: 32.1, minLon: 35.7, maxLon: 37.3 },
					},
				}),
			]

			await applyLandmark(roots, "Jabal Amman, Amman", lookup([osmHit]), null, {
				backend,
				order: "registers-first",
				corroborate: false,
			})

			expect(roots[0]!.tag).toBe("locality")
			expect(roots[0]!.placeID).toBe("openstreetmap:N5628210121")
			expect(roots[0]!.lat).toBeCloseTo(31.9507, 4)
			expect(roots[0]!.metadata?.["osm_place_source"]).toBe("openstreetmap:jo")
		})

		it("does not overwrite a resolved WOF locality child inside a country node (Sydney, Australia)", async () => {
			const osmHit = hit({
				qid: "osm:N13766899",
				name: "Sydney",
				kind: "settlement",
				country: "AU",
				lat: -33.8698,
				lon: 151.2083,
				sitelinks: 0,
				concordedWOFID: 101_933_229,
			})

			const localityChild = node("locality", "Sydney", 0, {
				placeID: "wof:101933229",
				lat: -33.8678,
				lon: 151.2073,
				metadata: { resolver_country: "AU" },
			})

			const roots = [
				node("country", "Australia", 8, {
					placeID: "wof:85632793",
					lat: -25,
					lon: 133,
					metadata: { resolver_country: "AU" },
					children: [localityChild],
				}),
			]

			await applyLandmark(roots, "Sydney, Australia", lookup([osmHit]), null, {
				backend,
				order: "registers-first",
				corroborate: false,
			})

			expect(roots[0]!.tag).toBe("country")
			expect(roots[0]!.children[0]!.placeID).toBe("wof:101933229")
			expect(roots[0]!.children[0]!.lat).toBe(-33.8678)
		})

		it("answers a bare single-cluster concorded OSM settlement when candidate.db missed (СПб) while refusing category words and unconcorded noise", async () => {
			const spbNode = hit({
				qid: "osm:N27490597",
				name: "Saint Petersburg",
				kind: "settlement",
				country: "RU",
				lat: 59.9387,
				lon: 30.3162,
				sitelinks: 0,
				concordedWOFID: 85_688_069,
			})

			const spbRel = hit({
				qid: "osm:R421007",
				name: "Saint Petersburg",
				kind: "settlement",
				country: "RU",
				lat: 59.939,
				lon: 30.3158,
				sitelinks: 0,
				concordedWOFID: 85_688_069,
			})

			const spbRoots = [node("locality", "СПб", 0)]

			await applyLandmark(spbRoots, "СПб", lookup([spbNode, spbRel]), null, {
				backend,
				order: "registers-first",
				corroborate: false,
				isVenueCategoryWord: (token) => token.toLowerCase() === "hospital",
			})

			expect(spbRoots[0]!.placeID).toBe("openstreetmap:N27490597")
			expect(spbRoots[0]!.lat).toBeCloseTo(59.9387, 4)

			const hospitalHit = hit({
				qid: "osm:N52249809",
				name: "Hospital",
				kind: "settlement",
				country: "IE",
				lat: 52.473,
				lon: -8.431,
				sitelinks: 0,
				concordedWOFID: 101_805_987,
			})

			const hospitalRoots = [node("venue", "hospital", 0)]

			await applyLandmark(hospitalRoots, "hospital", lookup([hospitalHit]), null, {
				backend,
				order: "registers-first",
				corroborate: false,
				isVenueCategoryWord: (token) => token.toLowerCase() === "hospital",
			})

			expect(hospitalRoots[0]!.placeID).toBeUndefined()

			const supermarketHit = hit({
				qid: "osm:N3096453702",
				name: "Supermarket",
				kind: "settlement",
				country: "LR",
				lat: 6.3,
				lon: -10.8,
				sitelinks: 0,
				concordedWOFID: null,
			})

			const marketRoots = [node("venue", "supermarket", 0)]

			await applyLandmark(marketRoots, "supermarket", lookup([supermarketHit]), null, {
				backend,
				order: "registers-first",
				corroborate: false,
			})

			expect(marketRoots[0]!.placeID).toBeUndefined()
		})
	})
})
