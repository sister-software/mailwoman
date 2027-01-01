// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeEach, describe, expect, it } from "vitest"

import {
	createGeonamesFeaturesAdapter,
	GEONAMES_FEATURES_ADAPTER_ID,
	GEONAMES_FEATURES_PER_CELL,
	GEONAMES_FEATURES_WITH_COUNTRY_DIVISOR,
} from "#sdk/adapters/geonames/features/adapter"
import type { CanonicalRow } from "#types"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

let scratch: PathBuilder

beforeEach(async () => {
	scratch = fixtures.use(await temporaryDirectory("mailwoman-geonames-features-")).path
})

/**
 * A 19-column GeoNames main-table row with only the columns the adapter reads filled.
 */
function gnRow(
	id: string,
	name: string,
	featureClass: string,
	featureCode: string,
	country: string,
	admin1 = "",
	population = ""
) {
	const cols = new Array(19).fill("")
	cols[0] = id
	cols[1] = name
	cols[2] = name
	cols[6] = featureClass
	cols[7] = featureCode
	cols[8] = country
	cols[10] = admin1
	cols[14] = population

	return cols.join("\t")
}

async function run(rows: string[], extraAdmin1: string[] = [], extraCountries: string[] = []): Promise<CanonicalRow[]> {
	const input = scratch("allCountries.txt")

	await writeLocalTextFile(rows, input)
	await writeLocalTextFile(["US.CA\tCalifornia\tCalifornia\t5332921", ...extraAdmin1], scratch("admin1CodesASCII.txt"))

	await writeLocalTextFile(
		[
			"# ISO\tISO3\tnum\tfips\tCountry\trest",
			"US\tUSA\t840\tUS\tUnited States\t",
			"MP\tMNP\t580\tCQ\tNorthern Mariana Islands\t",
			...extraCountries,
		],
		scratch("countryInfo.txt")
	)

	return Array.fromAsync(createGeonamesFeaturesAdapter().rows({ inputPath: input }))
}

describe("geonames-features adapter", () => {
	it("labels a physical feature's name as venue, bare and with its region", async () => {
		const rows = await run([
			gnRow("2113272", "Mariana Trench", "U", "TRNU", "MP"),
			gnRow("5383604", "Lake Tahoe", "H", "LK", "US", "CA"),
		])

		expect(rows.filter((row) => !row.source_id.endsWith("-vc")).map((row) => row.raw)).toEqual([
			"Mariana Trench",
			"Lake Tahoe",
			"Lake Tahoe, California",
		])

		const trench = rows.find((row) => row.raw === "Mariana Trench")

		expect(trench?.components).toEqual({ venue: "Mariana Trench" })
		expect(trench?.source_id).toBe(`${GEONAMES_FEATURES_ADAPTER_ID}-2113272-v`)
		expect(trench?.country).toBe("MP")
	})

	it("renders one feature in the divisor with its country, the same features every run", async () => {
		const lakes = Array.from({ length: 400 }, (_, i) => gnRow(String(7_000_000 + i), `Lake ${i}`, "H", `LK${i}`, "US"))
		const first = await run(lakes)
		const withCountry = first.filter((row) => row.source_id.endsWith("-vc"))

		expect(first.filter((row) => row.source_id.endsWith("-v"))).toHaveLength(400)
		expect(withCountry.length).toBeGreaterThan(400 / GEONAMES_FEATURES_WITH_COUNTRY_DIVISOR / 2)
		expect(withCountry.length).toBeLessThan((400 / GEONAMES_FEATURES_WITH_COUNTRY_DIVISOR) * 2)
		expect(withCountry[0]?.components).toEqual({ venue: withCountry[0]!.raw.split(",")[0], country: "United States" })
		expect((await run(lakes)).map((row) => row.source_id)).toEqual(first.map((row) => row.source_id))
	})

	it("reads a directory of country dumps as it reads one dump", async () => {
		await writeLocalTextFile([gnRow("2113272", "Mariana Trench", "U", "TRNU", "MP")], scratch("MP.txt"))
		await writeLocalTextFile([gnRow("5383604", "Lake Tahoe", "H", "LK", "US", "CA")], scratch("US.txt"))
		await writeLocalTextFile(["US.CA\tCalifornia\tCalifornia\t5332921"], scratch("admin1CodesASCII.txt"))

		const rows = await Array.fromAsync(createGeonamesFeaturesAdapter().rows({ inputPath: scratch }))

		expect(rows.filter((row) => !row.raw.includes(",")).map((row) => row.raw)).toEqual(["Mariana Trench", "Lake Tahoe"])
	})

	it("reads only the physical classes and configured transit codes, leaving populated places, admin areas, and non-transit spots out", async () => {
		const rows = await run([
			gnRow("1", "Springfield", "P", "PPL", "US"),
			gnRow("2", "Clark County", "A", "ADM2", "US"),
			gnRow("3", "Grand Hotel", "S", "HTL", "US"),
			gnRow("4", "Central High School", "S", "SCH", "US"),
		])

		expect(rows).toEqual([])
	})

	it("emits class S transit codes and class L ports as venue rows with geonames-features source IDs", async () => {
		const rows = await run([
			gnRow("5391959", "San Francisco International Airport", "S", "AIRP", "US", "CA"),
			gnRow("5391960", "Union Station", "S", "RSTN", "US", "CA"),
			gnRow("5391961", "Embarcadero Station", "S", "MTRO", "US", "CA"),
			gnRow("5391962", "Salesforce Transit Center", "S", "BUSTN", "US", "CA"),
			gnRow("5391963", "Sausalito Ferry Terminal", "S", "FY", "US", "CA"),
			gnRow("5391964", "Port of Oakland", "L", "PRT", "US", "CA"),
			gnRow("5391965", "Palace Hotel", "S", "HTL", "US", "CA"),
		])

		const bare = rows.filter((row) => row.source_id.endsWith("-v"))

		expect(bare.map((row) => row.raw)).toEqual([
			"San Francisco International Airport",
			"Union Station",
			"Embarcadero Station",
			"Salesforce Transit Center",
			"Sausalito Ferry Terminal",
			"Port of Oakland",
		])

		expect(bare.every((row) => row.components.venue === row.raw)).toBe(true)
		expect(bare[0]?.source_id).toBe(`${GEONAMES_FEATURES_ADAPTER_ID}-5391959-v`)
	})

	it("keeps at most the cap of features per country and feature code, choosing the same ones every run", async () => {
		const streams = Array.from({ length: GEONAMES_FEATURES_PER_CELL + 10 }, (_, i) =>
			gnRow(String(9_000_000 + i), `Creek ${i}`, "H", "STM", "US")
		)

		const lake = gnRow("8000000", "Lake One", "H", "LK", "US")

		const first = await run([...streams, lake])
		const bare = (rows: CanonicalRow[]) => rows.filter((row) => !row.raw.includes(","))

		expect(bare(first).filter((row) => row.raw.startsWith("Creek"))).toHaveLength(GEONAMES_FEATURES_PER_CELL)
		expect(bare(first).some((row) => row.raw === "Lake One")).toBe(true)

		const second = await run([...streams, lake])

		expect(second.map((row) => row.source_id)).toEqual(first.map((row) => row.source_id))
	})

	it("suppresses vr region rows for homonymous dual-role cities while keeping non-dual-role regions (#3504)", async () => {
		const rows = await run(
			[
				// Dual-role admin1 seats in the dump (`Dubai`, `Sharjah`, `Muscat`, `Tirana`, `Madrid`, `Shanghai`).
				gnRow("292223", "Dubai", "P", "PPLA", "AE", "03", "3790000"),
				gnRow("292672", "Sharjah", "P", "PPLA", "AE", "06", "1800000"),
				gnRow("287286", "Muscat", "P", "PPLC", "OM", "06", "797000"),
				gnRow("3183875", "Tirana", "P", "PPLC", "AL", "50", "418495"),
				gnRow("3117735", "Madrid", "P", "PPLC", "ES", "29", "3255944"),
				gnRow("1796236", "Shanghai", "P", "PPLA", "CN", "23", "24874500"),
				// Non-dual-role US state whose name happens to appear in capitals-v1 (`Washington` DC vs Washington State).
				gnRow("5809844", "Seattle", "P", "PPL", "US", "WA", "780995"),
				gnRow("5805687", "Olympia", "P", "PPLA", "US", "WA", "55605"),
				// Physical & transit features in those regions.
				gnRow("6300984", "Dubai International Airport", "S", "AIRP", "AE", "03"),
				gnRow("6300989", "Sharjah International Airport", "S", "AIRP", "AE", "06"),
				gnRow("6300990", "Mutrah Corniche Park", "L", "PRK", "OM", "06"),
				gnRow("6300991", "Grand Park of Tirana", "L", "PRK", "AL", "50"),
				gnRow("6300992", "Retiro Park", "L", "PRK", "ES", "29"),
				gnRow("6300993", "Pudong International Airport", "S", "AIRP", "CN", "23"),
				gnRow("5808079", "Mount Rainier", "T", "MT", "US", "WA"),
			],
			[
				"AE.03\tDubai\tDubai\t292224",
				"AE.06\tSharjah\tSharjah\t292673",
				"OM.06\tMuscat\tMuscat\t411740",
				"AL.50\tTirana\tTirana\t3344951",
				"ES.29\tMadrid\tMadrid\t3117732",
				"CN.23\tShanghai\tShanghai\t1796231",
				"US.WA\tWashington\tWashington\t5815135",
			],
			[
				"AE\tARE\t784\tAE\tUnited Arab Emirates\t",
				"OM\tOMN\t512\tMU\tOman\t",
				"AL\tALB\t008\tAL\tAlbania\t",
				"ES\tESP\t724\tSP\tSpain\t",
				"CN\tCHN\t156\tCH\tChina\t",
			]
		)

		const vrRows = rows.filter((row) => row.source_id.endsWith("-vr"))

		// Homonymous city-regions must never be emitted as `region` in `vr` rows.
		for (const forbidden of ["Dubai", "Sharjah", "Muscat", "Tirana", "Madrid", "Shanghai"]) {
			expect(
				vrRows.some((row) => row.components.region === forbidden),
				forbidden
			).toBe(false)
		}

		// Bare venue rows remain emitted for those features.
		expect(rows.some((row) => row.raw === "Dubai International Airport")).toBe(true)
		expect(rows.some((row) => row.raw === "Retiro Park")).toBe(true)

		// Washington State isn't a dual-role city-region, so its `vr` row stays.
		expect(vrRows.some((row) => row.raw === "Mount Rainier, Washington")).toBe(true)
	})
})
