// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for per-country Overture `address_levels` projections in `situs address-points`.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { CommandError } from "@mailwoman/core/scripting/command"
import { openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import {
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	createAddressPointTable,
	createStreetScopeIndex,
} from "@mailwoman/resolver-wof-sqlite/address"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { overtureAddressLevelsProjection } from "./address-points.tsx"

interface ProjectedRow {
	id: string
	locality: string | null
	admin_code: string | null
}

/**
 * Runs a country's `overtureAddressLevelsProjection` against in-memory DuckDB rows
 * whose `address_levels` and `postal_city` columns match Overture's schema.
 */
async function projectInDuckDB(
	country: string,
	rows: ReadonlyArray<{ id: string; levels: readonly (string | null)[]; postalCity?: string | null }>
): Promise<ProjectedRow[]> {
	const projection = overtureAddressLevelsProjection(country)

	using db = await openDuckDB({ threads: 1 })

	await db.run("CREATE TABLE source (id VARCHAR, address_levels STRUCT(value VARCHAR)[], postal_city VARCHAR)")

	for (const row of rows) {
		const listSQL = row.levels
			.map((value) =>
				value == null ? "{'value': CAST(NULL AS VARCHAR)}" : `{'value': '${value.replaceAll("'", "''")}'}`
			)
			.join(", ")

		const postalCitySQL = row.postalCity == null ? "CAST(NULL AS VARCHAR)" : `'${row.postalCity.replaceAll("'", "''")}'`

		await db.run(`INSERT INTO source VALUES ('${row.id}', [${listSQL}]::STRUCT(value VARCHAR)[], ${postalCitySQL})`)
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

	test("projects NZ [town_city, suburb] using suburb at level 2 and falling back to level 1 on rural rows", async () => {
		const rows = await projectInDuckDB("NZ", [
			{ id: "1", levels: ["Christchurch", "Ilam"] },
			{ id: "2", levels: ["Wellington", "Miramar"] },
			{ id: "3", levels: ["Whangaumu Bay"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Ilam", admin_code: null },
			{ id: "2", locality: "Miramar", admin_code: null },
			{ id: "3", locality: "Whangaumu Bay", admin_code: null },
		])
	})

	test("projects CZ, FI, PT, and CH single-level arrays with level 1 as locality", async () => {
		expect(await projectInDuckDB("CZ", [{ id: "1", levels: ["Brno"], postalCity: "Staré Brno" }])).toEqual([
			{ id: "1", locality: "Brno", admin_code: null },
		])

		expect(await projectInDuckDB("FI", [{ id: "1", levels: ["KIRKKONUMMI"] }])).toEqual([
			{ id: "1", locality: "KIRKKONUMMI", admin_code: null },
		])

		expect(await projectInDuckDB("PT", [{ id: "1", levels: ["ERMESINDE"] }])).toEqual([
			{ id: "1", locality: "ERMESINDE", admin_code: null },
		])

		expect(await projectInDuckDB("CH", [{ id: "1", levels: ["Genève"] }])).toEqual([
			{ id: "1", locality: "Genève", admin_code: null },
		])
	})

	test("projects NO using postal_city (poststed) with fallback to kommune at level 1", async () => {
		const rows = await projectInDuckDB("NO", [
			{ id: "1", levels: ["BÆRUM"], postalCity: "STABEKK" },
			{ id: "2", levels: ["OSLO"], postalCity: null },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "STABEKK", admin_code: null },
			{ id: "2", locality: "OSLO", admin_code: null },
		])
	})

	test("projects DK, CA, and BR two-level arrays with level 2 as locality", async () => {
		expect(await projectInDuckDB("DK", [{ id: "1", levels: ["Region Midtjylland", "Horsens"] }])).toEqual([
			{ id: "1", locality: "Horsens", admin_code: null },
		])

		expect(
			await projectInDuckDB("CA", [
				{ id: "1", levels: ["QC", "Montréal"] },
				{ id: "2", levels: ["BC", "VANCOUVER"] },
				{ id: "3", levels: ["YT", null] },
			])
		).toEqual([
			{ id: "1", locality: "Montréal", admin_code: null },
			{ id: "2", locality: "VANCOUVER", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
		])

		expect(
			await projectInDuckDB("BR", [
				{ id: "1", levels: ["RS", "Chuí"] },
				{ id: "2", levels: ["SP", "São Paulo"] },
			])
		).toEqual([
			{ id: "1", locality: "Chuí", admin_code: null },
			{ id: "2", locality: "São Paulo", admin_code: null },
		])
	})

	test("projects BE [region_code, municipality] and legacy single-level [municipality]", async () => {
		const rows = await projectInDuckDB("BE", [
			{ id: "1", levels: ["BRU", "Anderlecht"] },
			{ id: "2", levels: ["WAL", "Liège"] },
			{ id: "3", levels: ["VLG", "Beringen"] },
			{ id: "4", levels: ["Torhout"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Anderlecht", admin_code: null },
			{ id: "2", locality: "Liège", admin_code: null },
			{ id: "3", locality: "Beringen", admin_code: null },
			{ id: "4", locality: "Torhout", admin_code: null },
		])
	})

	test("projects AT [Gemeinde, Ortschaft] with unabbreviated level 1 as locality", async () => {
		const rows = await projectInDuckDB("AT", [
			{ id: "1", levels: ["Wien", "Wien"] },
			{ id: "2", levels: ["St. Pölten", "St.Pölten"] },
			{ id: "3", levels: ["Klagenfurt am Wörthersee", "Klagenfurt/Wörthersee"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Wien", admin_code: null },
			{ id: "2", locality: "St. Pölten", admin_code: null },
			{ id: "3", locality: "Klagenfurt am Wörthersee", admin_code: null },
		])
	})

	test("projects PL [województwo, gmina, miejscowość] with level 3 as locality", async () => {
		const rows = await projectInDuckDB("PL", [
			{ id: "1", levels: ["opolskie", "Reńska Wieś", "Mechnica"] },
			{ id: "2", levels: ["mazowieckie", "Warszawa", "Warszawa"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Mechnica", admin_code: null },
			{ id: "2", locality: "Warszawa", admin_code: null },
		])
	})

	test("projects JP [prefecture, municipality] by concatenating levels 1 and 2", async () => {
		const rows = await projectInDuckDB("JP", [
			{ id: "1", levels: ["東京都", "世田谷区"] },
			{ id: "2", levels: ["沖縄県", "石垣市"] },
			{ id: "3", levels: ["", ""] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "東京都世田谷区", admin_code: null },
			{ id: "2", locality: "沖縄県石垣市", admin_code: null },
			{ id: "3", locality: null, admin_code: null },
		])
	})

	test("normalizes country casing and whitespace", () => {
		expect(overtureAddressLevelsProjection("it")).toEqual(overtureAddressLevelsProjection("IT"))
		expect(overtureAddressLevelsProjection(" tw ")).toEqual(overtureAddressLevelsProjection("TW"))
		expect(overtureAddressLevelsProjection("es")).toEqual(overtureAddressLevelsProjection("ES"))
		expect(overtureAddressLevelsProjection("nl")).toEqual(overtureAddressLevelsProjection("NL"))
		expect(overtureAddressLevelsProjection("mx")).toEqual(overtureAddressLevelsProjection("MX"))
		expect(overtureAddressLevelsProjection("be")).toEqual(overtureAddressLevelsProjection("BE"))
		expect(overtureAddressLevelsProjection("jp")).toEqual(overtureAddressLevelsProjection("JP"))
		expect(overtureAddressLevelsProjection("ca")).toEqual(overtureAddressLevelsProjection("CA"))
		expect(overtureAddressLevelsProjection("br")).toEqual(overtureAddressLevelsProjection("BR"))
	})

	test("throws CommandError for an unregistered country", () => {
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(CommandError)
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(/No Overture address_levels projection/)
	})
})

describe("surface-routed street indexing parity", () => {
	test("indexes Quebec French streets under the same key AddressPointSqliteLookup queries under CA en", async () => {
		await using scratch = await temporaryDirectory("situs-ca-surface-")
		const dbPath = scratch.path("address-points-ca.db")
		const caLocale = streetLocaleForCountry("CA")

		expect(caLocale).toBe("en")

		{
			using kdb = new DatabaseClient<AddressPointDatabase>(dbPath)

			await createAddressPointTable(kdb)

			const insert = kdb.prepare(
				`INSERT INTO address_point (${ADDRESS_POINT_COLUMNS.join(", ")}) VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`
			)

			for (const row of [
				{
					street: "Rue Sainte-Catherine",
					number: "1200",
					postcode: "H3B 1K2",
					locality: "Montréal",
					lat: 45.5017,
					lon: -73.5719,
				},
				{
					street: "ch. de la Carrière-à-Chaux",
					number: "42",
					postcode: "J9V 1G3",
					locality: "Duhamel-Ouest",
					lat: 47.345,
					lon: -79.412,
				},
			]) {
				const streetNorm = normalizeStreetForKeyLocale(row.street, streetLocaleForSurface(row.street, caLocale))

				insert.run(
					streetNorm,
					canonicalizeRouteKey(streetNorm),
					normalizeHouseNumberForKey(row.number, caLocale),
					null,
					row.postcode,
					normalizeLocalityForKeyLocale(row.locality, caLocale),
					row.street,
					row.lat,
					row.lon,
					"overture:OpenAddresses/Le ministère des Ressources naturelles et des Forêts",
					"2026-05-20.0",
					null,
					null
				)
			}
		}

		// Without streetLocaleForSurface, "Rue Sainte-Catherine" folds with its hyphen under `en`
		// and misses the `fr`-routed query key produced by AddressPointSqliteLookup.find.
		expect(normalizeStreetForKeyLocale("Rue Sainte-Catherine", caLocale)).toBe("rue sainte-catherine")

		expect(
			normalizeStreetForKeyLocale("Rue Sainte-Catherine", streetLocaleForSurface("Rue Sainte-Catherine", caLocale))
		).toBe("rue sainte catherine")

		using lookup = new AddressPointSqliteLookup(dbPath, { streetLocale: caLocale })

		expect(
			lookup.find({
				street: "Rue Ste-Catherine",
				number: "1200",
				postcode: "H3B 1K2",
				locality: "Montréal",
				bbox: null,
			})
		).toMatchObject({ lat: 45.5017, lon: -73.5719 })

		expect(
			lookup.find({
				street: "Chemin de la Carrière-à-Chaux",
				number: "42",
				postcode: "J9V 1G3",
				locality: "Duhamel-Ouest",
				bbox: null,
			})
		).toMatchObject({ lat: 47.345, lon: -79.412 })
	})

	test("indexes Brazilian Portuguese streets under BR und and resolves abbreviated queries via street_scope_index", async () => {
		await using scratch = await temporaryDirectory("situs-br-surface-")
		const dbPath = scratch.path("address-points-br.db")
		const brLocale = streetLocaleForCountry("BR")

		expect(brLocale).toBe("und")

		{
			using kdb = new DatabaseClient<AddressPointDatabase>(dbPath)

			await createAddressPointTable(kdb)

			const insert = kdb.prepare(
				`INSERT INTO address_point (${ADDRESS_POINT_COLUMNS.join(", ")}) VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`
			)

			for (const row of [
				{
					street: "RUA AUGUSTA",
					number: "1001",
					postcode: "01305-100",
					locality: "São Paulo",
					lat: -23.553461,
					lon: -46.655411,
				},
				{
					street: "AVENIDA PAULISTA",
					number: "1578",
					postcode: "01310-200",
					locality: "São Paulo",
					lat: -23.561414,
					lon: -46.655881,
				},
			]) {
				const streetNorm = normalizeStreetForKeyLocale(row.street, streetLocaleForSurface(row.street, brLocale))

				insert.run(
					streetNorm,
					canonicalizeRouteKey(streetNorm),
					normalizeHouseNumberForKey(row.number, brLocale),
					null,
					row.postcode,
					normalizeLocalityForKeyLocale(row.locality, brLocale),
					row.street,
					row.lat,
					row.lon,
					"overture:br_ibge",
					"2026-05-20.0",
					null,
					null
				)
			}

			await createStreetScopeIndex(kdb, brLocale, { country: "BR" })
		}

		using lookup = new AddressPointSqliteLookup(dbPath, { streetLocale: brLocale })

		expect(
			lookup.find({
				street: "Rua Augusta",
				number: "1001",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.553461, lon: -46.655411, streetMatch: "written" })

		expect(
			lookup.find({
				street: "R. Augusta",
				number: "1001",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.553461, lon: -46.655411, streetMatch: "canonical-alias" })

		expect(
			lookup.find({
				street: "Av. Paulista",
				number: "1578",
				postcode: "01310-200",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.561414, lon: -46.655881, streetMatch: "canonical-alias" })
	})
})
