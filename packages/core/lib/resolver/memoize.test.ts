// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test, vi } from "vitest"

import {
	clearResolverBackendCache,
	memoizeResolverBackend,
	ResolverLookupCache,
	serializeFindPlaceQuery,
} from "#resolver/memoize"
import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type ResolverBackend } from "#resolver/types"

function makePlace(id: number, name: string, overrides: Partial<ResolvedPlace> = {}): ResolvedPlace {
	return {
		...EMPTY_PLACE_FIELDS,
		id,
		name,
		placetype: "locality",
		country: "US",
		lat: 30.2672,
		lon: -97.7431,
		score: 5.5,
		bbox: { minLat: 30.1, maxLat: 30.5, minLon: -97.9, maxLon: -97.5 },
		outcomes: [{ outcome: "place.locality", contested: false, sources: ["candidate:default"] }],
		match: { kind: "preferred", attestation: "designated", script: "Latn" },
		...overrides,
	}
}

describe("serializeFindPlaceQuery", () => {
	test("ignores object property order and omitted undefined fields", () => {
		const left = serializeFindPlaceQuery({
			text: "Austin",
			placetype: "locality",
			country: "US",
			postcode: undefined,
		})

		const right = serializeFindPlaceQuery({
			country: "US",
			text: "Austin",
			placetype: "locality",
		})

		expect(left).toBe(right)
	})

	test("produces distinct keys when any query field differs", () => {
		const base = {
			text: "Austin",
			placetype: "locality" as string | string[],
			country: "US",
			fuzzyCountry: "US",
			parentID: 85_688_753 as number | string,
			parentQualifierID: 85_688_753,
			postcode: "78701",
			bias: [{ lat: 30.27, lon: -97.74, weight: 1 }],
			primaryOnly: false,
			excludeNameRoles: ["abbr"],
			script: "Latn",
			regionQualifier: "TX",
			outcome: {
				vocabulary: [{ id: 1, name: "place", facet: "identity" as const }],
				admit: [1],
			},
			limit: 5,
		}

		const variants = [
			base,
			{ ...base, text: "austin" },
			{ ...base, placetype: ["locality"] },
			{ ...base, placetype: ["locality", "borough"] },
			{ ...base, placetype: ["borough", "locality"] },
			{ ...base, country: "CA" },
			{ ...base, fuzzyCountry: "CA" },
			{ ...base, parentID: "85688753" },
			{ ...base, parentID: 85_688_754 },
			{ ...base, parentQualifierID: 85_688_754 },
			{ ...base, postcode: "78702" },
			{ ...base, bias: [{ lat: 30.27, lon: -97.74, weight: 2 }] },
			{
				...base,
				bias: [
					{ lat: 30.27, lon: -97.74, weight: 1 },
					{ lat: 30.5, lon: -97.6, weight: 1 },
				],
			},
			{ ...base, primaryOnly: true },
			{ ...base, excludeNameRoles: ["gloss"] },
			{ ...base, script: "Cyrl" },
			{ ...base, regionQualifier: "MN" },
			{
				...base,
				outcome: {
					vocabulary: [{ id: 1, name: "place", facet: "identity" as const }],
					admit: [2],
				},
			},
			{
				...base,
				outcome: {
					vocabulary: [{ id: 2, name: "natural", facet: "identity" as const }],
					admit: [1],
				},
			},
			{ ...base, outcome: { ...base.outcome, admit: null } },
			{ ...base, limit: 10 },
			{ ...base, near: { lat: 30.27, lon: -97.74, maxDistanceKm: 25 } },
			{ ...base, bbox: { minLat: 30, maxLat: 31, minLon: -98, maxLon: -97 } },
		]

		const keys = variants.map((variant) => serializeFindPlaceQuery(variant))

		expect(new Set(keys).size).toBe(variants.length)
	})
})

describe("ResolverLookupCache", () => {
	test("admits a query only on its second occurrence within the bounded history", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 4, maxHistory: 8 })
		const query = { text: "Austin", placetype: "locality", country: "US" }
		const fetch = vi.fn(async () => [makePlace(1, "Austin")])

		// First occurrence misses and records history only.
		await expect(cache.lookup(query, fetch)).resolves.toHaveLength(1)
		expect(fetch).toHaveBeenCalledTimes(1)
		expect(cache.size).toBe(0)
		expect(cache.historySize).toBe(1)

		// Second occurrence calls fetch and promotes the entry into the cache.
		await expect(cache.lookup(query, fetch)).resolves.toHaveLength(1)
		expect(fetch).toHaveBeenCalledTimes(2)
		expect(cache.size).toBe(1)
		expect(cache.historySize).toBe(0)

		// Third occurrence hits the cache without calling fetch.
		await expect(cache.lookup(query, fetch)).resolves.toHaveLength(1)
		expect(fetch).toHaveBeenCalledTimes(2)

		expect(cache.stats()).toMatchObject({
			entries: 1,
			history: 0,
			hits: 1,
			misses: 2,
			admissions: 1,
			evictions: 0,
		})
	})

	test("prevents one-off queries from evicting cached entries", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 2, maxHistory: 4 })
		const fetch = vi.fn(async (q: { text: string }) => [makePlace(1, q.text)])
		const hotA = { text: "Austin", placetype: "locality", country: "US" }
		const hotB = { text: "Boston", placetype: "locality", country: "US" }

		// Admit both hot keys (two occurrences each).
		await cache.lookup(hotA, fetch)
		await cache.lookup(hotA, fetch)
		await cache.lookup(hotB, fetch)
		await cache.lookup(hotB, fetch)
		expect(cache.size).toBe(2)

		// Stream 20 distinct one-off queries through the bounded history.
		for (let i = 0; i < 20; i++) {
			await cache.lookup({ text: `OneOff-${i}`, placetype: "locality", country: "US" }, fetch)
		}

		expect(cache.size).toBe(2)
		expect(cache.historySize).toBe(4)

		// Both hot entries still hit without touching fetch.
		const callsBefore = fetch.mock.calls.length

		await cache.lookup(hotA, fetch)
		await cache.lookup(hotB, fetch)
		expect(fetch).toHaveBeenCalledTimes(callsBefore)
	})

	test("drops a key from admission history after maxHistory other keys arrive", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 4, maxHistory: 2 })
		const fetch = vi.fn(async (q: { text: string }) => [makePlace(1, q.text)])
		const qA = { text: "Alpha" }
		const qB = { text: "Beta" }
		const qC = { text: "Gamma" }

		await cache.lookup(qA, fetch)
		await cache.lookup(qB, fetch)
		await cache.lookup(qC, fetch) // evicts qA from history

		// The evicted key is recorded as a first occurrence again and stays outside the cache.
		await cache.lookup(qA, fetch)
		expect(cache.size).toBe(0)

		// One more occurrence while qA is still in history admits it.
		await cache.lookup(qA, fetch)
		expect(cache.size).toBe(1)
	})

	test("evicts the least recently used entry when maxEntries is exceeded", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 2, maxHistory: 8 })
		const fetch = vi.fn(async (q: { text: string }) => [makePlace(1, q.text)])
		const qA = { text: "Austin" }
		const qB = { text: "Boston" }
		const qC = { text: "Chicago" }

		// Admit A, then B.
		await cache.lookup(qA, fetch)
		await cache.lookup(qA, fetch)
		await cache.lookup(qB, fetch)
		await cache.lookup(qB, fetch)

		// Touch A so B becomes the least recently used entry.
		await cache.lookup(qA, fetch)
		expect(fetch).toHaveBeenCalledTimes(4)

		// Admit C -> must evict B, keeping A and C.
		await cache.lookup(qC, fetch)
		await cache.lookup(qC, fetch)
		expect(fetch).toHaveBeenCalledTimes(6)
		expect(cache.size).toBe(2)
		expect(cache.stats().evictions).toBe(1)

		// A and C hit.
		await cache.lookup(qA, fetch)
		await cache.lookup(qC, fetch)
		expect(fetch).toHaveBeenCalledTimes(6)

		// B was evicted and misses.
		await cache.lookup(qB, fetch)
		expect(fetch).toHaveBeenCalledTimes(7)
	})

	test("isolates cached entries from downstream caller mutations", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 4, maxHistory: 4 })
		const query = { text: "Austin", placetype: "locality" }
		const fetch = vi.fn(async () => [makePlace(42, "Austin")])

		await cache.lookup(query, fetch)

		// Mutate the admitting return value.
		const second = await cache.lookup(query, fetch)

		second[0]!.resolutionQuality = "fallback"
		second[0]!.bbox!.minLat = 99
		second[0]!.outcomes![0]!.contested = true
		second[0]!.match!.script = "Cyrl"
		second.push(makePlace(99, "Injected"))

		// The first cache hit returns the unmutated snapshot, then the caller mutates that copy.
		const hit1 = await cache.lookup(query, fetch)

		expect(hit1).toHaveLength(1)
		expect(hit1[0]!.resolutionQuality).toBeUndefined()
		expect(hit1[0]!.bbox!.minLat).toBe(30.1)
		expect(hit1[0]!.outcomes![0]!.contested).toBe(false)
		expect(hit1[0]!.match!.script).toBe("Latn")

		hit1[0]!.resolutionQuality = "fallback"
		hit1[0]!.bbox!.maxLat = -99

		// Second cache hit still sees the clean snapshot.
		const hit2 = await cache.lookup(query, fetch)

		expect(hit2).toHaveLength(1)
		expect(hit2[0]!.resolutionQuality).toBeUndefined()
		expect(hit2[0]!.bbox!.maxLat).toBe(30.5)
	})

	test("does not record failed lookups in cache or admission history", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 4, maxHistory: 4 })
		const query = { text: "FailTown" }

		await expect(
			cache.lookup(query, async () => {
				throw new Error("db error")
			})
		).rejects.toThrow("db error")

		expect(cache.size).toBe(0)
		expect(cache.historySize).toBe(0)
	})

	test("supports maxEntries: 0 and rejects invalid caps", async () => {
		const disabled = new ResolverLookupCache({ maxEntries: 0 })
		const fetch = vi.fn(async () => [makePlace(1, "Austin")])

		await disabled.lookup({ text: "Austin" }, fetch)
		await disabled.lookup({ text: "Austin" }, fetch)
		await disabled.lookup({ text: "Austin" }, fetch)

		expect(fetch).toHaveBeenCalledTimes(3)
		expect(disabled.size).toBe(0)

		expect(() => new ResolverLookupCache({ maxEntries: -1 })).toThrow(RangeError)
		expect(() => new ResolverLookupCache({ maxHistory: 1.5 })).toThrow(RangeError)
	})

	test("clear() evicts cached entries and history", async () => {
		const cache = new ResolverLookupCache({ maxEntries: 4, maxHistory: 4 })
		let generation = 1
		const query = { text: "Austin", placetype: "locality" }
		const fetch = vi.fn(async () => [makePlace(generation, `Austin-v${generation}`)])

		await cache.lookup(query, fetch)
		await cache.lookup(query, fetch)
		expect((await cache.lookup(query, fetch))[0]!.name).toBe("Austin-v1")
		expect(fetch).toHaveBeenCalledTimes(2)

		generation = 2
		cache.clear()

		expect(cache.size).toBe(0)
		expect(cache.historySize).toBe(0)
		expect((await cache.lookup(query, fetch))[0]!.name).toBe("Austin-v2")
		expect(fetch).toHaveBeenCalledTimes(3)
	})
})

describe("memoizeResolverBackend", () => {
	test("delegates backend methods, clears on clearCache / clearResolverBackendCache, and disposes underlying backend", async () => {
		let version = 1
		const dispose = vi.fn()

		const findPlace = vi.fn(async (query: Parameters<ResolverBackend["findPlace"]>[0]) => [
			makePlace(version, `${query.text}-v${version}`),
		])

		const raw: ResolverBackend & Disposable = {
			findPlace,
			ancestors: (id) => [{ id, placetype: "region", name: "Texas" }],
			place: (id) => makePlace(id, "Austin"),
			missingOutcomeTables: () => [],
			artifactCoverage: null,
			[Symbol.dispose]: dispose,
		}

		const wrapped = memoizeResolverBackend(raw, { maxEntries: 8, maxHistory: 16 })
		const query = { text: "Austin", placetype: "locality", country: "US" }

		await wrapped.findPlace(query)
		await wrapped.findPlace(query)
		expect((await wrapped.findPlace(query))[0]!.name).toBe("Austin-v1")
		expect(findPlace).toHaveBeenCalledTimes(2)

		expect(wrapped.ancestors?.(1)).toEqual([{ id: 1, placetype: "region", name: "Texas" }])
		expect(wrapped.place?.(42)?.id).toBe(42)
		expect(wrapped.missingOutcomeTables?.()).toEqual([])
		expect(wrapped.artifactCoverage).toBeNull()

		version = 2
		clearResolverBackendCache(wrapped)
		expect(wrapped.cache.size).toBe(0)
		expect((await wrapped.findPlace(query))[0]!.name).toBe("Austin-v2")
		expect(findPlace).toHaveBeenCalledTimes(3)

		// Disposal clears cache and disposes the wrapped backend.
		await wrapped.findPlace(query)
		expect(wrapped.cache.size).toBe(1)
		wrapped[Symbol.dispose]()
		expect(wrapped.cache.size).toBe(0)
		expect(dispose).toHaveBeenCalledTimes(1)

		// clearResolverBackendCache is a no-op on uncached backends.
		expect(() => clearResolverBackendCache(raw)).not.toThrow()
		expect(() => clearResolverBackendCache(null)).not.toThrow()
	})
})
