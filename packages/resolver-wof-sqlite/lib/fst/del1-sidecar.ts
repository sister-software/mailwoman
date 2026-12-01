// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compact binary 1-delete token sidecar (`FD1\0` v1) for decode-time FST fuzzy lookup.
 *
 *   `FST\0` v6 hashes whole normalized tokens, so a character edit-distance walk
 *   doesn't run against the trie directly.
 *   This sidecar indexes distinct normalized non-numeric tokens from high-referential
 *   FST entries into a sorted table of 32-bit FNV-1a 1-deletion hash buckets.
 *
 *   Because every candidate token retrieved from a bucket is verified with exact code-point
 *   Damerau-Levenshtein distance `<= 1`, a rare hash collision never produces a false
 *   positive, and omitting delete-key strings from disk keeps the sidecar around 0.6
 *   MiB for `fst-en-us.bin` and under 100 KiB for `fst-street-morphology.bin`.
 *
 *   Binary layout (little-endian, platform-free):
 *   - Header (32 bytes): magic `FD1\0`, version u16 (1), flags u16 (bit 0 = u16 postings),
 *     tokenCount u32, tokenStringBytes u32, bucketCount u32, postingCount u32,
 *     minTokenLength u16, maxTokenLength u16, maxBucketSize u16, reserved u16.
 *   - Token string table: `(tokenCount + 1)` u32 offsets (final sentinel) followed by UTF-8 bytes.
 *   - Delete-bucket hashes: `bucketCount` u32 FNV-1a hashes sorted strictly ascending.
 *   - Delete-bucket counts: `bucketCount` u8 posting counts (`1..maxBucketSize`).
 *   - Postings: `postingCount` u16 token IDs when flag bit 0 is set, else u32 token IDs.
 */

import { hashFNV1a } from "@mailwoman/core/coarse-placer/fnv-hash"

import { FSTMatcher } from "#fst/matcher"
import type { FSTContinuation, PlaceEntry } from "#fst/types"

/**
 * File magic `"FD1\0"` as bytes.
 *
 * @public
 */
export const DEL1_MAGIC_BYTES: readonly number[] = [0x46, 0x44, 0x31, 0x00]

/**
 * Binary format version written and accepted by this module.
 *
 * @public
 */
export const DEL1_FORMAT_VERSION = 1

/**
 * Fixed binary header size in bytes.
 *
 * @public
 */
export const DEL1_HEADER_SIZE = 32

/**
 * Header flag bit 0: postings store u16 token IDs because `tokenCount <= 65,535`.
 */
const DEL1_FLAG_U16_POSTINGS = 1

const MAX_U16_TOKEN_COUNT = 0xff_ff
const MAX_U8_BUCKET_SIZE = 0xff
const EMPTY_SLOT = -1

/**
 * Default minimum referential score for indexing an FST token.
 *
 * @public
 */
export const DEFAULT_DEL1_MIN_REFERENTIAL = 0.2

/**
 * Default minimum token length (in Unicode code points) for indexing.
 *
 * @public
 */
export const DEFAULT_DEL1_MIN_TOKEN_LENGTH = 5

/**
 * Default maximum token length (in Unicode code points) for indexing.
 *
 * @public
 */
export const DEFAULT_DEL1_MAX_TOKEN_LENGTH = 40

/**
 * Default maximum number of canonical token IDs retained per 1-delete hash bucket.
 *
 * @public
 */
export const DEFAULT_DEL1_MAX_BUCKET_SIZE = 16

const LETTER_RE = /\p{L}/u
const DIGIT_RE = /\p{N}/u

/**
 * Structural FST graph surface accepted by {@link buildFSTDel1Sidecar}.
 *
 * Satisfied by both {@link FSTMatcher} and {@link BinaryFSTMatcher}.
 *
 * @public
 */
export interface FSTGraphSource {
	readonly stateCount: number
	continuations(stateID: number): FSTContinuation[]
	accepting(stateID: number): PlaceEntry[]
}

/**
 * Options controlling which FST tokens enter a 1-delete sidecar.
 *
 * @public
 */
export interface BuildFSTDel1SidecarOpts {
	/**
	 * Minimum subtree referential score required for a token to be indexed.
	 *
	 * @defaultValue `0.2`
	 */
	minReferential?: number
	/**
	 * Minimum code-point length of an indexed token.
	 *
	 * @defaultValue `5`
	 */
	minTokenLength?: number
	/**
	 * Maximum code-point length of an indexed token.
	 *
	 * @defaultValue `40`
	 */
	maxTokenLength?: number
	/**
	 * Maximum number of canonical token IDs stored per 1-delete hash bucket (clamped to `1..255`).
	 *
	 * Higher-referential tokens are retained first when a bucket reaches the cap.
	 *
	 * @defaultValue `16`
	 */
	maxBucketSize?: number
}

/**
 * Summary counts for a built 1-delete token sidecar.
 *
 * @public
 */
export interface FSTDel1SidecarStats {
	tokenCount: number
	bucketCount: number
	postingCount: number
	byteLength: number
	minTokenLength: number
	maxTokenLength: number
	maxBucketSize: number
}

/**
 * Result of {@link buildFSTDel1Sidecar}.
 *
 * @public
 */
export interface BuiltFSTDel1Sidecar {
	bytes: Uint8Array
	stats: FSTDel1SidecarStats
}

/**
 * Returns the conventional sibling sidecar path for an FST artifact:
 * `fst-en-us.bin` maps to `fst-en-us.del1.bin`.
 *
 * Uses pure string manipulation so this module stays browser-safe with zero `node:path` imports.
 *
 * @public
 */
export function del1SidecarPathFor(fstPath: string | { toString(): string }): string {
	const raw = typeof fstPath === "string" ? fstPath : fstPath.toString()

	return raw.endsWith(".bin") ? `${raw.slice(0, -4)}.del1.bin` : `${raw}.del1.bin`
}

function isEligibleToken(token: string, minLength: number, maxLength: number): boolean {
	if (!token || DIGIT_RE.test(token) || !LETTER_RE.test(token)) return false
	const cpLength = [...token].length

	return cpLength >= minLength && cpLength <= maxLength
}

function tableCapacity(count: number): number {
	let capacity = 16

	while (capacity < count * 2) {
		capacity *= 2
	}

	return capacity
}

/**
 * Checks whether two code-point arrays have Damerau-Levenshtein distance `<= 1`
 * (identity, 1 deletion, 1 insertion, 1 substitution, or 1 adjacent transposition).
 */
function isWithinOneEditCodePoints(a: readonly string[], b: readonly string[]): boolean {
	const la = a.length
	const lb = b.length

	if (Math.abs(la - lb) > 1) return false

	const minLen = Math.min(la, lb)
	let i = 0

	while (i < minLen && a[i] === b[i]) {
		i++
	}

	if (i === minLen) return true

	if (la === lb) {
		// Single substitution at position `i`.
		let subMatches = true

		for (let j = i + 1; j < la; j++) {
			if (a[j] !== b[j]) {
				subMatches = false

				break
			}
		}

		if (subMatches) return true

		// Single adjacent transposition at `(i, i + 1)`.
		if (i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i]) {
			for (let j = i + 2; j < la; j++) {
				if (a[j] !== b[j]) return false
			}

			return true
		}

		return false
	}

	if (la > lb) {
		for (let j = i; j < lb; j++) {
			if (a[j + 1] !== b[j]) return false
		}

		return true
	}

	for (let j = i; j < la; j++) {
		if (a[j] !== b[j + 1]) return false
	}

	return true
}

/**
 * Computes the maximum referential score reachable from each state in `source`
 * and collects distinct eligible tokens with their highest reachable referential score.
 */
function collectEligibleTokens(
	source: FSTGraphSource,
	minReferential: number,
	minTokenLength: number,
	maxTokenLength: number
): Map<string, number> {
	const stateCount = source.stateCount

	if (stateCount === 0) return new Map()

	const nodes = source instanceof FSTMatcher ? source.toNodes() : null
	const maxRef = new Float32Array(stateCount).fill(-1)
	const visited = new Uint8Array(stateCount)
	const order: number[] = []
	const stack: number[] = [0]
	visited[0] = 1

	const edgesCache: FSTContinuation[][] | null = nodes ? null : new Array(stateCount)

	while (stack.length) {
		const u = stack.pop()!
		order.push(u)

		if (nodes) {
			for (const target of nodes[u]!.edges.values()) {
				if (target < stateCount && !visited[target]) {
					visited[target] = 1
					stack.push(target)
				}
			}
		} else {
			const conts = source.continuations(u)
			edgesCache![u] = conts

			for (const cont of conts) {
				if (cont.targetState < stateCount && !visited[cont.targetState]) {
					visited[cont.targetState] = 1
					stack.push(cont.targetState)
				}
			}
		}
	}

	for (let i = order.length - 1; i >= 0; i--) {
		const u = order[i]!
		let best = -1
		const places = nodes ? nodes[u]!.places : source.accepting(u)

		for (const place of places) {
			if (place.referential > best) {
				best = place.referential
			}
		}

		if (nodes) {
			for (const target of nodes[u]!.edges.values()) {
				const childBest = maxRef[target]!

				if (childBest > best) {
					best = childBest
				}
			}
		} else {
			for (const cont of edgesCache![u]!) {
				const childBest = maxRef[cont.targetState]!

				if (childBest > best) {
					best = childBest
				}
			}
		}

		maxRef[u] = best
	}

	const tokens = new Map<string, number>()

	for (const u of order) {
		if (nodes) {
			for (const [token, target] of nodes[u]!.edges) {
				const score = maxRef[target]!

				if (score < minReferential || !isEligibleToken(token, minTokenLength, maxTokenLength)) continue

				const prev = tokens.get(token)

				if (prev == null || score > prev) {
					tokens.set(token, score)
				}
			}
		} else {
			for (const cont of edgesCache![u]!) {
				const score = maxRef[cont.targetState]!

				if (score < minReferential || !isEligibleToken(cont.token, minTokenLength, maxTokenLength)) continue

				const prev = tokens.get(cont.token)

				if (prev == null || score > prev) {
					tokens.set(cont.token, score)
				}
			}
		}
	}

	return tokens
}

/**
 * Builds and serializes a compact `FD1\0` v1 1-delete token sidecar from an FST matcher.
 *
 * @public
 */
export function buildFSTDel1Sidecar(source: FSTGraphSource, opts: BuildFSTDel1SidecarOpts = {}): BuiltFSTDel1Sidecar {
	const minReferential = opts.minReferential ?? DEFAULT_DEL1_MIN_REFERENTIAL
	const minTokenLength = Math.max(2, Math.floor(opts.minTokenLength ?? DEFAULT_DEL1_MIN_TOKEN_LENGTH))
	const maxTokenLength = Math.max(minTokenLength, Math.floor(opts.maxTokenLength ?? DEFAULT_DEL1_MAX_TOKEN_LENGTH))

	const maxBucketSize = Math.min(
		MAX_U8_BUCKET_SIZE,
		Math.max(1, Math.floor(opts.maxBucketSize ?? DEFAULT_DEL1_MAX_BUCKET_SIZE))
	)

	const tokenScores = collectEligibleTokens(source, minReferential, minTokenLength, maxTokenLength)

	// Sort tokens by descending referential score (tie-break lexicographically) so lower token IDs
	// represent higher-referential places and bucket caps retain the most prominent tokens first.
	const sortedTokens = [...tokenScores.entries()]
		.toSorted(([tokA, refA], [tokB, refB]) => {
			if (refB !== refA) return refB - refA

			return tokA < tokB ? -1 : tokA > tokB ? 1 : 0
		})
		.map(([token]) => token)

	const bucketsByHash = new Map<number, number[]>()

	for (let tokenID = 0; tokenID < sortedTokens.length; tokenID++) {
		const cps = [...sortedTokens[tokenID]!]

		for (let i = 0; i < cps.length; i++) {
			// Adjacent identical code points produce the same deletion key.
			if (i > 0 && cps[i] === cps[i - 1]) continue

			const delKey = cps.slice(0, i).join("") + cps.slice(i + 1).join("")
			const hash = hashFNV1a(delKey) >>> 0
			let bucket = bucketsByHash.get(hash)

			if (!bucket) {
				bucket = [tokenID]
				bucketsByHash.set(hash, bucket)
			} else if (bucket.at(-1) !== tokenID && bucket.length < maxBucketSize) {
				bucket.push(tokenID)
			}
		}
	}

	const sortedHashes = [...bucketsByHash.keys()].toSorted((a, b) => a - b)
	const encoder = new TextEncoder()
	const encodedTokens = sortedTokens.map((token) => encoder.encode(token))

	let tokenStringBytes = 0

	for (const encoded of encodedTokens) {
		tokenStringBytes += encoded.byteLength
	}

	let postingCount = 0

	for (const hash of sortedHashes) {
		postingCount += bucketsByHash.get(hash)!.length
	}

	const tokenCount = sortedTokens.length
	const bucketCount = sortedHashes.length
	const usesU16Postings = tokenCount <= MAX_U16_TOKEN_COUNT
	const postingEntrySize = usesU16Postings ? 2 : 4

	const tokenOffsetsBytes = (tokenCount + 1) * 4
	const bucketHashesBytes = bucketCount * 4
	const bucketCountsBytes = bucketCount
	const postingsBytes = postingCount * postingEntrySize

	const totalBytes =
		DEL1_HEADER_SIZE + tokenOffsetsBytes + tokenStringBytes + bucketHashesBytes + bucketCountsBytes + postingsBytes

	const bytes = new Uint8Array(totalBytes)
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

	for (let i = 0; i < DEL1_MAGIC_BYTES.length; i++) {
		bytes[i] = DEL1_MAGIC_BYTES[i]!
	}

	view.setUint16(4, DEL1_FORMAT_VERSION, true)
	view.setUint16(6, usesU16Postings ? DEL1_FLAG_U16_POSTINGS : 0, true)
	view.setUint32(8, tokenCount, true)
	view.setUint32(12, tokenStringBytes, true)
	view.setUint32(16, bucketCount, true)
	view.setUint32(20, postingCount, true)
	view.setUint16(24, minTokenLength, true)
	view.setUint16(26, maxTokenLength, true)
	view.setUint16(28, maxBucketSize, true)
	view.setUint16(30, 0, true)

	let pos = DEL1_HEADER_SIZE
	let strOffset = 0

	for (const encoded of encodedTokens) {
		view.setUint32(pos, strOffset, true)
		pos += 4
		strOffset += encoded.byteLength
	}

	view.setUint32(pos, strOffset, true)
	pos += 4

	for (const encoded of encodedTokens) {
		bytes.set(encoded, pos)
		pos += encoded.byteLength
	}

	for (const hash of sortedHashes) {
		view.setUint32(pos, hash, true)
		pos += 4
	}

	for (const hash of sortedHashes) {
		bytes[pos] = bucketsByHash.get(hash)!.length
		pos += 1
	}

	for (const hash of sortedHashes) {
		for (const tokenID of bucketsByHash.get(hash)!) {
			if (usesU16Postings) {
				view.setUint16(pos, tokenID, true)
				pos += 2
			} else {
				view.setUint32(pos, tokenID, true)
				pos += 4
			}
		}
	}

	return {
		bytes,
		stats: {
			tokenCount,
			bucketCount,
			postingCount,
			byteLength: bytes.byteLength,
			minTokenLength,
			maxTokenLength,
			maxBucketSize,
		},
	}
}

/**
 * Reads an `FD1\0` v1 1-delete sidecar binary in place using typed arrays and `DataView`,
 * returning canonical indexed tokens within Damerau-Levenshtein distance `<= 1` in microseconds.
 *
 * @public
 */
export class BinaryFSTDel1Lookup {
	readonly tokenCount: number
	readonly bucketCount: number
	readonly postingCount: number
	readonly minTokenLength: number
	readonly maxTokenLength: number
	readonly maxBucketSize: number
	readonly byteLength: number

	readonly #bytes: Uint8Array
	readonly #view: DataView
	readonly #decoder = new TextDecoder("utf-8")
	readonly #usesU16Postings: boolean
	readonly #tokenStringsStart: number
	readonly #postingsStart: number
	readonly #tokenOffsets: Uint32Array
	readonly #bucketHashes: Uint32Array
	readonly #postingOffsets: Uint32Array
	readonly #exactTokenSlots: Int32Array

	constructor(input: ArrayBuffer | Uint8Array) {
		const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

		if (bytes.byteLength < DEL1_HEADER_SIZE) {
			throw new Error("FST del1 sidecar buffer too small for header")
		}

		if (DEL1_MAGIC_BYTES.some((byte, index) => bytes[index] !== byte)) {
			throw new Error("FST del1 sidecar magic mismatch")
		}

		const version = view.getUint16(4, true)

		if (version !== DEL1_FORMAT_VERSION) {
			throw new Error(`FST del1 sidecar version ${version} unsupported (expected ${DEL1_FORMAT_VERSION})`)
		}

		const flags = view.getUint16(6, true)
		const usesU16Postings = (flags & DEL1_FLAG_U16_POSTINGS) === DEL1_FLAG_U16_POSTINGS
		const tokenCount = view.getUint32(8, true)
		const tokenStringBytes = view.getUint32(12, true)
		const bucketCount = view.getUint32(16, true)
		const postingCount = view.getUint32(20, true)
		const minTokenLength = view.getUint16(24, true)
		const maxTokenLength = view.getUint16(26, true)
		const maxBucketSize = view.getUint16(28, true)

		const tokenOffsetsStart = DEL1_HEADER_SIZE
		const tokenStringsStart = tokenOffsetsStart + (tokenCount + 1) * 4
		const bucketHashesStart = tokenStringsStart + tokenStringBytes
		const bucketCountsStart = bucketHashesStart + bucketCount * 4
		const postingsStart = bucketCountsStart + bucketCount
		const postingEntrySize = usesU16Postings ? 2 : 4
		const expectedBytes = postingsStart + postingCount * postingEntrySize

		if (bytes.byteLength < expectedBytes) {
			throw new Error(`FST del1 sidecar truncated: expected ${expectedBytes} bytes, got ${bytes.byteLength}`)
		}

		const tokenOffsets = new Uint32Array(tokenCount + 1)

		for (let i = 0; i <= tokenCount; i++) {
			tokenOffsets[i] = view.getUint32(tokenOffsetsStart + i * 4, true)
		}

		if (tokenOffsets[tokenCount] !== tokenStringBytes) {
			throw new Error(
				`FST del1 sidecar string table sentinel mismatch: ${tokenOffsets[tokenCount]} !== ${tokenStringBytes}`
			)
		}

		const bucketHashes = new Uint32Array(bucketCount)

		for (let i = 0; i < bucketCount; i++) {
			bucketHashes[i] = view.getUint32(bucketHashesStart + i * 4, true)
		}

		const postingOffsets = new Uint32Array(bucketCount + 1)
		let running = 0

		for (let i = 0; i < bucketCount; i++) {
			postingOffsets[i] = running
			running += bytes[bucketCountsStart + i]!
		}

		postingOffsets[bucketCount] = running

		if (running !== postingCount) {
			throw new Error(`FST del1 sidecar posting count mismatch: sum ${running} !== header ${postingCount}`)
		}

		this.tokenCount = tokenCount
		this.bucketCount = bucketCount
		this.postingCount = postingCount
		this.minTokenLength = minTokenLength
		this.maxTokenLength = maxTokenLength
		this.maxBucketSize = maxBucketSize
		this.byteLength = bytes.byteLength

		this.#bytes = bytes
		this.#view = view
		this.#usesU16Postings = usesU16Postings
		this.#tokenStringsStart = tokenStringsStart
		this.#postingsStart = postingsStart
		this.#tokenOffsets = tokenOffsets
		this.#bucketHashes = bucketHashes
		this.#postingOffsets = postingOffsets
		this.#exactTokenSlots = new Int32Array(tableCapacity(tokenCount)).fill(EMPTY_SLOT)

		const mask = this.#exactTokenSlots.length - 1

		for (let tokenID = 0; tokenID < tokenCount; tokenID++) {
			const token = this.#tokenAt(tokenID)
			let slot = hashFNV1a(token) & mask

			while (this.#exactTokenSlots[slot] !== EMPTY_SLOT) {
				slot = (slot + 1) & mask
			}

			this.#exactTokenSlots[slot] = tokenID
		}
	}

	/**
	 * Reports whether `token` is stored directly in this sidecar's canonical token table.
	 */
	hasToken(token: string): boolean {
		return this.#findExactToken(token) !== EMPTY_SLOT
	}

	/**
	 * Returns all indexed canonical tokens within Damerau-Levenshtein distance `<= 1` of `query`,
	 * ordered by descending build-time referential priority (exact match first when present).
	 *
	 * Numeric or non-letter queries and queries outside `[minTokenLength - 1, maxTokenLength + 1]`
	 * code points immediately return `[]`.
	 */
	lookupFuzzyToken(query: string): string[] {
		if (this.tokenCount === 0 || !query || DIGIT_RE.test(query) || !LETTER_RE.test(query)) {
			return []
		}

		const cps = [...query]

		if (cps.length < this.minTokenLength - 1 || cps.length > this.maxTokenLength + 1) {
			return []
		}

		const matched = new Set<number>()

		const checkCandidate = (tokenID: number): void => {
			if (matched.has(tokenID)) return

			if (isWithinOneEditCodePoints(cps, [...this.#tokenAt(tokenID)])) {
				matched.add(tokenID)
			}
		}

		// Exact token hit (distance 0) and 1-deletion query hit (`query` equals a 1-deletion of canonical).
		const exactID = this.#findExactToken(query)

		if (exactID !== EMPTY_SLOT) {
			matched.add(exactID)
		}

		this.#visitBucket(hashFNV1a(query) >>> 0, checkCandidate)

		// Probe every unique 1-deletion of `query` against:
		// 1. Exact canonical tokens (recovers 1-insertion queries such as `aucklland` -> `auckland`).
		// 2. Delete-key buckets (recovers 1-substitution and adjacent transposition
		//    such as `aucklnad` -> `auckland`).
		for (let i = 0; i < cps.length; i++) {
			if (i > 0 && cps[i] === cps[i - 1]) continue

			const delKey = cps.slice(0, i).join("") + cps.slice(i + 1).join("")
			const delExactID = this.#findExactToken(delKey)

			if (delExactID !== EMPTY_SLOT) {
				matched.add(delExactID)
			}

			this.#visitBucket(hashFNV1a(delKey) >>> 0, checkCandidate)
		}

		if (!matched.size) return []

		const sortedIDs = [...matched].toSorted((a, b) => {
			if (a === exactID) return -1

			if (b === exactID) return 1

			return a - b
		})

		return sortedIDs.map((id) => this.#tokenAt(id))
	}

	#tokenAt(tokenID: number): string {
		const start = this.#tokenStringsStart + this.#tokenOffsets[tokenID]!
		const end = this.#tokenStringsStart + this.#tokenOffsets[tokenID + 1]!

		return this.#decoder.decode(this.#bytes.subarray(start, end))
	}

	#findExactToken(token: string): number {
		if (this.tokenCount === 0) return EMPTY_SLOT

		const mask = this.#exactTokenSlots.length - 1
		let slot = hashFNV1a(token) & mask

		for (;;) {
			const tokenID = this.#exactTokenSlots[slot]!

			if (tokenID === EMPTY_SLOT) return EMPTY_SLOT

			if (this.#tokenAt(tokenID) === token) return tokenID
			slot = (slot + 1) & mask
		}
	}

	#visitBucket(hash: number, visitor: (tokenID: number) => void): void {
		const bucketIdx = this.#findBucket(hash)

		if (bucketIdx < 0) return

		const start = this.#postingOffsets[bucketIdx]!
		const end = this.#postingOffsets[bucketIdx + 1]!

		if (this.#usesU16Postings) {
			for (let i = start; i < end; i++) {
				visitor(this.#view.getUint16(this.#postingsStart + i * 2, true))
			}
		} else {
			for (let i = start; i < end; i++) {
				visitor(this.#view.getUint32(this.#postingsStart + i * 4, true))
			}
		}
	}

	#findBucket(targetHash: number): number {
		let lo = 0
		let hi = this.bucketCount - 1

		while (lo <= hi) {
			const mid = (lo + hi) >>> 1
			const hash = this.#bucketHashes[mid]!

			if (hash === targetHash) return mid

			if (hash < targetHash) {
				lo = mid + 1
			} else {
				hi = mid - 1
			}
		}

		return -1
	}
}
