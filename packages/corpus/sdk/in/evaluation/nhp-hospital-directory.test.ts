// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import {
	type CandidateDatabase,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { NameKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { createUnifiedSchema } from "@mailwoman/resolver-wof-sqlite/schema/unified"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { EvaluationAddressRecord } from "#sdk/evaluation/source"
import { inNHPHospitalDirectorySource } from "#sdk/in/evaluation/nhp-hospital-directory"

async function writeReferenceDatabases(dataRoot: ReturnType<Awaited<ReturnType<typeof temporaryDirectory>>["path"]>) {
	const wofDir = dataRoot("db", "wof")

	await makeDirectories(wofDir)

	{
		using db = new DatabaseClient<CandidateDatabase>(wofDir("candidate.db"))

		await createCandidateStagingTables(db)
		await createCandidateTable(db)

		await db.insertInto("country_codes").values({ id: 1, code: "IN" }).execute()
		await db.insertInto("placetype_codes").values({ id: 1, placetype: "locality" }).execute()

		const cities = [
			{ spr_id: 1, name: "Bengaluru", name_key: "bengaluru" as NameKey, lat: 12.9716, lon: 77.5946, pop: 8_443_675 },
			{ spr_id: 2, name: "Gurugram", name_key: "gurugram" as NameKey, lat: 28.4595, lon: 77.0266, pop: 876_824 },
			{ spr_id: 3, name: "Aurangabad", name_key: "aurangabad" as NameKey, lat: 19.8762, lon: 75.3433, pop: 1_175_116 },
			{ spr_id: 4, name: "Aurangabad", name_key: "aurangabad" as NameKey, lat: 24.752, lon: 84.3742, pop: 102_244 },
			{ spr_id: 5, name: "Bhubaneswar", name_key: "bhubaneswar" as NameKey, lat: 20.2961, lon: 85.8245, pop: 837_737 },
		]

		for (const city of cities) {
			await db
				.insertInto("candidate")
				.values({
					name_key: city.name_key,
					country_id: 1,
					region_id: 0,
					placetype_id: 1,
					neg_rank: -Math.log10(city.pop + 1),
					spr_id: city.spr_id,
					name: city.name,
					latitude: city.lat,
					longitude: city.lon,
					min_lat: city.lat,
					min_lon: city.lon,
					max_lat: city.lat,
					max_lon: city.lon,
					population: city.pop,
					is_primary: 1,
					importance: null,
					name_role: null,
					name_script: "Latn",
					name_kind: "preferred",
					name_attestation: "designated",
				})
				.execute()
		}
	}

	{
		using db = new DatabaseClient<WOFDatabase>(wofDir("postalcode-in-indiapost.db"))

		await createUnifiedSchema(db)

		const pins = [
			{ id: 1, name: "560092", lat: 13.0521, lon: 77.5991 },
			{ id: 2, name: "122001", lat: 28.46, lon: 77.03 },
			{ id: 3, name: "431001", lat: 19.876, lon: 75.343 },
			{ id: 4, name: "824101", lat: 24.75, lon: 84.37 },
			{ id: 5, name: "751001", lat: 20.27, lon: 85.84 },
		]

		for (const pin of pins) {
			await db
				.insertInto("spr")
				.values({
					id: pin.id,
					parent_id: -1,
					name: pin.name,
					placetype: "postalcode",
					country: "IN",
					latitude: pin.lat,
					longitude: pin.lon,
					min_latitude: pin.lat,
					min_longitude: pin.lon,
					max_latitude: pin.lat,
					max_longitude: pin.lon,
					is_current: 1,
					is_deprecated: 0,
					is_ceased: 0,
					is_superseded: 0,
					is_superseding: 0,
					lastmodified: 0,
				})
				.execute()
		}
	}
}

async function readFixtureCSV(csvBody: string): Promise<{
	records: EvaluationAddressRecord[]
	refused: Record<string, number>
}> {
	await using tmp = await temporaryDirectory("nhp-hospital-directory-")

	const dataRoot = tmp.path("data-root")
	const sourceDir = tmp.path("source")

	await writeReferenceDatabases(dataRoot)
	await makeDirectories(sourceDir)

	await writeLocalJSONFile(
		{
			downloaded_at: "2026-12-18T00:00:00Z",
			filename: "hospital_directory.csv",
			sha256: "0".repeat(64),
			url: "https://www.data.gov.in/catalog/hospital-directory-national-health-portal",
		},
		sourceDir("MANIFEST.json")
	)

	await writeLocalTextFile(csvBody, sourceDir("hospital_directory.csv"))

	vi.stubEnv("MAILWOMAN_DATA_ROOT", dataRoot.toString())

	const read = await inNHPHospitalDirectorySource.read(sourceDir)
	const records: EvaluationAddressRecord[] = []

	for await (const record of read.records) {
		records.push(record)
	}

	return { records, refused: read.refused }
}

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("inNHPHospitalDirectorySource", () => {
	it("segments urban hospital records, normalizes state names and district aliases, and refuses bad rows", async () => {
		const csv = [
			"Sr_No,Location_Coordinates,Address_Original_First_Line,State,District,Town,Pincode",
			'101,"13.0525, 77.5990","32/1, 2nd Main Road, Jayanagar",Karnataka,Bengaluru Urban,0,560092',
			'102,,"Plot No. 14, Sohna Road",Haryana,Gurgaon,0,122001',
			'103,"24.752, 84.374",Station Road,Bihar,Aurangabad,,824101',
			'104,"19.876, 75.343",Station Road,Bihar,Aurangabad,,824101',
			'105,,"12, MG Road",KA,Bengaluru Urban,,569999',
			'106,,"12, MG Road",Karnataka,Kodagu,,560092',
			'107,,"5, Janpath Road",Orissa,Khordha,0,751001',
			'108,,"12, MG Road",North Twenty Four Parganas,Bengaluru Urban,0,560092',
		].join("\n")

		const { records, refused } = await readFixtureCSV(csv)

		expect(records).toEqual([
			{
				id: "101",
				stratum: "Karnataka",
				components: {
					house_number: "32/1",
					street: "2nd Main Road",
					dependent_locality: "Jayanagar",
					locality: "Bengaluru",
					region: "Karnataka",
					postcode: "560092",
				},
			},
			{
				id: "102",
				stratum: "Haryana",
				components: {
					house_number: "14",
					street: "Sohna Road",
					locality: "Gurugram",
					region: "Haryana",
					postcode: "122001",
				},
			},
			{
				id: "103",
				stratum: "Bihar",
				components: {
					street: "Station Road",
					locality: "Aurangabad",
					region: "Bihar",
					postcode: "824101",
				},
			},
			{
				id: "107",
				stratum: "Odisha",
				components: {
					house_number: "5",
					street: "Janpath Road",
					locality: "Bhubaneswar",
					region: "Odisha",
					postcode: "751001",
				},
			},
		])

		expect(refused).toEqual({
			"row:coord-far-from-city": 1,
			"row:non-urban-city": 1,
			"row:postcode-unverified": 1,
			"row:region-unknown": 1,
		})
	})
})
