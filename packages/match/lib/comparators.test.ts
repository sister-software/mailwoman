// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	damerauLevenshtein,
	jaro,
	jaroWinkler,
	levenshteinSimilarity,
	nameSimilarity,
	oneEditDistance,
} from "#comparators"

describe("jaro", () => {
	it("is 1 for identical strings and 0 for an empty operand", () => {
		expect(jaro("smith", "smith")).toBe(1)
		expect(jaro("", "smith")).toBe(0)
		expect(jaro("", "")).toBe(1)
	})

	it("is 0 when no characters match", () => {
		expect(jaro("abc", "xyz")).toBe(0)
	})

	it("matches the canonical reference values", () => {
		expect(jaro("martha", "marhta")).toBeCloseTo(0.9444, 3)
		expect(jaro("dwayne", "duane")).toBeCloseTo(0.8222, 3)
		expect(jaro("dixon", "dicksonx")).toBeCloseTo(0.7667, 3)
	})
})

describe("jaroWinkler", () => {
	it("boosts a shared prefix above the base Jaro score", () => {
		expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.9611, 3)
		expect(jaroWinkler("dwayne", "duane")).toBeCloseTo(0.84, 2)
		expect(jaroWinkler("dixon", "dicksonx")).toBeCloseTo(0.8133, 3)
	})

	it("reproduces the compound-surname asymmetry from the literature", () => {
		// Garcia is a prefix of Garcialopez → high.
		// Lopez falls outside the match window → 0.
		expect(jaroWinkler("garcia", "garcialopez")).toBeCloseTo(0.9091, 3)
		expect(jaroWinkler("lopez", "garcialopez")).toBe(0)
	})

	it("does not boost when base Jaro is below threshold", () => {
		expect(jaroWinkler("abc", "xyz")).toBe(0)
	})
})

describe("levenshteinSimilarity", () => {
	it("normalizes edit distance into a [0,1] similarity", () => {
		expect(levenshteinSimilarity("kitten", "kitten")).toBe(1)
		expect(levenshteinSimilarity("kitten", "sitting")).toBeCloseTo(1 - 3 / 7, 5)
		expect(levenshteinSimilarity("", "")).toBe(1)
	})
})

describe("nameSimilarity", () => {
	it("is 1 for identical names and 0 for empty input", () => {
		expect(nameSimilarity("Smith", "smith ")).toBe(1)
		expect(nameSimilarity("", "Smith")).toBe(0)
	})

	it("floors a token-subset (single surname within a compound) at 0.9", () => {
		expect(nameSimilarity("Lopez", "Garcia Lopez")).toBeGreaterThanOrEqual(0.9)
	})

	it("recovers the compound case J-W misses via the edit-distance fallback", () => {
		// jaroWinkler("lopez","garcialopez") is 0.
		// The fallback lifts it well above 0.
		expect(nameSimilarity("Lopez", "Garcialopez")).toBeGreaterThan(0.4)
	})

	it("still rewards a typo'd single name via Jaro-Winkler", () => {
		expect(nameSimilarity("Martha", "Marhta")).toBeGreaterThan(0.9)
	})
})

describe("oneEditDistance", () => {
	it("returns 0 for identical strings", () => {
		expect(oneEditDistance("", "")).toBe(0)
		expect(oneEditDistance("cabestreros", "cabestreros")).toBe(0)
	})

	it("returns 1 for single insertion, deletion, substitution, or adjacent transposition", () => {
		expect(oneEditDistance("cabstreros", "cabestreros")).toBe(1)
		expect(oneEditDistance("cabestreros", "cabstreros")).toBe(1)
		expect(oneEditDistance("cabestreres", "cabestreros")).toBe(1)
		expect(oneEditDistance("loyn", "lyon")).toBe(1)
		expect(oneEditDistance("rmoe", "rome")).toBe(1)
		expect(oneEditDistance("aucklnad", "auckland")).toBe(1)
		expect(oneEditDistance("", "a")).toBe(1)
		expect(oneEditDistance("a", "")).toBe(1)
	})

	it("returns 2 when strings are two or more edits apart, including non-adjacent swaps", () => {
		expect(oneEditDistance("abc", "cba")).toBe(2)
		expect(oneEditDistance("abcd", "dcba")).toBe(2)
		expect(oneEditDistance("ab", "abcd")).toBe(2)
		expect(oneEditDistance("cabestreros", "cabstrerox")).toBe(2)
		expect(oneEditDistance("abcd", "acde")).toBe(2)
	})

	it("handles Latin diacritics, CJK, and Cyrillic code points", () => {
		expect(oneEditDistance("münchen", "münchen")).toBe(0)
		expect(oneEditDistance("münchen", "munchen")).toBe(1)
		expect(oneEditDistance("café", "cafe")).toBe(1)
		expect(oneEditDistance("montréal", "montraél")).toBe(1)
		expect(oneEditDistance("montréal", "montrael")).toBe(2)
		expect(oneEditDistance("münchen", "münchn")).toBe(1)
		expect(oneEditDistance("münchen", "munchne")).toBe(2)

		expect(oneEditDistance("東京都", "東京都")).toBe(0)
		expect(oneEditDistance("東京都", "東京")).toBe(1)
		expect(oneEditDistance("東京", "京東")).toBe(1)
		expect(oneEditDistance("大阪府", "大坂府")).toBe(1)
		expect(oneEditDistance("上海市", "北京市")).toBe(2)

		expect(oneEditDistance("москва", "москва")).toBe(0)
		expect(oneEditDistance("москва", "москв")).toBe(1)
		expect(oneEditDistance("москва", "мсоква")).toBe(1)
		expect(oneEditDistance("москва", "москвы")).toBe(1)
		expect(oneEditDistance("москва", "минск")).toBe(2)
	})

	it("counts astral and emoji code points as single characters rather than UTF-16 surrogate pairs", () => {
		expect(oneEditDistance("a\u{1F30D}bc", "a\u{1F30D}bc")).toBe(0)
		expect(oneEditDistance("", "\u{1F30D}")).toBe(1)
		expect(oneEditDistance("\u{1F30D}", "")).toBe(1)
		expect(oneEditDistance("a\u{1F30D}bc", "abc")).toBe(1)
		expect(oneEditDistance("abc", "a\u{1F30D}bc")).toBe(1)
		expect(oneEditDistance("a\u{1F30D}bc", "a\u{1F30E}bc")).toBe(1)
		expect(oneEditDistance("\u{1F30D}", "a")).toBe(1)
		expect(oneEditDistance("a\u{1F30D}bc", "ab\u{1F30D}c")).toBe(1)
		expect(oneEditDistance("\u{1F30D}\u{1F30E}", "\u{1F30E}\u{1F30D}")).toBe(1)
		expect(oneEditDistance("\u{20000}\u{20001}", "\u{20001}\u{20000}")).toBe(1)
		expect(oneEditDistance("a\u{20000}b", "ab")).toBe(1)

		expect(oneEditDistance("a\u{1F30D}bc", "a\u{1F30E}bd")).toBe(2)
		expect(oneEditDistance("\u{1F30D}\u{1F30E}\u{1F30F}", "\u{1F30D}")).toBe(2)
		expect(oneEditDistance("\u{1F30D}a\u{1F30E}", "\u{1F30E}a\u{1F30D}")).toBe(2)
	})
})

describe("damerauLevenshtein", () => {
	it("computes exact optimal string alignment distances", () => {
		expect(damerauLevenshtein("", "")).toBe(0)
		expect(damerauLevenshtein("abc", "")).toBe(3)
		expect(damerauLevenshtein("", "abc")).toBe(3)
		expect(damerauLevenshtein("lyon", "loyn")).toBe(1)
		expect(damerauLevenshtein("kitten", "sitting")).toBe(3)
		expect(damerauLevenshtein("ca", "abc")).toBe(3)
		expect(damerauLevenshtein("barcelona", "brcelona")).toBe(1)
		expect(damerauLevenshtein("barcelona", "barcelnoa")).toBe(1)
		expect(damerauLevenshtein("barcelona", "brcelnoa")).toBe(2)
	})

	it("respects maxDist early exit and matches exact distances within the bound", () => {
		expect(damerauLevenshtein("abc", "abc", 0)).toBe(0)
		expect(damerauLevenshtein("abc", "abx", 0)).toBe(1)
		expect(damerauLevenshtein("loyn", "lyon", 1)).toBe(1)
		expect(damerauLevenshtein("abc", "cba", 1)).toBe(2)
		expect(damerauLevenshtein("abc", "cba", 2)).toBe(2)
		expect(damerauLevenshtein("kitten", "sitting", 2)).toBe(3)
		expect(damerauLevenshtein("kitten", "sitting", 3)).toBe(3)
		expect(damerauLevenshtein("short", "muchlongerstring", 2)).toBe(3)
	})

	it("counts astral and emoji code points as single characters when maxDist > 1 or omitted", () => {
		expect(damerauLevenshtein("\u{1F30D}\u{1F30E}", "\u{1F30E}\u{1F30D}")).toBe(1)
		expect(damerauLevenshtein("\u{1F30D}\u{1F30E}", "\u{1F30E}\u{1F30D}", 2)).toBe(1)
		expect(damerauLevenshtein("a\u{20000}bc", "a\u{20001}bd")).toBe(2)
		expect(damerauLevenshtein("a\u{20000}bc", "a\u{20001}bd", 2)).toBe(2)
	})
})
