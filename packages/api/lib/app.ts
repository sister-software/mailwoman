// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The native Mailwoman Hono app with the `/v1` routes and their OpenAPI document.
 */

import { OpenAPIHono } from "@hono/zod-openapi"
import {
	attachOpenAPIDocs,
	engineHeaders,
	errorResponse,
	type OpenAPIDocInfo,
	type OSMProtectionOptions,
} from "@mailwoman/api-kit"
import type { EngineStamp } from "@mailwoman/core/license"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"

import type { MailwomanAPIEngine } from "#engine"
import { DEFAULT_BATCH_MAX, registerMailwomanAPIRoutes } from "#routes"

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
	 * Maximum request body size in bytes for every `/v1/*` route.
	 *
	 * @defaultValue `2 MiB`
	 */
	bodyLimitBytes?: number

	/**
	 * Maximum number of `addresses` rows that `POST /v1/batch` and `POST /v1/parse/batch` accept.
	 * @defaultValue `DEFAULT_BATCH_MAX`
	 */
	batchMax?: number

	/**
	 * Engine stamp added to every `/v1` body and to the `Server` and `Link: rel="license"` headers.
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
}

/**
 * Format validation issues as one concise response detail.
 */
function summarizeValidationError(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
	return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ")
}

/**
 * Build the native Mailwoman app around an injected {@link MailwomanAPIEngine}.
 *
 * The CLI passes the real parse and geocode stack.
 * Tests pass fixtures.
 */
export function createMailwomanAPI(engine: MailwomanAPIEngine, options: MailwomanAPIOptions = {}): OpenAPIHono {
	const app = new OpenAPIHono({
		// Routes may override this fallback with their own validation messages.
		defaultHook: (result, c) => {
			if (!result.success) {
				return errorResponse(c, 400, "invalid request body", summarizeValidationError(result.error))
			}

			return null
		},
	})

	if (options.cors !== false) {
		app.use(cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["*"], maxAge: 86_400 }))
	}

	if (options.engine) {
		app.use(engineHeaders(options.engine))
	}

	app.onError((error, c) => {
		// Hono rejects malformed JSON before the validation hook runs.
		// That's a client error.
		if (error instanceof Error && error.message.includes("Malformed JSON")) {
			return errorResponse(c, 400, "invalid request body", "malformed JSON")
		}

		return errorResponse(c, 500, "internal error", error instanceof Error ? error.message : String(error))
	})

	app.use(
		"/v1/*",
		bodyLimit({
			maxSize: options.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES,
			onError: (c) => errorResponse(c, 413, "request body too large"),
		})
	)

	registerMailwomanAPIRoutes(app, engine, {
		batchMax: options.batchMax ?? DEFAULT_BATCH_MAX,
		engine: options.engine,
		osmProtection: options.osmProtection,
	})

	if (options.docInfo) {
		attachOpenAPIDocs(app, options.docInfo)
	}

	return app
}
