// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Retries and resumes interrupted corpus downloads.
 */

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { openWriteStream, pipeline, Readable } from "@mailwoman/platform-node/fs/streams"
import { movePath } from "@mailwoman/platform-node/fs/writers"
import { sleep } from "@mailwoman/platform-node/utils/sleep"
import { contentRangeTotal } from "@mailwoman/transport/content-range"
import type { PathBuilderLike } from "path-ts"

import { DEFAULT_RETRY_DELAY_MS, HTTPStatusError } from "#sdk/fetch/download/network"

/**
 * The answer to a range that starts at or past the end of the body:
 * the resume point is already the whole file.
 */
const HTTP_RANGE_NOT_SATISFIABLE = 416

/**
 * The answer to a satisfiable `Range` request.
 *
 * Anything else means the host ignored the range and would send the whole body again.
 */
const HTTP_PARTIAL_CONTENT = 206

/**
 * Error codes that indicate a permanent local or remote failure rather than a dropped connection.
 */
const FATAL_DOWNLOAD_ERROR_CODES: ReadonlySet<string> = new Set([
	"EACCES",
	"EPERM",
	"ENOSPC",
	"EROFS",
	"ENOTDIR",
	"EISDIR",
	"ENOENT",
	"ENAMETOOLONG",
	"ENOTFOUND",
	"EAI_NONAME",
	"ERR_INVALID_URL",
	"ERR_TLS_CERT_ALTNAME_INVALID",
	"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
	"DEPTH_ZERO_SELF_SIGNED_CERT",
	"SELF_SIGNED_CERT_IN_CHAIN",
	"CERT_HAS_EXPIRED",
	"CERT_NOT_YET_VALID",
	"UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
])

function isFatalDownloadError(error: unknown): boolean {
	for (let current: unknown = error; current != null; current = (current as { cause?: unknown }).cause) {
		const code = (current as { code?: unknown }).code

		if (typeof code === "string" && FATAL_DOWNLOAD_ERROR_CODES.has(code)) {
			return true
		}
	}

	return false
}

/**
 * Run one transfer up to `1 + retries` times, pausing `retryDelayMs` between attempts.
 *
 * A portal that drops a long connection would otherwise lose a whole collection fetch to one file.
 * The last error is rethrown so the caller can name the file it lost.
 */
export async function withRetries<T>(
	transfer: () => Promise<T>,
	options: { retries?: number; retryDelayMs?: number; report?: (line: string) => void; label?: string } = {}
): Promise<T> {
	const { retries = 3, retryDelayMs = DEFAULT_RETRY_DELAY_MS, report, label = "transfer" } = options
	let lastError: unknown

	for (let attempt = 0; attempt <= retries; attempt++) {
		if (attempt > 0) {
			report?.(`  retry ${attempt}/${retries} after ${retryDelayMs}ms — ${label}`)
			await sleep(retryDelayMs)
		}

		try {
			return await transfer()
		} catch (error) {
			lastError = error
		}
	}

	throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function bytesOnDisk(path: string): Promise<number> {
	const stat = await tryStat(path)

	return stat?.size ?? 0
}

/**
 * A progress line for a transfer, `12.3 MB of 126.0 MB` when the total is known.
 */
function transferLine(have: number, total: number | null): string {
	return `  ${(have / 1024 / 1024).toFixed(1)} MB${total ? ` of ${(total / 1024 / 1024).toFixed(1)} MB` : ""}`
}

/**
 * Download `url` to `dest` in ranges, resuming from whatever the `.tmp` sibling already holds.
 *
 * The total comes from the first `Content-Range`, and the loop gives up after `maxConnections`
 * connections so a host that keeps answering 206 with no bytes cannot spin.
 *
 * Answers the byte count written and throws when the host answers anything but 206 for a range.
 */
export async function resumableDownload(options: {
	url: string
	dest: PathBuilderLike
	headers?: Record<string, string>
	maxConnections?: number
	retryDelayMs?: number
	report?: (line: string) => void
	/**
	 * Report the bytes landed each time a connection advances by this count.
	 *
	 * Without it, a connection that streams the whole body reports once, at its end.
	 */
	progressEveryBytes?: number
}): Promise<number> {
	const { url, dest, headers = {}, maxConnections = 400, retryDelayMs = DEFAULT_RETRY_DELAY_MS, report } = options
	const { progressEveryBytes } = options
	const tmp = dest + ".tmp"
	let have = await bytesOnDisk(tmp)
	let total: number | null = null

	for (let connection = 0; connection < maxConnections; connection++) {
		if (total !== null && have >= total) break

		let res: Response

		try {
			res = await fetch(url, { headers: { ...headers, range: `bytes=${have}-` }, signal: AbortSignal.timeout(600_000) })
		} catch (error) {
			if (isFatalDownloadError(error)) throw error

			await sleep(retryDelayMs)

			continue
		}

		if (res.status === HTTP_RANGE_NOT_SATISFIABLE && have > 0) {
			// The file on disk is already the whole body when no bytes follow `have`.
			// `Content-Range: bytes */<total>` gives its length.
			total = contentRangeTotal(res.headers.get("content-range")) ?? have
			await res.body?.cancel()

			break
		}

		if (res.status !== HTTP_PARTIAL_CONTENT) {
			throw new HTTPStatusError(res.status, `HTTP ${res.status} for a range request — ${url}`)
		}

		total = contentRangeTotal(res.headers.get("content-range")) ?? total

		const before = have
		const knownTotal = total
		let landed = before
		let nextReportAt = progressEveryBytes ? before + progressEveryBytes : Infinity

		const counter = new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				landed += chunk.byteLength

				if (progressEveryBytes && landed >= nextReportAt) {
					report?.(transferLine(landed, knownTotal))
					nextReportAt = landed + progressEveryBytes
				}

				controller.enqueue(chunk)
			},
		})

		try {
			await pipeline(
				Readable.fromWeb((res.body as ReadableStream<Uint8Array>).pipeThrough(counter)),
				openWriteStream(tmp, { flags: "a" })
			)
		} catch (error) {
			if (isFatalDownloadError(error)) throw error

			// The connection dropped mid-body.
			// The received bytes remain on disk.
			// The next range starts after them.
		}

		have = await bytesOnDisk(tmp)

		if (have === before) {
			await sleep(retryDelayMs)
		} else {
			report?.(transferLine(have, total))
		}
	}

	if (total === null || have < total) {
		throw new Error(`resumable download stalled at ${have} of ${total ?? "?"} bytes — ${url}`)
	}

	await movePath(tmp, dest)

	return have
}

/**
 * The `Set-Cookie` values of a response folded into one `Cookie` header,
 * so a second request reuses the session the first opened.
 */
export function cookieHeader(res: Response): string {
	return res.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ")
}

function sanitizeAttachmentFilename(raw: string): string {
	let decoded: string

	try {
		decoded = decodeURIComponent(raw.trim())
	} catch {
		throw new Error(`Unsafe attachment filename encoding: ${raw}`)
	}

	if (!decoded || decoded === "." || decoded === ".." || /[\\/\0]/u.test(decoded) || /^[a-z]:/iu.test(decoded)) {
		throw new Error(`Unsafe attachment filename rejected for path traversal: ${decoded || raw}`)
	}

	return decoded
}

/**
 * The file name a `Content-Disposition: attachment` header specifies, RFC 5987 form (`filename*=utf-8''…`)
 * first, plain `filename="…"` second, or `fallback` when the header includes neither.
 *
 * @throws When the header's filename contains path separators, drive letters,
 * null bytes, or traversal segments.
 */
export function attachmentFilename(res: Response, fallback: string): string {
	const disposition = res.headers.get("content-disposition") ?? ""
	const extended = /filename\*=(?:utf-8|UTF-8)'[^']*'([^;]+)/.exec(disposition)?.[1]

	if (extended) return sanitizeAttachmentFilename(extended)
	const plain = /filename="?([^";]+)"?/.exec(disposition)?.[1]

	if (plain) return sanitizeAttachmentFilename(plain)

	return sanitizeAttachmentFilename(fallback)
}
