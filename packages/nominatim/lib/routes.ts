// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Route definitions and handlers for the Nominatim-compatible surface.
 *
 *   The OpenAPI document is emitted from these definitions with no handwritten spec.
 *   Handlers parse params from the `legacyQuery` express-shaped view.
 *   The zod query schemas drive only the emitted document.
 */

import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi"
import { asString, errorContent, legacyQuery, withEngineStamp } from "@mailwoman/api-kit"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"

import type {
	NominatimEngine,
	NominatimFormat,
	NominatimLookupParams,
	NominatimReverseParams,
	NominatimSearchParams,
	NominatimStatus,
} from "#engine"
import { formatNominatimSchemaOrg, toFeatureCollection } from "#format"
import {
	ErrorSchema,
	lookupQueryParams,
	NominatimLookupResponseSchema,
	NominatimReverseResponseSchema,
	NominatimSearchResponseSchema,
	NominatimStatusSchema,
	reverseQueryParams,
	searchQueryParams,
} from "#schema"

/**
 * Southern limit of latitude in WGS-84 degrees.
 */
const MIN_LATITUDE = -90

/**
 * Northern limit of latitude in WGS-84 degrees.
 */
const MAX_LATITUDE = 90

/**
 * Western limit of longitude in WGS-84 degrees.
 */
const MIN_LONGITUDE = -180

/**
 * Eastern limit of longitude in WGS-84 degrees.
 */
const MAX_LONGITUDE = 180

const DEFAULT_LIMIT = 10

const MAX_LIMIT = 50

function parseNominatimLimit(raw: unknown): { ok: true; value: number } | { ok: false; message: string } {
	if (raw == null || raw === "") {
		return { ok: true, value: DEFAULT_LIMIT }
	}

	const n = Number(raw)

	if (!Number.isFinite(n)) {
		return { ok: true, value: DEFAULT_LIMIT }
	}

	if (n < 0) {
		return { ok: false, message: "limit must be a non-negative integer" }
	}

	return { ok: true, value: Math.min(MAX_LIMIT, Math.floor(n)) }
}

function parseFormat(raw: unknown): NominatimFormat {
	return raw === "geojson" || raw === "json" || raw === "jsonld" ? raw : "jsonv2"
}

function parseBool(raw: unknown): boolean {
	return raw === "1" || raw === "true"
}

/**
 * A friendly html landing page for `GET /`.
 *
 * Nominatim itself has no root page, just `/status`, so there's no wire interface to match.
 * A browser visitor who pastes the bare host gets a one-glance orientation with
 * clickable example queries rather than Express's `Cannot GET /` 404.
 *
 * Relative example URLs resolve against whatever host and port serve this.
 */
const ROOT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>@mailwoman/nominatim</title>
<style>
:root { color-scheme: light dark }
body { font: 16px/1.6 system-ui, -apple-system, sans-serif; max-width: 42rem; margin: 3rem auto; padding: 0 1.25rem }
h1 { font-size: 1.3rem; margin: 0 0 .5rem }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace }
ul { padding-left: 1.2rem }
li { margin: .4rem 0 }
a { color: light-dark(#2563eb, #93c5fd) }
.q { font-family: ui-monospace, SFMono-Regular, Menlo, monospace }
footer { margin-top: 2rem; font-size: .9rem; opacity: .8 }
</style>
</head>
<body>
<h1>@mailwoman/nominatim</h1>
<p>A Nominatim-compatible geocoding API — the same <code>/search</code>, <code>/reverse</code>, <code>/lookup</code>, and <code>/status</code> interface, served from a SQLite gazetteer instead of a PostgreSQL/PostGIS import.</p>
<p>Try a query:</p>
<ul>
<li><a class="q" href="/search?q=berlin&amp;format=jsonv2&amp;limit=3">/search?q=berlin&amp;format=jsonv2&amp;limit=3</a></li>
<li><a class="q" href="/search?q=1600+pennsylvania+ave+washington+dc&amp;addressdetails=1">/search?q=1600+pennsylvania+ave+washington+dc&amp;addressdetails=1</a></li>
<li><a class="q" href="/reverse?lat=52.52&amp;lon=13.405">/reverse?lat=52.52&amp;lon=13.405</a></li>
</ul>
<footer><a href="https://mailwoman.post/product">What Mailwoman is</a> &middot; <a href="https://mailwoman.post/demo">Live demo</a></footer>
</body>
</html>
`

const searchResponses = {
	200: {
		description: "A jsonv2 result array (or a geojson FeatureCollection / jsonld Place[] per `format`).",
		content: { "application/json": { schema: NominatimSearchResponseSchema } },
	},
	400: errorContent("Malformed query parameter.", ErrorSchema),
	500: errorContent("An unexpected engine fault. A clean JSON error, never a stack trace.", ErrorSchema),
	501: errorContent("The backing engine method is not wired for this deployment.", ErrorSchema),
}

const reverseResponses = {
	200: {
		description: "A single jsonv2 result (or `null`; a geojson FeatureCollection / jsonld Place per `format`).",
		content: { "application/json": { schema: NominatimReverseResponseSchema } },
	},
	400: errorContent("Missing or out-of-range `lat`/`lon`.", ErrorSchema),
	500: errorContent("An unexpected engine fault. A clean JSON error, never a stack trace.", ErrorSchema),
	501: errorContent("The backing engine method is not wired for this deployment.", ErrorSchema),
}

const lookupResponses = {
	200: {
		description: "A jsonv2 result array (or a geojson FeatureCollection when format=geojson).",
		content: { "application/json": { schema: NominatimLookupResponseSchema } },
	},
	500: errorContent("An unexpected engine fault. A clean JSON error, never a stack trace.", ErrorSchema),
	501: errorContent("The backing engine method is not wired for this deployment.", ErrorSchema),
}

const statusResponses = {
	200: {
		description:
			'Engine health, plus the provenance of the artifacts this deployment opened. Absent `engine.status` answers `{status: 0, message: "OK"}` — never 501. `data_updated` and the native `mailwoman` block appear only when the engine supplies them.',
		content: { "application/json": { schema: NominatimStatusSchema } },
	},
	500: errorContent("An unexpected engine fault. A clean JSON error, never a stack trace.", ErrorSchema),
}

const rootRoute = createRoute({
	method: "get",
	path: "/",
	operationId: "getRoot",
	summary: "Landing page",
	tags: ["meta"],
	responses: { 200: { description: "HTML landing page.", content: { "text/html": { schema: z.string() } } } },
})

const searchRoute = createRoute({
	method: "get",
	path: "/search",
	operationId: "search",
	summary: "Forward geocoding (free-text or structured)",
	tags: ["geocoding"],
	request: { query: searchQueryParams },
	responses: searchResponses,
})

const reverseRoute = createRoute({
	method: "get",
	path: "/reverse",
	operationId: "reverse",
	summary: "Reverse geocoding",
	tags: ["geocoding"],
	request: { query: reverseQueryParams },
	responses: reverseResponses,
})

const lookupRoute = createRoute({
	method: "get",
	path: "/lookup",
	operationId: "lookup",
	summary: "Look up places by OSM id (optional engine method; returns 501 unless wired)",
	tags: ["geocoding"],
	request: { query: lookupQueryParams },
	responses: lookupResponses,
})

const statusRoute = createRoute({
	method: "get",
	path: "/status",
	operationId: "status",
	summary: "Engine health",
	tags: ["meta"],
	responses: statusResponses,
})

/**
 * Register the Nominatim-compatible routes against an injected engine.
 */
export function registerNominatimRoutes(app: OpenAPIHono, engine: NominatimEngine, stamp?: EngineStamp): void {
	app.openapi(rootRoute, (c) => c.html(ROOT_HTML))

	app.openapi(searchRoute, async (c) => {
		if (!engine.search) return c.json({ error: "this engine does not implement search" }, 501)
		const q = legacyQuery(c)

		const limitParsed = parseNominatimLimit(q["limit"])

		if (!limitParsed.ok) {
			return c.json({ error: limitParsed.message }, 400)
		}

		const rawCountryCodes = asString(q["countrycodes"])
			?.split(",")
			.map((code) => code.trim())
			.filter((code) => code.length > 0)

		const params: NominatimSearchParams = {
			q: asString(q["q"]),
			street: asString(q["street"]),
			city: asString(q["city"]),
			county: asString(q["county"]),
			state: asString(q["state"]),
			country: asString(q["country"]),
			postalcode: asString(q["postalcode"]),
			countrycodes: rawCountryCodes?.length ? rawCountryCodes : undefined,
			limit: limitParsed.value,
			bounded: parseBool(q["bounded"]),
			// jsonld projects the address breakdown into a PostalAddress, so it needs the details block.
			addressdetails: parseBool(q["addressdetails"]) || q["format"] === "jsonld",
			format: parseFormat(q["format"]),
			acceptLanguage: asString(q["accept-language"]),
		}

		const results = await engine.search(params)

		if (params.format === "geojson") {
			return c.json(withEngineStamp(toFeatureCollection(results), stamp), 200)
		} else if (params.format === "jsonld") {
			return c.json(results.map(formatNominatimSchemaOrg), 200)
		}

		// jsonv2 answers a bare array by protocol, so each result includes the stamp.
		return c.json(
			results.map((result) => withEngineStamp(result, stamp)),
			200
		)
	})

	app.openapi(reverseRoute, async (c) => {
		if (!engine.reverse) return c.json({ error: "this engine does not implement reverse" }, 501)
		const q = legacyQuery(c)
		const lat = Number(q["lat"])
		const lon = Number(q["lon"])

		if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
			return c.json({ error: "lat and lon are required" }, 400)
		}

		if (lat < MIN_LATITUDE || lat > MAX_LATITUDE || lon < MIN_LONGITUDE || lon > MAX_LONGITUDE) {
			return c.json({ error: "lat must be in [-90, 90] and lon in [-180, 180]" }, 400)
		}

		const params: NominatimReverseParams = {
			lat,
			lon,
			zoom: q["zoom"] ? Number(q["zoom"]) : null,
			// jsonld projects the address breakdown into a PostalAddress, so it needs the details block.
			addressdetails: parseBool(q["addressdetails"]) || q["format"] === "jsonld",
			format: parseFormat(q["format"]),
			acceptLanguage: asString(q["accept-language"]),
		}

		const result = await engine.reverse(params)

		if (params.format === "geojson") {
			return c.json(withEngineStamp(toFeatureCollection(result ? [result] : []), stamp), 200)
		} else if (params.format === "jsonld") {
			return c.json(result ? formatNominatimSchemaOrg(result) : null, 200)
		}

		return c.json(result ? withEngineStamp(result, stamp) : result, 200)
	})

	app.openapi(lookupRoute, async (c) => {
		if (!engine.lookup) return c.json({ error: "this engine does not implement lookup" }, 501)
		const q = legacyQuery(c)

		const params: NominatimLookupParams = {
			osmIDs: asString(q["osm_ids"])?.split(",") ?? [],
			addressdetails: parseBool(q["addressdetails"]),
			format: parseFormat(q["format"]),
		}

		const results = await engine.lookup(params)

		// No jsonld branch here, a legacy quirk of the express handler preserved verbatim,
		// so `format=jsonld` on `/lookup` falls through to the raw jsonv2 results
		// while `/search` and `/reverse` project.
		return c.json(
			params.format === "geojson"
				? withEngineStamp(toFeatureCollection(results), stamp)
				: results.map((result) => withEngineStamp(result, stamp)),
			200
		)
	})

	app.openapi(statusRoute, async (c) => {
		if (!engine.status) return c.json({ status: 0, message: "OK" } satisfies NominatimStatus, 200)

		return c.json(await engine.status(), 200)
	})
}
