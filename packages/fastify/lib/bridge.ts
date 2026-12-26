// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Thin Fetch-to-Fastify bridge forwarding HTTP requests to a Web Fetch handler
 * (`createMailwomanAPI`), preserving status codes, binary payloads (such as MVT tiles),
 * `204 No Content` responses, and response headers.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { FastifyReply, FastifyRequest } from "fastify"

const HTTP_NO_CONTENT = 204
const INTERNAL_ORIGIN = "http://mailwoman.local"

/**
 * Strips the Fastify registration `prefix` from `rawURL` so the inner Hono app sees unprefixed paths.
 */
function stripMountPrefix(rawURL: string, prefix: string): string {
	if (!prefix) return rawURL

	const normalizedPrefix = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix

	if (!normalizedPrefix) return rawURL

	const queryIndex = rawURL.indexOf("?")
	const pathname = queryIndex !== -1 ? rawURL.slice(0, queryIndex) : rawURL
	const search = queryIndex !== -1 ? rawURL.slice(queryIndex) : ""

	if (pathname === normalizedPrefix) {
		return `/${search}`
	}

	if (pathname.startsWith(`${normalizedPrefix}/`)) {
		return `${pathname.slice(normalizedPrefix.length)}${search}`
	}

	return rawURL
}

/**
 * Forwards one Fastify request to `fetchHandler` and writes the Web Response onto `reply`.
 */
export async function bridgeToFetchApp(
	request: FastifyRequest,
	reply: FastifyReply,
	prefix: string,
	fetchHandler: (req: Request) => Promise<Response> | Response
): Promise<FastifyReply> {
	const method = request.method.toUpperCase()
	const targetPath = stripMountPrefix(request.raw.url ?? request.url, prefix)
	const headers = new Headers()

	for (const [name, value] of Object.entries(request.headers)) {
		if (value == null) continue

		if (Array.isArray(value)) {
			for (const entry of value) {
				headers.append(name, entry)
			}
		} else {
			headers.set(name, value)
		}
	}

	let body: string | Uint8Array | undefined

	if (method !== "GET" && method !== "HEAD" && request.body !== undefined) {
		if (typeof request.body === "string" || request.body instanceof Uint8Array) {
			body = request.body
		} else {
			body = stringifyJSON(request.body)

			if (!headers.has("content-type")) {
				headers.set("content-type", "application/json")
			}
		}
	}

	const webRequest = new Request(`${INTERNAL_ORIGIN}${targetPath}`, {
		method,
		headers,
		...(body !== undefined ? { body } : {}),
	})

	const webResponse = await fetchHandler(webRequest)

	reply.code(webResponse.status)

	webResponse.headers.forEach((value, key) => {
		reply.header(key, value)
	})

	if (webResponse.status === HTTP_NO_CONTENT || method === "HEAD") {
		return reply.send()
	}

	const contentType = webResponse.headers.get("content-type") ?? ""

	if (
		contentType.includes("json") ||
		contentType.startsWith("text/") ||
		contentType.includes("xml") ||
		contentType.includes("yaml")
	) {
		return reply.send(await webResponse.text())
	}

	return reply.send(Buffer.from(await webResponse.arrayBuffer()))
}
