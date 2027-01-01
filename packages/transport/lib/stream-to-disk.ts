// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   Stream one large file to disk through a `.part` rename, so an interrupted
 *   transfer can never present as a complete file.
 *
 *   Raw `fetch` is deliberate.
 *   `APIClient` serves small, repeated requests.
 *   A multi-hundred-megabyte stream doesn't fit that use.
 */

import { openWriteStream, pipeline, Readable } from "@mailwoman/platform-node/fs/streams"
import { movePath, removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { type ClockLike, systemClock } from "@mailwoman/sdk/async/clock"
import type { PathBuilderLike } from "path-ts"

import { rangedResponseTotal } from "#content-range"
import {
	boundedBackoffDelayMs,
	DEFAULT_BASE_RETRY_DELAY_MS,
	DEFAULT_MAX_ATTEMPTS,
	isRetryableStatus,
	MAX_RETRY_AFTER_MS,
	parseRetryAfterMs,
	type RetryOptions,
} from "#retry"

const DEFAULT_PROGRESS_STRIDE_BYTES = 16 * 1024 * 1024

/**
 * The status a host answers a satisfied byte-range request with (RFC 9110 §15.3.7).
 */
const HTTP_PARTIAL_CONTENT = 206

/**
 * Retry policy for {@linkcode streamToDisk}.
 *
 * Extends {@linkcode RetryOptions} with an upper bound on exponential backoff.
 */
export interface StreamRetryOptions extends RetryOptions {
	/**
	 * Upper bound on backoff and `Retry-After` waits, in milliseconds.
	 *
	 * @defaultValue {@linkcode MAX_RETRY_AFTER_MS}
	 */
	maxDelayMs?: number
}

/**
 * Details passed to {@linkcode StreamToDiskOptions.onRetry} before a retry sleep begins.
 * @public
 */
export interface StreamRetryEvent {
	/**
	 * The 1-based attempt number that failed.
	 */
	attempt: number
	/**
	 * Total attempts permitted by the retry policy.
	 */
	maxAttempts: number
	/**
	 * The wait duration scheduled before the next attempt, in milliseconds.
	 */
	delayMs: number
	/**
	 * The HTTP status code when the server responded, or `null` for a transport error.
	 */
	status: number | null
	/**
	 * The failure thrown by the attempt.
	 */
	error: unknown
}

export interface StreamToDiskOptions {
	url: string
	destination: PathBuilderLike
	context: string
	/**
	 * Extra request headers.
	 *
	 * The public data bucket's WAF refuses an unranged GET, so its consumer sends `range: bytes=0-`.
	 */
	headers?: Record<string, string>
	onProgress?: (message: string) => void
	/**
	 * Receives the bytes on disk after each chunk, counting any resumed offset,
	 * and the object's total length when the response states it, else `null`.
	 *
	 * A caller that passes it draws the count itself, so {@link onProgress} receives no stride lines.
	 */
	onBytes?: (received: number, total: number | null) => void
	/**
	 * Receives every chunk in order as it is written.
	 *
	 * A caller hashes the bytes in the same pass rather than reading a multi-gigabyte file back.
	 */
	onChunk?: (chunk: Uint8Array) => void
	/**
	 * Receives the OK response before its body is read.
	 *
	 * A caller records a header such as `Last-Modified`, which dates the bytes.
	 */
	onResponse?: (response: Response) => void
	progressStrideBytes?: number
	/**
	 * What this host's non-OK status means, appended to the refusal: the soil download service answers 400
	 * rather than 404 for a version date it doesn't hold, so a bare status would misdirect a reader.
	 */
	describeStatus?: (status: number) => string | undefined
	/**
	 * Where the bytes accumulate before the final rename.
	 * Defaults to `<destination>.part`.
	 */
	partialPath?: string
	/**
	 * The number of bytes already in {@link partialPath} to continue after.
	 *
	 * The request asks for `bytes=<resumeFrom>-` and appends the response.
	 * A response other than a 206 starting at that byte raises {@link ResumeRefusedError}
	 * and leaves the partial file as it was.
	 *
	 * The caller decides beforehand that the partial bytes belong to the same remote object.
	 */
	resumeFrom?: number
	/**
	 * Keep the partial file after a failed transfer so a later call can resume it.
	 * By default a failure removes it.
	 */
	retainPartial?: boolean
	/**
	 * Cancels the transfer.
	 */
	signal?: AbortSignal
	/**
	 * Opt-in bounded retry for transient HTTP statuses (408, 429, 5xx) and transport failures.
	 *
	 * Honors `Retry-After` (delta-seconds and HTTP-date) when present.
	 * Falls back to bounded exponential backoff with equal jitter when absent.
	 * When omitted or `false`, `streamToDisk` makes one attempt.
	 *
	 * Mid-body failures retry only for full transfers (`resumeFrom` absent and `retainPartial` false).
	 * That restriction prevents an interrupted partial append from duplicating bytes.
	 */
	retry?: StreamRetryOptions | boolean
	/**
	 * Time source used for HTTP-date `Retry-After` parsing and retry sleeps.
	 *
	 * @defaultValue {@linkcode systemClock}
	 */
	clock?: ClockLike
	/**
	 * Random number generator returning a value in `[0, 1)` for backoff jitter.
	 *
	 * @defaultValue `Math.random`
	 */
	random?: () => number
	/**
	 * Called before each retry wait with the attempt count, delay, status, and error.
	 */
	onRetry?: (event: StreamRetryEvent) => void
}

/**
 * A host that answered a resumed request with something other than the requested byte range.
 */
export class ResumeRefusedError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "ResumeRefusedError"
	}
}

/**
 * A host that answered a streamed transfer with a non-OK HTTP status or an empty body.
 *
 * Preserves the numeric status and any `Retry-After` response header.
 * Callers classify transient failures from these fields without parsing message text.
 * @public
 */
export class StreamHTTPStatusError extends Error {
	readonly status: number
	readonly retryAfter: string | null

	constructor(status: number, message: string, retryAfter: string | null = null) {
		super(message)
		this.name = "StreamHTTPStatusError"
		this.status = status
		this.retryAfter = retryAfter
	}
}

interface ResolvedStreamRetryPolicy {
	maxAttempts: number
	baseDelayMs: number
	maxDelayMs: number
}

function resolveStreamRetryPolicy(retry: StreamRetryOptions | boolean | undefined): ResolvedStreamRetryPolicy {
	if (!retry) {
		return {
			maxAttempts: 1,
			baseDelayMs: DEFAULT_BASE_RETRY_DELAY_MS,
			maxDelayMs: MAX_RETRY_AFTER_MS,
		}
	}

	const provided = retry === true ? {} : retry

	return {
		maxAttempts: Math.max(1, provided.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
		baseDelayMs: provided.baseDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS,
		maxDelayMs: provided.maxDelayMs ?? MAX_RETRY_AFTER_MS,
	}
}

function isAbortError(error: unknown): boolean {
	return error instanceof Error && error.name === "AbortError"
}

/**
 * Execute one streamed download attempt without retrying.
 */
async function streamToDiskOnce(options: StreamToDiskOptions, onBodyStart: () => void): Promise<number> {
	const partialPath = options.partialPath ?? `${options.destination}.part`
	const offset = options.resumeFrom ?? 0

	options.onProgress?.(offset ? `resuming ${options.url} at byte ${offset}` : `downloading ${options.url}`)

	const headers = { ...options.headers, ...(offset ? { range: `bytes=${offset}-` } : {}) }

	const response = await fetch(options.url, {
		redirect: "follow",
		...(Object.keys(headers).length ? { headers } : {}),
		...(options.signal ? { signal: options.signal } : {}),
	})

	if (!response.ok || !response.body) {
		const explanation = options.describeStatus?.(response.status)
		const retryAfter = response.headers.get("retry-after")

		await response.body?.cancel().catch(() => undefined)

		throw new StreamHTTPStatusError(
			response.status,
			`${options.context}: ${options.url} answered HTTP ${response.status}${explanation ?? ""}`,
			retryAfter
		)
	}

	if (offset) {
		const range = response.headers.get("content-range")
		const start = range ? /^bytes (\d+)-/u.exec(range)?.[1] : undefined

		// A host that ignores the range answers 200 with the whole object, and appending it would corrupt the file.
		if (response.status !== HTTP_PARTIAL_CONTENT || Number(start) !== offset) {
			await response.body.cancel()

			throw new ResumeRefusedError(
				`${options.context}: ${options.url} did not resume at byte ${offset} (HTTP ${response.status}, content-range ${range ?? "absent"})`
			)
		}
	}

	options.onResponse?.(response)

	const strideBytes = options.progressStrideBytes ?? DEFAULT_PROGRESS_STRIDE_BYTES

	let received = offset
	let reported = offset

	const total = rangedResponseTotal(response, offset)
	const { onBytes } = options

	onBytes?.(received, total)

	const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])

	source.on("data", (chunk: Buffer) => {
		received += chunk.byteLength
		options.onChunk?.(chunk)

		if (onBytes) {
			onBytes(received, total)
		} else if (received - reported >= strideBytes) {
			reported = received

			options.onProgress?.(`${(received / 1024 / 1024).toFixed(0)} MB`)
		}
	})

	onBodyStart()

	try {
		await pipeline(source, openWriteStream(partialPath, offset ? { flags: "a" } : undefined))
	} catch (error) {
		if (!options.retainPartial) {
			await removePathIfPresent(partialPath)
		}

		throw error
	}

	await movePath(partialPath, options.destination)

	options.onProgress?.(`downloaded ${received.toLocaleString()} bytes`)

	return received
}

/**
 * Download one file to `destination`, returning its size: the bytes received plus any resumed offset.
 *
 * Follows redirects: a job endpoint that answers with a generated result URL routinely redirects again.
 * The downloader would write a redirect page to disk and report success if it stopped at the redirect.
 *
 * @throws {StreamHTTPStatusError} When the response isn't OK or contains no body.
 * @throws {ResumeRefusedError} When a resumed transfer receives a non-206 or mismatched range.
 * A partial file is removed on any failure unless `retainPartial` is set.
 */
export async function streamToDisk(options: StreamToDiskOptions): Promise<number> {
	const policy = resolveStreamRetryPolicy(options.retry)
	const clock = options.clock ?? systemClock
	const offset = options.resumeFrom ?? 0
	const allowBodyRetry = offset === 0 && !options.retainPartial

	for (let attempt = 1; ; attempt++) {
		options.signal?.throwIfAborted()

		let bodyStarted = false

		try {
			return await streamToDiskOnce(options, () => {
				bodyStarted = true
			})
		} catch (error) {
			if (options.signal?.aborted || isAbortError(error) || error instanceof ResumeRefusedError) {
				throw error
			}

			let retryable: boolean
			let retryAfterMs: number | null = null
			let status: number | null = null

			if (error instanceof StreamHTTPStatusError) {
				status = error.status
				retryable = isRetryableStatus(error.status)
				retryAfterMs = parseRetryAfterMs(error.retryAfter, clock.now())
			} else {
				// Pre-body transport failures always retry.
				// Mid-body failures retry only when no partial bytes are preserved.
				retryable = !bodyStarted || allowBodyRetry
			}

			if (!retryable || attempt >= policy.maxAttempts) {
				throw error
			}

			const delayMs = boundedBackoffDelayMs(attempt, retryAfterMs, {
				baseDelayMs: policy.baseDelayMs,
				maxDelayMs: policy.maxDelayMs,
				random: options.random,
			})

			options.onRetry?.({
				attempt,
				maxAttempts: policy.maxAttempts,
				delayMs,
				status,
				error,
			})

			await clock.sleep(delayMs, options.signal)
		}
	}
}
