// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterEach, describe, expect, test, vi } from "vitest"

import type { EarthConfig } from "#config"
import { readBasemapSources } from "#runtime/basemap/sources"

const TEST_CONFIG = {
	tileWorkerURL: new URL("https://tiles.mailwoman.post/"),
	basemapTileJSONURL: new URL("https://tiles.mailwoman.post/planet.v4.json"),
} as EarthConfig

describe("readBasemapSources", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	test("probes an optional ?nature= TileJSON alongside the basemap", async () => {
		vi.stubGlobal("location", { search: "?nature=prospect-park-nature" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/planet.v4.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "earth" }, { id: "roads" }] }), { status: 200 })
					)
				}

				if (url === "https://tiles.mailwoman.post/prospect-park-nature.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "landcover" }, { id: "trees" }] }), { status: 200 })
					)
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(TEST_CONFIG)

		expect(sources.baseURL).toBe("https://tiles.mailwoman.post/planet.v4.json")

		expect(sources.nature).toEqual({
			url: "https://tiles.mailwoman.post/prospect-park-nature.json",
			layers: new Set(["landcover", "trees"]),
		})
	})

	test("omits nature cleanly when ?nature= returns 404", async () => {
		vi.stubGlobal("location", { search: "?nature=missing-nature" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/planet.v4.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "earth" }] }), { status: 200 }))
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(TEST_CONFIG)

		expect(sources.nature).toBeNull()
	})

	test("probes ?buildings= and ?districts= TileJSONs alongside the basemap", async () => {
		vi.stubGlobal("location", { search: "?buildings=detroit-commercial&districts=tokyo-districts" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/planet.v4.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "earth" }, { id: "roads" }] }), { status: 200 })
					)
				}

				if (url === "https://tiles.mailwoman.post/detroit-commercial.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "buildings" }, { id: "landuse" }] }), { status: 200 })
					)
				}

				if (url === "https://tiles.mailwoman.post/tokyo-districts.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "districts" }] }), { status: 200 }))
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(TEST_CONFIG)

		expect(sources.buildings).toEqual({
			url: "https://tiles.mailwoman.post/detroit-commercial.json",
			layers: new Set(["buildings", "landuse"]),
		})

		expect(sources.districts).toEqual({
			url: "https://tiles.mailwoman.post/tokyo-districts.json",
			layers: new Set(["districts"]),
		})
	})
})
