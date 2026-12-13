// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   An FST matcher that answers from the serialized binary in place.
 *
 *   {@link FSTMatcher} holds one `Map` per state and one object per place entry.
 *   For a national gazetteer those objects take several times the size of the file.
 *
 *   This matcher keeps the file's bytes and searches per-state edges by UTF-8 byte order.
 *   It avoids allocating eager power-of-2 token or edge hash tables.
 *
 *   Place entries and WOF ids are decoded directly from the buffer when a query reaches their state.
 */

import type { AncestrieMatch } from "@mailwoman/ancestrie"

import type { BinaryFSTDel1Lookup } from "#fst/del1-sidecar"
import {
	compareUTF8Slices,
	decodePlaceEntry,
	EDGE_ENTRY_SIZE,
	FST_FORMAT_VERSION,
	FST_MAGIC_BYTES,
	HEADER_FLAG_AMBIGUITY,
	HEADER_FLAG_SLIM,
	HEADER_FLAG_SORTED_EDGES,
	HEADER_SIZE,
	idTableOffset,
	NARROW_STATE_ENTRY_SIZE,
	placeEntryLayout,
	type PlaceEntryLayout,
	sparseParentTableOffset,
	VERSION_SLIM_DECODER,
	VERSION_WIDE_STATE_COUNTERS,
	WIDE_STATE_ENTRY_SIZE,
} from "#fst/format"
import { normalizeTokens } from "#fst/matcher"
import type { FSTContinuation, FSTQueryResult, PlaceEntry } from "#fst/types"

const IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1

/**
 * Maximum outgoing edges on an unsorted legacy state scanned linearly before lazy sorting.
 */
const LEGACY_LINEAR_SCAN_LIMIT = 16

/**
 * Number of distinct first-UTF-8-byte values indexed by the root jump table.
 */
const ROOT_BYTE_BUCKET_COUNT = 256

/**
 * Reads an FST binary in the format `serializeFST` writes, versions 1 through
 * {@link FST_FORMAT_VERSION}, without decoding it into objects or allocating eager hash tables.
 */
export class BinaryFSTMatcher {
	readonly stateCount: number
	/**
	 * Optional 1-delete fuzzy token sidecar (`FD1\0`) paired with this FST binary,
	 * or `null` when loaded without a sidecar.
	 */
	readonly del1Sidecar: BinaryFSTDel1Lookup | null
	readonly #view: DataView
	readonly #bytes: Uint8Array
	readonly #decoder = new TextDecoder("utf-8")
	readonly #encoder = new TextEncoder()
	readonly #version: number
	readonly #isWide: boolean
	readonly #hasAmbiguity: boolean
	readonly #hasSortedEdges: boolean
	readonly #stateEntrySize: number
	readonly #placeLayout: PlaceEntryLayout
	readonly #idTableStart: number
	readonly #sparseParentTableStart: number
	readonly #stringDataStart: number
	readonly #stateTableStart: number
	readonly #edgeTableStart: number
	readonly #placeTableStart: number
	readonly #stringOffsets: Uint32Array
	/**
	 * Lazy per-state sorted edge index arrays for legacy unsorted states past
	 * {@link LEGACY_LINEAR_SCAN_LIMIT} outgoing edges.
	 * Always `null` for sorted v7 binaries.
	 */
	readonly #legacySortedEdges: Map<number, Uint32Array> | null
	/**
	 * First-UTF-8-byte bucket offsets over sorted root edges (`length = 257`), or `null`.
	 *
	 * Empty-string edges occupy `[0, #rootBuckets[0])`.
	 * Non-empty edges with lead byte `b` occupy `[#rootBuckets[b], #rootBuckets[b + 1])`.
	 */
	readonly #rootBuckets: Uint32Array | null
	readonly #rootEdgeStart: number
	readonly #rootEdgeCount: number
	#scratch = new Uint8Array(256)
	#placeCount: number | null = null

	constructor(input: ArrayBuffer | Uint8Array, del1Sidecar: BinaryFSTDel1Lookup | null = null) {
		const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

		this.del1Sidecar = del1Sidecar

		if (bytes.byteLength < HEADER_SIZE) throw new Error("FST buffer too small for header")

		if (FST_MAGIC_BYTES.some((byte, index) => bytes[index] !== byte)) {
			throw new Error("FST magic mismatch")
		}

		const version = view.getUint16(4, true)

		if (version < 1 || version > FST_FORMAT_VERSION) {
			throw new Error(`FST version ${version} unsupported (expected 1..${FST_FORMAT_VERSION})`)
		}

		const flags = view.getUint16(6, true)
		const isSlim = version >= VERSION_SLIM_DECODER && (flags & HEADER_FLAG_SLIM) === HEADER_FLAG_SLIM

		this.#bytes = bytes
		this.#view = view
		this.#version = version
		this.#isWide = version >= VERSION_WIDE_STATE_COUNTERS
		this.#hasAmbiguity = (flags & HEADER_FLAG_AMBIGUITY) === HEADER_FLAG_AMBIGUITY

		this.#hasSortedEdges =
			version >= VERSION_SLIM_DECODER && (flags & HEADER_FLAG_SORTED_EDGES) === HEADER_FLAG_SORTED_EDGES

		this.#stateEntrySize = this.#isWide ? WIDE_STATE_ENTRY_SIZE : NARROW_STATE_ENTRY_SIZE
		this.#placeLayout = placeEntryLayout(version, isSlim)

		const stateCount = view.getUint32(8, true)
		const edgeCount = view.getUint32(12, true)
		const placeCount = view.getUint32(16, true)
		const stringCount = view.getUint32(20, true)
		const stringBytes = view.getUint32(24, true)

		this.stateCount = stateCount

		if (IS_LITTLE_ENDIAN && (bytes.byteOffset & 3) === 0) {
			this.#stringOffsets = new Uint32Array(bytes.buffer, bytes.byteOffset + HEADER_SIZE, stringCount + 1)
		} else {
			this.#stringOffsets = new Uint32Array(stringCount + 1)

			for (let index = 0; index <= stringCount; index++) {
				this.#stringOffsets[index] = view.getUint32(HEADER_SIZE + index * 4, true)
			}
		}

		this.#stringDataStart = HEADER_SIZE + (stringCount + 1) * 4
		this.#stateTableStart = this.#stringDataStart + stringBytes
		this.#edgeTableStart = this.#stateTableStart + stateCount * this.#stateEntrySize
		this.#placeTableStart = this.#edgeTableStart + edgeCount * EDGE_ENTRY_SIZE

		this.#idTableStart = this.#placeLayout.idTable
			? idTableOffset(this.#placeTableStart, placeCount, this.#placeLayout)
			: 0

		const idCount = this.#placeLayout.idTable ? view.getUint32(this.#idTableStart, true) : 0

		this.#sparseParentTableStart = isSlim ? sparseParentTableOffset(this.#idTableStart, idCount) : 0
		this.#legacySortedEdges = this.#hasSortedEdges ? null : new Map()

		if (this.#hasSortedEdges && stateCount > 0) {
			const root = this.#stateEntry(0)
			this.#rootEdgeStart = root.edgeStart
			this.#rootEdgeCount = root.edgeCount
			this.#rootBuckets = this.#buildRootBuckets(root.edgeStart, root.edgeCount)
		} else {
			this.#rootEdgeStart = 0
			this.#rootEdgeCount = 0
			this.#rootBuckets = null
		}
	}

	/**
	 * Whether this FST binary uses the slim 16-byte decoder-only place layout.
	 */
	get isSlim(): boolean {
		return this.#placeLayout.slim
	}

	/**
	 * The number of place entries over all states.
	 */
	get placeCount(): number {
		if (this.#placeCount === null) {
			let count = 0

			for (let stateID = 0; stateID < this.stateCount; stateID++) {
				count += this.#stateEntry(stateID).placeCount
			}

			this.#placeCount = count
		}

		return this.#placeCount
	}

	get nodeCount(): number {
		return this.stateCount
	}

	walk(tokens: string[]): AncestrieMatch | null {
		let stateID = 0

		for (const token of tokens) {
			if (stateID >= this.stateCount) return null

			const next = this.#target(stateID, token)

			// No edge enters the root.
			// A target of 0 therefore marks a missing edge.
			if (!next) return null
			stateID = next
		}

		return { stateID, accepted: this.#stateEntry(stateID).placeCount > 0, depth: tokens.length }
	}

	walkFrom(prev: Pick<AncestrieMatch, "stateID" | "depth">, token: string): AncestrieMatch | null {
		if (prev.stateID >= this.stateCount) return null

		const next = this.#target(prev.stateID, token)

		if (!next) return null

		return { stateID: next, accepted: this.#stateEntry(next).placeCount > 0, depth: prev.depth + 1 }
	}

	accepting(stateID: number): PlaceEntry[] {
		if (stateID < 0 || stateID >= this.stateCount) return []

		const { placeStart, placeCount } = this.#stateEntry(stateID)
		const places: PlaceEntry[] = new Array(placeCount)

		for (let index = 0; index < placeCount; index++) {
			places[index] = this.#placeAt(placeStart + index)
		}

		return places
	}

	continuations(stateID: number): FSTContinuation[] {
		if (stateID < 0 || stateID >= this.stateCount) return []

		const { edgeStart, edgeCount } = this.#stateEntry(stateID)
		const result: FSTContinuation[] = []

		for (let edge = 0; edge < edgeCount; edge++) {
			const entry = this.#edgeTableStart + (edgeStart + edge) * EDGE_ENTRY_SIZE
			const targetState = this.#view.getUint32(entry + 4, true)

			result.push({
				token: this.#string(this.#view.getUint32(entry, true)),
				targetState,
				acceptingCount: this.#stateEntry(targetState).placeCount,
			})
		}

		return result
	}

	query(text: string): FSTQueryResult {
		const tokens = normalizeTokens(text)
		let stateID = 0
		let depth = 0

		for (const token of tokens) {
			const next = this.#target(stateID, token)

			if (!next) break
			stateID = next

			depth++
		}

		return {
			path: tokens.slice(0, depth),
			stateID,
			accepting: this.accepting(stateID),
			continuations: this.continuations(stateID),
		}
	}

	#stateEntry(stateID: number): { edgeStart: number; placeStart: number; edgeCount: number; placeCount: number } {
		const entry = this.#stateTableStart + stateID * this.#stateEntrySize
		const view = this.#view

		return {
			edgeStart: view.getUint32(entry, true),
			placeStart: view.getUint32(entry + 4, true),
			edgeCount: this.#isWide ? view.getUint32(entry + 8, true) : view.getUint16(entry + 8, true),
			placeCount: this.#isWide ? view.getUint32(entry + 12, true) : view.getUint16(entry + 10, true),
		}
	}

	#string(stringIndex: number): string {
		const start = this.#stringDataStart + this.#stringOffsets[stringIndex]!
		const end = this.#stringDataStart + this.#stringOffsets[stringIndex + 1]!

		return this.#decoder.decode(this.#bytes.subarray(start, end))
	}

	#compareEdgeToScratch(edgeIndex: number, queryLen: number): number {
		const entry = this.#edgeTableStart + edgeIndex * EDGE_ENTRY_SIZE
		const stringIndex = this.#view.getUint32(entry, true)
		const start = this.#stringDataStart + this.#stringOffsets[stringIndex]!
		const end = this.#stringDataStart + this.#stringOffsets[stringIndex + 1]!

		return compareUTF8Slices(this.#bytes, start, end, this.#scratch, 0, queryLen)
	}

	#compareTwoEdges(edgeIndexA: number, edgeIndexB: number): number {
		const strA = this.#view.getUint32(this.#edgeTableStart + edgeIndexA * EDGE_ENTRY_SIZE, true)
		const strB = this.#view.getUint32(this.#edgeTableStart + edgeIndexB * EDGE_ENTRY_SIZE, true)
		const startA = this.#stringDataStart + this.#stringOffsets[strA]!
		const endA = this.#stringDataStart + this.#stringOffsets[strA + 1]!
		const startB = this.#stringDataStart + this.#stringOffsets[strB]!
		const endB = this.#stringDataStart + this.#stringOffsets[strB + 1]!

		return compareUTF8Slices(this.#bytes, startA, endA, this.#bytes, startB, endB)
	}

	#getLegacySortedOrder(stateID: number, edgeStart: number, edgeCount: number): Uint32Array {
		const cache = this.#legacySortedEdges!
		let order = cache.get(stateID)

		if (!order) {
			order = new Uint32Array(edgeCount)

			for (let i = 0; i < edgeCount; i++) {
				order[i] = i
			}

			// Preserve relative order on duplicate tokens so binary search can keep the last target.
			order.sort((a, b) => this.#compareTwoEdges(edgeStart + a, edgeStart + b) || a - b)
			cache.set(stateID, order)
		}

		return order
	}

	#edgeFirstByte(edgeIndex: number): number {
		const entry = this.#edgeTableStart + edgeIndex * EDGE_ENTRY_SIZE
		const stringIndex = this.#view.getUint32(entry, true)
		const start = this.#stringDataStart + this.#stringOffsets[stringIndex]!
		const end = this.#stringDataStart + this.#stringOffsets[stringIndex + 1]!

		return end === start ? -1 : this.#bytes[start]!
	}

	#buildRootBuckets(edgeStart: number, edgeCount: number): Uint32Array {
		const buckets = new Uint32Array(ROOT_BYTE_BUCKET_COUNT + 1)

		if (edgeCount === 0) return buckets

		let prev = 0

		for (let byte = 0; byte < ROOT_BYTE_BUCKET_COUNT; byte++) {
			let lo = prev
			let hi = edgeCount

			while (lo < hi) {
				const mid = (lo + hi) >>> 1

				if (this.#edgeFirstByte(edgeStart + mid) < byte) {
					lo = mid + 1
				} else {
					hi = mid
				}
			}

			buckets[byte] = lo
			prev = lo
		}

		buckets[ROOT_BYTE_BUCKET_COUNT] = edgeCount

		return buckets
	}

	/**
	 * Returns the state the edge labeled `token` leads to from `stateID`, or 0 when there's no such edge.
	 */
	#target(stateID: number, token: string): number {
		let edgeStart: number
		let edgeCount: number

		if (stateID === 0 && this.#rootBuckets !== null) {
			edgeStart = this.#rootEdgeStart
			edgeCount = this.#rootEdgeCount
		} else {
			const entry = this.#stateTableStart + stateID * this.#stateEntrySize
			edgeStart = this.#view.getUint32(entry, true)
			edgeCount = this.#isWide ? this.#view.getUint32(entry + 8, true) : this.#view.getUint16(entry + 8, true)
		}

		if (edgeCount === 0) return 0

		const needed = token.length * 3

		if (needed > this.#scratch.length) {
			this.#scratch = new Uint8Array(needed)
		}

		const { written } = this.#encoder.encodeInto(token, this.#scratch)

		if (this.#hasSortedEdges) {
			let lo: number
			let hi: number

			if (stateID === 0 && this.#rootBuckets !== null) {
				if (written === 0) {
					lo = 0
					hi = this.#rootBuckets[0]! - 1
				} else {
					const firstByte = this.#scratch[0]!
					lo = this.#rootBuckets[firstByte]!
					hi = this.#rootBuckets[firstByte + 1]! - 1
				}
			} else {
				lo = 0
				hi = edgeCount - 1
			}

			while (lo <= hi) {
				const mid = (lo + hi) >>> 1
				const cmp = this.#compareEdgeToScratch(edgeStart + mid, written)

				if (cmp < 0) {
					lo = mid + 1
				} else if (cmp > 0) {
					hi = mid - 1
				} else {
					// Advance to the last matching edge in case a custom FST had duplicate tokens.
					let last = mid

					while (last + 1 < edgeCount && this.#compareEdgeToScratch(edgeStart + last + 1, written) === 0) {
						last++
					}

					return this.#view.getUint32(this.#edgeTableStart + (edgeStart + last) * EDGE_ENTRY_SIZE + 4, true)
				}
			}

			return 0
		}

		// Legacy v1–v6 files may hold unsorted edges.
		if (edgeCount <= LEGACY_LINEAR_SCAN_LIMIT) {
			for (let i = edgeCount - 1; i >= 0; i--) {
				if (this.#compareEdgeToScratch(edgeStart + i, written) === 0) {
					return this.#view.getUint32(this.#edgeTableStart + (edgeStart + i) * EDGE_ENTRY_SIZE + 4, true)
				}
			}

			return 0
		}

		const order = this.#getLegacySortedOrder(stateID, edgeStart, edgeCount)
		let lo = 0
		let hi = edgeCount - 1

		while (lo <= hi) {
			const mid = (lo + hi) >>> 1
			const cmp = this.#compareEdgeToScratch(edgeStart + order[mid]!, written)

			if (cmp < 0) {
				lo = mid + 1
			} else if (cmp > 0) {
				hi = mid - 1
			} else {
				let last = mid

				while (last + 1 < edgeCount && this.#compareEdgeToScratch(edgeStart + order[last + 1]!, written) === 0) {
					last++
				}

				return this.#view.getUint32(this.#edgeTableStart + (edgeStart + order[last]!) * EDGE_ENTRY_SIZE + 4, true)
			}
		}

		return 0
	}

	#readID = (idIndex: number): number => this.#view.getFloat64(this.#idTableStart + 4 + idIndex * 8, true)

	#placeAt(placeIndex: number): PlaceEntry {
		return decodePlaceEntry(
			this.#view,
			this.#placeTableStart + placeIndex * this.#placeLayout.size,
			this.#version,
			this.#placeLayout,
			this.#hasAmbiguity,
			(index) => this.#string(index),
			this.#placeLayout.idTable ? this.#readID : null,
			this.#placeLayout.slim ? { placeIndex, tableStart: this.#sparseParentTableStart } : undefined
		)
	}
}
