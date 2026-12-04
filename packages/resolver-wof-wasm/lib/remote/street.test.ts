// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { RemoteStreetTable } from "#remote/street"

const BASE_URL = new URL("https://places.invalid/")

describe("RemoteStreetTable", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("forwards sourceOrder on street and crossing queries when configured", async () => {
		const fetchRoute = vi.fn(async (_url: URL) =>
			Response.json({
				hits: [{ streetID: 101, name: "High Street", lat: 51.4501, lon: -2.55, meters: 310, distanceM: null }],
			})
		)

		vi.stubGlobal("fetch", fetchRoute)

		const table = new RemoteStreetTable(BASE_URL, { sourceOrder: "osm-first-strict" })

		await table.findStreets({ street: "High Street", places: [85_786_019] })
		await table.findCrossings({ first: "High Street", second: "Church Lane", places: [85_786_019] })

		expect(String(fetchRoute.mock.calls[0]![0])).toBe(
			"https://places.invalid/v1/streets?street=High+Street&place=85786019&sourceOrder=osm-first-strict"
		)

		expect(String(fetchRoute.mock.calls[1]![0])).toBe(
			"https://places.invalid/v1/crossings?first=High+Street&second=Church+Lane&place=85786019&sourceOrder=osm-first-strict"
		)
	})
})
