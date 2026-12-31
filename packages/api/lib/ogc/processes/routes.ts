// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OGC API - Processes 1.0 Core synchronous JSON routes.
 *
 * Emits RFC 7807 `application/problem+json` errors on `/processes/*` and delegates to native handlers.
 */

import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import type { Context, Hono } from "hono"

import type { APICapability } from "#capabilities"
import {
	buildProcessDescription,
	buildProcessSummary,
	MAILWOMAN_PROCESS_CATALOG,
	type ProcessCatalogEntry,
} from "#ogc/processes/catalog"

const HTTP_BAD_REQUEST = 400

const FORWARDED_AUTH_HEADERS = [
	"authorization",
	"x-api-key",
	"cf-connecting-ip",
	"x-forwarded-for",
	"x-request-id",
] as const

const RELAYED_RESPONSE_HEADERS = [
	"retry-after",
	"x-data-attribution",
	"x-data-license",
	"x-data-vintage",
	"x-osm-release",
	"x-osm-ratelimit-remaining",
	"x-osm-quota-remaining",
	"link",
	"server",
] as const

/**
 * Options for registering OGC API - Processes 1.0 Core routes.
 */
export interface ProcessesRouteOptions {
	/**
	 * Active capability set (`null` enables every process in the catalog).
	 */
	readonly capabilities: ReadonlySet<APICapability> | null
	/**
	 * Optional public base URL used to construct process link hrefs.
	 */
	readonly baseURL?: string
}

function problemResponse(
	status: number,
	type: string,
	title: string,
	detail: string,
	extraHeaders?: Headers
): Response {
	const headers = new Headers(extraHeaders)

	headers.set("Content-Type", "application/problem+json")

	return new Response(
		stringifyJSON({
			type,
			title,
			status,
			detail,
		}),
		{ status, headers }
	)
}

function baseOfRequest(c: Context, configuredBaseURL?: string): string {
	const base = configuredBaseURL ?? new URL(c.req.url).origin

	return base.endsWith("/") ? base.slice(0, -1) : base
}

interface ExecutePayload {
	inputs?: Record<string, unknown>
	response?: "raw" | "document"
}

function parseExecutePayload(raw: unknown): ExecutePayload | string {
	if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
		return "execution request body must be a JSON object"
	}

	const record = raw as Record<string, unknown>

	if (record["inputs"] != null && (typeof record["inputs"] !== "object" || Array.isArray(record["inputs"]))) {
		return "inputs must be a JSON object"
	}

	if (record["response"] != null && record["response"] !== "raw" && record["response"] !== "document") {
		return 'response must be "raw" or "document"'
	}

	return {
		inputs: (record["inputs"] as Record<string, unknown> | undefined) ?? {},
		response: (record["response"] as "raw" | "document" | undefined) ?? "document",
	}
}

/**
 * Registers OGC API - Processes 1.0 Core routes dynamically filtered by `options.capabilities`.
 */
// oxlint-disable-next-line @typescript-eslint/no-explicit-any -- accepts both plain Hono and OpenAPIHono apps
export function registerProcessesRoutes(app: Hono<any, any, any>, options: ProcessesRouteOptions): void {
	const activeProcesses: readonly ProcessCatalogEntry[] = MAILWOMAN_PROCESS_CATALOG.filter(
		(entry) => options.capabilities === null || options.capabilities.has(entry.capability)
	)

	const byID = new Map<string, ProcessCatalogEntry>(activeProcesses.map((entry) => [entry.id, entry]))

	app.get("/processes", (c) => {
		const base = baseOfRequest(c, options.baseURL)

		return new Response(
			stringifyJSON({
				processes: activeProcesses.map((entry) => buildProcessSummary(base, entry)),
				links: [
					{
						href: `${base}/processes`,
						rel: "self",
						type: "application/json",
						title: "Process list",
					},
				],
			}),
			{
				status: 200,
				headers: { "Content-Type": "application/json" },
			}
		)
	})

	app.get("/processes/:processId", (c) => {
		const processID = c.req.param("processId")
		const entry = byID.get(processID)

		if (!entry) {
			return problemResponse(
				404,
				"http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/no-such-process",
				"No Such Process",
				`No enabled process has the id "${processID}"`
			)
		}

		const base = baseOfRequest(c, options.baseURL)

		return new Response(stringifyJSON(buildProcessDescription(base, entry)), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		})
	})

	app.post("/processes/:processId/execution", async (c) => {
		const processID = c.req.param("processId")
		const entry = byID.get(processID)

		if (!entry) {
			return problemResponse(
				404,
				"http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/no-such-process",
				"No Such Process",
				`No enabled process has the id "${processID}"`
			)
		}

		const rawText = await c.req.text()
		const parsedJSON = rawText.trim() ? tryParsingJSON<unknown>(rawText) : {}

		if (parsedJSON == null) {
			return problemResponse(
				400,
				"http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/invalid-parameter-value",
				"Bad Request",
				"malformed JSON body"
			)
		}

		const payload = parseExecutePayload(parsedJSON)

		if (typeof payload === "string") {
			return problemResponse(
				400,
				"http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/invalid-parameter-value",
				"Bad Request",
				payload
			)
		}

		const forwardHeaders = new Headers({ "Content-Type": "application/json" })

		for (const headerName of FORWARDED_AUTH_HEADERS) {
			const value = c.req.header(headerName)

			if (value != null) {
				forwardHeaders.set(headerName, value)
			}
		}

		const targetURL = new URL(entry.nativePath, c.req.url)

		const delegated = await app.fetch(
			new Request(targetURL.toString(), {
				method: "POST",
				headers: forwardHeaders,
				body: stringifyJSON(payload.inputs ?? {}),
				signal: c.req.raw.signal,
			})
		)

		const relayedHeaders = new Headers()

		for (const headerName of RELAYED_RESPONSE_HEADERS) {
			const value = delegated.headers.get(headerName)

			if (value != null) {
				relayedHeaders.set(headerName, value)
			}
		}

		const delegatedText = await delegated.text()
		const delegatedJSON = tryParsingJSON<Record<string, unknown>>(delegatedText)

		if (!delegated.ok) {
			const errorTitle = typeof delegatedJSON?.["error"] === "string" ? delegatedJSON["error"] : delegated.statusText

			const errorDetail =
				typeof delegatedJSON?.["detail"] === "string" && delegatedJSON["detail"].length
					? delegatedJSON["detail"]
					: errorTitle || `Process "${entry.id}" failed with status ${delegated.status}`

			const problemType =
				delegated.status === HTTP_BAD_REQUEST
					? "http://www.opengis.net/def/exceptions/ogcapi-processes-1/1.0/invalid-parameter-value"
					: "about:blank"

			return problemResponse(
				delegated.status,
				problemType,
				errorTitle || "Process Execution Error",
				errorDetail,
				relayedHeaders
			)
		}

		relayedHeaders.set("Content-Type", "application/json")

		const resultValue = delegatedJSON ?? delegatedText
		const body = payload.response === "raw" ? resultValue : { result: resultValue }

		return new Response(stringifyJSON(body), {
			status: 200,
			headers: relayedHeaders,
		})
	})
}
