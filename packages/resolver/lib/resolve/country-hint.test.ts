// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for the forward `country_hint` linkage.
 *
 *   A region node carrying `metadata.country_hint` (an address-system recognizer's derived country,
 *   such as `recognizeUSRegions` stamping "US" on a 2-letter US state abbrev) constrains that node's
 *   lookup to the hinted country, below a resolved parent's country but above the global defaults.
 *   It breaks the two-consistent-pairs tie where geographic consistency by itself
 *   cannot choose Maine over the more-populous Augusta under Messina.
 */

import { walkNodes } from "@mailwoman/core/decoder"
import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { createWOFResolver } from "#resolve"

const MESSINA = {
	...EMPTY_PLACE_FIELDS,
	id: 10,
	name: "Messina",
	placetype: "region",
	country: "IT",
	lat: 38,
	lon: 14.9,
	score: 9,
	exactMatch: true,
}

const MAINE = {
	...EMPTY_PLACE_FIELDS,
	id: 20,
	name: "Maine",
	placetype: "region",
	country: "US",
	lat: 45.3,
	lon: -69,
	score: 7,
	exactMatch: true,
}

const AUGUSTA_ME: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 21,
	name: "Augusta",
	placetype: "locality",
	country: "US",
	parent_id: 20,
	lat: 44.31,
	lon: -69.78,
	score: 8,
	exactMatch: true,
}

const AUGUSTA_IT: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 11,
	name: "Augusta",
	placetype: "locality",
	country: "IT",
	parent_id: 10,
	lat: 37.2,
	lon: 15.2,
	score: 9,
	exactMatch: true,
}

const WESTERN_AUSTRALIA: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 30,
	name: "Western Australia",
	placetype: "region",
	country: "AU",
	lat: -25.27,
	lon: 133.78,
	score: 6,
	exactMatch: true,
}

const CURRAMBINE_AU: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 31,
	name: "Currambine",
	placetype: "locality",
	country: "AU",
	parent_id: 30,
	lat: -31.74,
	lon: 115.74,
	score: 6,
	exactMatch: true,
}

/**
 * Backend filtered by name + placetype + country + parentID.
 *
 * Regions match any 2-letter token (abbrev).
 */
async function makeBackend(places: ResolvedPlace[]): Promise<ResolverBackend> {
	return {
		async findPlace(query) {
			const text = query.text.toLowerCase()
			const types = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return places
				.filter((p) => p.name.toLowerCase() === text || (p.placetype === "region" && text.length === 2))
				.filter((p) => !types || types.includes(p.placetype))
				.filter((p) => !query.country || p.country === query.country)
				.filter((p) => !query.parentID || p.parent_id === query.parentID)
				.slice(0, query.limit ?? 5)
		},
	}
}

const node = (over: Partial<AddressNode> & Pick<AddressNode, "tag" | "value" | "start" | "end">): AddressNode => ({
	confidence: 0.95,
	children: [],
	...over,
})

const augustaMeTree = (hint: boolean): AddressTree => ({
	raw: "Augusta, ME",
	roots: [
		node({
			tag: "region",
			value: "ME",
			start: 9,
			end: 11,
			...(hint ? { metadata: { country_hint: "US" } } : {}),
			children: [node({ tag: "locality", value: "Augusta", start: 0, end: 7 })],
		}),
	],
})

function localityOf(tree: AddressTree): AddressNode | null {
	for (const n of walkNodes(tree.roots)) {
		if (n.tag === "locality") return n
	}

	return null
}

describe("resolveTree + country_hint (#833 forward linkage)", () => {
	it("pins a hinted region to its country → the US locality wins the two-pairs tie", async () => {
		const resolver = createWOFResolver(await makeBackend([MESSINA, MAINE, AUGUSTA_ME, AUGUSTA_IT]))
		const out = await resolver.resolveTree(augustaMeTree(true), {})
		const loc = localityOf(out)

		expect(loc?.lat).toBeCloseTo(44.31, 2)
		expect(loc?.lon).toBeCloseTo(-69.78, 2)
	})

	it("without the hint, the greedy region (more-populous Messina) wins and Augusta lands in Sicily", async () => {
		const resolver = createWOFResolver(await makeBackend([MESSINA, MAINE, AUGUSTA_ME, AUGUSTA_IT]))
		const out = await resolver.resolveTree(augustaMeTree(false), {})
		const loc = localityOf(out)

		expect(loc?.lat).toBeCloseTo(37.2, 1)
		expect(loc?.lon).toBeCloseTo(15.2, 1)
	})

	it("lets an explicit AU locale scope outrank the ambiguous US hint on WA", async () => {
		const resolver = createWOFResolver(await makeBackend([MAINE, WESTERN_AUSTRALIA, CURRAMBINE_AU]))

		const input: AddressTree = {
			raw: "Currambine WA",
			system: "western",
			roots: [
				node({
					tag: "region",
					value: "WA",
					start: 11,
					end: 13,
					metadata: { country_hint: "US" },
					children: [node({ tag: "locality", value: "Currambine", start: 0, end: 10 })],
				}),
			],
		}

		const out = await resolver.resolveTree(input, { defaultCountry: { country: "AU", source: "caller" } })
		const loc = localityOf(out)

		expect(loc?.lat).toBeCloseTo(-31.74, 2)
		expect(loc?.lon).toBeCloseTo(115.74, 2)
		expect(loc?.metadata?.["resolver_country"]).toBe("AU")
	})
})
