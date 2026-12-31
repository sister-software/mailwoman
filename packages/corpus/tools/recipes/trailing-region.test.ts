// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `trailing-region` — postcode placement, the surface that decides which countries this recipe can teach.
 *
 *   The same digits change tag with position, so a recipe emitting one placement teaches one family of
 *   countries. The tests pin which surface each placement writes, including that an absent placement
 *   means `leading`.
 */

import { CA_PROVINCES } from "@mailwoman/codex/ca"
import { defaultRecipeSource } from "@mailwoman/source-register/source-names"
import { describe, expect, it } from "vitest"

import { trailingRegionRecipe } from "#tools/recipes/trailing-region"
import { recipeRunner } from "#tools/test-kit/corpus-recipe"

const run = recipeRunner("trailing-region", trailingRegionRecipe, 901)

/**
 * One tuple repeated with each placement, holding every other component constant
 * so the placement is the only variable.
 */
const base = { locality: "Portopetro", region: "Illes Balears", country: "Spain", cc: "ES", locale: "es-ES" }

/**
 * The recipe varies its surfaces by row index, so repeating a tuple lets the
 * assertions look for a surface among the emitted rows.
 */
const repeat = (tuple: object, n = 8): object[] => Array.from({ length: n }, () => ({ ...tuple }))

describe("trailing-region postcode placement", () => {
	it("puts the postcode BEFORE the locality on most rows and emits a 1-in-6 locality-first variant for before_locality countries", async () => {
		const { rows } = await run(repeat({ ...base, postcode: "07691", postcodePlacement: "leading" }, 12), [])

		expect(rows.some((row) => row.raw === "07691 Portopetro, Illes Balears, Spain")).toBe(true)

		const leading = rows.filter((row) => row.raw.includes("07691 Portopetro"))
		const localityFirst = rows.filter((row) => row.raw.includes("Portopetro 07691"))

		expect(leading).toHaveLength(10)
		expect(localityFirst).toHaveLength(2)
	})

	it("treats an ABSENT placement as leading, so an old tuples file is unchanged", async () => {
		const withField = await run(repeat({ ...base, postcode: "07691", postcodePlacement: "leading" }), [])
		const without = await run(repeat({ ...base, postcode: "07691" }), [])

		expect(without.rows.map((row) => row.raw)).toEqual(withField.rows.map((row) => row.raw))
	})

	it("writes the VE shape — postcode in the locality's own segment, AHEAD of the region", async () => {
		const tuple = { locality: "Barcelona", region: "Anzoátegui", country: "Venezuela", cc: "VE", locale: "es-VE" }
		const { rows } = await run(repeat({ ...tuple, postcode: "6001", postcodePlacement: "after_locality" }), [])

		expect(rows.some((row) => row.raw === "Barcelona 6001, Anzoátegui, Venezuela")).toBe(true)
		// A leading code here would teach the wrong country.
		expect(rows.some((row) => row.raw.startsWith("6001 "))).toBe(false)
	})

	it("writes the IN shape — postcode on the REGION segment, ahead of the country", async () => {
		const tuple = { locality: "Bengaluru", region: "Karnataka", country: "India", cc: "IN", locale: "en-IN" }
		const { rows } = await run(repeat({ ...tuple, postcode: "560038", postcodePlacement: "after_region" }), [])

		expect(rows.some((row) => row.raw === "Bengaluru, Karnataka 560038, India")).toBe(true)
		// A code on the locality segment would be VE's shape.
		expect(rows.some((row) => row.raw.includes("Bengaluru 560038"))).toBe(false)
	})

	it("still labels every postcode-carrying row as the STRUCTURED source, whatever the placement", async () => {
		const { rows } = await run(
			[
				{ ...base, postcode: "07691", postcodePlacement: "leading" },
				{ ...base, postcode: "6001", postcodePlacement: "after_locality" },
				{ ...base, postcode: "560038", postcodePlacement: "after_region" },
			],
			[]
		)

		expect(rows.every((row) => row.source === defaultRecipeSource("synth-trailing-region-structured"))).toBe(true)
	})

	it("leaves a tuple with no postcode alone under every placement", async () => {
		for (const placement of ["leading", "after_locality", "after_region"] as const) {
			const { rows } = await run(repeat({ ...base, postcodePlacement: placement }), [])

			expect(rows.every((row) => /^Portopetro, Illes Balears(, Spain)?$/.test(row.raw))).toBe(true)
		}
	})
})

describe("trailing-region Canadian province codes", () => {
	const ca = (region: string) => ({
		locality: "Gander",
		region,
		country: "Canada",
		cc: "CA",
		locale: "en-CA",
		postcode: "A1V 0A9",
		postcodePlacement: "after_region",
	})

	it("writes the province code beside the name form, never instead of it", async () => {
		const { rows } = await run(repeat(ca("Newfoundland and Labrador"), 12), [])

		expect(rows.some((row) => row.raw.includes("Gander, NL A1V 0A9, Canada"))).toBe(true)
		expect(rows.some((row) => row.raw.includes("Newfoundland and Labrador"))).toBe(true)
	})

	it("labels the region component as the surface the row wrote", async () => {
		const { rows } = await run(repeat(ca("Newfoundland and Labrador"), 12), [])
		const coded = rows.filter((row) => row.raw.includes(", NL A1V 0A9"))

		expect(coded.length).toBeGreaterThan(0)
		expect(coded.every((row) => row.components?.["region"] === "NL")).toBe(true)
	})

	it("covers every province and territory", async () => {
		for (const { code, name } of Object.values(CA_PROVINCES)) {
			const { rows } = await run(repeat(ca(name), 12), [])

			expect(rows.some((row) => row.raw.includes(`, ${code} A1V 0A9`))).toBe(true)
		}
	})

	it("reaches the same code from the co-official French name", async () => {
		for (const { code, french } of Object.values(CA_PROVINCES)) {
			const { rows } = await run(repeat(ca(french), 12), [])

			expect(rows.some((row) => row.raw.includes(`, ${code} A1V 0A9`))).toBe(true)
		}
	})

	it("leaves a country that writes its region out alone", async () => {
		const { rows } = await run(repeat({ ...base, postcode: "07691", postcodePlacement: "after_region" }, 12), [])

		expect(rows.every((row) => row.raw.includes("Illes Balears"))).toBe(true)
	})

	it("writes the US state code too, which is the surface #2303 measured missing", async () => {
		// US state codes reach the model only with a street in front of the city.
		// This recipe's `after_region` surface is the bare one.
		const us = (region: string) => ({
			locality: "Washington",
			region,
			country: "United States",
			cc: "US",
			locale: "en-US",
			postcode: "20003",
			postcodePlacement: "after_region",
		})

		const { rows } = await run(repeat(us("District of Columbia"), 12), [])
		const coded = rows.filter((row) => row.raw.includes(", DC 20003"))

		expect(coded.length).toBeGreaterThan(0)
		expect(coded.every((row) => row.components?.["region"] === "DC")).toBe(true)
		// Both forms are posted for the US, so the name keeps its share rather than being replaced.
		expect(rows.some((row) => row.raw.includes("District of Columbia"))).toBe(true)
	})
})

describe("trailing-region source labeling", () => {
	it("takes `--source-name`, so a rebuilt output can be weighted apart from the rows it must outweigh", async () => {
		const tuples = repeat({ ...base, postcode: "07691", postcodePlacement: "leading" })
		const { rows } = await run(tuples, [], { sourceName: "synth-trailing-region-es-v28" })

		expect(rows.every((row) => row.source === "synth-trailing-region-es-v28")).toBe(true)
	})

	it("keeps the structured and bare rows apart under an overridden name too", async () => {
		const { rows } = await run(repeat({ ...base }), [], { sourceName: "synth-trailing-region-es-v28" })

		expect(rows.every((row) => row.source === "synth-trailing-region-es-v28-bare")).toBe(true)
	})

	it("reads both default labels from RECIPE_SOURCES when no name is given", async () => {
		// The labels follow `WRITE_CURRENT_SOURCE_NAMES` rather than a literal here,
		// so the assertion pins the mapping a corpus stores rather than one spelling of it.
		const structured = await run(repeat({ ...base, postcode: "07691", postcodePlacement: "leading" }), [])
		const bare = await run(repeat({ ...base }), [])

		expect(structured.rows.every((row) => row.source === defaultRecipeSource("synth-trailing-region-structured"))).toBe(
			true
		)

		expect(bare.rows.every((row) => row.source === defaultRecipeSource("synth-trailing-region"))).toBe(true)
	})
})

describe("trailing-region non-US four-digit after_locality shapes (#1821)", () => {
	const ve = {
		locality: "Barcelona",
		region: "Anzoátegui",
		country: "Venezuela",
		cc: "VE",
		locale: "es-VE",
		postcode: "6001",
		postcodePlacement: "after_locality" as const,
	}

	it("emits both «locality» «postcode», «region», «country» and «locality» «postcode», «country» with exact spans", async () => {
		const { rows } = await run(repeat(ve, 8), [])

		const withRegion = rows.find((row) => row.raw === "Barcelona 6001, Anzoátegui, Venezuela")
		const withoutRegion = rows.find((row) => row.raw === "Barcelona 6001, Venezuela")

		expect(withRegion).toBeDefined()

		expect(withRegion!.components).toEqual({
			locality: "Barcelona",
			postcode: "6001",
			region: "Anzoátegui",
			country: "Venezuela",
		})

		expect(withRegion!.span_tags).toEqual(["locality", "postcode", "region", "country"])

		expect(withoutRegion).toBeDefined()

		expect(withoutRegion!.components).toEqual({
			locality: "Barcelona",
			postcode: "6001",
			country: "Venezuela",
		})

		expect(withoutRegion!.span_tags).toEqual(["locality", "postcode", "country"])

		// No after_locality row should introduce street or house_number spans.
		for (const row of rows) {
			expect(row.span_tags).not.toContain("street")
			expect(row.span_tags).not.toContain("house_number")
		}
	})

	it("admits region-less after_locality tuples for «locality» «postcode», «country»", async () => {
		const { rows } = await run(
			[
				{
					locality: "Caracas",
					postcode: "1010",
					country: "Venezuela",
					cc: "VE",
					locale: "es-VE",
					postcodePlacement: "after_locality",
				},
			],
			[]
		)

		expect(rows).toHaveLength(1)
		expect(rows[0]!.raw).toBe("Caracas 1010, Venezuela")

		expect(rows[0]!.components).toEqual({
			locality: "Caracas",
			postcode: "1010",
			country: "Venezuela",
		})

		expect(rows[0]!.span_tags).toEqual(["locality", "postcode", "country"])
	})

	it("infers postcode placement from codex layouts when postcodePlacement is omitted", async () => {
		const tuples = [
			{
				locality: "Barcelona",
				region: "Anzoátegui",
				country: "Venezuela",
				cc: "VE",
				locale: "es-VE",
				postcode: "6001",
			},
			{
				locality: "Auckland",
				region: "Auckland Region",
				country: "New Zealand",
				cc: "NZ",
				locale: "en-NZ",
				postcode: "1010",
			},
			{ locality: "Pretoria", region: "Gauteng", country: "South Africa", cc: "ZA", locale: "en-ZA", postcode: "0002" },
			{ locality: "Szeged", region: "Csongrád", country: "Hungary", cc: "HU", locale: "hu-HU", postcode: "6720" },
		]

		for (const tuple of tuples) {
			const { rows } = await run(repeat(tuple, 8), [])

			expect(
				rows.some((row) => row.raw === `${tuple.locality} ${tuple.postcode}, ${tuple.region}, ${tuple.country}`)
			).toBe(true)

			expect(rows.some((row) => row.raw === `${tuple.locality} ${tuple.postcode}, ${tuple.country}`)).toBe(true)

			expect(rows.every((row) => !row.span_tags?.includes("house_number") && !row.span_tags?.includes("street"))).toBe(
				true
			)
		}

		// AU puts postcode after region in its codex layout.
		const au = {
			locality: "Sydney",
			region: "New South Wales",
			country: "Australia",
			cc: "AU",
			locale: "en-AU",
			postcode: "2000",
		}

		const auResult = await run(repeat(au, 8), [])

		expect(auResult.rows.some((row) => row.raw === "Sydney, New South Wales 2000, Australia")).toBe(true)
	})

	it("emits independent anchor-contrast rows varying US region and US country separately", async () => {
		const { rows } = await run(repeat(ve, 8), [])

		const usRegionContrast = rows.find(
			(row) =>
				row.components?.["locality"] === "Barcelona" &&
				row.components?.["postcode"] === "6001" &&
				row.components?.["region"] !== "Anzoátegui" &&
				row.components?.["region"] != null &&
				row.components?.["country"] === "Venezuela"
		)

		const usCountryContrast = rows.find(
			(row) =>
				row.components?.["locality"] === "Barcelona" &&
				row.components?.["postcode"] === "6001" &&
				row.components?.["region"] === "Anzoátegui" &&
				row.components?.["country"] === "United States"
		)

		expect(usRegionContrast).toBeDefined()
		expect(usRegionContrast!.span_tags).toEqual(["locality", "postcode", "region", "country"])

		expect(usCountryContrast).toBeDefined()
		expect(usCountryContrast!.raw).toBe("Barcelona 6001, Anzoátegui, United States")
		expect(usCountryContrast!.span_tags).toEqual(["locality", "postcode", "region", "country"])
	})

	it("supports explicit after_locality rendering across non-US four-digit postcode countries", async () => {
		const samples = [
			{ locality: "Graz", region: "Steiermark", country: "Austria", cc: "AT", locale: "de-AT", postcode: "8010" },
			{ locality: "Gent", region: "Oost-Vlaanderen", country: "Belgium", cc: "BE", locale: "nl-BE", postcode: "9000" },
			{ locality: "Bern", region: "Bern Canton", country: "Switzerland", cc: "CH", locale: "de-CH", postcode: "3000" },
			{ locality: "Aarhus", region: "Midtjylland", country: "Denmark", cc: "DK", locale: "da-DK", postcode: "8000" },
			{ locality: "Bergen", region: "Vestland", country: "Norway", cc: "NO", locale: "nb-NO", postcode: "5003" },
			{ locality: "Rosario", region: "Santa Fe", country: "Argentina", cc: "AR", locale: "es-AR", postcode: "2000" },
		]

		for (const sample of samples) {
			const { rows } = await run(repeat({ ...sample, postcodePlacement: "after_locality" }, 8), [])

			const full = rows.find(
				(row) => row.raw === `${sample.locality} ${sample.postcode}, ${sample.region}, ${sample.country}`
			)

			const short = rows.find((row) => row.raw === `${sample.locality} ${sample.postcode}, ${sample.country}`)

			expect(full, sample.cc).toBeDefined()
			expect(full!.span_tags).toEqual(["locality", "postcode", "region", "country"])
			expect(short, sample.cc).toBeDefined()
			expect(short!.span_tags).toEqual(["locality", "postcode", "country"])
		}
	})
})

describe("trailing-region European before_locality locality-first variants (#3646)", () => {
	it("emits deterministic 16.7% locality-first rows for PL, CZ, DE, FR, IT, and ES without house numbers", async () => {
		const samples = [
			{ locality: "Warszawa", region: "Mazowieckie", country: "Poland", cc: "PL", locale: "pl-PL", postcode: "00-002" },
			{
				locality: "Praha",
				region: "Hlavní město Praha",
				country: "Czechia",
				cc: "CZ",
				locale: "cs-CZ",
				postcode: "100 00",
			},
			{ locality: "München", region: "Bayern", country: "Germany", cc: "DE", locale: "de-DE", postcode: "80331" },
			{
				locality: "Lyon",
				region: "Auvergne-Rhône-Alpes",
				country: "France",
				cc: "FR",
				locale: "fr-FR",
				postcode: "69001",
			},
			{ locality: "Milano", region: "Lombardia", country: "Italy", cc: "IT", locale: "it-IT", postcode: "20121" },
			{ locality: "Sevilla", region: "Andalucía", country: "Spain", cc: "ES", locale: "es-ES", postcode: "41001" },
		]

		for (const sample of samples) {
			const { rows } = await run(repeat(sample, 12), [])
			const localityFirst = rows.filter((row) => row.raw.startsWith(`${sample.locality} ${sample.postcode},`))

			expect(localityFirst, sample.cc).toHaveLength(2)

			const regionless = localityFirst.find(
				(row) => row.raw === `${sample.locality} ${sample.postcode}, ${sample.country}`
			)

			const withRegion = localityFirst.find(
				(row) => row.raw === `${sample.locality} ${sample.postcode}, ${sample.region}, ${sample.country}`
			)

			expect(regionless, `${sample.cc} regionless`).toBeDefined()
			expect(regionless!.span_tags).toEqual(["locality", "postcode", "country"])
			expect(withRegion, `${sample.cc} with region`).toBeDefined()
			expect(withRegion!.span_tags).toEqual(["locality", "postcode", "region", "country"])

			for (const row of localityFirst) {
				expect(row.span_tags).not.toContain("house_number")
			}
		}
	})
})
