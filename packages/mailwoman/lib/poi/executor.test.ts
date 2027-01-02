// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { POIIntent } from "@mailwoman/core/pipeline"
import { NegativeOutcomeKind, RegionGeometryRole } from "@mailwoman/evidence"
import type { POISearchHit, POISearchQuery } from "@mailwoman/resolver-wof-sqlite/poi"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { createPOIExecutor, type POIExecutorLookup, resolvePOIAnchorCountry } from "#poi"

const SPRINGFIELD_TREE: AddressTree = {
	raw: "Springfield IL",
	roots: [
		{
			tag: "locality",
			value: "Springfield",
			start: 0,
			end: 11,
			confidence: 0.9,
			children: [],
			lat: 39.78,
			lon: -89.65,
		},
	],
}

const HOSPITAL_HIT: POISearchHit = {
	name: "Springfield General",
	categoryID: "hospital",
	brandWikidata: null,
	latitude: 39.781,
	longitude: -89.651,
	country: "US",
	confidence: 0.8,
	gersID: "08f2836a5411a2ff0300b0a0b0c0d0e0",
	distanceM: 120,
}

function stubLookup(fn: (query: POISearchQuery) => POISearchHit[]): POIExecutorLookup {
	return { search: fn }
}

const NEVER_BUILD_LOCAL = () => false

describe("createPOIExecutor", () => {
	it("Category successful case: resolves the center from the anchor tree and returns mapped results", () => {
		const seenQueries: POISearchQuery[] = []

		const executor = createPOIExecutor({
			lookup: stubLookup((query) => {
				seenQueries.push(query)

				return [HOSPITAL_HIT]
			}),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		const intent: POIIntent = {
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		}

		const poiResult = executor(intent)

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")

		expect(poiResult.results).toEqual([
			{
				name: "Springfield General",
				categoryID: "hospital",
				brandWikidata: null,
				latitude: 39.781,
				longitude: -89.651,
				country: "US",
				confidence: 0.8,
				gersID: "08f2836a5411a2ff0300b0a0b0c0d0e0",
				ancestry: null,
				distanceM: 120,
			},
		])

		expect(seenQueries).toEqual([
			{ categoryIDs: ["hospital"], center: { latitude: 39.78, longitude: -89.65 }, limit: null },
		])
	})

	it("category fan-out: probes the injected Overture leaves and re-tags hits to the canonical seed id", () => {
		const seenQueries: POISearchQuery[] = []

		const groceryHit: POISearchHit = { ...HOSPITAL_HIT, name: "Jewel-Osco", categoryID: "grocery_store" }

		const executor = createPOIExecutor({
			lookup: stubLookup((query) => {
				seenQueries.push(query)

				return [groceryHit]
			}),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			resolveOvertureCategories: (id) => (id === "supermarket" ? ["grocery_store", "organic_grocery_store"] : [id]),
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["supermarket"], matched: "grocery", countryBinding: null },
			anchor: { text: "Chicago IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")

		expect(seenQueries).toEqual([
			{
				categoryIDs: ["grocery_store", "organic_grocery_store"],
				center: { latitude: 39.78, longitude: -89.65 },
				limit: null,
			},
		])

		expect(poiResult.results![0]!.categoryID).toBe("supermarket")
		expect(poiResult.results![0]!.name).toBe("Jewel-Osco")
	})

	it("union: probes every category the subject reached in a single search", () => {
		const seenQueries: POISearchQuery[] = []

		const executor = createPOIExecutor({
			lookup: stubLookup((query) => {
				seenQueries.push(query)

				return []
			}),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		executor({
			subject: {
				kind: "category",
				categoryIDs: ["drugstore", "pharmacy"],
				matched: "prescription",
				countryBinding: null,
			},
			anchor: { text: "Coalinga CA", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(seenQueries).toEqual([
			{
				categoryIDs: ["drugstore", "pharmacy"],
				center: { latitude: 39.78, longitude: -89.65 },
				limit: null,
			},
		])
	})

	it("union: re-tags each hit to the canonical seed whose fan-out reached it", () => {
		const drugstoreHit: POISearchHit = { ...HOSPITAL_HIT, name: "Rite Aid", categoryID: "drugstore", distanceM: 770 }
		const pharmacyHit: POISearchHit = { ...HOSPITAL_HIT, name: "Walgreens Rx", categoryID: "rx", distanceM: 1710 }

		const executor = createPOIExecutor({
			lookup: stubLookup(() => [drugstoreHit, pharmacyHit]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			resolveOvertureCategories: (id) => (id === "pharmacy" ? ["rx"] : [id]),
		})

		const poiResult = executor({
			subject: {
				kind: "category",
				categoryIDs: ["drugstore", "pharmacy"],
				matched: "prescription",
				countryBinding: null,
			},
			anchor: { text: "Coalinga CA", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		if (poiResult.type !== "intent") throw new Error("unreachable")

		expect(poiResult.results!.map((result) => [result.name, result.categoryID])).toEqual([
			["Rite Aid", "drugstore"],
			["Walgreens Rx", "pharmacy"],
		])
	})

	it("union: leaves the reader's ordering alone", () => {
		const far: POISearchHit = { ...HOSPITAL_HIT, name: "far pharmacy", categoryID: "pharmacy", distanceM: 4000 }
		const near: POISearchHit = { ...HOSPITAL_HIT, name: "near drugstore", categoryID: "drugstore", distanceM: 770 }

		const executor = createPOIExecutor({
			lookup: stubLookup(() => [near, far]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		const poiResult = executor({
			subject: {
				kind: "category",
				categoryIDs: ["drugstore", "pharmacy"],
				matched: "prescription",
				countryBinding: null,
			},
			anchor: { text: "Coalinga CA", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		if (poiResult.type !== "intent") throw new Error("unreachable")

		expect(poiResult.results!.map((result) => result.name)).toEqual(["near drugstore", "far pharmacy"])
	})

	it("union: probes a leaf two seeds share exactly once", () => {
		const seenQueries: POISearchQuery[] = []

		const executor = createPOIExecutor({
			lookup: stubLookup((query) => {
				seenQueries.push(query)

				return []
			}),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			resolveOvertureCategories: (id) => (id === "drugstore" ? ["drugstore", "rx"] : ["rx"]),
		})

		executor({
			subject: {
				kind: "category",
				categoryIDs: ["drugstore", "pharmacy"],
				matched: "prescription",
				countryBinding: null,
			},
			anchor: { text: "Coalinga CA", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(seenQueries[0]!.categoryIDs).toEqual(["drugstore", "rx"])
	})

	it("union: does not abstain when one member of the set is not build-local", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => []),
			requiresBuildLocal: (categoryID) => categoryID === "fire_hydrant",
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["fire_hydrant", "hospital"], matched: "water", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")
	})

	it("union: abstains when EVERY member is build-local and the search comes back empty", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => []),
			requiresBuildLocal: () => true,
		})

		const poiResult = executor({
			subject: {
				kind: "category",
				categoryIDs: ["fire_hydrant", "drinking_water"],
				matched: "water",
				countryBinding: null,
			},
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult).toEqual({
			type: "abstain",
			reason: "requires_build_local_layer",
			negativeOutcome: NegativeOutcomeKind.Refusal,
		})
	})

	it("Anchor_required: category subject, lookup present without resolvable center", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => [HOSPITAL_HIT]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			relation: null,
			anchor: null,
			limit: null,
		})

		expect(poiResult).toEqual({
			type: "abstain",
			reason: "anchor_required",
			negativeOutcome: NegativeOutcomeKind.Refusal,
		})
	})

	it("anchor_required: a bare biasPoint anchor is honored (no abstain)", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => [HOSPITAL_HIT]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			anchor: { biasPoint: { latitude: 1, longitude: 2 }, text: null, tree: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")
	})

	it("requires_build_local_layer: fire_hydrant, lookup present, empty result set", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => []),
			requiresBuildLocal: (categoryID) => categoryID === "fire_hydrant",
		})

		const intent: POIIntent = {
			subject: { kind: "category", categoryIDs: ["fire_hydrant"], matched: "fire hydrant", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		}

		const poiResult = executor(intent)

		expect(poiResult).toEqual({
			type: "abstain",
			reason: "requires_build_local_layer",
			negativeOutcome: NegativeOutcomeKind.Refusal,
		})
	})

	it("requires_build_local_layer: fires with NO lookup at all, even with no anchor", () => {
		const executor = createPOIExecutor({
			lookup: null,
			requiresBuildLocal: (categoryID) => categoryID === "fire_hydrant",
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["fire_hydrant"], matched: "fire hydrant", countryBinding: null },
			relation: null,
			anchor: null,
			limit: null,
		})

		expect(poiResult).toEqual({
			type: "abstain",
			reason: "requires_build_local_layer",
			negativeOutcome: NegativeOutcomeKind.Refusal,
		})
	})

	it("intent-only passthrough: no lookup configured, non-build-local category", () => {
		const executor = createPOIExecutor({ lookup: null, requiresBuildLocal: NEVER_BUILD_LOCAL })

		const intent: POIIntent = {
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			relation: null,
			anchor: null,
			limit: null,
		}

		const poiResult = executor(intent)

		expect(poiResult).toEqual({ type: "intent", intent, results: null })
	})

	it("Name search without center: OK without abstain, search runs un-anchored", () => {
		const seenQueries: POISearchQuery[] = []

		const nameHit: POISearchHit = {
			name: "Joe's Diner",
			categoryID: null,
			brandWikidata: null,
			latitude: 10,
			longitude: 20,
			country: "US",
			confidence: 0.6,
			gersID: null,
			distanceM: null,
		}

		const executor = createPOIExecutor({
			lookup: stubLookup((query) => {
				seenQueries.push(query)

				return [nameHit]
			}),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
		})

		const poiResult = executor({
			subject: { kind: "name", text: "Joe's Diner" },
			relation: null,
			anchor: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")

		expect(poiResult.results).toEqual([
			{
				name: "Joe's Diner",
				categoryID: null,
				brandWikidata: null,
				latitude: 10,
				longitude: 20,
				country: "US",
				confidence: 0.6,
				gersID: null,
				ancestry: null,
				distanceM: null,
			},
		])

		expect(seenQueries).toEqual([{ name: "Joe's Diner", center: null, limit: null }])
	})

	it("ancestry is decorated per-result when reverseGeocode is wired, capped at the result count", () => {
		const seenCoords: Array<[number, number]> = []

		const ancestry = [
			{ placetype: "locality", name: "Springfield", wofID: 1 },
			{ placetype: "region", name: "Illinois", wofID: 2 },
			{ placetype: "country", name: "United States", wofID: 3 },
		]

		const executor = createPOIExecutor({
			lookup: stubLookup(() => [HOSPITAL_HIT]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			reverseGeocode: (latitude, longitude) => {
				seenCoords.push([latitude, longitude])

				return ancestry
			},
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")
		expect(poiResult.results![0]!.ancestry).toEqual(ancestry)

		expect(seenCoords).toEqual([[HOSPITAL_HIT.latitude, HOSPITAL_HIT.longitude]])
	})

	it("ancestry stays null for a result when reverseGeocode returns null (e.g. open ocean)", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => [HOSPITAL_HIT]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			reverseGeocode: () => null,
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")
		expect(poiResult.results![0]!.ancestry).toBeNull()
	})

	it("ancestry stays null for a result when reverseGeocode returns an empty array ([] leaks the truthy check)", () => {
		const executor = createPOIExecutor({
			lookup: stubLookup(() => [HOSPITAL_HIT]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			reverseGeocode: () => [],
		})

		const poiResult = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: null,
			limit: null,
		})

		expect(poiResult.type).toBe("intent")

		if (poiResult.type !== "intent") throw new Error("unreachable")
		expect(poiResult.results![0]!.ancestry).toBeNull()
	})
})

describe("resolvePOIAnchorCountry", () => {
	const stamped = (country: string | null, child = false): AddressTree => {
		const node = {
			tag: "locality" as const,
			value: "Springfield",
			start: 0,
			end: 11,
			confidence: 0.9,
			children: [],
			lat: 39.78,
			lon: -89.65,
			...(country ? { metadata: { resolver_country: country } } : {}),
		}

		return child
			? {
					raw: "Springfield IL",
					roots: [{ tag: "region", value: "IL", start: 12, end: 14, confidence: 0.9, children: [node] }],
				}
			: { raw: "Springfield", roots: [node] }
	}

	it("reads the country off the node the search is centered on, upper-cased", () => {
		expect(
			resolvePOIAnchorCountry({
				subject: { kind: "name", text: "x" },
				anchor: { tree: stamped("us"), text: null, biasPoint: null, radiusM: null },
				relation: null,
				limit: null,
			})
		).toBe("US")
	})

	it("falls back to a stamped root when the centered child carries none", () => {
		const tree = stamped(null, true)
		tree.roots[0]!.metadata = { resolver_country: "US" }

		expect(
			resolvePOIAnchorCountry({
				subject: { kind: "name", text: "x" },
				anchor: { tree, text: null, biasPoint: null, radiusM: null },
				relation: null,
				limit: null,
			})
		).toBe("US")
	})

	it("answers null for a country-less node, a biasPoint anchor, and no anchor", () => {
		const subject = { kind: "name" as const, text: "x" }
		const unanchored = { subject, relation: null, anchor: null, limit: null }

		expect(
			resolvePOIAnchorCountry({
				...unanchored,
				anchor: { tree: stamped(null), text: null, biasPoint: null, radiusM: null },
			})
		).toBeNull()

		expect(
			resolvePOIAnchorCountry({
				...unanchored,
				anchor: { biasPoint: { latitude: 1, longitude: 2 }, text: null, tree: null, radiusM: null },
			})
		).toBeNull()

		expect(resolvePOIAnchorCountry(unanchored)).toBeNull()
	})
})

describe("createPOIExecutor area bbox, street passthrough, and search metadata", () => {
	it("passes street through and routes relation 'in' with resolver_bbox to searchDetailed", () => {
		const seenQueries: POISearchQuery[] = []

		const lookup: POIExecutorLookup = {
			search: () => [],
			searchDetailed: (query) => {
				seenQueries.push(query)

				return {
					hits: [{ ...HOSPITAL_HIT, street: "100 Main St" }],
					totalMatched: 42,
					truncated: true,
					scope: "bbox",
					offset: query.offset ?? 0,
					limit: query.limit ?? 20,
				}
			},
		}

		const executor = createPOIExecutor({ lookup, requiresBuildLocal: NEVER_BUILD_LOCAL })

		const treeWithBBox: AddressTree = {
			raw: "Springfield",
			roots: [
				{
					tag: "locality",
					value: "Springfield",
					start: 0,
					end: 11,
					confidence: 0.9,
					children: [],
					lat: 39.78,
					lon: -89.65,
					metadata: {
						resolver_country: "US",
						resolver_bbox: { minLat: 39.7, maxLat: 39.85, minLon: -89.75, maxLon: -89.55 },
					},
				},
			],
		}

		const result = executor({
			subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
			relation: "in",
			anchor: { text: "Springfield", tree: treeWithBBox, biasPoint: null, radiusM: null },
			limit: 50,
			offset: 10,
		})

		expect(result.type).toBe("intent")

		if (result.type !== "intent") throw new Error("unreachable")

		expect(seenQueries[0]).toEqual({
			categoryIDs: ["hospital"],
			center: { latitude: 39.78, longitude: -89.65 },
			bbox: { minLat: 39.7, maxLat: 39.85, minLon: -89.75, maxLon: -89.55 },
			country: "US",
			limit: 50,
			offset: 10,
		})

		expect(result.results?.[0]?.street).toBe("100 Main St")

		expect(result.search).toEqual({
			scope: "bbox",
			totalMatched: 42,
			returned: 1,
			offset: 10,
			limit: 50,
			truncated: true,
			scopeDescriptor: {
				role: RegionGeometryRole.SearchScope,
				mode: "bbox",
				center: { latitude: 39.78, longitude: -89.65 },
				bbox: { minLat: 39.7, maxLat: 39.85, minLon: -89.75, maxLon: -89.55 },
				radiusM: null,
				country: "US",
				constraints: {
					anchor: { latitude: 39.78, longitude: -89.65 },
					containment: {
						name: "Springfield",
						country: "US",
						bbox: { minLat: 39.7, maxLat: 39.85, minLon: -89.75, maxLon: -89.55 },
					},
					mobility: null,
					categoryIDs: ["hospital"],
				},
			},
		})
	})

	it("marks zero-hit executed searches as searched_miss and keeps refusal distinct", () => {
		const lookup: POIExecutorLookup = {
			search: () => [],
			searchDetailed: (query) => ({
				hits: [],
				totalMatched: 0,
				truncated: false,
				scope: "radius",
				offset: query.offset ?? 0,
				limit: query.limit ?? 20,
			}),
		}

		const executor = createPOIExecutor({ lookup, requiresBuildLocal: NEVER_BUILD_LOCAL })

		const missed = executor({
			subject: { kind: "category", categoryIDs: ["pharmacy"], matched: "pharmacy", countryBinding: null },
			relation: "near",
			anchor: { text: "Springfield IL", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: 1200 },
			limit: 20,
		})

		expect(missed.type).toBe("intent")

		if (missed.type !== "intent") throw new Error("unreachable")

		expect(missed.results).toEqual([])
		expect(missed.negativeOutcome).toBe(NegativeOutcomeKind.SearchedMiss)
		expect(missed.search?.scopeDescriptor?.role).toBe(RegionGeometryRole.SearchScope)
		expect(missed.search?.scopeDescriptor?.radiusM).toBe(1200)
	})

	it("keeps poi.db order unchanged when compatibilityScorer is unset and softly re-orders when supplied", () => {
		const farDrugstore: POISearchHit = {
			...HOSPITAL_HIT,
			name: "Rural Pharmacy",
			categoryID: "rx",
			distanceM: 900,
		}

		const nearPharmacy: POISearchHit = {
			...HOSPITAL_HIT,
			name: "Hospital Annex Dispensary",
			categoryID: "drugstore",
			distanceM: 400,
		}

		const intent: POIIntent = {
			subject: {
				kind: "category",
				categoryIDs: ["drugstore", "pharmacy"],
				matched: "prescription",
				countryBinding: null,
			},
			anchor: { text: "Denver CO", tree: SPRINGFIELD_TREE, biasPoint: null, radiusM: null },
			relation: "near",
			limit: 10,
		}

		// Default (unset compatibilityScorer) preserves exact poi.db retrieval order.
		const defaultExecutor = createPOIExecutor({
			lookup: stubLookup(() => [nearPharmacy, farDrugstore]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			resolveOvertureCategories: (id) => (id === "pharmacy" ? ["rx"] : [id]),
		})

		const defaultResult = defaultExecutor(intent)

		if (defaultResult.type !== "intent") throw new Error("unreachable")

		expect(defaultResult.results!.map((r) => [r.name, r.categoryID])).toEqual([
			["Hospital Annex Dispensary", "drugstore"],
			["Rural Pharmacy", "pharmacy"],
		])

		// With compatibilityScorer, canonical categoryID and scope context are visible.
		// Soft re-ordering applies without dropping any retrieved hit.
		const seenContexts: Array<{ name: string | null; categoryID: string | null; retrievalRank: number; mode: string }> =
			[]

		const compatibilityExecutor = createPOIExecutor({
			lookup: stubLookup(() => [nearPharmacy, farDrugstore]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			resolveOvertureCategories: (id) => (id === "pharmacy" ? ["rx"] : [id]),
			compatibilityScorer: (candidate, context) => {
				seenContexts.push({
					name: candidate.name,
					categoryID: candidate.categoryID,
					retrievalRank: context.retrievalRank,
					mode: context.scope.mode,
				})

				return candidate.categoryID === "pharmacy" ? 0.9 : 0.2
			},
		})

		const reordered = compatibilityExecutor(intent)

		if (reordered.type !== "intent") throw new Error("unreachable")

		expect(reordered.results!.map((r) => [r.name, r.categoryID])).toEqual([
			["Rural Pharmacy", "pharmacy"],
			["Hospital Annex Dispensary", "drugstore"],
		])

		expect(seenContexts).toEqual([
			{ name: "Hospital Annex Dispensary", categoryID: "drugstore", retrievalRank: 0, mode: "radius" },
			{ name: "Rural Pharmacy", categoryID: "pharmacy", retrievalRank: 1, mode: "radius" },
		])

		// Equal or neutral scores preserve original poi.db order and singletons are never dropped.
		const neutralExecutor = createPOIExecutor({
			lookup: stubLookup(() => [nearPharmacy, farDrugstore]),
			requiresBuildLocal: NEVER_BUILD_LOCAL,
			compatibilityScorer: () => null,
		})

		const neutralResult = neutralExecutor(intent)

		if (neutralResult.type !== "intent") throw new Error("unreachable")

		expect(neutralResult.results!.map((r) => r.name)).toEqual(["Hospital Annex Dispensary", "Rural Pharmacy"])
	})
})
