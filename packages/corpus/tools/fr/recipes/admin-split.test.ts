// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { frAdminSplitRecipe } from "#tools/fr/recipes/admin-split"
import { useScratchDir } from "#tools/test-kit"
import { recipeRunner } from "#tools/test-kit/corpus-recipe"

const scratch = useScratchDir("fr-admin-split")
const run = recipeRunner("fr-admin-split", frAdminSplitRecipe, 37_000)

describe("fr-admin-split postcode-first separators", () => {
	it("emits space, comma, and dash postcode-first commune forms with exact postcode spans", async () => {
		const tsv = scratch.path("communes.tsv")

		await writeLocalTextFile(
			[
				"Tours\t37000\t0.6848\t47.3941",
				"Le Rheu\t35650\t-1.7955\t48.1017",
				"Rennes\t35000\t-1.6778\t48.1173",
				"Nantes\t44000\t-1.5536\t47.2184",
				"Angers\t49000\t-0.5632\t47.4784",
				"Brest\t29200\t-4.4861\t48.3904",
				"Lyon\t69001\t4.8357\t45.7640",
				"Lille\t59000\t3.0573\t50.6292",
			].join("\n") + "\n",
			tsv
		)

		const { rows } = await run([], [], { count: 200, communes: tsv.toString() })

		const commaRows = rows.filter((row) => /^\d{5}, [A-Za-zÀ-ÿ -]+(?:, France)?$/u.test(row.raw))
		const dashRows = rows.filter((row) => /^\d{5} - [A-Za-zÀ-ÿ -]+(?:, France)?$/u.test(row.raw))
		const spaceRows = rows.filter((row) => /^\d{5} [A-Za-zÀ-ÿ -]+(?:, France)?$/u.test(row.raw))

		expect(commaRows.length).toBeGreaterThan(0)
		expect(dashRows.length).toBeGreaterThan(0)
		expect(spaceRows.length).toBeGreaterThan(0)

		for (const row of [...commaRows, ...dashRows, ...spaceRows]) {
			expect(row.span_tags?.[0]).toBe("postcode")
			expect(row.span_tags?.[1]).toBe("locality")
		}
	})
})
