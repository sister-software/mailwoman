// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, test, vi } from "vitest"

import { fetchEarthHighlights, fetchEarthPlaceSummary } from "#runtime/place/info"

const PLACES_API = new URL("https://places.mailwoman.post")

afterEach(() => {
	vi.restoreAllMocks()
})

describe("fetchEarthPlaceSummary", () => {
	test("treats 204 No Content as an empty summary, caches the miss, and never contacts Wikimedia", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }))

		const first = await fetchEarthPlaceSummary(PLACES_API, { title: "Lullwater" })
		const second = await fetchEarthPlaceSummary(PLACES_API, { title: "Lullwater" })

		expect(first).toBeNull()
		expect(second).toBeNull()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("https://places.mailwoman.post/v1/place-summary?title=Lullwater")
	})

	test("treats legacy 404 responses as an empty summary without contacting Wikimedia", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("No summary", { status: 404 }))

		const result = await fetchEarthPlaceSummary(PLACES_API, { title: "LegacyMissPlace" })

		expect(result).toBeNull()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})

	test("returns null on network failure without attempting direct Wikimedia fetches", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))

		const result = await fetchEarthPlaceSummary(PLACES_API, { qid: "Q999999999" })

		expect(result).toBeNull()
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})

	test("parses and caches a 200 place summary", async () => {
		const payload = {
			qid: "Q4628",
			title: "Faroe Islands",
			description: "Autonomous territory of Denmark",
			extract: "North Atlantic archipelago.",
			thumbnailURL: null,
			wikipediaURL: "https://en.wikipedia.org/wiki/Faroe_Islands",
			facts: { population: 54_676, areaKm2: 1399, elevationM: null, website: null },
			attribution: "Wikipedia & Wikidata contributors",
			license: "CC BY-SA 4.0 / CC0-1.0",
		}

		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(payload))

		const first = await fetchEarthPlaceSummary(PLACES_API, { qid: "Q4628", title: "Faroe Islands" })
		const second = await fetchEarthPlaceSummary(PLACES_API, { qid: "Q4628", title: "Faroe Islands" })

		expect(first).toEqual(payload)
		expect(second).toEqual(payload)
		expect(fetchSpy).toHaveBeenCalledTimes(1)
	})
})

describe("fetchEarthHighlights", () => {
	test("returns null on 404 or network failure without contacting Wikinews", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(new Response("Not found", { status: 404 }))
			.mockRejectedValueOnce(new TypeError("Failed to fetch"))

		expect(await fetchEarthHighlights(PLACES_API, { region: "world" })).toBeNull()
		expect(await fetchEarthHighlights(PLACES_API, { region: "world" })).toBeNull()
		expect(fetchSpy).toHaveBeenCalledTimes(2)

		for (const [requested] of fetchSpy.mock.calls) {
			expect(String(requested)).toBe("https://places.mailwoman.post/v1/highlights?region=world")
		}
	})
})
