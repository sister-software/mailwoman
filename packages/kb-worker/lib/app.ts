// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Hono HTTP application for the Mailwoman knowledge-base search Worker (`kb.mailwoman.post`).
 *
 * Serves `GET /health` and `GET /v1/search?q=<query>&locale=<locale>&limit=<limit>`
 * with public CORS headers, per-IP rate limiting, and Workers edge caching.
 */

import type { RateLimit } from "@cloudflare/workers-types"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { SearchResponse } from "@mailwoman/react/search/types"
import { Hono } from "hono"
import { cors } from "hono/cors"

import { isSupportedKBLocale, KBIndexAbsentError, type KBLocale, SUPPORTED_KB_LOCALES } from "#r2/cache"
import { DEFAULT_LIMIT, MAX_LIMIT } from "#search"

/**
 * Maximum query string length accepted by `/v1/search`.
 */
export const MAX_QUERY_LENGTH = 256

const DEFAULT_LIMIT_PERIOD_SECONDS = 60
const SEARCH_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=3600"
const UNIDENTIFIED_CLIENT = "unidentified"

/**
 * Backend contract executing one knowledge-base search or checking index availability.
 */
export interface KBSearchBackend {
	search(locale: KBLocale, query: string, limit: number): Promise<SearchResponse>
	hasDefaultIndex(): Promise<boolean>
}

/**
 * Minimal edge-cache surface needed by `/v1/search`, satisfied by Cloudflare's `caches.default`.
 */
export interface KBEdgeCache {
	match(request: Request): Promise<Response | undefined>
	put(request: Request, response: Response): Promise<void>
}

/**
 * Optional runtime configuration for {@link createKBWorkerApp}.
 */
export interface KBWorkerAppOptions {
	limiter?: RateLimit
	limitPeriodSeconds?: number
	edgeCache?: KBEdgeCache | null
	waitUntil?: (promise: Promise<unknown>) => void
}

function parseLimit(raw: string | undefined): number | null {
	if (raw == null || raw === "") return DEFAULT_LIMIT

	if (!/^\d+$/.test(raw)) return null

	const parsed = Number.parseInt(raw, 10)

	return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_LIMIT ? parsed : null
}

function buildCanonicalCacheRequest(requestURL: string, locale: KBLocale, query: string, limit: number): Request {
	const url = new URL(requestURL)

	url.search = ""
	url.searchParams.set("locale", locale)
	url.searchParams.set("q", query)
	url.searchParams.set("limit", String(limit))

	return new Request(url.toString(), { method: "GET" })
}

/**
 * Creates the Hono application for `kb.mailwoman.post`.
 */
export function createKBWorkerApp(backend: KBSearchBackend, options: KBWorkerAppOptions = {}): Hono {
	const app = new Hono()
	const limitPeriodSeconds = options.limitPeriodSeconds ?? DEFAULT_LIMIT_PERIOD_SECONDS

	app.use(
		"*",
		cors({
			origin: "*",
			allowMethods: ["GET", "HEAD", "OPTIONS"],
			allowHeaders: ["Accept", "Content-Type"],
			exposeHeaders: ["X-KB-Locale", "X-KB-Cache"],
			maxAge: 86_400,
		})
	)

	app.get("/health", async (c) => {
		let indexReady: boolean

		try {
			indexReady = await backend.hasDefaultIndex()
		} catch {
			indexReady = false
		}

		c.header("Cache-Control", "no-store")

		return c.json({
			worker: "ready",
			index: indexReady ? "ready" : "pending",
			locales: SUPPORTED_KB_LOCALES,
		})
	})

	app.get("/v1/search", async (c) => {
		if (options.limiter) {
			const clientIP = c.req.header("cf-connecting-ip")?.trim() || UNIDENTIFIED_CLIENT
			const { success } = await options.limiter.limit({ key: clientIP })

			if (!success) {
				c.header("Retry-After", String(limitPeriodSeconds))

				return c.json({ error: "rate limited" }, 429)
			}
		}

		const rawQuery = c.req.query("q") ?? ""
		const trimmedQuery = rawQuery.trim()

		if (trimmedQuery.length > MAX_QUERY_LENGTH) {
			return c.json({ error: `q must be at most ${MAX_QUERY_LENGTH} characters` }, 400)
		}

		const rawLocale = c.req.query("locale")?.trim() || "en"

		if (!isSupportedKBLocale(rawLocale)) {
			return c.json({ error: `unsupported locale: ${rawLocale}` }, 400)
		}

		const limit = parseLimit(c.req.query("limit"))

		if (limit === null) {
			return c.json({ error: `limit must be an integer between 1 and ${MAX_LIMIT}` }, 400)
		}

		if (!trimmedQuery) {
			c.header("Cache-Control", SEARCH_CACHE_CONTROL)
			c.header("X-KB-Locale", rawLocale)
			c.header("X-KB-Cache", "bypass")

			return c.json<SearchResponse>({ query: rawQuery, corrected: null, hits: [] })
		}

		const edgeCache = options.edgeCache ?? null
		const cacheRequest = edgeCache ? buildCanonicalCacheRequest(c.req.url, rawLocale, trimmedQuery, limit) : null

		if (edgeCache && cacheRequest) {
			const cached = await edgeCache.match(cacheRequest)

			if (cached) {
				const hit = new Response(cached.body, cached)

				hit.headers.set("X-KB-Cache", "hit")

				return hit
			}
		}

		try {
			const payload = await backend.search(rawLocale, trimmedQuery, limit)

			const response = new Response(stringifyJSON(payload), {
				status: 200,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": SEARCH_CACHE_CONTROL,
					"X-KB-Locale": rawLocale,
					"X-KB-Cache": "miss",
				},
			})

			if (edgeCache && cacheRequest) {
				const putPromise = edgeCache.put(cacheRequest, response.clone())

				if (options.waitUntil) {
					options.waitUntil(putPromise)
				} else {
					await putPromise
				}
			}

			return response
		} catch (error) {
			if (error instanceof KBIndexAbsentError) {
				c.header("Cache-Control", "no-store")
				c.header("X-KB-Locale", rawLocale)

				return c.json({ error: error.message }, 503)
			}

			throw error
		}
	})

	app.notFound((c) => c.json({ error: "not found" }, 404))

	return app
}
