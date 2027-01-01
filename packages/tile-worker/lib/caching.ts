// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The tile Worker's response cache uses Cloudflare's per-colo cache, keyed by request URL.
 *
 *   The app checks the cache before each route handler runs.
 *   Routes that serve immutable content store their responses in the cache.
 */

import type { RequestLimiter } from "@mailwoman/api-kit/admission"
import { TILEJSON_MEDIA_TYPE } from "@mailwoman/api/tiles/tms"
import type { Context, MiddlewareHandler } from "hono"

/**
 * The cache name.
 * A new name starts every colo with an empty cache.
 */
const CACHE_NAME = "2026-26-15-00-00-00"

/**
 * A store that holds responses keyed by URL.
 */
export interface ResponseCache {
	match(url: string): Promise<Response | null>
	put(url: string, response: Response): Promise<void>
}

/**
 * The Workers runtime's cache under {@link CACHE_NAME}.
 */
export function edgeResponseCache(): ResponseCache {
	return {
		async match(url) {
			const cache = await caches.open(CACHE_NAME)

			return (await cache.match(url)) ?? null
		},
		async put(url, response) {
			const cache = await caches.open(CACHE_NAME)

			await cache.put(url, response)
		},
	}
}

/**
 * The Hono environment the tile Worker's routes share.
 */
export interface TileWorkerHono {
	Bindings: TileWorkerEnv
	Variables: { cache: ResponseCache }
}

/**
 * Environment bindings of the tile Worker.
 */
export interface TileWorkerEnv {
	MAILWOMAN_TILES_BUCKET: R2Bucket
	PMTILES_PATH: string
	/**
	 * Public tiles origin override for customer replicas (defaults to `https://tiles.mailwoman.post`).
	 */
	MAILWOMAN_TILES_ORIGIN?: string
	/**
	 * Optional comma-separated list of tileset ids exposed by OGC API - Tiles.
	 */
	MAILWOMAN_TILES_CATALOG?: string
	/**
	 * Optional comma-separated allowed browser origins (`*` or explicit origins) enforced on tile routes.
	 */
	MAILWOMAN_ALLOWED_ORIGINS?: string
	/**
	 * Set `"false"` to refuse non-browser tile requests lacking an `Origin` header.
	 */
	MAILWOMAN_ALLOW_NON_BROWSER?: string
	/**
	 * Optional static API key verified on public tile routes.
	 */
	MAILWOMAN_API_KEY?: string
	/**
	 * Optional per-IP rate limiter (`[[ratelimits]]`).
	 */
	LIMITER?: RequestLimiter
	/**
	 * Separate restricted R2 bucket for first-party `service-runtime` Earth landmark catalogs and meshes.
	 * Never falls back to `MAILWOMAN_TILES_BUCKET`.
	 */
	MAILWOMAN_EARTH_RUNTIME_BUCKET?: R2Bucket
	/**
	 * Shared HMAC-SHA256 secret verifying short-lived `x-mailwoman-token` headers on `/earth-runtime/v1/*`.
	 */
	MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET?: string
	/**
	 * Optional comma-separated allowed Earth origins for `/earth-runtime/v1/*`.
	 * Defaults strictly to Mailwoman site origins when omitted.
	 */
	MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS?: string
	/**
	 * Optional maximum token age in seconds for `/earth-runtime/v1/*` (defaults to `300`).
	 */
	MAILWOMAN_EARTH_RUNTIME_TOKEN_MAX_AGE_SECONDS?: string
	/**
	 * Optional comma-separated kill-switch list of withdrawn landmark IDs taking
	 * immediate priority over any catalog.
	 */
	MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS?: string
}

/**
 * Derive a cache key that separates `Accept: application/vnd.mapbox.tilejson+json` from
 * default OGC JSON responses so edge caches never poison negotiated representations.
 */
function tileCacheKey(request: Request): string {
	const accept = request.headers.get("accept")?.toLowerCase() ?? ""

	if (!accept.includes(TILEJSON_MEDIA_TYPE)) {
		return request.url
	}

	const url = new URL(request.url)

	if (!url.searchParams.has("f")) {
		url.searchParams.set("__accept", "tilejson")
	}

	return url.toString()
}

/**
 * Answers a request from the cache when it holds the URL, before the route's handler runs.
 *
 * The cached response is copied so the CORS middleware can set this request's headers on it.
 */
export const fromCache: MiddlewareHandler<TileWorkerHono> = async (c, next) => {
	const cached = await c.var.cache.match(tileCacheKey(c.req.raw))

	if (cached) return new Response(cached.body, cached)

	await next()
}

/**
 * Stores a copy of `response` under the request's negotiated cache key once answered.
 */
export function cacheResponse(c: Context<TileWorkerHono>, response: Response): void {
	c.executionCtx.waitUntil(c.var.cache.put(tileCacheKey(c.req.raw), response.clone()))
}
