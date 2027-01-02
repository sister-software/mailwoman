// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS, type ResolveOpts, type Resolver } from "@mailwoman/core/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test, vi } from "vitest"

import { loadBundledPlaceCountry } from "#default/placer"
import { geocodeAddress, type GeocodeClassifier } from "#geocode"

function fakeClassifier(tree: AddressTree): GeocodeClassifier {
	return { parse: vi.fn(async () => tree) }
}

function captureResolver(): { resolver: Resolver; seen: ResolveOpts[] } {
	const seen: ResolveOpts[] = []

	const resolver: Resolver = {
		resolveTree: vi.fn(async (tree, opts) => {
			seen.push(opts ?? {})

			return tree
		}),
		artifactCoverage: null,
	}

	return { resolver, seen }
}

const emptyTree: AddressTree = { raw: "x", roots: [] }

describe("GeocodeAddress — coarse-placer soft prior", () => {
	test("placeCountry: none ⇒ no anchorPosterior (the disable / byte-stable path)", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("12 rue de la Paix, Paris", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
		})

		expect(seen[0]?.anchorPosterior).toBeUndefined()
		expect(seen[0]?.anchorWeight).toBeUndefined()
	})

	test("a caller that states neither a placer nor none is refused, so the prior never turns off unstated", async () => {
		const { resolver } = captureResolver()
		const unstated = { classifier: fakeClassifier(emptyTree), resolver }

		// @ts-expect-error -- A JavaScript caller can leave the router unstated, and the type refuses it here.
		await expect(geocodeAddress("12 rue de la Paix, Paris", unstated)).rejects.toThrow(/placeCountry/)
	})

	test("the bundled placer injects the in-map distribution for a clear address", async () => {
		const { resolver, seen } = captureResolver()
		const placeCountry = await loadBundledPlaceCountry()

		expect(placeCountry, "the bundled placer should load from the package").not.toBeNull()

		await geocodeAddress("350 5th Ave, New York, NY 10118", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: placeCountry ?? "none",
		})

		const post = seen[0]?.anchorPosterior
		expect(post, "default-on should inject a country posterior for a clear in-map address").toBeDefined()
		const entries = Object.entries(post ?? {})

		expect(entries.length).toBeGreaterThan(1)

		for (const [c, p] of entries) {
			expect(c).toMatch(/^[A-Z]{2}$/)
			expect(p).toBeGreaterThanOrEqual(0)
		}

		const top = entries.toSorted((a, b) => b[1] - a[1])[0]!
		expect(top[0]).toBe("US")
		expect(seen[0]?.anchorWeight).toBe(1)
	})

	test("a confident in-map guess injects an anchorPosterior + weight", async () => {
		const { resolver, seen } = captureResolver()
		const placeCountry = vi.fn(() => ({ country: "FR", confidence: 0.94 }))

		await geocodeAddress("12 rue de la Paix, Paris", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry,
		})

		expect(placeCountry).toHaveBeenCalledWith("12 rue de la Paix, Paris")
		expect(seen[0]).toMatchObject({ anchorPosterior: { FR: 0.94 }, anchorWeight: 1 })
	})

	test("an explicit defaultCountry flows alongside the injected posterior", async () => {
		const { resolver, seen } = captureResolver()
		const placeCountry = vi.fn(() => ({ country: "DE", confidence: 0.97 }))

		await geocodeAddress("Hauptstraße 5, Berlin", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			defaultCountry: { country: "DE", source: "caller" },
			placeCountry,
		})

		expect(seen[0]).toMatchObject({
			defaultCountry: { country: "DE", source: "caller" },
			anchorPosterior: { DE: 0.97 },
		})
	})

	test("abstain (country: null) ⇒ no posterior injected", async () => {
		const { resolver, seen } = captureResolver()
		const placeCountry = vi.fn(() => ({ country: null, confidence: 0.3 }))
		await geocodeAddress("ambiguous", { classifier: fakeClassifier(emptyTree), resolver, placeCountry })
		expect(seen[0]?.anchorPosterior).toBeUndefined()
	})

	test("off-map (OTHER) ⇒ no posterior injected", async () => {
		const { resolver, seen } = captureResolver()
		const placeCountry = vi.fn(() => ({ country: "OTHER", confidence: 0.99 }))
		await geocodeAddress("улица Пушкина", { classifier: fakeClassifier(emptyTree), resolver, placeCountry })
		expect(seen[0]?.anchorPosterior).toBeUndefined()
	})
})

describe("GeocodeAddress — the dominant-bearer condition on hardCountry", () => {
	const node = (tag: "street" | "locality", value: string) => ({
		tag,
		value,
		start: 0,
		end: value.length,
		confidence: 0.95,
		children: [],
	})

	const treeWithLocality = (locality: string): AddressTree => ({
		raw: `1001 Rue X, ${locality}`,
		roots: [node("street", "Rue X"), node("locality", locality)],
	})

	const placerFR = () => ({ country: "FR", confidence: 0.97 })

	function guardResolver(dominant: { country: string; exactMatch?: boolean } | null): {
		resolver: Resolver
		seen: ResolveOpts[]
	} {
		const { resolver, seen } = captureResolver()

		resolver.findPlace = vi.fn(async () =>
			dominant
				? [
						{
							...EMPTY_PLACE_FIELDS,
							id: 1,
							name: "x",
							placetype: "locality",
							country: dominant.country,
							lat: 45,
							lon: -73,
							score: 9,
							exactMatch: dominant.exactMatch ?? null,
						},
					]
				: []
		)

		return { resolver, seen }
	}

	test("a DISAGREEING dominant bearer withholds the placer entirely — Montréal under French text", async () => {
		const { resolver, seen } = guardResolver({ country: "CA", exactMatch: true })

		await geocodeAddress("1001 Rue X, Montréal", {
			classifier: fakeClassifier(treeWithLocality("Montréal")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.hardCountry).toBeUndefined()
		expect(seen[0]?.anchorPosterior).toBeUndefined()
	})

	test("an AGREEING dominant bearer still gets the soft posterior", async () => {
		const { resolver, seen } = guardResolver({ country: "FR", exactMatch: true })

		await geocodeAddress("1001 Rue X, Paris", {
			classifier: fakeClassifier(treeWithLocality("Paris")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.anchorPosterior).toMatchObject({ FR: 0.97 })
	})

	test("an AGREEING dominant bearer hardens exactly as before — Paris under French text", async () => {
		const { resolver, seen } = guardResolver({ country: "FR", exactMatch: true })

		await geocodeAddress("1001 Rue X, Paris", {
			classifier: fakeClassifier(treeWithLocality("Paris")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.hardCountry).toBe("FR")
	})

	test("an unknown locality is not disagreement — hardens as before", async () => {
		const { resolver, seen } = guardResolver(null)

		await geocodeAddress("1001 Rue X, Zzyzzx", {
			classifier: fakeClassifier(treeWithLocality("Zzyzzx")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.hardCountry).toBe("FR")
	})

	test("a FUZZY top bearer is not disagreement — only an exact bearer may soften", async () => {
		const { resolver, seen } = guardResolver({ country: "CA", exactMatch: false })

		await geocodeAddress("1001 Rue X, Montréa", {
			classifier: fakeClassifier(treeWithLocality("Montréa")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.hardCountry).toBe("FR")
	})

	test("a resolver WITHOUT the findPlace passthrough hardens exactly as before — absence degrades honestly", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("1001 Rue X, Montréal", {
			classifier: fakeClassifier(treeWithLocality("Montréal")),
			resolver,
			placeCountry: placerFR,
		})

		expect(seen[0]?.hardCountry).toBe("FR")
	})

	test("a disagreeing exact region bearer withholds the placer when no locality node is present", async () => {
		const { resolver, seen } = captureResolver()

		resolver.findPlace = vi.fn(async (query) =>
			query.placetype === "region"
				? [
						{
							...EMPTY_PLACE_FIELDS,
							id: 85_679_637,
							name: "Yunlin",
							placetype: "region",
							country: "TW",
							lat: 23.72,
							lon: 120.36,
							score: 5.8,
							exactMatch: true,
						},
					]
				: []
		)

		const tree: AddressTree = {
			raw: "雲林縣西螺鎮大同路95號之1",
			roots: [
				{ tag: "region", value: "雲林縣", start: 0, end: 3, confidence: 0.95, children: [] },
				{ tag: "subregion", value: "西螺鎮", start: 3, end: 6, confidence: 0.95, children: [] },
				{ tag: "street", value: "大同路", start: 6, end: 9, confidence: 0.95, children: [] },
			],
		}

		await geocodeAddress("雲林縣西螺鎮大同路95號之1", {
			classifier: fakeClassifier(tree),
			resolver,
			placeCountry: () => ({ country: "NL", confidence: 0.96 }),
		})

		expect(seen[0]?.hardCountry).toBeUndefined()
		expect(seen[0]?.anchorPosterior).toBeUndefined()
	})

	test("an agreeing region bearer among multi-country matches keeps the placer anchor and hardCountry", async () => {
		const { resolver, seen } = captureResolver()

		resolver.findPlace = vi.fn(async (query) =>
			query.placetype === "region"
				? [
						{
							...EMPTY_PLACE_FIELDS,
							id: 1,
							name: "Pará",
							placetype: "region",
							country: "BR",
							lat: -1.45,
							lon: -48.5,
							score: 6.9,
							exactMatch: true,
						},
						{
							...EMPTY_PLACE_FIELDS,
							id: 2,
							name: "Pennsylvania",
							placetype: "region",
							country: "US",
							lat: 40.87,
							lon: -77.8,
							score: 7.1,
							exactMatch: true,
						},
					]
				: []
		)

		const tree: AddressTree = {
			raw: "123 Main St, PA",
			roots: [
				{ tag: "street", value: "Main St", start: 4, end: 11, confidence: 0.95, children: [] },
				{ tag: "region", value: "PA", start: 13, end: 15, confidence: 0.95, children: [] },
			],
		}

		await geocodeAddress("123 Main St, PA", {
			classifier: fakeClassifier(tree),
			resolver,
			placeCountry: () => ({ country: "US", confidence: 0.96 }),
		})

		expect(seen[0]?.hardCountry).toBe("US")
		expect(seen[0]?.anchorPosterior).toMatchObject({ US: 0.96 })
	})
})
