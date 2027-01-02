// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	EMPTY_PLACE_FIELDS,
	type ResolvedPlace,
	type ResolverBackend,
	ResolverLookupCache,
} from "@mailwoman/core/resolver"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import { finestResolvedCoordinate } from "#plausibility"
import { createWOFResolver } from "#resolve"

function makeNode(tag: AddressNode["tag"], value: string, start: number, children: AddressNode[] = []): AddressNode {
	return {
		tag,
		value,
		start,
		end: start + value.length,
		confidence: 0.98,
		children,
	}
}

function makeUSAddressTree(street: string, locality: string, region: string, postcode: string): AddressTree {
	const countryNode = makeNode("country", "US", 0, [
		makeNode("region", region, 3, [
			makeNode("locality", locality, 6, [makeNode("street", street, 20)]),
			makeNode("postcode", postcode, 35),
		]),
	])

	return {
		raw: [street, locality, region, postcode].join(" | "),
		roots: [countryNode],
	}
}

function cloneTree(tree: AddressTree): AddressTree {
	return structuredClone(tree)
}

function createFixtureBackend() {
	let generation = 1
	let calls = 0

	const places: ResolvedPlace[] = [
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_633_793,
			name: "United States",
			placetype: "country",
			country: "US",
			lat: 39.8,
			lon: -98.5,
			score: 8.5,
			population: 330_000_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_688_753,
			name: "Texas",
			placetype: "region",
			country: "US",
			parent_id: 85_633_793,
			lat: 31.4,
			lon: -99.3,
			score: 7.4,
			population: 29_000_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_688_543,
			name: "New York",
			placetype: "region",
			country: "US",
			parent_id: 85_633_793,
			lat: 42.9,
			lon: -75.5,
			score: 7.3,
			population: 19_500_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_922_583,
			name: "Austin",
			placetype: "locality",
			country: "US",
			parent_id: 85_688_753,
			lat: 30.2672,
			lon: -97.7431,
			score: 6,
			population: 960_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 85_977_539,
			name: "New York",
			placetype: "locality",
			country: "US",
			parent_id: 85_688_543,
			lat: 40.7128,
			lon: -74.006,
			score: 6.9,
			population: 8_300_000,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 554_890_001,
			name: "78701",
			placetype: "postalcode",
			country: "US",
			parent_id: 85_688_753,
			lat: 30.2711,
			lon: -97.7437,
			score: 4,
			exactMatch: true,
		},
		{
			...EMPTY_PLACE_FIELDS,
			id: 554_890_002,
			name: "10001",
			placetype: "postalcode",
			country: "US",
			parent_id: 85_688_543,
			lat: 40.7506,
			lon: -73.9971,
			score: 4,
			exactMatch: true,
		},
	]

	const aliases: Record<string, string> = {
		us: "united states",
		tx: "texas",
		ny: "new york",
	}

	const backend: ResolverBackend = {
		async findPlace(query) {
			calls += 1

			const norm = query.text.trim().toLowerCase()
			const canonical = aliases[norm] ?? norm

			const wantedTypes = query.placetype
				? Array.isArray(query.placetype)
					? query.placetype
					: [query.placetype]
				: null

			return places
				.filter((place) => {
					if (wantedTypes && !wantedTypes.includes(place.placetype)) return false

					if (query.country && place.country !== query.country) return false

					if (query.parentID != null && place.parent_id !== query.parentID) return false

					return place.name.toLowerCase() === canonical
				})
				.map((place) => ({
					...place,
					lat: place.lat + (generation - 1) * 0.5,
				}))
				.slice(0, query.limit ?? 10)
		},
		ancestors: () => [],
	}

	return {
		backend,
		getCalls: () => calls,
		resetCalls: () => {
			calls = 0
		},
		bumpGeneration: () => {
			generation += 1
		},
	}
}

describe("WOFResolver memoization parity", () => {
	test("resolves every row of a repeated batch identically with cache on and cache off", async () => {
		const uncachedFixture = createFixtureBackend()
		const cachedFixture = createFixtureBackend()
		const cache = new ResolverLookupCache({ maxEntries: 64, maxHistory: 128 })
		const uncached = createWOFResolver(uncachedFixture.backend)
		const cached = createWOFResolver(cachedFixture.backend, { cache })

		const batch: AddressTree[] = [
			makeUSAddressTree("100 Congress Ave", "Austin", "TX", "78701"),
			makeUSAddressTree("200 Congress Ave", "Austin", "TX", "78701"),
			makeUSAddressTree("300 Congress Ave", "Austin", "TX", "78701"),
			makeUSAddressTree("400 Congress Ave", "Austin", "TX", "78701"),
			makeUSAddressTree("100 W 33rd St", "New York", "NY", "10001"),
			makeUSAddressTree("200 W 33rd St", "New York", "NY", "10001"),
			makeUSAddressTree("300 W 33rd St", "New York", "NY", "10001"),
			makeUSAddressTree("500 Congress Ave", "Austin", "TX", "78701"),
		]

		for (const input of batch) {
			const offTree = await uncached.resolveTree(cloneTree(input), {
				defaultCountry: { country: "US", source: "caller" },
			})

			const onTree = await cached.resolveTree(cloneTree(input), {
				defaultCountry: { country: "US", source: "caller" },
			})

			expect(onTree).toEqual(offTree)
		}

		expect(cache.stats().hits).toBeGreaterThan(0)
		expect(cachedFixture.getCalls()).toBeLessThan(uncachedFixture.getCalls())
	})

	test("clearing the cache drops stale coordinates after a backend generation swap", async () => {
		const fixture = createFixtureBackend()
		const cache = new ResolverLookupCache({ maxEntries: 64, maxHistory: 128 })
		const resolver = createWOFResolver(fixture.backend, { cache })
		const sample = makeUSAddressTree("100 Congress Ave", "Austin", "TX", "78701")

		// Resolve three times so lookups are admitted on the second call and served from cache on the third.
		const gen1First = await resolver.resolveTree(cloneTree(sample))
		await resolver.resolveTree(cloneTree(sample))
		const gen1Cached = await resolver.resolveTree(cloneTree(sample))

		expect(gen1Cached).toEqual(gen1First)
		expect(cache.stats().hits).toBeGreaterThan(0)

		// Swap the backend generation and clear the cache.
		fixture.bumpGeneration()
		cache.clear()

		const gen2 = await resolver.resolveTree(cloneTree(sample))
		const coord1 = finestResolvedCoordinate(gen1First)
		const coord2 = finestResolvedCoordinate(gen2)

		expect(coord1).not.toBeNull()
		expect(coord2).not.toBeNull()
		expect(coord2!.lat).toBeCloseTo(coord1!.lat + 0.5, 6)
	})
})
