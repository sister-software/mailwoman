// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import { collectFlightTileURLs, collectOverviewTileURLs, prefetchTileURLs } from "./prefetch.ts"
import { TourStops } from "./tour.ts"

describe("collectOverviewTileURLs", () => {
	it("collects unique z0, z1, and northern/mid-latitude z2 overview tiles", () => {
		const urls = collectOverviewTileURLs()

		expect(urls).toContain("https://tiles.mailwoman.post/planet.v4/0/0/0.mvt")
		expect(urls).toContain("https://tiles.mailwoman.post/planet.v4/1/0/0.mvt")
		expect(urls).toContain("https://tiles.mailwoman.post/planet.v4/2/3/1.mvt")
		expect(new Set(urls).size).toBe(urls.length)
		expect(urls).toHaveLength(17)
	})
})

describe("collectFlightTileURLs", () => {
	it("covers destination z15 landing grid, descent pyramid, cruise midpoint, and departure ascent", () => {
		const urls = collectFlightTileURLs(TourStops[0], TourStops[1])

		expect(new Set(urls).size).toBe(urls.length)

		const zooms = new Set(
			urls.map((url) => {
				const match = /planet\.v4\/(\d+)\//.exec(url)

				return Number(match?.[1])
			})
		)

		expect(zooms.has(15)).toBe(true)
		expect(zooms.has(14)).toBe(true)
		expect(zooms.has(12)).toBe(true)
		expect(zooms.has(8)).toBe(true)
		expect(zooms.has(4)).toBe(true)
		expect(zooms.has(3)).toBe(true)

		// Nine z15 tiles around Paris.
		const z15 = urls.filter((url) => url.includes("/planet.v4/15/"))
		expect(z15).toHaveLength(9)
	})
})

describe("prefetchTileURLs", () => {
	it("fetches each URL once with same-origin credentials and drains 200 response bodies", async () => {
		const drained: string[] = []

		const fetchFn = vi.fn(async (input: string | URL | globalThis.Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url

			return {
				status: 200,
				arrayBuffer: async () => {
					drained.push(url)

					return new ArrayBuffer(8)
				},
			} as Response
		}) as unknown as typeof globalThis.fetch

		const cache = new Set<string>()

		const urls = [
			"https://tiles.mailwoman.post/planet.v4/0/0/0.mvt",
			"https://tiles.mailwoman.post/planet.v4/1/0/0.mvt",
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
		}) as unknown as typeof globalThis.fetch

		const cache = new Set<string>()
		const url = "https://tiles.mailwoman.post/planet.v4/0/0/0.mvt"

		await prefetchTileURLs([url], { fetchFn, cache })

		expect(cache.has(url)).toBe(false)
	})
})
