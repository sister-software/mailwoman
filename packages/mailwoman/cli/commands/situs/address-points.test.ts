// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for per-country Overture `address_levels` projections in `situs address-points`.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { openDuckDB } from "@mailwoman/duckdb"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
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

	test("projects LU, SG, and LI single-level arrays with level 1 as locality", async () => {
		expect(await projectInDuckDB("LU", [{ id: "1", levels: ["Esch-sur-Alzette"] }])).toEqual([
			{ id: "1", locality: "Esch-sur-Alzette", admin_code: null },
		])

		expect(await projectInDuckDB("SG", [{ id: "1", levels: ["Singapore"] }])).toEqual([
			{ id: "1", locality: "Singapore", admin_code: null },
		])

		expect(await projectInDuckDB("LI", [{ id: "1", levels: ["Schaan"] }])).toEqual([
			{ id: "1", locality: "Schaan", admin_code: null },
		])
	})

	test("projects LV [municipality_or_city, town_or_parish, village] using the finest populated level", async () => {
		const rows = await projectInDuckDB("LV", [
			{ id: "1", levels: ["Liepāja", null, null] },
			{ id: "2", levels: ["Dienvidkurzemes nov.", "Grobiņa", null] },
			{ id: "3", levels: ["Dienvidkurzemes nov.", "Medzes pag.", "Kapsēde"] },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Liepāja", admin_code: null },
			{ id: "2", locality: "Grobiņa", admin_code: null },
			{ id: "3", locality: "Kapsēde", admin_code: null },
		])
	})

	test("projects SI [region, municipality, settlement] with settlement at level 3 and level 2 fallback", async () => {
		const rows = await projectInDuckDB("SI", [
			{ id: "1", levels: ["Osrednjeslovenska", "Ljubljana", "Ljubljana"], postalCity: "Ljubljana" },
			{ id: "2", levels: ["Obalno-kraška", "Koper", "Vanganel"], postalCity: "Koper - Capodistria" },
			{ id: "3", levels: ["Obalno-kraška", "Koper", null], postalCity: "Koper - Capodistria" },
		])

		expect(rows).toEqual([
			{ id: "1", locality: "Ljubljana", admin_code: null },
			{ id: "2", locality: "Vanganel", admin_code: null },
			{ id: "3", locality: "Koper", admin_code: null },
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
		expect(overtureAddressLevelsProjection("lu")).toEqual(overtureAddressLevelsProjection("LU"))
		expect(overtureAddressLevelsProjection("lv")).toEqual(overtureAddressLevelsProjection("LV"))
		expect(overtureAddressLevelsProjection("si")).toEqual(overtureAddressLevelsProjection("SI"))
		expect(overtureAddressLevelsProjection("sg")).toEqual(overtureAddressLevelsProjection("SG"))
		expect(overtureAddressLevelsProjection("li")).toEqual(overtureAddressLevelsProjection("LI"))
	})

	test("throws CommandError for an unregistered country", () => {
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(CommandError)
		expect(() => overtureAddressLevelsProjection("DE")).toThrow(/No Overture address_levels projection/)
	})
})

describe("surface-routed street indexing parity", () => {
	test("indexes Quebec French streets under the same key openAddressLayerLookup queries under CA en", async () => {
		await using scratch = await temporaryDirectory("situs-ca-surface-")
		const lookupPath = scratch.path("ca", "lookup.db")
		const detailPath = scratch.path("ca", "detail.db")
		const caLocale = streetLocaleForCountry("CA")

		expect(caLocale).toBe("en")

		const rows = [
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
		]

		await buildAddressLayer({
			records: (async function* () {
				for (let index = 0; index < rows.length; index++) {
					const row = rows[index]!
					const streetKey = normalizeStreetForKeyLocale(row.street, streetLocaleForSurface(row.street, caLocale))

					yield {
						source: "overture:OpenAddresses/Le ministère des Ressources naturelles et des Forêts",
						sourceRecordID: `ca-${index}`,
						country: "CA",
						subdivision: null,
						number: normalizeHouseNumberForKey(row.number, caLocale),
						unit: null,
						streetRaw: row.street,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode: row.postcode,
						names: [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: row.locality,
								key: normalizeLocalityForKeyLocale(row.locality, caLocale),
							},
						],
						adminCode: null,
						lat: row.lat,
						lon: row.lon,
						placement: null,
						authority: null,
					}
				}
			})(),
			sources: new Map([
				[
					"overture:OpenAddresses/Le ministère des Ressources naturelles et des Forêts",
					{ license: "CC-BY-4.0", authority: null },
				],
			]),
			manifest: {
				name: "address-points-ca",
				version: "2026-05-20.0",
				tier: LayerTier.BuildLocal,
				license: "CC-BY-4.0",
				attribution: null,
				source: "overture-addresses",
				sourceVintage: "2026-05-20.0",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath,
			detailPath,
		})

		// Without streetLocaleForSurface, "Rue Sainte-Catherine" folds with its hyphen under `en`
		// and misses the `fr`-routed query key produced by openAddressLayerLookup.
		expect(normalizeStreetForKeyLocale("Rue Sainte-Catherine", caLocale)).toBe("rue sainte-catherine")

		expect(
			normalizeStreetForKeyLocale("Rue Sainte-Catherine", streetLocaleForSurface("Rue Sainte-Catherine", caLocale))
		).toBe("rue sainte catherine")

		using lookup = openAddressLayerLookup(lookupPath, "CA")

		expect(
			await lookup.find({
				street: "Rue Ste-Catherine",
				number: "1200",
				postcode: "H3B 1K2",
				locality: "Montréal",
				bbox: null,
			})
		).toMatchObject({ lat: 45.5017, lon: -73.5719 })

		expect(
			await lookup.find({
				street: "Chemin de la Carrière-à-Chaux",
				number: "42",
				postcode: "J9V 1G3",
				locality: "Duhamel-Ouest",
				bbox: null,
			})
		).toMatchObject({ lat: 47.345, lon: -79.412 })
	})

	test("indexes Brazilian Portuguese streets under BR pt and resolves abbreviated queries via canonical aliases", async () => {
		await using scratch = await temporaryDirectory("situs-br-surface-")
		const lookupPath = scratch.path("br", "lookup.db")
		const detailPath = scratch.path("br", "detail.db")
		const brLocale = streetLocaleForCountry("BR")

		expect(brLocale).toBe("pt")

		const rows = [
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
		]

		await buildAddressLayer({
			records: (async function* () {
				for (let index = 0; index < rows.length; index++) {
					const row = rows[index]!
					const streetKey = normalizeStreetForKeyLocale(row.street, streetLocaleForSurface(row.street, brLocale))

					yield {
						source: "overture:br_ibge",
						sourceRecordID: `br-${index}`,
						country: "BR",
						subdivision: null,
						number: normalizeHouseNumberForKey(row.number, brLocale),
						unit: null,
						streetRaw: row.street,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode: row.postcode,
						names: [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: row.locality,
								key: normalizeLocalityForKeyLocale(row.locality, brLocale),
							},
						],
						adminCode: null,
						lat: row.lat,
						lon: row.lon,
						placement: null,
						authority: null,
					}
				}
			})(),
			sources: new Map([["overture:br_ibge", { license: "LicenseRef-BR-IBGE-Open-Data", authority: null }]]),
			manifest: {
				name: "address-points-br",
				version: "2026-05-20.0",
				tier: LayerTier.BuildLocal,
				license: "LicenseRef-BR-IBGE-Open-Data",
				attribution: null,
				source: "overture-addresses",
				sourceVintage: "2026-05-20.0",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath,
			detailPath,
		})

		using lookup = openAddressLayerLookup(lookupPath, "BR")

		expect(
			await lookup.find({
				street: "Rua Augusta",
				number: "1001",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.553461, lon: -46.655411, streetMatch: "written" })

		expect(
			await lookup.find({
				street: "R. Augusta",
				number: "1001",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.553461, lon: -46.655411, streetMatch: "canonical-alias" })

		expect(
			await lookup.find({
				street: "Av. Paulista",
				number: "1578",
				postcode: "01310-200",
				locality: "São Paulo",
				bbox: null,
			})
		).toMatchObject({ lat: -23.561414, lon: -46.655881, streetMatch: "canonical-alias" })
	})

	test("indexes LU, LV, SI, SG, and LI streets under their resolved locales and answers queries", async () => {
		const fixtures = [
			{
				cc: "LU",
				street: "Rue Henri Dunant",
				queryStreet: "Rue Henri Dunant",
				number: "18",
				postcode: "4848",
				locality: "Rodange",
				lat: 49.5469,
				lon: 5.8398,
			},
			{
				cc: "LV",
				street: "Brīvības iela",
				queryStreet: "Brivibas iela",
				number: "94G",
				postcode: "LV-3401",
				locality: "Liepāja",
				lat: 56.5112,
				lon: 21.0136,
			},
			{
				cc: "SI",
				street: "Sulčja ulica",
				queryStreet: "Sulcja ulica",
				number: "29",
				postcode: "1000",
				locality: "Ljubljana",
				lat: 46.0569,
				lon: 14.5058,
			},
			{
				cc: "SG",
				street: "JURONG WEST STREET 65",
				queryStreet: "Jurong West Street 65",
				number: "658A",
				postcode: "641658",
				locality: "Singapore",
				lat: 1.3401,
				lon: 103.7001,
			},
			{
				cc: "LI",
				street: "Eschner Strasse",
				queryStreet: "Eschner Str.",
				number: "27",
				postcode: "9494",
				locality: "Schaan",
				lat: 47.1662,
				lon: 9.5097,
			},
		]

		await using scratch = await temporaryDirectory("situs-eu-sg-surface-")

		for (const row of fixtures) {
			const lookupPath = scratch.path(row.cc.toLowerCase(), "lookup.db")
			const detailPath = scratch.path(row.cc.toLowerCase(), "detail.db")
			const locale = streetLocaleForCountry(row.cc)
			const streetKey = normalizeStreetForKeyLocale(row.street, streetLocaleForSurface(row.street, locale))

			await buildAddressLayer({
				records: (async function* () {
					yield {
						source: `overture:test-${row.cc.toLowerCase()}`,
						sourceRecordID: `${row.cc.toLowerCase()}-1`,
						country: row.cc,
						subdivision: null,
						number: normalizeHouseNumberForKey(row.number, locale),
						unit: null,
						streetRaw: row.street,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode: row.postcode,
						names: [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: row.locality,
								key: normalizeLocalityForKeyLocale(row.locality, locale),
							},
						],
						adminCode: null,
						lat: row.lat,
						lon: row.lon,
						placement: null,
						authority: null,
					}
				})(),
				sources: new Map([[`overture:test-${row.cc.toLowerCase()}`, { license: "CC-BY-4.0", authority: null }]]),
				manifest: {
					name: `address-points-${row.cc.toLowerCase()}`,
					version: "2026-06-17.0",
					tier: LayerTier.BuildLocal,
					license: "CC-BY-4.0",
					attribution: null,
					source: "overture-addresses",
					sourceVintage: "2026-06-17.0",
					buildCmd: "vitest",
					buildSHA: "0000000",
					freshnessPolicy: LayerFreshnessPolicy.Sealed,
					createdAt: "2026-12-21T00:00:00Z",
				},
				lookupPath,
				detailPath,
			})

			using lookup = openAddressLayerLookup(lookupPath, row.cc)

			expect(
				await lookup.find({
					street: row.queryStreet,
					number: row.number,
					postcode: row.postcode,
					locality: row.locality,
					bbox: null,
				}),
				row.cc
			).toMatchObject({ lat: row.lat, lon: row.lon })
		}
	})
})
