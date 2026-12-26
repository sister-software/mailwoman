// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Storage-agnostic byte-range reader contract shared across PMTiles and SQLite range VFS drivers.
 *
 * Keeps R2, local disk, HTTP Range, S3, GCS, and Azure Blob behind one zero-dependency interface.
 */

/**
 * Metadata returned by {@link ObjectByteSource.head}.
 */
export interface ObjectByteHead {
	readonly size: number
	readonly etag?: string
	readonly cacheControl?: string
	readonly expires?: string
}

/**
 * Byte range returned by {@link ObjectByteSource.readRange}.
 */
export interface ObjectByteRangeResult {
	readonly data: ArrayBuffer
	readonly etag?: string
	readonly cacheControl?: string
	readonly expires?: string
}

/**
 * Per-read options for {@link ObjectByteSource.readRange}.
 */
export interface ObjectByteRangeOptions {
	readonly signal?: AbortSignal
	readonly etag?: string
}

/**
 * Error raised when a conditional byte-range read observes a mismatched entity tag.
 */
export class ObjectByteEtagMismatchError extends Error {
	constructor(message = "Object ETag mismatch during byte-range read") {
		super(message)
		this.name = "ObjectByteEtagMismatchError"
	}
}

/**
 * Minimal storage-agnostic random-access byte reader (`head` + `readRange`).
 */
export interface ObjectByteSource {
	readonly key: string
	head(signal?: AbortSignal): Promise<ObjectByteHead | null>
	readRange(offset: number, length: number, options?: ObjectByteRangeOptions): Promise<ObjectByteRangeResult | null>
}

/**
 * Build an in-memory {@link ObjectByteSource} over a byte buffer for tests and embedded fixtures.
 */
export function createInMemoryByteSource(
	key: string,
	bytes: Uint8Array,
	options: { etag?: string; cacheControl?: string; expires?: string } = {}
): ObjectByteSource {
	const copy = new Uint8Array(bytes.byteLength)

	copy.set(bytes)

	return {
		key,
		async head() {
			return {
				size: copy.byteLength,
				...(options.etag != null ? { etag: options.etag } : {}),
				...(options.cacheControl != null ? { cacheControl: options.cacheControl } : {}),
				...(options.expires != null ? { expires: options.expires } : {}),
			}
		},
		async readRange(offset, length, readOptions) {
			if (readOptions?.etag != null && options.etag != null && readOptions.etag !== options.etag) {
				throw new ObjectByteEtagMismatchError(`ETag mismatch for ${key}`)
			}

			if (offset < 0 || length < 0) {
				throw new RangeError(`Invalid byte range: offset=${offset}, length=${length}`)
			}

			if (offset >= copy.byteLength) {
				return {
					data: new ArrayBuffer(0),
					...(options.etag != null ? { etag: options.etag } : {}),
					...(options.cacheControl != null ? { cacheControl: options.cacheControl } : {}),
					...(options.expires != null ? { expires: options.expires } : {}),
				}
			}

			const end = Math.min(copy.byteLength, offset + length)
			const slice = copy.slice(offset, end)

			return {
				data: slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength),
				...(options.etag != null ? { etag: options.etag } : {}),
				...(options.cacheControl != null ? { cacheControl: options.cacheControl } : {}),
				...(options.expires != null ? { expires: options.expires } : {}),
			}
		},
	}
}
