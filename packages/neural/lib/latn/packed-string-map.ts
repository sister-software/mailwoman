// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A read-only map from strings to 32-bit integers, packed into typed arrays,
 *   for the Latin SentencePiece family's evidence lexicons.
 *
 *   It lives under `latn/` because its only data so far is that family's:
 *   the lexicons the `@mailwoman/neural-weights-en-us` graph package ships for en-US,
 *   en-GB, en-AU, en-IN, en-NZ, de-DE, es-ES, fr-FR and it-IT.
 *   Keys compare as exact UTF-8 bytes with no normalization.
 *
 *   The painter in `#channels/gazetteer-inference` folds case and strips punctuation
 *   before a lookup, and that fold is what decides which languages the lexicons serve.
 *   A family in another script moves this module to a shared home only with a
 *   parity test over that family's own lexicon.
 *
 *   A `Map<string, number>` keeps one JavaScript string and one table entry per key.
 *   For a lexicon of a few hundred thousand place names that's tens of MiB of heap.
 *
 *   This table keeps the keys' UTF-8 bytes in one buffer, their offsets and values beside them,
 *   and an open-addressing slot table, so the heap holds a handful of objects.
 *
 *   For the 392,653-entry locality-surface lexicon the four buffers take about 10 MiB, against
 *   about 18 MiB of heap for the `Map` and its key strings, measured in a workerd heap snapshot.
 */

import { hashFNV1a } from "@mailwoman/core/coarse-placer/fnv-hash"
import { stringifyJSON } from "@mailwoman/core/values/json"

const EMPTY_SLOT = -1

/**
 * The PSM1 binary format magic (`"PSM1"` read as a little-endian u32).
 */
const PSM1_MAGIC = 0x31_4d_53_50

/**
 * Current PSM1 binary format version.
 */
const PSM1_VERSION = 1

/**
 * Fixed PSM1 header byte length (4-byte and 8-byte aligned).
 */
const PSM1_HEADER_BYTES = 32

/**
 * Byte width of one 32-bit signed integer value in a PSM1 table.
 */
const PSM1_VALUE_WIDTH_INT32 = 4

/**
 * Minimum open-addressing hash-table slot count (a power of two).
 */
const MIN_SLOT_CAPACITY = 16

/**
 * Whether this host stores multibyte typed arrays in little-endian byte order,
 * allowing zero-copy typed-array views over aligned PSM1 buffers.
 */
const IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1

/**
 * Rounds `offset` up to the next multiple of 4 bytes.
 */
function align4(offset: number): number {
	return (offset + 3) & ~3
}

/**
 * The largest value a `Uint8Array` holds.
 *
 * A table whose values all lie in `0..BYTE_MAX` stores one byte per value.
 */
const BYTE_MAX = 255

/**
 * The first code unit past one-byte UTF-8 (U+0080) and past two-byte UTF-8 (U+0800).
 */
const TWO_BYTE_START = 0x80
const THREE_BYTE_START = 0x8_00

/**
 * The UTF-16 ranges of the leading (high) and trailing (low) halves of a surrogate pair.
 *
 * A leading half followed by a trailing half is one code point.
 * UTF-8 writes that code point in four bytes.
 */
const PAIR_LEAD_START = 0xd8_00
const PAIR_LEAD_END = 0xdb_ff
const PAIR_TRAIL_START = 0xdc_00
const PAIR_TRAIL_END = 0xdf_ff

/**
 * Returns the number of bytes `TextEncoder` writes for `text`.
 *
 * A lone surrogate encodes as U+FFFD, three bytes, as `TextEncoder` writes it.
 */
function utf8Length(text: string): number {
	let length = 0

	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index)

		if (code < TWO_BYTE_START) {
			length += 1
		} else if (code < THREE_BYTE_START) {
			length += 2
		} else if (code >= PAIR_LEAD_START && code <= PAIR_LEAD_END && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1)

			if (next >= PAIR_TRAIL_START && next <= PAIR_TRAIL_END) {
				length += 4

				index++
			} else {
				length += 3
			}
		} else {
			length += 3
		}
	}

	return length
}

/**
 * Returns the smallest power of two that holds `count` keys at most three-quarters full.
 *
 * Linear probing at that load averages about 2.5 probes for a present key and 8.5 for an absent one.
 */
function slotCapacity(count: number): number {
	let capacity = MIN_SLOT_CAPACITY

	while (capacity * 3 < count * 4) {
		capacity *= 2
	}

	return capacity
}

interface PackedStringMapBuffers {
	readonly size: number
	readonly bytes: Uint8Array
	readonly offsets: Uint32Array
	readonly values: Uint8Array | Int32Array
	readonly slots: Int32Array
}

/**
 * A read-only string-to-integer map whose keys and values live in typed arrays.
 *
 * `get` and `has` answer as a `Map` built from the same entries would,
 * with a later duplicate key replacing an earlier one.
 * Values must be 32-bit signed integers.
 *
 * Keys compare by their UTF-8 encoding.
 * `TextEncoder` writes a lone surrogate as U+FFFD, so a key holding one can match a
 * different key that holds U+FFFD or another lone surrogate at the same position.
 */
export class PackedStringMap {
	readonly size: number
	readonly #bytes: Uint8Array
	readonly #offsets: Uint32Array
	readonly #values: Uint8Array | Int32Array
	readonly #slots: Int32Array
	readonly #encoder = new TextEncoder()
	#scratch = new Uint8Array(256)

	private constructor(buffers: PackedStringMapBuffers) {
		this.size = buffers.size
		this.#bytes = buffers.bytes
		this.#offsets = buffers.offsets
		this.#values = buffers.values
		this.#slots = buffers.slots
	}

	/**
	 * Builds a table from a parsed JSON object or from key-value pairs.
	 */
	static from(entries: Readonly<Record<string, number>> | Iterable<readonly [string, number]>): PackedStringMap {
		const keys: string[] = []
		const values: number[] = []
		const pairs = Symbol.iterator in entries ? entries : Object.entries(entries)

		for (const [key, value] of pairs as Iterable<readonly [string, number]>) {
			keys.push(key)
			values.push(value)
		}

		const encoder = new TextEncoder()
		const offsets = new Uint32Array(keys.length + 1)

		for (let index = 0; index < keys.length; index++) {
			offsets[index + 1] = offsets[index]! + utf8Length(keys[index]!)
		}

		const bytes = new Uint8Array(offsets[keys.length]!)

		for (let index = 0; index < keys.length; index++) {
			encoder.encodeInto(keys[index]!, bytes.subarray(offsets[index]!, offsets[index + 1]!))
		}

		for (let index = 0; index < keys.length; index++) {
			const value = values[index]!

			if (!Number.isInteger(value) || value < -(2 ** 31) || value >= 2 ** 31) {
				throw new RangeError(`PackedStringMap: the value for ${stringifyJSON(keys[index])} is not a 32-bit integer`)
			}
		}

		// The lexicons' slot bitmasks all fit in one byte.
		const fitsInByte = values.every((value) => value >= 0 && value <= BYTE_MAX)
		const packedValues = fitsInByte ? Uint8Array.from(values) : Int32Array.from(values)
		const slots = new Int32Array(slotCapacity(keys.length)).fill(EMPTY_SLOT)

		const sameKey = (occupant: number, start: number, end: number): boolean => {
			const keyStart = offsets[occupant]!
			const keyEnd = offsets[occupant + 1]!

			if (keyEnd - keyStart !== end - start) return false

			for (let offset = 0; offset < end - start; offset++) {
				if (bytes[keyStart + offset] !== bytes[start + offset]) return false
			}

			return true
		}

		let size = 0
		const mask = slots.length - 1

		for (let index = 0; index < keys.length; index++) {
			let slot = hashFNV1a(keys[index]!) & mask

			for (;;) {
				const occupant = slots[slot]!

				if (occupant === EMPTY_SLOT) {
					slots[slot] = index

					size++

					break
				}

				if (sameKey(occupant, offsets[index]!, offsets[index + 1]!)) {
					slots[slot] = index

					break
				}

				slot = (slot + 1) & mask
			}
		}

		return new PackedStringMap({ size, bytes, offsets, values: packedValues, slots })
	}

	/**
	 * Loads a table directly from PSM1 binary bytes without JSON parsing or re-hashing.
	 *
	 * When `bytes` starts on a 4-byte boundary on a little-endian host, the table
	 * views the typed-array regions in place without copying.
	 *
	 * @throws When the buffer is truncated, has bad magic, or has an unsupported version.
	 */
	static fromBinary(bytes: Uint8Array): PackedStringMap {
		if (bytes.byteLength < PSM1_HEADER_BYTES) {
			throw new Error(`PackedStringMap: buffer too small for PSM1 header (${bytes.byteLength} bytes)`)
		}

		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

		if (view.getUint32(0, true) !== PSM1_MAGIC) {
			throw new Error("PackedStringMap: bad PSM1 magic")
		}

		const version = view.getUint16(4, true)

		if (version !== PSM1_VERSION) {
			throw new Error(`PackedStringMap: unsupported PSM1 version ${version} (expected ${PSM1_VERSION})`)
		}

		const valueWidth = bytes[6]!

		if (valueWidth !== 1 && valueWidth !== PSM1_VALUE_WIDTH_INT32) {
			throw new Error(`PackedStringMap: invalid PSM1 valueWidth ${valueWidth} (expected 1 or 4)`)
		}

		const size = view.getUint32(8, true)
		const entryCount = view.getUint32(12, true)
		const slotsLength = view.getUint32(16, true)
		const bytesLen = view.getUint32(20, true)

		if (slotsLength < MIN_SLOT_CAPACITY || (slotsLength & (slotsLength - 1)) !== 0) {
			throw new Error(`PackedStringMap: invalid PSM1 slotCapacity ${slotsLength}`)
		}

		const offsetsStart = PSM1_HEADER_BYTES
		const offsetsBytes = (entryCount + 1) * 4
		const slotsStart = offsetsStart + offsetsBytes
		const slotsBytes = slotsLength * 4
		const valuesStart = slotsStart + slotsBytes
		const valuesBytes = entryCount * valueWidth
		const keyBytesStart = align4(valuesStart + valuesBytes)
		const totalBytes = keyBytesStart + bytesLen

		if (bytes.byteLength < totalBytes) {
			throw new Error(`PackedStringMap: truncated PSM1 buffer (need ${totalBytes} bytes, got ${bytes.byteLength})`)
		}

		const zeroCopy = IS_LITTLE_ENDIAN && (bytes.byteOffset & 3) === 0
		let offsets: Uint32Array
		let slots: Int32Array
		let values: Uint8Array | Int32Array

		if (zeroCopy) {
			offsets = new Uint32Array(bytes.buffer, bytes.byteOffset + offsetsStart, entryCount + 1)
			slots = new Int32Array(bytes.buffer, bytes.byteOffset + slotsStart, slotsLength)

			values =
				valueWidth === 1
					? bytes.subarray(valuesStart, valuesStart + entryCount)
					: new Int32Array(bytes.buffer, bytes.byteOffset + valuesStart, entryCount)
		} else {
			offsets = new Uint32Array(entryCount + 1)

			for (let i = 0; i <= entryCount; i++) {
				offsets[i] = view.getUint32(offsetsStart + i * 4, true)
			}

			slots = new Int32Array(slotsLength)

			for (let i = 0; i < slotsLength; i++) {
				slots[i] = view.getInt32(slotsStart + i * 4, true)
			}

			if (valueWidth === 1) {
				values = bytes.subarray(valuesStart, valuesStart + entryCount)
			} else {
				const intValues = new Int32Array(entryCount)

				for (let i = 0; i < entryCount; i++) {
					intValues[i] = view.getInt32(valuesStart + i * 4, true)
				}

				values = intValues
			}
		}

		if (offsets[entryCount] !== bytesLen) {
			throw new Error(
				`PackedStringMap: corrupt PSM1 offsets sentinel (expected ${bytesLen}, got ${offsets[entryCount]})`
			)
		}

		const keyBytes = bytes.subarray(keyBytesStart, keyBytesStart + bytesLen)

		return new PackedStringMap({ size, bytes: keyBytes, offsets, values, slots })
	}

	/**
	 * Serializes this table into the aligned PSM1 binary format read by {@link PackedStringMap.fromBinary}.
	 */
	toBinary(): Uint8Array {
		const entryCount = this.#values.length
		const valueWidth = this.#values instanceof Uint8Array ? 1 : 4
		const slotsLength = this.#slots.length
		const bytesLen = this.#bytes.byteLength

		const offsetsStart = PSM1_HEADER_BYTES
		const offsetsBytes = (entryCount + 1) * 4
		const slotsStart = offsetsStart + offsetsBytes
		const slotsBytes = slotsLength * 4
		const valuesStart = slotsStart + slotsBytes
		const valuesBytes = entryCount * valueWidth
		const keyBytesStart = align4(valuesStart + valuesBytes)
		const totalBytes = keyBytesStart + bytesLen

		const out = new Uint8Array(totalBytes)
		const view = new DataView(out.buffer)

		view.setUint32(0, PSM1_MAGIC, true)
		view.setUint16(4, PSM1_VERSION, true)
		out[6] = valueWidth
		out[7] = 0 // flags
		view.setUint32(8, this.size, true)
		view.setUint32(12, entryCount, true)
		view.setUint32(16, slotsLength, true)
		view.setUint32(20, bytesLen, true)

		if (IS_LITTLE_ENDIAN) {
			out.set(new Uint8Array(this.#offsets.buffer, this.#offsets.byteOffset, this.#offsets.byteLength), offsetsStart)
			out.set(new Uint8Array(this.#slots.buffer, this.#slots.byteOffset, this.#slots.byteLength), slotsStart)

			out.set(new Uint8Array(this.#values.buffer, this.#values.byteOffset, this.#values.byteLength), valuesStart)
		} else {
			for (let i = 0; i <= entryCount; i++) {
				view.setUint32(offsetsStart + i * 4, this.#offsets[i]!, true)
			}

			for (let i = 0; i < slotsLength; i++) {
				view.setInt32(slotsStart + i * 4, this.#slots[i]!, true)
			}

			if (this.#values instanceof Uint8Array) {
				out.set(this.#values, valuesStart)
			} else {
				for (let i = 0; i < entryCount; i++) {
					view.setInt32(valuesStart + i * 4, this.#values[i]!, true)
				}
			}
		}

		out.set(this.#bytes, keyBytesStart)

		return out
	}

	get(key: string): number | undefined {
		const index = this.#find(key)

		return index === EMPTY_SLOT ? undefined : this.#values[index]
	}

	has(key: string): boolean {
		return this.#find(key) !== EMPTY_SLOT
	}

	/**
	 * Returns the entry index holding `key`, or {@link EMPTY_SLOT}.
	 */
	#find(key: string): number {
		const needed = key.length * 3

		if (needed > this.#scratch.length) {
			this.#scratch = new Uint8Array(needed)
		}

		const { written } = this.#encoder.encodeInto(key, this.#scratch)
		const mask = this.#slots.length - 1
		let slot = hashFNV1a(key) & mask

		for (;;) {
			const occupant = this.#slots[slot]!

			if (occupant === EMPTY_SLOT) return EMPTY_SLOT

			if (this.#sameKey(occupant, this.#scratch, 0, written)) return occupant
			slot = (slot + 1) & mask
		}
	}

	/**
	 * Reports whether entry `index` holds the UTF-8 bytes `source[start..end)`.
	 */
	#sameKey(index: number, source: Uint8Array, start: number, end: number): boolean {
		const keyStart = this.#offsets[index]!
		const keyEnd = this.#offsets[index + 1]!

		if (keyEnd - keyStart !== end - start) return false

		for (let offset = 0; offset < end - start; offset++) {
			if (this.#bytes[keyStart + offset] !== source[start + offset]) return false
		}

		return true
	}
}
