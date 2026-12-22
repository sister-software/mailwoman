// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { streetLocalityRecipe } from "#tools/recipes/street/locality"
import { type RecipeRow, recipeRunner } from "#tools/test-kit/corpus-recipe"

const runStreetLocality = recipeRunner("street-locality", streetLocalityRecipe, 5)

const SAMPLE_TUPLES = [
	{ street: "Biraghigasse", locality: "Wien", country: "AT", locale: "de-AT" },
	{ street: "Liveoak Trail", locality: "Dothan", region: "AL", country: "US", locale: "en-US" },
	{ street: "Johar Boulevard", locality: "Islamabad", country: "PK", locale: "en-PK" },
	{ street: "Đường Trần Hưng Đạo", locality: "Buôn Ma Thuột", country: "VN", locale: "vi-VN" },
	{ street: "Hammersmith and Fulham Road", locality: "London", country: "GB", locale: "en-GB" },
	{ street: "Sheikh Jaber Al-Ahmad Al-Sabah Causeway", country: "KW", locale: "en-KW" },
	{ street: "Caldwell", locality: "Center Line", region: "MI", country: "US", locale: "en-US" },
	{ street: "Mittelforach", locality: "Dornbirn", country: "AT", locale: "de-AT" },
]

describe("street-locality recipe", () => {
	it("emits aligned street-only rows, skips genericless names, splits US suffixes, and refuses missing --input", async () => {
		const { stats, rows } = await runStreetLocality(SAMPLE_TUPLES, [])

		// Six explicit-generic tuples emitted; `Caldwell` and `Mittelforach` have no thoroughfare generic.
		expect(stats).toMatchObject({ read: 8, emitted: 6, skipped: 2 })

		for (const row of rows as Array<RecipeRow & { country?: string; license?: string }>) {
			expect(row.license).toBe("ODbL-1.0")
			expect(row.components?.house_number).toBeUndefined()
			expect(row.labels?.some((label) => label === "B-street")).toBe(true)
			expect(row.template).toMatch(/^street-locality:(street-locality|street-bare)$/u)
		}

		const usRow = rows.find((row) => row.raw.startsWith("Liveoak Trail"))

		expect(usRow?.components).toMatchObject({
			street: "Liveoak",
			street_suffix: "Trail",
			locality: "Dothan",
			region: "AL",
		})

		const atRow = rows.find((row) => row.raw.startsWith("Biraghigasse"))

		expect(atRow?.components).toMatchObject({
			street: "Biraghigasse",
			locality: "Wien",
		})

		const bareKW = rows.find((row) => row.raw === "Sheikh Jaber Al-Ahmad Al-Sabah Causeway")

		expect(bareKW?.template).toBe("street-locality:street-bare")

		await expect(streetLocalityRecipe.run({ output: "", seed: 1, variants: 1 }, () => {})).rejects.toThrow(/--input/u)
	})
})
