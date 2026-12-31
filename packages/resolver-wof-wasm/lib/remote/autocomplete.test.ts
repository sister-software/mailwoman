// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { RemoteAutocompleteLookup } from "#remote/autocomplete"

const BASE_URL = new URL("https://places.invalid/")

describe("RemoteAutocompleteLookup", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("queries /v1/autocomplete with q and optional limit and returns suggestions", async () => {
		const suggestions = [
			{
				id: 85_971_363,
				value: "Springfield",
				label: "Springfield, US",
				placetype: "locality",
				country: "US",
				lat: 37.21,
				lon: -93.29,
			},
		]

		const fetchRoute = vi.fn(async (_url: URL) => Response.json({ query: "spring", suggestions }))

		vi.stubGlobal("fetch", fetchRoute)

		const result = await new RemoteAutocompleteLookup(BASE_URL).suggest(" spring ", 5)

		expect(result).toEqual(suggestions)
		expect(String(fetchRoute.mock.calls[0]![0])).toBe("https://places.invalid/v1/autocomplete?q=spring&limit=5")
	})

	it("returns an empty list for blank input without calling fetch and throws on non-2xx responses", async () => {
		const fetchRoute = vi.fn(async () => new Response("", { status: 503 }))

		vi.stubGlobal("fetch", fetchRoute)

		await expect(new RemoteAutocompleteLookup(BASE_URL).suggest("   ")).resolves.toEqual([])
		expect(fetchRoute).not.toHaveBeenCalled()

		await expect(new RemoteAutocompleteLookup(BASE_URL).suggest("spring")).rejects.toThrow(
			"The autocomplete route answered 503"
		)
	})
})
