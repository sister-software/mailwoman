// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { RemotePlaceGeometryLookup } from "#remote/geometry"

const BASE_URL = new URL("https://places.invalid/")

describe("RemotePlaceGeometryLookup", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("returns the GeoJSON polygon from /v1/place/:id/geometry", async () => {
		const polygon = {
			type: "Polygon" as const,
			coordinates: [
				[
					[-93.4, 37.1],
					[-93.2, 37.1],
					[-93.2, 37.3],
					[-93.4, 37.1],
				],
			],
		}

		const fetchRoute = vi.fn(async (_url: URL) =>
			Response.json({ id: 85_971_363, geometry: polygon, attribution: "Who's On First", license: "CC0-1.0" })
		)

		vi.stubGlobal("fetch", fetchRoute)

		const geometry = await new RemotePlaceGeometryLookup(BASE_URL).get(85_971_363)

		expect(geometry).toEqual(polygon)
		expect(String(fetchRoute.mock.calls[0]![0])).toBe("https://places.invalid/v1/place/85971363/geometry")
	})

	it("returns null on 404 and throws on server errors", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("Not found", { status: 404 }))
		)

		await expect(new RemotePlaceGeometryLookup(BASE_URL).get(999_999)).resolves.toBeNull()

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("Unavailable", { status: 503 }))
		)

		await expect(new RemotePlaceGeometryLookup(BASE_URL).get(85_971_363)).rejects.toThrow(
			"The place geometry route answered 503"
		)
	})
})
