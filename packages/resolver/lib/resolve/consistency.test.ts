// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for postcode-disambiguated locality selection (`opts.postcodeConsistency`).
 *
 *   A locality that resolves far from a resolved sibling postcode is re-picked from its
 *   alternatives, or its coordinate falls back to the postcode point and is flagged.
 *   Byte-stable when the flag is unset.
 */

import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type { AddressPointLookup, ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { createWOFResolver, DEFAULT_POSTCODE_MAX_MOVE_KM } from "#resolve"

const PC = {
	...EMPTY_PLACE_FIELDS,
	id: 900,
	name: "75001",
	placetype: "postalcode",
	country: "FR",
	lat: 48.86,
	lon: 2.35,
	score: 1,
	exactMatch: true,
}

const SP_FAR = {
	...EMPTY_PLACE_FIELDS,
	id: 1,
	name: "Saint-Pierre",
	placetype: "locality",
	country: "FR",
	lat: 44,
	lon: 5,
	score: 8,
	exactMatch: true,
}

// ~600 km from PC
const SP_NEAR = {
	...EMPTY_PLACE_FIELDS,
	id: 2,
	name: "Saint-Pierre",
	placetype: "locality",
	country: "FR",
	lat: 48.9,
	lon: 2.4,
	score: 7,
	exactMatch: true,
}

// ~6 km from PC

/**
 * A backend that filters the given places by name substring, placetype and country.
 */
async function makeBackend(places: ResolvedPlace[]): Promise<ResolverBackend> {
	return {
		async findPlace(query) {
			const text = query.text.toLowerCase()
			const types = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return places
				.filter((p) => p.name.toLowerCase().includes(text))
				.filter((p) => !types || types.includes(p.placetype))
				.filter((p) => !query.country || p.country === query.country)
				.slice(0, query.limit ?? 5)
		},
	}
}

const node = (over: Partial<AddressNode> & Pick<AddressNode, "tag" | "value" | "start" | "end">): AddressNode => ({
	confidence: 0.95,
	children: [],
	...over,
})

const tree = (roots: AddressNode[]): AddressTree => ({ raw: "75001 Saint-Pierre", roots })
const localityNode = () => node({ tag: "locality", value: "Saint-Pierre", start: 6, end: 18 })
const postcodeNode = () => node({ tag: "postcode", value: "75001", start: 0, end: 5 })

describe("resolveTree + postcodeConsistency (Change A)", () => {
	it("re-picks the same-named locality nearest the postcode (the wrong instance was the top match)", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR, SP_NEAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:2") // re-picked to the postcode-consistent instance
		expect(loc.lat).toBeCloseTo(48.9)
		expect(loc.metadata?.postcode_repicked).toBe(true)
	})

	it("falls the coordinate back to the postcode when no same-named instance reconciles", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
			postcodeConsistencyMaxMoveKm: Infinity,
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.lat).toBeCloseTo(48.86) // postcode point
		expect(loc.lon).toBeCloseTo(2.35)
		expect(loc.metadata?.postcode_city_mismatch).toBe(true)
		expect(loc.metadata?.coordinate_source).toBe("postcode_fallback")
	})

	it("refuses the fallback past postcodeConsistencyMaxMoveKm and keeps the selected locality", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
			postcodeConsistencyMaxMoveKm: 200,
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:1")
		expect(loc.lat).toBeCloseTo(44)
		expect(loc.lon).toBeCloseTo(5)
		expect(loc.metadata?.postcode_city_mismatch).toBe(true)
		expect(loc.metadata?.coordinate_source).toBeUndefined()
		expect(loc.metadata?.postcode_move_refused_km).toBeGreaterThan(200)
	})

	it("DEFAULTS the cap to 300 km, so an unset option refuses this 577 km move", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
		})

		const loc = out.roots.find((n) => n.tag === "locality")!

		expect(loc.placeID).toBe("wof:1")
		expect(loc.metadata?.postcode_city_mismatch).toBe(true)
		expect(loc.metadata?.coordinate_source).toBeUndefined()
		expect(loc.metadata?.postcode_move_refused_km).toBeGreaterThan(DEFAULT_POSTCODE_MAX_MOVE_KM)
	})

	it("admits the fallback when the move is inside the cap", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
			postcodeConsistencyMaxMoveKm: 1000,
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.lat).toBeCloseTo(48.86)
		expect(loc.metadata?.coordinate_source).toBe("postcode_fallback")
		expect(loc.metadata?.postcode_move_refused_km).toBeUndefined()
	})

	it("a cap never blocks the re-pick, which moves to a same-named instance rather than the postcode", async () => {
		// A re-pick chooses among the locality's own alternatives, so it cannot
		// produce an id or coordinate disagreement.
		const resolver = createWOFResolver(await makeBackend([PC, SP_FAR, SP_NEAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
			postcodeConsistencyMaxMoveKm: 1,
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:2")
		expect(loc.metadata?.postcode_repicked).toBe(true)
	})

	it("leaves a locality already consistent with the postcode untouched", async () => {
		const resolver = createWOFResolver(await makeBackend([PC, SP_NEAR]))

		const out = await resolver.resolveTree(tree([postcodeNode(), localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:2")
		expect(loc.metadata?.postcode_repicked).toBeUndefined()
		expect(loc.metadata?.postcode_city_mismatch).toBeUndefined()
	})

	it("no-ops when no postcode resolved (no anchor to disambiguate against)", async () => {
		const resolver = createWOFResolver(await makeBackend([SP_FAR, SP_NEAR]))

		const out = await resolver.resolveTree(tree([localityNode()]), {
			defaultCountry: { country: "FR", source: "caller" },
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:1")
	})
})

describe("resolveTree + rooftop consistency", () => {
	const rooftopAt = (lat: number, lon: number): AddressPointLookup => ({
		find: () => ({ lat, lon, source: "test", release: "1", localityNorm: "saint-pierre", postcode: null }),
	})

	const addressTree = (): AddressTree => ({
		raw: "12 Rue Haute, Saint-Pierre",
		roots: [
			node({ tag: "house_number", value: "12", start: 0, end: 2 }),
			node({ tag: "street", value: "Rue Haute", start: 3, end: 12 }),
			node({ tag: "locality", value: "Saint-Pierre", start: 14, end: 26 }),
		],
	})

	it("re-picks the same-named locality nearest the rooftop", async () => {
		const resolver = createWOFResolver(await makeBackend([SP_FAR, SP_NEAR]))

		const out = await resolver.resolveTree(addressTree(), {
			defaultCountry: { country: "FR", source: "caller" },
			addressPoints: rooftopAt(48.91, 2.41),
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:2")
		expect(loc.metadata?.rooftop_repicked).toBe(true)
	})

	it("keeps the rooftop and records the distance when no same-named locality lies near it", async () => {
		const resolver = createWOFResolver(await makeBackend([SP_FAR]))

		const out = await resolver.resolveTree(addressTree(), {
			defaultCountry: { country: "FR", source: "caller" },
			addressPoints: rooftopAt(48.91, 2.41),
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		const street = out.roots.find((n) => n.tag === "street")!
		expect(loc.placeID).toBe("wof:1")
		expect(loc.lat).toBeCloseTo(44)
		expect(loc.metadata?.rooftop_outside_locality_km).toBeGreaterThan(50)
		expect(street.metadata?.resolution_tier).toBe("address_point")
	})

	it("finds the namesake nearest the rooftop when it ranks below the resolved candidates", async () => {
		// Six more prominent namesakes fill the locality query's candidates, so the near one isn't among them.
		const farNamesakes = Array.from({ length: 6 }, (_, i) => ({
			...SP_FAR,
			id: 10 + i,
			lat: 44 + i * 0.1,
			score: 9 - i,
		}))

		const resolver = createWOFResolver(await makeBackend([...farNamesakes, SP_NEAR]))

		const out = await resolver.resolveTree(addressTree(), {
			defaultCountry: { country: "FR", source: "caller" },
			addressPoints: rooftopAt(48.91, 2.41),
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.placeID).toBe("wof:2")
		expect(loc.metadata?.rooftop_repicked).toBe(true)
		expect(loc.metadata?.rooftop_outside_locality_km).toBeUndefined()
	})

	it("leaves a locality near the rooftop untouched", async () => {
		const resolver = createWOFResolver(await makeBackend([SP_NEAR]))

		const out = await resolver.resolveTree(addressTree(), {
			defaultCountry: { country: "FR", source: "caller" },
			addressPoints: rooftopAt(48.91, 2.41),
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		expect(loc.metadata?.rooftop_outside_locality_km).toBeUndefined()
		expect(loc.metadata?.rooftop_repicked).toBeUndefined()
	})

	it("preserves original locality coordinates/extent across applyPostcodeConsistency and reverts the move when applyAddressPoint confirms a rooftop at the original locality", async () => {
		const wauwatosaBox = { minLat: 43.03, maxLat: 43.1, minLon: -88.07, maxLon: -87.98 }

		const wauwatosa = {
			...EMPTY_PLACE_FIELDS,
			id: 101_733_089,
			name: "Wauwatosa",
			placetype: "locality",
			country: "US",
			lat: 43.0495,
			lon: -88.0076,
			bbox: wauwatosaBox,
			score: 8,
			exactMatch: true,
		}

		// Wrong postcode ~110 km away in Madison, WI (between 50 km threshold and 300 km maxMoveKm).
		const wrongZip = {
			...EMPTY_PLACE_FIELDS,
			id: 901,
			name: "53299",
			placetype: "postalcode",
			country: "US",
			lat: 43.0731,
			lon: -89.4012,
			score: 1,
			exactMatch: true,
		}

		const seenQueries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		const lookup: AddressPointLookup = {
			find(query) {
				seenQueries.push(query)

				// Simulate a lookup that only finds the rooftop when scoped near the original Wauwatosa coordinates.
				if (query.near && Math.abs(query.near.lon - -88.0076) < 0.2) {
					return {
						lat: 43.0512,
						lon: -87.9978,
						source: "usgov-nad",
						release: "1",
						localityNorm: "wauwatosa",
						postcode: "53213",
						postcodeMatch: "unfollowed",
					}
				}

				return null
			},
		}

		const resolver = createWOFResolver(await makeBackend([wrongZip, wauwatosa]))

		const inputTree: AddressTree = {
			raw: "6840 Blanchard St, Wauwatosa, WI 53299",
			roots: [
				node({ tag: "house_number", value: "6840", start: 0, end: 4 }),
				node({ tag: "street", value: "Blanchard St", start: 5, end: 17 }),
				node({ tag: "locality", value: "Wauwatosa", start: 19, end: 28 }),
				node({ tag: "postcode", value: "53299", start: 33, end: 38 }),
			],
		}

		const out = await resolver.resolveTree(inputTree, {
			defaultCountry: { country: "US", source: "caller" },
			addressPoints: lookup,
		})

		const loc = out.roots.find((n) => n.tag === "locality")!
		const street = out.roots.find((n) => n.tag === "street")!

		// First query used moved postcode anchor.
		// Retry checked preserved original Wauwatosa coordinates.
		expect(seenQueries.length).toBeGreaterThanOrEqual(2)
		expect(seenQueries[0]?.near?.lon).toBeCloseTo(-89.4012, 3)
		expect(seenQueries[1]?.near?.lon).toBeCloseTo(-88.0076, 3)
		expect(seenQueries[1]?.extent).toEqual(wauwatosaBox)

		// Postcode move reverted to Wauwatosa after rooftop confirmation, with no false mismatch flag.
		expect(street.metadata?.resolution_tier).toBe("address_point")
		expect(loc.lat).toBeCloseTo(43.0495, 4)
		expect(loc.lon).toBeCloseTo(-88.0076, 4)
		expect(loc.metadata?.coordinate_source).toBeUndefined()
		expect(loc.metadata?.postcode_moved_from).toBeUndefined()
		expect(loc.metadata?.postcode_move_reverted_km).toBeGreaterThan(100)
		expect(loc.metadata?.rooftop_outside_locality_km).toBeUndefined()
	})
})
