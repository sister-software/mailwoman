// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Download and manifest utilities for `mailwoman corpus fetch <source>`.
 */

import { openWriteStream, pipeline, Readable } from "@mailwoman/platform-node/fs/streams"
import { movePath, removePathIfPresent, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { sleep } from "@mailwoman/platform-node/utils/sleep"
import type { PathBuilder, PathBuilderLike } from "path-ts"

/**
 * Rate limited — retryable, the server is asking us to back off.
 */
const HTTP_TOO_MANY_REQUESTS = 429

/**
 * Lowest 5xx status.
 *
 * Server-side failures are retryable. 4xx are not.
 */
const HTTP_SERVER_ERROR_MIN = 500

/**
 * Highest 5xx status.
 */
const HTTP_SERVER_ERROR_MAX = 599

/**
 * The option base every `mailwoman corpus fetch <source>` module extends.
 */
/**
 * How long a failed transfer waits before the next attempt.
 */
export const DEFAULT_RETRY_DELAY_MS = 5000

export interface BaseFetchOptions {
	/**
	 * Destination root for downloaded source data.
	 *
	 * Each source writes its own subdirectory.
	 */
	outRoot: PathBuilder
	/**
	 * Pause between transfer retries, in milliseconds.
	 *
	 * @defaultValue {@linkcode DEFAULT_RETRY_DELAY_MS}
	 *
	 * A test that exercises the failure path pays this delay once per retry in real time.
	 * Measured at 20.1 s for the two failing-transfer cases in `geonames-postal.test.ts`,
	 * which is the whole cost of that file.
	 * The retry count is the behavior under test there.
	 *
	 * The pause between attempts isn't, so it is a caller's to shorten.
	 */
	retryDelayMs?: number
}

/**
 * The per-run result every fetch module returns.
 * The command maps `failed > 0` to exit code 1.
 */
export interface FetchSummary {
	fetched: number
	skipped: number
	failed: number
	failedCodes: string[]
}

/**
 * The sibling `manifest.json` shape the single-file fetch modules write: origin URL +
 * fetch timestamp + byte count + sha256, so downstream adapters can verify provenance.
 */
export interface SourceManifest {
	source_url: string
	downloaded_at: string
	filename: string
	sha256: string
	bytes: number
	/**
	 * The version the publisher stated for the file when it was fetched: an ETag,
	 * a `Last-Modified` header or a metadata field such as data.gov.sg's `lastUpdatedAt`.
	 *
	 * A fetcher skips a file on disk only when the publisher still states this version.
	 */
	publisher_version?: string
}

/**
 * A status the download retries: rate limiting or a server-side failure.
 */
/**
 * An HTTP failure that includes its status, so callers branch on `error.status`
 * rather than on message prose.
 *
 * The prose route shipped a real flake: a caller classified "not published upstream"
 * with `message.includes("404")`, and the message contains the URL.
 * An ephemeral test-server port such as `:40453` satisfies it while the actual status is 500.
 *
 * Roughly 1–2% of ephemeral ports contain the substring.
 * That collision can fail a CI run and vanish locally.
 */
export class HTTPStatusError extends Error {
	readonly status: number

	constructor(status: number, message: string) {
		super(message)
		this.name = "HTTPStatusError"
		this.status = status
	}
}

export function isTransientStatus(status: number): boolean {
	return status === HTTP_TOO_MANY_REQUESTS || (status >= HTTP_SERVER_ERROR_MIN && status <= HTTP_SERVER_ERROR_MAX)
}

export interface DownloadOptions {
	url: string
	dest: PathBuilderLike
	/**
	 * Per-attempt timeout.
	 *
	 * @defaultValue `10` minutes — these are multi-GB government dumps
	 */
	timeoutMs?: number
	/**
	 * Extra attempts after the first, taken only on transient statuses or network errors.
	 *
	 * @defaultValue `0`
	 */
	retries?: number
	/**
	 * Delay between attempts.
	 *
	 * @defaultValue `5s`
	 */
	retryDelayMs?: number
	headers?: Record<string, string>
	report?: (line: string) => void
}

/**
 * Download `url` to `dest` with per-attempt timeout and transient-status retry.
 *
 * @throws On a non-transient http status or once retries are exhausted.
 * Returns the byte count written.
 */
export async function downloadToFile(options: DownloadOptions): Promise<{ bytes: number }> {
	const {
		url,
		dest,
		timeoutMs = 600_000,
		retries = 0,
		retryDelayMs = DEFAULT_RETRY_DELAY_MS,
		headers,
		report,
	} = options

	let lastError: unknown

	for (let attempt = 0; attempt <= retries; attempt++) {
		if (attempt > 0) {
			report?.(`retry ${attempt}/${retries} after ${retryDelayMs}ms — ${url}`)
			await sleep(retryDelayMs)
		}

		let res: Response

		try {
			// Raw `fetch`, deliberately: this is the shared file downloader and the body is piped to disk below.
			// `APIClient` is the repo default for API requests with small bodies and repeated calls.
			// It buffers non-stream responses in memory.
			// A multi-gigabyte transfer cannot use that path.
			res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
		} catch (error) {
			// AbortSignal timeouts and network-level failures are retryable.
			lastError = error

			continue
		}

		if (!res.ok) {
			const error = new HTTPStatusError(res.status, `HTTP ${res.status} ${res.statusText} — ${url}`)

			if (!isTransientStatus(res.status)) throw error
			lastError = error

			continue
		}

		try {
			const buffer = Buffer.from(await res.arrayBuffer())
			await writeLocalFile(buffer, dest)

			return { bytes: buffer.byteLength }
		} catch (error) {
			// A mid-stream abort while reading the body is retryable too.
			lastError = error
		}
	}

	throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export interface StreamDownloadOptions {
	headers?: Record<string, string>
	timeoutMs: number
	retries: number
	retryDelayMs: number
}

/**
 * Stream an http download to disk, returning the final http status (0 on network error after retries).
 *
 * Follows redirects (the Census and OpenAddresses endpoints both 302 to their real hosts).
 *
 * Kept separate from {@link downloadToFile} on purpose: this one streams a multi-GB body to disk
 * (the buffered helper reads via `arrayBuffer()`) and returns the HTTP status instead of throwing.
 * Per-file result collectors and two-URL fallback ladders consume that result.
 */
export async function streamDownload(url: string, dest: PathBuilderLike, opts: StreamDownloadOptions): Promise<number> {
	const part = `${dest}.part`

	for (let attempt = 0; attempt <= opts.retries; attempt++) {
		try {
			const res = await fetch(url, {
				headers: opts.headers ?? {},
				redirect: "follow",
				signal: AbortSignal.timeout(opts.timeoutMs),
			})

			if (res.ok && res.body) {
				await pipeline(Readable.fromWeb(res.body), openWriteStream(part))
				await movePath(part, dest)

				return res.status
			}

			if (attempt < opts.retries && isTransientStatus(res.status)) {
				await sleep(opts.retryDelayMs)

				continue
			}

			return res.status
		} catch {
			await removePathIfPresent(part)

			if (attempt < opts.retries) {
				await sleep(opts.retryDelayMs)

				continue
			}

			return 0
		}
	}

	return 0
}
