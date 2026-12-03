// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	chooseCategoryColumn,
	chooseCountryExpression,
	chooseStreetExpression,
	hasBrandColumn,
	type DescribeColumn,
} from "#tools/pipeline/poi/build/overture"

const OLDER_RELEASE_COLUMNS: DescribeColumn[] = [
	{ column_name: "id" },
	{ column_name: "names" },
	{ column_name: "categories" },
	{ column_name: "confidence" },
	{ column_name: "geometry" },
	{ column_name: "country" },
]

const NEWER_RELEASE_COLUMNS: DescribeColumn[] = [
	{ column_name: "id" },
	{ column_name: "names" },
	{ column_name: "categories" },
	{ column_name: "taxonomy" },
	{ column_name: "brand" },
	{ column_name: "confidence" },
	{ column_name: "geometry" },
	{ column_name: "country" },
]

const PLACES_2026_05_20_COLUMNS: DescribeColumn[] = [
	{ column_name: "id" },
	{ column_name: "names" },
	{ column_name: "categories" },
	{ column_name: "taxonomy" },
	{ column_name: "brand" },
	{ column_name: "addresses" },
	{ column_name: "confidence" },
	{ column_name: "geometry" },
	{ column_name: "sources" },
]

const NO_COUNTRY_SOURCE_COLUMNS: DescribeColumn[] = [
	{ column_name: "id" },
	{ column_name: "names" },
	{ column_name: "categories" },
	{ column_name: "confidence" },
	{ column_name: "geometry" },
]

describe("chooseCategoryColumn", () => {
	it("prefers taxonomy.primary when the taxonomy column is present", () => {
		expect(chooseCategoryColumn(NEWER_RELEASE_COLUMNS)).toBe("taxonomy.primary")
	})

	it("falls back to categories.primary when taxonomy is absent", () => {
		expect(chooseCategoryColumn(OLDER_RELEASE_COLUMNS)).toBe("categories.primary")
	})

	it("falls back to categories.primary on an empty column list", () => {
		expect(chooseCategoryColumn([])).toBe("categories.primary")
	})
})

describe("hasBrandColumn", () => {
	it("detects the brand STRUCT column when present", () => {
		expect(hasBrandColumn(NEWER_RELEASE_COLUMNS)).toBe(true)
	})

	it("reports absent when the release predates brand", () => {
		expect(hasBrandColumn(OLDER_RELEASE_COLUMNS)).toBe(false)
	})
})

describe("chooseCountryExpression", () => {
	it("prefers a top-level `country` column when present", () => {
		expect(chooseCountryExpression(OLDER_RELEASE_COLUMNS)).toEqual({
			filterExpr: "country",
			selectExpr: "country",
		})

		expect(chooseCountryExpression(NEWER_RELEASE_COLUMNS)).toEqual({
			filterExpr: "country",
			selectExpr: "country",
		})
	})

	it("falls back to addresses[1].country on the real 2026-05-20.0 places shape (no top-level country)", () => {
		expect(chooseCountryExpression(PLACES_2026_05_20_COLUMNS)).toEqual({
			filterExpr: "addresses[1].country",
			selectExpr: "addresses[1].country AS country",
		})
	})

	it("throws a clear error when neither country nor addresses is present", () => {
		expect(() => chooseCountryExpression(NO_COUNTRY_SOURCE_COLUMNS)).toThrow(
			/neither a top-level "country" column nor an "addresses" column/
		)
	})

	it("throws on an empty column list", () => {
		expect(() => chooseCountryExpression([])).toThrow(/neither a top-level "country" column/)
	})
})

describe("chooseStreetExpression", () => {
	it("extracts trimmed addresses[1].freeform when the addresses column is present", () => {
		expect(chooseStreetExpression(PLACES_2026_05_20_COLUMNS)).toBe("NULLIF(TRIM(addresses[1].freeform), '') AS street")
	})

	it("returns a typed NULL expression when the release has no addresses column", () => {
		expect(chooseStreetExpression(OLDER_RELEASE_COLUMNS)).toBe("CAST(NULL AS VARCHAR) AS street")
	})
})
