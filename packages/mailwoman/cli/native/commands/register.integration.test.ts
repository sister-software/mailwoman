// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { runFileSync, spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import {
	type AddressDetailDatabase,
	createAddressDetailTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"
import type { AddressRegisterAuditReport } from "#register/audit"
import type { RegisterDiffFeatureCollection } from "#register/diff"

const cliBin = await mailwomanCLIPath()

describe.skipIf(!(await pathExists(cliBin)))("mailwoman register validate CLI", () => {
	test("runs end to end through the compiled binary and emits audit JSON plus diff GeoJSON", async () => {
		await using dir = await temporaryDirectory("mw-register-cli-")
		const prevDB = dir.path("prev.db").toString()
		const currDB = dir.path("curr.db").toString()
		const diffOut = dir.path("diff.geojson").toString()

		{
			using db = new DatabaseClient<AddressDetailDatabase>(prevDB)

			await createAddressDetailTable(db)

			await db
				.insertInto("address")
				.values([
					{
						address_id: 1,
						source_id: 1,
						source_record_id: "r1",
						country: "US",
						number: "1600",
						unit: null,
						street_raw: "Pennsylvania Ave NW",
						postcode: "20500",
						names: stringifyJSON([{ level: "locality", form: "written", value: "Washington" }]),
						admin_code: "11001",
						lat: 38.8977,
						lon: -77.0365,
						placement: "rooftop",
						authority: "NAD",
						status: "current",
						superseded_by: null,
					},
				])
				.execute()
		}

		{
			using db = new DatabaseClient<AddressDetailDatabase>(currDB)

			await createAddressDetailTable(db)

			await db
				.insertInto("address")
				.values([
					{
						address_id: 1,
						source_id: 1,
						source_record_id: "r1",
						country: "US",
						number: "1600",
						unit: null,
						street_raw: "Pennsylvania Ave NW",
						postcode: "20500",
						names: stringifyJSON([{ level: "locality", form: "written", value: "Washington" }]),
						admin_code: "11001",
						lat: 38.8977,
						lon: -77.0365,
						placement: "entrance",
						authority: "NAD",
						status: "current",
						superseded_by: null,
					},
				])
				.execute()
		}

		const stdout = runFileSync(
			"node",
			[
				cliBin,
				"register",
				"validate",
				"--detail",
				currDB,
				"--format",
				"json",
				"--diff-against",
				prevDB,
				"--diff-out",
				diffOut,
				"--profile",
				"google-content-partners",
			],
			{
				env: childEnv({ NODE_NO_WARNINGS: "1" }),
			}
		)

		const report = parseJSONStrict<AddressRegisterAuditReport>(stdout)

		expect(report.summary.standard).toBe("ISO 19160-3")
		expect(report.summary.pass).toBe(true)
		expect(report.completeness.totalRecords).toBe(1)

		const feed = await readLocalJSONFile<RegisterDiffFeatureCollection>(diffOut)

		expect(feed.type).toBe("FeatureCollection")
		expect(feed.features).toHaveLength(1)

		expect(feed.features[0]?.properties).toMatchObject({
			operation: "UPDATE",
			source_record_id: "r1",
			street: "Pennsylvania Ave NW",
			house_number: "1600",
			placement: "entrance",
		})
	})

	test("audits clean and dirty raw CSV files end to end with --csv, --strict, and HTML output", async () => {
		await using dir = await temporaryDirectory("mw-register-csv-cli-")
		const cleanCSV = dir.path("clean.csv").toString()
		const dirtyCSV = dir.path("dirty.csv").toString()
		const cleanHTML = dir.path("clean.html").toString()
		const dirtyJSON = dir.path("dirty.json").toString()
		const dirtyHTML = dir.path("dirty.html").toString()

		await writeLocalTextFile(
			[
				"NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,LON,LAT,ID",
				"100,Main Street,,Madison,Dane,WI,53703,-89.4012,43.0731,oa-1",
				"102,Main Street,,Madison,Dane,WI,53703,-89.4015,43.0732,oa-2",
			].join("\n") + "\n",
			cleanCSV
		)

		const cleanStdout = runFileSync(
			"node",
			[cliBin, "register", "validate", "--csv", cleanCSV, "--country", "US", "--strict"],
			{ env: childEnv({ NODE_NO_WARNINGS: "1" }) }
		)

		const cleanReport = parseJSONStrict<AddressRegisterAuditReport>(cleanStdout)

		expect(cleanReport.summary.pass).toBe(true)
		expect(cleanReport.completeness.totalRecords).toBe(2)

		runFileSync(
			"node",
			[cliBin, "register", "validate", "--csv", cleanCSV, "--country", "US", "--format", "html", "--out", cleanHTML],
			{ env: childEnv({ NODE_NO_WARNINGS: "1" }) }
		)

		const renderedCleanHTML = await readLocalTextFile(cleanHTML)

		expect(renderedCleanHTML).toContain("ISO 19160-3 Address Register Quality Report")
		expect(renderedCleanHTML).toContain("PASS")

		await writeLocalTextFile(
			[
				"NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,LON,LAT,ID",
				"1,Clean St,,Madison,Dane,WI,53703,-89.4012,43.0731,d-1",
				"10,Missing Coord St,,Madison,Dane,WI,53703,,,d-2",
				"11,Missing Coord St,,Madison,Dane,WI,53703,,,d-3",
				"12,Missing Coord St,,Madison,Dane,WI,53703,,,d-4",
				"13,Missing Coord St,,Madison,Dane,WI,53703,N/A,N/A,d-5",
				"14,Missing Coord St,,Madison,Dane,WI,53703,bad,43.0,d-6",
				"15,Missing Coord St,,Madison,Dane,WI,53703,-89.4,bad,d-7",
				"20,Null Island Rd,,Madison,Dane,WI,53703,0,0,d-8",
				"21,,,Madison,Dane,WI,53703,-89.402,43.074,d-9",
				",Missing Number Rd,,Madison,Dane,WI,53703,-89.403,43.075,d-10",
			].join("\n") + "\n",
			dirtyCSV
		)

		const dirtyResult = spawnProcessSync(
			"node",
			[
				cliBin,
				"register",
				"validate",
				"--csv",
				dirtyCSV,
				"--country",
				"US",
				"--format",
				"json",
				"--out",
				dirtyJSON,
				"--strict",
			],
			{ env: childEnv({ NODE_NO_WARNINGS: "1" }) }
		)

		expect(dirtyResult.status).toBe(1)

		const dirtyReport = await readLocalJSONFile<AddressRegisterAuditReport>(dirtyJSON)

		expect(dirtyReport.summary.pass).toBe(false)
		expect(dirtyReport.completeness.totalRecords).toBe(10)
		expect(dirtyReport.coordinates.nonFinite).toBe(6)
		expect(dirtyReport.coordinates.nullIsland).toBe(1)
		expect(dirtyReport.completeness.missingStreetRaw).toBe(1)
		expect(dirtyReport.completeness.missingNumber).toBe(1)
		expect(dirtyReport.duplicates.stackedPointsCount).toBe(0)

		const dirtyHTMLResult = spawnProcessSync(
			"node",
			[
				cliBin,
				"register",
				"validate",
				"--csv",
				dirtyCSV,
				"--country",
				"US",
				"--format",
				"html",
				"--out",
				dirtyHTML,
				"--strict",
			],
			{ env: childEnv({ NODE_NO_WARNINGS: "1" }) }
		)

		expect(dirtyHTMLResult.status).toBe(1)

		const renderedDirtyHTML = await readLocalTextFile(dirtyHTML)

		expect(renderedDirtyHTML).toContain("ISO 19160-3 Address Register Quality Report")
		expect(renderedDirtyHTML).toContain("FAIL")
	})
})
