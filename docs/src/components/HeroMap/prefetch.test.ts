// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import {
	collectCountryTileURLs,
	collectDescentTileURLs,
	collectOverviewTileURLs,
	prefetchTileURLs,
} from "./prefetch.ts"
import { TourStops } from "./tour.ts"

describe("collectOverviewTileURLs", () => {
	it("collects unique z0, z1, and northern/mid-latitude z2 tiles across geography, streets, and land texture", () => {
		const urls = collectOverviewTileURLs()

		expect(urls).toContain("https://tiles.mailwoman.post/planet-2026-12-16-geography/0/0/0.mvt")
		expect(urls).toContain("https://tiles.mailwoman.post/planet-2026-12-16-streets/1/0/0.mvt")
		expect(urls).toContain("https://tiles.mailwoman.post/land-texture.v1/2/3/1.webp")
		expect(new Set(urls).size).toBe(urls.length)
		expect(urls).toHaveLength(17 * 3)
	})
})

describe("collectCountryTileURLs", () => {
	it("covers a centered quad at the stop's country zoom for geography, streets, and land texture", () => {
		const urls = collectCountryTileURLs(TourStops[0])

		expect(new Set(urls).size).toBe(urls.length)
		expect(urls.filter((url) => url.includes("/planet-2026-12-16-geography/3/"))).toHaveLength(4)
		expect(urls.filter((url) => url.includes("/planet-2026-12-16-streets/3/"))).toHaveLength(4)
		expect(urls.filter((url) => url.includes("/land-texture.v1/3/"))).toHaveLength(4)
	})
})

describe("collectDescentTileURLs", () => {
	it("covers the padded z15 landing grids, intermediate places, and descent pyramid without land texture above z11", () => {
		const urls = collectDescentTileURLs(TourStops[0])

		expect(new Set(urls).size).toBe(urls.length)
		expect(urls.filter((url) => url.includes("/planet-2026-12-16-geography/15/"))).toHaveLength(15)
		expect(urls.filter((url) => url.includes("/planet-2026-12-16-streets/15/"))).toHaveLength(15)
		expect(urls.filter((url) => url.includes("/planet-2026-12-buildings/15/"))).toHaveLength(15)
		expect(urls.some((url) => url.includes("/land-texture.v1/10/"))).toBe(true)
		expect(urls.some((url) => url.includes("/land-texture.v1/12/"))).toBe(false)
	})
})

describe("prefetchTileURLs", () => {
	it("fetches each URL once with same-origin credentials and drains 200 response bodies", async () => {
		const drained: string[] = []

		const fetchFn = vi.fn(async (url: string) => ({
			status: 200,
			arrayBuffer: async () => {
				drained.push(url)

				return new ArrayBuffer(8)
			},
		}))

		const cache = new Set<string>()

		const urls = [
			"https://tiles.mailwoman.post/planet-2026-12-16-geography/0/0/0.mvt",
			"https://tiles.mailwoman.post/planet-2026-12-16-geography/1/0/0.mvt",
		]

		await prefetchTileURLs(urls, { fetchFn, cache })
		await prefetchTileURLs(urls, { fetchFn, cache })

		expect(fetchFn).toHaveBeenCalledTimes(2)

		expect(fetchFn).toHaveBeenCalledWith(urls[0], expect.objectContaining({ mode: "cors", credentials: "same-origin" }))

		expect(drained).toEqual(urls)
	})

	it("removes failed URLs from the cache so a later hop can retry them", async () => {
		const fetchFn = vi.fn(async () => {
			throw new Error("network down")
		})

		const cache = new Set<string>()
		const url = "https://tiles.mailwoman.post/planet-2026-12-16-geography/0/0/0.mvt"

		await prefetchTileURLs([url], { fetchFn, cache })

		expect(cache.has(url)).toBe(false)
	})
})
