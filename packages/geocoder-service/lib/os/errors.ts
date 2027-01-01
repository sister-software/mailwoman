// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Shared types, error mapping, and request-building helpers for the code-only Ordnance Survey API clients.
 */

import type { IRuntimeLogger } from "@mailwoman/logger"
import type { ClockLike } from "@mailwoman/sdk/async/clock"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import {
	API_CLIENT_DEFAULTS,
	type APIClientConfig,
	isTransientResourceError,
	ResourceErrorKind,
	resourceErrorKind,
} from "@mailwoman/transport"

/**
 * Default base URL for Ordnance Survey Data Hub APIs.
 *
 * @public
 */
export const DEFAULT_OS_API_BASE_URL = "https://api.os.uk"

/**
 * Default per-request timeout in milliseconds for Ordnance Survey API calls.
 *
 * @public
 */
export const DEFAULT_OS_API_TIMEOUT_MS = 10_000

/**
 * Default license identifier recorded on delegated `OS Places API` results.
 *
 * @public
 */
export const OS_PLACES_LICENSE = "LicenseRef-OrdnanceSurvey-Customer"

/**
 * Default attribution notice recorded on delegated `OS Places API` results.
 *
 * @public
 */
export const OS_PLACES_ATTRIBUTION = "Contains OS data © Crown copyright and database right (OS Places API)"

/**
 * OpenData license identifier for `OS Linked Identifiers API`.
 *
 * @public
 */
export const OS_LINKED_IDENTIFIERS_LICENSE = "OGL-UK-3.0"

/**
 * Attribution notice for `OS Linked Identifiers API`.
 *
 * @public
 */
export const OS_LINKED_IDENTIFIERS_ATTRIBUTION =
	"Contains OS data © Crown copyright and database right (OS Linked Identifiers API)"

/**
 * How a customer-supplied Ordnance Survey Data Hub API key is transmitted on requests.
 *
 * @public
 */
export const OSAuthMode = {
	/**
	 * Send the API key in the `key` request header, as documented by OS Data Hub.
	 */
	Header: "header",
	/**
	 * Send the API key as the `key` query parameter.
	 */
	Query: "query",
} as const

/**
 * Supported API-key transport modes for Ordnance Survey HTTP clients.
 *
 * @public
 */
export type OSAuthMode = (typeof OSAuthMode)[keyof typeof OSAuthMode]

/**
 * Typed error categories raised by the Ordnance Survey API clients.
 *
 * @public
 */
export const OSAPIErrorCode = {
	Unauthorized: "unauthorized",
	Forbidden: "forbidden",
	NotFound: "not_found",
	BadRequest: "bad_request",
	RateLimited: "rate_limited",
	ServerError: "server_error",
	Timeout: "timeout",
	NetworkError: "network_error",
	InvalidResponse: "invalid_response",
	Aborted: "aborted",
} as const

/**
 * Typed error code union for {@linkcode OSAPIError}.
 *
 * @public
 */
export type OSAPIErrorCode = (typeof OSAPIErrorCode)[keyof typeof OSAPIErrorCode]

/**
 * Options for constructing an {@linkcode OSAPIError}.
 *
 * @public
 */
export interface OSAPIErrorOptions {
	code: OSAPIErrorCode
	message: string
	endpoint: string
	status?: number | null
	retryable?: boolean
	cause?: unknown
}

/**
 * Structured error thrown by the Ordnance Survey HTTP clients on authentication,
 * rate-limit, server, timeout, network, abort, or payload-validation failures.
 *
 * @public
 */
export class OSAPIError extends Error {
	public readonly code: OSAPIErrorCode
	public readonly status: number | null
	public readonly endpoint: string
	public readonly retryable: boolean

	constructor(options: OSAPIErrorOptions) {
		super(options.message, options.cause != null ? { cause: options.cause } : undefined)

		this.name = "OSAPIError"
		this.code = options.code
		this.status = options.status ?? null
		this.endpoint = options.endpoint
		this.retryable = options.retryable ?? false
	}
}

/**
 * Shared configuration accepted by all Ordnance Survey API client constructors.
 *
 * @public
 */
export interface OSClientOptions {
	/**
	 * Customer-supplied Ordnance Survey Data Hub API key.
	 */
	apiKey: string
	/**
	 * Base URL for requests, overridable for a local mock server or proxy.
	 *
	 * @defaultValue {@linkcode DEFAULT_OS_API_BASE_URL}
	 */
	baseURL?: string
	/**
	 * Whether to transmit `apiKey` as the `key` HTTP header or as a `key` query parameter.
	 *
	 * @defaultValue {@linkcode OSAuthMode.Header}
	 */
	authMode?: OSAuthMode
	/**
	 * Per-attempt timeout in milliseconds.
	 *
	 * @defaultValue {@linkcode DEFAULT_OS_API_TIMEOUT_MS}
	 */
	timeoutMs?: number
	/**
	 * Total attempts including the initial request for retryable HTTP and network failures.
	 *
	 * @defaultValue `1`
	 */
	maxAttempts?: number
	/**
	 * Base exponential backoff delay in milliseconds when `maxAttempts > 1`.
	 */
	baseRetryDelayMs?: number
	/**
	 * Optional minimum spacing between requests in milliseconds.
	 */
	minRequestIntervalMs?: number
	/**
	 * Optional clock injected for deterministic pacing and retry tests.
	 */
	clock?: ClockLike
	/**
	 * Optional logger for underlying `APIClient` diagnostics.
	 */
	logger?: IRuntimeLogger
}

/**
 * Per-call request controls supported by every Ordnance Survey client method.
 *
 * @public
 */
export interface OSRequestOptions {
	/**
	 * Abort signal cancelling the request.
	 */
	signal?: AbortSignal
}

/**
 * Internal resolved configuration stored on an Ordnance Survey `APIClient` subclass.
 */
export interface OSAPIClientConfig extends APIClientConfig {
	apiKey: string
	baseURL: string
	authMode: OSAuthMode
	timeoutMs: number
}

const HTTP_BAD_REQUEST = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR_MIN = 500
const HTTP_BAD_GATEWAY = 502

/**
 * Normalizes and validates an Ordnance Survey client's base URL, stripping trailing slashes.
 */
export function normalizeOSBaseURL(rawBaseURL: string | undefined): string {
	const candidate = (rawBaseURL ?? DEFAULT_OS_API_BASE_URL).trim()

	let parsed: URL

	try {
		parsed = new URL(candidate)
	} catch (error) {
		throw new OSAPIError({
			code: OSAPIErrorCode.BadRequest,
			message: `Invalid Ordnance Survey baseURL "${candidate}".`,
			endpoint: candidate,
			cause: error,
		})
	}

	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new OSAPIError({
			code: OSAPIErrorCode.BadRequest,
			message: `Ordnance Survey baseURL must use http or https; received "${parsed.protocol}".`,
			endpoint: candidate,
		})
	}

	return parsed.toString().replace(/\/+$/u, "")
}

/**
 * Builds the `APIClient` configuration shared by all Ordnance Survey HTTP clients.
 */
export function buildOSAPIClientConfig(displayName: string, options: OSClientOptions): OSAPIClientConfig {
	const apiKey = options.apiKey.trim()

	if (!apiKey) {
		throw new OSAPIError({
			code: OSAPIErrorCode.Unauthorized,
			message: `${displayName}: apiKey must be a non-empty string.`,
			endpoint: options.baseURL ?? DEFAULT_OS_API_BASE_URL,
		})
	}

	const baseURL = normalizeOSBaseURL(options.baseURL)
	const authMode = options.authMode ?? OSAuthMode.Header
	const timeoutMs = options.timeoutMs ?? DEFAULT_OS_API_TIMEOUT_MS
	const maxAttempts = Math.max(1, options.maxAttempts ?? 1)

	return {
		displayName,
		apiKey,
		baseURL,
		authMode,
		timeoutMs,
		minRequestIntervalMs: options.minRequestIntervalMs,
		clock: options.clock,
		logger: options.logger,
		retry:
			maxAttempts > 1
				? {
						maxAttempts,
						baseDelayMs: options.baseRetryDelayMs ?? API_CLIENT_DEFAULTS.baseRetryDelayMs,
					}
				: false,
		axios: {
			baseURL,
			timeout: timeoutMs,
			responseType: "json",
			headers: {
				Accept: "application/json, application/geo+json",
				...(authMode === OSAuthMode.Header ? { key: apiKey } : {}),
			},
			// Strict JSON parsing ensures malformed upstream bodies raise a payload error
			// instead of returning raw text that downstream validators would see as a string.
			transitional: { silentJSONParsing: false },
		},
	}
}

/**
 * Appends the `key` query parameter when the client is configured for query-parameter authentication.
 */
export function attachOSQueryAuth(
	params: Record<string, string | number | undefined>,
	config: Pick<OSAPIClientConfig, "apiKey" | "authMode">
): Record<string, string | number | undefined> {
	if (config.authMode === OSAuthMode.Query) {
		return { ...params, key: config.apiKey }
	}

	return params
}

/**
 * Removes any `key` query parameter from a URL string before placing it in an error message.
 */
export function redactOSKeyFromURL(rawURL: string): string {
	try {
		const parsed = new URL(rawURL)

		if (parsed.searchParams.has("key")) {
			parsed.searchParams.set("key", "[redacted]")
		}

		return parsed.toString()
	} catch {
		return rawURL.replaceAll(/([?&]key=)[^&]*/giu, "$1[redacted]")
	}
}

/**
 * Removes customer API-key headers from a `ResourceError`'s wrapped Axios cause before rethrowing.
 */
function redactOSKeyFromCause(error: unknown): void {
	if (!(error instanceof ResourceError) || typeof error.cause !== "object" || error.cause == null) return

	const cause = error.cause as {
		config?: { headers?: Record<string, unknown>; params?: Record<string, unknown>; url?: string }
		response?: { config?: { headers?: Record<string, unknown>; params?: Record<string, unknown>; url?: string } }
	}

	for (const config of [cause.config, cause.response?.config]) {
		if (!config) continue

		if (config.headers) {
			for (const headerName of Object.keys(config.headers)) {
				if (headerName.toLowerCase() === "key") {
					config.headers[headerName] = "[redacted]"
				}
			}
		}

		if (config.params && "key" in config.params) {
			config.params["key"] = "[redacted]"
		}

		if (typeof config.url === "string") {
			config.url = redactOSKeyFromURL(config.url)
		}
	}
}

/**
 * Maps an error thrown by `APIClient` into a typed {@linkcode OSAPIError}.
 */
export function mapOSAPIClientError(error: unknown, endpoint: string, signal?: AbortSignal): OSAPIError {
	if (error instanceof OSAPIError) return error

	const safeEndpoint = redactOSKeyFromURL(endpoint)

	redactOSKeyFromCause(error)

	if (signal?.aborted) {
		return new OSAPIError({
			code: OSAPIErrorCode.Aborted,
			message: `Ordnance Survey API request to ${safeEndpoint} was aborted by caller.`,
			endpoint: safeEndpoint,
			status: null,
			retryable: false,
			cause: error,
		})
	}

	if (error instanceof ResourceError) {
		const kind = resourceErrorKind(error)
		const reason = error.name.split(":")[2] ?? ""
		const safeMessage = redactOSKeyFromURL(error.message)

		if (kind === ResourceErrorKind.Request && reason === "canceled") {
			return new OSAPIError({
				code: OSAPIErrorCode.Aborted,
				message: `Ordnance Survey API request to ${safeEndpoint} was canceled.`,
				endpoint: safeEndpoint,
				status: null,
				retryable: false,
				cause: error,
			})
		}

		if (kind === ResourceErrorKind.Payload) {
			return new OSAPIError({
				code: OSAPIErrorCode.InvalidResponse,
				message: `Ordnance Survey API returned malformed JSON from ${safeEndpoint}: ${safeMessage}`,
				endpoint: safeEndpoint,
				status: HTTP_BAD_GATEWAY,
				retryable: false,
				cause: error,
			})
		}

		if (kind === ResourceErrorKind.Network) {
			if (reason === "timeout") {
				return new OSAPIError({
					code: OSAPIErrorCode.Timeout,
					message: `Ordnance Survey API request to ${safeEndpoint} timed out.`,
					endpoint: safeEndpoint,
					status: error.status,
					retryable: true,
					cause: error,
				})
			}

			return new OSAPIError({
				code: OSAPIErrorCode.NetworkError,
				message: `Ordnance Survey API network error for ${safeEndpoint}: ${safeMessage}`,
				endpoint: safeEndpoint,
				status: error.status,
				retryable: true,
				cause: error,
			})
		}

		if (error.status === HTTP_UNAUTHORIZED) {
			return new OSAPIError({
				code: OSAPIErrorCode.Unauthorized,
				message: `Ordnance Survey API rejected authentication (401) for ${safeEndpoint}.`,
				endpoint: safeEndpoint,
				status: HTTP_UNAUTHORIZED,
				retryable: false,
				cause: error,
			})
		}

		if (error.status === HTTP_FORBIDDEN) {
			return new OSAPIError({
				code: OSAPIErrorCode.Forbidden,
				message: `Ordnance Survey API refused access (403) for ${safeEndpoint}.`,
				endpoint: safeEndpoint,
				status: HTTP_FORBIDDEN,
				retryable: false,
				cause: error,
			})
		}

		if (error.status === HTTP_NOT_FOUND) {
			return new OSAPIError({
				code: OSAPIErrorCode.NotFound,
				message: `Ordnance Survey API returned 404 Not Found for ${safeEndpoint}.`,
				endpoint: safeEndpoint,
				status: HTTP_NOT_FOUND,
				retryable: false,
				cause: error,
			})
		}

		if (error.status === HTTP_TOO_MANY_REQUESTS) {
			return new OSAPIError({
				code: OSAPIErrorCode.RateLimited,
				message: `Ordnance Survey API rate limit exceeded (429) for ${safeEndpoint}.`,
				endpoint: safeEndpoint,
				status: HTTP_TOO_MANY_REQUESTS,
				retryable: true,
				cause: error,
			})
		}

		if (error.status >= HTTP_SERVER_ERROR_MIN) {
			return new OSAPIError({
				code: OSAPIErrorCode.ServerError,
				message: `Ordnance Survey API server error (${error.status}) for ${safeEndpoint}.`,
				endpoint: safeEndpoint,
				status: error.status,
				retryable: isTransientResourceError(error),
				cause: error,
			})
		}

		return new OSAPIError({
			code: OSAPIErrorCode.BadRequest,
			message: `Ordnance Survey API request failed (${error.status}) for ${safeEndpoint}: ${safeMessage}`,
			endpoint: safeEndpoint,
			status: error.status >= HTTP_BAD_REQUEST ? error.status : null,
			retryable: false,
			cause: error,
		})
	}

	const message = error instanceof Error ? redactOSKeyFromURL(error.message) : String(error)

	return new OSAPIError({
		code: OSAPIErrorCode.NetworkError,
		message: `Ordnance Survey API request failed for ${safeEndpoint}: ${message}`,
		endpoint: safeEndpoint,
		status: null,
		retryable: false,
		cause: error,
	})
}

/**
 * Reads an optional non-empty string field from an untrusted Ordnance Survey API payload.
 */
export function readOSStringField(record: Record<string, unknown>, key: string): string | null {
	const value = record[key]

	if (typeof value === "number" && Number.isFinite(value)) return String(value)

	if (typeof value !== "string") return null

	const trimmed = value.trim()

	return trimmed.length ? trimmed : null
}

/**
 * Reads an optional finite numeric field from an untrusted Ordnance Survey API payload.
 */
export function readOSNumberField(record: Record<string, unknown>, key: string): number | null {
	const value = record[key]

	if (typeof value === "number" && Number.isFinite(value)) return value

	if (typeof value === "string" && value.trim().length) {
		const parsed = Number(value)

		return Number.isFinite(parsed) ? parsed : null
	}

	return null
}
