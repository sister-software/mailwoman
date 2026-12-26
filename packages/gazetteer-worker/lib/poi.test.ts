// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, test } from "vitest"

import { RangePOILookup } from "#poi"
import { openR2Database, R2DatabaseCache } from "#r2-database"

const KEY = "fixture/poi-osm.db"

const fixture = Uint8Array.from(atob(env.OSM_POI_FIXTURE_BASE64), (character) => character.charCodeAt(0))

beforeAll(async () => {
	await env.OSM_PLACES_BUCKET.put(KEY, fixture)
})

describe("RangePOILookup.findPrefixes", () => {
	test("skips global unclustered scans when near is absent with zero R2 reads", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096 })
		const database = await openR2Database(env.OSM_PLACES_BUCKET, KEY, { chunkSize: 4096, cache })
		const lookup = new RangePOILookup(database)

		const hits = await lookup.findPrefixes({ prefix: "prospect", limit: 5 })

		expect(hits).toEqual([])
		expect(database.stats().requests).toBe(0)
	})

	test("scans only the local clustered H3 res-8 disk and reuses cached chunks across keystrokes", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096 })
		const metadataCache = {}
		const database = await openR2Database(env.OSM_PLACES_BUCKET, KEY, { chunkSize: 4096, cache })
		const lookup = new RangePOILookup(database, metadataCache)

		const nearLondon = { lat: 51.4369, lon: -0.1792, radiusM: 50_000 }
		const first = await lookup.findPrefixes({ prefix: "pro", near: nearLondon, limit: 5 })

		expect(first).toHaveLength(1)

		expect(first[0]).toMatchObject({
			name: "Prospect Park Cafe",
			categoryID: "cafe",
			country: "GB",
			street: "Tooting Bec Road",
		})

		// Distant Brooklyn "Prospect Park" (US) is outside the local res-8 disk and never scanned.
		expect(first.some((hit) => hit.country === "US")).toBe(false)

		const requestsAfterFirst = database.stats().requests

		expect(requestsAfterFirst).toBeGreaterThan(0)

		// Subsequent keystrokes at the same viewport reuse the cached chunks and metadata with zero new R2 reads.
		const nextLookup = new RangePOILookup(
			await openR2Database(env.OSM_PLACES_BUCKET, KEY, { chunkSize: 4096, cache }),
			metadataCache
		)

		for (const length of [4, 5, 8, 13]) {
			const prefix = "prospect park".slice(0, length)
			const hits = await nextLookup.findPrefixes({ prefix, near: nearLondon, limit: 5 })

			expect(hits).toHaveLength(1)
			expect(hits[0]?.name).toBe("Prospect Park Cafe")
		}

		expect(cache.stats().requests).toBe(requestsAfterFirst)

		// Country filter applies inside the local clustered scan.
		expect(await nextLookup.findPrefixes({ prefix: "prospect", near: nearLondon, country: "US", limit: 5 })).toEqual([])

		// Small radius (<= 500 m) scans only ring 0 and still finds the London cafe (~140 m away).
		const tight = await nextLookup.findPrefixes({
			prefix: "prospect",
			near: { lat: 51.4369, lon: -0.1792, radiusM: 500 },
			limit: 5,
		})

		expect(tight).toHaveLength(1)
		expect(tight[0]?.name).toBe("Prospect Park Cafe")
	})

	test("findNearest returns nearest POIs without a name prefix and respects radiusM", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096 })
		const database = await openR2Database(env.OSM_PLACES_BUCKET, KEY, { chunkSize: 4096, cache })
		const lookup = new RangePOILookup(database)

		const hits = await lookup.findNearest({ lat: 51.4369, lon: -0.1792, radiusM: 500, limit: 5 })

		expect(hits).toHaveLength(1)

		expect(hits[0]).toMatchObject({
			name: "Prospect Park Cafe",
			categoryID: "cafe",
			country: "GB",
		})

		expect(hits[0]?.distanceM).toBeLessThan(500)

		// Tight radius excluding the ~140 m cafe returns empty.
		expect(await lookup.findNearest({ lat: 51.4369, lon: -0.1792, radiusM: 10, limit: 5 })).toEqual([])
	})
})
