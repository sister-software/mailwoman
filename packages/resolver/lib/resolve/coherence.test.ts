// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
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

const MISSOURI = {
	...EMPTY_PLACE_FIELDS,
	id: 30,
	name: "Missouri",
	placetype: "region",
	country: "US",
	lat: 38.4,
	lon: -92.5,
	score: 6,
	exactMatch: false,
}

const PORTLAND_ME: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 21,
	name: "Portland",
	placetype: "locality",
	country: "US",
	parent_id: 20,
	lat: 43.66,
	lon: -70.25,
	score: 8,
	exactMatch: true,
}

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

const portlandMeTree = (): AddressTree => ({
	raw: "Portland, ME",
	roots: [
		node({
			tag: "region",
			value: "ME",
			start: 9,
			end: 11,
			children: [node({ tag: "locality", value: "Portland", start: 0, end: 8 })],
		}),
	],
})

function localityOf(tree: AddressTree): AddressNode | null {
	for (const n of walkNodes(tree.roots)) {
		if (n.tag === "locality") return n
	}

	return null
}

function regionOf(tree: AddressTree): AddressNode | null {
	for (const n of walkNodes(tree.roots)) {
		if (n.tag === "region") return n
	}

	return null
}

describe("ResolveTree + adminCoherence", () => {
	it("re-picks (region, locality) so the locality descends from the region", async () => {
		const resolver = createWOFResolver(await makeBackend([MESSINA, MAINE, MISSOURI, PORTLAND_ME]))
		const out = await resolver.resolveTree(portlandMeTree())
		const loc = localityOf(out)

		expect(loc?.lat).toBeCloseTo(43.66, 2)
		expect(loc?.lon).toBeCloseTo(-70.25, 2)
		expect(loc?.metadata?.["admin_coherence_repicked"]).toBe(true)
	})

	it("does not re-pick when no same-named locality descends from any region candidate", async () => {
		const resolver = createWOFResolver(await makeBackend([MESSINA, MAINE, MISSOURI]))
		const out = await resolver.resolveTree(portlandMeTree())
		const loc = localityOf(out)

		expect(loc?.metadata?.["admin_coherence_repicked"]).toBeUndefined()
	})

	it("ignores fuzzy (non-exact) region candidates — a Portland under Missouri must NOT match the token 'ME'", async () => {
		const PORTLAND_MO: ResolvedPlace = { ...PORTLAND_ME, id: 31, parent_id: 30, lat: 37, lon: -93 }
		const resolver = createWOFResolver(await makeBackend([MESSINA, MISSOURI, PORTLAND_MO]))
		const out = await resolver.resolveTree(portlandMeTree())
		const loc = localityOf(out)

		expect(loc?.metadata?.["admin_coherence_repicked"]).toBeUndefined()
	})

	it("Falls through to a same-named COUNTRY when no region holds the locality ( — Tbilisi, Georgia)", async () => {
		const usGeorgia = {
			...EMPTY_PLACE_FIELDS,
			id: 40,
			name: "Georgia",
			placetype: "region",
			country: "US",
			lat: 32.6,
			lon: -83.4,
			score: 9,
			exactMatch: true,
		}

		const georgiaCountry = {
			...EMPTY_PLACE_FIELDS,
			id: 50,
			name: "Georgia",
			placetype: "country",
			country: "GE",
			lat: 42,
			lon: 43.5,
			score: 8,
			exactMatch: true,
		}

		const tbilisi: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 51,
			name: "Tbilisi",
			placetype: "locality",
			country: "GE",
			parent_id: 50,
			lat: 41.69,
			lon: 44.83,
			score: 7,
			exactMatch: true,
		}

		const atlanta: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 41,
			name: "Atlanta",
			placetype: "locality",
			country: "US",
			parent_id: 40,
			lat: 33.76,
			lon: -84.42,
			score: 9,
			exactMatch: true,
		}

		const tree = (city: string): AddressTree => ({
			raw: `${city}, Georgia`,
			roots: [
				node({
					tag: "region",
					value: "Georgia",
					start: city.length + 2,
					end: city.length + 9,
					children: [node({ tag: "locality", value: city, start: 0, end: city.length })],
				}),
			],
		})

		const resolver = createWOFResolver(await makeBackend([usGeorgia, georgiaCountry, tbilisi, atlanta]))

		const tb = localityOf(await resolver.resolveTree(tree("Tbilisi")))
		expect(tb?.lat).toBeCloseTo(41.69, 2)
		expect(tb?.metadata?.["admin_coherence_repicked"]).toBe(true)

		const at = localityOf(await resolver.resolveTree(tree("Atlanta")))
		expect(at?.lat).toBeCloseTo(33.76, 2)
	})

	it("Re-picks via matchCountry when the gazetteer has NO country node + the locality is orphaned ( — flattened GE hierarchy)", async () => {
		const usGeorgia = {
			...EMPTY_PLACE_FIELDS,
			id: 40,
			name: "Georgia",
			placetype: "region",
			country: "US",
			lat: 32.6,
			lon: -83.4,
			score: 9,
			exactMatch: true,
		}

		const tbilisiOrphan: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 51,
			name: "Tbilisi",
			placetype: "locality",
			country: "GE",
			parent_id: -1,
			lat: 41.69,
			lon: 44.83,
			score: 7,
			exactMatch: true,
		}

		const tree = (): AddressTree => ({
			raw: "Tbilisi, Georgia",
			roots: [
				node({
					tag: "region",
					value: "Georgia",
					start: 9,
					end: 16,
					children: [node({ tag: "locality", value: "Tbilisi", start: 0, end: 7 })],
				}),
			],
		})

		const resolver = createWOFResolver(await makeBackend([usGeorgia, tbilisiOrphan]))
		const out = await resolver.resolveTree(tree())

		const loc = localityOf(out)
		expect(loc?.lat).toBeCloseTo(41.69, 2)
		expect(loc?.lon).toBeCloseTo(44.83, 2)
		expect(loc?.metadata?.["admin_coherence_repicked"]).toBe(true)

		const region = regionOf(out)
		expect(region?.lat).toBeUndefined()
		expect(region?.placeID).toBeUndefined()
		expect(region?.metadata?.["resolver_country"]).toBeUndefined()
		expect(region?.value).toBe("Georgia")
	})

	it("stays inert for a domestic (region, locality) pair — matchCountry returns null for a US state name", async () => {
		const usGeorgia = {
			...EMPTY_PLACE_FIELDS,
			id: 40,
			name: "Georgia",
			placetype: "region",
			country: "US",
			lat: 32.6,
			lon: -83.4,
			score: 9,
			exactMatch: true,
		}

		const atlanta: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 41,
			name: "Atlanta",
			placetype: "locality",
			country: "US",
			parent_id: 40,
			lat: 33.76,
			lon: -84.42,
			score: 9,
			exactMatch: true,
		}

		const tree: AddressTree = {
			raw: "Atlanta, Georgia",
			roots: [
				node({
					tag: "region",
					value: "Georgia",
					start: 9,
					end: 16,
					children: [node({ tag: "locality", value: "Atlanta", start: 0, end: 7 })],
				}),
			],
		}

		const resolver = createWOFResolver(await makeBackend([usGeorgia, atlanta]))
		const out = await resolver.resolveTree(tree)

		const loc = localityOf(out)
		expect(loc?.lat).toBeCloseTo(33.76, 2)

		expect(loc?.metadata?.["admin_coherence_repicked"]).toBeUndefined()

		const region = regionOf(out)
		expect(region?.metadata?.["resolver_country"]).toBe("US")
	})
})

describe("resolveTree + applyParentFallbackContradiction", () => {
	const TAINAN: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 100,
		name: "Tainan City",
		placetype: "region",
		country: "TW",
		lat: 23.15,
		lon: 120.33,
		score: 9,
		exactMatch: true,
	}

	const HSINCHU: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 200,
		name: "Hsinchu City",
		placetype: "region",
		country: "TW",
		lat: 24.8,
		lon: 120.97,
		score: 8,
		exactMatch: true,
	}

	const HSINCHU_BEI_QU: ResolvedPlace = {
		...EMPTY_PLACE_FIELDS,
		id: 201,
		name: "Bei Qu",
		placetype: "locality",
		country: "TW",
		parent_id: 200,
		lat: 24.816,
		lon: 120.949,
		score: 7,
		exactMatch: true,
	}

	function beiQuTree(): AddressTree {
		return {
			raw: "臺南市北區",
			roots: [
				node({
					tag: "region",
					value: "Tainan City",
					start: 0,
					end: 3,
					children: [node({ tag: "subregion", value: "Bei Qu", start: 3, end: 5 })],
				}),
			],
		}
	}

	async function backendWithLineage(
		ancestorsOf: Record<number, Array<{ id: number; placetype: string; name: string }>>
	) {
		const base = await makeBackend([TAINAN, HSINCHU, HSINCHU_BEI_QU])

		return { ...base, ancestors: (id: number | string) => ancestorsOf[Number(id)] ?? [] } as ResolverBackend
	}

	const opts = { includeAncestors: true, placetypeMap: { region: "region", subregion: "locality" } }

	function subregionOf(tree: AddressTree): AddressNode | null {
		for (const n of walkNodes(tree.roots)) {
			if (n.tag === "subregion") return n
		}

		return null
	}

	it("un-resolves a parent-fallback pick whose lineage names another region, so the ladder answers the parent", async () => {
		const backend = await backendWithLineage({ 201: [{ id: 200, placetype: "region", name: "Hsinchu City" }] })
		const out = await createWOFResolver(backend).resolveTree(beiQuTree(), opts)
		const sub = subregionOf(out)

		expect(regionOf(out)?.placeID).toBe("wof:100")
		expect(sub?.placeID).toBeUndefined()
		expect(sub?.lat).toBeUndefined()
		expect(sub?.metadata?.["parent_fallback_refused"]).toBe(true)
		expect(sub?.metadata?.["resolver_name"]).toBeUndefined()
	})

	it("keeps a parent-fallback pick whose lineage names no region at all — the incomplete chain the retry exists for", async () => {
		const backend = await backendWithLineage({ 201: [{ id: 1, placetype: "country", name: "Taiwan" }] })
		const out = await createWOFResolver(backend).resolveTree(beiQuTree(), opts)
		const sub = subregionOf(out)

		expect(sub?.placeID).toBe("wof:201")
		expect(sub?.metadata?.["parent_fallback"]).toBe(true)
		expect(sub?.metadata?.["parent_fallback_refused"]).toBeUndefined()
	})

	it("keeps a parent-fallback pick whose lineage names the resolved parent", async () => {
		const backend = await backendWithLineage({ 201: [{ id: 100, placetype: "region", name: "Tainan City" }] })
		const out = await createWOFResolver(backend).resolveTree(beiQuTree(), opts)

		expect(subregionOf(out)?.placeID).toBe("wof:201")
	})

	it("Refuses the same pick when the BACKEND widened the scope and stamped regionScopeMiss", async () => {
		const widened: ResolverBackend = {
			async findPlace(query) {
				const text = query.text.toLowerCase()

				const under = [TAINAN, HSINCHU, HSINCHU_BEI_QU].filter(
					(p) => p.name.toLowerCase() === text && (!query.parentID || p.parent_id === query.parentID)
				)

				if (under.length || !query.parentID) return under

				return [TAINAN, HSINCHU, HSINCHU_BEI_QU]
					.filter((p) => p.name.toLowerCase() === text)
					.map((p) => ({ ...p, regionScopeMiss: true }))
			},
			ancestors: () => [{ id: 200, placetype: "region", name: "Hsinchu City" }],
		}

		const out = await createWOFResolver(widened).resolveTree(beiQuTree(), opts)
		const sub = subregionOf(out)

		expect(sub?.placeID).toBeUndefined()
		expect(sub?.metadata?.["parent_fallback_refused"]).toBe(true)
	})

	it("is inert without the ancestor sidecar, since an unreadable chain is not a contradiction", async () => {
		const out = await createWOFResolver(await makeBackend([TAINAN, HSINCHU, HSINCHU_BEI_QU])).resolveTree(
			beiQuTree(),
			opts
		)

		expect(subregionOf(out)?.placeID).toBe("wof:201")
	})

	it("keeps a parent-fallback pick when a county ancestor matches the resolved region's name inside its bounding box", async () => {
		const pembrokeshire: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 1_880_772_959,
			name: "Pembrokeshire",
			placetype: "region",
			country: "GB",
			lat: 51.888379,
			lon: -4.879242,
			parent_id: 404_227_475,
			score: 5.1,
			exactMatch: true,
			bbox: { minLat: 51.595934, maxLat: 52.118059, minLon: -5.670345, maxLon: -4.485614 },
		}

		const stDavids: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 101_852_989,
			name: "St David's",
			placetype: "locality",
			country: "GB",
			lat: 51.880221,
			lon: -5.265329,
			parent_id: 404_447_345,
			score: 3.24,
			exactMatch: true,
			regionScopeMiss: true,
			containedByQualifier: true,
		}

		const tree: AddressTree = {
			raw: "St David's, Pembrokeshire",
			roots: [
				{
					tag: "region",
					value: "Pembrokeshire",
					start: 12,
					end: 25,
					confidence: 0.95,
					children: [{ tag: "locality", value: "St David's", start: 0, end: 10, confidence: 0.96, children: [] }],
				},
			],
		}

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "region") return [pembrokeshire]

				return [stDavids]
			},
			ancestors: (id) =>
				Number(id) === 101_852_989
					? [
							{ id: 1_360_698_843, placetype: "county", name: "Pembrokeshire" },
							{ id: 1_880_772_913, placetype: "region", name: "Carmarthenshire" },
							{ id: 404_227_475, placetype: "macroregion", name: "Wales" },
						]
					: [],
		}

		const out = await createWOFResolver(backend).resolveTree(tree, { includeAncestors: true })
		const locality = out.roots[0]?.children[0]

		expect(locality?.placeID).toBe("wof:101852989")
		expect(locality?.lat).toBeCloseTo(51.880221, 5)
		expect(locality?.metadata?.["parent_fallback_refused"]).toBeUndefined()
	})

	it("still refuses a namesake county ancestor that lies outside the resolved region's bounding box", async () => {
		const washingtonState: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 85_688_623,
			name: "Washington",
			placetype: "region",
			country: "US",
			lat: 47.4,
			lon: -120.5,
			parent_id: 85_633_793,
			score: 6.9,
			exactMatch: true,
			bbox: { minLat: 45.5, maxLat: 49, minLon: -124.8, maxLon: -116.9 },
		}

		const canonsburgPA: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: 101_718_000,
			name: "Canonsburg",
			placetype: "locality",
			country: "US",
			lat: 40.26,
			lon: -80.18,
			parent_id: 102_085_387,
			score: 4,
			exactMatch: true,
			regionScopeMiss: true,
		}

		const tree: AddressTree = {
			raw: "Canonsburg, Washington",
			roots: [
				{
					tag: "region",
					value: "Washington",
					start: 12,
					end: 22,
					confidence: 0.95,
					children: [{ tag: "locality", value: "Canonsburg", start: 0, end: 10, confidence: 0.95, children: [] }],
				},
			],
		}

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "region" && query.text.toLowerCase() === "washington") return [washingtonState]

				if (query.placetype === "locality" && query.text.toLowerCase() === "canonsburg") return [canonsburgPA]

				return []
			},
			ancestors: (id) =>
				Number(id) === 101_718_000
					? [
							{ id: 102_085_387, placetype: "county", name: "Washington" },
							{ id: 85_688_481, placetype: "region", name: "Pennsylvania" },
						]
					: [],
		}

		const out = await createWOFResolver(backend).resolveTree(tree, { includeAncestors: true })
		const locality = out.roots[0]?.children[0]

		expect(locality?.placeID).toBeUndefined()
		expect(locality?.metadata?.["parent_fallback_refused"]).toBe(true)
	})
})
