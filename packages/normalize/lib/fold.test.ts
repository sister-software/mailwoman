// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { foldCaseWhitespace, foldMultilingualKey, stripCombiningMarks } from "#fold"

describe("foldCaseWhitespace", () => {
	it("lower-cases, collapses whitespace runs and trims", () => {
		expect(foldCaseWhitespace("  Saint-Étienne \t  CEDEX\n")).toBe("saint-étienne cedex")
	})
})

describe("stripCombiningMarks", () => {
	it("removes marks and keeps case, whitespace and non-decomposable letters", () => {
		expect(stripCombiningMarks("Saint-Étienne  Łódź")).toBe("Saint-Etienne  Łodz")
	})
})

describe("foldMultilingualKey", () => {
	it("folds non-NFKD Latin, Arabic/Persian, Japanese shinjitai/ヶ/ケ/が, and optional Korean Jamo", () => {
		expect(foldMultilingualKey("København Ærø Cœur Diyarbakır Łódź Straße")).toBe(
			"kobenhavn aero coeur diyarbakir lodz strasse"
		)

		expect(foldMultilingualKey("الإسماعيلية")).toBe("الاسماعيليه")
		expect(foldMultilingualKey("کابل تهرانی")).toBe("كابل تهراني")
		expect(foldMultilingualKey("霞ヶ関 澁谷區")).toBe("霞が関 渋谷区")
		expect(foldMultilingualKey("강남")).toBe("강남")
		expect([...foldMultilingualKey("강남", { decomposeHangul: true })]).toHaveLength(6)
	})
})
