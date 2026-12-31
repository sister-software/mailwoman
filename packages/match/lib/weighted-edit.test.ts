// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	keyboardLayoutForLocale,
	rankByWeightedEdit,
	weightedDamerauLevenshtein,
	weightedEditSimilarity,
} from "#weighted-edit"

describe("weightedDamerauLevenshtein", () => {
	it("returns 0 for identical strings regardless of case", () => {
		expect(weightedDamerauLevenshtein("Redmond", "redmond")).toBe(0)
		expect(weightedEditSimilarity("Redmond", "redmond")).toBe(1)
	})

	it("scores keyboard-adjacent substitutions cheaper than distant keys across QWERTY, AZERTY, and QWERTZ", () => {
		// QWERTY: `e` and `r` are adjacent; `e` and `p` are distant.
		const qwertyAdj = weightedDamerauLevenshtein("redmond", "rrdmond", { layout: "qwerty" })
		const qwertyFar = weightedDamerauLevenshtein("redmond", "rpdmond", { layout: "qwerty" })

		expect(qwertyAdj).toBeLessThan(qwertyFar)

		// AZERTY: `a` and `z` are adjacent on AZERTY, while `a` and `m` are distant.
		const azertyAdj = weightedDamerauLevenshtein("paris", "pzris", { layout: "azerty" })
		const azertyFar = weightedDamerauLevenshtein("paris", "pmris", { layout: "azerty" })

		expect(azertyAdj).toBeLessThan(azertyFar)

		// QWERTZ: `z` and `t` are adjacent on QWERTZ (Z sits between T and U), unlike QWERTY.
		const qwertzAdj = weightedDamerauLevenshtein("trier", "zrier", { layout: "qwertz" })
		const qwertySame = weightedDamerauLevenshtein("trier", "zrier", { layout: "qwerty" })

		expect(qwertzAdj).toBeLessThan(qwertySame)
	})

	it("scores phonetic substitutions, adjacent transpositions, and duplicate-letter typos below arbitrary edits", () => {
		// Phonetic (`o`/`u`, `s`/`z`, `b`/`v`).
		expect(weightedDamerauLevenshtein("redmund", "redmond")).toBeLessThan(
			weightedDamerauLevenshtein("redmxnd", "redmond")
		)

		expect(weightedDamerauLevenshtein("marques", "marquez")).toBeLessThan(
			weightedDamerauLevenshtein("marqued", "marquez")
		)

		// Adjacent transposition (`aucklnad` -> `auckland`).
		expect(weightedDamerauLevenshtein("aucklnad", "auckland")).toBeLessThan(1)

		// Duplicate-letter insertion (`aucklland` -> `auckland`) vs unrelated insertion (`auckxland`).
		expect(weightedDamerauLevenshtein("aucklland", "auckland")).toBeLessThan(
			weightedDamerauLevenshtein("auckxland", "auckland")
		)
	})

	it("exits early when maxCost is exceeded", () => {
		expect(weightedDamerauLevenshtein("abcdef", "zyxwvu", { maxCost: 1.5 })).toBe(2.5)
	})

	it("ranks candidates deterministically with phonetic and keyboard-adjacent hits ahead of arbitrary edits", () => {
		const ranked = rankByWeightedEdit("redmund", ["redmxnd", "redmond", "redmand"], (value) => value)

		expect(ranked[0]?.item).toBe("redmond")
		expect(ranked[0]!.cost).toBeLessThan(ranked[2]!.cost)
		expect(ranked[0]!.similarity).toBeGreaterThan(ranked[2]!.similarity)
	})

	it("maps locales to their dominant keyboard layout", () => {
		expect(keyboardLayoutForLocale("fr")).toBe("azerty")
		expect(keyboardLayoutForLocale("be")).toBe("azerty")
		expect(keyboardLayoutForLocale("de")).toBe("qwertz")
		expect(keyboardLayoutForLocale("ch")).toBe("qwertz")
		expect(keyboardLayoutForLocale("pl")).toBe("qwertz")
		expect(keyboardLayoutForLocale("us")).toBe("qwerty")
		expect(keyboardLayoutForLocale(undefined)).toBe("qwerty")
	})
})
