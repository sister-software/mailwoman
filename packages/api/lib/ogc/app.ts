// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OpenAPIHono } from "@hono/zod-openapi"
import { type CompatibilityAppOptions, engineHeaders } from "@mailwoman/api-kit/engine-stamp"
import { errorResponse } from "@mailwoman/api-kit/error"
import { attachOpenAPIDocs, type OpenAPIDocInfo } from "@mailwoman/api-kit/openapi/emit"
import { cors } from "hono/cors"

import { OGC_DOC_INFO } from "#doc-info"
import { registerDGGSRoutes } from "#ogc/dggs/routes"
import type { DGGSH3LayerSummaryReader } from "#ogc/dggs/schema"
import type { OGCEngine } from "#ogc/engine"
import { registerOGCRoutes } from "#ogc/routes"

/**
 * Options for {@link createOGCApp}.
 */
export interface OGCAppOptions extends CompatibilityAppOptions {
	/**
	 * The service's public base URL, for deployments behind a reverse proxy.
	 *
	 * Link hrefs and the OpenAPI `servers` list resolve against it when set,
	 * and against the request's own origin otherwise.
	 */
	baseURL?: string
	/**
	 * Serve `/collections/{collectionId}/items` for the collections whose engine entry has an item source.
	 *
	 * @defaultValue `false`
	 */
	serveItems?: boolean
	/**
	 * Optional reader supplying summaries from opened local spatial layers for H3 zones.
	 */
	dggsLayerReader?: DGGSH3LayerSummaryReader
	/**
	 * Optional OpenAPI metadata override.
	 * Defaults to {@link OGC_DOC_INFO}.
	 */
	docInfo?: OpenAPIDocInfo
}

/**
 * Builds an OGC-only API app around the given {@link OGCEngine}.
 *
 * Mounts `/`, `/conformance`, `/api`, `/collections`, `/search`, `/dggs`, and `/openapi.json`.
 */
export function createOGCApp(engine: OGCEngine, options: OGCAppOptions = {}): OpenAPIHono {
	const app = new OpenAPIHono({
		defaultHook: (result, c) => {
			if (result.success) return

			const detail = result.error.issues
				.map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
				.join("; ")

			return errorResponse(c, 400, "invalid query parameter", detail)
		},
	})

	if (options.cors !== false) {
		app.use(cors({ origin: "*", allowMethods: ["GET", "OPTIONS"], allowHeaders: ["*"], maxAge: 86_400 }))
	}

	if (options.engine) {
		app.use(engineHeaders(options.engine))
	}

	app.onError((_error, c) => errorResponse(c, 500, "internal error"))

	const baseDocInfo = options.docInfo ?? OGC_DOC_INFO

	const docInfo: OpenAPIDocInfo = options.baseURL
		? { ...baseDocInfo, servers: [{ url: options.baseURL }] }
		: baseDocInfo

	registerOGCRoutes(app, engine, {
		baseURL: options.baseURL,
		docInfo,
		serveItems: options.serveItems === true,
	})

	const baseOf = (url: string) => options.baseURL ?? new URL(url).origin
	const knownLayers = engine.collections.flatMap((collection) => collection.layers ?? [])

	registerDGGSRoutes(app, {
		baseOf,
		knownLayers,
		layerReader: options.dggsLayerReader,
	})

	attachOpenAPIDocs(app, docInfo)

	return app
}
