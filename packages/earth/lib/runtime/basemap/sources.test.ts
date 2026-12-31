// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterEach, describe, expect, test, vi } from "vitest"

import type { EarthConfig } from "#config"
import { activeBuildings3dTileset, isPlateauImageryEnabled, readBasemapSources } from "#runtime/basemap/sources"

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

	test("probes ?streets= TileJSON alongside the basemap", async () => {
		vi.stubGlobal("location", { search: "?streets=streets-2026-12" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/planet.v4.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "earth" }, { id: "water" }] }), { status: 200 })
					)
				}

				if (url === "https://tiles.mailwoman.post/streets-2026-12.json") {
					return Promise.resolve(
						new Response(
							stringifyJSON({ vector_layers: [{ id: "roads" }, { id: "pois" }, { id: "infrastructure" }] }),
							{
								status: 200,
							}
						)
					)
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(TEST_CONFIG)

		expect(sources.streets).toEqual({
			url: "https://tiles.mailwoman.post/streets-2026-12.json",
			layers: new Set(["roads", "pois", "infrastructure"]),
		})
	})

	test("uses configured splitTilesets defaults and lets query params override individual archives", async () => {
		const splitConfig = {
			...TEST_CONFIG,
			basemapTileJSONURL: new URL("https://tiles.mailwoman.post/geography-2026-12.json"),
			splitTilesets: {
				streetsTileJSONURL: new URL("https://tiles.mailwoman.post/streets-2026-12.json"),
				buildingsTileJSONURL: new URL("https://tiles.mailwoman.post/buildings-2026-12.json"),
				natureTileJSONURL: new URL("https://tiles.mailwoman.post/nature-2026-12.json"),
				treesTileJSONURL: new URL("https://tiles.mailwoman.post/trees-2026-12.json"),
				buildings3dTileset: "buildings3d-2026-12",
			},
		} as EarthConfig

		vi.stubGlobal("location", { search: "?buildings=manhattan-buildings" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/geography-2026-12.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "earth" }] }), { status: 200 }))
				}

				if (url === "https://tiles.mailwoman.post/streets-2026-12.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "roads" }] }), { status: 200 }))
				}

				if (url === "https://tiles.mailwoman.post/manhattan-buildings.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "buildings" }] }), { status: 200 }))
				}

				if (url === "https://tiles.mailwoman.post/trees-2026-12.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "trees" }] }), { status: 200 }))
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(splitConfig)

		expect(sources.baseURL).toBe("https://tiles.mailwoman.post/geography-2026-12.json")

		expect(sources.streets).toEqual({
			url: "https://tiles.mailwoman.post/streets-2026-12.json",
			layers: new Set(["roads"]),
		})

		expect(sources.buildings).toEqual({
			url: "https://tiles.mailwoman.post/manhattan-buildings.json",
			layers: new Set(["buildings"]),
		})

		// An absent optional archive falls back without failing the style load.
		expect(sources.nature).toBeNull()

		expect(sources.trees).toEqual({
			url: "https://tiles.mailwoman.post/trees-2026-12.json",
			layers: new Set(["trees"]),
		})
	})

	test("probes ?land-texture= raster TileJSON without requiring vector_layers", async () => {
		vi.stubGlobal("location", { search: "?land-texture=land-texture.v1" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/planet.v4.json") {
					return Promise.resolve(new Response(stringifyJSON({ vector_layers: [{ id: "earth" }] }), { status: 200 }))
				}

				if (url === "https://tiles.mailwoman.post/land-texture.v1.json") {
					return Promise.resolve(
						new Response(
							stringifyJSON({
								tilejson: "3.0.0",
								tiles: ["https://tiles.mailwoman.post/land-texture.v1/{z}/{x}/{y}.webp"],
							}),
							{ status: 200 }
						)
					)
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(TEST_CONFIG)

		expect(sources.landTexture).toBe("https://tiles.mailwoman.post/land-texture.v1.json")
	})

	test("suppresses configured splitTilesets defaults when ?basemap= selects a custom basemap", async () => {
		const splitConfig = {
			...TEST_CONFIG,
			splitTilesets: {
				streetsTileJSONURL: new URL("https://tiles.mailwoman.post/streets-2026-12.json"),
			},
		} as EarthConfig

		vi.stubGlobal("location", { search: "?basemap=tokyo-2026-12" })

		vi.stubGlobal(
			"fetch",
			vi.fn((url: string) => {
				if (url === "https://tiles.mailwoman.post/tokyo-2026-12.json") {
					return Promise.resolve(
						new Response(stringifyJSON({ vector_layers: [{ id: "earth" }, { id: "roads" }] }), { status: 200 })
					)
				}

				return Promise.resolve(new Response("not found", { status: 404 }))
			})
		)

		const sources = await readBasemapSources(splitConfig)

		expect(sources.baseURL).toBe("https://tiles.mailwoman.post/tokyo-2026-12.json")
		expect(sources.streets).toBeNull()
	})

	test("activeBuildings3dTileset honors ?no-3d, ?buildings3d=, and configured defaults", () => {
		const splitConfig = {
			...TEST_CONFIG,
			splitTilesets: { buildings3dTileset: "buildings3d-2026-12" },
		} as EarthConfig

		vi.stubGlobal("location", { search: "" })
		expect(activeBuildings3dTileset(TEST_CONFIG)).toBeNull()
		expect(activeBuildings3dTileset(splitConfig)).toBe("buildings3d-2026-12")

		vi.stubGlobal("location", { search: "?buildings3d=nyc-mwb2" })
		expect(activeBuildings3dTileset(splitConfig)).toBe("nyc-mwb2")

		vi.stubGlobal("location", { search: "?buildings3d=nyc-mwb2&no-3d" })
		expect(activeBuildings3dTileset(splitConfig)).toBeNull()
	})

	test("isPlateauImageryEnabled stays off by default and requires ?plateau without buildings3d or ?no-3d", () => {
		const splitConfig = {
			...TEST_CONFIG,
			splitTilesets: { buildings3dTileset: "buildings3d-2026-12" },
		} as EarthConfig

		vi.stubGlobal("location", { search: "" })
		expect(isPlateauImageryEnabled(TEST_CONFIG)).toBe(false)

		vi.stubGlobal("location", { search: "?plateau" })
		expect(isPlateauImageryEnabled(TEST_CONFIG)).toBe(true)
		expect(isPlateauImageryEnabled(splitConfig)).toBe(false)

		vi.stubGlobal("location", { search: "?plateau&no-3d" })
		expect(isPlateauImageryEnabled(TEST_CONFIG)).toBe(false)
	})
})
