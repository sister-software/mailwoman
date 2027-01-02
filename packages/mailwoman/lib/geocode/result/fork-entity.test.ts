// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The fork→entity probe's conditions (`fork-entity.ts`), each against a stub lookup.
 *
 *   The savile row hijack guard is the required one: poi.db really does hold exactly one poi
 *   whose name is `savile row`, and without check 2 the famous London street would resolve
 *   to it — the board row `gb-fork-entity-savile-row-guard` tracks the live behavior.
 *   This test is the blocking half.
 */

import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	applyEntityTiers,
	nameDroppingRescoreToWithdraw,
	probeForkEntity,
	probeLandmarkEntity,
	probeVenueHeadAndStreet,
	probeVenueNearAnchor,
	probeVenueNearAnchorFolded,
	repickLocalityByVenue,
	venueAnchorRadiusM,
	type ForkEntityProbeOpts,
} from "#geocode/result/fork-entity"
import { isAmbiguousPOIName, isLandmarkPOICategory } from "#geocode/result/fork-entity/answer"
import type { POIExecutorLookup } from "#poi"

/**
 * A stub over fixed rows: FTS-ish name matching (case-folded substring), same hit shape as POILookup.
 */
function stubLookup(
	rows: Array<{
		name: string
		categoryID?: string
		lat: number
		lon: number
		country?: string
		confidence?: number
		street?: string
	}>
): POIExecutorLookup {
	return {
		search: (query) => {
			const needle = (query.name ?? "").toLowerCase()

			return rows
				.filter((r) => r.name.toLowerCase().includes(needle.split(" ")[0] ?? needle))
				.slice(0, query.limit ?? 10)
				.map((r) => ({
					name: r.name,
					categoryID: r.categoryID ?? null,
					brandWikidata: null,
					latitude: r.lat,
					longitude: r.lon,
					country: r.country ?? "FR",
					confidence: r.confidence ?? 0.9,
					gersID: null,
					distanceM: null,
					...(r.street !== undefined ? { street: r.street } : {}),
				}))
		},
	}
}

const NO_GENERICS: ForkEntityProbeOpts["isStreetGeneric"] = () => false

/**
 * The morphology stub the hijack guard uses.
 * The real FST answers exactly this for these tokens.
 */
const REAL_GENERICS: ForkEntityProbeOpts["isStreetGeneric"] = (token) =>
	["row", "straße", "via", "vía", "rue", "street", "parade"].includes(token)

describe("repickLocalityByVenue (two towns of one name in a state, #3057)", () => {
	// Anderson, Alabama: the resolver's pick (341 people) and the runner-up (255 people)
	// where the post office stands.
	const PICKED = { lat: 34.07121, lon: -85.92136 }
	const RUNNER_UP = { name: "Anderson", placetype: "locality", country: "US", lat: 34.920591, lon: -87.269247 }

	function roots(): AddressNode[] {
		return [
			{ tag: "venue", value: "Anderson Post Office", start: 0, end: 20, confidence: 0.9, children: [] },
			{
				tag: "locality",
				value: "Anderson",
				start: 22,
				end: 30,
				confidence: 0.9,
				children: [],
				...PICKED,
				placeID: "wof:1125973425",
				source: "resolver",
				metadata: { resolver_name: "Anderson", resolver_country: "US" },
				alternatives: [{ ...RUNNER_UP, id: 85_914_015, score: 1, exactMatch: true }],
			},
		]
	}

	const postOffice = { name: "Anderson Post Office", lat: 34.925339, lon: -87.268185, country: "US" }

	it("moves the locality to the runner-up that has the venue nearby", () => {
		const tree = roots()
		const moved = repickLocalityByVenue(tree, { poiLookup: stubLookup([postOffice]) })
		const locality = tree[1]!

		expect(moved).toBe(true)
		expect(locality.placeID).toBe("wof:85914015")
		expect(locality.lat).toBeCloseTo(RUNNER_UP.lat, 5)
	})

	it("keeps the pick when the venue is near it", () => {
		const tree = roots()
		const nearPick = { ...postOffice, lat: PICKED.lat, lon: PICKED.lon }

		expect(repickLocalityByVenue(tree, { poiLookup: stubLookup([nearPick]) })).toBe(false)
		expect(tree[1]!.placeID).toBe("wof:1125973425")
	})
})

describe("probeForkEntity", () => {
	it("resolves the worldwide-unique exact-name entity (the COMER case)", () => {
		const lookup = stubLookup([
			{ name: "COMER parís.méxico", categoryID: "mexican_restaurant", lat: 48.87735, lon: 2.3516, confidence: 0.9888 },
			{ name: "Comer Park", categoryID: "park", lat: 33.9, lon: -83.1, country: "US" },
		])

		const hit = probeForkEntity("COMER parís.méxico", { lookup, isStreetGeneric: NO_GENERICS })

		expect(hit).not.toBeNull()
		expect(hit!.categoryID).toBe("mexican_restaurant")
		expect(hit!.latitude).toBeCloseTo(48.87735, 4)
	})

	it("THE HIJACK GUARD: a street-generic token stands the probe down even with a unique entity", () => {
		// poi.db's real state: exactly one poi has the name 'savile row'.
		// Without check 2 this would resolve.
		const lookup = stubLookup([{ name: "Savile Row", categoryID: "clothing_store", lat: 51, lon: -2, country: "GB" }])

		expect(probeForkEntity("Savile Row", { lookup, isStreetGeneric: REAL_GENERICS })).toBeNull()
	})

	it("abstains when no entity bears the exact name (FTS partials are not the entity)", () => {
		const lookup = stubLookup([{ name: "Comer Park", categoryID: "park", lat: 33.9, lon: -83.1, country: "US" }])

		expect(probeForkEntity("COMER parís.méxico", { lookup, isStreetGeneric: NO_GENERICS })).toBeNull()
	})

	it("abstains when two distinct entities share the name (no anchor to break the tie)", () => {
		const lookup = stubLookup([
			{ name: "La Terraza", lat: 48.87, lon: 2.35 },
			{ name: "La Terraza", lat: 40.42, lon: -3.7, country: "ES" },
		])

		expect(probeForkEntity("La Terraza", { lookup, isStreetGeneric: NO_GENERICS })).toBeNull()
	})

	it("collapses duplicate rows of ONE physical venue and keeps the more confident row", () => {
		// Two ingest rows ~60 m apart — one venue rather than two entities.
		const lookup = stubLookup([
			{ name: "La Terraza", lat: 48.8773, lon: 2.3516, confidence: 0.7 },
			{ name: "La Terraza", lat: 48.8778, lon: 2.3519, confidence: 0.95 },
		])

		const hit = probeForkEntity("La Terraza", { lookup, isStreetGeneric: NO_GENERICS })

		expect(hit).not.toBeNull()
		expect(hit!.confidence).toBe(0.95)
	})
})

describe("probeVenueNearAnchor (#1684's venue tier)", () => {
	const LONDON = { lat: 51.5074, lon: -0.1278 }

	it("answers the single exact-name entity near the anchor — local uniqueness, not worldwide", () => {
		const lookup = stubLookup([
			// The local bearer plus an entity with the same name in another city:
			// the fork probe would abstain on this pair.
			// The anchored probe must not abstain, because the anchor separates them.
			{ name: "Nine Elms Tavern", categoryID: "pub", lat: 51.48223, lon: -0.13718, country: "GB" },
			{ name: "Nine Elms Tavern", categoryID: "pub", lat: 40.7, lon: -74, country: "US" },
		])

		const hit = probeVenueNearAnchor("Nine Elms Tavern", LONDON, { lookup })

		expect(hit?.latitude).toBeCloseTo(51.48223)
		expect(hit?.country).toBe("GB")
	})

	it("abstains when TWO same-named entities sit inside the check — a metro-local ambiguity", () => {
		const lookup = stubLookup([
			{ name: "The Red Lion", lat: 51.51, lon: -0.12, country: "GB" },
			{ name: "The Red Lion", lat: 51.52, lon: -0.2, country: "GB" },
		])

		expect(probeVenueNearAnchor("The Red Lion", LONDON, { lookup })).toBeNull()
	})

	it("honors a tightened reach — a unit-postcode anchor refuses the namesake 9.9 km away", () => {
		// The board row: the walk answered "University of Chichester, Bognor Regis"
		// to its unit postcode, 80 m from the campus.
		// It is the only entity with the same name in the metro was the other campus, 9.87 km away.
		// Under the locality reach that entity is locally unique and replaces a better answer.
		const bognor = { lat: 50.7876, lon: -0.6717 }
		const lookup = stubLookup([{ name: "University of Chichester", lat: 50.8455, lon: -0.7756, country: "GB" }])

		expect(probeVenueNearAnchor("University of Chichester", bognor, { lookup })?.country).toBe("GB")
		expect(probeVenueNearAnchor("University of Chichester", { ...bognor, radiusM: 1000 }, { lookup })).toBeNull()
		expect(probeVenueNearAnchorFolded("University of Chichester", { ...bognor, radiusM: 1000 }, { lookup })).toBeNull()
	})

	it("abstains when the only exact bearer is beyond the check — another city's venue never contests", () => {
		const lookup = stubLookup([{ name: "Nine Elms Tavern", lat: 40.7, lon: -74, country: "US" }])

		expect(probeVenueNearAnchor("Nine Elms Tavern", LONDON, { lookup })).toBeNull()
	})

	it("requires exact name-key equality — an FTS partial is not the venue", () => {
		const lookup = stubLookup([{ name: "Nine Elms Tavern and Grill", lat: 51.48, lon: -0.13, country: "GB" }])

		expect(probeVenueNearAnchor("Nine Elms Tavern", LONDON, { lookup })).toBeNull()
	})

	it("collapses duplicate rows of one physical venue before judging uniqueness", () => {
		const lookup = stubLookup([
			{ name: "Africa House", lat: 51.51691, lon: -0.11956, confidence: 0.95, country: "GB" },
			{ name: "Africa House", lat: 51.51692, lon: -0.11957, confidence: 0.9, country: "GB" },
		])

		const hit = probeVenueNearAnchor("Africa House", LONDON, { lookup })

		expect(hit?.confidence).toBe(0.95)
	})
})

describe("probeVenueNearAnchorFolded (the qualifier-folding second leg)", () => {
	const LONDON = { lat: 51.5074, lon: -0.1278 }
	const ROCHESTER = { lat: 51.36, lon: 0.44 }

	it("matches the query's decorated form against the row's differently-decorated one — the Mischicks class", () => {
		const lookup = stubLookup([
			{ name: "Mischicks Day Spa - St Andrews Lakes", lat: 51.35984, lon: 0.43781, country: "GB" },
		])

		const hit = probeVenueNearAnchorFolded("Mischicks Day Spa - St Andrews Lakes - Rochester, Kent", ROCHESTER, {
			lookup,
		})

		expect(hit?.latitude).toBeCloseTo(51.35984)
	})

	it("never second-guesses an exact hit — the exact leg runs first", () => {
		const lookup = stubLookup([
			{ name: "Nine Elms Tavern", lat: 51.48223, lon: -0.13718, country: "GB", confidence: 0.99 },
			// A folded-comparable decoy the second leg would also accept.
			{ name: "Nine Elms Tavern - Riverside", lat: 51.49, lon: -0.14, country: "GB", confidence: 0.5 },
		])

		const hit = probeVenueNearAnchorFolded("Nine Elms Tavern", LONDON, { lookup })

		expect(hit?.confidence).toBe(0.99)
	})

	it("drops a leading word when the rest names one venue near the anchor", () => {
		const MANCHESTER = { lat: 53.4714, lon: -2.2448 }
		const lookup = stubLookup([{ name: "Manchester Art Gallery", lat: 53.4786, lon: -2.2417, country: "GB" }])

		expect(probeVenueNearAnchorFolded("The Manchester Art Gallery", MANCHESTER, { lookup })?.latitude).toBeCloseTo(
			53.4786
		)
	})

	it("refuses a remainder that holds a street-type word", () => {
		const lookup = stubLookup([{ name: "Old Street", lat: 51.5257, lon: -0.0877, country: "GB" }])

		expect(probeVenueNearAnchorFolded("UTEA Old Street", LONDON, { lookup, isStreetGeneric: REAL_GENERICS })).toBeNull()
	})

	it("strips a comma-delimited unit prefix and matches a dual-use mall head when category confirms it", () => {
		const BENGALURU = { lat: 12.9705, lon: 77.6048 }

		const lookup = stubLookup([
			{ name: "Orion Mall", lat: 13.01102, lon: 77.55481, country: "IN", categoryID: "shopping_mall" },
		])

		const generics = (token: string) => token === "mall" || REAL_GENERICS(token)

		const confirmMall = (name: string, categoryID: string | null) =>
			name.toLowerCase().endsWith("mall") && (categoryID === "shopping_mall" || categoryID === "shop:mall")

		for (const input of ["UG-K06, ORION MALL", "UG-K06,ORION MALL", "Shop 4, ORION MALL"]) {
			const hit = probeVenueNearAnchorFolded(input, BENGALURU, {
				lookup,
				country: "IN",
				isStreetGeneric: generics,
				confirmDualUseVenueHead: confirmMall,
			})

			expect(hit?.latitude).toBeCloseTo(13.01102)
			expect(hit?.name).toBe("Orion Mall")
		}
	})

	it("abstains on a dual-use mall head when the POI row lacks a confirming category", () => {
		const BENGALURU = { lat: 12.9705, lon: 77.6048 }
		const generics = (token: string) => token === "mall" || REAL_GENERICS(token)

		const confirmMall = (name: string, categoryID: string | null) =>
			name.toLowerCase().endsWith("mall") && categoryID === "shopping_mall"

		for (const categoryID of [null, "parking"] as const) {
			const lookup = stubLookup([
				{
					name: "Orion Mall",
					lat: 13.01102,
					lon: 77.55481,
					country: "IN",
					...(categoryID ? { categoryID } : {}),
				},
			])

			expect(
				probeVenueNearAnchorFolded("UG-K06, ORION MALL", BENGALURU, {
					lookup,
					country: "IN",
					isStreetGeneric: generics,
					confirmDualUseVenueHead: confirmMall,
				})
			).toBeNull()
		}
	})

	it("keeps the leading word when only one word would remain", () => {
		const lookup = stubLookup([{ name: "Ivy", lat: 51.5121, lon: -0.1281, country: "GB" }])

		expect(probeVenueNearAnchorFolded("The Ivy", LONDON, { lookup })).toBeNull()
	})

	it("abstains when the folded head matches TWO local entities — the chain-branch class", () => {
		// The query's decoration exists on no row (the exact leg abstains), and the folded
		// head matches both metro branches — an ambiguity in the data.
		// A query naming an existing branch verbatim is the exact leg's win rather than this leg's problem.
		const lookup = stubLookup([
			{ name: "The North Face - Covent Garden", lat: 51.512, lon: -0.123, country: "GB" },
			{ name: "The North Face - Oxford Street", lat: 51.515, lon: -0.141, country: "GB" },
		])

		expect(probeVenueNearAnchorFolded("The North Face - Long Acre", LONDON, { lookup })).toBeNull()
	})

	it("refuses a one-token head — a bare article matches everything and means nothing", () => {
		const lookup = stubLookup([{ name: "The - Bar", lat: 51.51, lon: -0.12, country: "GB" }])

		expect(probeVenueNearAnchorFolded("The - Unrelated Qualifier", LONDON, { lookup })).toBeNull()
	})

	it("handles long decorations without regex backtracking", () => {
		const lookup = stubLookup([])
		const decoration = "x".repeat(100_000)

		expect(probeVenueNearAnchorFolded(`Mischicks Day Spa - ${decoration}`, LONDON, { lookup })).toBeNull()
	})
})

describe("venueAnchorRadiusM (the reach the anchor's grade allows)", () => {
	const ANSWER = { lat: 50.7876, lon: -0.6717 }

	function node(partial: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
		return { start: 0, end: 0, confidence: 1, children: [], ...partial }
	}

	it("tightens to 1 km when the answer IS a unit-grade postcode hit", () => {
		const roots = [
			node({ tag: "locality", value: "Bognor Regis", lat: 50.78, lon: -0.68 }),
			node({ tag: "postcode", value: "PO21 1HR", ...ANSWER, metadata: { resolver_name: "PO21 1HR" } }),
		]

		expect(venueAnchorRadiusM(ANSWER, roots)).toBe(1000)
	})

	it("keeps the locality reach for an AREA-grade hit — an outward district is a centroid, not a door", () => {
		const roots = [node({ tag: "postcode", value: "PO21", ...ANSWER, metadata: { resolver_name: "PO21" } })]

		expect(venueAnchorRadiusM(ANSWER, roots)).toBe(30_000)
	})

	it("keeps the locality reach when the postcode node is not the answer — the locality centroid won", () => {
		const roots = [
			node({ tag: "locality", value: "Bognor Regis", ...ANSWER }),
			node({ tag: "postcode", value: "PO21 1HR", lat: 50.79, lon: -0.67, metadata: { resolver_name: "PO21 1HR" } }),
		]

		expect(venueAnchorRadiusM(ANSWER, roots)).toBe(30_000)
	})

	it("keeps the locality reach with no postcode node at all", () => {
		expect(venueAnchorRadiusM(ANSWER, [node({ tag: "locality", value: "Bognor Regis", ...ANSWER })])).toBe(30_000)
	})
})

describe("applyEntityTiers for an unresolved input with no venue span", () => {
	const station = stubLookup([
		{ name: "渋谷駅", categoryID: "train_station", lat: 35.65808, lon: 139.7017647, country: "JP" },
	])

	const unresolvedLocality = (): Parameters<typeof applyEntityTiers>[0] => ({
		lat: null,
		lon: null,
		resolution_tier: null,
		countryCode: null,
		venue: null,
		entity: null,
		admin_coherence: null,
		locality: "渋谷駅",
	})

	it("answers the whole input from the one entity that holds its name", () => {
		const result = unresolvedLocality()

		applyEntityTiers(result, [], "渋谷駅", [], { poiLookup: station, isStreetGeneric: NO_GENERICS })

		expect(result.lat).toBe(35.65808)
		expect(result.entity?.name).toBe("渋谷駅")
		expect(result.locality).toBe("渋谷駅")
	})

	it("leaves a bare street to the street parse even when a POI holds its name", () => {
		const shop = stubLookup([{ name: "Rodeo Drive", categoryID: "shopping", lat: 34.07, lon: -118.4, country: "US" }])
		const result = { ...unresolvedLocality(), locality: null, street: "Rodeo Drive" }

		applyEntityTiers(result, [], "Rodeo Drive", [], {
			poiLookup: shop,
			isStreetGeneric: (token) => token === "drive",
		})

		expect(result.lat).toBeNull()
		expect(result.street).toBe("Rodeo Drive")
	})
})

describe("applyEntityTiers for a parsed venue with no coordinate", () => {
	const unplaced = (venue: string): Parameters<typeof applyEntityTiers>[0] => ({
		lat: null,
		lon: null,
		resolution_tier: null,
		countryCode: null,
		venue,
		entity: null,
		admin_coherence: null,
	})

	const palace = stubLookup([
		{ name: "Buckingham Palace", categoryID: "park", lat: 51.500274, lon: -0.14507, country: "GB" },
	])

	it("places the venue through the exact-name probe", () => {
		const result = unplaced("Buckingham Palace")

		applyEntityTiers(result, [], "Buckingham Palace", [], {
			poiLookup: palace,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBe(51.500274)
		expect(result.entity?.name).toBe("Buckingham Palace")
	})

	it("abstains when two entities share the venue name", () => {
		const twoPalaces = stubLookup([
			{ name: "Thai Palace", lat: 51.5, lon: -0.1, country: "GB" },
			{ name: "Thai Palace", lat: 53.48, lon: -2.24, country: "GB" },
		])

		const result = unplaced("Thai Palace")

		applyEntityTiers(result, [], "Thai Palace", [], {
			poiLookup: twoPalaces,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.lat).toBeNull()
	})

	const twoTaverns = stubLookup([
		{ name: "Nine Elms Tavern", categoryID: "pub", lat: 51.48223, lon: -0.13718, country: "GB" },
		{ name: "Nine Elms Tavern", categoryID: "pub", lat: 40.7, lon: -74, country: "US" },
	])

	it("leaves a worldwide-ambiguous name to the anchored refinement, which answers from an admin anchor", () => {
		const bare = unplaced("Nine Elms Tavern")

		applyEntityTiers(bare, [], "Nine Elms Tavern", [], {
			poiLookup: twoTaverns,
			isStreetGeneric: NO_GENERICS,
		})

		// The anchor-free probe abstains on two bearers, and the refinement has no anchor to read.
		expect(bare.lat).toBeNull()
		expect(bare.resolution_tier).toBeNull()

		const anchored = { ...unplaced("Nine Elms Tavern"), lat: 51.5074, lon: -0.1278, resolution_tier: "admin" }

		applyEntityTiers(anchored, [], "Nine Elms Tavern, London", [], {
			poiLookup: twoTaverns,
			isStreetGeneric: NO_GENERICS,
		})

		// A placed result skips the anchor-free probe.
		// The refinement answers from the admin anchor.
		expect(anchored.resolution_tier).toBe("venue")
		expect(anchored.lat).toBeCloseTo(51.48223)
		expect(anchored.entity?.country).toBe("GB")
	})

	it("refines a postcode-tier answer to the venue, as it does an admin one", () => {
		const anchored = { ...unplaced("Nine Elms Tavern"), lat: 51.4801, lon: -0.1335, resolution_tier: "postcode" }

		applyEntityTiers(anchored, [], "Nine Elms Tavern, London SW11 8AY", [], {
			poiLookup: twoTaverns,
			isStreetGeneric: NO_GENERICS,
		})

		expect(anchored.resolution_tier).toBe("venue")
		expect(anchored.lat).toBeCloseTo(51.48223)
	})
})

describe("nameDroppingRescoreToWithdraw (a sub-span that drops a word of the name)", () => {
	const MANCHESTER = { lat: 53.4794892, lon: -2.2451148 }

	const rescued = (locality: string, dropsName: boolean): AddressNode => ({
		tag: "locality",
		value: locality,
		start: 4,
		end: 4 + locality.length,
		confidence: 0.5,
		children: [],
		...MANCHESTER,
		metadata: { span_rescore: true, rescore_drops_name: dropsName },
	})

	const answeredBy = (venue: string) => ({
		...MANCHESTER,
		resolution_tier: "admin" as string | null,
		venue: venue as string | null,
	})

	const gallery = stubLookup([
		{
			name: "The Manchester Art Gallery",
			categoryID: "art_gallery",
			lat: 53.47859765,
			lon: -2.24165836,
			country: "GB",
		},
	])

	it("keeps the locality when it scopes a venue that answers near it", () => {
		const roots = [rescued("Manchester", true)]

		expect(
			nameDroppingRescoreToWithdraw(answeredBy("The Manchester Art Gallery"), roots, {
				poiLookup: gallery,
				isStreetGeneric: NO_GENERICS,
			})
		).toBeNull()

		const result = {
			...answeredBy("The Manchester Art Gallery"),
			countryCode: "GB",
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(result, [], "The Manchester Art Gallery", roots, {
			poiLookup: gallery,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(53.47859765)
	})

	it("withdraws the locality when no venue answers near it, so the fork probe can read the whole input", () => {
		const roots = [rescued("Manchester", true)]
		const restaurant = stubLookup([{ name: "Manchester Grill", lat: 48.87, lon: 2.35, country: "FR" }])

		expect(
			nameDroppingRescoreToWithdraw(answeredBy("Manchester Grill"), roots, {
				poiLookup: restaurant,
				isStreetGeneric: NO_GENERICS,
			})
		).toBe(roots[0])

		// With the locality withdrawn the result has no coordinate, and the declared-fork probe answers.
		const result = {
			lat: null,
			lon: null,
			resolution_tier: null,
			countryCode: null,
			venue: "Manchester Grill",
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(result, [{ code: "declared_fork" }], "Manchester Grill", [], {
			poiLookup: restaurant,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.lat).toBeCloseTo(48.87)
	})

	it("keeps a locality that drops no word of the name", () => {
		expect(
			nameDroppingRescoreToWithdraw(answeredBy("Evergreen Cemetery"), [rescued("Manchester", false)], {
				poiLookup: stubLookup([]),
				isStreetGeneric: NO_GENERICS,
			})
		).toBeNull()
	})

	it("keeps the locality when a later tier answered instead of it", () => {
		const result = { ...answeredBy("Manchester Grill"), resolution_tier: "address_point" }

		expect(
			nameDroppingRescoreToWithdraw(result, [rescued("Manchester", true)], {
				poiLookup: stubLookup([]),
				isStreetGeneric: NO_GENERICS,
			})
		).toBeNull()
	})
})

describe("the Empire State Building pair (#2570)", () => {
	const NEW_YORK = { lat: 40.7127281, lon: -74.0060152 }

	// The poi.db rows of 2026-10-14: two exact rows 3.7 km apart, the Upper East Side
	// row holding the higher confidence, four decorated rows beside the Midtown row,
	// and the Brooklyn office the leading-word retry reaches through `State Building`.
	const manhattan = stubLookup([
		{
			name: "Empire State Building",
			categoryID: "historic_site",
			lat: 40.7807201,
			lon: -73.9608153,
			country: "US",
			confidence: 0.972,
		},
		{
			name: "Empire State Building",
			categoryID: "historic_site",
			lat: 40.749143,
			lon: -73.986621,
			country: "US",
			confidence: 0.951,
		},
		{
			name: "Empire State Building - 102nd Floor",
			categoryID: "historic_site",
			lat: 40.7568177,
			lon: -73.9858098,
			country: "US",
		},
		{ name: "Virgo Business Centers at The Empire State Building", lat: 40.748463, lon: -73.985718, country: "US" },
		{
			name: "Hampton Inn Manhattan-35th Street and Empire State Building",
			categoryID: "hotel",
			lat: 40.7502467,
			lon: -73.9864683,
			country: "US",
		},
		{ name: "State Building", categoryID: "government_office", lat: 40.685626, lon: -73.97563, country: "US" },
	])

	it("picks the exact row the decorated rows sit beside over the more confident exact row, with no anchor", () => {
		const hit = probeForkEntity("Empire State Building", { lookup: manhattan, isStreetGeneric: NO_GENERICS })

		expect(hit?.latitude).toBeCloseTo(40.749143)
		expect(hit?.confidence).toBe(0.951)
	})

	it("picks the corroborated exact row near the anchor rather than the partial-name row", () => {
		const hit = probeVenueNearAnchorFolded("Empire State Building", NEW_YORK, {
			lookup: manhattan,
			isStreetGeneric: NO_GENERICS,
		})

		expect(hit?.name).toBe("Empire State Building")
		expect(hit?.latitude).toBeCloseTo(40.749143)
	})

	it("abstains among exact rows with no decorated row beside either, and never falls through to a partial name", () => {
		const bare = stubLookup([
			{ name: "Empire State Building", lat: 40.7807201, lon: -73.9608153, country: "US" },
			{ name: "Empire State Building", lat: 40.749143, lon: -73.986621, country: "US" },
			{ name: "State Building", lat: 40.685626, lon: -73.97563, country: "US" },
		])

		expect(
			probeVenueNearAnchorFolded("Empire State Building", NEW_YORK, { lookup: bare, isStreetGeneric: NO_GENERICS })
		).toBeNull()

		expect(probeForkEntity("Empire State Building", { lookup: bare, isStreetGeneric: NO_GENERICS })).toBeNull()
	})

	function placed(locality: string, lat: number, lon: number): AddressNode {
		return { start: 0, end: locality.length, confidence: 0.7, children: [], tag: "locality", value: locality, lat, lon }
	}

	const adminAnswer = (locality: string, lat: number, lon: number) => ({
		lat,
		lon,
		resolution_tier: "admin" as string | null,
		countryCode: "US" as string | null,
		venue: null as string | null,
		entity: null,
		admin_coherence: null,
		locality: locality as string | null,
		region: "Building" as string | null,
		components: { locality, region: "Building" } as Record<string, string | undefined>,
		hierarchy: [{ tag: "locality", name: locality }] as unknown[],
	})

	it("answers a bare landmark from the POI layer when the admin race matched its first word only", () => {
		const result = adminAnswer("Empire", 37.644839, -120.902851)

		// The morphology FST accepts `building` as a street type, and the fork
		// probe's guard refuses the name for it.
		// The landmark probe reads the name without that guard.
		applyEntityTiers(result, [], "Empire State Building", [placed("Empire", 37.644839, -120.902851)], {
			poiLookup: manhattan,
			isStreetGeneric: (token) => token === "building",
			kind: "landmark",
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(40.749143)
		expect(result.venue).toBe("Empire State Building")
		expect(result.locality).toBeNull()
		expect(result.region).toBeNull()
		expect(result.components).toEqual({ venue: "Empire State Building" })
		expect(result.hierarchy).toEqual([])
	})

	it("answers from the POI layer when the parse reads the whole input as one venue", () => {
		const result = { ...adminAnswer("Empire", 37.644839, -120.902851), venue: "Empire State Building" as string | null }

		applyEntityTiers(result, [], "Empire State Building", [placed("Empire", 37.644839, -120.902851)], {
			poiLookup: manhattan,
			isStreetGeneric: NO_GENERICS,
			kind: "landmark",
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(40.749143)
		expect(result.locality).toBeNull()
	})

	it("leaves the near-anchor search to a venue span shorter than the input", () => {
		const result = {
			...adminAnswer("New York", 40.7127281, -74.0060152),
			venue: "Empire State Building" as string | null,
		}

		applyEntityTiers(result, [], "Empire State Building, New York", [placed("New York", 40.7127281, -74.0060152)], {
			poiLookup: manhattan,
			isStreetGeneric: NO_GENERICS,
			kind: "landmark",
		})

		expect(result.locality).toBe("New York")
		expect(result.lat).toBeCloseTo(40.749143)
	})

	it("drops a row whose category disagrees with the name, and keeps the near-anchor answer open", () => {
		const detroit = stubLookup([
			{ name: "Detroit Metro Airport", categoryID: "travel_service", lat: 42.601546, lon: -83.430802, country: "US" },
			{
				name: "Detroit Metro Airport - Delta Mcnamara Terminal",
				categoryID: "airport",
				lat: 42.2103198,
				lon: -83.3561039,
				country: "US",
			},
		])

		const result = { ...adminAnswer("Detroit", 42.398648, -83.164558), venue: "Detroit Metro Airport" as string | null }

		applyEntityTiers(result, [], "Detroit Metro Airport", [placed("Detroit", 42.398648, -83.164558)], {
			poiLookup: detroit,
			isStreetGeneric: NO_GENERICS,
			rowFitsVenueHead: (_name, categoryID) => categoryID === "airport",
			kind: "landmark",
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(42.2103198)
		expect(result.locality).toBe("Detroit")
	})

	it("keeps an admin answer whose resolved node covers the whole input", () => {
		const city = stubLookup([{ name: "Empire City", categoryID: "casino", lat: 40.9, lon: -73.86, country: "US" }])
		const result = adminAnswer("Empire City", 41, -74)

		applyEntityTiers(result, [], "Empire City", [placed("Empire City", 41, -74)], {
			poiLookup: city,
			isStreetGeneric: NO_GENERICS,
			kind: "landmark",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.locality).toBe("Empire City")
	})

	it("runs the bare-landmark probe for the landmark kind only", () => {
		const result = adminAnswer("Empire", 37.644839, -120.902851)

		applyEntityTiers(result, [], "Empire State Building", [placed("Empire", 37.644839, -120.902851)], {
			poiLookup: manhattan,
			isStreetGeneric: NO_GENERICS,
			kind: "locality_only",
		})

		expect(result.resolution_tier).toBe("admin")
	})
})

describe("applyEntityTiers for a foreign-script admin winner (#3565)", () => {
	const mountTaborIL = stubLookup([
		{ name: "הר תבור", categoryID: "mountain", lat: 32.68625, lon: 35.392917, country: "IL" },
	])

	const bareAdminResult = (name: string) => ({
		lat: 43.348996 as number | null,
		lon: -72.928151 as number | null,
		resolution_tier: "admin" as string | null,
		countryCode: "US" as string | null,
		venue: null as string | null,
		entity: null,
		admin_coherence: null,
		locality: name as string | null,
		region: null as string | null,
		postcode: null as string | null,
		street: null as string | null,
		house_number: null as string | null,
		components: { locality: name } as Record<string, string | undefined>,
		hierarchy: [{ tag: "locality", name: "Mount Tabor" }] as unknown[],
	})

	const adminNode = (value: string, role?: string): AddressNode => ({
		tag: "locality",
		value,
		start: 0,
		end: value.length,
		confidence: 0.9,
		children: [],
		lat: 43.348996,
		lon: -72.928151,
		placeID: "wof:404527057",
		...(role ? { metadata: { resolver_name_role: role } } : {}),
	})

	it("lets the entity probe replace a bare foreign-script admin match when a landmark matches", () => {
		const result = bareAdminResult("הר תבור")

		applyEntityTiers(result, [], "הר תבור", [adminNode("הר תבור", "foreign-script")], {
			poiLookup: mountTaborIL,
			isStreetGeneric: NO_GENERICS,
			kind: "vague",
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(32.68625)
		expect(result.countryCode).toBe("IL")
		expect(result.venue).toBe("הר תבור")
		expect(result.locality).toBeNull()
		expect(result.hierarchy).toEqual([])
	})

	it("keeps a bare foreign-script admin match when no entity matches", () => {
		const result = bareAdminResult("הר תבור")

		applyEntityTiers(result, [], "הר תבור", [adminNode("הר תבור", "foreign-script")], {
			poiLookup: stubLookup([]),
			isStreetGeneric: NO_GENERICS,
			kind: "vague",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(43.348996)
		expect(result.countryCode).toBe("US")
	})

	it("keeps a bare home-script admin match even when a same-named entity exists", () => {
		const result = bareAdminResult("הר תבור")

		applyEntityTiers(result, [], "הר תבור", [adminNode("הר תבור")], {
			poiLookup: mountTaborIL,
			isStreetGeneric: NO_GENERICS,
			kind: "vague",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(43.348996)
	})

	it("never overrides a qualified foreign-script admin match (הר תבור, ורמונט / Москва, Айдахо)", () => {
		const qualifiedRoots: AddressNode[] = [
			adminNode("הר תבור", "foreign-script"),
			{
				tag: "region",
				value: "ורמונט",
				start: 9,
				end: 15,
				confidence: 0.9,
				children: [],
				lat: 44,
				lon: -72.7,
				placeID: "wof:85688913",
			},
		]

		const result = { ...bareAdminResult("הר תבור"), region: "ורמונט" as string | null }

		applyEntityTiers(result, [], "הר תבור, ורמונט", qualifiedRoots, {
			poiLookup: mountTaborIL,
			isStreetGeneric: NO_GENERICS,
			kind: "locality_only",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(43.348996)
		expect(result.countryCode).toBe("US")

		// Even without a comma in parseInput, a region node in resolvedRoots marks the query as qualified.
		const noCommaResult = bareAdminResult("Москва")
		const moscowEntity = stubLookup([{ name: "Москва Айдахо", lat: 55.75, lon: 37.62, country: "RU" }])

		applyEntityTiers(
			noCommaResult,
			[],
			"Москва Айдахо",
			[
				adminNode("Москва", "foreign-script"),
				{ tag: "region", value: "Айдахо", start: 7, end: 13, confidence: 0.9, children: [] },
			],
			{
				poiLookup: moscowEntity,
				isStreetGeneric: NO_GENERICS,
				kind: "locality_only",
			}
		)

		expect(noCommaResult.resolution_tier).toBe("admin")
		expect(noCommaResult.lat).toBeCloseTo(43.348996)
	})

	it("keeps exact major-city cross-script exonyms instead of letting foreign POI or OSM venues hijack them (#3766)", () => {
		const cases = [
			{
				input: "ミュンヘン",
				city: { lat: 48.1521, lon: 11.5445, cc: "DE", sourceID: "locality:101748479", score: 6.17, importance: 0.811 },
				venue: { name: "ミュンヘン", categoryID: "restaurant", lat: 34.6927, lon: 135.7837, country: "JP" },
			},
			{
				input: "ロンドン",
				city: { lat: 51.4925, lon: -0.1093, cc: "GB", sourceID: "region:1880762729", score: 6.95, importance: 0.937 },
				venue: { name: "ロンドン", categoryID: "shop:tailor", lat: 34.6583, lon: 133.9205, country: "JP" },
			},
			{
				input: "برلين",
				city: { lat: 52.5249, lon: 13.407, cc: "DE", sourceID: "locality:101909779", score: 6.56, importance: 0.852 },
				venue: { name: "برلين", categoryID: "hotel", lat: 36.8668, lon: 43.0033, country: "IQ" },
			},
			{
				input: "Сан-Франциско",
				city: { lat: 37.778, lon: -122.4313, cc: "US", sourceID: "locality:85922583", score: 5.91, importance: 0.781 },
				venue: { name: "Сан-Франциско", categoryID: "tourism:hostel", lat: 55.7632, lon: 37.6341, country: "RU" },
			},
			{
				input: "ウィーン",
				city: { lat: 48.2028, lon: 16.3816, cc: "AT", sourceID: "region:85681667", score: 6.29, importance: 0.831 },
				venue: { name: "ウィーン", categoryID: "coffee_shop", lat: 36.5962, lon: 140.6542, country: "JP" },
			},
			{
				input: "パリ",
				city: { lat: 48.8587, lon: 2.3429, cc: "FR", sourceID: "locality:101751119", score: 6.33, importance: 0.897 },
				venue: { name: "パリ", categoryID: "japanese_restaurant", lat: 35.4476, lon: 139.6289, country: "JP" },
			},
			{
				input: "コペンハーゲン",
				city: {
					lat: 55.6984,
					lon: 12.5715,
					cc: "DK",
					sourceID: "localadmin:1159297727",
					score: 5.8,
					importance: 0.665,
				},
				venue: { name: "コペンハーゲン", categoryID: "hot_dog_restaurant", lat: 34.6428, lon: 135.1134, country: "JP" },
			},
			{
				input: "シカゴ",
				city: { lat: 41.879, lon: -87.6606, cc: "US", sourceID: "locality:85940195", score: 6.44, importance: 0.816 },
				venue: { name: "シカゴ", categoryID: "barber", lat: 32.8001, lon: 130.706, country: "JP" },
			},
			{
				input: "Лондон",
				city: { lat: 51.5096, lon: -0.0991, cc: "GB", sourceID: "locality:101750367", score: 6.94, importance: 0.936 },
				venue: { name: "Лондон", categoryID: "pub", lat: 54.7203, lon: 20.4849, country: "RU" },
			},
		]

		for (const c of cases) {
			const result = {
				...bareAdminResult(c.input),
				lat: c.city.lat as number | null,
				lon: c.city.lon as number | null,
				countryCode: c.city.cc as string | null,
			}

			const root: AddressNode = {
				tag: "locality",
				value: c.input,
				start: 0,
				end: c.input.length,
				confidence: 1,
				children: [],
				lat: c.city.lat,
				lon: c.city.lon,
				placeID: `wof:${c.city.sourceID.split(":")[1]}`,
				sourceID: c.city.sourceID,
				metadata: {
					resolver_name_role: "foreign-script",
					resolver_score: c.city.score,
					resolver_importance: c.city.importance,
				},
			}

			applyEntityTiers(result, [], c.input, [root], {
				poiLookup: stubLookup([c.venue]),
				osmPOILookup: stubLookup([c.venue]),
				isStreetGeneric: NO_GENERICS,
				kind: "vague",
			})

			expect(result.resolution_tier, c.input).toBe("admin")
			expect(result.countryCode, c.input).toBe(c.city.cc)
			expect(result.lat, c.input).toBeCloseTo(c.city.lat, 3)
			expect(result.entity, c.input).toBeNull()
		}
	})

	it("keeps a minor bare foreign-script admin match when the only POI hit is a commercial venue", () => {
		const result = bareAdminResult("ハルシュタット")

		const hallstattCafe = stubLookup([
			{ name: "ハルシュタット", categoryID: "coffee_shop", lat: 35.68, lon: 139.76, country: "JP" },
		])

		const minorAdmin: AddressNode = {
			...adminNode("ハルシュタット", "foreign-script"),
			metadata: { resolver_name_role: "foreign-script", resolver_score: 2.97, resolver_importance: 0.317 },
		}

		applyEntityTiers(result, [], "ハルシュタット", [minorAdmin], {
			poiLookup: hallstattCafe,
			isStreetGeneric: NO_GENERICS,
			kind: "vague",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.countryCode).toBe("US")
		expect(result.entity).toBeNull()
	})

	it("preserves famous-landmark resolution controls (Eiffel Tower, Big Ben, Alcatraz Island, Matterhorn)", () => {
		const landmarks = [
			{
				name: "Eiffel Tower",
				categoryID: "landmark_and_historical_building",
				lat: 48.8583,
				lon: 2.2945,
				country: "FR",
			},
			{ name: "Big Ben", categoryID: "landmark_and_historical_building", lat: 51.5007, lon: -0.1246, country: "GB" },
			{ name: "Alcatraz Island", categoryID: "island", lat: 37.8267, lon: -122.4228, country: "US" },
			{ name: "Matterhorn", categoryID: "mountain", lat: 45.9764, lon: 7.6586, country: "CH" },
		]

		for (const lm of landmarks) {
			const result = {
				lat: null as number | null,
				lon: null as number | null,
				resolution_tier: null as string | null,
				countryCode: null as string | null,
				venue: null as string | null,
				entity: null,
				admin_coherence: null,
			}

			applyEntityTiers(result, [], lm.name, [], {
				poiLookup: stubLookup([lm]),
				isStreetGeneric: NO_GENERICS,
				kind: "landmark",
			})

			expect(result.resolution_tier, lm.name).toBe("venue")
			expect(result.countryCode, lm.name).toBe(lm.country)
			expect(result.lat, lm.name).toBeCloseTo(lm.lat, 3)
		}
	})
})

describe("isLandmarkPOICategory", () => {
	it("accepts geographic and attraction taxonomy roots plus OSM natural/historic/attraction tags", () => {
		expect(isLandmarkPOICategory("mountain")).toBe(true)
		expect(isLandmarkPOICategory("landmark_and_historical_building")).toBe(true)
		expect(isLandmarkPOICategory("museum")).toBe(true)
		expect(isLandmarkPOICategory("natural:peak")).toBe(true)
		expect(isLandmarkPOICategory("historic:monument")).toBe(true)
		expect(isLandmarkPOICategory("tourism:attraction")).toBe(true)
	})

	it("rejects commercial venues, lodging, transit stops, and missing categories", () => {
		expect(isLandmarkPOICategory("restaurant")).toBe(false)
		expect(isLandmarkPOICategory("coffee_shop")).toBe(false)
		expect(isLandmarkPOICategory("pub")).toBe(false)
		expect(isLandmarkPOICategory("barber")).toBe(false)
		expect(isLandmarkPOICategory("hotel")).toBe(false)
		expect(isLandmarkPOICategory("shop:tailor")).toBe(false)
		expect(isLandmarkPOICategory("tourism:hostel")).toBe(false)
		expect(isLandmarkPOICategory("public_transport:stop_position")).toBe(false)
		expect(isLandmarkPOICategory(null)).toBe(false)
	})
})

describe("head-and-street split probe (#3513)", () => {
	const unplacedVenue = (venue: string): Parameters<typeof applyEntityTiers>[0] => ({
		lat: null,
		lon: null,
		resolution_tier: null,
		countryCode: null,
		venue,
		entity: null,
		admin_coherence: null,
	})

	const alchemistWithStreet = stubLookup([
		{
			name: "The Alchemist",
			categoryID: "bar",
			lat: 53.48017058,
			lon: -2.2395416,
			country: "GB",
			street: "New York Street",
		},
		{
			name: "The Alchemist",
			categoryID: "bar",
			lat: 53.7983948,
			lon: -1.5485314,
			country: "GB",
			street: "Greek Street",
		},
	])

	it("answers at the venue tier when one matching POI row holds the stated street and the switch is on", () => {
		const hit = probeVenueHeadAndStreet("The Alchemist New York Street", {
			lookup: alchemistWithStreet,
			isStreetGeneric: REAL_GENERICS,
		})

		expect(hit).not.toBeNull()
		expect(hit!.name).toBe("The Alchemist")
		expect(hit!.latitude).toBeCloseTo(53.48017058, 5)
		expect(hit!.country).toBe("GB")

		const resolved = unplacedVenue("The Alchemist New York Street")

		applyEntityTiers(resolved, [], "The Alchemist New York Street", [], {
			poiLookup: alchemistWithStreet,
			isStreetGeneric: REAL_GENERICS,
		})

		expect(resolved.resolution_tier).toBe("venue")
		expect(resolved.lat).toBeCloseTo(53.48017058, 5)
		expect(resolved.lon).toBeCloseTo(-2.2395416, 5)
		expect(resolved.entity?.name).toBe("The Alchemist")
	})

	it("abstains when the venue rows sit on a different street", () => {
		expect(
			probeVenueHeadAndStreet("The Alchemist Oxford Street", {
				lookup: alchemistWithStreet,
				isStreetGeneric: REAL_GENERICS,
			})
		).toBeNull()
	})

	it("abstains when two distinct venues of the same name sit on the stated street", () => {
		const twoOnSameStreet = stubLookup([
			{ name: "The Alchemist", lat: 53.48017, lon: -2.23954, country: "GB", street: "New York Street" },
			{ name: "The Alchemist", lat: 53.79663, lon: -1.53927, country: "GB", street: "New York Street" },
		])

		expect(
			probeVenueHeadAndStreet("The Alchemist New York Street", {
				lookup: twoOnSameStreet,
				isStreetGeneric: REAL_GENERICS,
			})
		).toBeNull()
	})

	it("corroborates via hasStreetNear when the POI rows omit a street column", () => {
		const alchemistNoStreet = stubLookup([
			{ name: "The Alchemist", categoryID: "bar", lat: 53.48017058, lon: -2.2395416, country: "GB" },
			{ name: "The Alchemist", categoryID: "bar", lat: 53.7983948, lon: -1.5485314, country: "GB" },
		])

		const hit = probeVenueHeadAndStreet("The Alchemist New York Street", {
			lookup: alchemistNoStreet,
			isStreetGeneric: REAL_GENERICS,
			hasStreetNear: ({ street, lat, country }) =>
				country === "GB" && street.toLowerCase() === "new york street" && Math.abs(lat - 53.48017) < 0.01,
		})

		expect(hit).not.toBeNull()
		expect(hit!.latitude).toBeCloseTo(53.48017058, 5)
	})

	it("matches abbreviated query streets against Overture freeform street values with house numbers (Little Crk Xing -> 1320 Little Creek Crossing)", () => {
		const foodCity = stubLookup([
			{
				name: "Food City",
				categoryID: "supermarket",
				lat: 36.6003,
				lon: -82.193773,
				country: "US",
				street: "1320 Little Creek Crossing",
			},
			{
				name: "Food City",
				categoryID: "supermarket",
				lat: 36.5951,
				lon: -82.1882,
				country: "US",
				street: "1430 Euclid Avenue",
			},
		])

		const hit = probeVenueHeadAndStreet("Food City Little Crk Xing", {
			lookup: foodCity,
			isStreetGeneric: REAL_GENERICS,
			parsedPair: { head: "Food City", street: "Little Crk Xing" },
		})

		expect(hit).not.toBeNull()
		expect(hit!.latitude).toBeCloseTo(36.6003, 5)
		expect(hit!.longitude).toBeCloseTo(-82.193773, 5)
	})

	it("abstains on a bare street and on a house-number-led street address", () => {
		const bareLookup = stubLookup([
			{ name: "Church", lat: 51.52, lon: -0.16, country: "GB", street: "Street" },
			{ name: "30", lat: 40.7587, lon: -73.9787, country: "US", street: "Rockefeller Plaza" },
		])

		expect(probeVenueHeadAndStreet("Church Street", { lookup: bareLookup, isStreetGeneric: REAL_GENERICS })).toBeNull()

		expect(
			probeVenueHeadAndStreet("30 Rockefeller Plaza", {
				lookup: bareLookup,
				isStreetGeneric: (token) => token === "plaza",
			})
		).toBeNull()
	})

	it("handles prefix street types such as Rue de Rivoli", () => {
		const paris = stubLookup([
			{ name: "Le Bistrot", lat: 48.8606, lon: 2.3376, country: "FR", street: "Rue de Rivoli" },
			{ name: "Le Bistrot", lat: 48.8842, lon: 2.3324, country: "FR", street: "Rue Lepic" },
		])

		const hit = probeVenueHeadAndStreet("Le Bistrot Rue de Rivoli", {
			lookup: paris,
			isStreetGeneric: REAL_GENERICS,
		})

		expect(hit?.latitude).toBeCloseTo(48.8606, 4)
	})
})

describe("whole-input single-row POI match with street-type token (#3513)", () => {
	const numberOne = stubLookup([
		{
			name: "Number One Church Street",
			categoryID: "cafe",
			lat: 51.524581,
			lon: -0.168397,
			country: "GB",
		},
	])

	const unplaced = (venue: string): Parameters<typeof applyEntityTiers>[0] => ({
		lat: null,
		lon: null,
		resolution_tier: null,
		countryCode: null,
		venue,
		entity: null,
		admin_coherence: null,
	})

	it("stays null when the switch is off and answers when one POI row holds the whole name and the switch is on", () => {
		expect(
			probeForkEntity("Number One Church Street", {
				lookup: numberOne,
				isStreetGeneric: REAL_GENERICS,
			})
		).toBeNull()

		const hit = probeForkEntity("Number One Church Street", {
			lookup: numberOne,
			isStreetGeneric: REAL_GENERICS,
			allowWholeNameWithStreetGeneric: true,
		})

		expect(hit).not.toBeNull()
		expect(hit!.latitude).toBeCloseTo(51.524581, 5)
		expect(hit!.country).toBe("GB")

		const switchOff = unplaced("Number One Church Street")

		applyEntityTiers(switchOff, [], "Number One Church Street", [], {
			poiLookup: numberOne,
			isStreetGeneric: REAL_GENERICS,
			venueWholeNameWithStreetGeneric: false,
		})

		expect(switchOff.lat).toBeNull()

		const switchOn = unplaced("Number One Church Street")

		applyEntityTiers(switchOn, [], "Number One Church Street", [], {
			poiLookup: numberOne,
			isStreetGeneric: REAL_GENERICS,
			venueWholeNameWithStreetGeneric: true,
		})

		expect(switchOn.resolution_tier).toBe("venue")
		expect(switchOn.lat).toBeCloseTo(51.524581, 5)
		expect(switchOn.entity?.name).toBe("Number One Church Street")
	})

	it("still returns null for Church Street alone when no POI row has that exact full name", () => {
		expect(
			probeForkEntity("Church Street", {
				lookup: numberOne,
				isStreetGeneric: REAL_GENERICS,
				allowWholeNameWithStreetGeneric: true,
			})
		).toBeNull()
	})

	it("abstains when two distinct POI rows share the full name", () => {
		const duplicate = stubLookup([
			{ name: "Number One Church Street", lat: 51.524581, lon: -0.168397, country: "GB" },
			{ name: "Number One Church Street", lat: 53.4801, lon: -2.2395, country: "GB" },
		])

		expect(
			probeForkEntity("Number One Church Street", {
				lookup: duplicate,
				isStreetGeneric: REAL_GENERICS,
				allowWholeNameWithStreetGeneric: true,
			})
		).toBeNull()
	})
})

describe("cross-country repickLocalityByVenue (#3513)", () => {
	const US_UXBRIDGE = { lat: 42.07732, lon: -71.62951 }
	const GB_UXBRIDGE = { name: "Uxbridge", placetype: "locality", country: "GB", lat: 51.542143, lon: -0.479459 }

	const lake = { name: "Little Britain Lake", lat: 51.5195735, lon: -0.4897194, country: "GB" }

	function uxbridgeRoots(extra: AddressNode[] = []): AddressNode[] {
		return [
			{ tag: "venue", value: "Little Britain Lake", start: 0, end: 19, confidence: 0.9, children: [] },
			{
				tag: "locality",
				value: "Uxbridge",
				start: 21,
				end: 29,
				confidence: 0.9,
				children: [],
				...US_UXBRIDGE,
				placeID: "wof:1125845247",
				source: "resolver",
				metadata: { resolver_name: "Uxbridge", resolver_country: "US" },
				alternatives: [{ ...GB_UXBRIDGE, id: 85_791_255, score: 1, exactMatch: true }],
			},
			...extra,
		]
	}

	it("moves a foreign pick to the GB namesake holding the venue when no country is stated", () => {
		const tree = uxbridgeRoots()

		const moved = repickLocalityByVenue(tree, {
			poiLookup: stubLookup([lake]),
			explicitCountry: false,
		})

		expect(moved).toBe(true)
		expect(tree[1]!.placeID).toBe("wof:85791255")
		expect(tree[1]!.lat).toBeCloseTo(GB_UXBRIDGE.lat, 5)
		expect(tree[1]!.metadata?.["resolver_country"]).toBe("GB")
		expect(tree[1]!.metadata?.["venue_namesake_repick"]).toBe(true)
	})

	it("keeps the same-country filter when the caller stated an explicit country", () => {
		const tree = uxbridgeRoots()

		expect(
			repickLocalityByVenue(tree, {
				poiLookup: stubLookup([lake]),
				explicitCountry: true,
			})
		).toBe(false)

		expect(tree[1]!.placeID).toBe("wof:1125845247")
	})

	it("keeps the same-country filter when the address tree states a country or resolved region", () => {
		const withCountry = uxbridgeRoots([
			{ tag: "country", value: "United States", start: 31, end: 44, confidence: 0.9, children: [] },
		])

		expect(
			repickLocalityByVenue(withCountry, {
				poiLookup: stubLookup([lake]),
				explicitCountry: false,
			})
		).toBe(false)

		const withRegion = uxbridgeRoots([
			{
				tag: "region",
				value: "MA",
				start: 31,
				end: 33,
				confidence: 0.9,
				children: [],
				metadata: { resolver_country: "US" },
			},
		])

		expect(
			repickLocalityByVenue(withRegion, {
				poiLookup: stubLookup([lake]),
				explicitCountry: false,
			})
		).toBe(false)
	})
})

describe("applyEntityTiers center/country pushdown and country-centroid anchors", () => {
	const unplaced = (venue: string | null): Parameters<typeof applyEntityTiers>[0] => ({
		lat: null,
		lon: null,
		resolution_tier: null,
		countryCode: null,
		venue,
		entity: null,
		admin_coherence: null,
	})

	it("pushes caller defaultCountry into POI search to disambiguate cross-country twins", () => {
		const seenCountries: Array<string | null | undefined> = []

		const twins = stubLookup([
			{ name: "It's All Greek To Me", categoryID: "restaurant", lat: 52.2577, lon: -113.8133, country: "CA" },
			{ name: "It's All Greek to Me", categoryID: "restaurant", lat: 51.5172, lon: -0.1726, country: "GB" },
			{ name: "It's All Greek To Me", categoryID: "restaurant", lat: 33.4335, lon: -111.9019, country: "US" },
		])

		const spyLookup: POIExecutorLookup = {
			search: (query) => {
				seenCountries.push(query.country)

				return twins.search(query)
			},
		}

		const result = unplaced("It's all greek to me")

		applyEntityTiers(result, [], "It's all greek to me", [], {
			poiLookup: spyLookup,
			isStreetGeneric: NO_GENERICS,
			defaultCountry: { country: "GB", source: "caller" },
		})

		expect(seenCountries).toContain("GB")
		expect(result.resolution_tier).toBe("venue")
		expect(result.countryCode).toBe("GB")
		expect(result.lat).toBeCloseTo(51.5172, 4)
		expect(result.lon).toBeCloseTo(-0.1726, 4)
	})

	it("pushes anchor center and country into POILookup.search during near-anchor refinement", () => {
		const seenQueries: Array<{
			center?: { latitude: number; longitude: number } | null
			country?: string | null
		}> = []

		const bristolAnchor = { lat: 36.6003, lon: -82.1938 }

		const spyLookup: POIExecutorLookup = {
			search: (query) => {
				seenQueries.push({ center: query.center, country: query.country })

				return [
					{
						name: "Food City",
						categoryID: "supermarket",
						brandWikidata: null,
						latitude: 36.60030007,
						longitude: -82.19377282,
						country: "US",
						confidence: 0.9999,
						gersID: null,
						distanceM: 16,
					},
				]
			},
		}

		const roots: AddressNode[] = [
			{ tag: "venue", value: "Food City", start: 0, end: 9, confidence: 0.9, children: [] },
			{
				tag: "postcode",
				value: "24201",
				start: 11,
				end: 16,
				confidence: 0.9,
				children: [],
				lat: bristolAnchor.lat,
				lon: bristolAnchor.lon,
				metadata: { resolver_country: "US" },
			},
		]

		const result: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced("Food City"),
			lat: bristolAnchor.lat,
			lon: bristolAnchor.lon,
			resolution_tier: "postcode",
			countryCode: "US",
		}

		applyEntityTiers(result, [], "Food City, Bristol VA", roots, {
			poiLookup: spyLookup,
			isStreetGeneric: NO_GENERICS,
		})

		expect(seenQueries).toHaveLength(1)
		expect(seenQueries[0]!.center).toEqual({ latitude: bristolAnchor.lat, longitude: bristolAnchor.lon })
		expect(seenQueries[0]!.country).toBe("US")
		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(36.6003, 4)
	})

	it("allows an exact in-country match when the resolved anchor is a country centroid (Castle Geyser, United States)", () => {
		const usCentroid = { lat: 39.8283, lon: -98.5795 }

		const geyserLookup = stubLookup([
			{ name: "Castle Geyser", categoryID: "geyser", lat: 44.46366452, lon: -110.83644714, country: "US" },
		])

		const countryNode: AddressNode = {
			tag: "country",
			value: "United States",
			start: 15,
			end: 28,
			confidence: 0.99,
			children: [],
			lat: usCentroid.lat,
			lon: usCentroid.lon,
			placeID: "wof:85633793",
			metadata: { resolver_country: "US", resolver_placetype: "country" },
		}

		const withVenue: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced("Castle Geyser"),
			lat: usCentroid.lat,
			lon: usCentroid.lon,
			resolution_tier: "admin",
			countryCode: "US",
		}

		applyEntityTiers(
			withVenue,
			[],
			"Castle Geyser, United States",
			[{ tag: "venue", value: "Castle Geyser", start: 0, end: 13, confidence: 0.9, children: [] }, countryNode],
			{ poiLookup: geyserLookup, isStreetGeneric: NO_GENERICS }
		)

		expect(withVenue.resolution_tier).toBe("venue")
		expect(withVenue.lat).toBeCloseTo(44.4637, 4)
		expect(withVenue.lon).toBeCloseTo(-110.8364, 4)

		const withLocality: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced(null),
			locality: "Castle Geyser",
			lat: usCentroid.lat,
			lon: usCentroid.lon,
			resolution_tier: "admin",
			countryCode: "US",
		}

		applyEntityTiers(
			withLocality,
			[],
			"Castle Geyser, United States",
			[{ tag: "locality", value: "Castle Geyser", start: 0, end: 13, confidence: 0.9, children: [] }, countryNode],
			{ poiLookup: geyserLookup, isStreetGeneric: NO_GENERICS }
		)

		expect(withLocality.resolution_tier).toBe("venue")
		expect(withLocality.lat).toBeCloseTo(44.4637, 4)
	})

	it("abstains on a country-centroid anchor when two venues share the name inside that country", () => {
		const usCentroid = { lat: 39.8283, lon: -98.5795 }

		const ambiguousLookup = stubLookup([
			{ name: "Food City", lat: 36.6, lon: -82.19, country: "US" },
			{ name: "Food City", lat: 33.45, lon: -112.07, country: "US" },
		])

		const countryNode: AddressNode = {
			tag: "country",
			value: "United States",
			start: 11,
			end: 24,
			confidence: 0.99,
			children: [],
			lat: usCentroid.lat,
			lon: usCentroid.lon,
			placeID: "wof:85633793",
			metadata: { resolver_country: "US", resolver_placetype: "country" },
		}

		const result: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced("Food City"),
			lat: usCentroid.lat,
			lon: usCentroid.lon,
			resolution_tier: "admin",
			countryCode: "US",
		}

		applyEntityTiers(result, [], "Food City, United States", [countryNode], {
			poiLookup: ambiguousLookup,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(usCentroid.lat)
	})

	it("disambiguates multiple chain branches inside the anchor radius using the parsed street", () => {
		const bristolAdmin = { lat: 36.6107, lon: -82.1609 }

		const chainLookup = stubLookup([
			{
				name: "Food City",
				categoryID: "supermarket",
				lat: 36.5795,
				lon: -82.1662,
				country: "US",
				street: "Euclid Avenue",
			},
			{
				name: "Food City",
				categoryID: "supermarket",
				lat: 36.6003,
				lon: -82.1938,
				country: "US",
				street: "Little Creek Crossing",
			},
		])

		const result: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced("Food City"),
			lat: bristolAdmin.lat,
			lon: bristolAdmin.lon,
			resolution_tier: "admin",
			countryCode: "US",
			street: "Little Creek Crossing",
		}

		applyEntityTiers(
			result,
			[],
			"Food City, 1320 Little Creek Crossing, Bristol, VA 24201",
			[
				{
					tag: "locality",
					value: "Bristol",
					start: 0,
					end: 7,
					confidence: 0.9,
					children: [],
					lat: bristolAdmin.lat,
					lon: bristolAdmin.lon,
					metadata: { resolver_country: "US" },
				},
			],
			{ poiLookup: chainLookup, isStreetGeneric: NO_GENERICS }
		)

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(36.6003, 4)
		expect(result.lon).toBeCloseTo(-82.1938, 4)
	})

	it("keeps a bare street parsed as street from being hijacked by the landmark POI probe", () => {
		const saoPauloATM = stubLookup([
			{
				name: "AVENIDA PAULISTA",
				categoryID: "atm",
				lat: -23.55826,
				lon: -46.66092,
				country: "BR",
			},
			{
				name: "Avenida Paulista Shopping",
				categoryID: "shopping_center",
				lat: -23.5583,
				lon: -46.6609,
				country: "BR",
			},
		])

		const result: Parameters<typeof applyEntityTiers>[0] = {
			lat: null,
			lon: null,
			resolution_tier: null,
			countryCode: null,
			venue: null,
			street: "Avenida Paulista",
			components: { street: "Avenida Paulista" },
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(result, [], "Avenida Paulista", [], {
			poiLookup: saoPauloATM,
			isStreetGeneric: (token) => token === "avenida",
			kind: "landmark",
		})

		expect(result.resolution_tier).toBeNull()
		expect(result.lat).toBeNull()
		expect(result.street).toBe("Avenida Paulista")
		expect(result.venue).toBeNull()
	})

	it("preserves a qualified parsed venue name when refined by a shorter brand POI row", () => {
		const coventGarden = { lat: 51.5122, lon: -0.123 }

		const northFace = stubLookup([
			{
				name: "The North Face",
				categoryID: "sporting_goods_store",
				lat: 51.5137581,
				lon: -0.1278519,
				country: "GB",
				street: "30-32 Southampton St",
			},
		])

		const result: Parameters<typeof applyEntityTiers>[0] = {
			...unplaced("The North Face - Covent Garden"),
			lat: coventGarden.lat,
			lon: coventGarden.lon,
			resolution_tier: "postcode",
			countryCode: "GB",
			street: "Southampton St",
		}

		applyEntityTiers(
			result,
			[],
			"The North Face - Covent Garden, 30-32 Southampton St, London WC2E 7HE",
			[
				{
					tag: "postcode",
					value: "WC2E 7HE",
					start: 61,
					end: 69,
					confidence: 0.99,
					children: [],
					lat: coventGarden.lat,
					lon: coventGarden.lon,
					metadata: { resolver_country: "GB" },
				},
			],
			{ poiLookup: northFace, isStreetGeneric: REAL_GENERICS }
		)

		expect(result.resolution_tier).toBe("venue")
		expect(result.lat).toBeCloseTo(51.5137581, 5)
		expect(result.lon).toBeCloseTo(-0.1278519, 5)
		expect(result.venue).toBe("The North Face - Covent Garden")
		expect(result.entity?.name).toBe("The North Face")
	})
})

describe("fallback POI query deduplication (#3764)", () => {
	it("reuses the exact-anchor search in probeVenueNearAnchorFolded when the venue has no head separator", () => {
		const calls: Array<{ name?: string; exactOnly?: boolean }> = []

		const spy: POIExecutorLookup = {
			search(query) {
				calls.push({
					...(query.name != null ? { name: query.name } : {}),
					...(query.exactOnly ? { exactOnly: true } : {}),
				})

				return []
			},
		}

		const hit = probeVenueNearAnchorFolded("Parking Garage", { lat: 48.8566, lon: 2.3522 }, { lookup: spy })

		expect(hit).toBeNull()
		expect(calls).toHaveLength(1)
	})

	it("probes exactOnly first in probeLandmarkEntity and avoids FTS when zero or one entity matches", () => {
		const queries: Array<{ name?: string; exactOnly?: boolean }> = []

		const single: POIExecutorLookup = {
			search(query) {
				queries.push({
					...(query.name != null ? { name: query.name } : {}),
					...(query.exactOnly ? { exactOnly: true } : {}),
				})

				return [
					{
						name: "Buckingham Palace",
						categoryID: "palace",
						brandWikidata: null,
						latitude: 51.5014,
						longitude: -0.1419,
						country: "GB",
						confidence: 0.99,
						gersID: null,
						distanceM: null,
					},
				]
			},
		}

		const hit = probeLandmarkEntity("Buckingham Palace", { lookup: single })

		expect(hit?.name).toBe("Buckingham Palace")
		expect(queries).toEqual([{ name: "Buckingham Palace", exactOnly: true }])
	})

	it("skips a duplicate venue probe after declared_fork already probed the same normalized key", () => {
		const calls: string[] = []

		const spy: POIExecutorLookup = {
			search(query) {
				calls.push(`${query.name ?? ""}:${query.exactOnly ? "exact" : "full"}`)

				return []
			},
		}

		const result: Parameters<typeof applyEntityTiers>[0] = {
			lat: null,
			lon: null,
			resolution_tier: null,
			countryCode: null,
			venue: "Parking Garage",
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(result, [{ code: "declared_fork" }], "parking garage", [], {
			poiLookup: spy,
			isStreetGeneric: NO_GENERICS,
		})

		expect(result.lat).toBeNull()
		expect(calls).toEqual(["parking garage:exact"])
	})
})

describe("secondary OSM POI precedence and guards (#3777)", () => {
	it("detects ambiguous exact POI names across mounted POI lookups", () => {
		const multi = stubLookup([
			{ name: "Urgent Care", categoryID: "urgent_care_clinic", lat: 39.77, lon: -94.8, country: "US" },
			{ name: "Urgent Care", categoryID: "urgent_care_clinic", lat: 40.71, lon: -74, country: "US" },
		])

		const unique = stubLookup([
			{ name: "Cingle de Montfort", categoryID: "tourism:viewpoint", lat: 44.83, lon: 1.24, country: "FR" },
		])

		expect(isAmbiguousPOIName("urgent care", [multi])).toBe(true)
		expect(isAmbiguousPOIName("cingle de montfort", [unique])).toBe(false)
	})

	it("keeps resolved cities that consumed the whole input instead of letting near-anchor POIs displace them", () => {
		const result = {
			lat: 26.24316 as number | null,
			lon: -80.13032 as number | null,
			resolution_tier: "admin" as string | null,
			countryCode: "US" as string | null,
			venue: "Pompano Beach" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const roots: AddressNode[] = [
			{
				tag: "locality",
				value: "Pompano Beach",
				start: 0,
				end: 13,
				confidence: 1,
				children: [],
				lat: 26.24316,
				lon: -80.13032,
				placeID: "wof:85932289",
				metadata: { resolver_country: "US" },
			},
		]

		const osmPOIs = stubLookup([
			{ name: "Pompano Beach", categoryID: "railway:stop", lat: 26.2717, lon: -80.13496, country: "US" },
		])

		applyEntityTiers(result, [], "Pompano Beach", roots, {
			osmPOILookup: osmPOIs,
			isStreetGeneric: NO_GENERICS,
			kind: "landmark",
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(26.24316, 5)
	})

	it("does not strip a street-generic leading word when probing a venue near an anchor", () => {
		const osmPOIs = stubLookup([
			{
				name: "Winston Churchill",
				categoryID: "public_transport:stop_position",
				lat: 48.76549,
				lon: 2.52511,
				country: "FR",
			},
		])

		const hit = probeVenueNearAnchorFolded(
			"Avenue Winston Churchill",
			{ lat: 48.85871, lon: 2.34287 },
			{
				lookup: osmPOIs,
				country: "FR",
				isStreetGeneric: (token) => token === "avenue",
			}
		)

		expect(hit).toBeNull()
	})

	it("keeps permissive street and unit-grade postcode coordinates ahead of secondary OSM near-anchor POIs", () => {
		const streetResult = {
			lat: 49.03673 as number | null,
			lon: 2.0774 as number | null,
			resolution_tier: "street" as string | null,
			countryCode: "FR" as string | null,
			venue: "Parvis de la Préfecture" as string | null,
			street: "rue des Italiens" as string | null,
			house_number: "2" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const osmPlayground = stubLookup([
			{ name: "Parvis de la Préfecture", categoryID: "leisure:playground", lat: 49.03751, lon: 2.08179, country: "FR" },
		])

		applyEntityTiers(streetResult, [], "Parvis de la Préfecture 2 rue des Italiens 95000 CERGY-PONTOISE", [], {
			poiLookup: stubLookup([]),
			osmPOILookup: osmPlayground,
			isStreetGeneric: REAL_GENERICS,
		})

		expect(streetResult.resolution_tier).toBe("street")
		expect(streetResult.lat).toBeCloseTo(49.03673, 5)

		const postcodeResult = {
			lat: 51.52431 as number | null,
			lon: -0.05912 as number | null,
			resolution_tier: "postcode" as string | null,
			countryCode: "GB" as string | null,
			venue: "Three Colts Lane" as string | null,
			postcode: "E2 6JL" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const postcodeRoots: AddressNode[] = [
			{
				tag: "postcode",
				value: "E2 6JL",
				start: 26,
				end: 32,
				confidence: 1,
				children: [],
				lat: 51.52431,
				lon: -0.05912,
				placeID: "wof:9700000466858",
				metadata: { resolver_name: "E2 6JL", resolver_country: "GB" },
			},
		]

		const osmBusStop = stubLookup([
			{ name: "Three Colts Lane", categoryID: "public_transport:platform", lat: 51.5253, lon: -0.05517, country: "GB" },
		])

		applyEntityTiers(postcodeResult, [], "Three Colts Lane, London, E2 6JL", postcodeRoots, {
			poiLookup: stubLookup([]),
			osmPOILookup: osmBusStop,
			isStreetGeneric: REAL_GENERICS,
		})

		expect(postcodeResult.resolution_tier).toBe("postcode")
		expect(postcodeResult.lat).toBeCloseTo(51.52431, 5)
	})

	it("clears stale street uncertainty_m when promoting a near-anchor venue match", () => {
		const streetResult = {
			lat: 13.00521 as number | null,
			lon: 77.55612 as number | null,
			resolution_tier: "street" as string | null,
			uncertainty_m: 1764 as number | null,
			countryCode: "IN" as string | null,
			venue: "UG-K06, ORION MALL" as string | null,
			street: "Dr Rajkumar Rd" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const orion = stubLookup([
			{ name: "Orion Mall", categoryID: "shopping_mall", lat: 13.01102322, lon: 77.55480708, country: "IN" },
		])

		applyEntityTiers(streetResult, [], "UG-K06,ORION MALL, Dr Rajkumar Rd, Bengaluru, Karnataka 560055", [], {
			poiLookup: orion,
			isStreetGeneric: (token) => token === "mall" || REAL_GENERICS(token),
			confirmDualUseVenueHead: (name, categoryID) =>
				name.toLowerCase().endsWith("mall") && categoryID === "shopping_mall",
		})

		expect(streetResult.resolution_tier).toBe("venue")
		expect(streetResult.lat).toBeCloseTo(13.01102322, 5)
		expect(streetResult.uncertainty_m).toBeNull()
	})

	it("clears stale uncertainty_m when answering via fork or whole-input venue match", () => {
		const forkResult = {
			lat: null as number | null,
			lon: null as number | null,
			resolution_tier: null as string | null,
			uncertainty_m: 5000 as number | null,
			countryCode: null as string | null,
			venue: "Buckingham Palace" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const palace = stubLookup([
			{ name: "Buckingham Palace", categoryID: "park", lat: 51.500274, lon: -0.14507, country: "GB" },
		])

		applyEntityTiers(forkResult, [], "Buckingham Palace", [], {
			poiLookup: palace,
			isStreetGeneric: NO_GENERICS,
		})

		expect(forkResult.resolution_tier).toBe("venue")
		expect(forkResult.uncertainty_m).toBeNull()

		const wholeResult = {
			lat: 37.644839 as number | null,
			lon: -120.902851 as number | null,
			resolution_tier: "admin" as string | null,
			uncertainty_m: 4200 as number | null,
			countryCode: "US" as string | null,
			venue: "Buckingham Palace" as string | null,
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(
			wholeResult,
			[],
			"Buckingham Palace",
			[
				{
					start: 0,
					end: 10,
					confidence: 0.7,
					children: [],
					tag: "locality",
					value: "Buckingham",
					lat: 37.644839,
					lon: -120.902851,
				},
			],
			{
				poiLookup: palace,
				isStreetGeneric: NO_GENERICS,
				kind: "landmark",
			}
		)

		expect(wholeResult.resolution_tier).toBe("venue")
		expect(wholeResult.uncertainty_m).toBeNull()
	})
})
