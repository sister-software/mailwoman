// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The Mailwoman HTTP Hono app with parse, geocode, batch, reverse, resolve, format, and OGC routes.
 */

import { OpenAPIHono } from "@hono/zod-openapi"
import { engineHeaders } from "@mailwoman/api-kit/engine-stamp"
import { errorResponse } from "@mailwoman/api-kit/error"
import { attachOpenAPIDocs, type OpenAPIDocInfo } from "@mailwoman/api-kit/openapi/emit"
import type { OSMProtectionOptions } from "@mailwoman/api-kit/osm"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"

import { type APICapability, type APIProfile, resolveCapabilities } from "#capabilities"
import type { MailwomanAPIEngine } from "#engine"
import { registerDGGSRoutes } from "#ogc/dggs/routes"
import type { DGGSH3LayerSummaryReader } from "#ogc/dggs/schema"
import type { OGCEngine } from "#ogc/engine"
import { OGC_PROCESSES_CONFORMANCE_CLASSES, processesLandingLinks } from "#ogc/processes/catalog"
import { registerProcessesRoutes } from "#ogc/processes/routes"
import { registerOGCRoutes } from "#ogc/routes"
import type { OGCLink } from "#ogc/schema"
import { PROVENANCE_EXPOSE_HEADERS, type ProvenanceHeaderOptions, provenanceHeaders } from "#provenance"
import { DEFAULT_BATCH_MAX, registerMailwomanAPIRoutes } from "#routes"
import { registerTileRoutes, type TileRoutesOptions } from "#tiles/routes"
import { OGC_TILES_CONFORMANCE_CLASSES, tilesLandingLinks } from "#tiles/tms"

/**
 * Default TCP port for `mailwoman serve` and the unified HTTP + OGC API server.
 *
 * 9895 is the decimal Unicode code point of `⚧`, matching the prefix of Mailwoman's
 * Who's On First ID range (`MAILWOMAN_WOF_ID_BASE`).
 */
export const MAILWOMAN_API_DEFAULT_PORT = 9895

/**
 * OGC API options mounted alongside the native routes by {@link createMailwomanAPI}.
 */
export interface MailwomanAPIOGCOptions {
	/**
	 * Collections and forward-geocoding engine backing `/collections`, `/search`, and `/items`.
	 */
	engine: OGCEngine
	/**
	 * Public service base URL used to resolve OGC link hrefs behind a reverse proxy.
	 */
	baseURL?: string
	/**
	 * Serve `/collections/{collectionId}/items` for collections that supply an item source.
	 *
	 * @defaultValue `false`
	 */
	serveItems?: boolean
	/**
	 * Optional reader supplying summaries from opened local spatial layers for H3 zones.
	 */
	dggsLayerReader?: DGGSH3LayerSummaryReader
}

/**
 * Default maximum request body size in bytes.
 */
const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024

/**
 * Options for {@link createMailwomanAPI}.
 */
export interface MailwomanAPIOptions {
	/**
	 * Whether to send `Access-Control-Allow-Origin: *` and answer CORS preflights.
	 *
	 * Set it to `false` when a reverse proxy sets the CORS headers.
	 * @defaultValue `true` because browser clients such as the demo need it.
	 */
	cors?: boolean

	/**
	 * Maximum request body size in bytes for JSON request bodies.
	 *
	 * @defaultValue `2 MiB`
	 */
	bodyLimitBytes?: number

	/**
	 * Maximum number of `addresses` rows that `POST /batch` and `POST /parse/batch` accept.
	 * @defaultValue `DEFAULT_BATCH_MAX`
	 */
	batchMax?: number

	/**
	 * Engine stamp added to every native success body and to the `Server` and `Link: rel="license"` headers.
	 *
	 * `mailwoman serve` always passes one.
	 * An embedding app may omit it.
	 */
	engine?: EngineStamp

	/**
	 * The metadata of the OpenAPI document served at `GET /openapi.json`.
	 *
	 * The route is mounted only when this is set.
	 * `mailwoman serve` passes `MAILWOMAN_API_DOC_INFO` from `#doc-info`.
	 */
	docInfo?: OpenAPIDocInfo

	/**
	 * Per-key rate limit, daily quota, batch exclusion, and enumeration detection
	 * for OpenStreetMap-sourced results.
	 *
	 * Conservative defaults are active when omitted.
	 */
	osmProtection?: OSMProtectionOptions

	/**
	 * Mount OGC API routes (`/`, `/conformance`, `/api`, `/collections`, `/search`, `/dggs`)
	 * alongside native routes.
	 */
	ogc?: MailwomanAPIOGCOptions

	/**
	 * Optional `MAILWOMAN_DATA_POLICY` expression enforced at the HTTP boundary for
	 * `allow_osm_standardization: true` requests.
	 */
	dataPolicy?: string | null

	/**
	 * Explicit capability set to mount.
	 *
	 * Omitted `capabilities` and `profile` mount all native routes in degraded-boot mode.
	 *
	 * Explicit capabilities omit disabled routes from routing, `/openapi.json`, and `/conformance`.
	 */
	capabilities?: Iterable<APICapability> | null

	/**
	 * Preset capability profile (`parse-only`, `geocoder`, `tiles-only`, `full`).
	 */
	profile?: APIProfile | null

	/**
	 * Uniform provenance header defaults (`X-Data-License`, `X-Data-Vintage`, and optional `X-Data-Attribution`).
	 */
	provenance?: ProvenanceHeaderOptions

	/**
	 * Portable OGC API - Tiles 1.0 and MapLibre TileJSON options mounted when `tiles` is enabled.
	 */
	tiles?: TileRoutesOptions

	/**
	 * Mount OGC API - Processes 1.0 Core routes.
	 *
	 * Active automatically when `capabilities` or `profile` includes `processes`.
	 */
	processes?: boolean

	/**
	 * Whether to mount `POST /reload` on the HTTP app.
	 *
	 * Defaults to `true` for embedded library apps.
	 * Public network servers such as `mailwoman serve` disable it unless a `reloadToken` is configured.
	 */
	enableReload?: boolean

	/**
	 * Optional secret required via `Authorization: Bearer <token>` or `X-Reload-Token` on `POST /reload`.
	 */
	reloadToken?: string | null

	/**
	 * Whether to mount `POST /resolve-tree` on the HTTP app.
	 *
	 * @defaultValue `true`
	 */
	enableResolveTree?: boolean

	/**
	 * Whether to mount `GET /metrics` on the HTTP app.
	 *
	 * @defaultValue `true`
	 */
	enableMetrics?: boolean
}

/**
 * Format validation issues as one concise response detail.
 */
function summarizeValidationError(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
	return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ")
}

const OGC_DEFAULT_TAGS: NonNullable<OpenAPIDocInfo["tags"]> = [
	{ name: "capabilities", description: "Landing page, conformance declaration and API definition." },
	{ name: "data", description: "Collections, items and forward geocoding." },
	{ name: "dggs", description: "Read-only OGC API - DGGS Part 1 discrete global grid resources." },
]

/**
 * Merge the OGC tag metadata (and optional public base URL) into an {@link OpenAPIDocInfo}.
 */
export function mergeOGCDocInfo(docInfo: OpenAPIDocInfo | undefined, baseURL: string | undefined): OpenAPIDocInfo {
	const base: OpenAPIDocInfo = docInfo ?? {
		title: "@mailwoman/api",
		version: "0.0.0",
		description: "Mailwoman HTTP and OGC API",
	}

	const existingNames = new Set((base.tags ?? []).map((tag) => tag.name))
	const mergedTags = [...(base.tags ?? []), ...OGC_DEFAULT_TAGS.filter((tag) => !existingNames.has(tag.name))]

	return {
		...base,
		tags: mergedTags,
		...(baseURL ? { servers: [{ url: baseURL }] } : {}),
	}
}

/**
 * Build the Mailwoman API app around an injected {@link MailwomanAPIEngine}.
 *
 * Mounts the OGC API Common, Features, Search, and DGGS surface at `/` when `ogc` is set.
 *
 * The CLI passes the real parse and geocode stack.
 * Tests pass fixtures.
 */
export function createMailwomanAPI(engine: MailwomanAPIEngine, options: MailwomanAPIOptions = {}): OpenAPIHono {
	const app = new OpenAPIHono({
		// Routes may override this fallback with their own validation messages.
		defaultHook: (result, c) => {
			if (!result.success) {
				const error = c.req.method === "GET" ? "invalid query parameter" : "invalid request body"

				return errorResponse(c, 400, error, summarizeValidationError(result.error))
			}

			return null
		},
	})

	const resolvedCapabilities = resolveCapabilities({
		capabilities: options.capabilities,
		profile: options.profile,
	})

	if (options.cors !== false) {
		app.use(
			cors({
				origin: "*",
				allowMethods: ["GET", "POST", "OPTIONS"],
				allowHeaders: ["*"],
				exposeHeaders: [...PROVENANCE_EXPOSE_HEADERS],
				maxAge: 86_400,
			})
		)
	}

	app.use(
		provenanceHeaders({
			license: options.provenance?.license ?? options.engine?.license ?? null,
			vintage: options.provenance?.vintage ?? options.engine?.version ?? null,
			attribution: options.provenance?.attribution ?? null,
		})
	)

	if (options.engine) {
		app.use(engineHeaders(options.engine))
	}

	app.onError((error, c) => {
		// Hono rejects malformed JSON before the validation hook runs.
		// That's a client error.
		if (error instanceof Error && error.message.includes("Malformed JSON")) {
			return errorResponse(c, 400, "invalid request body", "malformed JSON")
		}

		return errorResponse(c, 500, "internal error")
	})

	app.use(
		"*",
		bodyLimit({
			maxSize: options.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES,
			onError: (c) => errorResponse(c, 413, "request body too large"),
		})
	)

	const mountOGC = options.ogc != null && (resolvedCapabilities === null || resolvedCapabilities.has("ogc"))
	const mountTiles = options.tiles != null && (resolvedCapabilities === null || resolvedCapabilities.has("tiles"))

	const mountProcesses =
		options.processes === true || (resolvedCapabilities !== null && resolvedCapabilities.has("processes"))

	registerMailwomanAPIRoutes(app, engine, {
		batchMax: options.batchMax ?? DEFAULT_BATCH_MAX,
		engine: options.engine,
		osmProtection: options.osmProtection,
		dataPolicy: options.dataPolicy,
		capabilities: resolvedCapabilities,
		ogcMounted: mountOGC,
		tilesMounted: mountTiles,
		processesMounted: mountProcesses,
		enableReload: options.enableReload,
		reloadToken: options.reloadToken,
		enableResolveTree: options.enableResolveTree,
		enableMetrics: options.enableMetrics,
	})

	const openAPIDocInfo = mountOGC ? mergeOGCDocInfo(options.docInfo, options.ogc?.baseURL) : options.docInfo

	if (mountTiles && options.tiles) {
		registerTileRoutes(app, {
			...options.tiles,
			...(options.tiles.baseURL == null && options.ogc?.baseURL ? { baseURL: options.ogc.baseURL } : {}),
		})
	}

	if (mountProcesses) {
		registerProcessesRoutes(app, {
			capabilities: resolvedCapabilities,
			...(options.ogc?.baseURL ? { baseURL: options.ogc.baseURL } : {}),
		})
	}

	if (mountOGC && options.ogc) {
		const { engine: ogcEngine, baseURL, serveItems, dggsLayerReader } = options.ogc

		const extraConformance = [
			...(mountTiles ? OGC_TILES_CONFORMANCE_CLASSES : []),
			...(mountProcesses ? OGC_PROCESSES_CONFORMANCE_CLASSES : []),
		]

		const extraLandingLinks =
			mountTiles || mountProcesses
				? (base: string): OGCLink[] => [
						...(mountTiles ? tilesLandingLinks(base) : []),
						...(mountProcesses ? processesLandingLinks(base) : []),
					]
				: undefined

		registerOGCRoutes(app, ogcEngine, {
			baseURL,
			docInfo: openAPIDocInfo!,
			serveItems: serveItems === true || resolvedCapabilities?.has("ogc:items") === true,
			enableSearch: resolvedCapabilities === null || resolvedCapabilities.has("geocode"),
			...(extraConformance.length ? { extraConformance } : {}),
			...(extraLandingLinks ? { extraLandingLinks } : {}),
		})

		const baseOf = (url: string) => baseURL ?? new URL(url).origin
		const knownLayers = ogcEngine.collections.flatMap((collection) => collection.layers ?? [])

		registerDGGSRoutes(app, {
			baseOf,
			knownLayers,
			layerReader: dggsLayerReader,
		})
	}

	if (options.docInfo && openAPIDocInfo) {
		attachOpenAPIDocs(app, openAPIDocInfo)
	}

	return app
}
