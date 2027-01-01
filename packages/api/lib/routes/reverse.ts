// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `GET /reverse` and `POST /reverse` route registration with optional nearest-POI attribution,
 * OpenStreetMap rate limiting, policy checks, and codex display rendering.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"
import { withEngineStamp } from "@mailwoman/api-kit/engine-stamp"
import { toHonoRoute } from "@mailwoman/api-kit/hono-operation"
import { recordOSMEvent, recordTimed } from "@mailwoman/api-kit/metrics"
import {
	attachOSMAttributionHeaders,
	OPENSTREETMAP_ATTRIBUTION,
	OSM_QUOTA_REMAINING_HEADER,
	OSM_RATE_LIMIT_REMAINING_HEADER,
	type OSMRateLimiter,
} from "@mailwoman/api-kit/osm"
import { formatAddress } from "@mailwoman/codex/address/format"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import { parseDataPolicy, refusesShareAlike } from "@mailwoman/license/refusals"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import type { Context } from "hono"

import type { MailwomanAPIEngine, ReverseInit } from "#engine"
import { MAX_REVERSE_LAYERS, MAX_REVERSE_LIMIT, MAX_REVERSE_RADIUS_M } from "#input-limits"
import {
	type EngineReverseResponse,
	ReverseGeocodeOperation,
	type ReversePlace,
	type ReverseResponse,
} from "#operations/reverse/point"
import { ReverseGeocodeQueryOperation } from "#operations/reverse/query"

const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180

const REVERSE_UNAVAILABLE_DETAIL =
	"/reverse requires an admin database with place_bbox (admin-global-priority.db or MAILWOMAN_WOF_ADMIN_DB)"

/**
 * Options for {@link registerReverseRoutes}.
 */
export interface RegisterReverseRoutesOptions {
	stamp?: EngineStamp
	dataPolicy?: string | null
	osmRateLimiter: OSMRateLimiter | null
	clientKeyOf: (c: Context) => string
}

function parseFiniteCoordinate(raw: string | undefined): number | null {
	if (raw == null || !raw.trim()) return null

	const parsed = Number(raw)

	return Number.isFinite(parsed) ? parsed : null
}

function parseQueryLayers(raw: string | undefined): string[] | undefined {
	if (!raw) return undefined

	const layers = raw
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0)

	return layers.length ? layers : undefined
}

function parseQueryLimit(raw: string | undefined): { ok: true; value?: number } | { ok: false } {
	if (raw == null || raw === "") return { ok: true }

	if (!/^\d+$/.test(raw)) return { ok: false }

	const parsed = Number.parseInt(raw, 10)

	if (parsed < 1 || parsed > MAX_REVERSE_LIMIT) return { ok: false }

	return { ok: true, value: parsed }
}

function parseQueryRadius(raw: string | undefined): { ok: true; value?: number } | { ok: false } {
	if (raw == null || raw === "") return { ok: true }

	const parsed = Number(raw)

	if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_REVERSE_RADIUS_M) {
		return { ok: false }
	}

	return { ok: true, value: parsed }
}

function requestsPOILayer(layers?: readonly string[]): boolean {
	return Boolean(layers?.some((layer) => layer.toLowerCase() === "poi"))
}

/**
 * Formats an administrative hierarchy as a single display line via `@mailwoman/codex`.
 */
function formatReverseHierarchy(hierarchy: readonly ReversePlace[]): string | null {
	if (!hierarchy.length) return null

	const dict: ComponentDict = {}
	let countryCode = ""

	for (const place of hierarchy) {
		if (!countryCode && place.country) {
			countryCode = place.country.toUpperCase()
		}

		if ((place.placetype === "locality" || place.placetype === "localadmin") && !dict.locality) {
			dict.locality = place.name
		} else if (place.placetype === "county" && !dict.district) {
			dict.district = place.name
		} else if (place.placetype === "region" && !dict.region) {
			dict.region = place.name
		} else if (place.placetype === "country" && !dict.country) {
			dict.country = place.name
		}
	}

	if (!Object.keys(dict).length) {
		return hierarchy[0]?.name ?? null
	}

	const rendered = formatAddress(dict, countryCode, { singleLine: true }).trim()

	return rendered || hierarchy[0]?.name || null
}

function finalizeReverseResponse(raw: EngineReverseResponse, includeOSM: boolean): ReverseResponse {
	const { osmUsed: _osmUsed, osmRelease: _osmRelease, ...publicBody } = raw

	const formatted =
		publicBody.formatted !== undefined ? publicBody.formatted : formatReverseHierarchy(publicBody.hierarchy)

	return {
		...publicBody,
		...(formatted != null ? { formatted } : {}),
		...(includeOSM ? { attribution: OPENSTREETMAP_ATTRIBUTION } : {}),
	}
}

/**
 * Registers `GET /reverse` and `POST /reverse` on `app`.
 */
export function registerReverseRoutes(
	app: OpenAPIHono,
	engine: MailwomanAPIEngine,
	options: RegisterReverseRoutesOptions
): void {
	const { stamp, dataPolicy, osmRateLimiter, clientKeyOf } = options

	const executeReverse = async (c: Context, lat: number, lon: number, init: ReverseInit) => {
		if (requestsPOILayer(init.layers) && dataPolicy != null && refusesShareAlike(parseDataPolicy(dataPolicy))) {
			return c.json(
				{
					error: "osm_policy_refused",
					detail:
						"MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0); OpenStreetMap POI reverse lookups are disabled.",
				},
				403
			)
		}

		if (!engine.reverse) {
			return c.json({ error: "reverse geocoder not available", detail: REVERSE_UNAVAILABLE_DETAIL }, 503)
		}

		const t0 = performance.now()

		try {
			const response = await engine.reverse(lat, lon, init)
			const usesOSM = Boolean(response.osmUsed)

			if (usesOSM) {
				if (osmRateLimiter) {
					const decision = osmRateLimiter.consume(clientKeyOf(c))

					c.header(OSM_RATE_LIMIT_REMAINING_HEADER, String(decision.windowRemaining))
					c.header(OSM_QUOTA_REMAINING_HEADER, String(decision.dayRemaining))

					if (!decision.allowed) {
						recordTimed(performance.now() - t0, "osm_rate_limited")
						recordOSMEvent(decision.reason === "daily_quota" ? "quota_exceeded" : "rate_limited")
						c.header("Retry-After", String(decision.retryAfterSeconds))

						const errorCode = decision.reason === "daily_quota" ? "osm daily quota exceeded" : "osm rate limit exceeded"

						const detail =
							decision.reason === "daily_quota"
								? "per-key daily quota for OpenStreetMap-sourced results exceeded; bulk users can build a local database with @mailwoman/osm"
								: "per-key rate limit for OpenStreetMap-sourced results exceeded; retry after the Retry-After interval"

						return c.json({ error: errorCode, detail }, 429)
					}
				}

				attachOSMAttributionHeaders(c, response.osmRelease ?? null)
				recordOSMEvent("served")
			}

			recordTimed(performance.now() - t0, "reverse")

			const publicBody = finalizeReverseResponse(response, usesOSM)

			return c.json(withEngineStamp(publicBody, stamp), 200)
		} catch (error) {
			recordTimed(performance.now() - t0, "error")
			throw error
		}
	}

	app.openapi(toHonoRoute(ReverseGeocodeQueryOperation), async (c) => {
		const query = c.req.valid("query")
		const lat = parseFiniteCoordinate(query.lat)
		const lon = parseFiniteCoordinate(query.lon)

		if (lat === null || lon === null) {
			return c.json({ error: "lat and lon are required", detail: "lat and lon must be finite WGS-84 numbers" }, 400)
		}

		if (lat < MIN_LATITUDE || lat > MAX_LATITUDE || lon < MIN_LONGITUDE || lon > MAX_LONGITUDE) {
			return c.json({ error: "lat must be in [-90, 90] and lon in [-180, 180]", detail: null }, 400)
		}

		const layers = parseQueryLayers(query.layers)

		if (layers && layers.length > MAX_REVERSE_LAYERS) {
			return c.json(
				{ error: "too many layers", detail: `layers may contain at most ${MAX_REVERSE_LAYERS} entries` },
				400
			)
		}

		const parsedLimit = parseQueryLimit(query.limit)

		if (!parsedLimit.ok) {
			return c.json(
				{ error: "invalid limit", detail: `limit must be an integer between 1 and ${MAX_REVERSE_LIMIT}` },
				400
			)
		}

		const parsedRadius = parseQueryRadius(query.radius)

		if (!parsedRadius.ok) {
			return c.json(
				{ error: "invalid radius", detail: `radius must be a positive number up to ${MAX_REVERSE_RADIUS_M} meters` },
				400
			)
		}

		const init: ReverseInit = {
			...(layers ? { layers } : {}),
			...(parsedLimit.value != null ? { limit: parsedLimit.value } : {}),
			...(parsedRadius.value != null ? { radius: parsedRadius.value } : {}),
		}

		return executeReverse(c, lat, lon, init)
	})

	app.openapi(toHonoRoute(ReverseGeocodeOperation), async (c) => {
		const { lat, lon, layers, limit, radius } = c.req.valid("json")

		const init: ReverseInit = {
			...(layers?.length ? { layers } : {}),
			...(limit != null ? { limit } : {}),
			...(radius != null ? { radius } : {}),
		}

		return executeReverse(c, lat, lon, init)
	})
}
