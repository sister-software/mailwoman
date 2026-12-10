// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { readStreetFromTable, RemoteStreetTable } from "#remote/street"

const BASE_URL = new URL("https://places.invalid/")

describe("RemoteStreetTable", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("forwards sourceOrder, country, and near on street and crossing queries", async () => {
		const fetchRoute = vi.fn(async (_url: URL) =>
			Response.json({
				hits: [{ streetID: 101, name: "High Street", lat: 51.4501, lon: -2.55, meters: 310, distanceM: null }],
			})
		)

		vi.stubGlobal("fetch", fetchRoute)

		const table = new RemoteStreetTable(BASE_URL, { sourceOrder: "osm-first-strict" })

		await table.findStreets({
			street: "High Street",
			country: "gb",
			places: [85_786_019],
			near: { lat: 51.45, lon: -2.55, radiusM: 2000 },
		})

		await table.findCrossings({
			first: "Astor Ct",
			second: "Dietz Ave",
			country: "us",
			places: [85_978_479],
			near: { lat: 40.8639, lon: -73.1193, radiusM: 15_000 },
		})

		expect(String(fetchRoute.mock.calls[0]![0])).toBe(
			"https://places.invalid/v1/streets?street=High+Street&place=85786019&country=GB&near=51.45%2C-2.55&radius=2000&sourceOrder=osm-first-strict"
		)

		expect(String(fetchRoute.mock.calls[1]![0])).toBe(
			"https://places.invalid/v1/crossings?first=Astor+Ct&second=Dietz+Ave&place=85978479&country=US&near=40.8639%2C-73.1193&radius=15000&sourceOrder=osm-first-strict"
		)
	})

	it("forwards country from readStreetFromTable into every findStreets probe", async () => {
		const findStreets = vi.fn(async (_query: unknown) => [])
		const findCrossings = vi.fn(async (_query: unknown) => [])

		await readStreetFromTable(
			{ findStreets, findCrossings },
			{
				street: "Astor Ct",
				country: "us",
				places: [{ id: 85_978_479, lat: 40.8618, lon: -73.1185 }],
				postcodePoint: { lat: 40.8639, lon: -73.1193 },
			}
		)

		expect(findStreets).toHaveBeenCalledTimes(3)

		for (const [query] of findStreets.mock.calls) {
			expect(query).toMatchObject({ country: "US" })
		}
	})
})
