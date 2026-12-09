// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/utils"
import { describe, expect, it } from "vitest"

import { type RecipeRow, recipeRunner } from "#test-kit/corpus-recipe"
import { renderVietnamRegister, vnRegisterRecipe } from "#vn/recipes/register"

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

describe("renderVietnamRegister", () => {
	it("renders premise lines with untagged Vietnamese designators across seeds", () => {
		const prefixes = new Set<string>()
		let sawLowercase = false
		let sawSpaceSep = false

		for (let seed = 0; seed < 256; seed++) {
			const rendering = renderVietnamRegister(
				{ house_number: "28", street: "Quốc lộ 38", locality: "Hà Nam" },
				mulberry32(seed),
				"premise"
			)!

			const match = VN_DESIGNATOR_RE.exec(rendering.raw)

			expect(match?.[0]).toBeTruthy()
			prefixes.add(match![0]!.trim().toLowerCase())

			if (match![0] === match![0]!.toLowerCase()) {
				sawLowercase = true
			}

			if (rendering.raw.includes("28 Quốc lộ 38")) {
				sawSpaceSep = true
			}

			expect(rendering.components).toEqual({
				house_number: "28",
				street: "Quốc lộ 38",
				locality: "Hà Nam",
			})
		}

		for (const expected of ["số", "nhà", "lô", "sn"]) {
			expect(prefixes.has(expected), `expected designator ${expected}`).toBe(true)
		}

		expect(sawLowercase).toBe(true)
		expect(sawSpaceSep).toBe(true)
	})

	it("renders street-only lines without house_number and commaless lowercase plain lines", () => {
		const streetOnly = renderVietnamRegister(
			{ street: "Trương Công Định", locality: "Đà Lạt" },
			mulberry32(1),
			"street-only"
		)!

		expect(streetOnly).toEqual({
			raw: "Trương Công Định, Đà Lạt",
			components: { street: "Trương Công Định", locality: "Đà Lạt" },
			register: "street-only",
			commaless: false,
		})

		let sawCommaless = false

		for (let seed = 0; seed < 64; seed++) {
			const plain = renderVietnamRegister(
				{ house_number: "318", street: "Quang Trung", locality: "Thái Nguyên", postcode: "250000" },
				mulberry32(seed),
				"plain"
			)!

			if (plain.commaless) {
				sawCommaless = true
				expect(plain.raw).not.toContain(",")
				expect(plain.raw).toContain("318 quang trung thái nguyên 250000")
			}
		}

		expect(sawCommaless).toBe(true)
	})

	it("refuses rows without a street or any administrative tail", () => {
		expect(renderVietnamRegister({ house_number: "7", street: "Phố Chùa Bộc" }, mulberry32(1))).toBeNull()
		expect(renderVietnamRegister({ house_number: "7", locality: "Hà Nội" }, mulberry32(1))).toBeNull()
	})
})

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
})
