// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { LandmarkModelCache } from "#scene/landmark-cache"

describe("LandmarkModelCache", () => {
	test("evicts least-recently-used meshes past the limit while protecting near-view landmarks", () => {
		const cache = new LandmarkModelCache<string>(2)

		cache.setLoaded("eiffel", "mesh-eiffel")
		cache.setLoaded("statue", "mesh-statue")
		// Touch eiffel so statue becomes the least recently used entry.
		cache.touch("eiffel")

		const evicted = cache.setLoaded("colosseum", "mesh-colosseum", new Set(["colosseum"]))

		expect(evicted).toEqual(["statue"])
		expect(cache.has("statue")).toBe(false)
		expect(cache.get("eiffel")).toBe("mesh-eiffel")
		expect(cache.get("colosseum")).toBe("mesh-colosseum")
		expect(cache.size).toBe(2)

		// Keep every near-view landmark resident so overflow eviction waits until a landmark leaves the view.
		const protectedSet = new Set(["eiffel", "colosseum", "opera"])

		expect(cache.setLoaded("opera", "mesh-opera", protectedSet)).toEqual([])
		expect(cache.size).toBe(3)

		expect(cache.evictOverflow(new Set(["opera"]))).toEqual(["eiffel"])
		expect(cache.size).toBe(2)
	})

	test("evicts unprotected entries when total GPU bytes exceed the byte budget", () => {
		const cache = new LandmarkModelCache<string>(16, 1000)

		cache.setLoaded("arch", "mesh-arch", undefined, 400)
		cache.setLoaded("bridge", "mesh-bridge", undefined, 500)
		expect(cache.totalBytes).toBe(900)

		const evicted = cache.setLoaded("statue", "mesh-statue", new Set(["statue"]), 400)

		expect(evicted).toEqual(["arch"])
		expect(cache.totalBytes).toBe(900)
		expect(cache.has("arch")).toBe(false)
		expect(cache.has("bridge")).toBe(true)
	})
})
