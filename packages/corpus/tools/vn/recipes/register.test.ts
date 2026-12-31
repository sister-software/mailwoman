// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { type RecipeRow, recipeRunner } from "#tools/test-kit/corpus-recipe"
import { vnRegisterRecipe } from "#tools/vn/recipes/register"

const runVN = recipeRunner("vn-register", vnRegisterRecipe, 5)

const VN_ROWS = [
	{ street: "Đường Trần Hưng Đạo", number: "01", city: "Buôn Ma Thuột" },
	{ street: "Phố Nguyễn Văn Lộc", number: "6", city: "Hà Nội", postcode: "100000" },
	{ street: "Quốc lộ 38", number: "1", city: "Hà Nam" },
	{ street: "Trương Công Định", number: "12", city: "Đà Lạt" },
	{ street: "xóm Lác", number: "nhà 28", province: "Hòa Bình" },
	{ street: "Phố Chùa Bộc", number: "7" },
]

const VN_DESIGNATOR_RE = /^(?:số nhà|số|nhà|lô|sn|kiot|tổ)\s+/iu

describe("vn-register recipe", () => {
	it("emits aligned rows across premise, plain, and street-only registers and refuses missing --input", async () => {
		const { stats, rows } = await runVN(VN_ROWS, [])

		expect(stats).toMatchObject({ read: 6, emitted: 5, skipped: 1 })

		for (const row of rows as Array<RecipeRow & { country?: string; locale?: string; license?: string }>) {
			expect(row.country).toBe("VN")
			expect(row.locale).toBe("vi-VN")
			expect(row.license).toBe("ODbL-1.0")
			expect(row.template).toMatch(/^vn-register:(premise|plain|street-only)$/u)

			if (row.template === "vn-register:street-only") {
				expect(row.components?.house_number).toBeUndefined()
				expect(row.labels?.some((label) => label === "B-street")).toBe(true)
			} else {
				expect(row.labels?.filter((label) => label === "B-house_number")).toHaveLength(1)
			}
		}

		const premiseRows = rows.filter((row) => row.template === "vn-register:premise")

		for (const line of premiseRows) {
			expect(line.labels?.[0]).toBe("O")
		}

		await expect(vnRegisterRecipe.run({ output: "", seed: 1, variants: 1 }, () => {})).rejects.toThrow(/--input/u)
	})

	it("covers Vietnamese premise designators, commaless lowercase plain lines, and street-only lines across rows", async () => {
		const batch = Array.from({ length: 120 }, (_, index) => ({
			street: index % 2 === 0 ? "Quốc lộ 38" : "Trương Công Định",
			number: String(index + 1),
			city: index % 2 === 0 ? "Hà Nam" : "Đà Lạt",
			postcode: index % 3 === 0 ? "250000" : undefined,
		}))

		const { rows } = await runVN(batch, [])
		const prefixes = new Set<string>()
		let sawCommaless = false
		let sawStreetOnly = false
		let sawLowercaseDesignator = false

		for (const row of rows) {
			if (row.template === "vn-register:premise") {
				const match = VN_DESIGNATOR_RE.exec(row.raw)

				expect(match?.[0]).toBeTruthy()
				prefixes.add(match![0]!.trim().toLowerCase())

				if (match![0] === match![0]!.toLowerCase()) {
					sawLowercaseDesignator = true
				}

				expect(row.labels?.[0]).toBe("O")
			}

			if (row.template === "vn-register:plain" && !row.raw.includes(",")) {
				sawCommaless = true
			}

			if (row.template === "vn-register:street-only") {
				sawStreetOnly = true
				expect(row.components?.house_number).toBeUndefined()
			}
		}

		for (const expected of ["số", "nhà", "lô"]) {
			expect(prefixes.has(expected), `expected designator ${expected}`).toBe(true)
		}

		expect(sawLowercaseDesignator).toBe(true)
		expect(sawCommaless).toBe(true)
		expect(sawStreetOnly).toBe(true)
	})
})
