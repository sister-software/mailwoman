// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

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

describe("resolveTree + subregion lookup window and child-place containment (#3520)", () => {
	const place = (
		over: Partial<ResolvedPlace> & Pick<ResolvedPlace, "id" | "name" | "placetype" | "country" | "lat" | "lon">
	): ResolvedPlace => ({
		...EMPTY_PLACE_FIELDS,
		score: 5,
		exactMatch: true,
		...over,
	})

	const US_LYON_COUNTIES: ResolvedPlace[] = [
		place({ id: 102_081_531, name: "Lyon", placetype: "county", country: "US", lat: 39.06, lon: -119.14, score: 4.8 }),
		place({ id: 102_082_661, name: "Lyon", placetype: "county", country: "US", lat: 38.46, lon: -96.15, score: 4.51 }),
		place({ id: 102_087_885, name: "Lyon", placetype: "county", country: "US", lat: 44.41, lon: -95.84, score: 4.41 }),
		place({ id: 102_086_405, name: "Lyon", placetype: "county", country: "US", lat: 43.38, lon: -96.21, score: 4.09 }),
		place({ id: 102_084_583, name: "Lyon", placetype: "county", country: "US", lat: 37.02, lon: -88.08, score: 3.96 }),
	]

	const FR_LYON_COUNTY = place({
		id: 102_072_419,
		name: "Lyon",
		placetype: "county",
		country: "FR",
		lat: 45.76,
		lon: 4.84,
		score: 0,
	})

	const LA_CROIX_ROUSSE = place({
		id: 1_108_946_247,
		name: "La Croix-Rousse",
		placetype: "neighbourhood",
		country: "FR",
		parent_id: 101_749_431,
		lat: 45.777471,
		lon: 4.826535,
		score: 0,
	})

	const PULAU_PINANG = place({
		id: 85_675_127,
		name: "Pulau Pinang",
		placetype: "region",
		country: "MY",
		lat: 5.4,
		lon: 100.45,
		score: 6.18,
	})

	const GEORGETOWN_GY = place({
		id: 890_444_585,
		name: "Georgetown",
		placetype: "locality",
		country: "GY",
		lat: 6.80448,
		lon: -58.15527,
		score: 5.37,
	})

	const GEORGETOWN_US = place({
		id: 101_725_071,
		name: "Georgetown",
		placetype: "locality",
		country: "US",
		lat: 30.64,
		lon: -97.67,
		score: 4.98,
	})

	const GEORGETOWN_MY = place({
		id: 102_023_367,
		name: "George Town",
		placetype: "locality",
		country: "MY",
		parent_id: 85_675_127,
		lat: 5.407652,
		lon: 100.308282,
		score: 5.7,
	})

	const subTree = (raw: string, subregion: string, locality: string): AddressTree => ({
		raw,
		roots: [
			node({
				tag: "subregion",
				value: subregion,
				start: locality.length + 2,
				end: raw.length,
				children: [node({ tag: "locality", value: locality, start: 0, end: locality.length })],
			}),
		],
	})

	it("widens the subregion county window past 5 and re-picks Lyon, FR when La Croix-Rousse lies inside it", async () => {
		const seenLimits: number[] = []

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "county" && query.text === "Lyon") {
					seenLimits.push(query.limit ?? 5)

					return [...US_LYON_COUNTIES, FR_LYON_COUNTY]
						.filter((candidate) => !query.country || candidate.country === query.country)
						.slice(0, query.limit ?? 5)
				}

				if (query.placetype === "locality" && query.text === "La Croix-Rousse") {
					if (query.parentQualifierID === FR_LYON_COUNTY.id && (!query.country || query.country === "FR")) {
						return [{ ...LA_CROIX_ROUSSE, containedByQualifier: true }]
					}

					return []
				}

				return []
			},
			ancestors: (id) =>
				Number(id) === LA_CROIX_ROUSSE.id
					? [
							{ id: 101_749_431, placetype: "locality", name: "Lyon" },
							{ id: FR_LYON_COUNTY.id, placetype: "county", name: "Lyon" },
						]
					: [],
		}

		const out = await createWOFResolver(backend).resolveTree(
			subTree("La Croix-Rousse, Lyon", "Lyon", "La Croix-Rousse"),
			{
				includeAncestors: true,
			}
		)

		const sub = out.roots[0]!
		const loc = sub.children[0]!

		expect(seenLimits[0]).toBeGreaterThan(5)
		expect(sub.placeID).toBe("wof:102072419")
		expect(sub.metadata?.["resolver_country"]).toBe("FR")
		expect(sub.metadata?.["admin_coherence_repicked"]).toBe(true)
		expect(loc.placeID).toBe("wof:1108946247")
		expect(loc.lat).toBeCloseTo(45.777471, 5)
		expect(loc.lon).toBeCloseTo(4.826535, 5)
		expect(loc.metadata?.["admin_containment"]).toBe("contained")
		expect(loc.metadata?.["contained_by_parent"]).toBe(true)
		expect(loc.metadata?.["ancestors"]).toHaveLength(2)
	})

	it("respects an explicit candidatesPerLookup cap on subregion lookups", async () => {
		const seenLimits: number[] = []

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "county") {
					seenLimits.push(query.limit ?? 5)

					return US_LYON_COUNTIES.slice(0, query.limit ?? 5)
				}

				return []
			},
		}

		await createWOFResolver(backend).resolveTree(subTree("La Croix-Rousse, Lyon", "Lyon", "La Croix-Rousse"), {
			candidatesPerLookup: 3,
		})

		expect(seenLimits).toEqual([3])
	})

	it("re-picks an unresolved subregion to its containing WOF region (Georgetown, Penang)", async () => {
		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "county" && query.text === "Penang") return []

				if (query.placetype === "region" && query.text === "Penang") {
					return [PULAU_PINANG].filter((candidate) => !query.country || candidate.country === query.country)
				}

				if (query.placetype === "locality" && query.text === "Georgetown") {
					if (query.parentQualifierID === PULAU_PINANG.id && (!query.country || query.country === "MY")) {
						return [{ ...GEORGETOWN_MY, containedByQualifier: true }]
					}

					return [GEORGETOWN_GY, GEORGETOWN_US, GEORGETOWN_MY].filter(
						(candidate) => !query.country || candidate.country === query.country
					)
				}

				return []
			},
		}

		const out = await createWOFResolver(backend).resolveTree(subTree("Georgetown, Penang", "Penang", "Georgetown"))
		const sub = out.roots[0]!
		const loc = sub.children[0]!

		expect(sub.placeID).toBe("wof:85675127")
		expect(sub.metadata?.["resolver_country"]).toBe("MY")
		expect(loc.placeID).toBe("wof:102023367")
		expect(loc.lat).toBeCloseTo(5.407652, 5)
		expect(loc.lon).toBeCloseTo(100.308282, 5)
		expect(loc.metadata?.["admin_coherence_repicked"]).toBe(true)
		expect(loc.metadata?.["admin_containment"]).toBe("contained")
	})

	it("keeps a caller-explicit default country instead of jumping abroad during subregion reconciliation", async () => {
		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "county" && query.text === "Penang") return []

				if (query.placetype === "region" && query.text === "Penang") {
					return [PULAU_PINANG].filter((candidate) => !query.country || candidate.country === query.country)
				}

				if (query.placetype === "locality" && query.text === "Georgetown") {
					return [GEORGETOWN_GY, GEORGETOWN_US, GEORGETOWN_MY].filter(
						(candidate) => !query.country || candidate.country === query.country
					)
				}

				return []
			},
		}

		const out = await createWOFResolver(backend).resolveTree(subTree("Georgetown, Penang", "Penang", "Georgetown"), {
			defaultCountry: { country: "US", source: "caller" },
		})

		const loc = out.roots[0]!.children[0]!

		expect(loc.placeID).toBe("wof:101725071")
		expect(loc.metadata?.["resolver_country"]).toBe("US")
	})

	it("re-picks a parent-fallback child that wasn't contained by the picked subregion", async () => {
		const SAINT_MARTIN_US = place({
			id: 901,
			name: "Saint-Martin",
			placetype: "locality",
			country: "US",
			lat: 30.1,
			lon: -91.8,
			score: 3,
			regionScopeMiss: true,
			containedByQualifier: false,
		})

		const SAINT_MARTIN_FR = place({
			id: 902,
			name: "Saint-Martin",
			placetype: "locality",
			country: "FR",
			lat: 45.77,
			lon: 4.83,
			score: 2,
			containedByQualifier: true,
		})

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.placetype === "county" && query.text === "Lyon") {
					return [...US_LYON_COUNTIES, FR_LYON_COUNTY].slice(0, query.limit ?? 5)
				}

				if (query.placetype === "locality" && query.text === "Saint-Martin") {
					if (query.parentQualifierID === FR_LYON_COUNTY.id) return [SAINT_MARTIN_FR]

					if (query.country === "US") return [SAINT_MARTIN_US]
				}

				return []
			},
		}

		const out = await createWOFResolver(backend).resolveTree(subTree("Saint-Martin, Lyon", "Lyon", "Saint-Martin"))
		const sub = out.roots[0]!
		const loc = sub.children[0]!

		expect(sub.placeID).toBe("wof:102072419")
		expect(loc.placeID).toBe("wof:902")
		expect(loc.metadata?.["admin_containment"]).toBe("contained")
	})

	it("recovers cross-cultural enclaves and French overseas territories by explicit containment rather than script or locale", async () => {
		const SF_COUNTY = place({
			id: 102_087_579,
			name: "San Francisco",
			placetype: "county",
			country: "US",
			lat: 37.77,
			lon: -122.42,
			score: 5.9,
		})

		const CHINATOWN_SF = place({
			id: 85_810_881,
			name: "Chinatown",
			placetype: "neighbourhood",
			country: "US",
			lat: 37.794,
			lon: -122.407,
			score: 4,
			containedByQualifier: true,
		})

		const MARTINIQUE_COUNTRY = place({
			id: 9_000_003_570_311,
			name: "Martinique",
			placetype: "country",
			country: "MQ",
			lat: 14.64,
			lon: -61.02,
			score: 5.64,
		})

		const FORT_DE_FRANCE_MQ = place({
			id: 1_125_825_077,
			name: "Fort-de-France",
			placetype: "locality",
			country: "MQ",
			lat: 14.609,
			lon: -61.073,
			score: 4.9,
		})

		const FORT_DE_FRANCE_FR = place({
			id: 999_001,
			name: "Fort-de-France",
			placetype: "locality",
			country: "FR",
			lat: 48.85,
			lon: 2.35,
			score: 5.5,
		})

		const backend: ResolverBackend = {
			async findPlace(query) {
				if (query.text === "San Francisco" && query.placetype === "county") return [SF_COUNTY]

				if (query.text === "Chinatown" && query.placetype === "locality") {
					return query.parentQualifierID === SF_COUNTY.id ? [CHINATOWN_SF] : []
				}

				if (query.text === "Martinique" && query.placetype === "country") return [MARTINIQUE_COUNTRY]

				if (query.text === "Fort-de-France" && query.placetype === "locality") {
					if (query.parentQualifierID === MARTINIQUE_COUNTRY.id) {
						return [{ ...FORT_DE_FRANCE_MQ, containedByQualifier: true }]
					}

					return [FORT_DE_FRANCE_FR, FORT_DE_FRANCE_MQ]
				}

				return []
			},
		}

		// Chinese restaurant in San Francisco Chinatown: locale head reading CN doesn't hijack explicit US containment.
		const chinatownTree: AddressTree = {
			raw: "北京烤鸭, Chinatown, San Francisco",
			localeCountry: { country: "CN", confidence: 0.99 },
			roots: [
				node({ tag: "venue", value: "北京烤鸭", start: 0, end: 4 }),
				node({
					tag: "subregion",
					value: "San Francisco",
					start: 17,
					end: 30,
					children: [node({ tag: "locality", value: "Chinatown", start: 6, end: 15 })],
				}),
			],
		}

		const sfOut = await createWOFResolver(backend).resolveTree(chinatownTree)
		const sfLoc = sfOut.roots[1]!.children[0]!

		expect(sfLoc.placeID).toBe("wof:85810881")
		expect(sfLoc.metadata?.["resolver_country"]).toBe("US")

		// French overseas territory tagged subregion with FR locale head still resolves to MQ via containment.
		const mqTree: AddressTree = {
			raw: "Fort-de-France, Martinique",
			localeCountry: { country: "FR", confidence: 0.99 },
			roots: [
				node({
					tag: "subregion",
					value: "Martinique",
					start: 16,
					end: 26,
					children: [node({ tag: "locality", value: "Fort-de-France", start: 0, end: 14 })],
				}),
			],
		}

		const mqOut = await createWOFResolver(backend).resolveTree(mqTree)
		const mqLoc = mqOut.roots[0]!.children[0]!

		expect(mqLoc.placeID).toBe("wof:1125825077")
		expect(mqLoc.metadata?.["resolver_country"]).toBe("MQ")
	})
})
