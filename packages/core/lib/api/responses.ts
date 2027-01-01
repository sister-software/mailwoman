// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   API response utilities.
 */

import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { AxiosError, HttpStatusCode, isAxiosError } from "axios"
import type { StatusCodes } from "http-status-codes"

import { isRetryableStatus } from "#api/retry"

/**
 * Whether an http status is a 2xx success.
 *
 * Exists so a caller that opts out of throwing — `validateStatus: () => true`,
 * for a graceful non-2xx path — can still ask the question by name.
 * Written against axios's own `HttpStatusCode` because this package already owns that dependency.
 *
 * A consumer package spelling `>= 200 && < 300` inline would either name two bare
 * thresholds or take an undeclared dependency to avoid it.
 */
export function isSuccessStatus(status: number): boolean {
	return status >= HttpStatusCode.Ok && status < HttpStatusCode.MultipleChoices
}

/**
 * A response container, wrapping the actual response body.
 */
export interface ResponseContainer<Body> {
	data: Body
}

export type ResponseLike<Body> = ResponseContainer<Body> | Body

/**
 * Type-helper to pluck the response body, possibly from within an Axios response.
 *
 * This is useful when normalizing a new Axios response and a cached local response.
 *
 * @internal
 */
export type ExtractResponseData<T> = T extends ResponseContainer<infer Body> ? Body : T

function isResponseContainer<Body>(responseContainer: ResponseLike<Body>): responseContainer is ResponseContainer<Body>
function isResponseContainer<Body>(body: Body): body is Body

function isResponseContainer<Body>(input: ResponseLike<Body>): input is ResponseContainer<Body> {
	return typeof input === "object" && input !== null && "data" in input
}

/**
 * Helper function to pluck the response body from an Axios response.
 */
function pluckResponseBody<Body>(responseContainer: ResponseContainer<Body>): Body
function pluckResponseBody<Body>(rawBody: Body): Body

function pluckResponseBody<Body>(input: ResponseContainer<Body> | Body): Body {
	if (isResponseContainer(input)) return input.data

	return input
}

/**
 * Type-helper to recursively pluck the `data` property from a response body.
 *
 * This is useful when an API nests the actual response body within a `data` property.
 *
 * @internal
 */
export type ExtractResponseBodyData<Body> = Body extends {
	data: infer Data
}
	? ExtractResponseBodyData<Data>
	: Body

/**
 * Helper function to recursively pluck the `data` property from a response body.
 *
 * This is useful when an API nests the actual response body within a `data` property.
 *
 * @internal
 */
export function pluckResponseData<Body>(responseContainer: ResponseContainer<Body>): ExtractResponseBodyData<Body>

export function pluckResponseData<Body>(input: ResponseContainer<Body> | Body): ExtractResponseBodyData<Body> {
	const body = pluckResponseBody(input)

	if (isResponseContainer(body)) return pluckResponseData(body)

	return body as ExtractResponseBodyData<Body>
}

/**
 * The `kind` component of a {@linkcode ResourceError}'s `(source, kind, reason)` URN,
 * as produced by {@linkcode delegateAxiosError}.
 *
 * This is the axis {@linkcode isTransientResourceError} branches on, so a caller
 * never has to pattern-match an error message.
 */
export const ResourceErrorKind = {
	/**
	 * The request never reached an http response: a connect failure, a DNS failure,
	 * a timeout, or a body read that died mid-transfer.
	 */
	Network: "network",
	/**
	 * An HTTP response came back with a failing status.
	 */
	Response: "response",
	/**
	 * The request was rejected before (or independently of) the network —
	 * a caller-initiated cancel, a malformed config.
	 *
	 * Never transient: re-issuing the identical request can only fail identically.
	 */
	Request: "request",
	/**
	 * A response arrived with a success status, but its body couldn't be decoded into the requested
	 * type — the classic case being an upstream that serves an html error page under a 200.
	 *
	 * This failure is terminal because retrying an unchanged bad body cannot help.
	 * A client that treated it as retryable would spend its whole attempt budget
	 * re-downloading the same broken payload.
	 */
	Payload: "payload",
} as const

/**
 * The `kind` component of a {@linkcode ResourceError}'s URN.
 */
export type ResourceErrorKind = (typeof ResourceErrorKind)[keyof typeof ResourceErrorKind]

/**
 * The `source` component present in every URN in this module — the implementation that produced the failure.
 */
const RESOURCE_ERROR_SOURCE = "axios"

/**
 * The URN component separator {@linkcode ResourceError} joins segments with.
 */
const URN_SEPARATOR = ":"

/**
 * The `kind` component of `error`'s URN, or `null` when it isn't a {@linkcode ResourceError} carrying one.
 *
 * Exposed so a caller can assert on the taxonomy directly (`kind === ResourceErrorKind.Network`)
 * instead of splitting the URN — or, worse, matching on `message` prose — at the call site.
 */
export function resourceErrorKind(error: unknown): ResourceErrorKind | null {
	if (!(error instanceof ResourceError)) return null

	const [, kind] = error.name.split(URN_SEPARATOR)

	switch (kind) {
		case ResourceErrorKind.Network:
		case ResourceErrorKind.Response:
		case ResourceErrorKind.Request:
		case ResourceErrorKind.Payload:
			return kind
		default:
			return null
	}
}

/**
 * Whether `error` is the kind of failure a caller should requeue rather than give up on.
 *
 * Every network-class failure (connect, DNS, timeout, mid-transfer drop)
 * and every transient http status (408/429/5xx).
 *
 * This stays `true` even after a client exhausted its own bounded attempts:
 * the client's ceiling is a statement about one call, while a caller's requeue is a new,
 * separate attempt budget minutes or hours later.
 * Callers branch on this plus {@linkcode ResourceError.status} — 404 to skip,
 * 403 to abort — and never on message text.
 */
export function isTransientResourceError(error: unknown): boolean {
	if (!(error instanceof ResourceError)) return false

	switch (resourceErrorKind(error)) {
		case ResourceErrorKind.Network:
			return true
		case ResourceErrorKind.Response:
			return isRetryableStatus(error.status)
		default:
			return false
	}
}

/**
 * Build a {@linkcode ResourceError} carrying the `(source, kind, reason)` URN
 * and the originating `AxiosError` as its `cause`, so a debugger keeps the full Axios
 * context (config, request, response) that the mapped error summarizes.
 */
function taggedResourceError(
	cause: AxiosError,
	status: number,
	message: string,
	kind: ResourceErrorKind,
	reason: string
): ResourceError {
	const resourceError = ResourceError.from(status as StatusCodes, message, RESOURCE_ERROR_SOURCE, kind, reason)

	resourceError.cause = redactAxiosCredentials(cause)

	return resourceError
}

/**
 * The request headers whose values are credentials.
 */
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "cookie", "x-api-key"] as const

/**
 * Replaces credential header values on an Axios error's request configs, and drops its request objects.
 *
 * An uncaught error prints its `cause` in full, config included, so a bearer token
 * in `config.headers` reached the terminal and the session log.
 * The Node `ClientRequest` on `request` holds the sent header block as a string, so it is removed.
 *
 * Status, URL, method and the response body stay for a debugger.
 */
function redactAxiosCredentials(error: AxiosError): AxiosError {
	for (const config of [error.config, error.response?.config]) {
		const headers = config?.headers as Record<string, unknown> | undefined

		if (!headers) continue

		for (const name of Object.keys(headers)) {
			if ((CREDENTIAL_HEADERS as readonly string[]).includes(name.toLowerCase())) {
				headers[name] = "[redacted]"
			}
		}
	}

	error.request = undefined

	if (error.response) {
		error.response.request = undefined
	}

	return error
}

/**
 * The `reason` component for a failing http status, chosen so the common branches a
 * caller cares about are nameable without re-deriving them from the number.
 */
function responseReason(status: number): string {
	switch (status) {
		case HttpStatusCode.Unauthorized:
			return "unauthorized"
		case HttpStatusCode.Forbidden:
			return "forbidden"
		case HttpStatusCode.NotFound:
			return "not-found"
		case HttpStatusCode.TooManyRequests:
			return "rate-limited"
		default:
			return isRetryableStatus(status) ? "server-error" : "status"
	}
}

/**
 * Delegate Axios errors to an appropriate error handler.
 *
 * Always throws — every failure past this point is a {@linkcode ResourceError} carrying a numeric
 * `status`, a `(source, kind, reason)` URN on `name`, and the originating `AxiosError` on `cause`.
 * A non-Axios error is rethrown untouched.
 *
 * What changed, measured rather than recalled: a differential against `98c4dda1` across
 * 18 failure shapes in the exact `TileAPI` configuration found 16 of them changed,
 * where the original claim identified two.
 *
 * - Every responseless failure (`ERR_NETWORK`, `econnrefused`, `econnreset`, `econnaborted`,
 *   `etimedout`, `ERR_CANCELED`) used to collapse into a uniform 500.
 *   They now split into 503 / 504 / 400 by cause.
 *   `ERR_CANCELED` changes from transient to terminal.
 *   A caller who cancelled shouldn't requeue.
 * - Every non-401 http status used to rethrow the raw `AxiosError`, so `status`-based branching
 *   (404 → skip, 403 → abort) had to reach into `error.response`. 401's own message and URN changed too.
 *
 * The earlier claim that `econnaborted`/`etimedout`/`ERR_CANCELED` resolved the chain with
 * `undefined` was wrong for every shape axios produces: the old `if (!response) throw` ran
 * before that `switch`, and axios never attaches a `response` to a timeout
 * or a cancellation, so a real one threw `axios:response:missing` 500 —
 * a misclassified 500 rather than a `TypeError` at the caller.
 * The `return` arms remained reachable through a constructed error shape.
 *
 * A response had to be present to enter the `switch`.
 * An error carrying both a `response` and `econnaborted` did resolve with `undefined`.
 *
 * Stock adapters never pair those, but this repo's own `axiosLikeError(message, code, config, response)`
 * helper builds that shape in one argument.
 * No regression follows from any of this.
 *
 * The sole call site has no `.catch`, and every shape that rejects now also rejected before.
 *
 * @internal
 */
export async function delegateAxiosError(error: unknown): Promise<never> {
	if (!isAxiosError(error)) throw error

	const { response, code: networkErrorCode } = error

	if (response) {
		const { status } = response

		// A success status that still produced an error means the status was fine and the body was
		// not — Axios's `transformResponse` rejecting an unparseable JSON payload, for example.
		// That's a different failure from "the server said 500", and a different retry answer.
		if (status >= HttpStatusCode.Ok && status < HttpStatusCode.MultipleChoices) {
			throw taggedResourceError(
				error,
				HttpStatusCode.BadGateway,
				`Response body could not be decoded (${status} from ${error.config?.url ?? "unknown URL"}): ${error.message}`,
				ResourceErrorKind.Payload,
				"unreadable"
			)
		}

		throw taggedResourceError(
			error,
			status,
			`${status} ${response.statusText || ""}`.trim() || `HTTP ${status}`,
			ResourceErrorKind.Response,
			responseReason(status)
		)
	}

	if (networkErrorCode === AxiosError.ERR_CANCELED) {
		throw taggedResourceError(
			error,
			HttpStatusCode.BadRequest,
			"The request was canceled by its caller.",
			ResourceErrorKind.Request,
			"canceled"
		)
	}

	if (networkErrorCode === AxiosError.ECONNABORTED || networkErrorCode === AxiosError.ETIMEDOUT) {
		throw taggedResourceError(
			error,
			HttpStatusCode.GatewayTimeout,
			`The request timed out before a response arrived (${error.config?.url ?? "unknown URL"}).`,
			ResourceErrorKind.Network,
			"timeout"
		)
	}

	if (networkErrorCode === "ENOTFOUND") {
		// deliberately no connectivity probe.
		// An earlier version issued a live `head` here to word the message as "are we
		// connected to the internet?" rather than "couldn't resolve host".
		// It cost one unbounded, un-timed-out request per exhausted DNS failure —
		// with a never-settling `fetch` the client never settled at all —
		// and no test could reach it: deleting the whole branch caused 0 of 269 failures,
		// The hermetic no-live-network harness also failed to detect it.
		// The probe swallowed its synchronously-throwing `fetch` stub into `false`.
		// The guard could catch the probe failure only if the probe preserved the thrown error.
		// Both branches produce the same classification: network-class and transient.
		// The connectivity probe changed only the message string.
		throw taggedResourceError(
			error,
			HttpStatusCode.ServiceUnavailable,
			`Could not resolve host (${error.config?.url ?? "unknown URL"}).`,
			ResourceErrorKind.Network,
			"unreachable"
		)
	}

	if (!networkErrorCode) {
		throw taggedResourceError(
			error,
			HttpStatusCode.InternalServerError,
			"Internal Server Error",
			ResourceErrorKind.Response,
			"missing"
		)
	}

	// Everything left reached no response and wasn't cancelled: a dropped socket,
	// a refused connection, a TLS failure, a body read that died mid-transfer.
	// Each of these is network-class and is retried.
	throw taggedResourceError(
		error,
		HttpStatusCode.ServiceUnavailable,
		`Service Unavailable (${networkErrorCode}): ${error.message}`,
		ResourceErrorKind.Network,
		"unavailable"
	)
}
