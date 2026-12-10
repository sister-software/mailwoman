// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { runFileSync } from "@mailwoman/core/scripting/process"
import { childEnv } from "@mailwoman/core/scripting/utils"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import {
	type AddressDetailDatabase,
	createAddressDetailTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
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
})
