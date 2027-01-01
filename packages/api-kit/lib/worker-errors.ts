// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Error responses for edge Workers.
 */

import { ConsoleLogger } from "@mailwoman/logger"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { prettyJSON } from "@mailwoman/sdk/values/json"

/**
 * A JSON error response, `{ "error": <message> }`, with `status`.
 *
 * `headers` adds response headers, such as `Retry-After` on a 429.
 */
export function jsonError(status: number, error: string, headers?: Record<string, string>): Response {
	return Response.json({ error }, { status, headers })
}

/**
 * The response for an error a Worker route threw.
 *
 * A {@link ResourceError} answers its own status with its JSON form: `name`, `status`, and `message`.
 * Any other error is logged and answered 500 with a fixed message so internal text never reaches a client.
 */
export function renderWorkerError(error: unknown): Response {
	if (error instanceof ResourceError) {
		return new Response(prettyJSON(error), {
			status: error.status,
			headers: { "Content-Type": "application/json" },
		})
	}

	ConsoleLogger.prefix("worker").error({ err: error }, "Unhandled worker error")

	return new Response("Mailwoman Internal Server Error", { status: 500 })
}
