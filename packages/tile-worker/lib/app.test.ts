// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type ExecutionContext as HonoExecutionContext, Hono } from "hono"
import { describe, expect, it } from "vitest"

import { createTileWorkerApp, TILE_WORKER_ROUTES } from "#app"
import type { ResponseCache, TileWorkerHono } from "#caching"

/**
 * A response cache over a Map, standing in for the Workers runtime's cache.
 */
function memoryCache(): ResponseCache & { entries: Map<string, Response> } {
	const entries = new Map<string, Response>()

	return {
		entries,
		match: async (url) => entries.get(url)?.clone() ?? null,
		put: async (url, response) => {
			entries.set(url, response)
		},
	}
}

/**
 * An execution context whose `waitUntil` drops the promise it receives,
 * for `app.request` outside the Workers runtime.
 */
const executionContext: HonoExecutionContext = {
	waitUntil: () => {},
	passThroughOnException: () => {},
	props: {},
}

/**
 * The route table with each handler replaced by one that answers its route's index and parameters.
 */
function routeProbe() {
	const app = new Hono<TileWorkerHono>()

	for (const [index, [path]] of TILE_WORKER_ROUTES.entries()) {
		app.get(path, (c) => c.json({ index, params: c.req.param() }))
	}

	return async (path: string) => {
		const response = await app.request(path)

		return response.status === 200
			? ((await response.json()) as { index: number; params: Record<string, string> })
			: null
	}
}

describe("tile worker routes", () => {
	it("sends each URL shape to the route that served it before the Hono port", async () => {
		const probe = routeProbe()
		const routeOf = async (path: string) => (await probe(path))?.index ?? null

		await expect(routeOf("/db/candidate.db")).resolves.toBeNull()
		await expect(routeOf("/tiger/06/blocks.json")).resolves.toBe(0)
		await expect(routeOf("/tiger/06/blocks/12/655/1582.mvt")).resolves.toBe(1)
		await expect(routeOf("/terrain/terrarium/10/909/403.png")).resolves.toBe(2)
		await expect(routeOf("/planet.v4.json")).resolves.toBe(3)
		await expect(routeOf("/coverage-v5.json")).resolves.toBe(3)
		await expect(routeOf("/planet.v4/15/29103/12905.mvt")).resolves.toBe(4)
		await expect(routeOf("/providers/130317/06/coverage/12/655/1582.mvt")).resolves.toBe(5)
		await expect(routeOf("/providers/130317/06/coverage.json")).resolves.toBe(6)
		await expect(routeOf("/geolocate")).resolves.toBe(7)
		await expect(routeOf("/")).resolves.toBe(8)
		await expect(routeOf("/heartbeat")).resolves.toBe(9)
		await expect(routeOf("/planet.v4/15/29103")).resolves.toBeNull()
		await expect(routeOf("/styles/light.json")).resolves.toBe(12)
		await expect(routeOf("/styles/mailwoman-dark.json")).resolves.toBe(12)
	})

	it("sends a city model file to the 3D Tiles route and refuses other file types", async () => {
		const probe = routeProbe()
		const tileset = "13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod2"

		expect((await probe(`/3dtiles/${tileset}/tileset.json`))?.index).toBe(10)
		expect((await probe(`/3dtiles/${tileset}/data/data0.glb`))?.params).toEqual({ tileset, file: "data/data0.glb" })
		expect(await probe(`/3dtiles/${tileset}/data/data0.b3dm`)).toBeNull()

		// URL parsing resolves `..` before routing, so a parent path still reads a key under `3dtiles/`.
		expect((await probe(`/3dtiles/${tileset}/../other/tileset.json`))?.params).toEqual({
			tileset: "other",
			file: "tileset.json",
		})
	})

	it("sends a landmark model to the landmark route and refuses other names", async () => {
		const probe = routeProbe()

		expect((await probe("/landmarks/eiffel-tower.glb"))?.params).toEqual({ file: "eiffel-tower.glb" })

		expect((await probe("/landmarks/brooklyn-bridge/a1b2c3d4-lod0.glb"))?.params).toEqual({
			file: "brooklyn-bridge/a1b2c3d4-lod0.glb",
		})

		expect(await probe("/landmarks/eiffel-tower.json")).toBeNull()
		expect(await probe("/landmarks/Eiffel_Tower.glb")).toBeNull()
		expect(await probe("/landmarks/models/eiffel-tower.glb")).toBeNull()
		expect(await probe("/landmarks/catalog.json")).not.toBeNull()
	})

	it("sends a content-addressed foliage pack to the foliage route and refuses other names", async () => {
		const probe = routeProbe()

		expect((await probe("/foliage/505f10f7-pack.bin"))?.params).toEqual({ file: "505f10f7-pack.bin" })
		expect(await probe("/foliage/pack.bin")).toBeNull()
		expect(await probe("/foliage/505f10f7-pack.glb")).toBeNull()
		expect(await probe("/foliage/nested/505f10f7-pack.bin")).toBeNull()
	})

	it("captures a dotted tile set name and the tile file whole", async () => {
		const probe = routeProbe()

		expect((await probe("/planet.v4/15/29103/12905.mvt"))?.params).toEqual({
			tileSetName: "planet.v4",
			z: "15",
			x: "29103",
			tile: "12905.mvt",
		})

		expect((await probe("/bridges.v1/14/4824/6161.bin"))?.params).toEqual({
			tileSetName: "bridges.v1",
			z: "14",
			x: "4824",
			tile: "6161.bin",
		})

		expect((await probe("/planet.v4.json"))?.params).toEqual({ tileSet: "planet.v4.json" })
	})
})

describe("createTileWorkerApp", () => {
	it("answers the heartbeat and refuses an unknown path with 404 text", async () => {
		const app = createTileWorkerApp({ cache: memoryCache() })

		const heartbeat = await app.request("/heartbeat", {}, {}, executionContext)

		expect(heartbeat.status).toBe(200)
		await expect(heartbeat.text()).resolves.toBe("OK")

		const missing = await app.request("/nothing/here/at/all/x", {}, {}, executionContext)

		expect(missing.status).toBe(404)
		await expect(missing.text()).resolves.toBe("URL path /nothing/here/at/all/x does not match any known route")
	})

	it("renders a route's ResourceError as its JSON with its status", async () => {
		const app = createTileWorkerApp({ cache: memoryCache() })

		const terrarium = await app.request("/terrain/terrarium/2/9/1.png", {}, {}, executionContext)

		expect(terrarium.status).toBe(400)

		await expect(terrarium.json()).resolves.toMatchObject({
			status: 400,
			message: "Invalid terrarium tile coordinates",
		})

		const geolocation = await app.request("/geolocate", {}, {}, executionContext)

		expect(geolocation.status).toBe(424)
	})

	it("returns 404 for the retired /db/:file route", async () => {
		const app = createTileWorkerApp({ cache: memoryCache() })
		const getResponse = await app.request("/db/candidate.db", {}, {}, executionContext)
		const headResponse = await app.request("/db/candidate.db", { method: "HEAD" }, {}, executionContext)

		expect(getResponse.status).toBe(404)
		expect(headResponse.status).toBe(404)
	})

	it("sets CORS for a Mailwoman site and the map editors, and for no other origin", async () => {
		const app = createTileWorkerApp({ cache: memoryCache() })

		const originHeader = async (origin: string) =>
			(await app.request("/heartbeat", { headers: { origin } }, {}, executionContext)).headers.get(
				"access-control-allow-origin"
			)

		await expect(originHeader("https://earth.mailwoman.post")).resolves.toBe("https://earth.mailwoman.post")
		await expect(originHeader("https://moon.mailwoman.post")).resolves.toBe("https://moon.mailwoman.post")
		await expect(originHeader("https://maplibre.org")).resolves.toBe("https://maplibre.org")
		await expect(originHeader("vscode-webview://abc123")).resolves.toBe("vscode-webview://abc123")
		await expect(originHeader("http://localhost:7781")).resolves.toBe("http://localhost:7781")
		await expect(originHeader("https://example.com")).resolves.toBeNull()

		const preflight = await app.request(
			"/planet.v4.json",
			{
				method: "OPTIONS",
				headers: {
					origin: "https://earth.mailwoman.post",
					"access-control-request-method": "GET",
					"access-control-request-headers": "range",
				},
			},
			{},
			executionContext
		)

		expect(preflight.status).toBe(204)
		expect(preflight.headers.get("access-control-allow-headers")).toContain("Range")
	})

	it("answers a cached URL from the cache, with this request's CORS headers", async () => {
		const cache = memoryCache()

		cache.entries.set("http://localhost/planet.v4.json", new Response('{"cached":true}', { status: 200 }))

		const app = createTileWorkerApp({ cache })

		const response = await app.request(
			"http://localhost/planet.v4.json",
			{ headers: { origin: "https://earth.mailwoman.post" } },
			{},
			executionContext
		)

		await expect(response.json()).resolves.toEqual({ cached: true })
		expect(response.headers.get("access-control-allow-origin")).toBe("https://earth.mailwoman.post")
	})

	it("separates cache keys for Accept: application/vnd.mapbox.tilejson+json and serves /tileMatrixSets", async () => {
		const cache = memoryCache()
		const seenKeys: string[] = []

		const spyCache: ResponseCache = {
			match: async (url) => {
				seenKeys.push(url)

				return cache.match(url)
			},
			put: (url, response) => cache.put(url, response),
		}

		const app = createTileWorkerApp({ cache: spyCache })

		await app.request(
			"https://tiles.mailwoman.post/tileMatrixSets",
			{ headers: { Accept: "application/json" } },
			{},
			executionContext
		)

		const res = await app.request(
			"https://tiles.mailwoman.post/tileMatrixSets",
			{ headers: { Accept: "application/vnd.mapbox.tilejson+json" } },
			{},
			executionContext
		)

		expect(seenKeys).toHaveLength(2)
		expect(seenKeys[0]).not.toBe(seenKeys[1])
		expect(res.status).toBe(200)

		expect(await res.json()).toMatchObject({
			tileMatrixSets: [{ id: "WebMercatorQuad" }],
		})
	})

	it("never caches /geolocate across callers, sets private no-store, and omits missing coordinates", async () => {
		const cache = memoryCache()
		const app = createTileWorkerApp({ cache })

		const reqA = new Request("https://tiles.mailwoman.post/geolocate")

		Object.defineProperty(reqA, "cf", {
			value: { city: "Seattle", country: "US", latitude: "47.6062", longitude: "-122.3321" },
		})

		const reqB = new Request("https://tiles.mailwoman.post/geolocate")

		Object.defineProperty(reqB, "cf", {
			value: { city: "Tokyo", country: "JP", latitude: "35.6762", longitude: "139.6503" },
		})

		const reqMissing = new Request("https://tiles.mailwoman.post/geolocate")

		Object.defineProperty(reqMissing, "cf", {
			value: { country: "XX" },
		})

		const resA = await app.request(reqA, undefined, {}, executionContext)
		const resB = await app.request(reqB, undefined, {}, executionContext)
		const resMissing = await app.request(reqMissing, undefined, {}, executionContext)

		expect(resA.status).toBe(200)
		expect(resB.status).toBe(200)
		expect(resMissing.status).toBe(200)
		expect(resA.headers.get("cache-control")).toBe("private, no-store")
		expect(resB.headers.get("cache-control")).toBe("private, no-store")
		expect(cache.entries.size).toBe(0)

		const bodyA = (await resA.json()) as {
			geometry: { coordinates: [number, number] } | null
			properties: { city?: string }
		}

		const bodyB = (await resB.json()) as {
			geometry: { coordinates: [number, number] } | null
			properties: { city?: string }
		}

		const bodyMissing = (await resMissing.json()) as { geometry: unknown }

		expect(bodyA.properties.city).toBe("Seattle")
		expect(bodyA.geometry?.coordinates).toEqual([-122.3321, 47.6062])
		expect(bodyB.properties.city).toBe("Tokyo")
		expect(bodyB.geometry?.coordinates).toEqual([139.6503, 35.6762])
		expect(bodyMissing.geometry).toBeNull()
	})

	it("honors MAILWOMAN_ALLOWED_ORIGINS on CORS headers when configured", async () => {
		const app = createTileWorkerApp({ cache: memoryCache() })
		const env = { MAILWOMAN_ALLOWED_ORIGINS: "https://customer.example.com" }

		const allowed = await app.request(
			"/heartbeat",
			{ headers: { origin: "https://customer.example.com" } },
			env,
			executionContext
		)

		expect(allowed.status).toBe(200)
		expect(allowed.headers.get("access-control-allow-origin")).toBe("https://customer.example.com")

		const disallowed = await app.request(
			"/heartbeat",
			{ headers: { origin: "https://earth.mailwoman.post" } },
			env,
			executionContext
		)

		expect(disallowed.status).toBe(403)
		expect(disallowed.headers.get("access-control-allow-origin")).toBeNull()
	})
})
