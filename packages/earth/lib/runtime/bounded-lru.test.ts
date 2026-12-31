// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { putBoundedLRU, setBoundedLRU } from "#runtime/bounded-lru"

describe("bounded LRU helpers", () => {
	test("putBoundedLRU returns an updated copy and evicts the oldest entry first", () => {
		let cache = new Map<number, string>()

		cache = putBoundedLRU(cache, 1, "a", 3)
		cache = putBoundedLRU(cache, 2, "b", 3)
		cache = putBoundedLRU(cache, 3, "c", 3)
		// Refresh key 1 so key 2 becomes the least recently used entry.
		cache = putBoundedLRU(cache, 1, "a2", 3)
		cache = putBoundedLRU(cache, 4, "d", 3)

		expect([...cache.entries()]).toEqual([
			[3, "c"],
			[1, "a2"],
			[4, "d"],
		])
	})

	test("setBoundedLRU mutates a cache in place and evicts past maxEntries", () => {
		const cache = new Map<string, number>()

		setBoundedLRU(cache, "a", 1, 2)
		setBoundedLRU(cache, "b", 2, 2)
		setBoundedLRU(cache, "a", 10, 2)
		setBoundedLRU(cache, "c", 3, 2)

		expect([...cache.entries()]).toEqual([
			["a", 10],
			["c", 3],
		])
	})
})
