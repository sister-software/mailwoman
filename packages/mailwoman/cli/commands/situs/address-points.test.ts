// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for per-country Overture `address_levels` projections in `situs address-points`.
 */

import { CommandError } from "@mailwoman/core/scripting/command"
import { openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { normalizeLocalityForKeyLocale, streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { describe, expect, test } from "vitest"

import { overtureAddressLevelsProjection } from "./address-points.tsx"

interface ProjectedRow {
	id: string
	locality: string | null
	admin_code: string | null
}

/**
 * Runs a country's `overtureAddressLevelsProjection` against in-memory DuckDB rows whose
 * `address_levels` column matches Overture `2026-05-20.0`'s `STRUCT(value VARCHAR)[]` schema.
 */
async function projectInDuckDB(
	country: string,
	rows: ReadonlyArray<{ id: string; levels: readonly (string | null)[] }>
): Promise<ProjectedRow[]> {
	const projection = overtureAddressLevelsProjection(country)

	using db = await openDuckDB({ threads: 1 })

	await db.run("CREATE TABLE source (id VARCHAR, address_levels STRUCT(value VARCHAR)[])")

	for (const row of rows) {
		const listSQL = row.levels
			.map((value) =>
				value == null ? "{'value': CAST(NULL AS VARCHAR)}" : `{'value': '${value.replaceAll("'", "''")}'}`
			)
			.join(", ")

		await db.run(`INSERT INTO source VALUES ('${row.id}', [${listSQL}]::STRUCT(value VARCHAR)[])`)
	}

	const result = await db.runAndReadAll(`
		SELECT
			id,
			${projection.localitySQL} AS locality,
			${projection.adminCodeSQL} AS admin_code
		FROM source
		ORDER BY id
	`)

	return result.getRowObjectsJS().map((row) => ({
		id: String(row.id),
		locality: row.locality == null ? null : String(row.locality),
		admin_code: row.admin_code == null ? null : String(row.admin_code),
	}))
}

describe("overtureAddressLevelsProjection", () => {
	test("projects TW [city, district, village] into concatenated locality and village admin_code", async () => {
		const rows = await projectInDuckDB("TW", [
			{ id: "1", levels: ["高雄市", "旗津區", "南汕里"] },
			{ id: "2", levels: ["  臺北市 ", " 大安區 ", " 龍安里 "] },
			{ id: "3", levels: ["", "   ", ""] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "高雄市旗津區", admin_code: "南汕里" },
			{ id: "2", locality: "臺北市大安區", admin_code: "龍安里" },
			{ id: "3", locality: null, admin_code: null },
		])

		expect(normalizeLocalityForKeyLocale(rows[0]!.locality!, streetLocaleForCountry("TW"))).toBe("高雄市旗津區")
	})

	test("projects IT [region, province, comune] with level 3 as locality and NULL admin_code", async () => {
		const rows = await projectInDuckDB("IT", [
			{ id: "1", levels: ["Liguria", "Imperia", "Vallecrosia"] },
			{ id: "2", levels: ["Sardegna", "Sud Sardegna", "  Calasetta "] },
			{ id: "3", levels: ["Lombardia", "Milano", "  "] },
			{ id: "4", levels: ["Lazio", "Roma"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Vallecrosia", admin_code: null },
			{ id: "2", locality: "Calasetta", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
			{ id: "4", locality: null, admin_code: null },
		])

		expect(normalizeLocalityForKeyLocale(rows[0]!.locality!, streetLocaleForCountry("IT"))).toBe("vallecrosia")
		expect(normalizeLocalityForKeyLocale(rows[1]!.locality!, streetLocaleForCountry("IT"))).toBe("calasetta")
	})

	test("projects ES [municipality] with level 1 as locality and NULL admin_code", async () => {
		const rows = await projectInDuckDB("ES", [
			{ id: "1", levels: ["El Pinar de El Hierro"] },
			{ id: "2", levels: [" Madrid "] },
			{ id: "3", levels: [""] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "El Pinar de El Hierro", admin_code: null },
			{ id: "2", locality: "Madrid", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
		])

		expect(normalizeLocalityForKeyLocale(rows[0]!.locality!, streetLocaleForCountry("ES"))).toBe(
			"el pinar de el hierro"
		)
	})

	test("projects NL [woonplaats] with level 1 as locality and NULL admin_code", async () => {
		const rows = await projectInDuckDB("NL", [
			{ id: "1", levels: ["Sluis"] },
			{ id: "2", levels: [" 's-Gravenhage "] },
			{ id: "3", levels: [null] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Sluis", admin_code: null },
			{ id: "2", locality: "'s-Gravenhage", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
		])

		expect(normalizeLocalityForKeyLocale(rows[0]!.locality!, streetLocaleForCountry("NL"))).toBe("sluis")
	})

	test("projects MX [estado, municipio/localidad] with level 2 as locality and NULL admin_code", async () => {
		const rows = await projectInDuckDB("MX", [
			{ id: "1", levels: ["Colima", "Manzanillo"] },
			{ id: "2", levels: ["Ciudad de México", "  Cuauhtémoc "] },
			{ id: "3", levels: ["Jalisco", "   "] },
			{ id: "4", levels: ["Nuevo León", null] },
			{ id: "5", levels: ["Yucatán"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Manzanillo", admin_code: null },
			{ id: "2", locality: "Cuauhtémoc", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
			{ id: "4", locality: null, admin_code: null },
			{ id: "5", locality: null, admin_code: null },
		])

		expect(normalizeLocalityForKeyLocale(rows[0]!.locality!, streetLocaleForCountry("MX"))).toBe("manzanillo")
		expect(normalizeLocalityForKeyLocale(rows[1]!.locality!, streetLocaleForCountry("MX"))).toBe("cuauhtemoc")
	})

	test("normalizes country casing and whitespace", () => {
		expect(overtureAddressLevelsProjection("it")).toEqual(overtureAddressLevelsProjection("IT"))
		expect(overtureAddressLevelsProjection(" tw ")).toEqual(overtureAddressLevelsProjection("TW"))
		expect(overtureAddressLevelsProjection("es")).toEqual(overtureAddressLevelsProjection("ES"))
		expect(overtureAddressLevelsProjection("nl")).toEqual(overtureAddressLevelsProjection("NL"))
		expect(overtureAddressLevelsProjection("mx")).toEqual(overtureAddressLevelsProjection("MX"))
	})

	test("throws CommandError for an unregistered country", () => {
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(CommandError)
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(/No Overture address_levels projection/)
	})
})
