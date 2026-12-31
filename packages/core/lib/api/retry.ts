// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Bounded retry policy for `APIClient`, including RFC 9110 `Retry-After` parsing and Axios error classification.
 */

import { AxiosError, HttpStatusCode, isAxiosError } from "axios"

/**
 * HTTP status for rate limiting.
 */
const HTTP_TOO_MANY_REQUESTS = 429

/**
 * HTTP status for an origin timeout.
 */
const HTTP_REQUEST_TIMEOUT = 408

/**
 * First HTTP server-error status.
 */
const HTTP_SERVER_ERROR_MIN = 500

/**
 * Last HTTP server-error status.
 */
const HTTP_SERVER_ERROR_MAX = 599

/**
 * Maximum wait for `Retry-After`, also used when a present header cannot be parsed.
 */
export const MAX_RETRY_AFTER_MS = 60_000

/**
 * Default maximum attempts, including the initial request.
 */
export const DEFAULT_MAX_ATTEMPTS = 3

/**
 * Default base delay for the exponential backoff between attempts, in milliseconds.
 */
export const DEFAULT_BASE_RETRY_DELAY_MS = 500

/**
 * RFC 9110 delay-seconds syntax: one or more ASCII digits.
 */
const RETRY_AFTER_DELAY_SECONDS_PATTERN = /^\d+$/

/**
 * Require the `GMT` suffix before passing a value to lenient `Date.parse`.
 */
const HTTP_DATE_SUFFIX_PATTERN = /GMT$/

/**
 * How a client should treat one failed attempt.
 */
export interface RetryDirective {
	/**
	 * Whether this class of failure gets another attempt.
	 *
	 * `true` for 408/429/5xx and network-class failures such as connect errors,
	 * DNS errors, timeouts, or mid-body-transfer drops.
	 * `false` for 403/404/other non-transient statuses, caller-initiated cancels,
	 * or bodies that failed to decode.
	 */
	retryable: boolean
	/**
	 * The server-requested wait derived from a `Retry-After` response header, in milliseconds, or `null`
	 * when the header was absent (the caller should fall back to its own exponential backoff).
	 */
	retryAfterMs: number | null
}

/**
 * Parse a `Retry-After` header value — numeric `delay-seconds` or an http-date,
 * per RFC 9110 — into a clamped wait duration in ms.
 *
 * Returns `null` only when the header is absent.
 * When the header is present, this always returns a number: the parsed
 * (and {@linkcode MAX_RETRY_AFTER_MS}-clamped) value on success, or `MAX_RETRY_AFTER_MS`
 * itself when the value is present but matches neither valid form.
 *
 * See the constant's docstring for why unparseable fails open toward caution rather than speed.
 *
 * The HTTP-date branch compares against `now`, which defaults to wall-clock time (`Date.now()`).
 * Pass a clock's timestamp when tests drive virtual time deterministically.
 */
export function parseRetryAfterMs(header: string | null | undefined, now: number = Date.now()): number | null {
	if (!header) return null

	const trimmed = header.trim()

	if (RETRY_AFTER_DELAY_SECONDS_PATTERN.test(trimmed)) {
		return Math.min(Number(trimmed) * 1000, MAX_RETRY_AFTER_MS)
	}

	if (HTTP_DATE_SUFFIX_PATTERN.test(trimmed)) {
		const dateMs = Date.parse(trimmed)

		if (!Number.isNaN(dateMs)) {
			return Math.min(Math.max(dateMs - now, 0), MAX_RETRY_AFTER_MS)
		}
	}

	return MAX_RETRY_AFTER_MS
}

/**
 * Return whether the status is 408, 429, or in the 5xx range.
 * Other statuses are terminal.
 */
export function isRetryableStatus(status: number): boolean {
	if (status === HTTP_TOO_MANY_REQUESTS || status === HTTP_REQUEST_TIMEOUT) return true

	return status >= HTTP_SERVER_ERROR_MIN && status <= HTTP_SERVER_ERROR_MAX
}

/**
 * Read the `Retry-After` header from an Axios error's response, when present.
 *
 * Axios lower-cases response header names, but `AxiosHeaders` lookups are case-insensitive anyway.
 * The lower-case spelling is used for the plain-object shape a stubbed adapter may return.
 */
function retryAfterFrom(error: AxiosError): number | null {
	const headers = error.response?.headers

	if (!headers) return null

	const raw = (headers as Record<string, unknown>)["retry-after"] ?? (headers as Record<string, unknown>)["Retry-After"]

	return typeof raw === "string" || typeof raw === "number" ? parseRetryAfterMs(String(raw)) : null
}

/**
 * Classify one failed attempt.
 *
 * Determine whether to retry it.
 * Read the server's requested backoff when present.
 *
 * A dropped socket, DNS failure, request timeout, or mid-transfer body-read failure is retryable.
 * Bulk crawlers fetch multi-MB documents, where dropped sockets are more common than 503 responses.
 *
 * The standalone SEC client treated dropped sockets as terminal.
 *
 * A caller-initiated cancel (`ERR_CANCELED`, i.e. the caller's own `AbortSignal` fired) isn't retryable.
 * The caller asked us to stop.
 *
 * The retry classification treats caller cancellation as terminal.
 *
 * Axios reports its own `timeout` config as `econnaborted`/`etimedout`, so the two are distinguishable.
 */
export function classifyAxiosFailure(error: unknown): RetryDirective {
	if (!isAxiosError(error)) return { retryable: false, retryAfterMs: null }

	const retryAfterMs = retryAfterFrom(error)

	if (error.response) {
		const { status } = error.response

		// A 2xx status on an error means the body failed after the headers arrived, a mid-transfer drop.
		if (status >= HttpStatusCode.Ok && status < HttpStatusCode.MultipleChoices) return { retryable: true, retryAfterMs }

		return { retryable: isRetryableStatus(status), retryAfterMs }
	}

	// No response at all: a network-class failure, unless the caller cancelled it themselves.
	return { retryable: error.code !== AxiosError.ERR_CANCELED, retryAfterMs }
}

/**
 * Retry configuration for {@linkcode APIClient}.
 *
 * Pass `true` to accept every default.
 *
 * Retry is opt-in.
 * An `APIClient` without this option makes exactly one attempt.
 *
 * The existing `TileAPI` consumer uses that behavior.
 * A repo-wide default would silently multiply every caller's failure latency.
 */
export interface RetryOptions {
	/**
	 * Total attempts, including the first, before giving up.
	 *
	 * A stated ceiling rather than "until it works".
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_ATTEMPTS}
	 */
	maxAttempts?: number
	/**
	 * Base delay for the exponential backoff, in milliseconds.
	 *
	 * Attempt `n`'s wait is `baseDelayMs * 2^(n-1)`, unless the response includes a `Retry-After` header.
	 * The client honors that delay instead.
	 *
	 * @defaultValue {@linkcode DEFAULT_BASE_RETRY_DELAY_MS}
	 */
	baseDelayMs?: number
}

/**
 * A fully-resolved retry policy — {@linkcode RetryOptions} with every default filled in.
 */
export interface ResolvedRetryPolicy {
	maxAttempts: number
	baseDelayMs: number
}

/**
 * Fill in {@linkcode RetryOptions}' defaults.
 *
 * `null` (the absent option) resolves to a single attempt — no retry.
 */
export function resolveRetryPolicy(options: RetryOptions | boolean | null): ResolvedRetryPolicy {
	if (!options) return { maxAttempts: 1, baseDelayMs: DEFAULT_BASE_RETRY_DELAY_MS }

	const provided = options === true ? {} : options

	return {
		maxAttempts: Math.max(1, provided.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
		baseDelayMs: provided.baseDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS,
	}
}

/**
 * The wait before attempt `attempt + 1`, given the directive from attempt `attempt` (1-based).
 *
 * A server-supplied `Retry-After` always wins over the exponential default.
 */
export function retryDelayMs(attempt: number, directive: RetryDirective, policy: ResolvedRetryPolicy): number {
	return directive.retryAfterMs ?? policy.baseDelayMs * 2 ** (attempt - 1)
}

/**
 * Options for {@linkcode boundedBackoffDelayMs}.
 */
export interface BoundedBackoffOptions {
	/**
	 * Base delay for exponential backoff, in milliseconds.
	 */
	baseDelayMs: number
	/**
	 * Upper bound on the computed wait, in milliseconds.
	 *
	 * @defaultValue {@linkcode MAX_RETRY_AFTER_MS}
	 */
	maxDelayMs?: number
	/**
	 * Random number generator returning a value in `[0, 1)` for equal jitter.
	 *
	 * @defaultValue `Math.random`
	 */
	random?: () => number
}

/**
 * Compute a bounded wait before attempt `attempt + 1` (1-based).
 *
 * A server-supplied `retryAfterMs` wins and is clamped to `[0, maxDelayMs]`.
 * Otherwise the delay grows exponentially as `baseDelayMs * 2^(attempt - 1)`,
 * is capped at `maxDelayMs`, and applies equal jitter in `[0.5 * capped, capped]`
 * so concurrent callers do not retry in lockstep.
 */
export function boundedBackoffDelayMs(
	attempt: number,
	retryAfterMs: number | null,
	options: BoundedBackoffOptions
): number {
	const ceiling = options.maxDelayMs ?? MAX_RETRY_AFTER_MS

	if (retryAfterMs != null) {
		return Math.min(Math.max(retryAfterMs, 0), ceiling)
	}

	const exponential = Math.min(options.baseDelayMs * 2 ** Math.max(attempt - 1, 0), ceiling)
	const draw = Math.min(Math.max((options.random ?? Math.random)(), 0), 1)

	return Math.round(exponential * (0.5 + 0.5 * draw))
}
