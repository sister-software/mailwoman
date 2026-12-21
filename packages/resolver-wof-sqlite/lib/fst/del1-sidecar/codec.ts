// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Binary section encoding and zero-copy parsing helpers for `FD1\0` sidecars.
 */

import { hashFNV1a } from "@mailwoman/core/coarse-placer/fnv-hash"

const IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1

const FD1_MAGIC_BYTES: readonly number[] = [0x46, 0x44, 0x31, 0x00]
const FD1_LEGACY_V1_VERSION = 1
const FD1_V2_VERSION = 2
const FD1_V1_HEADER_SIZE = 32
const FD1_V2_HEADER_SIZE = 48

/**
 * Header flag indicating 16-bit unsigned posting token IDs (set when `tokenCount <= 0xffff`).
 */
export const DEL1_FLAG_U16_POSTINGS = 1

/**
 * Header flag indicating appended multilingual skeleton hash buckets.
 */
export const DEL1_FLAG_HAS_SKELETONS = 2

/**
 * Header flag indicating 16-bit unsigned offsets and exact-token slots.
 */
export const DEL1_FLAG_U16_OFFSETS = 4

/**
 * Maximum token count supported by 16-bit posting IDs (`65,535`).
 */
export const MAX_U16_TOKEN_COUNT = 0xff_ff

/**
 * Empty open-addressing hash slot sentinel for 32-bit exact-token slot tables.
 */
export const EMPTY_SLOT = -1

/**
 * Empty open-addressing hash slot sentinel for compact 16-bit exact-token slot tables.
 */
export const EMPTY_U16_SLOT = 0xff_ff

export interface ParsedSidecarHeader {
	version: number
	flags: number
	usesU16Postings: boolean
	usesU16Offsets: boolean
	tokenCount: number
	tokenStringBytes: number
	bucketCount: number
	postingCount: number
	minTokenLength: number
	maxTokenLength: number
	maxBucketSize: number
}

export interface ParsedSidecarSections {
	hasSkeletons: boolean
	emptySlot: number
	skelBucketCount: number
	skelPostingCount: number
	tokenStringsStart: number
	postingsStart: number
	skelPostingsStart: number
	tokenOffsets: Uint16Array | Uint32Array
	bucketHashes: Uint32Array
	postingOffsets: Uint16Array | Uint32Array
	exactTokenSlots: Uint16Array | Int32Array
	skelBucketHashes: Uint32Array
	skelPostingOffsets: Uint16Array | Uint32Array
}

export function align4Bytes(offset: number): number {
	return (offset + 3) & ~3
}

function isPowerOfTwo(n: number): boolean {
	return n > 0 && (n & (n - 1)) === 0
}

export function tableCapacity(count: number): number {
	if (count === 0) return 0

	let capacity = 16

	while (capacity < count * 2) {
		capacity *= 2
	}

	return capacity
}

function readUint16View(bytes: Uint8Array, view: DataView, byteOffset: number, length: number): Uint16Array {
	if (length === 0) return new Uint16Array(0)

	const absOffset = bytes.byteOffset + byteOffset

	if (IS_LITTLE_ENDIAN && (absOffset & 1) === 0) {
		return new Uint16Array(bytes.buffer, absOffset, length)
	}

	const copy = new Uint16Array(length)

	for (let i = 0; i < length; i++) {
		copy[i] = view.getUint16(byteOffset + i * 2, true)
	}

	return copy
}

function readUint32View(bytes: Uint8Array, view: DataView, byteOffset: number, length: number): Uint32Array {
	if (length === 0) return new Uint32Array(0)

	const absOffset = bytes.byteOffset + byteOffset

	if (IS_LITTLE_ENDIAN && (absOffset & 3) === 0) {
		return new Uint32Array(bytes.buffer, absOffset, length)
	}

	const copy = new Uint32Array(length)

	for (let i = 0; i < length; i++) {
		copy[i] = view.getUint32(byteOffset + i * 4, true)
	}

	return copy
}

function readInt32View(bytes: Uint8Array, view: DataView, byteOffset: number, length: number): Int32Array {
	if (length === 0) return new Int32Array(0)

	const absOffset = bytes.byteOffset + byteOffset

	if (IS_LITTLE_ENDIAN && (absOffset & 3) === 0) {
		return new Int32Array(bytes.buffer, absOffset, length)
	}

	const copy = new Int32Array(length)

	for (let i = 0; i < length; i++) {
		copy[i] = view.getInt32(byteOffset + i * 4, true)
	}

	return copy
}

export function writeBucketSection(
	view: DataView,
	sortedHashes: readonly number[],
	bucketsByHash: ReadonlyMap<number, readonly number[]>,
	hashesStart: number,
	offsetsStart: number,
	postingsStart: number,
	usesU16Offsets: boolean,
	usesU16Postings: boolean
): void {
	let pos = hashesStart

	for (const hash of sortedHashes) {
		view.setUint32(pos, hash, true)
		pos += 4
	}

	pos = offsetsStart
	let running = 0

	for (const hash of sortedHashes) {
		if (usesU16Offsets) {
			view.setUint16(pos, running, true)
			pos += 2
		} else {
			view.setUint32(pos, running, true)
			pos += 4
		}

		running += bucketsByHash.get(hash)!.length
	}

	if (usesU16Offsets) {
		view.setUint16(pos, running, true)
	} else {
		view.setUint32(pos, running, true)
	}

	pos = postingsStart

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
}

export function buildExactTokenSlots(sortedTokens: readonly string[]): Int32Array {
	const count = sortedTokens.length
	const capacity = tableCapacity(count)
	const slots = new Int32Array(capacity).fill(EMPTY_SLOT)

	if (count === 0) return slots

	const mask = capacity - 1

	for (let tokenID = 0; tokenID < count; tokenID++) {
		let slot = hashFNV1a(sortedTokens[tokenID]!) & mask

		while (slots[slot] !== EMPTY_SLOT) {
			slot = (slot + 1) & mask
		}

		slots[slot] = tokenID
	}

	return slots
}

export function parseSidecarHeader(bytes: Uint8Array, view: DataView): ParsedSidecarHeader {
	if (bytes.byteLength < FD1_V1_HEADER_SIZE) {
		throw new Error("FST del1 sidecar buffer too small for header")
	}

	if (FD1_MAGIC_BYTES.some((byte, index) => bytes[index] !== byte)) {
		throw new Error("FST del1 sidecar magic mismatch")
	}

	const version = view.getUint16(4, true)

	if (version !== FD1_LEGACY_V1_VERSION && version !== FD1_V2_VERSION) {
		throw new Error(
			`FST del1 sidecar version ${version} unsupported (expected ${FD1_LEGACY_V1_VERSION} or ${FD1_V2_VERSION})`
		)
	}

	if (version === FD1_V2_VERSION && bytes.byteLength < FD1_V2_HEADER_SIZE) {
		throw new Error("FST del1 sidecar buffer too small for v2 header")
	}

	const flags = view.getUint16(6, true)

	return {
		version,
		flags,
		usesU16Postings: (flags & DEL1_FLAG_U16_POSTINGS) === DEL1_FLAG_U16_POSTINGS,
		usesU16Offsets: (flags & DEL1_FLAG_U16_OFFSETS) === DEL1_FLAG_U16_OFFSETS,
		tokenCount: view.getUint32(8, true),
		tokenStringBytes: view.getUint32(12, true),
		bucketCount: view.getUint32(16, true),
		postingCount: view.getUint32(20, true),
		minTokenLength: view.getUint16(24, true),
		maxTokenLength: view.getUint16(26, true),
		maxBucketSize: view.getUint16(28, true),
	}
}

export function parseSidecarV2Sections(
	bytes: Uint8Array,
	view: DataView,
	header: ParsedSidecarHeader
): ParsedSidecarSections {
	const { flags, usesU16Postings, usesU16Offsets, tokenCount, tokenStringBytes, bucketCount, postingCount } = header
	const hasSkeletons = (flags & DEL1_FLAG_HAS_SKELETONS) === DEL1_FLAG_HAS_SKELETONS
	const exactSlotCount = view.getUint32(32, true)
	const skelBucketCount = hasSkeletons ? view.getUint32(36, true) : 0
	const skelPostingCount = hasSkeletons ? view.getUint32(40, true) : 0

	if (tokenCount > 0 && (!isPowerOfTwo(exactSlotCount) || exactSlotCount <= tokenCount)) {
		throw new Error(`FST del1 sidecar invalid exactSlotCount ${exactSlotCount} for ${tokenCount} tokens`)
	}

	const offsetEntrySize = usesU16Offsets ? 2 : 4
	const postingEntrySize = usesU16Postings ? 2 : 4
	const tokenOffsetsStart = FD1_V2_HEADER_SIZE
	const tokenStringsStart = tokenOffsetsStart + (tokenCount + 1) * offsetEntrySize
	const exactSlotsStart = align4Bytes(tokenStringsStart + tokenStringBytes)
	const bucketHashesStart = align4Bytes(exactSlotsStart + exactSlotCount * offsetEntrySize)
	const postingOffsetsStart = bucketHashesStart + bucketCount * 4
	const postingsStart = align4Bytes(postingOffsetsStart + (bucketCount + 1) * offsetEntrySize)
	const postingsEnd = postingsStart + postingCount * postingEntrySize

	const skelHashesStart = hasSkeletons ? align4Bytes(postingsEnd) : postingsEnd
	const skelPostingOffsetsStart = hasSkeletons ? skelHashesStart + skelBucketCount * 4 : postingsEnd

	const skelPostingsStart = hasSkeletons
		? align4Bytes(skelPostingOffsetsStart + (skelBucketCount + 1) * offsetEntrySize)
		: postingsEnd

	const expectedBytes = hasSkeletons ? skelPostingsStart + skelPostingCount * postingEntrySize : postingsEnd

	if (bytes.byteLength < expectedBytes) {
		throw new Error(`FST del1 sidecar truncated: expected ${expectedBytes} bytes, got ${bytes.byteLength}`)
	}

	const tokenOffsets = usesU16Offsets
		? readUint16View(bytes, view, tokenOffsetsStart, tokenCount + 1)
		: readUint32View(bytes, view, tokenOffsetsStart, tokenCount + 1)

	if (tokenOffsets[tokenCount] !== tokenStringBytes) {
		throw new Error(
			`FST del1 sidecar string table sentinel mismatch: ${tokenOffsets[tokenCount]} !== ${tokenStringBytes}`
		)
	}

	const exactTokenSlots = usesU16Offsets
		? readUint16View(bytes, view, exactSlotsStart, exactSlotCount)
		: readInt32View(bytes, view, exactSlotsStart, exactSlotCount)

	const bucketHashes = readUint32View(bytes, view, bucketHashesStart, bucketCount)

	const postingOffsets = usesU16Offsets
		? readUint16View(bytes, view, postingOffsetsStart, bucketCount + 1)
		: readUint32View(bytes, view, postingOffsetsStart, bucketCount + 1)

	if (postingOffsets[bucketCount] !== postingCount) {
		throw new Error(
			`FST del1 sidecar posting count mismatch: sentinel ${postingOffsets[bucketCount]} !== header ${postingCount}`
		)
	}

	const skelBucketHashes = hasSkeletons
		? readUint32View(bytes, view, skelHashesStart, skelBucketCount)
		: new Uint32Array(0)

	const skelPostingOffsets = hasSkeletons
		? usesU16Offsets
			? readUint16View(bytes, view, skelPostingOffsetsStart, skelBucketCount + 1)
			: readUint32View(bytes, view, skelPostingOffsetsStart, skelBucketCount + 1)
		: new Uint32Array(0)

	if (hasSkeletons && skelPostingOffsets[skelBucketCount] !== skelPostingCount) {
		throw new Error(
			`FST del1 sidecar skeleton posting mismatch: sentinel ${skelPostingOffsets[skelBucketCount]} !== header ${skelPostingCount}`
		)
	}

	return {
		hasSkeletons,
		emptySlot: usesU16Offsets ? EMPTY_U16_SLOT : EMPTY_SLOT,
		skelBucketCount,
		skelPostingCount,
		tokenStringsStart,
		postingsStart,
		skelPostingsStart,
		tokenOffsets,
		bucketHashes,
		postingOffsets,
		exactTokenSlots,
		skelBucketHashes,
		skelPostingOffsets,
	}
}

export function parseSidecarV1Sections(
	bytes: Uint8Array,
	view: DataView,
	header: ParsedSidecarHeader,
	decoder: TextDecoder
): ParsedSidecarSections {
	const { usesU16Postings, tokenCount, tokenStringBytes, bucketCount, postingCount } = header
	const postingEntrySize = usesU16Postings ? 2 : 4
	const tokenOffsetsStart = FD1_V1_HEADER_SIZE
	const tokenStringsStart = tokenOffsetsStart + (tokenCount + 1) * 4
	const bucketHashesStart = tokenStringsStart + tokenStringBytes
	const bucketCountsStart = bucketHashesStart + bucketCount * 4
	const postingsStart = bucketCountsStart + bucketCount
	const expectedBytes = postingsStart + postingCount * postingEntrySize

	if (bytes.byteLength < expectedBytes) {
		throw new Error(`FST del1 sidecar truncated: expected ${expectedBytes} bytes, got ${bytes.byteLength}`)
	}

	const tokenOffsets = readUint32View(bytes, view, tokenOffsetsStart, tokenCount + 1)

	if (tokenOffsets[tokenCount] !== tokenStringBytes) {
		throw new Error(
			`FST del1 sidecar string table sentinel mismatch: ${tokenOffsets[tokenCount]} !== ${tokenStringBytes}`
		)
	}

	const bucketHashes = readUint32View(bytes, view, bucketHashesStart, bucketCount)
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

	const exactSlotCount = tableCapacity(tokenCount)
	const exactTokenSlots = new Int32Array(exactSlotCount).fill(EMPTY_SLOT)

	if (tokenCount > 0) {
		const mask = exactSlotCount - 1

		for (let tokenID = 0; tokenID < tokenCount; tokenID++) {
			const start = tokenStringsStart + tokenOffsets[tokenID]!
			const end = tokenStringsStart + tokenOffsets[tokenID + 1]!
			const token = decoder.decode(bytes.subarray(start, end))
			let slot = hashFNV1a(token) & mask

			while (exactTokenSlots[slot] !== EMPTY_SLOT) {
				slot = (slot + 1) & mask
			}

			exactTokenSlots[slot] = tokenID
		}
	}

	return {
		hasSkeletons: false,
		emptySlot: EMPTY_SLOT,
		skelBucketCount: 0,
		skelPostingCount: 0,
		tokenStringsStart,
		postingsStart,
		skelPostingsStart: 0,
		tokenOffsets,
		bucketHashes,
		postingOffsets,
		exactTokenSlots,
		skelBucketHashes: new Uint32Array(0),
		skelPostingOffsets: new Uint32Array(0),
	}
}
