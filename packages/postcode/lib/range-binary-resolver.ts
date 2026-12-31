// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Byte-range PCB1 postcode lookup for browsers and Cloudflare Workers.
 *
 *   Reads the PCB1 header once and resolves postcodes over sorted fixed-width records
 *   with windowed binary search, keeping resident memory near zero.
 */

import type { PostcodePlace } from "@mailwoman/core/resolver"

import {
	comparePCB1Key,
	decodePCB1Place,
	parsePCB1Header,
	PCB1_MAX_HEADER_BYTES,
	type PCB1Header,
} from "#binary-resolver"

/**
 * Reads the half-open byte range `[start, end)` from a PCB1 binary.
 *
 * Compatible with browser `fetch` `Range: bytes=${start}-${end - 1}`,
 * Cloudflare R2 `bucket.get(key, { range: { offset: start, length: end - start } })`,
 * and in-memory `bytes.subarray(start, end)`.
 *
 * When `end` extends past the end of the file (possible only on the initial header probe),
 * returning the bytes up to EOF is valid.
 *
 * @public
 */
export type PostcodeByteRangeReader = (start: number, end: number) => Promise<Uint8Array>

/**
 * Default byte window per range read (64 KiB, ~5,461 GB unit records).
 */
export const DEFAULT_RANGE_WINDOW_BYTES = 65_536

/**
 * Default cap on cached `(recordIndex, key)` search pivots (~6 KiB RAM at 512 entries).
 */
export const DEFAULT_MAX_CACHED_PIVOTS = 512

const HTTP_OK = 200
const HTTP_PARTIAL_CONTENT = 206
const STRADDLE_BATCH_RECORDS = 16

/**
 * Returns a {@link PostcodeByteRangeReader} backed by HTTP `Range` requests.
 *
 * Accepts `206 Partial Content` or `200 OK` (slicing the requested range from a full response).
 *
 * @public
 */
export function httpPostcodeRangeReader(url: string, fetchImpl: typeof fetch = fetch): PostcodeByteRangeReader {
	return async (start, end) => {
		if (end <= start) return new Uint8Array(0)
		const response = await fetchImpl(url, { headers: { range: `bytes=${start}-${end - 1}` } })

		if (response.status !== HTTP_PARTIAL_CONTENT && response.status !== HTTP_OK) {
			throw new Error(`PCB1 range [${start}, ${end}) of ${url} answered ${response.status}`)
		}

		const bytes = new Uint8Array(await response.arrayBuffer())

		if (response.status === HTTP_OK) {
			return bytes.subarray(start, Math.min(end, bytes.byteLength))
		}

		return bytes
	}
}

/**
 * Configuration for {@link RangePostcodeBinaryLookup}.
 */
export interface RangePostcodeBinaryLookupOptions {
	/**
	 * Byte size of each range window read during binary search.
	 *
	 * @defaultValue {@linkcode DEFAULT_RANGE_WINDOW_BYTES}
	 */
	windowBytes?: number

	/**
	 * Maximum `(recordIndex, key)` boundary pivots retained across lookups to
	 * tighten subsequent search brackets.
	 * Set to `0` to retain zero pivots.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_CACHED_PIVOTS}
	 */
	maxCachedPivots?: number
}

interface SearchPivot {
	readonly recordIndex: number
	readonly keyBytes: Uint8Array
}

/**
 * Looks up exact postcodes over a remote sorted PCB1 binary using byte-range reads.
 *
 * The PCB1 header is fetched once on first lookup.
 * Each lookup runs windowed binary search over sorted fixed-width records, keeping
 * resident memory bounded to the parsed header and optional search pivots.
 *
 * @public
 */
export class RangePostcodeBinaryLookup {
	readonly #readRange: PostcodeByteRangeReader
	readonly #windowBytes: number
	readonly #maxCachedPivots: number
	readonly #pivots: SearchPivot[] = []
	#headerPromise: Promise<PCB1Header> | null = null
	#rangeReads = 0

	constructor(readRange: PostcodeByteRangeReader, options: RangePostcodeBinaryLookupOptions = {}) {
		this.#readRange = readRange
		this.#windowBytes = Math.max(64, Math.floor(options.windowBytes ?? DEFAULT_RANGE_WINDOW_BYTES))
		this.#maxCachedPivots = Math.max(0, Math.floor(options.maxCachedPivots ?? DEFAULT_MAX_CACHED_PIVOTS))
	}

	/**
	 * Number of byte-range reads issued so far, including the initial header read.
	 */
	get rangeReads(): number {
		return this.#rangeReads
	}

	/**
	 * Reads and caches the PCB1 header on first call.
	 */
	header(): Promise<PCB1Header> {
		this.#headerPromise ??= this.#loadHeader()

		return this.#headerPromise
	}

	async #loadHeader(): Promise<PCB1Header> {
		const bytes = await this.#fetchRange(0, PCB1_MAX_HEADER_BYTES)

		return parsePCB1Header(bytes)
	}

	async #fetchRange(start: number, end: number): Promise<Uint8Array> {
		this.#rangeReads++

		return this.#readRange(start, end)
	}

	#recordPivot(recordIndex: number, keyBytes: Uint8Array): void {
		if (this.#maxCachedPivots === 0) return

		// Binary search existing pivots by recordIndex.
		let lo = 0
		let hi = this.#pivots.length

		while (lo < hi) {
			const mid = (lo + hi) >>> 1

			if (this.#pivots[mid]!.recordIndex < recordIndex) {
				lo = mid + 1
			} else {
				hi = mid
			}
		}

		if (lo < this.#pivots.length && this.#pivots[lo]!.recordIndex === recordIndex) return

		if (this.#pivots.length >= this.#maxCachedPivots) return

		this.#pivots.splice(lo, 0, { recordIndex, keyBytes: keyBytes.slice() })
	}

	#bracketFromPivots(postcode: string, keyWidth: number, count: number): { lo: number; hi: number } {
		let lo = 0
		let hi = count - 1

		for (const pivot of this.#pivots) {
			const cmp = comparePCB1Key(pivot.keyBytes, 0, keyWidth, postcode)

			if (cmp < 0) {
				lo = Math.max(lo, pivot.recordIndex + 1)
			} else if (cmp > 0) {
				hi = Math.min(hi, pivot.recordIndex - 1)
			} else {
				// Exact pivot hit still leaves duplicates possible on either side.
				break
			}
		}

		return { lo, hi }
	}

	async #fetchRecords(
		header: PCB1Header,
		startRecord: number,
		endRecordInclusive: number
	): Promise<{ bytes: Uint8Array; view: DataView; count: number }> {
		const count = endRecordInclusive - startRecord + 1
		const byteStart = header.recordBase + startRecord * header.recordSize
		const byteEnd = byteStart + count * header.recordSize
		const bytes = await this.#fetchRange(byteStart, byteEnd)

		if (bytes.byteLength < count * header.recordSize) {
			throw new Error(
				`PCB1 range [${byteStart}, ${byteEnd}) returned ${bytes.byteLength} bytes, expected ${count * header.recordSize}`
			)
		}

		return { bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count }
	}

	/**
	 * Resolves every place recorded for `postcode` by binary search over the remote PCB1 records.
	 */
	async lookup(postcode: string): Promise<PostcodePlace[]> {
		const header = await this.header()

		if (postcode.length > header.keyWidth || header.count === 0) return []

		const windowRecords = Math.max(1, Math.floor(this.#windowBytes / header.recordSize))
		let { lo, hi } = this.#bracketFromPivots(postcode, header.keyWidth, header.count)

		while (lo <= hi) {
			const span = hi - lo + 1
			let wStart: number
			let wEnd: number

			if (span <= windowRecords) {
				wStart = lo
				wEnd = hi
			} else {
				const mid = (lo + hi) >>> 1
				wStart = Math.max(lo, Math.min(hi - windowRecords + 1, mid - (windowRecords >>> 1)))
				wEnd = Math.min(hi, wStart + windowRecords - 1)
			}

			const { bytes, view, count: wCount } = await this.#fetchRecords(header, wStart, wEnd)

			this.#recordPivot(wStart, bytes.subarray(0, header.keyWidth))

			if (wCount > 1) {
				const lastOff = (wCount - 1) * header.recordSize
				this.#recordPivot(wEnd, bytes.subarray(lastOff, lastOff + header.keyWidth))
			}

			const firstCmp = comparePCB1Key(bytes, 0, header.keyWidth, postcode)

			if (firstCmp > 0) {
				hi = wStart - 1

				continue
			}

			const lastCmp = comparePCB1Key(bytes, (wCount - 1) * header.recordSize, header.keyWidth, postcode)

			if (lastCmp < 0) {
				lo = wEnd + 1

				continue
			}

			// Target lies within [key(wStart), key(wEnd)]: binary search inside the fetched window.
			let localLo = 0
			let localHi = wCount

			while (localLo < localHi) {
				const mid = (localLo + localHi) >>> 1

				if (comparePCB1Key(bytes, mid * header.recordSize, header.keyWidth, postcode) < 0) {
					localLo = mid + 1
				} else {
					localHi = mid
				}
			}

			if (localLo >= wCount || comparePCB1Key(bytes, localLo * header.recordSize, header.keyWidth, postcode) !== 0) {
				return []
			}

			const places: PostcodePlace[] = []
			let localEnd = localLo

			for (let idx = localLo; idx < wCount; idx++) {
				const offset = idx * header.recordSize

				if (idx > localLo && comparePCB1Key(bytes, offset, header.keyWidth, postcode) !== 0) break
				places.push(decodePCB1Place(bytes, view, offset, header.keyWidth, header.countries))
				localEnd = idx
			}

			// Collect any earlier duplicates that straddled the start of the window.
			if (localLo === 0 && wStart > 0) {
				const prefix: PostcodePlace[] = []
				let cursor = wStart

				while (cursor > 0) {
					const batchStart = Math.max(0, cursor - STRADDLE_BATCH_RECORDS)
					const batch = await this.#fetchRecords(header, batchStart, cursor - 1)
					let matchedAll = true

					for (let idx = batch.count - 1; idx >= 0; idx--) {
						const offset = idx * header.recordSize

						if (comparePCB1Key(batch.bytes, offset, header.keyWidth, postcode) !== 0) {
							matchedAll = false

							break
						}

						prefix.push(decodePCB1Place(batch.bytes, batch.view, offset, header.keyWidth, header.countries))
					}

					if (!matchedAll) break
					cursor = batchStart
				}

				if (prefix.length) {
					prefix.reverse()
					places.unshift(...prefix)
				}
			}

			// Collect any later duplicates that straddled the end of the window.
			if (localEnd === wCount - 1 && wEnd < header.count - 1) {
				let cursor = wEnd + 1

				while (cursor < header.count) {
					const batchEnd = Math.min(header.count - 1, cursor + STRADDLE_BATCH_RECORDS - 1)
					const batch = await this.#fetchRecords(header, cursor, batchEnd)
					let matchedAll = true

					for (let idx = 0; idx < batch.count; idx++) {
						const offset = idx * header.recordSize

						if (comparePCB1Key(batch.bytes, offset, header.keyWidth, postcode) !== 0) {
							matchedAll = false

							break
						}

						places.push(decodePCB1Place(batch.bytes, batch.view, offset, header.keyWidth, header.countries))
					}

					if (!matchedAll) break
					cursor = batchEnd + 1
				}
			}

			return places
		}

		return []
	}
}
