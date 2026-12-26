// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Admission for the API Worker's public routes: an allowed browser origin first,
 *   optional HMAC signed request token verification second, then a per-client request budget.
 *   A refused request costs the engine no work.
 */

import { isMailwomanSiteOrigin } from "@mailwoman/api-kit/cors"
import { jsonError } from "@mailwoman/api-kit/worker-errors"
import { fromBase64URL, toBase64URL, utf8Bytes } from "@mailwoman/core/crypto/base64url"
import type { MiddlewareHandler } from "hono"

/**
 * Header carrying the optional HMAC signed request token (`<unixSeconds>.<base64urlSignature>`).
 */
export const REQUEST_TOKEN_HEADER = "x-mailwoman-token"

/**
 * Default allowed clock skew and lifetime for a signed request token, in seconds.
 */
const DEFAULT_TOKEN_MAX_AGE_SECONDS = 300

/**
 * A per-key request budget, the shape of a Workers Rate Limiting binding
 * (`[[ratelimits]]` in `wrangler.toml`).
 */
export interface RequestLimiter {
	limit(options: { key: string }): Promise<{ success: boolean }>
}

/**
 * Options for {@link admitRequest}.
 */
export interface AdmissionOptions {
	/**
	 * The request budget.
	 *
	 * Without one, every request from an allowed origin is admitted.
	 */
	limiter?: RequestLimiter
	/**
	 * The budget's window in seconds, sent as `Retry-After` on a 429.
	 */
	limitPeriodSeconds: number
	/**
	 * Optional shared HMAC-SHA256 secret.
	 *
	 * When set, `/parse` and `/geocode` require an `x-mailwoman-token` header
	 * signed over path, timestamp, and origin.
	 */
	requestSigningSecret?: string
	/**
	 * Maximum accepted age or future skew for signed request tokens, in seconds.
	 *
	 * @defaultValue 300 seconds
	 */
	tokenMaxAgeSeconds?: number
	/**
	 * Clock override returning current Unix time in seconds, for deterministic token tests.
	 */
	nowSeconds?: () => number
}

/**
 * The limiter key for a request with no `CF-Connecting-IP` header, such as one under `wrangler dev`.
 *
 * Every such request shares one budget.
 */
const UNIDENTIFIED_CLIENT = "unidentified"

function decodeTokenSignature(encoded: string): Uint8Array<ArrayBuffer> | null {
	if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null

	try {
		return fromBase64URL(encoded)
	} catch {
		return null
	}
}

function tokenPayload(path: string, timestampSeconds: number, origin: string): Uint8Array<ArrayBuffer> {
	return utf8Bytes(`${path}\n${timestampSeconds}\n${origin}`)
}

async function importSigningKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", utf8Bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage])
}

/**
 * Signs a request token over `path`, `timestampSeconds`, and `origin` with HMAC-SHA256.
 *
 * @public
 */
export async function signRequestToken(input: {
	secret: string
	path: string
	timestampSeconds: number
	origin: string
}): Promise<string> {
	const timestamp = Math.trunc(input.timestampSeconds)
	const key = await importSigningKey(input.secret, "sign")
	const signature = await crypto.subtle.sign("HMAC", key, tokenPayload(input.path, timestamp, input.origin))

	return `${timestamp}.${toBase64URL(new Uint8Array(signature))}`
}

/**
 * Verifies a request token signed over `path`, `timestamp`, and `origin` within `maxAgeSeconds`.
 */
async function verifyRequestToken(input: {
	secret: string
	token: string
	path: string
	origin: string
	nowSeconds?: number
	maxAgeSeconds?: number
}): Promise<boolean> {
	const dot = input.token.indexOf(".")

	if (dot <= 0 || dot !== input.token.lastIndexOf(".")) return false

	const rawTimestamp = input.token.slice(0, dot)
	const rawSignature = input.token.slice(dot + 1)

	if (!/^\d+$/.test(rawTimestamp)) return false

	const timestampSeconds = Number.parseInt(rawTimestamp, 10)
	const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000)
	const maxAgeSeconds = input.maxAgeSeconds ?? DEFAULT_TOKEN_MAX_AGE_SECONDS

	if (!Number.isSafeInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > maxAgeSeconds) {
		return false
	}

	const signatureBytes = decodeTokenSignature(rawSignature)

	if (!signatureBytes) return false

	const key = await importSigningKey(input.secret, "verify")

	return crypto.subtle.verify("HMAC", key, signatureBytes, tokenPayload(input.path, timestampSeconds, input.origin))
}

/**
 * Admits Mailwoman site origins, checks signed tokens, and enforces per-client budgets.
 *
 * A request without an allowed `Origin` answers 403.
 * A missing, expired, or invalid `x-mailwoman-token` answers 403 before spending budget.
 *
 * A request over budget answers 429 with `Retry-After`, keyed by `CF-Connecting-IP`.
 */
export function admitRequest(options: AdmissionOptions): MiddlewareHandler {
	return async (c, next) => {
		const origin = c.req.header("origin")

		if (!origin || !isMailwomanSiteOrigin(origin)) return jsonError(403, "origin not allowed")

		if (options.requestSigningSecret) {
			const token = c.req.header(REQUEST_TOKEN_HEADER)?.trim()

			if (!token) return jsonError(403, "invalid request token")

			const path = new URL(c.req.url).pathname

			const valid = await verifyRequestToken({
				secret: options.requestSigningSecret,
				token,
				path,
				origin,
				nowSeconds: options.nowSeconds?.(),
				maxAgeSeconds: options.tokenMaxAgeSeconds,
			})

			if (!valid) return jsonError(403, "invalid request token")
		}

		if (options.limiter) {
			const key = c.req.header("cf-connecting-ip") ?? UNIDENTIFIED_CLIENT
			const { success } = await options.limiter.limit({ key })

			if (!success) {
				return jsonError(429, "rate limited", { "Retry-After": String(options.limitPeriodSeconds) })
			}
		}

		await next()
	}
}
