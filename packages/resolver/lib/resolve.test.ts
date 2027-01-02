// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentTag } from "@mailwoman/codex/component"
import { expandPlacetypeFilter } from "@mailwoman/codex/labels/placetype-map"
import { decodeAsXML, walkNodes } from "@mailwoman/core/decoder"
import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type {
	Ancestor,
	AddressPointLookup,
	InterpolationLookup,
	ResolvedPlace,
	ResolverBackend,
	StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test, vi } from "vitest"

import { createWOFResolver } from "#resolve"

function node(
	tag: ComponentTag,
	value: string,
	start: number,
	end: number,
	children: AddressNode[] = [],
	source?: string,
	sourceID?: string
): AddressNode {
	const n: AddressNode = { tag, value, start, end, confidence: 0.9, children }

	if (source) {
		n.source = source
	}

	if (sourceID) {
		n.sourceID = sourceID
	}

	return n
}

function tree(raw: string, roots: AddressNode[]): AddressTree {
	return { raw, roots }
}

class FakeResolverBackend implements ResolverBackend {
	readonly calls: Array<Parameters<ResolverBackend["findPlace"]>[0]> = []
	readonly #places: ResolvedPlace[]
	readonly #ancestors: Map<number, Ancestor[]>

	constructor(places: ResolvedPlace[], ancestors?: Map<number, Ancestor[]>) {
		this.#places = places
		this.#ancestors = ancestors ?? new Map()
	}

	async findPlace(query: Parameters<ResolverBackend["findPlace"]>[0]): Promise<ResolvedPlace[]> {
		this.calls.push(query)
		const text = query.text.toLowerCase()
		const requested = Array.isArray(query.placetype) ? query.placetype : query.placetype ? [query.placetype] : null

		const types = expandPlacetypeFilter(requested)

		return this.#places
			.filter((p) => p.name.toLowerCase().includes(text))
			.filter((p) => !types || types.includes(p.placetype))
			.filter((p) => !query.country || p.country === query.country)
			.filter((p) => !query.parentID || p.parent_id === query.parentID)
			.slice(0, query.limit ?? 5)
	}

	ancestors(id: number | string): Ancestor[] {
		return this.#ancestors.get(Number(id)) ?? []
	}
}

const FIXTURE_PLACES: ResolvedPlace[] = [
	{
		...EMPTY_PLACE_FIELDS,
		id: 85_633_147,
		name: "United States",
		placetype: "country",
		country: "US",
		lat: 39.5,
		lon: -98,
		score: 10,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 85_633_723,
		name: "France",
		placetype: "country",
		country: "FR",
		lat: 46.5,
		lon: 2.5,
		score: 10,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 85_688_489,
		name: "Texas",
		placetype: "region",
		country: "US",
		parent_id: 85_633_147,
		lat: 31,
		lon: -100,
		score: 9,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 85_688_541,
		name: "Illinois",
		placetype: "region",
		country: "US",
		parent_id: 85_633_147,
		lat: 40,
		lon: -89,
		score: 9,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 101_715_829,
		name: "Paris",
		placetype: "locality",
		country: "US",
		parent_id: 85_688_489,
		lat: 33.66,
		lon: -95.55,
		score: 8,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 101_727_113,
		name: "Springfield",
		placetype: "locality",
		country: "US",
		parent_id: 85_688_541,
		lat: 39.78,
		lon: -89.65,
		score: 8,
	},
	{
		...EMPTY_PLACE_FIELDS,
		id: 101_729_437,
		name: "Springfield",
		placetype: "locality",
		country: "US",
		parent_id: 85_688_543,
		lat: 42.1,
		lon: -72.59,
		score: 8,
	},
]

describe("resolveTree", () => {
	test("decorates a matched node with resolver source + sourceID + lat/lon + placeID", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5)])
		const result = await resolver.resolveTree(input)

		expect(result.roots[0]).toMatchObject({
			tag: "region",
			value: "Texas",
			source: "resolver",
			sourceID: "region:85688489",
			lat: 31,
			lon: -100,
			placeID: "wof:85688489",
		})
	})

	test("preserves classifier attribution into metadata when it gets displaced", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5, [], "rule", "whos_on_first")])
		const result = await resolver.resolveTree(input)

		expect(result.roots[0]?.source).toBe("resolver")

		expect(result.roots[0]?.metadata).toMatchObject({
			classifier_source: "rule",
			classifier_source_id: "whos_on_first",
		})
	})

	test("leaves the node untouched when no candidates match", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Nowheresville", [node("locality", "Nowheresville", 0, 13, [], "neural", "v1")])
		const result = await resolver.resolveTree(input)

		expect(result.roots[0]?.source).toBe("neural")
		expect(result.roots[0]?.sourceID).toBe("v1")
		expect(result.roots[0]?.lat).toBeUndefined()
		expect(result.roots[0]?.placeID).toBeUndefined()
		expect(result.roots[0]?.metadata).toBeUndefined()
	})

	test("does NOT mutate the input tree", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5, [], "rule", "whos_on_first")])
		const before = stringifyJSON(input)
		await resolver.resolveTree(input)
		expect(stringifyJSON(input)).toBe(before)
	})

	test("skips nodes whose tag isn't in the placetype map (street / house_number / etc)", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("123 Main St", [node("street", "Main St", 4, 11), node("house_number", "123", 0, 3)])
		await resolver.resolveTree(input)
		expect(backend.calls).toHaveLength(0)
	})

	test("inherits parent's country code into child queries", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas, Paris", [node("region", "Texas", 0, 5, [node("locality", "Paris", 7, 12)])])
		await resolver.resolveTree(input)

		expect(backend.calls[0]).toMatchObject({ text: "Texas", placetype: "region" })
		expect(backend.calls[0]).not.toHaveProperty("country")

		expect(backend.calls[1]).toMatchObject({ text: "Paris", placetype: "locality", country: "US" })
	})

	test("inherits parent's id into child queries via parentID", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Illinois, Springfield", [
			node("region", "Illinois", 0, 8, [node("locality", "Springfield", 10, 21)]),
		])

		const result = await resolver.resolveTree(input)

		expect(backend.calls[1]).toMatchObject({
			text: "Springfield",
			placetype: "locality",
			parentID: 85_688_541,
		})

		expect(result.roots[0]?.children[0]?.placeID).toBe("wof:101727113")
	})

	test("HardCountry: a confident placer country is a HARD filter, winning over a higher-scored foreign namesake", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Pori",
				placetype: "locality",
				country: "FI",
				lat: 61.48,
				lon: 21.79,
				score: 8,
			},
			{ ...EMPTY_PLACE_FIELDS, id: 2, name: "Pori", placetype: "locality", country: "US", lat: 40, lon: -90, score: 9 },
		]

		const backend = new FakeResolverBackend(places)
		const resolver = createWOFResolver(backend)

		const input = tree("Pori", [node("locality", "Pori", 0, 4)])
		const result = await resolver.resolveTree(input, { hardCountry: "FI" })

		expect(result.roots[0]).toMatchObject({ placeID: "wof:1", lat: 61.48 })

		expect(backend.calls).toHaveLength(3)
		expect(backend.calls.every((c) => c.country === "FI")).toBe(true)
	})

	test("HardCountry miss → node left UNRESOLVED, with NO global retry (the in-region-or-unresolved interface)", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 3,
				name: "Lyon",
				placetype: "locality",
				country: "FR",
				lat: 45.76,
				lon: 4.84,
				score: 9,
			},
		]

		const backend = new FakeResolverBackend(places)
		const resolver = createWOFResolver(backend)

		const input = tree("Lyon", [node("locality", "Lyon", 0, 4, [], "neural", "v1")])

		const result = await resolver.resolveTree(input, { hardCountry: "FI" })

		expect(result.roots[0]?.placeID).toBeUndefined()
		expect(result.roots[0]?.lat).toBeUndefined()
		expect(result.roots[0]?.source).toBe("neural")

		expect(backend.calls.length).toBeGreaterThan(0)
		expect(backend.calls[0]?.country).toBe("FI")
	})

	test("respects maxLookups budget", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas, Illinois, Paris, Springfield", [
			node("region", "Texas", 0, 5),
			node("region", "Illinois", 7, 15),
			node("locality", "Paris", 17, 22),
			node("locality", "Springfield", 24, 35),
		])

		await resolver.resolveTree(input, { maxLookups: 2 })
		expect(backend.calls).toHaveLength(2)
	})

	test("respects minWinningScore — low-score candidate doesn't win", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5, [], "rule", "whos_on_first")])
		const result = await resolver.resolveTree(input, { minWinningScore: 100 })

		expect(result.roots[0]?.source).toBe("rule")
		expect(result.roots[0]?.sourceID).toBe("whos_on_first")
		expect(result.roots[0]?.placeID).toBeUndefined()
	})

	test("a minWinningScore refusal is not reopened by span-rescore", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Paris", [node("locality", "Paris", 0, 5, [], "rule", "whos_on_first")])

		const result = await resolver.resolveTree(input, { minWinningScore: 9 })

		expect(result.roots[0]?.placeID).toBeUndefined()
		expect(result.roots[0]?.source).toBe("rule")
		expect(backend.calls.filter((call) => call.placetype === "locality")).toHaveLength(1)
	})

	test("span-rescore still runs when a tree is unresolved without any refusal", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Nowhere", [node("locality", "Nowhere", 0, 7)])

		await resolver.resolveTree(input)

		expect(backend.calls.filter((call) => call.placetype === "locality")).toHaveLength(2)
	})

	test("PlacetypeMap override can disable a default mapping", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5)])

		await resolver.resolveTree(input, { placetypeMap: { country: "country" } })

		expect(backend.calls.filter((c) => c.placetype === "region")).toHaveLength(0)
	})

	test("backend errors are caught and the node falls through unchanged", async () => {
		const backend: ResolverBackend = {
			async findPlace() {
				throw new Error("backend boom")
			},
		}

		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5, [], "rule", "whos_on_first")])
		const result = await resolver.resolveTree(input)
		expect(result.roots[0]?.source).toBe("rule")
		expect(result.roots[0]?.placeID).toBeUndefined()
	})

	test("empty-value node doesn't issue a lookup", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("", [node("region", "  ", 0, 2)])
		await resolver.resolveTree(input)
		expect(backend.calls).toHaveLength(0)
	})

	test("emits lat/lon/place in XML serialization after resolve", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5)])
		const result = await resolver.resolveTree(input)
		const xml = decodeAsXML(result)

		expect(xml).toContain(`src="resolver:region:85688489"`)
		expect(xml).toContain(`lat="31.000000"`)
		expect(xml).toContain(`lon="-100.000000"`)
		expect(xml).toContain(`place="wof:85688489"`)
	})

	test("XML serializer can suppress geo + place via opts", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5)])
		const result = await resolver.resolveTree(input)
		const xml = decodeAsXML(result, { includeGeo: false, includePlace: false })

		expect(xml).not.toContain("lat=")
		expect(xml).not.toContain("lon=")
		expect(xml).not.toContain("place=")

		expect(xml).toContain("src=")
	})

	test("backend call site receives candidatesPerLookup as `limit`", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES)
		const findPlaceSpy = vi.spyOn(backend, "findPlace")
		const resolver = createWOFResolver(backend)

		const input = tree("Texas", [node("region", "Texas", 0, 5)])
		await resolver.resolveTree(input, { candidatesPerLookup: 3 })
		expect(findPlaceSpy).toHaveBeenCalledWith(expect.objectContaining({ limit: 3 }))
	})
})

describe("resolveTree — alternatives (candidate-list API)", () => {
	const AMBIG_PLACES: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 101_727_113,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			parent_id: 85_688_541,
			lat: 39.78,
			lon: -89.65,
			score: 8,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 101_728_010,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			parent_id: 85_688_547,
			lat: 37.21,
			lon: -93.29,
			score: 7,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 101_729_887,
			name: "Springfield",
			placetype: "locality",
			country: "US",
			parent_id: 85_688_549,
			lat: 42.1,
			lon: -72.59,
			score: 6,
		},
	]

	test("surfaces runner-up candidates on resolved node", async () => {
		const backend = new FakeResolverBackend(AMBIG_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Springfield", [node("locality", "Springfield", 0, 11)])
		const result = await resolver.resolveTree(input)
		const root = result.roots[0]!

		expect(root.placeID).toBe("wof:101727113")
		expect(root.lat).toBe(39.78)

		expect(root.alternatives).toBeDefined()
		const alts = root.alternatives as ResolvedPlace[]
		expect(alts).toHaveLength(2)
		expect(alts[0]?.id).toBe(101_728_010)
		expect(alts[1]?.id).toBe(101_729_887)
	})

	test("alternatives is absent (not just empty) when only one candidate", async () => {
		const backend = new FakeResolverBackend([AMBIG_PLACES[0]!])
		const resolver = createWOFResolver(backend)

		const input = tree("Springfield", [node("locality", "Springfield", 0, 11)])
		const result = await resolver.resolveTree(input)
		expect(result.roots[0]?.alternatives).toBeUndefined()
	})

	test("alternatives is absent when no candidates resolved", async () => {
		const backend = new FakeResolverBackend([])
		const resolver = createWOFResolver(backend)

		const input = tree("Atlantis", [node("locality", "Atlantis", 0, 8)])
		const result = await resolver.resolveTree(input)
		expect(result.roots[0]?.alternatives).toBeUndefined()
		expect(result.roots[0]?.placeID).toBeUndefined()
	})

	test("alternatives respects candidatesPerLookup (top + alternatives = limit)", async () => {
		const backend = new FakeResolverBackend(AMBIG_PLACES)
		const resolver = createWOFResolver(backend)

		const input = tree("Springfield", [node("locality", "Springfield", 0, 11)])
		const result = await resolver.resolveTree(input, { candidatesPerLookup: 2 })
		const root = result.roots[0]!

		expect(root.placeID).toBe("wof:101727113")
		const alts = root.alternatives as ResolvedPlace[]
		expect(alts).toHaveLength(1)
	})

	test("Anchor posterior re-ranks locality candidates by country, off by default", async () => {
		const berlins: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Berlin",
				placetype: "locality",
				country: "US",
				lat: 44.46,
				lon: -71.18,
				score: 8,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 2,
				name: "Berlin",
				placetype: "locality",
				country: "DE",
				lat: 52.52,
				lon: 13.4,
				score: 7,
			},
		]

		const input = tree("Berlin", [node("locality", "Berlin", 0, 6)])

		const off = await createWOFResolver(new FakeResolverBackend(berlins)).resolveTree(input)
		expect(off.roots[0]!.placeID).toBe("wof:1")

		const on = await createWOFResolver(new FakeResolverBackend(berlins)).resolveTree(input, {
			anchorPosterior: { DE: 1 },
		})

		expect(on.roots[0]!.placeID).toBe("wof:2")

		expect((on.roots[0]!.alternatives as ResolvedPlace[])[0]!.id).toBe(1)
	})

	test("Anchor posterior leaves the pick unchanged when it already agrees", async () => {
		const berlins: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Berlin",
				placetype: "locality",
				country: "US",
				lat: 44.46,
				lon: -71.18,
				score: 8,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 2,
				name: "Berlin",
				placetype: "locality",
				country: "DE",
				lat: 52.52,
				lon: 13.4,
				score: 7,
			},
		]

		const input = tree("Berlin", [node("locality", "Berlin", 0, 6)])

		const on = await createWOFResolver(new FakeResolverBackend(berlins)).resolveTree(input, {
			anchorPosterior: { US: 1 },
		})

		expect(on.roots[0]!.placeID).toBe("wof:1")
	})

	test("Anchor posterior keeps the importance order among candidates in the country it picks (#3057)", async () => {
		// Two Wisconsin Claytons: the larger town by prominence and the more important locality,
		// the one `Clayton, WI` resolves to without a posterior.
		const claytons: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 404_495_527,
				name: "Clayton",
				placetype: "locality",
				country: "US",
				lat: 44.2,
				lon: -88.58,
				score: 3.66,
				prominence: 3.66,
				importance: 0.18,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 101_732_855,
				name: "Clayton",
				placetype: "locality",
				country: "US",
				lat: 45.32,
				lon: -92.17,
				score: 2.74,
				prominence: 2.74,
				importance: 0.29,
			},
		]

		const input = tree("Clayton", [node("locality", "Clayton", 0, 7)])

		const without = await createWOFResolver(new FakeResolverBackend(claytons)).resolveTree(input)

		const withPosterior = await createWOFResolver(new FakeResolverBackend(claytons)).resolveTree(input, {
			anchorPosterior: { US: 1 },
		})

		expect(without.roots[0]!.placeID).toBe("wof:101732855")
		expect(withPosterior.roots[0]!.placeID).toBe("wof:101732855")
	})

	test("Anchor posterior re-ranks REGION candidates by country, off by default", async () => {
		const regions: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Vermontia",
				placetype: "region",
				country: "IT",
				lat: 42.4,
				lon: 12.1,
				score: 8,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 2,
				name: "Vermontia",
				placetype: "region",
				country: "US",
				lat: 44,
				lon: -72.7,
				score: 7,
			},
		]

		const input = tree("Vermontia", [node("region", "Vermontia", 0, 9)])

		const off = await createWOFResolver(new FakeResolverBackend(regions)).resolveTree(input)
		expect(off.roots[0]!.placeID).toBe("wof:1")

		const on = await createWOFResolver(new FakeResolverBackend(regions)).resolveTree(input, {
			anchorPosterior: { US: 1 },
		})

		expect(on.roots[0]!.placeID).toBe("wof:2")
		expect((on.roots[0]!.alternatives as ResolvedPlace[])[0]!.id).toBe(1)
	})

	test("Anchor posterior keeps the EXACT match within the pinned country — tier-safe", async () => {
		const regions: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Maineland",
				placetype: "region",
				country: "US",
				lat: 45,
				lon: -69,
				score: 5,
				exactMatch: true,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 2,
				name: "Missouriland",
				placetype: "region",
				country: "US",
				lat: 38,
				lon: -92,
				score: 7,
				exactMatch: false,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 3,
				name: "Messinaland",
				placetype: "region",
				country: "IT",
				lat: 38,
				lon: 15,
				score: 6,
				exactMatch: true,
			},
		]

		const input = tree("land", [node("region", "land", 0, 4)])

		const on = await createWOFResolver(new FakeResolverBackend(regions)).resolveTree(input, {
			anchorPosterior: { US: 1 },
		})

		expect(on.roots[0]!.placeID).toBe("wof:1")
	})

	test("Region span resolves to a macroregion fallback when no exact region exists", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 404_227_501,
				name: "Veneto",
				placetype: "macroregion",
				country: "IT",
				lat: 45.65,
				lon: 11.86,
				score: 9,
			},
		]

		const input = tree("Veneto", [node("region", "Veneto", 0, 6)])

		const out = await createWOFResolver(new FakeResolverBackend(places)).resolveTree(input, {
			defaultCountry: { country: "IT", source: "caller" },
		})

		const r = out.roots[0]!
		expect(r.placeID).toBe("wof:404227501")
		expect(r.sourceID).toBe("macroregion:404227501")
		expect(r.metadata?.["resolution_quality"]).toBe("fallback")
	})

	test("Exact region is preferred over a same-name macroregion — no fallback annotation", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Foo",
				placetype: "macroregion",
				country: "IT",
				lat: 45,
				lon: 11,
				score: 9,
			},
			{ ...EMPTY_PLACE_FIELDS, id: 2, name: "Foo", placetype: "region", country: "IT", lat: 46, lon: 12, score: 7 },
		]

		const input = tree("Foo", [node("region", "Foo", 0, 3)])

		const out = await createWOFResolver(new FakeResolverBackend(places)).resolveTree(input, {
			defaultCountry: { country: "IT", source: "caller" },
		})

		const r = out.roots[0]!
		expect(r.sourceID).toBe("region:2")
		expect(r.metadata?.["resolution_quality"]).toBeUndefined()

		expect((r.alternatives as ResolvedPlace[])[0]!.id).toBe(1)
	})

	test("County/subregion span resolves to a macrocounty fallback", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 404_227_567,
				name: "Oberbayern",
				placetype: "macrocounty",
				country: "DE",
				lat: 48,
				lon: 11.5,
				score: 8,
			},
		]

		const input = tree("Oberbayern", [node("subregion", "Oberbayern", 0, 10)])

		const out = await createWOFResolver(new FakeResolverBackend(places)).resolveTree(input, {
			defaultCountry: { country: "DE", source: "caller" },
		})

		const r = out.roots[0]!
		expect(r.sourceID).toBe("macrocounty:404227567")
		expect(r.metadata?.["resolution_quality"]).toBe("fallback")
	})

	test("Borough/localadmin under a locality query are NOT fallbacks ( scope condition)", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 421_205_765,
				name: "Brooklyn",
				placetype: "borough",
				country: "US",
				lat: 40.65,
				lon: -73.95,
				score: 8,
			},
		]

		const input = tree("Brooklyn", [node("locality", "Brooklyn", 0, 8)])

		const out = await createWOFResolver(new FakeResolverBackend(places)).resolveTree(input, {
			defaultCountry: { country: "US", source: "caller" },
		})

		const r = out.roots[0]!
		expect(r.sourceID).toBe("borough:421205765")
		expect(r.metadata?.["resolution_quality"]).toBeUndefined()
	})

	const LINEAGE = new Map<number, Ancestor[]>([
		[
			101_727_113,
			[
				{ id: 85_688_541, placetype: "region", name: "Illinois" },
				{ id: 85_633_147, placetype: "country", name: "United States" },
			],
		],
	])

	test("IncludeAncestors stamps the lineage onto a resolved node", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES, LINEAGE)

		const input = tree("Illinois, Springfield", [
			node("region", "Illinois", 0, 8, [node("locality", "Springfield", 10, 21)]),
		])

		const result = await createWOFResolver(backend).resolveTree(input, { includeAncestors: true })
		const locality = result.roots[0]?.children[0]
		expect(locality?.placeID).toBe("wof:101727113")

		expect(locality?.metadata?.["ancestors"]).toEqual([
			{ id: 85_688_541, placetype: "region", name: "Illinois" },
			{ id: 85_633_147, placetype: "country", name: "United States" },
		])
	})

	test("IncludeAncestors reads the lineage of a place a later pass gave the node (#2994)", async () => {
		const place = (id: number, country: string): ResolvedPlace => ({
			...EMPTY_PLACE_FIELDS,
			id,
			name: id === 99 ? "Lebanon" : "Beirut",
			placetype: id === 99 ? "country" : "locality",
			country,
			lat: id,
			lon: id,
			score: 1,
			exactMatch: true,
		})

		// The walk's scoped lookup answers a US namesake, and the explicit-country pass's
		// unscoped lookup answers the Lebanese place, so the pass replaces the walk's pick.
		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "country" || query.text === "Lebanon") return [place(99, "LB")]

				return query.parentID == null && query.country === "LB" ? [place(2, "LB")] : [place(1, "US")]
			},
			ancestors: (id) => [{ id: Number(id) * 10, placetype: "region", name: `region of ${id}` }],
		}

		const input = tree("Beirut, Lebanon", [node("country", "Lebanon", 8, 15, [node("locality", "Beirut", 0, 6)])])
		const result = await createWOFResolver(backend).resolveTree(input, { includeAncestors: true })
		const locality = result.roots[0]?.children[0]

		expect(locality?.metadata?.["explicit_country_repicked"]).toBe(true)
		expect(locality?.placeID).toBe("wof:2")
		expect(locality?.metadata?.["ancestors"]).toEqual([{ id: 20, placetype: "region", name: "region of 2" }])
	})

	test("IncludeAncestors is OFF by default — no ancestors metadata", async () => {
		const backend = new FakeResolverBackend(FIXTURE_PLACES, LINEAGE)

		const input = tree("Illinois, Springfield", [
			node("region", "Illinois", 0, 8, [node("locality", "Springfield", 10, 21)]),
		])

		const result = await createWOFResolver(backend).resolveTree(input)
		expect(result.roots[0]?.children[0]?.metadata?.["ancestors"]).toBeUndefined()
	})
})

describe("ResolveTree — interpolation tier", () => {
	const fakeInterp: InterpolationLookup = {
		find: ({ street, number }) =>
			street.toLowerCase().includes("main") && number === "42"
				? {
						lat: 44.1,
						lon: -72.5,
						interpolated: true,
						method: "tiger_range",
						parityMatched: true,
						bracket: "both",
						uncertaintyM: 35,
						source: "tiger:edges",
						release: "TIGER2023",
					}
				: null,
		radiusCalibration: null,
	}

	const addrTree = () =>
		tree("42 Main St 05601", [
			node("house_number", "42", 0, 2),
			node("street", "Main St", 3, 10),
			node("postcode", "05601", 11, 16),
		])

	test("stamps the interpolated point onto the street node on a hit", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const result = await resolver.resolveTree(addrTree(), { interpolation: fakeInterp })
		const street = result.roots.find((n) => n.tag === "street")

		expect(street?.metadata).toMatchObject({
			resolution_tier: "interpolated",
			uncertainty_m: 35,
			interpolation_method: "tiger_range",
			parity_matched: true,
			interpolation_bracket: "both",
			interpolated_point: { lat: 44.1, lon: -72.5, source: "tiger:edges", release: "TIGER2023" },
		})

		expect(street?.metadata?.["address_point"]).toBeUndefined()
	})

	test("byte-stable when the flag is absent", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const withFlagOff = await resolver.resolveTree(addrTree())
		const street = withFlagOff.roots.find((n) => n.tag === "street")
		expect(street?.metadata?.["resolution_tier"]).toBeUndefined()
		expect(street?.metadata?.["interpolated_point"]).toBeUndefined()
	})

	test("exact address-point tier wins — interpolation never overrides a situs point", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const exact = {
			find: () => ({
				lat: 44.2,
				lon: -72.6,
				source: "overture:NAD",
				release: "2026-05-20.0",
				localityNorm: null,
				postcode: null,
			}),
		}

		const result = await resolver.resolveTree(addrTree(), { addressPoints: exact, interpolation: fakeInterp })
		const street = result.roots.find((n) => n.tag === "street")
		expect(street?.metadata?.["resolution_tier"]).toBe("address_point")
		expect(street?.metadata?.["address_point"]).toMatchObject({ lat: 44.2, lon: -72.6 })

		expect(street?.metadata?.["interpolated_point"]).toBeUndefined()
	})

	test("retries an exact address point after span-rescore recovers its locality", async () => {
		const backend = new FakeResolverBackend([
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Thames",
				placetype: "locality",
				country: "NZ",
				lat: -37.1368,
				lon: 175.6056,
				score: 9,
				exactMatch: true,
			},
		])

		const calls: Parameters<AddressPointLookup["find"]>[0][] = []

		const exact: AddressPointLookup = {
			find: (query) => {
				calls.push(query)

				return query.locality === "Thames"
					? {
							lat: -37.137364,
							lon: 175.541779,
							source: "openstreetmap:nz",
							release: "2026-08-06",
							localityNorm: null,
							postcode: null,
						}
					: null
			},
		}

		const input = tree("620B Pollen Street, Thames", [
			node("street", "Pollen", 5, 11, [node("house_number", "620B", 0, 4), node("street_suffix", "Street", 12, 18)]),
			node("region", "Thames", 20, 26),
		])

		const result = await createWOFResolver(backend).resolveTree(input, {
			addressPoints: exact,
			defaultCountry: { country: "NZ", source: "caller" },
		})

		const street = result.roots.find((n) => n.tag === "street")
		const locality = result.roots.find((n) => n.tag === "locality")

		expect(calls).toHaveLength(2)
		expect(calls[0]).toMatchObject({ street: "Pollen Street", number: "620B", locality: null })
		expect(calls[1]).toMatchObject({ street: "Pollen Street", number: "620B", locality: "Thames" })
		expect(locality?.metadata?.["span_rescore"]).toBe(true)

		expect(street?.metadata).toMatchObject({
			resolution_tier: "address_point",
			address_point: { lat: -37.137364, lon: 175.541779 },
		})
	})

	test("Miss → no stamp, admin untouched", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const missTree = tree("999 Main St 05601", [
			node("house_number", "999", 0, 3),
			node("street", "Main St", 4, 11),
			node("postcode", "05601", 12, 17),
		])

		const result = await resolver.resolveTree(missTree, { interpolation: fakeInterp })
		const street = result.roots.find((n) => n.tag === "street")
		expect(street?.metadata?.["resolution_tier"]).toBeUndefined()
	})

	test("Reassembles the full street (prefix+name+suffix) for the lookup query ( coverage fix)", async () => {
		let queried: string | null = null

		const recorder: InterpolationLookup = {
			find: ({ street }) => {
				queried = street

				return null
			},
			radiusCalibration: null,
		}

		const nested = tree("344 East Sheldon Rd 05450", [
			node("street", "Sheldon", 8, 15, [
				node("house_number", "344", 0, 3),
				node("street_prefix", "East", 4, 8),
				node("street_suffix", "Rd", 16, 18),
				node("postcode", "05450", 19, 24),
			]),
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		await resolver.resolveTree(nested, { interpolation: recorder })
		expect(queried).toBe("East Sheldon Rd")
	})

	test("Folds a directional quadrant mis-tagged `unit` into the street key ( admin-tail)", async () => {
		let queried: string | null = null

		const recorder: InterpolationLookup = {
			find: ({ street }) => {
				queried = street

				return null
			},
			radiusCalibration: null,
		}

		const dirTree = tree("1532 Taylor Street Ne 20018", [
			node("house_number", "1532", 0, 4),
			node("street", "Taylor Street", 5, 18),
			node("unit", "Ne", 19, 21),
			node("postcode", "20018", 22, 27),
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		await resolver.resolveTree(dirTree, { interpolation: recorder })
		expect(queried).toBe("Taylor Street Ne")
	})

	test("a non-directional `unit` is NOT folded into the street key (byte-stable)", async () => {
		let queried: string | null = null

		const recorder: InterpolationLookup = {
			find: ({ street }) => {
				queried = street

				return null
			},
			radiusCalibration: null,
		}

		const aptTree = tree("1532 Taylor Street Apt 4 20018", [
			node("house_number", "1532", 0, 4),
			node("street", "Taylor Street", 5, 18),
			node("unit", "Apt 4", 19, 24),
			node("postcode", "20018", 25, 30),
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		await resolver.resolveTree(aptTree, { interpolation: recorder })
		expect(queried).toBe("Taylor Street")
	})

	test("No house_number → tier never fires", async () => {
		let called = false

		const spy: InterpolationLookup = {
			find: (q) => {
				called = true

				return fakeInterp.find(q)
			},
			radiusCalibration: null,
		}

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const noHn = tree("Main St", [node("street", "Main St", 0, 7)])
		await resolver.resolveTree(noHn, { interpolation: spy })
		expect(called).toBe(false)
	})

	test("Artifact-carried radiusCalibration is byte-identical to the caller-supplied factor", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const artifactInterp: InterpolationLookup = { find: fakeInterp.find, radiusCalibration: 1.7 }

		const viaCaller = await resolver.resolveTree(addrTree(), {
			interpolation: fakeInterp,
			interpolationRadiusCalibration: 1.7,
		})

		const viaArtifact = await resolver.resolveTree(addrTree(), { interpolation: artifactInterp })

		expect(stringifyJSON(viaArtifact)).toBe(stringifyJSON(viaCaller))
		const street = viaArtifact.roots.find((n) => n.tag === "street")

		expect(street?.metadata).toMatchObject({
			uncertainty_m: Math.round(35 * 1.7),
			uncertainty_raw_m: 35,
			uncertainty_calibration: 1.7,
		})
	})

	test("an explicit caller factor overrides the artifact's (@internal instrument override)", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const artifactInterp: InterpolationLookup = { find: fakeInterp.find, radiusCalibration: 1.7 }

		const result = await resolver.resolveTree(addrTree(), {
			interpolation: artifactInterp,
			interpolationRadiusCalibration: 2,
		})

		const street = result.roots.find((n) => n.tag === "street")
		expect(street?.metadata?.["uncertainty_calibration"]).toBe(2)
		expect(street?.metadata?.["uncertainty_m"]).toBe(70)
	})

	test("artifact-silent + caller-silent stays raw (the shipped-fleet path, byte-stable)", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))
		const result = await resolver.resolveTree(addrTree(), { interpolation: fakeInterp })
		const street = result.roots.find((n) => n.tag === "street")
		expect(street?.metadata?.["uncertainty_m"]).toBe(35)
		expect(street?.metadata?.["uncertainty_raw_m"]).toBeUndefined()
		expect(street?.metadata?.["uncertainty_calibration"]).toBeUndefined()
	})
})

function fakeStreetCentroids(
	entries: Array<{ street: string; commune: string; lat: number; lon: number }>,
	onCall?: () => void
): StreetCentroidLookup {
	const key = (s: string, c: string) =>
		`${s
			.toLowerCase()
			.replaceAll(/['’]/g, "")
			.replaceAll("-", " ")
			.replaceAll(/\s+/g, " ")
			.trim()}|${c.toLowerCase().trim()}`

	const map = new Map(entries.map((e) => [key(e.street, e.commune), e]))

	return {
		find: (q) => {
			onCall?.()
			const commune = q.locality ?? q.postcode ?? ""
			const e = map.get(key(q.street, commune))

			return e ? { lat: e.lat, lon: e.lon, uncertaintyM: 120, source: "ban:fr", release: "2026-05-18" } : null
		},
	}
}

const frProvider = (lookup: StreetCentroidLookup) => (country: string) => (country === "fr" ? lookup : null)

function streetTier(t: AddressTree): AddressNode | null {
	for (const n of walkNodes(t.roots)) {
		if (n.tag === "street" && n.metadata?.["resolution_tier"] === "street") return n
	}

	return null
}

describe("ResolveTree — street-centroid tier", () => {
	test("recovers a thoroughfare the model mis-parsed as a locality (via the FR country hint)", async () => {
		const lookup = fakeStreetCentroids([{ street: "place bellecour", commune: "Lyon", lat: 45.7576, lon: 4.8317 }])
		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Place Bellecour, Lyon", [
			node("locality", "Place Bellecour", 0, 15),
			node("region", "Lyon", 17, 21),
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })
		const street = streetTier(out)
		expect(street).toBeDefined()
		expect(street!.metadata!["street_centroid"]).toMatchObject({ lat: 45.7576, lon: 4.8317, source: "ban:fr" })
		expect(street!.metadata!["uncertainty_m"]).toBe(120)
	})

	test("recovers the commune from the raw comma-split when the parse dropped it", async () => {
		const lookup = fakeStreetCentroids([
			{ street: "rue sainte catherine", commune: "Bordeaux", lat: 44.8364, lon: -0.5736 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Rue Sainte-Catherine, Bordeaux", [
			node("locality", "e", 0, 1),
			node("street", "Rue Sainte-Catherine", 0, 20),
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })
		const street = streetTier(out)
		expect(street?.metadata?.["street_centroid"]).toMatchObject({ lat: 44.8364, lon: -0.5736 })
	})

	test("Unions the RESOLVED-tree country when no hint pins it (placer mis-route recovery)", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1,
				name: "Bordeaux",
				placetype: "locality",
				country: "FR",
				lat: 44.84,
				lon: -0.58,
				score: 9,
			},
		]

		const lookup = fakeStreetCentroids([
			{ street: "cours de lintendance", commune: "Bordeaux", lat: 44.8419, lon: -0.5772 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(places))

		const input = tree("Cours de l'Intendance, Bordeaux", [
			node("locality", "Cours de l'Intendance", 0, 21),
			node("locality", "Bordeaux", 23, 31),
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup) })
		expect(streetTier(out)?.metadata?.["street_centroid"]).toMatchObject({ lat: 44.8419, lon: -0.5772 })
	})

	test(": a span-rescored locality that contradicts the register commune is dropped ('Rue' ≠ 'Bordeaux')", async () => {
		const lookup = fakeStreetCentroids([
			{ street: "rue sainte catherine", commune: "Bordeaux", lat: 44.8364, lon: -0.5736 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Rue Sainte-Catherine, Bordeaux", [
			node("region", "Bordeaux", 22, 30, [
				node("street", "Sainte-Catherine", 4, 20, [node("street_prefix", "Rue", 0, 3)]),
			]),
			{
				tag: "locality",
				value: "Rue",
				start: 0,
				end: 3,
				confidence: 0.5,
				children: [],
				placeID: "wof:404374855",
				lat: 50.2785,
				lon: 1.6651,
				metadata: { resolver_name: "Rue", resolver_country: "FR", span_rescore: true },
			},
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })
		const street = streetTier(out)
		expect(street?.metadata?.["street_centroid"]).toMatchObject({ lat: 44.8364, lon: -0.5736 })
		expect(street?.metadata?.["street_locality"]).toBe("Bordeaux")

		const localities = out.roots.filter((n) => n.tag === "locality")
		expect(localities).toHaveLength(0)
	})

	test(": a span-rescored locality that MATCHES the register commune is kept", async () => {
		const lookup = fakeStreetCentroids([
			{ street: "rue sainte catherine", commune: "Bordeaux", lat: 44.8364, lon: -0.5736 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Rue Sainte-Catherine, Bordeaux", [
			node("street", "Rue Sainte-Catherine", 0, 20),
			{
				tag: "locality",
				value: "bordeaux",
				start: 22,
				end: 30,
				confidence: 0.5,
				children: [],
				placeID: "wof:117496",
				lat: 44.84,
				lon: -0.58,
				metadata: { resolver_name: "Bordeaux", resolver_country: "FR", span_rescore: true },
			},
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })
		const localities = out.roots.filter((n) => n.tag === "locality")
		expect(localities).toHaveLength(1)
	})

	test(": the register-commune fold is diacritic-insensitive ('Sète' ≡ 'Sete')", async () => {
		const lookup = fakeStreetCentroids([
			{ street: "allee pierre barthas", commune: "Sete", lat: 43.403651, lon: 3.670243 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Allee Pierre Barthas, Sete", [
			node("street", "Allee Pierre Barthas", 0, 20),
			{
				tag: "locality",
				value: "Barthas",
				start: 13,
				end: 20,
				confidence: 0.5,
				children: [],
				metadata: { resolver_name: "Sète", resolver_country: "FR", span_rescore: true },
			},
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })

		expect(out.roots.filter((n) => n.tag === "locality")).toHaveLength(1)
	})

	test(": a differently-accented fold does not weaken the condition ('Lyon' ≠ 'Sete')", async () => {
		const lookup = fakeStreetCentroids([
			{ street: "allee pierre barthas", commune: "Sete", lat: 43.403651, lon: 3.670243 },
		])

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Allee Pierre Barthas, Sete", [
			node("street", "Allee Pierre Barthas", 0, 20),
			{
				tag: "locality",
				value: "Barthas",
				start: 13,
				end: 20,
				confidence: 0.5,
				children: [],
				metadata: { resolver_name: "Lyon", resolver_country: "FR", span_rescore: true },
			},
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })

		expect(out.roots.filter((n) => n.tag === "locality")).toHaveLength(0)
	})

	test("answers a numbered address whose number no address tier answered (#3508)", async () => {
		let called = false

		const lookup = fakeStreetCentroids([{ street: "rue de rivoli", commune: "Paris", lat: 1, lon: 2 }], () => {
			called = true
		})

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("10 Rue de Rivoli, Paris", [
			node("house_number", "10", 0, 2),
			node("street", "Rue de Rivoli", 3, 16),
			node("locality", "Paris", 18, 23),
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["fr"] })
		expect(called).toBe(true)
		expect(streetTier(out)).not.toBeNull()
	})

	test("No matching country → the lookup is never consulted (byte-stable)", async () => {
		let called = false

		const lookup = fakeStreetCentroids([{ street: "place bellecour", commune: "Lyon", lat: 1, lon: 2 }], () => {
			called = true
		})

		const resolver = createWOFResolver(new FakeResolverBackend(FIXTURE_PLACES))

		const input = tree("Main Street, Springfield", [
			node("street", "Main Street", 0, 11),
			node("locality", "Springfield", 13, 24),
		])

		const out = await resolver.resolveTree(input, { streetCentroids: frProvider(lookup), streetCountryHints: ["us"] })
		expect(called).toBe(false)
		expect(streetTier(out)).toBeNull()
	})
})

describe("scoped sub-locality fallback", () => {
	const switzerland: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_633_051,
		name: "Switzerland",
		placetype: "country",
		country: "CH",
		lat: 46.8,
		lon: 8.2,
		score: 10,
	}

	const bumplizNeighborhood: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_905_111,
		name: "Bümpliz",
		placetype: "neighbourhood",
		country: "CH",
		parent_id: 101_748_283,
		lat: 46.9426,
		lon: 7.3924,
		score: 7.5,
		exactMatch: true,
	}

	test("resolves a country-scoped locality miss to an exact located neighborhood", async () => {
		const backend = new FakeResolverBackend([switzerland, bumplizNeighborhood])
		const resolver = createWOFResolver(backend)
		const traces: Array<{ checks: string[]; picked: { id: number | string } | null }> = []

		const input = tree("Bümpliz, Switzerland", [
			node("country", "Switzerland", 9, 20, [node("locality", "Bümpliz", 0, 7)]),
		])

		const out = await resolver.resolveTree(input, {
			traceSink: (record) => traces.push({ checks: record.checks, picked: record.picked }),
		})

		const loc = out.roots[0]!.children[0]!

		expect(loc.lat).toBeCloseTo(46.9426, 4)
		expect(loc.lon).toBeCloseTo(7.3924, 4)
		expect(loc.metadata?.["resolver_name"]).toBe("Bümpliz")
		expect(loc.sourceID).toBe("neighbourhood:85905111")

		expect(traces.some((t) => t.checks.includes("scoped_sublocality_fallback") && t.picked?.id === 85_905_111)).toBe(
			true
		)

		expect(
			backend.calls.some(
				(c) =>
					c.text === "Bümpliz" &&
					c.placetype === "neighbourhood" &&
					c.country === "CH" &&
					c.excludeNameRoles?.includes("abbr") &&
					c.excludeNameRoles?.includes("gloss")
			)
		).toBe(true)
	})

	test("skips sub-locality probes when the locality query already hit", async () => {
		const localityHit: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 101_748_283,
			name: "Bern",
			placetype: "locality",
			country: "CH",
			lat: 46.948,
			lon: 7.4474,
			score: 9,
			exactMatch: true,
		}

		const backend = new FakeResolverBackend([switzerland, localityHit])
		const resolver = createWOFResolver(backend)
		const input = tree("Bern, Switzerland", [node("country", "Switzerland", 6, 17, [node("locality", "Bern", 0, 4)])])

		const out = await resolver.resolveTree(input)

		expect(out.roots[0]!.children[0]!.sourceID).toBe("locality:101748283")
		expect(backend.calls.some((c) => c.placetype === "neighbourhood" || c.placetype === "macrohood")).toBe(false)
	})

	test("rejects fuzzy and unlocated neighborhood rows in the scoped fallback", async () => {
		const fuzzyRow: ResolvedPlace = { ...bumplizNeighborhood, id: 1, exactMatch: false }
		const unlocatedRow: ResolvedPlace = { ...bumplizNeighborhood, id: 2, lat: 0, lon: 0, exactMatch: true }
		const backend = new FakeResolverBackend([switzerland, fuzzyRow, unlocatedRow])
		const resolver = createWOFResolver(backend)

		const input = tree("Bümpliz, Switzerland", [
			node("country", "Switzerland", 9, 20, [node("locality", "Bümpliz", 0, 7)]),
		])

		const out = await resolver.resolveTree(input)

		expect(out.roots[0]!.children[0]!.lat).toBeUndefined()
	})

	test("prefers macrohood over neighborhood when both bands hold an exact hit", async () => {
		const macrohoodRow: ResolvedPlace = {
			...bumplizNeighborhood,
			id: 85_905_110,
			placetype: "macrohood",
			lat: 46.94,
			lon: 7.39,
		}

		const backend = new FakeResolverBackend([switzerland, bumplizNeighborhood, macrohoodRow])
		const resolver = createWOFResolver(backend)

		const input = tree("Bümpliz, Switzerland", [
			node("country", "Switzerland", 9, 20, [node("locality", "Bümpliz", 0, 7)]),
		])

		const out = await resolver.resolveTree(input)

		expect(out.roots[0]!.children[0]!.sourceID).toBe("macrohood:85905110")
	})

	test("does not run without a country scope on a multi-node tree", async () => {
		const backend = new FakeResolverBackend([bumplizNeighborhood])
		const resolver = createWOFResolver(backend)

		const input = tree("Bümpliz, Nowhereland", [
			node("locality", "Bümpliz", 0, 7),
			node("country", "Nowhereland", 9, 20),
		])

		const out = await resolver.resolveTree(input)

		expect(out.roots[0]!.lat).toBeUndefined()
		expect(backend.calls.some((c) => c.placetype === "neighbourhood")).toBe(false)
	})
})

describe("French overseas DOM-TOM country scoping with written France", () => {
	const franceCountry: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_633_147,
		name: "France",
		placetype: "country",
		country: "FR",
		lat: 46.715,
		lon: 2.464,
		score: 1,
		exactMatch: true,
	}

	const parisSaintDenis: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 1_159_322_261,
		name: "Saint-Denis",
		placetype: "locality",
		country: "FR",
		lat: 48.933,
		lon: 2.356,
		score: 1,
		exactMatch: true,
	}

	const reunionSaintDenis: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 9_950_000_097_411,
		name: "Saint-Denis",
		placetype: "locality",
		country: "RE",
		lat: -20.882,
		lon: 55.45,
		score: 1,
		exactMatch: true,
	}

	const reunionLesAvirons: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 9_950_000_097_401,
		name: "Les Avirons",
		placetype: "locality",
		country: "RE",
		lat: -21.242,
		lon: 55.339,
		score: 1,
		exactMatch: true,
	}

	const guadeloupeAnseBertrand: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 890_440_921,
		name: "Anse-Bertrand",
		placetype: "locality",
		country: "GP",
		lat: 16.472,
		lon: -61.508,
		score: 1,
		exactMatch: true,
	}

	const pc97400RE: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 9_500_000_211_126,
		name: "97400",
		placetype: "postalcode",
		country: "RE",
		lat: -20.88,
		lon: 55.45,
		score: 1,
		exactMatch: true,
	}

	const pc97425RE: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 9_500_000_211_149,
		name: "97425",
		placetype: "postalcode",
		country: "RE",
		lat: -21.24,
		lon: 55.34,
		score: 1,
		exactMatch: true,
	}

	const pc97121GP: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 9_500_000_093_512,
		name: "97121",
		placetype: "postalcode",
		country: "GP",
		lat: 16.47,
		lon: -61.51,
		score: 1,
		exactMatch: true,
	}

	const usaCountry: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 85_633_793,
		name: "United States",
		placetype: "country",
		country: "US",
		lat: 39.8,
		lon: -98.5,
		score: 1,
		exactMatch: true,
	}

	const portlandOR: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 101_715_829,
		name: "Portland",
		placetype: "locality",
		country: "US",
		lat: 45.52,
		lon: -122.68,
		score: 1,
		exactMatch: true,
	}

	const pc97201US: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 538_967_022,
		name: "97201",
		placetype: "postalcode",
		country: "US",
		lat: 45.51,
		lon: -122.68,
		score: 1,
		exactMatch: true,
	}

	const places = [
		franceCountry,
		parisSaintDenis,
		reunionSaintDenis,
		reunionLesAvirons,
		guadeloupeAnseBertrand,
		pc97400RE,
		pc97425RE,
		pc97121GP,
		usaCountry,
		portlandOR,
		pc97201US,
	]

	test("scopes children of written France to RE for 974xx postcodes instead of picking Parisian Saint-Denis", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(places))

		const input = tree("97400 Saint-Denis, France", [
			node("country", "France", 19, 25, [node("locality", "Saint-Denis", 6, 17), node("postcode", "97400", 0, 5)]),
		])

		const out = await resolver.resolveTree(input)
		const country = out.roots[0]!
		const locality = country.children[0]!
		const postcode = country.children[1]!

		expect(country.metadata?.["resolver_country"]).toBe("FR")
		expect(locality.metadata?.["resolver_country"]).toBe("RE")
		expect(locality.lat).toBeCloseTo(-20.882)
		expect(postcode.metadata?.["resolver_country"]).toBe("RE")
		expect(postcode.lat).toBeCloseTo(-20.88)
	})

	test("resolves 97425 Les Avirons, France and 97121 Anse-Bertrand, France under RE and GP even with a caller FR scope", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(places))

		const avironsInput = tree("97425 Les Avirons, France", [
			node("country", "France", 19, 25, [node("locality", "Les Avirons", 6, 17), node("postcode", "97425", 0, 5)]),
		])

		const avironsOut = await resolver.resolveTree(avironsInput, {
			defaultCountry: { country: "FR", source: "caller" },
		})

		expect(avironsOut.roots[0]!.children[0]!.metadata?.["resolver_country"]).toBe("RE")
		expect(avironsOut.roots[0]!.children[1]!.metadata?.["resolver_country"]).toBe("RE")

		const anseInput = tree("97121 Anse-Bertrand, France", [
			node("country", "France", 21, 27, [node("locality", "Anse-Bertrand", 6, 19), node("postcode", "97121", 0, 5)]),
		])

		const anseOut = await resolver.resolveTree(anseInput)

		expect(anseOut.roots[0]!.children[0]!.metadata?.["resolver_country"]).toBe("GP")
		expect(anseOut.roots[0]!.children[0]!.lat).toBeCloseTo(16.472)
		expect(anseOut.roots[0]!.children[1]!.metadata?.["resolver_country"]).toBe("GP")
	})

	test("does not redirect non-French 97xxx postcodes such as Portland, OR 97201, USA", async () => {
		const resolver = createWOFResolver(new FakeResolverBackend(places))

		const input = tree("Portland, 97201, USA", [
			node("country", "USA", 17, 20, [node("locality", "Portland", 0, 8), node("postcode", "97201", 10, 15)]),
		])

		const out = await resolver.resolveTree(input)

		expect(out.roots[0]!.children[0]!.metadata?.["resolver_country"]).toBe("US")
		expect(out.roots[0]!.children[1]!.metadata?.["resolver_country"]).toBe("US")
	})
})

describe("multilingual and worldwide recovery passes (#3779)", () => {
	test("recovers an unresolved subregion beside a resolved country as a locality (Manukau City, New Zealand)", async () => {
		const nz: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_633_345,
			name: "New Zealand",
			placetype: "country",
			country: "NZ",
			lat: -45.175,
			lon: 169.233,
			score: 6.69,
			exactMatch: true,
		}

		const manukau: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 1_125_983_815,
			name: "Manukau City",
			placetype: "locality",
			country: "NZ",
			lat: -36.9928,
			lon: 174.8799,
			population: 362_000,
			score: 5.56,
			exactMatch: true,
		}

		const resolver = createWOFResolver(new FakeResolverBackend([nz, manukau]))

		const input = tree("Manukau City, New Zealand", [
			node("country", "New Zealand", 14, 25, [node("subregion", "Manukau City", 0, 12)]),
		])

		const out = await resolver.resolveTree(input)
		const child = out.roots[0]!.children[0]!

		expect(child.tag).toBe("locality")
		expect(child.placeID).toBe("wof:1125983815")
		expect(child.lat).toBeCloseTo(-36.9928, 4)
	})

	test("recovers an unresolved subregion beside a resolved region and country as a sub-locality (Ifo Junction, Ogun State, Nigeria)", async () => {
		const nigeria: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_632_735,
			name: "Nigeria",
			placetype: "country",
			country: "NG",
			lat: 9.4,
			lon: 7.6,
			score: 8.3,
			exactMatch: true,
		}

		const ogun: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_675_353,
			name: "Ogun State",
			placetype: "region",
			country: "NG",
			lat: 6.9716,
			lon: 3.4634,
			bbox: { minLat: 6.3, maxLat: 7.9, minLon: 2.6, maxLon: 4.6 },
			score: 6.57,
			exactMatch: true,
		}

		const ifo: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 1_796_638_487,
			name: "Ifo Junction",
			placetype: "neighbourhood",
			country: "NG",
			lat: 6.8147,
			lon: 3.1952,
			score: 0,
			exactMatch: true,
		}

		const resolver = createWOFResolver(new FakeResolverBackend([nigeria, ogun, ifo]))

		const input = tree("Ifo Junction, Ogun State, Nigeria", [
			node("country", "Nigeria", 26, 33, [
				node("region", "Ogun State", 14, 24, [node("subregion", "Ifo Junction", 0, 12)]),
			]),
		])

		const out = await resolver.resolveTree(input)
		const leaf = out.roots[0]!.children[0]!.children[0]!

		expect(leaf.tag).toBe("locality")
		expect(leaf.placeID).toBe("wof:1796638487")
		expect(leaf.lat).toBeCloseTo(6.8147, 4)
	})

	test("swaps mis-tagged Japanese city-country pairs (オークランド, ニュージーランド and ミュンヘン, ドイツ)", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 1_309_701_997,
				name: "ニュージーランド",
				placetype: "locality",
				country: "CA",
				lat: 46.4168,
				lon: -62.3153,
				population: null,
				score: 0,
				exactMatch: true,
				nameRole: "foreign-script",
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 85_633_345,
				name: "ニュージーランド",
				placetype: "country",
				country: "NZ",
				lat: -45.175,
				lon: 169.233,
				population: 4_917_000,
				score: 6.69,
				exactMatch: true,
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 101_914_257,
				name: "オークランド",
				placetype: "locality",
				country: "NZ",
				lat: -36.8485,
				lon: 174.7633,
				population: 1_454_300,
				score: 6.16,
				exactMatch: true,
			},
		]

		const resolver = createWOFResolver(new FakeResolverBackend(places))

		const input = tree("オークランド, ニュージーランド", [
			node("country", "オークランド", 0, 6),
			node("locality", "ニュージーランド", 8, 16),
		])

		const out = await resolver.resolveTree(input)
		const city = out.roots.find((r) => r.value === "オークランド")!
		const country = out.roots.find((r) => r.value === "ニュージーランド")!

		expect(city.tag).toBe("locality")
		expect(city.placeID).toBe("wof:101914257")
		expect(country.tag).toBe("country")
		expect(country.placeID).toBe("wof:85633345")
	})

	test("rescues split space-separated place names whose partial match is foreign-script (בני ברק)", async () => {
		const places: ResolvedPlace[] = [
			{
				...EMPTY_PLACE_FIELDS,
				id: 421_170_373,
				name: "בני",
				placetype: "locality",
				country: "DO",
				lat: 18.2805,
				lon: -70.3298,
				population: 66_000,
				score: 4.82,
				exactMatch: true,
				nameRole: "foreign-script",
			},
			{
				...EMPTY_PLACE_FIELDS,
				id: 421_190_661,
				name: "בני ברק",
				placetype: "locality",
				country: "IL",
				lat: 32.084,
				lon: 34.8338,
				population: 144_663,
				score: 5.16,
				exactMatch: true,
				nameRole: null,
			},
		]

		const resolver = createWOFResolver(new FakeResolverBackend(places))
		const input = tree("בני ברק", [node("locality", "בני", 0, 3), node("region", "ברק", 4, 7)])

		const out = await resolver.resolveTree(input)

		expect(out.roots).toHaveLength(1)
		expect(out.roots[0]!.placeID).toBe("wof:421190661")
		expect(out.roots[0]!.metadata?.["resolver_country"]).toBe("IL")
	})

	test("arbitrates whole-input region hits to same-country capitals inside the region extent (ウェリントン) without jumping outside the extent", async () => {
		const wellingtonRegion: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_687_233,
			name: "ウェリントン",
			placetype: "region",
			country: "NZ",
			lat: -41.2814,
			lon: 175.329,
			bbox: { minLat: -41.82, maxLat: -40.62, minLon: 174.38, maxLon: 176.57 },
			population: 471_315,
			score: 5.67,
			exactMatch: true,
		}

		const wellingtonCity: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 101_914_285,
			name: "ウェリントン",
			placetype: "locality",
			country: "NZ",
			lat: -41.285,
			lon: 174.7762,
			population: 381_900,
			score: 5.58,
			exactMatch: true,
		}

		const resolver = createWOFResolver(new FakeResolverBackend([wellingtonRegion, wellingtonCity]))
		const input = tree("ウェリントン", [node("venue", "ウェリントン", 0, 6)])

		const out = await resolver.resolveTree(input, {
			capitalLevel: (p) => (p.country === "NZ" && p.name === "ウェリントン" ? 2 : 0),
		})

		expect(out.roots[0]!.placeID).toBe("wof:101914285")
		expect(out.roots[0]!.lat).toBeCloseTo(-41.285, 3)

		// A duplicate locality sitting outside the region's bounding box doesn't displace the region.
		const brusselsRegion: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_681_713,
			name: "ブリュッセル",
			placetype: "region",
			country: "BE",
			lat: 50.8358,
			lon: 4.3689,
			bbox: { minLat: 50.7637, maxLat: 50.9137, minLon: 4.2447, maxLon: 4.4823 },
			population: 1_228_655,
			score: 6.09,
			exactMatch: true,
		}

		const outsideWaterlooDup: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 101_913_247,
			name: "ブリュッセル",
			placetype: "locality",
			country: "BE",
			lat: 50.7332,
			lon: 4.4361,
			population: 1_019_022,
			score: 6.01,
			exactMatch: true,
		}

		const brusselsResolver = createWOFResolver(new FakeResolverBackend([brusselsRegion, outsideWaterlooDup]))
		const brusselsInput = tree("ブリュッセル", [node("venue", "ブリュッセル", 0, 6)])

		const brusselsOut = await brusselsResolver.resolveTree(brusselsInput, {
			capitalLevel: (p) => (p.country === "BE" && p.name === "ブリュッセル" ? 2 : 0),
		})

		expect(brusselsOut.roots[0]!.placeID).toBe("wof:85681713")
	})

	test("resolves ISO-2 country nodes via display-name fallback and keeps span-rescore inside the explicit country", async () => {
		const spain: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_633_129,
			name: "Spain",
			placetype: "country",
			country: "ES",
			lat: 40.2279,
			lon: -3.6476,
			score: 7.7,
			exactMatch: true,
		}

		const czechEs: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 1_125_880_109,
			name: "ES",
			placetype: "locality",
			country: "CZ",
			lat: 49.4346,
			lon: 15.0013,
			score: 2,
			exactMatch: true,
		}

		const russia: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_632_685,
			name: "Russia",
			placetype: "country",
			country: "RU",
			lat: 61.5,
			lon: 97.5,
			score: 8.1,
			exactMatch: true,
		}

		const ukAsRuAlias: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_633_159,
			name: "RU",
			placetype: "country",
			country: "GB",
			lat: 54,
			lon: -2,
			score: 7.8,
			exactMatch: true,
		}

		const esResolver = createWOFResolver(new FakeResolverBackend([spain, czechEs]))

		const esOut = await esResolver.resolveTree(
			tree("Carrer de la Ciutat de Granada Barcelona 8005 ES", [
				node("street", "Carrer de la Ciutat de Granada Barcelona", 0, 40, [node("house_number", "8005", 41, 45)]),
				node("country", "ES", 46, 48),
			])
		)

		const esCountry = esOut.roots.find((r) => r.tag === "country")!

		expect(esCountry.placeID).toBe("wof:85633129")
		expect(esCountry.metadata?.["resolver_country"]).toBe("ES")
		expect(esOut.roots.some((r) => r.metadata?.["resolver_country"] === "CZ")).toBe(false)

		const ruResolver = createWOFResolver(new FakeResolverBackend([russia, ukAsRuAlias]))

		const ruOut = await ruResolver.resolveTree(
			tree("улица Колесанова 11 Иваново 153008 RU", [node("country", "RU", 35, 37)])
		)

		expect(ruOut.roots[0]!.placeID).toBe("wof:85632685")
		expect(ruOut.roots[0]!.metadata?.["resolver_country"]).toBe("RU")

		// An unrelated or unknown country name under a caller's default country scope
		// must never spoof that default country.
		const us: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_633_793,
			name: "United States",
			placetype: "country",
			country: "US",
			lat: 39.8,
			lon: -98.6,
			score: 9,
			exactMatch: true,
		}

		const spoofResolver = createWOFResolver(new FakeResolverBackend([us]))

		const spoofOut = await spoofResolver.resolveTree(tree("Narnia", [node("country", "Narnia", 0, 6)]), {
			defaultCountry: { country: "US", source: "caller" },
		})

		expect(spoofOut.roots[0]!.placeID).toBeUndefined()
	})
})
