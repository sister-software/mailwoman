// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact binary 1-delete token sidecar (`FD1\0` v2, with v1 read compatibility).
 *
 * Indexes normalized non-numeric tokens into 32-bit FNV-1a 1-delete and skeleton buckets.
 *
 * In v2, offset, slot, and bucket arrays sit on aligned boundaries for zero-copy views.
 * `BinaryFSTDel1Lookup` binds views in O(1) without string decoding or prefix sums.
 */

import { isEligibleSkeleton, placeSkeleton } from "@mailwoman/codex/names/skeleton"
import { hashFNV1a } from "@mailwoman/core/coarse-placer/fnv-hash"
import { oneEditDistance } from "@mailwoman/match/comparators"

import {
	align4Bytes,
	buildExactTokenSlots,
	DEL1_FLAG_HAS_SKELETONS,
	DEL1_FLAG_U16_OFFSETS,
	DEL1_FLAG_U16_POSTINGS,
	EMPTY_SLOT,
	EMPTY_U16_SLOT,
	MAX_U16_TOKEN_COUNT,
	parseSidecarHeader,
	parseSidecarV1Sections,
	parseSidecarV2Sections,
	writeBucketSection,
} from "#fst/del1-sidecar/codec"
import { FSTMatcher } from "#fst/matcher"
import type { FSTContinuation, PlaceEntry } from "#fst/types"

/**
 * File magic `"FD1\0"` as bytes.
 *
 * @public
 */
export const DEL1_MAGIC_BYTES: readonly number[] = [0x46, 0x44, 0x31, 0x00]

/**
 * Binary format version written by {@link buildFSTDel1Sidecar}.
 *
 * @public
 */
export const DEL1_FORMAT_VERSION = 2

/**
 * Fixed v2 binary header size in bytes.
 *
 * @public
 */
export const DEL1_HEADER_SIZE = 48

const MAX_U8_BUCKET_SIZE = 0xff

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
 * Default maximum number of canonical token IDs retained per 1-delete or skeleton hash bucket.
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
 * Options controlling which FST tokens and sections enter a 1-delete sidecar.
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
	 * Maximum number of canonical token IDs stored per hash bucket (clamped to `1..255`).
	 *
	 * Higher-referential tokens are retained first when a bucket reaches the cap.
	 *
	 * @defaultValue `16`
	 */
	maxBucketSize?: number
	/**
	 * When `true`, appends pre-serialized multilingual skeleton buckets for multi-edit phonetic
	 * and orthographic token recovery via {@link BinaryFSTDel1Lookup.lookupSkeletonToken}.
	 *
	 * @defaultValue `false`
	 */
	includeSkeletons?: boolean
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
	skelBucketCount: number
	skelPostingCount: number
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

function indexTokenBuckets(
	sortedTokens: readonly string[],
	maxBucketSize: number,
	includeSkeletons: boolean
): {
	bucketsByHash: Map<number, number[]>
	skelBucketsByHash: Map<number, number[]> | null
} {
	const bucketsByHash = new Map<number, number[]>()
	const skelBucketsByHash = includeSkeletons ? new Map<number, number[]>() : null

	for (let tokenID = 0; tokenID < sortedTokens.length; tokenID++) {
		const token = sortedTokens[tokenID]!
		const cps = [...token]

		for (let i = 0; i < cps.length; i++) {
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

		if (skelBucketsByHash) {
			const skel = placeSkeleton(token)

			if (isEligibleSkeleton(skel)) {
				const skelHash = hashFNV1a(skel) >>> 0
				let skelBucket = skelBucketsByHash.get(skelHash)

				if (!skelBucket) {
					skelBucket = [tokenID]
					skelBucketsByHash.set(skelHash, skelBucket)
				} else if (skelBucket.at(-1) !== tokenID && skelBucket.length < maxBucketSize) {
					skelBucket.push(tokenID)
				}
			}
		}
	}

	return { bucketsByHash, skelBucketsByHash }
}

function writeTokenOffsetsAndStrings(
	bytes: Uint8Array,
	view: DataView,
	encodedTokens: readonly Uint8Array[],
	tokenOffsetsStart: number,
	tokenStringsStart: number,
	usesU16Offsets: boolean
): void {
	let pos = tokenOffsetsStart
	let strOffset = 0

	for (const encoded of encodedTokens) {
		if (usesU16Offsets) {
			view.setUint16(pos, strOffset, true)
			pos += 2
		} else {
			view.setUint32(pos, strOffset, true)
			pos += 4
		}

		strOffset += encoded.byteLength
	}

	if (usesU16Offsets) {
		view.setUint16(pos, strOffset, true)
	} else {
		view.setUint32(pos, strOffset, true)
	}

	pos = tokenStringsStart

	for (const encoded of encodedTokens) {
		bytes.set(encoded, pos)
		pos += encoded.byteLength
	}
}

/**
 * Builds and serializes a compact zero-copy `FD1\0` v2 1-delete token sidecar from an FST matcher,
 * with pre-serialized `postingOffsets`, `exactTokenSlots`, and optional multilingual skeleton buckets.
 *
 * @public
 */
export function buildFSTDel1Sidecar(source: FSTGraphSource, opts: BuildFSTDel1SidecarOpts = {}): BuiltFSTDel1Sidecar {
	const minReferential = opts.minReferential ?? DEFAULT_DEL1_MIN_REFERENTIAL
	const minTokenLength = Math.max(2, Math.floor(opts.minTokenLength ?? DEFAULT_DEL1_MIN_TOKEN_LENGTH))
	const maxTokenLength = Math.max(minTokenLength, Math.floor(opts.maxTokenLength ?? DEFAULT_DEL1_MAX_TOKEN_LENGTH))
	const includeSkeletons = Boolean(opts.includeSkeletons)

	const maxBucketSize = Math.min(
		MAX_U8_BUCKET_SIZE,
		Math.max(1, Math.floor(opts.maxBucketSize ?? DEFAULT_DEL1_MAX_BUCKET_SIZE))
	)

	const tokenScores = collectEligibleTokens(source, minReferential, minTokenLength, maxTokenLength)

	const sortedTokens = [...tokenScores.entries()]
		.toSorted(([tokA, refA], [tokB, refB]) => (refB !== refA ? refB - refA : tokA < tokB ? -1 : tokA > tokB ? 1 : 0))
		.map(([token]) => token)

	const { bucketsByHash, skelBucketsByHash } = indexTokenBuckets(sortedTokens, maxBucketSize, includeSkeletons)
	const sortedHashes = [...bucketsByHash.keys()].toSorted((a, b) => a - b)
	const sortedSkelHashes = skelBucketsByHash ? [...skelBucketsByHash.keys()].toSorted((a, b) => a - b) : []

	const encoder = new TextEncoder()
	const encodedTokens = sortedTokens.map((token) => encoder.encode(token))
	const tokenStringBytes = encodedTokens.reduce((sum, encoded) => sum + encoded.byteLength, 0)
	const postingCount = sortedHashes.reduce((sum, hash) => sum + bucketsByHash.get(hash)!.length, 0)

	const skelPostingCount = skelBucketsByHash
		? sortedSkelHashes.reduce((sum, hash) => sum + skelBucketsByHash.get(hash)!.length, 0)
		: 0

	const tokenCount = sortedTokens.length
	const bucketCount = sortedHashes.length
	const skelBucketCount = sortedSkelHashes.length
	const exactTokenSlots = buildExactTokenSlots(sortedTokens)
	const exactSlotCount = exactTokenSlots.length
	const usesU16Postings = tokenCount <= MAX_U16_TOKEN_COUNT

	const usesU16Offsets =
		tokenCount < MAX_U16_TOKEN_COUNT &&
		tokenStringBytes <= MAX_U16_TOKEN_COUNT &&
		postingCount <= MAX_U16_TOKEN_COUNT &&
		skelPostingCount <= MAX_U16_TOKEN_COUNT

	const offsetEntrySize = usesU16Offsets ? 2 : 4
	const postingEntrySize = usesU16Postings ? 2 : 4

	const tokenOffsetsStart = DEL1_HEADER_SIZE
	const tokenStringsStart = tokenOffsetsStart + (tokenCount + 1) * offsetEntrySize
	const exactSlotsStart = align4Bytes(tokenStringsStart + tokenStringBytes)
	const bucketHashesStart = align4Bytes(exactSlotsStart + exactSlotCount * offsetEntrySize)
	const postingOffsetsStart = bucketHashesStart + bucketCount * 4
	const postingsStart = align4Bytes(postingOffsetsStart + (bucketCount + 1) * offsetEntrySize)
	const postingsEnd = postingsStart + postingCount * postingEntrySize

	const skelHashesStart = includeSkeletons ? align4Bytes(postingsEnd) : postingsEnd
	const skelPostingOffsetsStart = includeSkeletons ? skelHashesStart + skelBucketCount * 4 : postingsEnd

	const skelPostingsStart = includeSkeletons
		? align4Bytes(skelPostingOffsetsStart + (skelBucketCount + 1) * offsetEntrySize)
		: postingsEnd

	const totalBytes = includeSkeletons ? skelPostingsStart + skelPostingCount * postingEntrySize : postingsEnd

	const bytes = new Uint8Array(totalBytes)
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

	for (let i = 0; i < DEL1_MAGIC_BYTES.length; i++) {
		bytes[i] = DEL1_MAGIC_BYTES[i]!
	}

	const flags =
		(usesU16Postings ? DEL1_FLAG_U16_POSTINGS : 0) |
		(includeSkeletons ? DEL1_FLAG_HAS_SKELETONS : 0) |
		(usesU16Offsets ? DEL1_FLAG_U16_OFFSETS : 0)

	view.setUint16(4, DEL1_FORMAT_VERSION, true)
	view.setUint16(6, flags, true)
	view.setUint32(8, tokenCount, true)
	view.setUint32(12, tokenStringBytes, true)
	view.setUint32(16, bucketCount, true)
	view.setUint32(20, postingCount, true)
	view.setUint16(24, minTokenLength, true)
	view.setUint16(26, maxTokenLength, true)
	view.setUint16(28, maxBucketSize, true)
	view.setUint16(30, 0, true)
	view.setUint32(32, exactSlotCount, true)
	view.setUint32(36, skelBucketCount, true)
	view.setUint32(40, skelPostingCount, true)
	view.setUint32(44, 0, true)

	writeTokenOffsetsAndStrings(bytes, view, encodedTokens, tokenOffsetsStart, tokenStringsStart, usesU16Offsets)

	for (let i = 0; i < exactSlotCount; i++) {
		const slotVal = exactTokenSlots[i]!

		if (usesU16Offsets) {
			view.setUint16(exactSlotsStart + i * 2, slotVal === EMPTY_SLOT ? EMPTY_U16_SLOT : slotVal, true)
		} else {
			view.setInt32(exactSlotsStart + i * 4, slotVal, true)
		}
	}

	writeBucketSection(
		view,
		sortedHashes,
		bucketsByHash,
		bucketHashesStart,
		postingOffsetsStart,
		postingsStart,
		usesU16Offsets,
		usesU16Postings
	)

	if (includeSkeletons && skelBucketsByHash) {
		writeBucketSection(
			view,
			sortedSkelHashes,
			skelBucketsByHash,
			skelHashesStart,
			skelPostingOffsetsStart,
			skelPostingsStart,
			usesU16Offsets,
			usesU16Postings
		)
	}

	return {
		bytes,
		stats: {
			tokenCount,
			bucketCount,
			postingCount,
			skelBucketCount,
			skelPostingCount,
			byteLength: bytes.byteLength,
			minTokenLength,
			maxTokenLength,
			maxBucketSize,
		},
	}
}

/**
 * Reads an `FD1\0` v2 (or legacy v1) 1-delete sidecar binary in place using zero-copy
 * typed-array views on aligned buffers, returning canonical indexed tokens within
 * Damerau-Levenshtein distance `<= 1` or matching multilingual skeleton in microseconds.
 *
 * @public
 */
export class BinaryFSTDel1Lookup {
	readonly version: number
	readonly tokenCount: number
	readonly bucketCount: number
	readonly postingCount: number
	readonly hasSkeletons: boolean
	readonly skelBucketCount: number
	readonly skelPostingCount: number
	readonly minTokenLength: number
	readonly maxTokenLength: number
	readonly maxBucketSize: number
	readonly byteLength: number

	readonly #bytes: Uint8Array
	readonly #view: DataView
	readonly #decoder = new TextDecoder("utf-8")
	readonly #usesU16Postings: boolean
	readonly #emptySlot: number
	readonly #tokenStringsStart: number
	readonly #postingsStart: number
	readonly #skelPostingsStart: number
	readonly #tokenOffsets: Uint16Array | Uint32Array
	readonly #bucketHashes: Uint32Array
	readonly #postingOffsets: Uint16Array | Uint32Array
	readonly #exactTokenSlots: Uint16Array | Int32Array
	readonly #skelBucketHashes: Uint32Array
	readonly #skelPostingOffsets: Uint16Array | Uint32Array

	constructor(input: ArrayBuffer | Uint8Array) {
		const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		const header = parseSidecarHeader(bytes, view)

		const sections =
			header.version === DEL1_FORMAT_VERSION
				? parseSidecarV2Sections(bytes, view, header)
				: parseSidecarV1Sections(bytes, view, header, this.#decoder)

		this.version = header.version
		this.tokenCount = header.tokenCount
		this.bucketCount = header.bucketCount
		this.postingCount = header.postingCount
		this.hasSkeletons = sections.hasSkeletons
		this.skelBucketCount = sections.skelBucketCount
		this.skelPostingCount = sections.skelPostingCount
		this.minTokenLength = header.minTokenLength
		this.maxTokenLength = header.maxTokenLength
		this.maxBucketSize = header.maxBucketSize
		this.byteLength = bytes.byteLength

		this.#bytes = bytes
		this.#view = view
		this.#usesU16Postings = header.usesU16Postings
		this.#emptySlot = sections.emptySlot
		this.#tokenStringsStart = sections.tokenStringsStart
		this.#postingsStart = sections.postingsStart
		this.#skelPostingsStart = sections.skelPostingsStart
		this.#tokenOffsets = sections.tokenOffsets
		this.#bucketHashes = sections.bucketHashes
		this.#postingOffsets = sections.postingOffsets
		this.#exactTokenSlots = sections.exactTokenSlots
		this.#skelBucketHashes = sections.skelBucketHashes
		this.#skelPostingOffsets = sections.skelPostingOffsets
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

			if (oneEditDistance(query, this.#tokenAt(tokenID)) <= 1) {
				matched.add(tokenID)
			}
		}

		const exactID = this.#findExactToken(query)

		if (exactID !== EMPTY_SLOT) {
			matched.add(exactID)
		}

		this.#visitBucket(hashFNV1a(query) >>> 0, checkCandidate)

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

	/**
	 * Returns indexed tokens sharing the multilingual {@link placeSkeleton} of `query`.
	 *
	 * Returns `[]` when skeleton buckets are absent or `query` doesn't yield an eligible skeleton.
	 */
	lookupSkeletonToken(query: string): string[] {
		if (!this.hasSkeletons || this.skelBucketCount === 0 || !query || DIGIT_RE.test(query) || !LETTER_RE.test(query)) {
			return []
		}

		const skel = placeSkeleton(query)

		if (!isEligibleSkeleton(skel)) return []

		const bucketIdx = this.#findHashIn(this.#skelBucketHashes, hashFNV1a(skel) >>> 0)

		if (bucketIdx < 0) return []

		const start = this.#skelPostingOffsets[bucketIdx]!
		const end = this.#skelPostingOffsets[bucketIdx + 1]!
		const results: string[] = []

		for (let i = start; i < end; i++) {
			const tokenID = this.#usesU16Postings
				? this.#view.getUint16(this.#skelPostingsStart + i * 2, true)
				: this.#view.getUint32(this.#skelPostingsStart + i * 4, true)

			const candidate = this.#tokenAt(tokenID)

			if (placeSkeleton(candidate) === skel) {
				results.push(candidate)
			}
		}

		return results
	}

	#tokenAt(tokenID: number): string {
		const start = this.#tokenStringsStart + this.#tokenOffsets[tokenID]!
		const end = this.#tokenStringsStart + this.#tokenOffsets[tokenID + 1]!

		return this.#decoder.decode(this.#bytes.subarray(start, end))
	}

	#findExactToken(token: string): number {
		if (this.tokenCount === 0 || !this.#exactTokenSlots.length) return EMPTY_SLOT

		const mask = this.#exactTokenSlots.length - 1
		let slot = hashFNV1a(token) & mask

		for (;;) {
			const tokenID = this.#exactTokenSlots[slot]!

			if (tokenID === this.#emptySlot) return EMPTY_SLOT

			if (this.#tokenAt(tokenID) === token) return tokenID
			slot = (slot + 1) & mask
		}
	}

	#visitBucket(hash: number, visitor: (tokenID: number) => void): void {
		const bucketIdx = this.#findHashIn(this.#bucketHashes, hash)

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

	#findHashIn(hashes: Uint32Array, targetHash: number): number {
		let lo = 0
		let hi = hashes.length - 1

		while (lo <= hi) {
			const mid = (lo + hi) >>> 1
			const hash = hashes[mid]!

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
