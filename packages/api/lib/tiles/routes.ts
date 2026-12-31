// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Portable OGC API - Tiles 1.0 and MapLibre TileJSON 3.0 HTTP routes.
 *
 * Accepts an optional `renderStyle` hook so `@mailwoman/api/tiles` stays free of `@mailwoman/cartographer`.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { Context, Hono } from "hono"

import { DATA_ATTRIBUTION_HEADER, DATA_LICENSE_HEADER, DATA_VINTAGE_HEADER } from "#provenance"
import { PortableTileReader, type TileArchiveProvider } from "#tiles/source"
import {
	buildOGCTilesetList,
	buildOGCTilesetMetadata,
	buildTileJSONDocument,
	buildTileMatrixSetList,
	buildWebMercatorQuadTMS,
	MVT_MEDIA_TYPE,
	TILEJSON_MEDIA_TYPE,
	type TileJSONDocument,
	type TilesetSummary,
	WEB_MERCATOR_QUAD_ID,
} from "#tiles/tms"

const DEFAULT_TILE_CACHE_CONTROL = "public, max-age=86400"
const NON_NEGATIVE_INT = /^\d+$/u

/**
 * Optional style renderer injected by hosts that bundle `@mailwoman/cartographer`.
 */
export type TileStyleRenderer = (params: {
	readonly styleID: string
	readonly lang: string
	readonly tileJSON: TileJSONDocument
}) => unknown | null

/**
 * Options for registering OGC API - Tiles 1.0 routes.
 */
export interface TileRoutesOptions {
	/**
	 * Storage-agnostic archive provider supplying PMTiles sources and the tileset catalog.
	 */
	readonly provider: TileArchiveProvider
	/**
	 * Optional public base URL used to construct link hrefs and TileJSON tile templates.
	 */
	readonly baseURL?: string
	/**
	 * Optional hook rendering MapLibre styles at `GET /styles/{styleId}`.
	 */
	readonly renderStyle?: TileStyleRenderer
	/**
	 * Optional default collection id used by `GET /styles/{styleId}` when resolving TileJSON.
	 */
	readonly defaultStyleCollectionID?: string
}

function problemResponse(status: number, title: string, detail: string): Response {
	return new Response(
		stringifyJSON({
			type: "about:blank",
			title,
			status,
			detail,
		}),
		{
			status,
			headers: {
				"Content-Type": "application/problem+json",
				Vary: "Accept",
			},
		}
	)
}

function wantsTileJSON(c: Context): boolean {
	const format = c.req.query("f")?.trim().toLowerCase()

	if (format === "tilejson") return true

	if (format === "json") return false

	const accept = c.req.header("accept")?.toLowerCase() ?? ""

	return accept.includes(TILEJSON_MEDIA_TYPE)
}

function parseNonNegativeInt(raw: string | undefined): number | null {
	if (raw == null || !NON_NEGATIVE_INT.test(raw)) return null

	const parsed = Number.parseInt(raw, 10)

	return Number.isSafeInteger(parsed) ? parsed : null
}

function baseOfRequest(c: Context, configuredBaseURL?: string): string {
	const base = configuredBaseURL ?? new URL(c.req.url).origin

	return base.endsWith("/") ? base.slice(0, -1) : base
}

function tileTemplateFor(base: string, summary: TilesetSummary): string {
	const encodedID = encodeURIComponent(summary.id)
	const suffix = summary.mediaType === MVT_MEDIA_TYPE ? "?f=mvt" : ""

	return `${base}/collections/${encodedID}/tiles/${WEB_MERCATOR_QUAD_ID}/{z}/{y}/{x}${suffix}`
}

/**
 * Registers OGC API - Tiles 1.0, 2D TileMatrixSet 2.0, MapLibre TileJSON 3.0, and optional style routes.
 */
// oxlint-disable-next-line @typescript-eslint/no-explicit-any -- accepts both plain Hono and OpenAPIHono apps
export function registerTileRoutes(app: Hono<any, any, any>, options: TileRoutesOptions): PortableTileReader {
	const reader = new PortableTileReader(options.provider)

	app.get("/tileMatrixSets", (c) => {
		const base = baseOfRequest(c, options.baseURL)

		return new Response(stringifyJSON(buildTileMatrixSetList(base)), {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
				Vary: "Accept",
			},
		})
	})

	app.get("/tileMatrixSets/:tileMatrixSetId", (c) => {
		const tmsID = c.req.param("tileMatrixSetId")

		if (tmsID !== WEB_MERCATOR_QUAD_ID) {
			return problemResponse(404, "Not Found", `Unknown tile matrix set "${tmsID}"`)
		}

		const base = baseOfRequest(c, options.baseURL)

		return new Response(stringifyJSON(buildWebMercatorQuadTMS(base)), {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
				Vary: "Accept",
			},
		})
	})

	app.get("/tiles", async (c) => {
		const base = baseOfRequest(c, options.baseURL)
		const summaries: TilesetSummary[] = []

		for (const entry of reader.listCatalog()) {
			const summary = await reader.getTilesetSummary(entry.id)

			if (summary) {
				summaries.push(summary)
			}
		}

		return new Response(stringifyJSON(buildOGCTilesetList(base, "/tiles", summaries)), {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
				Vary: "Accept",
			},
		})
	})

	app.get("/collections/:collectionId/tiles", async (c) => {
		const collectionID = c.req.param("collectionId")
		const summary = await reader.getTilesetSummary(collectionID)

		if (!summary) {
			return problemResponse(404, "Not Found", `No tileset collection has the id "${collectionID}"`)
		}

		const base = baseOfRequest(c, options.baseURL)
		const path = `/collections/${encodeURIComponent(collectionID)}/tiles`

		return new Response(stringifyJSON(buildOGCTilesetList(base, path, [summary])), {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
				Vary: "Accept",
			},
		})
	})

	app.get("/collections/:collectionId/tiles/:tileMatrixSetId", async (c) => {
		const collectionID = c.req.param("collectionId")
		const tmsID = c.req.param("tileMatrixSetId")

		if (tmsID !== WEB_MERCATOR_QUAD_ID) {
			return problemResponse(404, "Not Found", `Unknown tile matrix set "${tmsID}"`)
		}

		const summary = await reader.getTilesetSummary(collectionID)

		if (!summary) {
			return problemResponse(404, "Not Found", `No tileset collection has the id "${collectionID}"`)
		}

		const base = baseOfRequest(c, options.baseURL)

		if (wantsTileJSON(c)) {
			const tileJSON = buildTileJSONDocument(summary, tileTemplateFor(base, summary))

			return new Response(stringifyJSON(tileJSON), {
				status: 200,
				headers: {
					"Content-Type": TILEJSON_MEDIA_TYPE,
					"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
					Vary: "Accept",
				},
			})
		}

		return new Response(stringifyJSON(buildOGCTilesetMetadata(base, summary)), {
			status: 200,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
				Vary: "Accept",
			},
		})
	})

	// Canonical OGC API - Tiles coordinate ordering: `{tileMatrix}/{tileRow}/{tileCol}` (`z/y/x`).
	app.get("/collections/:collectionId/tiles/:tileMatrixSetId/:tileMatrix/:tileRow/:tileCol", async (c) => {
		const collectionID = c.req.param("collectionId")
		const tmsID = c.req.param("tileMatrixSetId")

		if (tmsID !== WEB_MERCATOR_QUAD_ID) {
			return problemResponse(404, "Not Found", `Unknown tile matrix set "${tmsID}"`)
		}

		const z = parseNonNegativeInt(c.req.param("tileMatrix"))
		const y = parseNonNegativeInt(c.req.param("tileRow"))
		const x = parseNonNegativeInt(c.req.param("tileCol"))

		if (z == null || y == null || x == null) {
			return problemResponse(400, "Bad Request", "tileMatrix, tileRow, and tileCol must be non-negative integers")
		}

		const result = await reader.getTile(collectionID, { z, x, y })

		if (result.kind === "not_found" || result.kind === "out_of_bounds") {
			return problemResponse(404, "Not Found", result.detail)
		}

		if (result.kind === "empty") {
			return new Response(null, {
				status: 204,
				headers: {
					"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
					Vary: "Accept",
				},
			})
		}

		const headers = new Headers({
			"Content-Type": result.contentType,
			"Cache-Control": result.cacheControl || DEFAULT_TILE_CACHE_CONTROL,
			Vary: "Accept",
		})

		if (result.etag) {
			headers.set("ETag", result.etag)
		}

		if (result.expires) {
			headers.set("Expires", result.expires)
		}

		if (result.license) {
			headers.set(DATA_LICENSE_HEADER, result.license)
		}

		if (result.vintage) {
			headers.set(DATA_VINTAGE_HEADER, result.vintage)
		}

		if (result.attribution) {
			headers.set(DATA_ATTRIBUTION_HEADER, result.attribution)
		}

		return new Response(result.data, { status: 200, headers })
	})

	if (options.renderStyle) {
		const renderStyle = options.renderStyle

		app.get("/styles/:styleId", async (c) => {
			const rawStyleID = c.req.param("styleId")
			const styleID = rawStyleID.endsWith(".json") ? rawStyleID.slice(0, -".json".length) : rawStyleID
			const lang = c.req.query("lang") ?? "en"
			const collectionID = c.req.query("collection") ?? options.defaultStyleCollectionID ?? reader.listCatalog()[0]?.id

			if (!collectionID) {
				return problemResponse(404, "Not Found", "No tileset collection is registered for style rendering")
			}

			const summary = await reader.getTilesetSummary(collectionID)

			if (!summary) {
				return problemResponse(404, "Not Found", `No tileset collection has the id "${collectionID}"`)
			}

			const base = baseOfRequest(c, options.baseURL)
			const tileJSON = buildTileJSONDocument(summary, tileTemplateFor(base, summary))
			const rendered = renderStyle({ styleID, lang, tileJSON })

			if (rendered == null) {
				return problemResponse(404, "Not Found", `Unknown style "${styleID}"`)
			}

			return new Response(stringifyJSON(rendered), {
				status: 200,
				headers: {
					"Content-Type": "application/json",
					"Cache-Control": DEFAULT_TILE_CACHE_CONTROL,
					Vary: "Accept",
				},
			})
		})
	}

	return reader
}
