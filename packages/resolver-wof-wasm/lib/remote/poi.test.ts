// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { RemotePOILookup } from "#remote/poi"

const BASE_URL = new URL("https://places.invalid/")

describe("RemotePOILookup", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("queries /v1/pois with name, near, radius, country, and limit", async () => {
		const fetchRoute = vi.fn(async (_url: URL) =>
			Response.json({
				hits: [
					{
						name: "Blue Bottle Coffee",
						categoryID: "cafe",
						brandWikidata: "Q4928926",
						lat: 37.776,
						lon: -122.423,
						country: "US",
						confidence: 0.92,
						distanceM: 120,
						street: "Linden Street",
					},
				],
			})
		)

		vi.stubGlobal("fetch", fetchRoute)

		const hits = await new RemotePOILookup(BASE_URL).find({
			name: "Blue Bottle Coffee",
			near: { lat: 37.775, lon: -122.42, radiusM: 5000 },
			country: "US",
			limit: 5,
		})

		expect(hits).toHaveLength(1)

		expect(String(fetchRoute.mock.calls[0]![0])).toBe(
			"https://places.invalid/v1/pois?name=Blue+Bottle+Coffee&near=37.775%2C-122.42&radius=5000&country=US&limit=5"
		)
	})

	it("throws on a failed answer", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("", { status: 503 }))
		)

		await expect(new RemotePOILookup(BASE_URL).find({ name: "Blue Bottle Coffee" })).rejects.toThrow(
			"The POI route answered 503"
		)
	})
})
