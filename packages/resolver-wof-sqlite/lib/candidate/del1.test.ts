// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { oneEditDistance } from "@mailwoman/match/comparators"
import { describe, expect, test } from "vitest"

import { CANDIDATE_DEL1_MAX_LENGTH, del1Keys, firstCodePoint } from "#candidate/del1/keys"

function sharesDel1Key(query: string, target: string): boolean {
	const indexSet = new Set(del1Keys(target))
	const querySet = del1Keys(query, CANDIDATE_DEL1_MAX_LENGTH + 1)

	return querySet.some((k) => indexSet.has(k))
}

describe("del1Keys and SymSpell 1-delete intersection theorem", () => {
	test("intersects for every 1-deletion, 1-insertion, 1-substitution, and 1-adjacent-transposition", () => {
		const targets = ["lyon", "rome", "paris", "auckland", "sacramento", "москва", "new york"]

		for (const target of targets) {
			const chars = Array.from(target)

			// 1-deletion (when query still meets the 4-code-point floor)
			if (chars.length >= 5) {
				for (let i = 0; i < chars.length; i++) {
					const deleted = chars.slice(0, i).join("") + chars.slice(i + 1).join("")
					expect(sharesDel1Key(deleted, target), `del(${target}, ${i}) -> ${deleted}`).toBe(true)
					expect(oneEditDistance(deleted, target) <= 1, `edit1(${deleted}, ${target})`).toBe(true)
				}
			}

			// 1-insertion
			for (let i = 0; i <= chars.length; i++) {
				const inserted = chars.slice(0, i).join("") + "x" + chars.slice(i).join("")
				expect(sharesDel1Key(inserted, target), `ins(${target}, ${i}) -> ${inserted}`).toBe(true)
				expect(oneEditDistance(inserted, target) <= 1, `edit1(${inserted}, ${target})`).toBe(true)
			}

			// 1-substitution
			for (let i = 0; i < chars.length; i++) {
				const subChar = chars[i] === "z" ? "q" : "z"
				const substituted = chars.slice(0, i).join("") + subChar + chars.slice(i + 1).join("")
				expect(sharesDel1Key(substituted, target), `sub(${target}, ${i}) -> ${substituted}`).toBe(true)
				expect(oneEditDistance(substituted, target) <= 1, `edit1(${substituted}, ${target})`).toBe(true)
			}

			// 1-adjacent-transposition
			for (let i = 0; i + 1 < chars.length; i++) {
				if (chars[i] === chars[i + 1]) continue

				const transposed = chars.slice(0, i).join("") + chars[i + 1] + chars[i] + chars.slice(i + 2).join("")

				expect(sharesDel1Key(transposed, target), `trans(${target}, ${i}) -> ${transposed}`).toBe(true)
				expect(oneEditDistance(transposed, target) <= 1, `edit1(${transposed}, ${target})`).toBe(true)
			}
		}
	})

	test("enforces code-point length bounds and rejects purely numeric keys", () => {
		expect(del1Keys("")).toEqual([])
		expect(del1Keys("rio")).toEqual([])
		expect(del1Keys("90210")).toEqual([])
		expect(del1Keys("123-45")).toEqual([])

		const maxExact = "a".repeat(CANDIDATE_DEL1_MAX_LENGTH)
		const oneOver = "a".repeat(CANDIDATE_DEL1_MAX_LENGTH + 1)

		expect(del1Keys(maxExact).length).toBeGreaterThan(0)
		expect(del1Keys(oneOver)).toEqual([])
		expect(del1Keys(oneOver, CANDIDATE_DEL1_MAX_LENGTH + 1)).toContain(maxExact)
	})

	test("handles non-BMP code points without splitting surrogate pairs", () => {
		const word = "a\u{1F30D}bc"
		const keys = del1Keys(word)

		expect(keys).toContain(word)
		expect(keys).toContain("abc")
		expect(keys).toContain("\u{1F30D}bc")
		expect(firstCodePoint("\u{1F30D}bc")).toBe("\u{1F30D}")
		expect(firstCodePoint("")).toBe("")
	})

	test("distance-2 pairs that share a 1-deletion key are rejected by oneEditDistance", () => {
		// "abcd" and "acde" both contain "acd" in del1, but edit distance is 2 (delete b, insert e).
		expect(sharesDel1Key("abcd", "acde")).toBe(true)
		expect(oneEditDistance("abcd", "acde")).toBe(2)
	})
})
