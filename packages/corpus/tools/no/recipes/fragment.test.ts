// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for the `no-fragment` recipe (Track B — the Norwegian house-number-license change).
 *
 *   Two invariants, both required (the fr-fragment lesson, transplanted):
 *
 *   1. the split with a diacritic surface.
 *      The board keeps diacritics. a diacritic-stripping norm would leak `Tømmerlien` silently.
 *      Pinned in both directions.
 *   2. the counter-distribution.
 *      A model that sees only bare `{street} {number}` can flip its default from "bare ->
 *      locality" to "bare -> street", and stop emitting postcode to win the digit.
 *      The bare-locality and bare-postcode counter rows must both exist and have no street.
 */

import { describe, expect, it } from "vitest"

import { noFragmentRecipe } from "#tools/no/recipes/fragment"
import { scratch, recipeRunner } from "#tools/test-kit/corpus-recipe"

const run = recipeRunner("no-fragment", noFragmentRecipe, 901)

const TUPLES = [
	{ street: "Tømmerlien", locality: "dokka", number: "3", postcode: "2870" },
	{ street: "Hallingrudveien", locality: "vikersund", number: "32", postcode: "3370" },
	{ street: "Blåklokkevegen", locality: "sandnes", number: "7", postcode: "4300" },
	{ street: "Motland", locality: "nærbø", number: "51", postcode: "4365" },
	{ street: "Øvrabø", locality: "hellvik", number: "124/1", postcode: "4375" },
]

describe("no-fragment", () => {
	it("REFUSES to run without an exclusion list", async () => {
		await using inputs = await scratch("no-fragment", TUPLES, [])

		await expect(
			noFragmentRecipe.run({ output: "", seed: 901, variants: 1, input: inputs.input }, () => {})
		).rejects.toThrow(/--exclude-surfaces is REQUIRED/)
	})

	it("skips a reserved surface KEEPING diacritics", async () => {
		const { stats } = await run(TUPLES, ["tømmerlien"])

		expect(stats.contaminated).toBe(1)
	})

	it("does NOT skip a stripped-diacritic near-match", async () => {
		const { stats } = await run(TUPLES, ["tommerlien"])

		expect(stats.contaminated).toBe(0)
	})

	it("emits the SIGNAL — a street with NO postcode/locality partner", async () => {
		// counterProb 0 so every non-reserved row is a street fragment. bareStreetProb 0
		// so it includes its number.
		// The point of the recipe: the street appears without another field.
		const { rows } = await run(TUPLES, ["nonexistent-surface"], { counterProb: 0, bareProb: 0 })
		const signal = rows.filter((r) => r.components!.street)

		expect(signal.length).toBeGreaterThan(0)

		for (const r of signal) {
			const c = r.components!

			// A signal row has a street and may have a house_number, but never a postcode or locality.
			// That's the whole license: read the street without its partners.
			expect(c.postcode).toBeUndefined()
			expect(c.locality).toBeUndefined()
			expect(c.street).toBeTruthy()
		}
	})

	it("emits BOTH counter-classes — bare locality and bare postcode", async () => {
		// counterProb 1 so every row is a counter draw.
		const { rows } = await run(TUPLES, ["nonexistent-surface"], { counterProb: 1 })

		const kinds = new Set(
			rows.map((r) => {
				const c = r.components!

				return c.locality ? "loc" : c.postcode ? "pc" : "?"
			})
		)

		expect(kinds.has("loc")).toBe(true)
		expect(kinds.has("pc")).toBe(true)

		// A counter row has no street.
		// A street would make it a different row type.
		for (const r of rows) {
			expect(r.components!.street).toBeUndefined()
		}
	})

	it("title-cases the ALL-CAPS Kartverket locality in a counter row", async () => {
		const { rows } = await run([{ street: "X", locality: "HELLVIK", number: "1", postcode: "4375" }], ["z"], {
			counterProb: 1,
		})

		const locRows = rows.filter((r) => r.components!.locality)

		for (const r of locRows) {
			expect(r.components!.locality).toBe("Hellvik")
		}
	})
})
