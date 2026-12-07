// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { type PrimaryPreferenceRow, rankByPrimaryPreference } from "#ranking/primary-preference"

interface TestRow extends PrimaryPreferenceRow {
	id: string
}

function row(id: string, pop: number | null, isPrimary: 0 | 1, nameRole: string | null = null): TestRow {
	return {
		id,
		neg_rank: pop != null && pop > 0 ? -Math.log10(pop + 1) : 0,
		population: pop,
		is_primary: isPrimary,
		name_role: nameRole,
	}
}

describe("rankByPrimaryPreference: foreign-script preference and tiebreaks", () => {
	test("keeps primary rows ahead of foreign-script rows within the 2.0 log10 (100x) preference margin", () => {
		const foreign = row("foreign-mid", 50_000, 0, "foreign-script")
		const primary = row("home-primary", 1000, 1, null)

		const ranked = rankByPrimaryPreference([foreign, primary], 5)

		expect(ranked.map((r) => r.id)).toEqual(["home-primary", "foreign-mid"])
		expect(ranked[0]!.demoted).toBe(false)
		expect(ranked[1]!.demoted).toBe(true)
	})

	test("lets major international exonyms beat minor home-script villages past the 2.0 log10 margin (Париж, Нью-Йорк)", () => {
		const parisFR = row("fr-paris", 2_138_551, 0, "foreign-script")
		const parizhRU = row("ru-parizh", 2000, 0, "variant")

		const ranked = rankByPrimaryPreference([parizhRU, parisFR], 5)

		expect(ranked.map((r) => r.id)).toEqual(["fr-paris", "ru-parizh"])
		expect(ranked[0]!.demoted).toBe(false)
	})

	test("lets major international exonyms beat unmeasured home-script hamlets (باريس, لندن) while keeping בית לחם on Bethlehem PS", () => {
		const parisFR = row("fr-paris", 2_138_551, 0, "foreign-script")
		const barisIR = row("ir-baris", null, 0, null)

		const parisRanked = rankByPrimaryPreference([barisIR, parisFR], 5)

		expect(parisRanked.map((r) => r.id)).toEqual(["fr-paris", "ir-baris"])
		expect(parisRanked[0]!.demoted).toBe(false)

		const bethlehemZA = row("za-bethlehem", 83_654, 0, "foreign-script")
		const bethlehemPA = row("us-bethlehem", 76_251, 0, "foreign-script")
		const bethlehemPS = row("ps-bethlehem", 0, 0, null)

		const bethlehemRanked = rankByPrimaryPreference([bethlehemZA, bethlehemPA, bethlehemPS], 5)

		expect(bethlehemRanked.map((r) => r.id)).toEqual(["ps-bethlehem", "za-bethlehem", "us-bethlehem"])
		expect(bethlehemRanked[0]!.demoted).toBe(false)
		expect(bethlehemRanked[1]!.demoted).toBe(true)
		expect(bethlehemRanked[2]!.demoted).toBe(true)
	})

	test("prefers populated primary rows over equal-population variant aliases (Brussels) while preserving unmeasured zero-population tiebreak", () => {
		const brusselDup = row("be-101913247", 1_019_022, 0, "variant")
		const brusselsPrimary = row("be-1175610569", 1_019_022, 1, null)

		const brusselsRanked = rankByPrimaryPreference([brusselDup, brusselsPrimary], 5, undefined, undefined, true)

		expect(brusselsRanked.map((r) => r.id)).toEqual(["be-1175610569", "be-101913247"])

		const longBayJM = row("jm-long-bay", null, 1, null)
		const longBayNZ = row("nz-long-bay", 0, 1, null)

		const nzRanked = rankByPrimaryPreference([longBayJM, longBayNZ], 5)

		expect(nzRanked.map((r) => r.id)).toEqual(["nz-long-bay", "jm-long-bay"])
	})

	test("preserves population order and exactMatch when every candidate is foreign-script (Париж)", () => {
		const parisFR = row("fr-paris", 2_138_551, 0, "foreign-script")
		const parisTX = row("us-paris", 25_000, 0, "foreign-script")

		const ranked = rankByPrimaryPreference([parisTX, parisFR], 5)

		expect(ranked.map((r) => r.id)).toEqual(["fr-paris", "us-paris"])
		expect(ranked[0]!.demoted).toBe(false)
		expect(ranked[1]!.demoted).toBe(false)
	})

	test("never demotes a primary row even if it carries name_role foreign-script", () => {
		const primary = row("primary", 100, 1, "foreign-script")
		const alias = row("home-alias", 500, 0, null)

		const ranked = rankByPrimaryPreference([alias, primary], 5)

		expect(ranked[0]!.id).toBe("primary")
		expect(ranked[0]!.demoted).toBe(false)
	})
})
