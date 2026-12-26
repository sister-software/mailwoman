// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The public Hono entry point around a private native API service.
 *
 *   The Worker admits a request, forwards the native parse and geocode routes to the backend
 *   with a deadline, and relays the backend's status, body and engine headers unchanged.
 */

import type { AnalyticsEngineDataset } from "@cloudflare/workers-types"
import { mailwomanCORS } from "@mailwoman/api-kit/cors"
import { jsonError } from "@mailwoman/api-kit/worker-errors"
import type { GeocodeBiasPoint } from "@mailwoman/api/operations/geocode/address"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { Hono } from "hono"

import { admitRequest, REQUEST_TOKEN_HEADER, type RequestLimiter } from "#admission"
import { MAX_REQUEST_BODY_BYTES, readBoundedBody } from "#body"
import { requestLocationOf, withRequestLocationBias } from "#request-bias"

/**
 * A private service that answers the native Mailwoman API routes.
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
	 * Without one, requests are unlimited.
	 */
	limiter?: RequestLimiter
	/**
	 * The budget's window in seconds, sent as `Retry-After` on a 429.
	 * It matches the binding's `period`.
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
	 * latency, Cloudflare colo, and country without ever logging raw address text.
	 */
	analytics?: AnalyticsEngineDataset
	/**
	 * Schedules asynchronous telemetry writes off the critical response path (Cloudflare `ctx.waitUntil`).
	 */
	waitUntil?: (promise: Promise<unknown>) => void
	/**
	 * Optional HMAC-SHA256 secret enforcing `x-mailwoman-token` signatures on `/parse` and `/geocode`.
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
}

const BACKEND_ORIGIN = "http://engine.internal"
const DEFAULT_DEADLINE_MS = 10_000
const DEFAULT_LIMIT_PERIOD_SECONDS = 60

/**
 * The request headers the Worker forwards to the backend.
 * Every other header, such as a cookie, stays at the Worker.
 */
const FORWARDED_HEADERS = ["accept", "content-type", "x-request-id"] as const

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

/**
 * Copy a backend response with mutable headers and without the backend's CORS policy.
 *
 * `mailwoman serve` answers every origin.
 * The Worker's CORS middleware sets the public policy on the copy.
 */
function relayResponse(response: Response): Response {
	const relayed = new Response(response.body, response)

	// Iterate the source headers, because deleting from the headers being iterated skips entries.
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
 * Create the public Hono entry point around a private native API service.
 */
export function createAPIWorkerApp(backend: APIBackend, options: APIWorkerOptions = {}): Hono {
	const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS
	const app = new Hono()

	app.use(
		mailwomanCORS({
			allowMethods: ["GET", "POST", "OPTIONS"],
			allowHeaders: ["content-type", "accept", "x-request-id", REQUEST_TOKEN_HEADER],
			exposeHeaders: ["server", "link", "x-data-attribution", "x-osm-release"],
		})
	)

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

	const admission = admitRequest({
		...(options.limiter ? { limiter: options.limiter } : {}),
		limitPeriodSeconds: options.limitPeriodSeconds ?? DEFAULT_LIMIT_PERIOD_SECONDS,
		...(options.requestSigningSecret ? { requestSigningSecret: options.requestSigningSecret } : {}),
		...(options.tokenMaxAgeSeconds != null ? { tokenMaxAgeSeconds: options.tokenMaxAgeSeconds } : {}),
		...(options.nowSeconds ? { nowSeconds: options.nowSeconds } : {}),
	})

	app.use("/parse", admission)
	app.use("/geocode", admission)
	app.use("/reverse", admission)

	async function forward(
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
			const response = await backend.fetch(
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

	app.post("/parse", (c) => forward(c.req.raw, "/parse"))
	app.post("/geocode", (c) => forward(c.req.raw, "/geocode", requestLocation(c.req.raw)))
	app.get("/reverse", (c) => forward(c.req.raw, "/reverse", null, "GET"))
	app.post("/reverse", (c) => forward(c.req.raw, "/reverse"))

	return app
}
