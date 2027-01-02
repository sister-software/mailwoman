// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The tile Worker's Hono app: PMTiles tiles and TileJSON from R2, basemap styles,
 *   terrarium elevation tiles, 3D city models, landmark models, and geolocation metadata.
 *
 *   Hono matches a regex parameter only when it fills its whole path segment,
 *   so a route whose last segment holds a number and an extension, such as `12905.mvt`,
 *   captures the segment and its handler parses it.
 */

import { checkEdgeAdmission, isOriginAdmitted, REQUEST_TOKEN_HEADER } from "@mailwoman/api-kit/admission"
import { mailwomanCORS } from "@mailwoman/api-kit/cors"
import { renderWorkerError } from "@mailwoman/api-kit/worker-errors"
import { registerTileRoutes } from "@mailwoman/api/tiles/routes"
import type { TileCatalogEntry } from "@mailwoman/api/tiles/source"
import { Hono, type Context, type Handler } from "hono"
import { cors } from "hono/cors"

import { cacheResponse, edgeResponseCache, fromCache, type ResponseCache, type TileWorkerHono } from "#caching"
import { createR2TileArchiveProvider, DEFAULT_R2_TILE_CATALOG } from "#protomaps/R2Source"
import {
	CITY_TILESET_FILE,
	CITY_TILESET_NAME,
	FOLIAGE_PACK_FILE,
	LANDMARK_CATALOG_ROUTE,
	LANDMARK_MODEL_FILE,
	serveCityModelFile,
	serveFoliagePack,
	serveLandmarkCatalog,
	serveLandmarkModel,
} from "#routes/city-models"
import {
	EARTH_RUNTIME_CATALOG_ROUTE,
	EARTH_RUNTIME_LANDMARK_ROUTE,
	EARTH_RUNTIME_MWC1_ROUTE,
	EARTH_RUNTIME_SESSION_ROUTE,
	serveEarthRuntimeCatalog,
	serveEarthRuntimeLandmark,
	serveEarthRuntimeMWC1,
	serveEarthRuntimeSession,
} from "#routes/earth-runtime"
import { serveGeolocation } from "#routes/geolocation"
import { serveHeartbeat, serveHome } from "#routes/healthcheck"
import { serveBasemapStyle, STYLE_FILE } from "#routes/style"
import { serveTerrariumTile } from "#routes/terrain"
import { serveTile, serveTileMetadata, tileSetOfMetadataFile } from "#routes/tile"

/**
 * Options for {@link createTileWorkerApp}.
 */
export interface TileWorkerAppOptions {
	/**
	 * The response cache the routes read and fill.
	 *
	 * @defaultValue the Workers runtime's edge cache
	 */
	cache?: ResponseCache
}

/**
 * The request headers a preflight to the tile Worker admits.
 */
const ALLOWED_REQUEST_HEADERS = [
	"Accept-Ranges",
	"If-Match",
	"If-Modified-Since",
	"If-None-Match",
	"Range",
	"Server",
	"x-goog-meta-frames",
	"X-Mailwoman-Request",
	"X-Mailwoman-Response",
	REQUEST_TOKEN_HEADER,
	"X-Requested-With",
]

/**
 * The scheme of a VS Code webview.
 * A webview previews a map style against these tiles.
 */
const VSCODE_WEBVIEW_PROTOCOL = "vscode-webview:"

/**
 * The MapLibre style editor's origin.
 * The editor loads these tiles into its preview.
 */
const MAPLIBRE_ORIGIN = "https://maplibre.org"

/**
 * Origins the tile Worker answers beyond the Mailwoman sites.
 */
function isTileClientOrigin(origin: string): boolean {
	return origin === MAPLIBRE_ORIGIN || origin.startsWith(VSCODE_WEBVIEW_PROTOCOL)
}

const SEGMENT = {
	tileSetName: "[a-zA-Z0-9_.\\-]+",
	tigerTileSetName: "[a-zA-Z0-9_\\-]+",
	providerTileSetName: "[a-z0-9_\\-]+",
	digits: "\\d+",
	tileFile: "\\d+\\.[a-z0-9]+",
} as const

/**
 * The z/x/tile path suffix every tile route shares.
 */
const TILE_SUFFIX = `/:z{${SEGMENT.digits}}/:x{${SEGMENT.digits}}/:tile{${SEGMENT.tileFile}}`

function tigerTileSetName(c: Context<TileWorkerHono>): string {
	return `tiger/${c.req.param("stateCode")}/${c.req.param("tileSetName")}`
}

function providerTileSetName(c: Context<TileWorkerHono>): string {
	return `providers/${c.req.param("providerID")}/${c.req.param("stateCode")}/${c.req.param("tileSetName")}`
}

/**
 * The path of one file of a converted city tileset.
 */
const CITY_MODEL_ROUTE = `/3dtiles/:tileset{${CITY_TILESET_NAME}}/:file{${CITY_TILESET_FILE}}`

/**
 * The path of one converted landmark model.
 */
const LANDMARK_MODEL_ROUTE = `/landmarks/:file{${LANDMARK_MODEL_FILE}}`

/**
 * The path of one content-addressed `MWF1` foliage pack.
 */
const FOLIAGE_PACK_ROUTE = `/foliage/:file{${FOLIAGE_PACK_FILE}}`

/**
 * Routes that bypass the response cache.
 *
 * A city model file, landmark model, or foliage pack goes out gzipped with `encodeBody: "manual"`.
 * The cache hands such a body back as unencoded bytes.
 *
 * The edge then compresses those bytes again.
 * A cached copy therefore reached the browser as gzip inside brotli.
 *
 * `/geolocate` answers per-caller IP location from `request.cf` and must never enter the shared cache.
 */
const UNCACHED_ROUTES = new Set([
	CITY_MODEL_ROUTE,
	LANDMARK_CATALOG_ROUTE,
	LANDMARK_MODEL_ROUTE,
	FOLIAGE_PACK_ROUTE,
	"/geolocate",
	EARTH_RUNTIME_CATALOG_ROUTE,
	EARTH_RUNTIME_LANDMARK_ROUTE,
	EARTH_RUNTIME_MWC1_ROUTE,
])

/**
 * The tile Worker's routes in match order, as path and handler.
 *
 * The Worker evaluates these route matchers in this order.
 * Their paths are disjoint, so reordering them leaves each matching request with the same handler.
 *
 * A new path that overlaps an earlier one needs a test that pins which route wins.
 */
export const TILE_WORKER_ROUTES: ReadonlyArray<readonly [path: string, handler: Handler<TileWorkerHono>]> = [
	[
		`/tiger/:stateCode{${SEGMENT.digits}}/:tileSet{${SEGMENT.tigerTileSetName}\\.json}`,
		(c) =>
			serveTileMetadata(c, `tiger/${c.req.param("stateCode")}/${tileSetOfMetadataFile(c.req.param("tileSet") ?? "")}`),
	],
	[
		`/tiger/:stateCode{${SEGMENT.digits}}/:tileSetName{${SEGMENT.tigerTileSetName}}${TILE_SUFFIX}`,
		(c) => serveTile(c, tigerTileSetName(c)),
	],
	[`/terrain/terrarium/:z{${SEGMENT.digits}}/:x{${SEGMENT.digits}}/:tile{${SEGMENT.digits}\\.png}`, serveTerrariumTile],
	[
		`/:tileSet{${SEGMENT.tileSetName}\\.json}`,
		(c) => serveTileMetadata(c, tileSetOfMetadataFile(c.req.param("tileSet") ?? "")),
	],
	[`/:tileSetName{${SEGMENT.tileSetName}}${TILE_SUFFIX}`, (c) => serveTile(c, c.req.param("tileSetName") ?? "")],
	[
		`/providers/:providerID{${SEGMENT.digits}}/:stateCode{${SEGMENT.digits}}/:tileSetName{${SEGMENT.providerTileSetName}}${TILE_SUFFIX}`,
		(c) => serveTile(c, providerTileSetName(c)),
	],
	[
		`/providers/:providerID{${SEGMENT.digits}}/:stateCode{${SEGMENT.digits}}/:tileSet{${SEGMENT.providerTileSetName}\\.json}`,
		(c) =>
			serveTileMetadata(
				c,
				`providers/${c.req.param("providerID")}/${c.req.param("stateCode")}/${tileSetOfMetadataFile(c.req.param("tileSet") ?? "")}`
			),
	],
	["/geolocate", serveGeolocation],
	["/", serveHome],
	["/heartbeat", serveHeartbeat],
	[CITY_MODEL_ROUTE, serveCityModelFile],
	[LANDMARK_MODEL_ROUTE, serveLandmarkModel],
	[`/styles/:style{${STYLE_FILE}}`, serveBasemapStyle],
	[EARTH_RUNTIME_CATALOG_ROUTE, serveEarthRuntimeCatalog],
	[EARTH_RUNTIME_LANDMARK_ROUTE, serveEarthRuntimeLandmark],
	[EARTH_RUNTIME_MWC1_ROUTE, serveEarthRuntimeMWC1],
	[FOLIAGE_PACK_ROUTE, serveFoliagePack],
	[LANDMARK_CATALOG_ROUTE, serveLandmarkCatalog],
]

function catalogForEnv(rawCatalog: string | undefined): readonly TileCatalogEntry[] {
	if (!rawCatalog?.trim()) return DEFAULT_R2_TILE_CATALOG

	const ids = rawCatalog
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0)

	if (!ids.length) return DEFAULT_R2_TILE_CATALOG

	return ids.map((id) => ({ id, title: id, archiveName: id }))
}

const CACHEABLE_OGC_TILE_STATUSES: ReadonlySet<number> = new Set([200, 204])

async function serveOGCTilesRequest(c: Context<TileWorkerHono>): Promise<Response> {
	const ogcApp = new Hono()

	const provider = createR2TileArchiveProvider(
		c.env.MAILWOMAN_TILES_BUCKET,
		c.env.PMTILES_PATH,
		catalogForEnv(c.env.MAILWOMAN_TILES_CATALOG)
	)

	registerTileRoutes(ogcApp, {
		provider,
		...(c.env.MAILWOMAN_TILES_ORIGIN ? { baseURL: c.env.MAILWOMAN_TILES_ORIGIN } : {}),
	})

	const response = await ogcApp.fetch(c.req.raw)

	if (CACHEABLE_OGC_TILE_STATUSES.has(response.status)) {
		cacheResponse(c, response)
	}

	return response
}

const OGC_TILE_ROUTES = [
	"/tileMatrixSets",
	"/tileMatrixSets/:tileMatrixSetId",
	"/tiles",
	"/collections/:collectionId/tiles",
	"/collections/:collectionId/tiles/:tileMatrixSetId",
	"/collections/:collectionId/tiles/:tileMatrixSetId/:tileMatrix/:tileRow/:tileCol",
] as const

/**
 * Create the tile Worker's Hono app.
 *
 * Every route answers GET and HEAD.
 * The CORS middleware answers a preflight, and every route reads the response cache before its handler runs.
 */
export function createTileWorkerApp(options: TileWorkerAppOptions = {}): Hono<TileWorkerHono> {
	const cache = options.cache ?? edgeResponseCache()
	const app = new Hono<TileWorkerHono>()

	const defaultCORS = mailwomanCORS({
		allowMethods: ["GET", "HEAD", "OPTIONS"],
		allowHeaders: ALLOWED_REQUEST_HEADERS,
		exposeHeaders: ["*"],
		alsoAllow: isTileClientOrigin,
	})

	app.use(async (c, next) => {
		if (c.req.path.startsWith("/earth-runtime/")) {
			const runtimeCORS = cors({
				origin: (origin) =>
					origin && isOriginAdmitted(origin, c.env?.MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS ?? null) ? origin : "",
				allowMethods: ["GET", "HEAD", "POST", "OPTIONS"],
				allowHeaders: [REQUEST_TOKEN_HEADER, "Accept", "Content-Type", "If-None-Match", "Range"],
				exposeHeaders: ["Content-Length", "Content-Range", "Etag", "X-Mailwoman-Distribution"],
			})

			return runtimeCORS(c, next)
		}

		const configuredOrigins = c.env?.MAILWOMAN_ALLOWED_ORIGINS

		if (configuredOrigins != null) {
			const configuredCORS = cors({
				origin: (origin) => (origin && isOriginAdmitted(origin, configuredOrigins) ? origin : ""),
				allowMethods: ["GET", "HEAD", "OPTIONS"],
				allowHeaders: ALLOWED_REQUEST_HEADERS,
				exposeHeaders: ["*"],
			})

			return configuredCORS(c, next)
		}

		return defaultCORS(c, next)
	})

	app.use(async (c, next) => {
		const env = c.env

		const hasAdmissionConfig =
			env?.MAILWOMAN_ALLOWED_ORIGINS != null ||
			env?.MAILWOMAN_API_KEY != null ||
			env?.MAILWOMAN_ALLOW_NON_BROWSER === "false" ||
			env?.LIMITER != null

		if (hasAdmissionConfig) {
			const rejected = await checkEdgeAdmission(c.req.raw, {
				...(env.MAILWOMAN_ALLOWED_ORIGINS != null
					? { allowedOrigins: env.MAILWOMAN_ALLOWED_ORIGINS }
					: { allowedOrigins: "*" }),
				allowNonBrowser: env.MAILWOMAN_ALLOW_NON_BROWSER !== "false",
				...(env.MAILWOMAN_API_KEY ? { apiKey: env.MAILWOMAN_API_KEY } : {}),
				...(env.LIMITER ? { limiter: env.LIMITER } : {}),
			})

			if (rejected) return rejected
		}

		c.set("cache", cache)
		await next()
	})

	for (const path of OGC_TILE_ROUTES) {
		app.on(["GET", "HEAD"], path, fromCache, serveOGCTilesRequest)
	}

	for (const [path, handler] of TILE_WORKER_ROUTES) {
		if (UNCACHED_ROUTES.has(path)) {
			app.on(["GET", "HEAD"], path, handler)
		} else {
			app.on(["GET", "HEAD"], path, fromCache, handler)
		}
	}

	// Session issuance for first-party Earth runtime delivery stays strictly uncached and POST-only.
	app.on(["POST"], EARTH_RUNTIME_SESSION_ROUTE, serveEarthRuntimeSession)

	app.notFound((c) => new Response(`URL path ${c.req.path} does not match any known route`, { status: 404 }))
	app.onError((error) => renderWorkerError(error))

	return app
}
