// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, test } from "vitest"

import { PackedStringMap } from "#latn/packed-string-map"

/**
 * Latin-script letters at each UTF-8 width the table measures: one byte (`a`), two (`é`, `ß`, `ł`, `ä`)
 * and three (`ḁ` U+1E01, `ẞ` U+1E9E), plus the separators the lexicons' n-grams contain.
 *
 * The emoji is the four-byte case.
 * It is a symbol that typed address input can contain, rather than a script the lexicons cover.
 */
const ALPHABET = ["a", "b", "é", "ß", "ł", "ḁ", "ẞ", " ", "-", "1", "😀", "ä"]

/**
 * Builds seeded random keys from {@link ALPHABET}.
 */
function randomKeys(seed: number, count: number): string[] {
	const random = mulberry32(seed)

	return Array.from({ length: count }, () =>
		Array.from({ length: 1 + Math.floor(random() * 12) }, () => ALPHABET[Math.floor(random() * ALPHABET.length)]).join(
			""
		)
	)
}

describe("PackedStringMap", () => {
	test("answers get and has as a Map built from the same entries", () => {
		const keys = randomKeys(5, 20_000)
		const random = mulberry32(9)
		const entries = keys.map((key) => [key, Math.floor(random() * 2 ** 31) - 2 ** 30] as const)
		const reference = new Map(entries)
		const packed = PackedStringMap.from(entries)

		expect(packed.size).toBe(reference.size)

		for (const key of [...reference.keys(), ...randomKeys(11, 5000), "", "zzz"]) {
			expect(packed.get(key)).toBe(reference.get(key))
			expect(packed.has(key)).toBe(reference.has(key))
		}
	})

	test("reads a parsed JSON object, and a later duplicate pair replaces an earlier one", () => {
		expect(PackedStringMap.from({ paris: 1, lyon: 3 }).get("lyon")).toBe(3)

		const packed = PackedStringMap.from([
			["köln", 1],
			["köln", 2],
		])

		expect(packed.get("köln")).toBe(2)
		expect(packed.size).toBe(1)
	})

	test("an empty table answers undefined", () => {
		const packed = PackedStringMap.from({})

		expect(packed.size).toBe(0)
		expect(packed.get("paris")).toBeUndefined()
	})

	test("refuses a value outside the 32-bit integer range", () => {
		expect(() => PackedStringMap.from({ paris: 1.5 })).toThrow(RangeError)
		expect(() => PackedStringMap.from({ paris: 2 ** 31 })).toThrow(RangeError)
	})

	test("round-trips 1-byte and 4-byte maps through PSM1 binary, including unaligned subarrays", () => {
		const keys = randomKeys(19, 4000)
		const random = mulberry32(23)

		// 1-byte values (lexicon bitmasks 0..255)
		const byteEntries = keys.map((key) => [key, Math.floor(random() * 256)] as const)
		const byteMap = PackedStringMap.from(byteEntries)
		const byteBin = byteMap.toBinary()
		const byteRestored = PackedStringMap.fromBinary(byteBin)

		// 4-byte signed int32 values
		const intEntries = keys.map((key) => [key, Math.floor(random() * 2 ** 31) - 2 ** 30] as const)
		const intMap = PackedStringMap.from(intEntries)
		const intBin = intMap.toBinary()
		const intRestored = PackedStringMap.fromBinary(intBin)

		// Unaligned subarray offset (+3 bytes) forces the DataView fallback path
		const padded = new Uint8Array(intBin.byteLength + 3)
		padded.set(intBin, 3)
		const intUnaligned = PackedStringMap.fromBinary(padded.subarray(3))

		expect(byteRestored.size).toBe(byteMap.size)
		expect(intRestored.size).toBe(intMap.size)
		expect(intUnaligned.size).toBe(intMap.size)

		for (const key of [...keys, ...randomKeys(29, 500), "", "missing"]) {
			expect(byteRestored.get(key)).toBe(byteMap.get(key))
			expect(byteRestored.has(key)).toBe(byteMap.has(key))
			expect(intRestored.get(key)).toBe(intMap.get(key))
			expect(intUnaligned.get(key)).toBe(intMap.get(key))
		}
	})

	test("round-trips an empty map and duplicate-key map through PSM1 binary", () => {
		const emptyRestored = PackedStringMap.fromBinary(PackedStringMap.from({}).toBinary())
		expect(emptyRestored.size).toBe(0)
		expect(emptyRestored.get("paris")).toBeUndefined()

		const dup = PackedStringMap.from([
			["köln", 1],
			["köln", 2],
			["berlin", 5],
		])

		const dupRestored = PackedStringMap.fromBinary(dup.toBinary())
		expect(dupRestored.size).toBe(2)
		expect(dupRestored.get("köln")).toBe(2)
		expect(dupRestored.get("berlin")).toBe(5)
	})

	test("rejects truncated, bad-magic, or unsupported-version PSM1 buffers", () => {
		const valid = PackedStringMap.from({ paris: 1 }).toBinary()

		expect(() => PackedStringMap.fromBinary(new Uint8Array(8))).toThrow(/too small/i)

		const badMagic = valid.slice()
		badMagic[0] = 0
		expect(() => PackedStringMap.fromBinary(badMagic)).toThrow(/bad PSM1 magic/i)

		const badVersion = valid.slice()
		new DataView(badVersion.buffer).setUint16(4, 2, true)
		expect(() => PackedStringMap.fromBinary(badVersion)).toThrow(/unsupported PSM1 version/i)

		expect(() => PackedStringMap.fromBinary(valid.subarray(0, valid.byteLength - 1))).toThrow(/truncated/i)
	})
})
