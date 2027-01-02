// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Pure HTTP header parsers shared across fetch byte sources and transports.
 */

/**
 * Returns the complete length in bytes stated by a `Content-Range` header
 * (`bytes <start>-<end>/<length>` or `bytes *\/<length>`), or `null` when absent or `*`.
 */
export function contentRangeTotal(header: string | null | undefined): number | null {
	const length = header ? /^bytes (?:\d+-\d+|\*)\/(\d+)$/u.exec(header.trim())?.[1] : undefined

	return length ? Number(length) : null
}

/**
 * Returns the complete length of the resource a ranged response belongs to, read from
 * `Content-Range`, or else `offset` plus `Content-Length`, or `null` when neither is present.
 */
export function rangedResponseTotal(response: Pick<Response, "headers">, offset: number): number | null {
	const total = contentRangeTotal(response.headers.get("content-range"))

	if (total != null) return total

	const length = response.headers.get("content-length")

	return length ? offset + Number(length) : null
}

/**
 * Reads total byte length from `Content-Range` (preferred) or `Content-Length`, defaulting to `0`.
 */
export function parseContentLength(headers: Pick<Headers, "get">): number {
	const rangeTotal = contentRangeTotal(headers.get("content-range"))

	if (rangeTotal != null) return rangeTotal

	const contentLength = Number(headers.get("content-length"))

	return Number.isFinite(contentLength) && contentLength >= 0 ? contentLength : 0
}
