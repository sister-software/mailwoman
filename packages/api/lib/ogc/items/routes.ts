// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OGC API - Features Part 1 item routes for `/collections/{collectionId}/items` and individual items.
 *
 * Edge workers such as `gazetteer-worker` import this module without pulling OpenAPI, DGGS, or Tiles.
 */

import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi"
import { APIErrorSchema, errorResponse } from "@mailwoman/api-kit/error"
import { formatPlaceID, parsePlaceID } from "@mailwoman/core/resolver"
import { isoSeconds } from "@mailwoman/core/utils/time"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { Context } from "hono"

import { OGC_COLLECTION_CATALOG } from "#ogc/collections"
import type { OGCItem, OGCServedCollection } from "#ogc/engine"
import { negotiateFormat } from "#ogc/format"
import { itemHTML, itemsHTML } from "#ogc/html"
import { itemFeature, itemPlaceID, parseItemsQuery } from "#ogc/items"
import {
	OGCCollectionPathSchema,
	OGCFormat,
	OGCFormatQuerySchema,
	type OGCItemFeature,
	OGCItemFeatureSchema,
	OGCItemPathSchema,
	OGCItemsQuerySchema,
	type OGCItemsResponse,
	OGCItemsResponseSchema,
	type OGCLink,
	OGCLinkRelation,
	OGCMediaType,
} from "#ogc/schema"

const errorContent = { [OGCMediaType.JSON]: { schema: APIErrorSchema } }

const errorResponses = {
	400: {
		description: "An unknown query parameter, or an invalid parameter value.",
		content: errorContent,
	},
	500: {
		description: "An unexpected server fault.",
		content: errorContent,
	},
}

const htmlContent = { [OGCMediaType.HTML]: { schema: z.string() } }

function hrefOf(base: string, path: string, format: OGCFormat, query: Iterable<[string, string]> = []): string {
	const url = new URL(path, base.endsWith("/") ? base : `${base}/`)

	for (const [key, value] of query) {
		url.searchParams.append(key, value)
	}

	url.searchParams.set("f", format)

	return url.href
}

function otherFormat(format: OGCFormat): OGCFormat {
	return format === OGCFormat.HTML ? OGCFormat.JSON : OGCFormat.HTML
}

function mediaTypeOf(format: OGCFormat, json: OGCMediaType = OGCMediaType.JSON): OGCMediaType {
	return format === OGCFormat.HTML ? OGCMediaType.HTML : json
}

function selfLinks(
	base: string,
	path: string,
	format: OGCFormat,
	title: string,
	options: { query?: ReadonlyArray<[string, string]>; json?: OGCMediaType } = {}
): OGCLink[] {
	const alternate = otherFormat(format)

	return [
		{
			href: hrefOf(base, path, format, options.query),
			rel: OGCLinkRelation.Self,
			type: mediaTypeOf(format, options.json),
			title,
		},
		{
			href: hrefOf(base, path, alternate, options.query),
			rel: OGCLinkRelation.Alternate,
			type: mediaTypeOf(alternate, options.json),
			title: `${title} as ${alternate.toUpperCase()}`,
		},
	]
}

function queryPairsOf(c: Context): Array<[string, string]> {
	return [...new URL(c.req.url).searchParams].filter(([key]) => key !== "f")
}

function collectionPath(collectionID: string): string {
	return `collections/${encodeURIComponent(collectionID)}`
}

function itemPathOf(collectionID: string, item: Pick<OGCItem, "wofID">): string {
	return `${collectionPath(collectionID)}/items/${encodeURIComponent(itemPlaceID(item))}`
}

const itemsRoute = createRoute({
	method: "get",
	path: "/collections/{collectionId}/items",
	operationId: "getFeatures",
	summary: "Items",
	description:
		"One page of the collection's places in ascending WOF id order, as a GeoJSON FeatureCollection. A `next` link continues after the page's last place while more places remain.",
	tags: ["data"],
	request: { params: OGCCollectionPathSchema, query: OGCItemsQuerySchema },
	responses: {
		200: {
			description: "One page of the collection's items.",
			content: { [OGCMediaType.GeoJSON]: { schema: OGCItemsResponseSchema }, ...htmlContent },
		},
		404: { description: "No collection has this id, or the collection serves no items.", content: errorContent },
		...errorResponses,
	},
})

const itemRoute = createRoute({
	method: "get",
	path: "/collections/{collectionId}/items/{featureId}",
	operationId: "getFeature",
	summary: "Item",
	description: "One place, by the gazetteer place ID `/search` reports as `place_id`.",
	tags: ["data"],
	request: { params: OGCItemPathSchema, query: OGCFormatQuerySchema },
	responses: {
		200: {
			description: "The item, as a GeoJSON Feature.",
			content: { [OGCMediaType.GeoJSON]: { schema: OGCItemFeatureSchema }, ...htmlContent },
		},
		404: {
			description: "No collection has this id, it serves no items, or it holds no such item.",
			content: errorContent,
		},
		...errorResponses,
	},
})

function collectionWithItems(c: Context, collections: readonly OGCServedCollection[], collectionId: string) {
	const served = collections.find(({ id }) => id === collectionId)

	if (!served) return errorResponse(c, 404, "collection not found", `no collection has the id "${collectionId}"`)

	if (!served.items) {
		return errorResponse(c, 404, "collection serves no items", `the collection "${collectionId}" has no items resource`)
	}

	return { served, items: served.items }
}

/**
 * Answer both items paths with the native 404 when no collection serves items.
 *
 * The handlers stay out of the API definition, so it declares no items route.
 */
export function registerItemRoutesNotFound(app: OpenAPIHono, collections: readonly OGCServedCollection[]): void {
	const notFound = (c: Context) => {
		const found = collectionWithItems(c, collections, c.req.param("collectionId") ?? "")

		return found instanceof Response ? found : errorResponse(c, 404, "collection serves no items")
	}

	app.get("/collections/:collectionId/items", notFound)
	app.get("/collections/:collectionId/items/:featureId", notFound)
}

/**
 * Creates a standalone OpenAPIHono app serving only `/collections/{collectionId}/items`
 * and `/collections/{collectionId}/items/{featureId}` so edge Workers need no direct Hono dependency.
 */
export function createItemRoutesApp(
	collections: readonly OGCServedCollection[],
	baseOf: (url: string) => string
): OpenAPIHono {
	const app = new OpenAPIHono()

	registerItemRoutes(app, collections, baseOf)

	return app
}

/**
 * Register `/collections/{collectionId}/items` and `/collections/{collectionId}/items/{featureId}`.
 */
export function registerItemRoutes(
	app: OpenAPIHono,
	collections: readonly OGCServedCollection[],
	baseOf: (url: string) => string
): void {
	app.openapi(itemsRoute, async (c) => {
		const query = c.req.valid("query")
		const format = negotiateFormat(c, query.f)
		const found = collectionWithItems(c, collections, c.req.valid("param").collectionId)

		if (found instanceof Response) return found

		const request = parseItemsQuery(query)

		if (typeof request === "string") return errorResponse(c, 400, "invalid query parameter", request)

		// One row past the page tells whether a next page exists without counting the box.
		const rows = await found.items.page({ ...request, limit: request.limit + 1 })
		const page = rows.slice(0, request.limit)
		const base = baseOf(c.req.url)
		const path = `${collectionPath(found.served.id)}/items`
		const { title } = OGC_COLLECTION_CATALOG[found.served.id]
		const pairs = queryPairsOf(c)

		const links = selfLinks(base, path, format, `${title} items`, { query: pairs, json: OGCMediaType.GeoJSON })
		const last = page.at(-1)

		if (rows.length > request.limit && last) {
			links.push({
				href: hrefOf(base, path, format, [...pairs.filter(([key]) => key !== "after"), ["after", String(last.wofID)]]),
				rel: OGCLinkRelation.Next,
				type: mediaTypeOf(format, OGCMediaType.GeoJSON),
				title: "Next page",
			})
		}

		links.push({
			href: hrefOf(base, collectionPath(found.served.id), OGCFormat.JSON),
			rel: OGCLinkRelation.Collection,
			type: OGCMediaType.JSON,
			title,
		})

		const body: OGCItemsResponse = {
			type: "FeatureCollection",
			timeStamp: isoSeconds(),
			links,
			numberReturned: page.length,
			features: page.map((item) => itemFeature(item)),
		}

		if (format === OGCFormat.HTML) return c.html(itemsHTML(body, title, found.served.id), 200)

		return c.body(stringifyJSON(body), 200, { "Content-Type": OGCMediaType.GeoJSON })
	})

	app.openapi(itemRoute, async (c) => {
		const format = negotiateFormat(c, c.req.valid("query").f)
		const { collectionId, featureId } = c.req.valid("param")
		const found = collectionWithItems(c, collections, collectionId)

		if (found instanceof Response) return found

		const parsed = parsePlaceID(featureId)
		const sprID = parsed && formatPlaceID(parsed.id) === featureId ? parsed.id : null
		const item = sprID == null ? null : await found.items.item(sprID)

		if (!item) {
			return errorResponse(c, 404, "feature not found", `the collection "${collectionId}" has no item "${featureId}"`)
		}

		const base = baseOf(c.req.url)
		const { title } = OGC_COLLECTION_CATALOG[found.served.id]

		const links: OGCLink[] = [
			...selfLinks(base, itemPathOf(found.served.id, item), format, item.name, { json: OGCMediaType.GeoJSON }),
			{
				href: hrefOf(base, collectionPath(found.served.id), OGCFormat.JSON),
				rel: OGCLinkRelation.Collection,
				type: OGCMediaType.JSON,
				title,
			},
		]

		const feature: OGCItemFeature = itemFeature(item, links)

		if (format === OGCFormat.HTML) return c.html(itemHTML(feature, title), 200)

		return c.body(stringifyJSON(feature), 200, { "Content-Type": OGCMediaType.GeoJSON })
	})
}
