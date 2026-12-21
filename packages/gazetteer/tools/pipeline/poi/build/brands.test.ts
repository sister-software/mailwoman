// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { POIBrandTable } from "@mailwoman/poi-taxonomy"
import { describe, expect, it } from "vitest"

import {
	aggregateBrands,
	buildBrandTable,
	type BrandNameCount,
	serializeBrandTable,
} from "#tools/pipeline/poi/build/brands"
import { DEFAULT_MIN_ROWS } from "#tools/pipeline/poi/defaults"

const SOURCE_LAYER = { name: "poi", version: "2026-05-20.0", sourceVintage: "2026-05-20.0" }

describe("aggregateBrands", () => {
	it("sums per-QID rows across name variants and picks the modal name", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Foo's", n: 20 },
			{ wikidata: "Q1", name: "Foos", n: 5 },
		]

		const [brand] = aggregateBrands(rows, 10)
		expect(brand).toMatchObject({ wikidata: "Q1", name: "Foo's", rows: 25 })
	})

	it("drops brands under the minRows floor, keeps ones at or above it", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Big Chain", n: 25 },
			{ wikidata: "Q2", name: "Tiny Shop", n: 24 },
		]

		const brands = aggregateBrands(rows, 25)
		expect(brands.map((b) => b.wikidata)).toEqual(["Q1"])
	})

	it("breaks a modal-name count tie alphabetically", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Zeta Mart", n: 15 },
			{ wikidata: "Q1", name: "Alpha Mart", n: 15 },
		]

		const [brand] = aggregateBrands(rows, 1)
		expect(brand!.name).toBe("Alpha Mart")
		expect(brand!.aliases).toEqual(["Zeta Mart"])
	})

	it("Applies the noise floor max(3, 1% of rows) to aliases, dropping sub-floor variants", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Main Co", n: 982 },
			{ wikidata: "Q1", name: "Main Co Alt Spelling", n: 10 },
			{ wikidata: "Q1", name: "Typo Co", n: 8 },
		]

		const [brand] = aggregateBrands(rows, 1)
		expect(brand!.aliases).toEqual(["Main Co Alt Spelling"])
	})

	it("uses the flat floor of 3 when 1% of rows is smaller", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Main Co", n: 25 },
			{ wikidata: "Q1", name: "Clears Floor", n: 3 },
			{ wikidata: "Q1", name: "Below Floor", n: 2 },
		]

		const [brand] = aggregateBrands(rows, 1)
		expect(brand!.aliases).toEqual(["Clears Floor"])
	})

	it("sorts aliases alphabetically, independent of their count order", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Main Co", n: 100 },
			{ wikidata: "Q1", name: "Zeta Alias", n: 20 },
			{ wikidata: "Q1", name: "Alpha Alias", n: 10 },
		]

		const [brand] = aggregateBrands(rows, 1)
		expect(brand!.aliases).toEqual(["Alpha Alias", "Zeta Alias"])
	})

	it("sorts brands by rows descending, ties broken by wikidata ascending", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q2", name: "B Chain", n: 50 },
			{ wikidata: "Q1", name: "A Chain", n: 50 },
			{ wikidata: "Q3", name: "C Chain", n: 100 },
		]

		const brands = aggregateBrands(rows, 1)
		expect(brands.map((b) => b.wikidata)).toEqual(["Q3", "Q1", "Q2"])
	})

	it("is order-independent — shuffled input rows produce the identical sorted output (determinism proof)", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q3", name: "C Chain", n: 100 },
			{ wikidata: "Q1", name: "A Chain", n: 50 },
			{ wikidata: "Q1", name: "A Chain Alt", n: 10 },
			{ wikidata: "Q2", name: "B Chain", n: 50 },
		]

		const shuffled = [rows[3]!, rows[1]!, rows[0]!, rows[2]!]

		expect(aggregateBrands(shuffled, 1)).toEqual(aggregateBrands(rows, 1))
	})

	it("defaults minRows to DEFAULT_MIN_ROWS when omitted", () => {
		const rows: BrandNameCount[] = [{ wikidata: "Q1", name: "Just Under", n: DEFAULT_MIN_ROWS - 1 }]
		expect(aggregateBrands(rows)).toEqual([])

		const atFloor: BrandNameCount[] = [{ wikidata: "Q1", name: "Right At Floor", n: DEFAULT_MIN_ROWS }]
		expect(aggregateBrands(atFloor)).toHaveLength(1)
	})
})

describe("aggregateBrands — dominance floor", () => {
	it("keeps a QID whose modal share sits exactly at the DEFAULT_DOMINANCE boundary (>=, not >)", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Real Chain", n: 50 },
			{ wikidata: "Q1", name: "Everything Else", n: 50 },
		]

		const brands = aggregateBrands(rows, 1)
		expect(brands.map((b) => b.wikidata)).toEqual(["Q1"])
	})

	it("drops a QID whose modal share falls short of the boundary (no single variant reaches half)", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Modal But Not Dominant", n: 49 },
			{ wikidata: "Q1", name: "Second", n: 26 },
			{ wikidata: "Q1", name: "Third", n: 25 },
		]

		expect(aggregateBrands(rows, 1)).toEqual([])
	})

	it("drops a systematically-mistagged QID — one name never clears half the QID's rows (Q4835981/'CVS' shape)", () => {
		const rows: BrandNameCount[] = Array.from({ length: 20 }, (_, i) => ({
			wikidata: "Q4835981",
			name: `Unrelated Chain ${i}`,
			n: 50,
		}))

		expect(aggregateBrands(rows, 1)).toEqual([])
	})

	it("applies the dominance floor independently of minRows — a QID can clear minRows and still be dropped", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q1", name: "Minority Name", n: 40 },
			{ wikidata: "Q1", name: "Also Minority", n: 60 },
		]

		expect(aggregateBrands(rows, 1, 0.7).map((b) => b.wikidata)).toEqual([])
		expect(aggregateBrands(rows, 1, 0.5).map((b) => b.wikidata)).toEqual(["Q1"])
	})

	it("a lone name variant always has modal share 1.0 and clears any dominance floor", () => {
		const rows: BrandNameCount[] = [{ wikidata: "Q1", name: "Only Name", n: 30 }]

		expect(aggregateBrands(rows, 1, 0.99).map((b) => b.wikidata)).toEqual(["Q1"])
	})

	it("keeps a global multi-script brand whose per-script modal names clear dominance", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q38076", name: "McDonald's", n: 45 },
			{ wikidata: "Q38076", name: "맥도날드", n: 20 },
			{ wikidata: "Q38076", name: "麥當勞", n: 10 },
			{ wikidata: "Q38076", name: "Branch 1", n: 1 },
			{ wikidata: "Q38076", name: "Branch 2", n: 1 },
			{ wikidata: "Q38076", name: "Branch 3", n: 1 },
			{ wikidata: "Q38076", name: "Branch 4", n: 1 },
			{ wikidata: "Q38076", name: "Branch 5", n: 1 },
			{ wikidata: "Q38076", name: "Branch 6", n: 20 },
		]

		const [brand] = aggregateBrands(rows, 25, 0.5)

		expect(brand).toMatchObject({
			wikidata: "Q38076",
			name: "McDonald's",
			aliases: ["Branch 6", "맥도날드", "麥當勞"],
			rows: 100,
		})
	})
})

describe("buildBrandTable", () => {
	it("wraps aggregateBrands' output with the injected sourceLayer + version", async () => {
		const rows: BrandNameCount[] = [{ wikidata: "Q1", name: "Chain Co", n: 30 }]

		const table = await buildBrandTable({ rows, sourceLayer: SOURCE_LAYER, minRows: 25, version: "test-1.0.0" })

		expect(table).toEqual({
			version: "test-1.0.0",
			sourceLayer: SOURCE_LAYER,
			brands: [{ wikidata: "Q1", name: "Chain Co", aliases: [], rows: 30 }],
		})
	})

	it("throws when given neither rows nor dbPath", async () => {
		await expect(buildBrandTable({ sourceLayer: SOURCE_LAYER })).rejects.toThrow(/rows.*dbPath/)
	})

	it("throws when given rows but no sourceLayer/dbPath", async () => {
		await expect(buildBrandTable({ rows: [] })).rejects.toThrow(/sourceLayer.*dbPath/)
	})

	it("incorporates brand.names.primary (brandName) clearing the noise floor into aliases", () => {
		const rows: BrandNameCount[] = [
			{ wikidata: "Q38076", name: "McDonald's", brandName: "McDonald's Corporation", n: 80 },
			{ wikidata: "Q38076", name: "McDonalds", brandName: "McDonald's Corporation", n: 10 },
			{ wikidata: "Q38076", name: "McDonald's", brandName: "Rare Brand Typo", n: 1 },
		]

		const [brand] = aggregateBrands(rows, 25)

		expect(brand).toMatchObject({
			wikidata: "Q38076",
			name: "McDonald's",
			aliases: ["McDonald's Corporation", "McDonalds"],
			rows: 91,
		})
	})

	it("refuses share-alike source layers such as ODbL-1.0", async () => {
		await expect(
			buildBrandTable({
				rows: [{ wikidata: "Q1", name: "OSM Chain", n: 50 }],
				sourceLayer: { name: "poi-osm", version: "2026-10-26", sourceVintage: "2026-10-26", license: "ODbL-1.0" },
			})
		).rejects.toThrow(/refuses share-alike/u)
	})
})

describe("serializeBrandTable", () => {
	it("ends with a trailing newline", () => {
		const table = {
			version: "0.1.0",
			sourceLayer: SOURCE_LAYER,
			brands: [{ wikidata: "Q1", name: "Chain Co", aliases: ["Alt Co"], rows: 30 }],
		} as POIBrandTable

		expect(serializeBrandTable(table).endsWith("\n")).toBe(true)
	})
})
