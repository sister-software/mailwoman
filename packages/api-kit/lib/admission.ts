// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared edge admission, origin check, API key / HMAC token verification, and per-client
 * rate limiting for Cloudflare Workers (`api-worker`, `gazetteer-worker`, `tile-worker`).
 *
 * Keeps zero Cloudflare-runtime or Node builtin imports so every public Worker shares
 * one admission policy without leaking auth or rate limits across zone routes.
 */

import { fromBase64URL, toBase64URL, utf8Bytes } from "@mailwoman/sdk/crypto/encoding"
import type { MiddlewareHandler } from "hono"

import { isMailwomanSiteOrigin } from "#cors"
import { jsonError } from "#worker-errors"

/**
 * Header carrying the optional HMAC signed request token (`<unixSeconds>.<base64urlSignature>`).
 */
export const REQUEST_TOKEN_HEADER = "x-mailwoman-token"

/**
 * Header carrying an optional static API key for server-to-server callers.
 */
export const API_KEY_HEADER = "x-api-key"

const DEFAULT_TOKEN_MAX_AGE_SECONDS = 300
const DEFAULT_LIMIT_PERIOD_SECONDS = 60
const UNIDENTIFIED_CLIENT = "unidentified"

/**
 * Structural shape of Cloudflare Workers Rate Limiting binding (`[[ratelimits]]`).
 */
export interface RequestLimiter {
	limit(options: { key: string }): Promise<{ success: boolean }>
}

/**
 * Options for {@link createEdgeAdmissionMiddleware} and {@link checkEdgeAdmission}.
 */
export interface EdgeAdmissionOptions {
	/**
	 * Allowed browser origins: comma-separated list, array of exact origins, `"*"`,
	 * or omitted to allow Mailwoman's built-in site origins.
	 */
	allowedOrigins?: string | readonly string[] | null
	/**
	 * When `true`, requests without an `Origin` header (such as `curl` and backend SDKs) are admitted.
	 *
	 * @defaultValue `false`
	 */
	allowNonBrowser?: boolean
	/**
	 * Optional static API key verified against `x-api-key` or `Authorization: Bearer <key>`.
	 */
	apiKey?: string | null
	/**
	 * Optional shared HMAC-SHA256 secret requiring `x-mailwoman-token` signatures.
	 */
	requestSigningSecret?: string | null
	/**
	 * Maximum accepted age or clock skew for signed request tokens, in seconds.
	 *
	 * @defaultValue `300`
	 */
	tokenMaxAgeSeconds?: number
	/**
	 * Clock override returning current Unix time in seconds, for deterministic tests.
	 */
	nowSeconds?: () => number
	/**
	 * Optional per-IP rate limiter (`[[ratelimits]]`).
	 */
	limiter?: RequestLimiter
	/**
	 * Rate-limit window in seconds, echoed in `Retry-After` on `429`.
	 *
	 * @defaultValue `60`
	 */
	limitPeriodSeconds?: number
}

/**
 * Parses a comma-separated `MAILWOMAN_ALLOWED_ORIGINS` string or array into normalized entries.
 */
export function parseAllowedOrigins(raw?: string | readonly string[] | null): readonly string[] | null {
	if (raw == null) return null

	const entries = (typeof raw === "string" ? raw.split(",") : raw)
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0)

	return entries.length ? entries : null
}

/**
 * Evaluates whether `origin` is permitted under `allowedOrigins`.
 */
export function isOriginAdmitted(origin: string, allowedOrigins?: string | readonly string[] | null): boolean {
	const parsed = parseAllowedOrigins(allowedOrigins)

	if (!parsed) return isMailwomanSiteOrigin(origin)

	if (parsed.includes("*")) return true

	return parsed.includes(origin)
}

function decodeTokenSignature(encoded: string): Uint8Array<ArrayBuffer> | null {
	if (!encoded || !/^[A-Za-z0-9_-]+$/u.test(encoded)) return null

	try {
		return fromBase64URL(encoded)
	} catch {
		return null
	}
}

function tokenPayload(path: string, timestampSeconds: number, origin: string): Uint8Array<ArrayBuffer> {
	return utf8Bytes(`${path}\n${timestampSeconds}\n${origin}`)
}

function prefixTokenPayload(prefix: string, timestampSeconds: number, origin: string): Uint8Array<ArrayBuffer> {
	return utf8Bytes(`prefix:${prefix}\n${timestampSeconds}\n${origin}`)
}

function isValidTokenPrefix(prefix: string): boolean {
	return prefix.length >= 2 && prefix.startsWith("/") && prefix.endsWith("/")
}

async function importSigningKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", utf8Bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage])
}

/**
 * Constant-time UTF-8 string comparison using fixed-length SHA-256 digests
 * so neither string content nor input length leaks through comparison timing.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
	const [leftDigest, rightDigest] = await Promise.all([
		crypto.subtle.digest("SHA-256", utf8Bytes(a)),
		crypto.subtle.digest("SHA-256", utf8Bytes(b)),
	])

	const left = new Uint8Array(leftDigest)
	const right = new Uint8Array(rightDigest)
	let diff = 0

	for (let i = 0; i < left.byteLength; i++) {
		diff |= left[i]! ^ right[i]!
	}

	return diff === 0
}

/**
 * Verified credential recorded when {@link checkEdgeAdmission} authenticates a request.
 */
export interface AuthenticatedRequestCredential {
	readonly kind: "auth" | "key"
	readonly value: string
}

const authenticatedRequestCredentials = new WeakMap<Request, AuthenticatedRequestCredential>()

/**
 * Returns the verified credential recorded on `request` by {@link checkEdgeAdmission},
 * or `null` when the request was not authenticated against a configured API key.
 */
export function readAuthenticatedRequestCredential(request: Request): AuthenticatedRequestCredential | null {
	return authenticatedRequestCredentials.get(request) ?? null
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
export async function verifyRequestToken(input: {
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

	if (!/^\d+$/u.test(rawTimestamp)) return false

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
 * Signs a domain-separated prefix request token with HMAC-SHA256.
 *
 * Requires `prefix` to start and end with `/` so `/foo/rev1/` never matches `/foo/rev10/`.
 *
 * @public
 */
export async function signPrefixRequestToken(input: {
	secret: string
	prefix: string
	timestampSeconds: number
	origin: string
}): Promise<string> {
	if (!isValidTokenPrefix(input.prefix)) {
		throw new Error(`Invalid request token prefix "${input.prefix}": must start and end with "/"`)
	}

	const timestamp = Math.trunc(input.timestampSeconds)
	const key = await importSigningKey(input.secret, "sign")
	const signature = await crypto.subtle.sign("HMAC", key, prefixTokenPayload(input.prefix, timestamp, input.origin))

	return `${timestamp}.${toBase64URL(new Uint8Array(signature))}`
}

/**
 * Verifies a domain-separated prefix request token signed over `prefix:<prefix>`,
 * `timestamp`, and `origin` within `maxAgeSeconds`.
 *
 * Exact-path tokens generated by {@link signRequestToken} are always rejected.
 */
export async function verifyPrefixRequestToken(input: {
	secret: string
	token: string
	prefix: string
	origin: string
	nowSeconds?: number
	maxAgeSeconds?: number
}): Promise<boolean> {
	if (!isValidTokenPrefix(input.prefix)) return false

	const dot = input.token.indexOf(".")

	if (dot <= 0 || dot !== input.token.lastIndexOf(".")) return false

	const rawTimestamp = input.token.slice(0, dot)
	const rawSignature = input.token.slice(dot + 1)

	if (!/^\d+$/u.test(rawTimestamp)) return false

	const timestampSeconds = Number.parseInt(rawTimestamp, 10)
	const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000)
	const maxAgeSeconds = input.maxAgeSeconds ?? DEFAULT_TOKEN_MAX_AGE_SECONDS

	if (!Number.isSafeInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > maxAgeSeconds) {
		return false
	}

	const signatureBytes = decodeTokenSignature(rawSignature)

	if (!signatureBytes) return false

	const key = await importSigningKey(input.secret, "verify")

	return crypto.subtle.verify(
		"HMAC",
		key,
		signatureBytes,
		prefixTokenPayload(input.prefix, timestampSeconds, input.origin)
	)
}

function readPresentedAPIKey(headers: Headers): { kind: "auth" | "key"; presented: string; raw: string } | null {
	const direct = headers.get(API_KEY_HEADER)?.trim()

	if (direct) return { kind: "key", presented: direct, raw: direct }

	const authorization = headers.get("authorization")?.trim()

	if (authorization?.toLowerCase().startsWith("bearer ")) {
		const token = authorization.slice("bearer ".length).trim()

		return token ? { kind: "auth", presented: token, raw: authorization } : null
	}

	return null
}

/**
 * Runs edge admission checks on a raw `Request`, returning a rejection `Response`
 * (`401`, `403`, or `429`) or `null` when admitted.
 */
export async function checkEdgeAdmission(
	request: Request,
	options: EdgeAdmissionOptions = {}
): Promise<Response | null> {
	if (request.method === "OPTIONS") return null

	const origin = request.headers.get("origin")

	if (origin) {
		if (!isOriginAdmitted(origin, options.allowedOrigins)) {
			return jsonError(403, "origin not allowed")
		}
	} else if (!options.allowNonBrowser) {
		return jsonError(403, "origin not allowed")
	}

	if (options.apiKey) {
		const credential = readPresentedAPIKey(request.headers)

		if (!credential || !(await constantTimeEqual(credential.presented, options.apiKey))) {
			return jsonError(401, "invalid api key")
		}

		authenticatedRequestCredentials.set(request, { kind: credential.kind, value: credential.raw })
	}

	if (options.requestSigningSecret) {
		const token = request.headers.get(REQUEST_TOKEN_HEADER)?.trim()

		if (!token) return jsonError(403, "invalid request token")

		const path = new URL(request.url).pathname

		const valid = await verifyRequestToken({
			secret: options.requestSigningSecret,
			token,
			path,
			origin: origin ?? "",
			nowSeconds: options.nowSeconds?.(),
			maxAgeSeconds: options.tokenMaxAgeSeconds,
		})

		if (!valid) return jsonError(403, "invalid request token")
	}

	if (options.limiter) {
		const key = request.headers.get("cf-connecting-ip") ?? UNIDENTIFIED_CLIENT
		const { success } = await options.limiter.limit({ key })

		if (!success) {
			const retryAfter = String(options.limitPeriodSeconds ?? DEFAULT_LIMIT_PERIOD_SECONDS)

			return jsonError(429, "rate limited", { "Retry-After": retryAfter })
		}
	}

	return null
}

/**
 * Hono middleware enforcing {@link checkEdgeAdmission} on every matched route.
 */
export function createEdgeAdmissionMiddleware(options: EdgeAdmissionOptions = {}): MiddlewareHandler {
	return async (c, next) => {
		const rejected = await checkEdgeAdmission(c.req.raw, options)

		if (rejected) return rejected

		await next()
	}
}
