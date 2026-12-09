// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/utils"
import { describe, expect, it } from "vitest"

import { hasExplicitStreetGeneric, renderStreetLocalityRow, streetLocalityRecipe } from "#recipes/street/locality"
import { type RecipeRow, recipeRunner } from "#test-kit/corpus-recipe"
import { loadStreetTypeLexicon } from "#tools/variety-sample"

const runStreetLocality = recipeRunner("street-locality", streetLocalityRecipe, 5)

const SAMPLE_TUPLES = [
	{ street: "Biraghigasse", locality: "Wien", country: "AT", locale: "de-AT" },
	{ street: "Liveoak Trail", locality: "Dothan", region: "AL", country: "US", locale: "en-US" },
	{ street: "Johar Boulevard", locality: "Islamabad", country: "PK", locale: "en-PK" },
	{ street: "Đường Trần Hưng Đạo", locality: "Buôn Ma Thuột", country: "VN", locale: "vi-VN" },
	{ street: "Hammersmith and Fulham Road", locality: "London", country: "GB", locale: "en-GB" },
	{ street: "Sheikh Jaber Al-Ahmad Al-Sabah Causeway", country: "KW", locale: "en-KW" },
	{ street: "Caldwell", locality: "Center Line", region: "MI", country: "US", locale: "en-US" },
]

describe("hasExplicitStreetGeneric", () => {
	it("accepts fused German/Austrian generics, English suffixes, numbered streets, and libpostal generics", async () => {
		const deLex = await loadStreetTypeLexicon("AT")
		const pkLex = await loadStreetTypeLexicon("PK")
		const vnLex = await loadStreetTypeLexicon("VN")

		expect(hasExplicitStreetGeneric("Biraghigasse", "AT", deLex)).toBe(true)
		expect(hasExplicitStreetGeneric("Liveoak Trail", "US", pkLex)).toBe(true)
		expect(hasExplicitStreetGeneric("Johar Boulevard", "PK", pkLex)).toBe(true)
		expect(hasExplicitStreetGeneric("Street 92", "PK", pkLex)).toBe(true)
		expect(hasExplicitStreetGeneric("Đường Trần Hưng Đạo", "VN", vnLex)).toBe(true)
		expect(hasExplicitStreetGeneric("Sheikh Jaber Al-Ahmad Al-Sabah Causeway", "KW", pkLex)).toBe(true)
	})

	it("rejects genericless names that collide with localities or neighborhoods", async () => {
		const usLex = await loadStreetTypeLexicon("US")
		const atLex = await loadStreetTypeLexicon("AT")

		expect(hasExplicitStreetGeneric("Caldwell", "US", usLex)).toBe(false)
		expect(hasExplicitStreetGeneric("Mittelforach", "AT", atLex)).toBe(false)
	})
})

describe("renderStreetLocalityRow", () => {
	it("splits US street suffixes by convention and keeps European compound streets whole", async () => {
		const usLex = await loadStreetTypeLexicon("US")
		const atLex = await loadStreetTypeLexicon("AT")

		const us = renderStreetLocalityRow(
			{ street: "Liveoak Trail", locality: "Dothan", region: "AL", country: "US" },
			mulberry32(1),
			usLex,
			"street-locality"
		)!

		expect(us.raw).toBe("Liveoak Trail, Dothan, AL")

		expect(us.components).toEqual({
			street: "Liveoak",
			street_suffix: "Trail",
			locality: "Dothan",
			region: "AL",
		})

		const at = renderStreetLocalityRow(
			{ street: "Biraghigasse", locality: "Wien", country: "AT" },
			mulberry32(1),
			atLex,
			"street-locality"
		)!

		expect(at.raw).toBe("Biraghigasse, Wien")
		expect(at.components).toEqual({ street: "Biraghigasse", locality: "Wien" })
	})

	it("renders bare conjunction streets without locality", async () => {
		const gbLex = await loadStreetTypeLexicon("GB")

		const bare = renderStreetLocalityRow(
			{ street: "Hammersmith and Fulham Road", locality: "London", country: "GB" },
			mulberry32(1),
			gbLex,
			"street-bare"
		)!

		expect(bare).toEqual({
			raw: "Hammersmith and Fulham Road",
			components: { street: "Hammersmith and Fulham Road" },
			form: "street-bare",
		})
	})
})

describe("street-locality recipe", () => {
	it("emits aligned street-only rows, skips genericless names, and refuses missing --input", async () => {
		const { stats, rows } = await runStreetLocality(SAMPLE_TUPLES, [])

		// Six explicit-generic tuples emitted; `Caldwell` (no thoroughfare generic) is skipped.
		expect(stats).toMatchObject({ read: 7, emitted: 6, skipped: 1 })

		for (const row of rows as Array<RecipeRow & { country?: string; license?: string }>) {
			expect(row.license).toBe("ODbL-1.0")
			expect(row.components?.house_number).toBeUndefined()
			expect(row.labels?.some((label) => label === "B-street")).toBe(true)
			expect(row.template).toMatch(/^street-locality:(street-locality|street-bare)$/u)
		}

		await expect(streetLocalityRecipe.run({ output: "", seed: 1, variants: 1 }, () => {})).rejects.toThrow(/--input/u)
	})
})
