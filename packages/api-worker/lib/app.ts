// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The public Hono entry point around private Mailwoman services.
 *
 *   Serves stateless OGC discovery, conformance, OpenAPI, collections, DGGS, health,
 *   and readiness directly at the edge, dispatches compute routes to `API_BACKEND`,
 *   and optionally dispatches tiles and items routes to service bindings in local dev.
 */

import type { AnalyticsEngineDataset } from "@cloudflare/workers-types"
import {
	API_KEY_HEADER,
	createEdgeAdmissionMiddleware,
	isOriginAdmitted,
	REQUEST_TOKEN_HEADER,
	type RequestLimiter,
} from "@mailwoman/api-kit/admission"
import { mailwomanCORS } from "@mailwoman/api-kit/cors"
import { jsonError } from "@mailwoman/api-kit/worker-errors"
import { createMailwomanAPI } from "@mailwoman/api/app"
import { type APICapability, type APIProfile, resolveCapabilities } from "@mailwoman/api/capabilities"
import { OGCCollectionID } from "@mailwoman/api/ogc/collections"
import type { GeocodeBiasPoint } from "@mailwoman/api/operations/geocode/address"
import type { TileCatalogEntry } from "@mailwoman/api/tiles/source"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { Hono } from "hono"
import { cors } from "hono/cors"

import { MAX_REQUEST_BODY_BYTES, readBoundedBody } from "#body"
import { requestLocationOf, withRequestLocationBias } from "#request-bias"

/**
 * A private service that answers Mailwoman API routes.
 */
export interface APIBackend {
	fetch(request: Request): Promise<Response>
}

/**
 * Options for {@link createAPIWorkerApp}.
 */
export interface APIWorkerOptions {
	/**
	 * How long a backend request may take before the Worker answers 504.
	 *
	 * @defaultValue 10 seconds
	 */
	deadlineMs?: number
	/**
	 * The per-client request budget, such as the Worker's `LIMITER` binding.
	 */
	limiter?: RequestLimiter
	/**
	 * The budget's window in seconds, sent as `Retry-After` on a 429.
	 *
	 * @defaultValue 60 seconds
	 */
	limitPeriodSeconds?: number
	/**
	 * Reads a request's approximate location for the geocode bias, or null when it has none.
	 *
	 * @defaultValue Cloudflare's `request.cf` coordinates
	 */
	requestLocation?: (request: Request) => GeocodeBiasPoint | null
	/**
	 * Optional Workers Analytics Engine dataset recording route, status, resolution tier,
	 * latency, Cloudflare colo, and country without logging raw address text.
	 */
	analytics?: AnalyticsEngineDataset
	/**
	 * Schedules asynchronous telemetry writes off the critical response path (Cloudflare `ctx.waitUntil`).
	 */
	waitUntil?: (promise: Promise<unknown>) => void
	/**
	 * Optional HMAC-SHA256 secret enforcing `x-mailwoman-token` signatures.
	 */
	requestSigningSecret?: string
	/**
	 * Maximum accepted age or skew for signed request tokens, in seconds.
	 */
	tokenMaxAgeSeconds?: number
	/**
	 * Clock override returning current Unix time in seconds, for deterministic token tests.
	 */
	nowSeconds?: () => number
	/**
	 * Allowed browser origins (`MAILWOMAN_ALLOWED_ORIGINS`), or omitted for Mailwoman site defaults.
	 */
	allowedOrigins?: string | readonly string[] | null
	/**
	 * Admit requests without an `Origin` header (`MAILWOMAN_ALLOW_NON_BROWSER`),
	 * such as `curl` and server SDKs.
	 *
	 * @defaultValue `false`
	 */
	allowNonBrowser?: boolean
	/**
	 * Optional static API key (`MAILWOMAN_API_KEY`) verified on admitted routes.
	 */
	apiKey?: string | null
	/**
	 * Explicit capabilities or preset profile advertised on `/openapi.json`, `/conformance`, and `/ready`.
	 */
	capabilities?: Iterable<APICapability> | null
	profile?: APIProfile | null
	/**
	 * Declarative tileset catalog advertised on stateless OGC discovery routes.
	 */
	tileCatalog?: readonly TileCatalogEntry[]
	/**
	 * Optional tile Worker service binding for single-entrypoint `wrangler dev` dispatch.
	 */
	tilesBackend?: APIBackend
	/**
	 * Optional gazetteer Worker service binding for single-entrypoint `wrangler dev`
	 * `/collections/{id}/items` dispatch.
	 */
	gazetteerBackend?: APIBackend
}

const CANONICAL_SECURITY_TXT_URL = "https://mailwoman.post/.well-known/security.txt"
const API_CATALOG_CONTENT_TYPE = 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'
const API_CATALOG_LINK_HEADER = '</.well-known/api-catalog>; rel="api-catalog"'
const API_TDM_RESERVATION = [{ location: "/", "tdm-reservation": 1 }] as const

const BACKEND_ORIGIN = "http://engine.internal"
const DEFAULT_DEADLINE_MS = 10_000
const DEFAULT_LIMIT_PERIOD_SECONDS = 60

const FORWARDED_HEADERS = ["accept", "content-type", "x-request-id"] as const

const ALLOWED_CORS_HEADERS = [
	"content-type",
	"accept",
	"x-request-id",
	REQUEST_TOKEN_HEADER,
	API_KEY_HEADER,
	"authorization",
]

const EXPOSED_CORS_HEADERS = [
	"server",
	"link",
	"x-data-attribution",
	"x-data-license",
	"x-data-vintage",
	"x-osm-release",
]

/**
 * A backend that forwards to an HTTP origin, such as a `mailwoman serve` host.
 */
export function createOriginBackend(origin: URL): APIBackend {
	return {
		fetch(request) {
			const { pathname, search } = new URL(request.url)

			return fetch(new Request(new URL(`${pathname}${search}`, origin), request))
		},
	}
}

function relayResponse(response: Response): Response {
	const relayed = new Response(response.body, response)

	for (const name of response.headers.keys()) {
		if (name.startsWith("access-control-")) {
			relayed.headers.delete(name)
		}
	}

	return relayed
}

function isTimeout(error: unknown): boolean {
	return error instanceof DOMException && error.name === "TimeoutError"
}

interface RequestCFMetadata {
	colo?: unknown
	country?: unknown
}

function readRequestCF(request: Request): { colo: string; country: string } {
	const cf = (request as { cf?: RequestCFMetadata }).cf

	return {
		colo: typeof cf?.colo === "string" ? cf.colo : "",
		country: typeof cf?.country === "string" ? cf.country : "",
	}
}

function recordAnalytics(
	analytics: AnalyticsEngineDataset,
	waitUntil: ((promise: Promise<unknown>) => void) | undefined,
	input: {
		route: string
		request: Request
		response: Response
		latencyMs: number
	}
): void {
	const { colo, country } = readRequestCF(input.request)
	const status = input.response.status
	const latencyMs = Math.max(0, Math.round(input.latencyMs))
	const cloned = input.route === "/geocode" && input.response.ok ? input.response.clone() : null

	const task = (async () => {
		let resolutionTier = ""

		if (cloned) {
			try {
				const parsed = tryParsingJSON<{ resolution_tier?: unknown }>(await cloned.text())

				if (typeof parsed?.resolution_tier === "string") {
					resolutionTier = parsed.resolution_tier
				}
			} catch {
				// Non-JSON or unreadable bodies leave resolutionTier empty without affecting the response.
			}
		}

		try {
			analytics.writeDataPoint({
				blobs: [input.route, resolutionTier, colo, country],
				doubles: [status, latencyMs],
				indexes: [input.route],
			})
		} catch {
			// Telemetry failures never affect API responses.
		}
	})()

	if (waitUntil) {
		waitUntil(task)
	} else {
		void task
	}
}

/**
 * Creates a stateless discovery Hono app serving `/`, `/conformance`, `/api`, `/openapi.json`,
 * `/collections`, `/collections/:id`, and `/dggs/*` without invoking the engine isolate.
 */
function createDiscoveryApp(options: APIWorkerOptions) {
	const capabilities = resolveCapabilities({
		capabilities: options.capabilities,
		profile: options.profile,
	})

	const tileCatalog = options.tileCatalog ?? []

	return createMailwomanAPI(
		{},
		{
			cors: false,
			enableReload: false,
			enableResolveTree: false,
			enableMetrics: false,
			processes: capabilities === null || capabilities.has("processes"),
			docInfo: {
				title: "Mailwoman API",
				version: "1.0.0",
				description: "Postal-address parsing, geocoding, reverse geocoding, and OGC API.",
			},
			ogc: {
				engine: {
					collections: [{ id: OGCCollectionID.Places, regions: null }],
					search: async () => [],
				},
			},
			...(capabilities ? { capabilities } : {}),
			...(tileCatalog.length
				? {
						tiles: {
							provider: {
								listCatalog: () => tileCatalog,
								openArchive: async () => null,
							},
						},
					}
				: {}),
		}
	)
}

/**
 * Create the public Hono entry point around a private native API service.
 */
export function createAPIWorkerApp(backend: APIBackend, options: APIWorkerOptions = {}): Hono {
	const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS
	const app = new Hono()
	const discoveryApp = createDiscoveryApp(options)

	if (options.allowedOrigins != null) {
		app.use(
			cors({
				origin: (origin) => (origin && isOriginAdmitted(origin, options.allowedOrigins) ? origin : ""),
				allowMethods: ["GET", "POST", "OPTIONS"],
				allowHeaders: ALLOWED_CORS_HEADERS,
				exposeHeaders: EXPOSED_CORS_HEADERS,
			})
		)
	} else {
		app.use(
			mailwomanCORS({
				allowMethods: ["GET", "POST", "OPTIONS"],
				allowHeaders: ALLOWED_CORS_HEADERS,
				exposeHeaders: EXPOSED_CORS_HEADERS,
			})
		)
	}

	app.get("/health", async (c) => {
		try {
			const response = await backend.fetch(
				new Request(`${BACKEND_ORIGIN}/health`, { signal: AbortSignal.timeout(deadlineMs) })
			)

			const receipt = response.ok ? tryParsingJSON<Record<string, unknown>>(await response.text()) : null

			const extra =
				receipt && typeof receipt === "object" && !Array.isArray(receipt)
					? {
							...(receipt["engine"] != null ? { engine: receipt["engine"] } : {}),
							...(receipt["modelVersion"] != null ? { modelVersion: receipt["modelVersion"] } : {}),
							...(receipt["dataVersions"] != null ? { dataVersions: receipt["dataVersions"] } : {}),
						}
					: {}

			return c.json(
				{ worker: "ready", backend: response.ok ? "ready" : "unavailable", ...extra },
				response.ok ? 200 : 503
			)
		} catch {
			return c.json({ worker: "ready", backend: "unavailable" }, 503)
		}
	})

	app.get("/ready", async (c) => {
		try {
			const response = await backend.fetch(
				new Request(`${BACKEND_ORIGIN}/ready`, { signal: AbortSignal.timeout(deadlineMs) })
			)

			return relayResponse(response)
		} catch {
			return c.json({ status: "degraded", capabilities: {} }, 503)
		}
	})

	const admission = createEdgeAdmissionMiddleware({
		...(options.limiter ? { limiter: options.limiter } : {}),
		limitPeriodSeconds: options.limitPeriodSeconds ?? DEFAULT_LIMIT_PERIOD_SECONDS,
		...(options.requestSigningSecret ? { requestSigningSecret: options.requestSigningSecret } : {}),
		...(options.tokenMaxAgeSeconds != null ? { tokenMaxAgeSeconds: options.tokenMaxAgeSeconds } : {}),
		...(options.nowSeconds ? { nowSeconds: options.nowSeconds } : {}),
		...(options.allowedOrigins !== undefined ? { allowedOrigins: options.allowedOrigins } : {}),
		allowNonBrowser: options.allowNonBrowser ?? false,
		...(options.apiKey ? { apiKey: options.apiKey } : {}),
	})

	const admittedPaths = [
		"/parse",
		"/parse/*",
		"/geocode",
		"/standardize",
		"/format",
		"/batch",
		"/reverse",
		"/search",
		"/processes",
		"/processes/*",
	]

	for (const routePattern of admittedPaths) {
		app.use(routePattern, admission)
	}

	async function forwardTo(
		targetBackend: APIBackend,
		request: Request,
		path: string,
		location: GeocodeBiasPoint | null = null,
		method: "GET" | "POST" = "POST"
	): Promise<Response> {
		const startedAt = performance.now()

		const finalize = (response: Response): Response => {
			if (options.analytics) {
				recordAnalytics(options.analytics, options.waitUntil, {
					route: path,
					request,
					response,
					latencyMs: performance.now() - startedAt,
				})
			}

			return response
		}

		const headers = new Headers()

		for (const name of FORWARDED_HEADERS) {
			const value = request.headers.get(name)

			if (value != null) {
				headers.set(name, value)
			}
		}

		let body: ArrayBuffer | Uint8Array | undefined

		if (method === "POST") {
			const read = await readBoundedBody(request, MAX_REQUEST_BODY_BYTES)

			if (!read) return finalize(jsonError(413, "request body too large"))

			body = location ? withRequestLocationBias(read, location) : read
		}

		const { search } = new URL(request.url)
		const targetURL = method === "GET" ? `${BACKEND_ORIGIN}${path}${search}` : `${BACKEND_ORIGIN}${path}`

		try {
			const response = await targetBackend.fetch(
				new Request(targetURL, {
					method,
					headers,
					...(body ? { body } : {}),
					signal: AbortSignal.timeout(deadlineMs),
				})
			)

			return finalize(relayResponse(response))
		} catch (error) {
			if (isTimeout(error)) return finalize(jsonError(504, "backend timeout"))

			return finalize(jsonError(502, "backend unavailable"))
		}
	}

	const requestLocation = options.requestLocation ?? requestLocationOf

	// Compute routes forwarded to `engine-worker` (`API_BACKEND`).
	app.get("/parse", (c) => forwardTo(backend, c.req.raw, "/parse", null, "GET"))
	app.post("/parse", (c) => forwardTo(backend, c.req.raw, "/parse"))
	app.post("/parse/batch", (c) => forwardTo(backend, c.req.raw, "/parse/batch"))
	app.post("/geocode", (c) => forwardTo(backend, c.req.raw, "/geocode", requestLocation(c.req.raw)))
	app.post("/standardize", (c) => forwardTo(backend, c.req.raw, "/standardize"))
	app.post("/format", (c) => forwardTo(backend, c.req.raw, "/format"))
	app.post("/batch", (c) => forwardTo(backend, c.req.raw, "/batch"))
	app.get("/reverse", (c) => forwardTo(backend, c.req.raw, "/reverse", null, "GET"))
	app.post("/reverse", (c) => forwardTo(backend, c.req.raw, "/reverse"))
	app.get("/search", (c) => forwardTo(backend, c.req.raw, "/search", null, "GET"))
	app.get("/processes", (c) => forwardTo(backend, c.req.raw, "/processes", null, "GET"))
	app.get("/processes/*", (c) => forwardTo(backend, c.req.raw, c.req.path, null, "GET"))
	app.post("/processes/*", (c) => forwardTo(backend, c.req.raw, c.req.path))

	// Optional local-dev service-binding dispatch for tiles and items when zone routes aren't active.
	if (options.tilesBackend) {
		const tilesBackend = options.tilesBackend

		app.get("/collections/:collectionId/tiles/*", (c) => forwardTo(tilesBackend, c.req.raw, c.req.path, null, "GET"))
		app.get("/tileMatrixSets", (c) => forwardTo(tilesBackend, c.req.raw, c.req.path, null, "GET"))
		app.get("/tileMatrixSets/*", (c) => forwardTo(tilesBackend, c.req.raw, c.req.path, null, "GET"))
		app.get("/styles/*", (c) => forwardTo(tilesBackend, c.req.raw, c.req.path, null, "GET"))
	}

	if (options.gazetteerBackend) {
		const gazetteerBackend = options.gazetteerBackend

		app.get("/collections/:collectionId/items", (c) => forwardTo(gazetteerBackend, c.req.raw, c.req.path, null, "GET"))

		app.get("/collections/:collectionId/items/*", (c) =>
			forwardTo(gazetteerBackend, c.req.raw, c.req.path, null, "GET")
		)
	}

	// Stateless OGC discovery and pure-math DGGS routes answered directly at the edge.
	const forwardToDiscovery = (request: Request) => discoveryApp.fetch(request)

	app.get("/.well-known/security.txt", (c) => c.redirect(CANONICAL_SECURITY_TXT_URL, 301))

	app.get("/.well-known/tdmrep.json", () =>
		Response.json(API_TDM_RESERVATION, {
			headers: { "Cache-Control": "public, max-age=3600" },
		})
	)

	app.get("/.well-known/api-catalog", (c) => {
		const origin = new URL(c.req.url).origin

		const catalog = {
			linkset: [
				{
					anchor: `${origin}/`,
					"service-desc": [
						{
							href: `${origin}/openapi.json`,
							type: "application/openapi+json",
						},
					],
					"service-doc": [
						{
							href: "https://mailwoman.post/reference/http",
							type: "text/html",
						},
						{
							href: "https://mailwoman.post/llms.txt",
							type: "text/markdown",
						},
					],
					status: [
						{
							href: `${origin}/health`,
							type: "application/json",
						},
					],
				},
			],
		}

		return new Response(stringifyJSON(catalog), {
			status: 200,
			headers: {
				"Content-Type": API_CATALOG_CONTENT_TYPE,
				"Cache-Control": "public, max-age=3600",
			},
		})
	})

	app.get("/", async (c) => {
		const response = await forwardToDiscovery(c.req.raw)
		const withCatalogLink = new Response(response.body, response)

		withCatalogLink.headers.append("Link", API_CATALOG_LINK_HEADER)

		return withCatalogLink
	})

	app.get("/conformance", (c) => forwardToDiscovery(c.req.raw))
	app.get("/api", (c) => forwardToDiscovery(c.req.raw))
	app.get("/openapi.json", (c) => forwardToDiscovery(c.req.raw))
	app.get("/collections", (c) => forwardToDiscovery(c.req.raw))
	app.get("/collections/:collectionId", (c) => forwardToDiscovery(c.req.raw))
	app.get("/dggs/*", (c) => forwardToDiscovery(c.req.raw))

	return app
}
