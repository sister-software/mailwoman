// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { type PrimaryPreferenceRow, rankByPrimaryPreference } from "#ranking/primary-preference"

interface TestRow extends PrimaryPreferenceRow {
	id: string
}

function row(id: string, pop: number, isPrimary: 0 | 1, nameRole: string | null = null): TestRow {
	return {
		id,
		neg_rank: -Math.log10(pop + 1),
		population: pop,
		is_primary: isPrimary,
		name_role: nameRole,
	}
}

describe("rankByPrimaryPreference: foreign-script partition", () => {
	test("ranks foreign-script rows strictly below primary rows even when far more populous (topPrimary != null)", () => {
		const foreign = row("foreign-huge", 5_000_000, 0, "foreign-script")
		const primary = row("home-primary", 500, 1, null)

		const ranked = rankByPrimaryPreference([foreign, primary], 5)

		expect(ranked.map((r) => r.id)).toEqual(["home-primary", "foreign-huge"])
		expect(ranked[0]!.demoted).toBe(false)
		expect(ranked[1]!.demoted).toBe(true)
	})

	test("ranks foreign-script rows strictly below home-script aliases when topPrimary is null (בית לחם)", () => {
		const bethlehemZA = row("za-bethlehem", 83_654, 0, "foreign-script")
		const bethlehemPA = row("us-bethlehem", 76_251, 0, "foreign-script")
		const bethlehemPS = row("ps-bethlehem", 0, 0, null)

		const ranked = rankByPrimaryPreference([bethlehemZA, bethlehemPA, bethlehemPS], 5)

		expect(ranked.map((r) => r.id)).toEqual(["ps-bethlehem", "za-bethlehem", "us-bethlehem"])
		expect(ranked[0]!.demoted).toBe(false)
		expect(ranked[1]!.demoted).toBe(true)
		expect(ranked[2]!.demoted).toBe(true)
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
