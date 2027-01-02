// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The bare-city-name class where the model reads a bare famous name as a `street`,
 *   so span-rescore is the only tier that resolves it: when the span covers the whole unqualified
 *   input the gazetteer is probed unscoped and the locale country becomes an additive bonus
 *   instead of a filter, while every other shape keeps the hard filter byte-for-byte.
 */

import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { createWOFResolver } from "#resolve"
import { findRescoreCandidate } from "#span-rescore"
import { backendNameKey } from "#test/backend-name-key"

const norm = backendNameKey

/**
 * Live rows off the shipped `candidate.db` (`prominence` = log10(population + 1)).
 */
const PLACES: ResolvedPlace[] = [
	{
		...EMPTY_PLACE_FIELDS,
		id: 1,
		name: "Zürich",
		placetype: "locality",
		country: "CH",
		lat: 47.3744,
		lon: 8.541,
		score: 5.6464,
		prominence: 5.6464,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 2,
		name: "Zurich",
		placetype: "locality",
		country: "US",
		lat: 39.2323,
		lon: -99.4347,
		score: 1.9138,
		prominence: 1.9138,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 3,
		name: "Berlin",
		placetype: "locality",
		country: "DE",
		lat: 52.5015,
		lon: 13.4019,
		score: 6.5646,
		prominence: 6.5646,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 4,
		name: "Berlin",
		placetype: "locality",
		country: "US",
		lat: 41.6114,
		lon: -72.7758,
		score: 4.2981,
		prominence: 4.2981,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 5,
		name: "Berlin",
		placetype: "locality",
		country: "US",
		lat: 43.9704,
		lon: -88.9504,
		score: 3.7451,
		prominence: 3.7451,
		exactMatch: true,
	},
	// Manchester: the in-country answer the soft prior must keep.
	{
		...EMPTY_PLACE_FIELDS,
		id: 6,
		name: "Manchester",
		placetype: "locality",
		country: "GB",
		lat: 53.4794,
		lon: -2.2453,
		score: 5.74,
		prominence: 5.74,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 7,
		name: "Manchester",
		placetype: "locality",
		country: "US",
		lat: 42.9848,
		lon: -71.4447,
		score: 5.06,
		prominence: 5.06,
		exactMatch: true,
	},
	// Weimar / Thüringen: a 2-token span containing a real exact match must not outrank the 1-token gold.
	{
		...EMPTY_PLACE_FIELDS,
		id: 8,
		name: "Weimar",
		placetype: "locality",
		country: "DE",
		lat: 50.9783,
		lon: 11.3179,
		score: 4.8144,
		prominence: 4.8144,
		exactMatch: true,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 9,
		name: "Thüringen",
		placetype: "locality",
		country: "AT",
		lat: 47.2,
		lon: 9.79,
		score: 3.3606,
		prominence: 3.3606,
		exactMatch: true,
	},
	// A postcode → point for the not-bare guard, sitting on Berlin, Wisconsin (id 5) so the check admits it.
	{
		...EMPTY_PLACE_FIELDS,
		id: 900,
		name: "54923",
		placetype: "postalcode",
		country: "US",
		lat: 43.97,
		lon: -88.95,
		score: 1,
	},
]

async function makeBackend(
	calls?: Array<{ text: string; country?: string; limit?: number }>
): Promise<ResolverBackend> {
	return {
		async findPlace(query) {
			calls?.push({ text: query.text, country: query.country, limit: query.limit })
			const key = norm(query.text)

			return PLACES.filter(
				(p) =>
					norm(p.name) === key &&
					(!query.country || p.country === query.country) &&
					(query.placetype === "postalcode" ? p.placetype === "postalcode" : p.placetype !== "postalcode")
			).map((p) => ({ ...p }))
		},
	}
}

const node = (over: Partial<AddressNode> & Pick<AddressNode, "tag" | "value" | "start" | "end">): AddressNode => ({
	confidence: 0.4,
	children: [],
	...over,
})

describe("bare-toponym soft country prior (#17)", () => {
	it("resolves a bare 'Zürich' under an en-US locale to Switzerland, not Kansas", async () => {
		const raw = "Zürich"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "US" })

		expect(hit?.place.country).toBe("CH")
		expect(hit?.place.id).toBe(1)
	})

	it("resolves a bare 'Zürich' under an en-GB locale instead of returning nothing", async () => {
		// GB holds no Zurich, so the hard filter would return no result.
		const raw = "Zürich"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "GB" })

		expect(hit?.place.country).toBe("CH")
	})

	it("KEEPS the in-country answer when the locale bonus carries it (Manchester under en-US)", async () => {
		const raw = "Manchester"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "US" })

		expect(hit?.place.country).toBe("US")
		expect(hit?.place.id).toBe(7)
	})

	it("carries the losing namesakes as alternatives so the ambiguity margin stays computable", async () => {
		const raw = "Zürich"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "US" })

		expect(hit?.alternatives.map((a) => a.country)).toContain("US")
	})

	it("does not fire when a postcode qualifies the query (the hard filter remains active)", async () => {
		// A postcode is knowledge rather than a locale guess and has already picked the country.
		const raw = "Berlin 54923"

		const roots = [
			node({ tag: "street", value: "Berlin", start: 0, end: 6 }),
			node({ tag: "postcode", value: "54923", start: 7, end: 12, confidence: 0.95 }),
		]

		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "US", postcode: "54923" })
		expect(hit?.place.country).toBe("US")
		expect(hit?.place.id).toBe(5)
	})

	it("does NOT fire when a region qualifies the query (a qualifier beats population, always)", async () => {
		// The D-rule guard: 'Berlin Wisconsin' must keep resolving to Berlin, Wisconsin.
		const raw = "Berlin Wisconsin"

		const roots = [
			node({ tag: "street", value: "Berlin", start: 0, end: 6 }),
			node({ tag: "region", value: "Wisconsin", start: 7, end: 16, confidence: 0.9 }),
		]

		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), { country: "US" })
		expect(hit?.place.country).toBe("US")
	})

	it("does not fire when the span covers only part of the raw input", async () => {
		// A partial span isn't a bare toponym: 'Weimar Thüringen' keeps the DE-scoped 'Weimar' probe.
		const raw = "Weimar Thüringen"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const calls: Array<{ text: string; country?: string }> = []
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(calls), { country: "DE" })

		expect(hit?.place.id).toBe(8) // Weimar DE rather than Thüringen AT
		expect(calls.filter((c) => c.text === "Thüringen").every((c) => c.country === "DE")).toBe(true)
	})

	it("is byte-stable when the caller supplied no country at all", async () => {
		const raw = "Berlin"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]
		const calls: Array<{ text: string; country?: string; limit?: number }> = []
		const hit = await findRescoreCandidate(raw, roots, await makeBackend(calls), {})

		expect(hit?.place.country).toBe("DE")
		// One probe per span: no widened re-probe when there's no filter to soften.
		expect(calls).toHaveLength(1)
	})

	it("accepts an explicit weight so the prior can be tuned or disabled", async () => {
		const raw = "Zürich"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]

		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), {
			country: "US",
			bareToponymCountryWeight: 99,
		})

		expect(hit?.place.country).toBe("US")
	})

	it("opts out entirely with bareToponymSoftCountry: false", async () => {
		const raw = "Zürich"
		const roots = [node({ tag: "street", value: raw, start: 0, end: raw.length })]

		const hit = await findRescoreCandidate(raw, roots, await makeBackend(), {
			country: "US",
			bareToponymSoftCountry: false,
		})

		expect(hit?.place.country).toBe("US")
		expect(hit?.place.id).toBe(2)
	})
})

/**
 * The other half of the bare-toponym class: queries the model tags `locality`, which reach
 * the admin walk instead of span-rescore, so importance is the only key that separates them.
 */
describe("importance key in the admin walk (#17)", () => {
	const WHITBY: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 1,
			name: "Whitby",
			placetype: "locality",
			country: "CA",
			lat: 43.8798,
			lon: -78.9422,
			score: 5.1085,
			prominence: 5.1085,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 2,
			name: "Whitby",
			placetype: "locality",
			country: "GB",
			lat: 54.4796,
			lon: -0.6251,
			score: 4.1183,
			prominence: 4.1183,
			exactMatch: true,
		},
	]

	const walk = async (candidates: ResolvedPlace[], opts = {}) => {
		const backend: ResolverBackend = {
			async findPlace() {
				return candidates.map((c) => ({ ...c }))
			},
		}

		const tree = {
			raw: "Whitby",
			roots: [node({ tag: "locality", value: "Whitby", start: 0, end: 6, confidence: 0.9 })],
		}

		return createWOFResolver(backend).resolveTree(tree, opts)
	}

	it("prefers the encyclopedically prominent namesake when the gazetteer measures both", async () => {
		const withScores = WHITBY.map((c, i) => ({ ...c, importance: i === 0 ? 0.5089 : 0.5496 }))
		const out = await walk(withScores)
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("GB")
	})

	it("stays on population when the gazetteer measures neither (today's shipped artifact)", async () => {
		const out = await walk(WHITBY)
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("CA")
	})

	it("stands down when a postcode anchor already pinned the country", async () => {
		// Fame is the prior of last resort.
		// An anchor posterior is derived from the address's own postcode.
		// Evidence outranks a prior.
		const withScores = WHITBY.map((c, i) => ({ ...c, importance: i === 0 ? 0.5089 : 0.5496 }))
		const out = await walk(withScores, { anchorPosterior: { CA: 1 } })
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("CA")
	})

	const SOFT_GB = { country: "GB", source: "inferred", strength: "soft" } as const

	it("promotes the in-locale-country namesake when the locale prior is supplied (#27)", async () => {
		const out = await walk(WHITBY, { defaultCountry: SOFT_GB })
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("GB")
	})

	it("is additive, never a filter — a dominant foreign bearer still wins", async () => {
		// The prior is additive, never a filter: `weight: 0` is the identity,
		// so the prior cannot make a place the gazetteer never returned appear.
		const out = await walk(WHITBY, { defaultCountry: SOFT_GB, softCountryWeight: 0 })
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("CA")
	})

	it("stands down under a postcode anchor — evidence outranks a locale guess", async () => {
		const out = await walk(WHITBY, { defaultCountry: SOFT_GB, anchorPosterior: { CA: 1 } })
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("CA")
	})

	it("promotes the in-scope namesake after the rerank, and holds a measured importance lead", async () => {
		const promoted = await walk(WHITBY, { defaultCountry: SOFT_GB, scopeCountryRetrieval: true })

		// Melbourne, Australia against Melbourne, Florida under a US scope is this shape.
		const withScores = WHITBY.map((c, i) => ({ ...c, importance: i === 0 ? 0.5496 : 0.5089 }))
		const held = await walk(withScores, { defaultCountry: SOFT_GB, scopeCountryRetrieval: true })

		expect(promoted.roots[0]?.metadata?.["resolver_country"]).toBe("GB")
		expect(promoted.roots[0]?.metadata?.["soft_country_promotion"]).toBe("GB")
		expect(held.roots[0]?.metadata?.["resolver_country"]).toBe("CA")
	})
})

/**
 * Scope-country retrieval: a population-ordered fetch can hold only another country's namesakes,
 * so the soft scope's own rows are fetched and merged before any prior ranks them.
 */
describe("scope-country retrieval", () => {
	const place = (id: number, country: string, prominence: number): ResolvedPlace => ({
		...EMPTY_PLACE_FIELDS,
		id,
		name: "Camden",
		placetype: "locality",
		country,
		lat: 51.54 + id / 1000,
		lon: -0.14,
		score: prominence,
		prominence,
		exactMatch: true,
	})

	// Five US rows fill the unscoped fetch, and the GB borough ranks below them.
	const US_ROWS = [1, 2, 3, 4, 5].map((id) => place(id, "US", 4.8 - id / 10))
	const BOROUGH = place(38, "GB", 0)

	const backend: ResolverBackend = {
		async findPlace(query) {
			if (query.placetype !== "locality") return []

			if (query.country === "GB") return [BOROUGH]

			if (query.country) return []

			return US_ROWS.map((c) => ({ ...c }))
		},
	}

	const tree = {
		raw: "Camden",
		roots: [node({ tag: "locality", value: "Camden", start: 0, end: 6, confidence: 0.9 })],
	}

	const SOFT_GB = { country: "GB", source: "inferred", strength: "soft" } as const

	it("retrieves the soft country's namesake that the unscoped fetch's limit left out", async () => {
		const off = await createWOFResolver(backend).resolveTree(tree, { defaultCountry: SOFT_GB })

		const on = await createWOFResolver(backend).resolveTree(tree, {
			defaultCountry: SOFT_GB,
			scopeCountryRetrieval: true,
		})

		const ids = (n: AddressNode | undefined) => (n?.alternatives ?? []).map((a) => (a as ResolvedPlace).id)

		expect(ids(off.roots[0])).not.toContain(38)
		expect(ids(on.roots[0])).toContain(38)
	})

	it("reports the same-name places a hard default country excluded", async () => {
		const out = await createWOFResolver(backend).resolveTree(tree, {
			defaultCountry: { country: "GB", source: "caller" },
			scopeCountryRetrieval: true,
		})

		const considered = (out.roots[0]?.considered ?? []) as ResolvedPlace[]

		expect(out.roots[0]?.placeID).toBe("wof:38")
		expect(considered.map((c) => c.id)).toEqual([1, 2, 3, 4, 5])
		expect(considered.every((c) => c.outsideScope === true)).toBe(true)
	})
})

/**
 * The bare-country class: a lone bare locality-tagged country name also races the `country` placetype.
 *
 * An inferred scope is withheld from `country`-placetype lookups while an explicit scope stays supreme.
 */
describe("bare-country class", () => {
	const WORLD: ResolvedPlace[] = [
		// prominence = log10(population + 1).
		{
			...EMPTY_PLACE_FIELDS,
			id: 10,
			name: "Japan",
			placetype: "country",
			country: "JP",
			lat: 37.5293,
			lon: 137.9448,
			score: 8.1013,
			prominence: 8.1013,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 11,
			name: "Japan",
			placetype: "locality",
			country: "US",
			lat: 40.9926,
			lon: -75.9102,
			score: 0,
			prominence: 0,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 12,
			name: "Germany",
			placetype: "country",
			country: "DE",
			lat: 51.1102,
			lon: 10.3923,
			score: 8.9204,
			prominence: 8.9204,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 13,
			name: "Nigeria",
			placetype: "country",
			country: "NG",
			lat: 9,
			lon: 7.9,
			score: 8.3424,
			prominence: 8.3424,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 14,
			name: "Paris",
			placetype: "locality",
			country: "FR",
			lat: 48.8566,
			lon: 2.3522,
			score: 6.3405,
			prominence: 6.3405,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 15,
			name: "Buckingham Palace",
			placetype: "neighbourhood",
			country: "GB",
			lat: 51.500321,
			lon: -0.145433,
			score: 0,
			prominence: 0,
			exactMatch: true,
		},
	]

	const backend = (calls?: Array<{ text: string; placetype?: unknown; country?: string }>): ResolverBackend => ({
		async findPlace(query) {
			calls?.push({ text: query.text, placetype: query.placetype, country: query.country })
			const key = norm(query.text)
			const want = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return WORLD.filter(
				(p) =>
					norm(p.name) === key &&
					(!want || want.includes(p.placetype)) &&
					(!query.country || p.country === query.country.toUpperCase())
			).map((p) => ({ ...p }))
		},
	})

	const bareTree = (tag: "locality" | "country", value: string) => ({
		raw: value,
		roots: [node({ tag, value, start: 0, end: value.length, confidence: 0.9 })],
	})

	it("repicks a bare locality-tagged country name to the country row (Japan over Japan, Pennsylvania)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Japan"))
		const root = out.roots[0]!

		expect(root.metadata?.["resolver_country"]).toBe("JP")
		expect(root.metadata?.["bare_country_repick"]).toBe(true)
		expect(root.lat).toBeCloseTo(37.5293, 3)
	})

	it("keeps the displaced locality first among the alternatives", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Japan"))
		const alternatives = (out.roots[0]?.alternatives ?? []) as readonly ResolvedPlace[]

		expect(alternatives[0]?.country).toBe("US")
	})

	it("resolves a bare name with NO locality namesake through the empty-candidates hook (Nigeria)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Nigeria"))

		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("NG")
		expect(out.roots[0]?.metadata?.["bare_country_repick"]).toBe(true)
	})

	// The race finds the right place, so the repick also retags the node to `country`.
	it("retags a country repick to `country`", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Japan"))

		expect(out.roots[0]?.tag).toBe("country")
	})

	it("retags the no-locality-namesake path too (Nigeria, via the empty-candidates hook)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Nigeria"))

		expect(out.roots[0]?.tag).toBe("country")
	})

	it("leaves an ordinary locality alone — only the race's own picks are retagged", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Paris"))

		expect(out.roots[0]?.tag).toBe("locality")
	})

	it("resolves a bare name with no locality or admin namesake to its sub-locality row (Buckingham Palace)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Buckingham Palace"))
		const root = out.roots[0]!

		expect(root.metadata?.["bare_sublocality_pick"]).toBe(true)
		expect(root.lat).toBeCloseTo(51.500321, 4)
	})

	it("leaves a sub-locality name inside a longer address to the ordinary walk", async () => {
		const tree = {
			raw: "Buckingham Palace, Paris",
			roots: [
				node({ tag: "locality", value: "Buckingham Palace", start: 0, end: 17, confidence: 0.9 }),
				node({ tag: "country", value: "Paris", start: 19, end: 24, confidence: 0.9 }),
			],
		}

		const out = await createWOFResolver(backend()).resolveTree(tree)

		expect(out.roots[0]?.metadata?.["bare_sublocality_pick"]).toBeUndefined()
	})

	it("never fires without a country namesake — bare 'Paris' is byte-stable", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Paris"))
		const root = out.roots[0]!

		expect(root.metadata?.["resolver_country"]).toBe("FR")
		expect(root.metadata?.["bare_country_repick"]).toBeUndefined()
	})

	it("never fires on an address-shaped tree — a second value-containing node keeps the race off", async () => {
		const tree = {
			raw: "Japan, Pennsylvania",
			roots: [
				node({ tag: "locality", value: "Japan", start: 0, end: 5, confidence: 0.9 }),
				node({ tag: "region", value: "Pennsylvania", start: 7, end: 19, confidence: 0.9 }),
			],
		}

		const out = await createWOFResolver(backend()).resolveTree(tree)

		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("US")
		expect(out.roots[0]?.metadata?.["bare_country_repick"]).toBeUndefined()
	})

	it("stays inside an explicit country scope and cannot promote a foreign country row", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("locality", "Japan"), {
			defaultCountry: { country: "US", source: "caller" },
		})

		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("US")
		expect(out.roots[0]?.metadata?.["bare_country_repick"]).toBeUndefined()
	})

	it("resolves a country-TAGGED node under an inferred scope (bare 'Germany' under the en-US default)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("country", "Germany"), {
			defaultCountry: { country: "us", source: "inferred" },
		})

		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("DE")
	})

	it("keeps an explicit scope supreme on country-tagged nodes (byte-stable legacy behavior)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bareTree("country", "Germany"), {
			defaultCountry: { country: "us", source: "caller" },
		})

		expect(out.roots[0]?.metadata?.["resolver_country"]).toBeUndefined()
	})

	it("scopes the country race by the inferred filter's own query country only when explicit", async () => {
		// Under the inferred posture the caller has already withheld the scope for the
		// bare-locality shape, so the race runs worldwide.
		const calls: Array<{ text: string; placetype?: unknown; country?: string }> = []

		await createWOFResolver(backend(calls)).resolveTree(bareTree("locality", "Japan"))
		const race = calls.find((c) => c.placetype === "country")

		expect(race).toBeDefined()
		expect(race?.country).toBeUndefined()
	})
})

describe("bare-region dominance (#1650)", () => {
	const US_STATES: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 20,
			name: "Georgia",
			placetype: "region",
			country: "US",
			lat: 32.6781,
			lon: -83.2229,
			score: 7.0425,
			prominence: 4,
			population: 11_029_227,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 21,
			name: "Georgia",
			placetype: "locality",
			country: "US",
			lat: 44.7282,
			lon: -73.1276,
			score: 3.672,
			prominence: 3.672,
			population: 4697,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 22,
			name: "New York",
			placetype: "region",
			country: "US",
			lat: 42.9,
			lon: -75.6,
			score: 7.2917,
			prominence: 4,
			population: 19_571_216,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 23,
			name: "New York",
			placetype: "locality",
			country: "US",
			lat: 40.7127,
			lon: -74.006,
			score: 6.9465,
			prominence: 4,
			population: 8_840_134,
			exactMatch: true,
		},
	]

	const backend = (): ResolverBackend => ({
		async findPlace(query) {
			const key = norm(query.text)
			const want = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return US_STATES.filter(
				(p) =>
					norm(p.name) === key &&
					(!want || want.includes(p.placetype) || (want.includes("locality") && p.placetype === "locality"))
			).map((p) => ({ ...p }))
		},
	})

	const bare = (value: string) => ({
		raw: value,
		roots: [node({ tag: "locality", value, start: 0, end: value.length, confidence: 0.9 })],
	})

	it("promotes a dominant region namesake over a hamlet (bare Georgia → the 11M state)", async () => {
		const out = await createWOFResolver(backend()).resolveTree(bare("Georgia"))
		const root = out.roots[0]!

		expect(root.metadata?.["bare_region_repick"]).toBe(true)
		expect(root.lat).toBeCloseTo(32.6781, 3)
	})

	it("does NOT promote under the dominance margin (bare New York stays the city)", async () => {
		// State 19.57M vs city 8.84M: log-margin 0.345, under the 0.5 threshold — the famous city holds.
		const out = await createWOFResolver(backend()).resolveTree(bare("New York"))
		const root = out.roots[0]!

		expect(root.metadata?.["bare_region_repick"]).toBeUndefined()
		expect(root.lat).toBeCloseTo(40.7127, 3)
	})
})

describe("symmetric bare region and country-alias arbitration", () => {
	const PLACES_BY_TYPE: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 100,
			name: "Kharkiv",
			placetype: "region",
			country: "UA",
			lat: 49.4831,
			lon: 36.4748,
			score: 6.46,
			prominence: 6.46,
			population: 2_914_212,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 101,
			name: "Kharkiv",
			placetype: "locality",
			country: "UA",
			lat: 49.978,
			lon: 36.231,
			score: 6.16,
			prominence: 6.16,
			population: 1_430_885,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 102,
			name: "Dhaka",
			placetype: "region",
			country: "BD",
			lat: 23.8385,
			lon: 90.2248,
			score: 7.56,
			prominence: 7.56,
			population: 36_433_505,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 103,
			name: "Dhaka",
			placetype: "locality",
			country: "BD",
			lat: 23.7104,
			lon: 90.4074,
			score: 6.84,
			prominence: 6.84,
			population: 6_970_105,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 104,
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
		{
			...EMPTY_PLACE_FIELDS,
			id: 105,
			name: "California",
			placetype: "locality",
			country: "US",
			lat: 38.3004,
			lon: -76.5074,
			score: 4.12,
			prominence: 4.12,
			population: 13_193,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 106,
			name: "Tunisia",
			placetype: "country",
			country: "TN",
			lat: 33.6873,
			lon: 9.0078,
			score: 7.05,
			prominence: 7.05,
			population: 11_800_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 107,
			name: "Tunis",
			placetype: "locality",
			country: "TN",
			lat: 36.8006,
			lon: 10.1793,
			score: 5.84,
			prominence: 5.84,
			population: 693_210,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 108,
			name: "Luxembourg",
			placetype: "country",
			country: "LU",
			lat: 49.7592,
			lon: 6.0866,
			score: 5.8,
			prominence: 5.8,
			population: 640_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 109,
			name: "Luxembourg",
			placetype: "locality",
			country: "LU",
			lat: 49.6116,
			lon: 6.1319,
			score: 5.05,
			prominence: 5.05,
			population: 111_287,
			exactMatch: true,
		},
	]

	const backend: ResolverBackend = {
		async findPlace(query) {
			const key = norm(query.text)
			const want = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

			return PLACES_BY_TYPE.filter((p) => {
				const matchesName = norm(p.name) === key || (key === "tunis" && p.id === 106)

				return (
					matchesName &&
					(!want || want.includes(p.placetype)) &&
					(!query.country || p.country === query.country.toUpperCase())
				)
			}).map((p) => ({ ...p }))
		},
	}

	const capitalLevel = (place: { name: string; country: string | null }) => {
		if (place.name === "Dhaka" && place.country === "BD") return 2

		if (place.name === "Tunis" && place.country === "TN") return 2

		if (place.name === "Luxembourg" && place.country === "LU") return 2

		return 0
	}

	const bareOf = (tag: "region" | "country", value: string) => ({
		raw: value,
		roots: [node({ tag, value, start: 0, end: value.length, confidence: 0.9 })],
	})

	it("repicks a bare region-tagged eponymous city (Kharkiv) to the locality", async () => {
		const out = await createWOFResolver(backend).resolveTree(bareOf("region", "Kharkiv"), { capitalLevel })
		const root = out.roots[0]!

		expect(root.tag).toBe("locality")
		expect(root.placeID).toBe("wof:101")
		expect(root.metadata?.["bare_locality_repick"]).toBe(true)
	})

	it("repicks a bare region-tagged national capital (Dhaka) even past the log-population margin", async () => {
		const out = await createWOFResolver(backend).resolveTree(bareOf("region", "Dhaka"), { capitalLevel })
		const root = out.roots[0]!

		expect(root.tag).toBe("locality")
		expect(root.placeID).toBe("wof:103")
	})

	it("keeps a non-eponymous bare region (California) as a region", async () => {
		const out = await createWOFResolver(backend).resolveTree(bareOf("region", "California"), { capitalLevel })
		const root = out.roots[0]!

		expect(root.tag).toBe("region")
		expect(root.placeID).toBe("wof:104")
	})

	it("repicks a bare country-tagged capital alias (Tunis → Tunisia) to the capital locality while keeping primary country names (Luxembourg)", async () => {
		const tunis = await createWOFResolver(backend).resolveTree(bareOf("country", "Tunis"), { capitalLevel })
		const lux = await createWOFResolver(backend).resolveTree(bareOf("country", "Luxembourg"), { capitalLevel })

		expect(tunis.roots[0]?.tag).toBe("locality")
		expect(tunis.roots[0]?.placeID).toBe("wof:107")
		expect(lux.roots[0]?.tag).toBe("country")
		expect(lux.roots[0]?.placeID).toBe("wof:108")
	})

	it("keeps abbr aliases open for two-character non-Latin city names (전주) while still excluding two-letter ASCII codes (CA)", async () => {
		const jeonjuBackend: ResolverBackend = {
			async findPlace(query) {
				if (query.text === "전주" && query.placetype === "locality") {
					const all: ResolvedPlace[] = [
						{
							...EMPTY_PLACE_FIELDS,
							id: 102_026_471,
							name: "Jeonju",
							placetype: "locality",
							country: "KR",
							lat: 35.8242,
							lon: 127.148,
							population: 711_424,
							score: 5.85,
							prominence: 5.85,
							exactMatch: true,
							nameRole: "abbr",
						},
						{
							...EMPTY_PLACE_FIELDS,
							id: 1_327_211_341,
							name: "Ch'ongsu",
							placetype: "locality",
							country: "KP",
							lat: 40.4475,
							lon: 124.8828,
							population: null,
							score: 0,
							prominence: 0,
							exactMatch: true,
							nameRole: null,
						},
					]

					return all.filter((row) => !row.nameRole || !query.excludeNameRoles?.includes(row.nameRole))
				}

				return []
			},
		}

		const out = await createWOFResolver(jeonjuBackend).resolveTree(bareOf("region", "전주"))

		expect(out.roots[0]?.placeID).toBe("wof:102026471")
		expect(out.roots[0]?.metadata?.["resolver_country"]).toBe("KR")
	})
})
