// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AnalyticsEngineDataPoint, AnalyticsEngineDataset } from "@cloudflare/workers-types"
import {
	API_KEY_HEADER,
	REQUEST_TOKEN_HEADER,
	type RequestLimiter,
	signRequestToken,
} from "@mailwoman/api-kit/admission"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { type APIBackend, createAPIWorkerApp } from "#app"
import { REQUEST_LOCATION_WEIGHT } from "#request-bias"

const EARTH = "https://earth.mailwoman.post"

/**
 * A backend that records each request it receives and answers `{ ok: true }`.
 */
function recordingBackend(): APIBackend & { received: Request[] } {
	const received: Request[] = []

	return {
		received,
		fetch: async (request) => {
			received.push(request)

			return Response.json({ ok: true })
		},
	}
}

/**
 * A limiter that admits the first `budget` requests per key.
 */
function countingLimiter(budget: number): RequestLimiter & { keys: string[] } {
	const keys: string[] = []

	return {
		keys,
		limit: async ({ key }) => {
			keys.push(key)

			return { success: keys.filter((seen) => seen === key).length <= budget }
		},
	}
}

function postFrom(origin: string | null, path: string, body: string, headers: Record<string, string> = {}) {
	return {
		path: `http://api.test${path}`,
		init: {
			method: "POST",
			headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...headers },
			body,
		},
	}
}

describe("createAPIWorkerApp", () => {
	it("preserves native status, body, and engine headers while filtering client headers", async () => {
		const received: Request[] = []

		const app = createAPIWorkerApp({
			fetch: async (request) => {
				received.push(request)

				return Response.json(
					{ error: "invalid request body", detail: "address: required" },
					{
						status: 400,
						headers: { Server: "mailwoman/10.7.0", Link: "<https://mailwoman.post/license>; rel=license" },
					}
				)
			},
		})

		const { path, init } = postFrom(
			EARTH,
			"/geocode",
			'{"address":"1600 Pennsylvania Avenue NW, Washington, DC 20500"}',
			{ cookie: "private=value" }
		)

		const response = await app.request(path, init)

		expect(response.status).toBe(400)
		expect(response.headers.get("server")).toBe("mailwoman/10.7.0")
		expect(response.headers.get("link")).toBe("<https://mailwoman.post/license>; rel=license")
		await expect(response.json()).resolves.toEqual({ error: "invalid request body", detail: "address: required" })
		expect(received[0]?.url).toBe("http://engine.internal/geocode")
		expect(received[0]?.headers.get("cookie")).toBeNull()
		await expect(received[0]?.text()).resolves.toBe('{"address":"1600 Pennsylvania Avenue NW, Washington, DC 20500"}')
	})

	it("does not expose backend administration and reports backend failure", async () => {
		const app = createAPIWorkerApp({
			fetch: async () => {
				throw new Error("connection refused")
			},
		})

		const reload = postFrom(EARTH, "/reload", "{}")

		expect((await app.request(reload.path, reload.init)).status).toBe(404)
		expect((await app.request("http://api.test/health")).status).toBe(503)

		const { path, init } = postFrom(EARTH, "/parse", '{"address":"Paris"}')
		const response = await app.request(path, init)

		expect(response.status).toBe(502)
		await expect(response.json()).resolves.toEqual({ error: "backend unavailable" })
	})

	it("replaces the backend's CORS policy with the Worker's origin list", async () => {
		const app = createAPIWorkerApp({
			fetch: async () => Response.json({ ok: true }, { headers: { "Access-Control-Allow-Origin": "*" } }),
		})

		const { path, init } = postFrom(EARTH, "/parse", '{"address":"Berlin"}')

		expect((await app.request(path, init)).headers.get("access-control-allow-origin")).toBe(EARTH)
	})

	it("answers 504 when the backend passes the deadline", async () => {
		const app = createAPIWorkerApp(
			{
				fetch: (request) =>
					new Promise((_, reject) => {
						request.signal.addEventListener("abort", () => reject(request.signal.reason))
					}),
			},
			{ deadlineMs: 10 }
		)

		const { path, init } = postFrom(EARTH, "/geocode", '{"address":"Berlin"}')
		const response = await app.request(path, init)

		expect(response.status).toBe(504)
		await expect(response.json()).resolves.toEqual({ error: "backend timeout" })
	})
})

describe("admission", () => {
	it("refuses a request without an allowed Origin with 403 before the backend sees it", async () => {
		const backend = recordingBackend()
		const app = createAPIWorkerApp(backend)

		for (const origin of [null, "https://example.com"]) {
			const { path, init } = postFrom(origin, "/geocode", '{"address":"Berlin"}')
			const response = await app.request(path, init)

			expect(response.status).toBe(403)
			await expect(response.json()).resolves.toEqual({ error: "origin not allowed" })
		}

		expect(backend.received).toHaveLength(0)
		expect((await app.request("http://api.test/health")).status).toBe(200)
	})

	it("answers a CORS preflight from an allowed origin without spending the budget", async () => {
		const limiter = countingLimiter(1)
		const app = createAPIWorkerApp(recordingBackend(), { limiter })

		const response = await app.request("http://api.test/geocode", {
			method: "OPTIONS",
			headers: { origin: EARTH, "access-control-request-method": "POST" },
		})

		expect(response.status).toBe(204)
		expect(limiter.keys).toHaveLength(0)
	})

	it("answers 429 with Retry-After once a client passes its budget, keyed by CF-Connecting-IP", async () => {
		const backend = recordingBackend()
		const limiter = countingLimiter(2)
		const app = createAPIWorkerApp(backend, { limiter, limitPeriodSeconds: 60 })

		const send = (ip: string) => {
			const { path, init } = postFrom(EARTH, "/geocode", '{"address":"Berlin"}', { "cf-connecting-ip": ip })

			return app.request(path, init)
		}

		expect((await send("203.0.113.7")).status).toBe(200)
		expect((await send("203.0.113.7")).status).toBe(200)

		const refused = await send("203.0.113.7")

		expect(refused.status).toBe(429)
		expect(refused.headers.get("retry-after")).toBe("60")
		expect((await send("198.51.100.4")).status).toBe(200)
		expect(backend.received).toHaveLength(3)
	})
})

describe("request-location bias", () => {
	const location = { lat: 51.5072, lon: -0.1276, weight: REQUEST_LOCATION_WEIGHT }

	it("appends the request's location after the page's own bias points on a geocode request", async () => {
		const backend = recordingBackend()
		const app = createAPIWorkerApp(backend, { requestLocation: () => location })

		const { path, init } = postFrom(
			EARTH,
			"/geocode",
			'{"address":"Springfield","bias":[{"lat":39.8,"lon":-89.65,"weight":1}]}'
		)

		await app.request(path, init)

		expect(tryParsingJSON(await backend.received[0]!.text())).toEqual({
			address: "Springfield",
			bias: [{ lat: 39.8, lon: -89.65, weight: 1 }, location],
		})
	})

	it("leaves a parse request, a body that is not a JSON object, and a request without a location unchanged", async () => {
		const backend = recordingBackend()
		const located = createAPIWorkerApp(backend, { requestLocation: () => location })
		const unlocated = createAPIWorkerApp(backend, { requestLocation: () => null })

		const parse = postFrom(EARTH, "/parse", '{"address":"Springfield"}')
		const malformed = postFrom(EARTH, "/geocode", "not json")
		const plain = postFrom(EARTH, "/geocode", '{"address":"Springfield"}')

		await located.request(parse.path, parse.init)
		await located.request(malformed.path, malformed.init)
		await unlocated.request(plain.path, plain.init)

		await expect(Promise.all(backend.received.map((request) => request.text()))).resolves.toEqual([
			'{"address":"Springfield"}',
			"not json",
			'{"address":"Springfield"}',
		])
	})
})

describe("health receipt forwarding", () => {
	it("relays engine, modelVersion, and dataVersions from the backend /health response", async () => {
		const app = createAPIWorkerApp({
			fetch: async () =>
				Response.json({
					status: "ok",
					uptime_s: 12,
					engine: "worker",
					modelVersion: "v12.2.0",
					dataVersions: { adminGazetteer: "2026-12-01d", osmRelease: "2026-08-03" },
				}),
		})

		const response = await app.request("http://api.test/health")

		expect(response.status).toBe(200)

		await expect(response.json()).resolves.toEqual({
			worker: "ready",
			backend: "ready",
			engine: "worker",
			modelVersion: "v12.2.0",
			dataVersions: { adminGazetteer: "2026-12-01d", osmRelease: "2026-08-03" },
		})
	})
})

describe("signed request token admission", () => {
	const SECRET = "test-signing-secret-32-bytes-long"
	const NOW = 1_700_000_000

	it("admits a valid HMAC token and refuses missing, expired, or wrong-path tokens before spending limiter budget", async () => {
		const backend = recordingBackend()
		const limiter = countingLimiter(5)

		const app = createAPIWorkerApp(backend, {
			limiter,
			requestSigningSecret: SECRET,
			tokenMaxAgeSeconds: 60,
			nowSeconds: () => NOW,
		})

		const missing = postFrom(EARTH, "/geocode", '{"address":"Paris"}')

		expect((await app.request(missing.path, missing.init)).status).toBe(403)
		expect(limiter.keys).toHaveLength(0)

		const expiredToken = await signRequestToken({
			secret: SECRET,
			path: "/geocode",
			timestampSeconds: NOW - 120,
			origin: EARTH,
		})

		const expired = postFrom(EARTH, "/geocode", '{"address":"Paris"}', { [REQUEST_TOKEN_HEADER]: expiredToken })

		expect((await app.request(expired.path, expired.init)).status).toBe(403)
		expect(limiter.keys).toHaveLength(0)

		const wrongPathToken = await signRequestToken({
			secret: SECRET,
			path: "/parse",
			timestampSeconds: NOW,
			origin: EARTH,
		})

		const wrongPath = postFrom(EARTH, "/geocode", '{"address":"Paris"}', {
			[REQUEST_TOKEN_HEADER]: wrongPathToken,
		})

		expect((await app.request(wrongPath.path, wrongPath.init)).status).toBe(403)
		expect(limiter.keys).toHaveLength(0)

		const validToken = await signRequestToken({
			secret: SECRET,
			path: "/geocode",
			timestampSeconds: NOW,
			origin: EARTH,
		})

		const admitted = postFrom(EARTH, "/geocode", '{"address":"Paris"}', { [REQUEST_TOKEN_HEADER]: validToken })

		expect((await app.request(admitted.path, admitted.init)).status).toBe(200)
		expect(limiter.keys).toHaveLength(1)
		expect(backend.received).toHaveLength(1)
	})
})

describe("analytics engine telemetry", () => {
	it("records route, status, resolution_tier, latency, colo, and country via waitUntil without raw address text", async () => {
		const points: AnalyticsEngineDataPoint[] = []
		const pending: Promise<unknown>[] = []

		const analytics: AnalyticsEngineDataset = {
			writeDataPoint: (point) => {
				points.push(point ?? {})
			},
		}

		const app = createAPIWorkerApp(
			{
				fetch: async () => Response.json({ resolution_tier: "street", lat: 51.5, lon: -0.1 }),
			},
			{
				analytics,
				waitUntil: (task) => {
					pending.push(task)
				},
			}
		)

		const request = new Request("http://api.test/geocode", {
			method: "POST",
			headers: { "content-type": "application/json", origin: EARTH },
			body: '{"address":"1600 Pennsylvania Ave NW, Washington, DC 20500"}',
		})

		Object.defineProperty(request, "cf", { value: { colo: "IAD", country: "US" } })

		const response = await app.request(request)

		expect(response.status).toBe(200)
		await Promise.all(pending)

		expect(points).toHaveLength(1)
		expect(points[0]?.blobs).toEqual(["/geocode", "street", "IAD", "US"])
		expect(points[0]?.indexes).toEqual(["/geocode"])
		expect(points[0]?.doubles?.[0]).toBe(200)
		expect(typeof points[0]?.doubles?.[1]).toBe("number")
		expect(stringifyJSON(points[0])).not.toContain("Pennsylvania")
	})
})

describe("reverse route forwarding", () => {
	it("forwards GET /reverse with query string and POST /reverse with JSON body", async () => {
		const seen: Array<{ method: string; url: string; body: string }> = []

		const app = createAPIWorkerApp({
			fetch: async (request) => {
				seen.push({
					method: request.method,
					url: request.url,
					body: request.method === "POST" ? await request.text() : "",
				})

				return Response.json({ lat: 40.7128, lon: -74.006, containment: "polygon", hierarchy: [] })
			},
		})

		const getRes = await app.request("http://api.test/reverse?lat=40.7128&lon=-74.006&layers=admin", {
			method: "GET",
			headers: { origin: EARTH },
		})

		expect(getRes.status).toBe(200)

		expect(seen[0]).toEqual({
			method: "GET",
			url: "http://engine.internal/reverse?lat=40.7128&lon=-74.006&layers=admin",
			body: "",
		})

		const postRes = await app.request("http://api.test/reverse", {
			method: "POST",
			headers: { "content-type": "application/json", origin: EARTH },
			body: '{"lat":40.7128,"lon":-74.006}',
		})

		expect(postRes.status).toBe(200)

		expect(seen[1]).toEqual({
			method: "POST",
			url: "http://engine.internal/reverse",
			body: '{"lat":40.7128,"lon":-74.006}',
		})
	})
})

describe("customer replica mode (custom domain, curl non-browser, API key, stateless discovery)", () => {
	it("answers stateless OGC discovery, admits non-browser curl with API key, and dispatches tiles/items bindings", async () => {
		const backendCalls: string[] = []
		const tilesCalls: string[] = []
		const gazetteerCalls: string[] = []

		const app = createAPIWorkerApp(
			{
				fetch: async (request) => {
					const path = new URL(request.url).pathname

					backendCalls.push(path)

					return Response.json({ ok: true, path })
				},
			},
			{
				allowedOrigins: "https://app.example.com",
				allowNonBrowser: true,
				apiKey: "replica-key",
				profile: "full",
				tileCatalog: [{ id: "planet.v4", title: "Planet vector tiles" }],
				tilesBackend: {
					fetch: async (request) => {
						tilesCalls.push(new URL(request.url).pathname)

						return Response.json({ tilejson: "3.0.0" })
					},
				},
				gazetteerBackend: {
					fetch: async (request) => {
						gazetteerCalls.push(new URL(request.url).pathname)

						return Response.json({ type: "FeatureCollection", features: [] })
					},
				},
			}
		)

		// Stateless discovery answered at the edge without invoking API_BACKEND.
		const landing = await app.request("https://api.example.com/")
		expect(landing.status).toBe(200)
		expect(backendCalls).toEqual([])

		const conformance = await app.request("https://api.example.com/conformance")
		expect(conformance.status).toBe(200)

		const openapi = await app.request("https://api.example.com/openapi.json")
		expect(openapi.status).toBe(200)

		// Non-browser curl without an API key gets 401.
		// With a valid key, it reaches engine-worker.
		expect(
			(
				await app.request("https://api.example.com/parse", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: '{"address":"Paris"}',
				})
			).status
		).toBe(401)

		const parsed = await app.request("https://api.example.com/parse", {
			method: "POST",
			headers: { "content-type": "application/json", [API_KEY_HEADER]: "replica-key" },
			body: '{"address":"Paris"}',
		})

		expect(parsed.status).toBe(200)
		expect(backendCalls).toContain("/parse")

		// Local-dev service bindings dispatch tiles and collection items.
		const tileMeta = await app.request("https://api.example.com/collections/planet.v4/tiles/WebMercatorQuad?f=tilejson")
		expect(tileMeta.status).toBe(200)
		expect(tilesCalls).toEqual(["/collections/planet.v4/tiles/WebMercatorQuad"])

		const items = await app.request("https://api.example.com/collections/places/items")
		expect(items.status).toBe(200)
		expect(gazetteerCalls).toEqual(["/collections/places/items"])
	})

	it("advertises only routes implemented by api-worker and engine-worker in /openapi.json", async () => {
		const backendCalls: string[] = []

		const app = createAPIWorkerApp({
			fetch: async (request) => {
				const url = new URL(request.url)

				backendCalls.push(`${request.method} ${url.pathname}`)

				return Response.json({ ok: true })
			},
		})

		const docRes = await app.request("https://api.example.com/openapi.json")

		expect(docRes.status).toBe(200)

		const doc = (await docRes.json()) as { paths: Record<string, Record<string, unknown>> }

		// Unexposed admin/internal routes must not appear in api-worker's OpenAPI document.
		expect(doc.paths["/reload"]).toBeUndefined()
		expect(doc.paths["/resolve-tree"]).toBeUndefined()
		expect(doc.paths["/metrics"]).toBeUndefined()

		// Advertised compute routes forward to API_BACKEND without returning 404.
		for (const [method, path, body] of [
			["GET", "/parse?address=Paris", undefined],
			["POST", "/parse", '{"address":"Paris"}'],
			["POST", "/parse/batch", '{"addresses":["Paris"]}'],
			["POST", "/geocode", '{"address":"Paris"}'],
			["POST", "/standardize", '{"address":"Paris"}'],
			["POST", "/format", '{"components":{"locality":"Paris"}}'],
			["POST", "/batch", '{"addresses":["Paris"]}'],
			["GET", "/reverse?lat=48.85&lon=2.35", undefined],
			["POST", "/reverse", '{"lat":48.85,"lon":2.35}'],
			["GET", "/search?q=Paris", undefined],
			["GET", "/processes", undefined],
		] as const) {
			const res = await app.request(`https://api.example.com${path}`, {
				method,
				headers: {
					origin: EARTH,
					...(body ? { "content-type": "application/json" } : {}),
				},
				...(body ? { body } : {}),
			})

			expect(res.status, `${method} ${path}`).toBe(200)
		}

		expect(backendCalls.length).toBeGreaterThanOrEqual(11)
	})

	it("serves RFC 9727 api-catalog, TDM reservation, security.txt redirect, and Link header without calling the backend", async () => {
		const backend = recordingBackend()
		const app = createAPIWorkerApp(backend)

		const rootRes = await app.request("https://api.mailwoman.post/")

		expect(rootRes.status).toBe(200)
		expect(rootRes.headers.get("link")).toContain('</.well-known/api-catalog>; rel="api-catalog"')

		const catalogRes = await app.request("https://api.mailwoman.post/.well-known/api-catalog")

		expect(catalogRes.status).toBe(200)

		expect(catalogRes.headers.get("content-type")).toBe(
			'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'
		)

		await expect(catalogRes.json()).resolves.toEqual({
			linkset: [
				{
					anchor: "https://api.mailwoman.post/",
					"service-desc": [{ href: "https://api.mailwoman.post/openapi.json", type: "application/openapi+json" }],
					"service-doc": [
						{ href: "https://mailwoman.post/reference/http", type: "text/html" },
						{ href: "https://mailwoman.post/llms.txt", type: "text/markdown" },
					],
					status: [{ href: "https://api.mailwoman.post/health", type: "application/json" }],
				},
			],
		})

		const tdmRes = await app.request("https://api.mailwoman.post/.well-known/tdmrep.json")

		expect(tdmRes.status).toBe(200)
		await expect(tdmRes.json()).resolves.toEqual([{ location: "/", "tdm-reservation": 1 }])

		const securityRes = await app.request("https://api.mailwoman.post/.well-known/security.txt")

		expect(securityRes.status).toBe(301)
		expect(securityRes.headers.get("location")).toBe("https://mailwoman.post/.well-known/security.txt")
		expect(backend.received).toHaveLength(0)
	})
})
