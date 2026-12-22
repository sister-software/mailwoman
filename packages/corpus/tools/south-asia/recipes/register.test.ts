// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/utils"
import { describe, expect, it } from "vitest"

import {
	bdRegisterRecipe,
	drawIslamabadSector,
	inRegisterRecipe,
	pkRegisterRecipe,
	renderSouthAsiaRegister,
} from "#tools/south-asia/recipes/register"
import { type RecipeRow, recipeRunner } from "#tools/test-kit/corpus-recipe"

const runPK = recipeRunner("pk-register", pkRegisterRecipe, 5)
const runBD = recipeRunner("bd-register", bdRegisterRecipe, 5)
const runIN = recipeRunner("in-register", inRegisterRecipe, 5)

const PK_ROWS = [
	{ street: "Street 25", number: "4", city: "Islamabad" },
	{ street: "Street 5", number: "B230", city: "Karachi", place: "Block 3" },
	{ street: "38th Street", number: "4", city: "Karachi", place: "DHA Phase 6", postcode: "75500" },
	{ street: "کالج روڈ", number: "13/a", city: "اسلام آباد", postcode: "44000" },
	{ street: "Muslim Commercial Street 2", number: "Phase 6", city: "Karachi", place: "DHA Phase 6" },
	{ street: "Islamabad Highway", number: "B-S-1", postcode: "44000" },
	{ street: "Chak shehzad", number: "Shehzad Town", city: "islamabad", postcode: "46000" },
]

const BD_ROWS = [
	{ street: "Kalabagan 1st Ln", number: "58", city: "Dhaka", postcode: "1205" },
	{ street: "Road 4", number: "34", city: "Uttara, Dhaka", suburb: "Sector 9", postcode: "1230" },
	{ street: "Road 104", number: "24", city: "Dhaka" },
	{ street: "Fuller Road", number: "-", city: "Dhaka" },
]

const IN_ROWS = [
	{
		street: "Bellary Rd",
		number: "239/240/275",
		suburb: "Byatarayanapura",
		city: "Bengaluru",
		province: "Karnataka",
		postcode: "560092",
	},
	{
		street: "2nd Main Road",
		number: "32/1",
		unit: "Flat 408",
		suburb: "Jayanagar",
		city: "Bengaluru",
		province: "Karnataka",
		postcode: "560082",
	},
	{
		street: "MG Road",
		suburb: "Sector 14",
		city: "Gurugram",
		province: "Haryana",
		postcode: "122001",
	},
	{ street: "Park Street", number: "-", city: "Kolkata", province: "West Bengal", postcode: "700016" },
]

const PREMISE_PREFIX_RE = /^(?:house|plot|shop|building|villa|office|flat|holding|door)(?:\s+(?:no\.?|#)|#)?\s+/iu

describe("drawIslamabadSector", () => {
	it("draws a sector code of the capital's E-I by 6-12 grid", () => {
		const rowsSeen = new Set<string>()
		const colsSeen = new Set<string>()

		for (let seed = 0; seed < 256; seed++) {
			const sector = drawIslamabadSector(mulberry32(seed))

			expect(sector).toMatch(/^[EFGHI]-(?:6|7|8|9|10|11|12)\/[1-4]$/u)

			const [, row, col] = /^([EFGHI])-(\d+)\//u.exec(sector)!

			rowsSeen.add(row!)
			colsSeen.add(col!)
		}

		expect(rowsSeen.has("H")).toBe(true)
		expect(colsSeen.has("12")).toBe(true)
	})
})

describe("renderSouthAsiaRegister", () => {
	it("renders the Islamabad premise line with designator untagged and a drawn sector as dependent locality", () => {
		const rendering = renderSouthAsiaRegister(
			{ house_number: "4", street: "Street 25", locality: "Islamabad" },
			mulberry32(1),
			"house",
			"PK"
		)

		expect(rendering?.raw).toMatch(
			/^(?:house|plot|shop|building|villa|office|flat)(?:\s+(?:no\.?|#)|#)?\s+4(?:, | )Street 25(?:, | )[EFGHI]-\d+\/[1-4], Islamabad$/iu
		)

		expect(rendering?.components).toEqual({
			house_number: "4",
			street: "Street 25",
			locality: "Islamabad",
			dependent_locality: expect.stringMatching(/^[EFGHI]-\d+\/[1-4]$/u),
		})
	})

	it("renders PK premise designators across plot, shop, building, villa, office, flat, space-separated and lowercase", () => {
		const designatorsSeen = new Set<string>()
		let sawSpaceAfterNumber = false
		let sawLowercase = false
		let sawUncommadSector = false

		for (let seed = 0; seed < 256; seed++) {
			const rendering = renderSouthAsiaRegister(
				{ house_number: "13/a", street: "Street 100", locality: "Islamabad" },
				mulberry32(seed),
				"house",
				"PK"
			)!

			const match = /^([a-z]+)/iu.exec(rendering.raw)

			expect(match?.[1]).toBeTruthy()
			designatorsSeen.add(match![1]!.toLowerCase())

			if (rendering.raw.includes("13/a Street 100")) {
				sawSpaceAfterNumber = true
			}

			if (match![1] === match![1]!.toLowerCase()) {
				sawLowercase = true
			}

			if (/Street 100 [EFGHI]-\d+\/[1-4], Islamabad$/u.test(rendering.raw)) {
				sawUncommadSector = true
			}
		}

		for (const noun of ["house", "plot", "shop", "building", "villa", "office"]) {
			expect(designatorsSeen.has(noun), `expected designator ${noun}`).toBe(true)
		}

		expect(sawSpaceAfterNumber).toBe(true)
		expect(sawLowercase).toBe(true)
		expect(sawUncommadSector).toBe(true)
	})

	it("renders scheme-first lines with dependent_locality ahead of street for phases, blocks, and Islamabad sectors", () => {
		let sawBarePhase = false
		let sawLowercasePhase = false
		let sawSectorFirst = false

		for (let seed = 0; seed < 128; seed++) {
			const dha = renderSouthAsiaRegister(
				{ street: "Muslim Commercial Street 2", locality: "Karachi", dependent_locality: "DHA Phase 6" },
				mulberry32(seed),
				"scheme-first",
				"PK"
			)!

			expect(dha.register).toBe("scheme-first")
			expect(dha.components.house_number).toBeUndefined()
			expect(dha.components.street).toBe("Muslim Commercial Street 2")
			expect(dha.raw.startsWith(dha.components.dependent_locality!)).toBe(true)

			if (/^phase 6 /iu.test(dha.raw)) {
				sawBarePhase = true
			}

			if (dha.raw.startsWith("phase ")) {
				sawLowercasePhase = true
			}

			const islamabad = renderSouthAsiaRegister(
				{ street: "Attar Hostels Road", locality: "Islamabad" },
				mulberry32(seed),
				"scheme-first",
				"PK"
			)!

			expect(islamabad.components.dependent_locality).toBeTruthy()

			if (/^sector [efghi][ -]\d+/iu.test(islamabad.raw)) {
				sawSectorFirst = true
			}
		}

		expect(sawBarePhase).toBe(true)
		expect(sawLowercasePhase).toBe(true)
		expect(sawSectorFirst).toBe(true)
	})

	it("renders the Dhaka plain line with the trailing postcode and no dash", () => {
		const rendering = renderSouthAsiaRegister(
			{ house_number: "58", street: "Kalabagan 1st Ln", locality: "Dhaka", postcode: "1205" },
			mulberry32(1),
			"plain",
			"BD"
		)

		expect(rendering).toEqual({
			raw: "58 Kalabagan 1st Ln, Dhaka 1205",
			components: { house_number: "58", street: "Kalabagan 1st Ln", locality: "Dhaka", postcode: "1205" },
			register: "plain",
		})
	})

	it("keeps the row's own scheme and refuses rows missing street, locality, or usable PK/BD fields", () => {
		const rendering = renderSouthAsiaRegister(
			{ house_number: "B230", street: "Street 5", locality: "Karachi", dependent_locality: "Block 3" },
			mulberry32(2),
			"house",
			"PK"
		)

		expect(rendering?.raw).toMatch(
			/^(?:house|plot|shop|building|villa|office|flat)(?:\s+(?:no\.?|#)|#)?\s+B230(?:, | )Street 5, Block 3, Karachi$/iu
		)

		expect(
			renderSouthAsiaRegister({ street: "Street 5", locality: "Karachi" }, mulberry32(2), undefined, "PK")
		).toBeNull()

		expect(renderSouthAsiaRegister({ street: "Road 4", locality: "Dhaka" }, mulberry32(2), undefined, "BD")).toBeNull()

		const noLocality = { house_number: "5", street: "Street 5", postcode: "44000" }

		expect(renderSouthAsiaRegister(noLocality, mulberry32(2), undefined, "PK")).toBeNull()
	})

	it("keeps every component a substring of the line across the seeds", () => {
		for (let seed = 0; seed < 64; seed++) {
			for (const country of ["PK", "BD", "IN"] as const) {
				const rendering = renderSouthAsiaRegister(
					{
						house_number: "32/1",
						...(country === "IN" ? { unit: "Flat 408", region: "Karnataka" } : {}),
						street: "Road 4",
						locality: country === "IN" ? "Bengaluru" : "Dhaka",
						dependent_locality: country === "IN" ? "Jayanagar" : "Uttara",
						postcode: country === "IN" ? "560082" : "1230",
					},
					mulberry32(seed),
					undefined,
					country
				)!

				for (const [tag, value] of Object.entries(rendering.components)) {
					expect(rendering.raw, `${country} ${tag} of ${rendering.raw}`).toContain(value)
				}
			}
		}
	})

	it("renders IN written and postal state-PIN orders alongside unit prefixes and slashed premise numbers", () => {
		let sawWrittenOrder = false
		let sawPostalOrder = false

		for (let seed = 0; seed < 128; seed++) {
			const rendering = renderSouthAsiaRegister(
				{
					unit: "Flat 408",
					house_number: "239/240/275",
					street: "Bellary Rd",
					dependent_locality: "Byatarayanapura",
					locality: "Bengaluru",
					region: "Karnataka",
					postcode: "560092",
				},
				mulberry32(seed),
				"plain",
				"IN"
			)!

			expect(rendering.raw.startsWith("Flat 408, 239/240/275")).toBe(true)
			expect(rendering.components.unit).toBe("Flat 408")
			expect(rendering.components.house_number).toBe("239/240/275")
			expect(rendering.components.region).toBe("Karnataka")
			expect(rendering.components.postcode).toBe("560092")

			if (rendering.raw.endsWith("Bengaluru, Karnataka 560092")) {
				sawWrittenOrder = true
			}

			if (rendering.raw.endsWith("Bengaluru 560092, Karnataka")) {
				sawPostalOrder = true
			}
		}

		expect(sawWrittenOrder).toBe(true)
		expect(sawPostalOrder).toBe(true)
	})
})

describe("pk-register recipe", () => {
	it("emits aligned rows for Latin, Urdu, and scheme-first tuples with designators untagged", async () => {
		const { stats, rows } = await runPK(PK_ROWS, [])

		// Four numbered rows (including Urdu), one scheme-first row, and one Islamabad sector row.
		expect(stats).toMatchObject({ read: 7, emitted: 6, skipped: 1 })

		for (const row of rows as Array<RecipeRow & { country?: string; locale?: string; license?: string }>) {
			expect(row.country).toBe("PK")
			expect(row.locale).toBe("en-PK")
			expect(row.license).toBe("ODbL-1.0")
			expect(row.template).toMatch(/^pk-register:(house|plain|scheme-first)$/u)

			if (row.template === "pk-register:scheme-first") {
				expect(row.labels?.some((label) => label.endsWith("dependent_locality"))).toBe(true)
			} else {
				expect(row.labels?.filter((label) => label === "B-house_number")).toHaveLength(1)
			}
		}

		const designatorLines = rows.filter((row) => PREMISE_PREFIX_RE.test(row.raw))

		for (const line of designatorLines) {
			expect(line.labels?.[0]).toBe("O")
		}
	})
})

describe("bd-register recipe", () => {
	it("emits Dhaka rows with the trailing postcode tagged and refuses to run without --input", async () => {
		const { stats, rows } = await runBD(BD_ROWS, [])

		expect(stats).toMatchObject({ read: 4, emitted: 3, skipped: 1 })

		const withPostcode = rows.filter((row) => row.components?.postcode)

		expect(withPostcode).toHaveLength(2)

		for (const row of withPostcode) {
			expect(row.raw).toContain(`Dhaka ${row.components!.postcode}`)
			expect(row.labels?.some((label) => label === "B-postcode")).toBe(true)
		}

		await expect(bdRegisterRecipe.run({ output: "", seed: 1, variants: 1 }, () => {})).rejects.toThrow(/--input/u)
	})
})

describe("in-register recipe", () => {
	it("emits ODbL-1.0 Indian rows with slashed house numbers, units, and state-PIN tails", async () => {
		const { stats, rows } = await runIN(IN_ROWS, [])

		// Two numbered rows (slashed survey number and unit-prefixed row) plus one scheme-first row.
		expect(stats).toMatchObject({ read: 4, emitted: 3, skipped: 1 })

		for (const row of rows as Array<RecipeRow & { country?: string; locale?: string; license?: string }>) {
			expect(row.country).toBe("IN")
			expect(row.locale).toBe("en-IN")
			expect(row.license).toBe("ODbL-1.0")
			expect(row.template).toMatch(/^in-register:(house|plain|scheme-first)$/u)
			expect(row.labels?.some((label) => label === "B-region")).toBe(true)
			expect(row.labels?.some((label) => label === "B-postcode")).toBe(true)
		}

		const unitRow = rows.find((row) => row.components?.unit === "Flat 408")

		expect(unitRow?.labels?.some((label) => label === "B-unit")).toBe(true)

		await expect(inRegisterRecipe.run({ output: "", seed: 1, variants: 1 }, () => {})).rejects.toThrow(/--input/u)
	})
})
