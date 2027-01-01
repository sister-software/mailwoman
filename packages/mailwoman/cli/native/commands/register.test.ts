// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import {
	type AddressDetailDatabase,
	type AddressDetailTable,
	createAddressDetailTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { run } from "#cli/native/commands/register"
import { CLIUsageError } from "#cli/native/spec"
import type { AddressRegisterAuditReport } from "#register/audit"
import type { RegisterDiffFeatureCollection } from "#register/diff"

async function writeFixtureDB(path: string, rows: readonly AddressDetailTable[]): Promise<void> {
	using db = new DatabaseClient<AddressDetailDatabase>(path)

	await createAddressDetailTable(db)

	if (rows.length) {
		await db
			.insertInto("address")
			.values([...rows])
			.execute()
	}
}

describe("mailwoman register validate", () => {
	let stdout: string[]

	beforeEach(() => {
		stdout = []

		vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
			stdout.push(String(chunk))

			return true
		})
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it("emits JSON report to stdout and writes HTML + Google Content Partners diff feed to files", async () => {
		await using dir = await temporaryDirectory("register-cli-")
		await makeDirectories(dir.path("v1"))
		await makeDirectories(dir.path("v2"))

		const prevPath = dir.path("v1", "detail.db").toString()
		const currPath = dir.path("v2", "detail.db").toString()

		const rowA: AddressDetailTable = {
			address_id: 1,
			source_id: 1,
			source_record_id: "kr-1",
			country: "KR",
			number: "110",
			unit: null,
			street_raw: "세종대로",
			postcode: "04524",
			names: stringifyJSON([{ level: "locality", form: "written", value: "서울특별시" }]),
			admin_code: "11140",
			lat: 37.5665,
			lon: 126.978,
			placement: "entrance",
			authority: "MOIS",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		const rowB: AddressDetailTable = {
			address_id: 2,
			source_id: 1,
			source_record_id: "kr-2",
			country: "KR",
			number: "1",
			unit: null,
			street_raw: "을지로",
			postcode: "04533",
			names: stringifyJSON([{ level: "locality", form: "written", value: "서울특별시" }]),
			admin_code: "11140",
			lat: 37.5658,
			lon: 126.9822,
			placement: "rooftop",
			authority: "MOIS",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		await writeFixtureDB(prevPath, [rowA])
		await writeFixtureDB(currPath, [rowA, rowB])

		const codeJSON = await run(["validate", "--detail", currPath, "--format", "json"])

		expect(codeJSON).toBe(0)
		const parsed = parseJSONStrict<AddressRegisterAuditReport>(stdout.join(""))

		expect(parsed.summary.pass).toBe(true)
		expect(parsed.completeness.totalRecords).toBe(2)

		stdout = []
		const htmlOut = dir.path("report.html").toString()
		const diffOut = dir.path("diff.geojson").toString()

		const codeHTML = await run([
			"validate",
			"--detail",
			currPath,
			"--format",
			"html",
			"--out",
			htmlOut,
			"--diff-against",
			prevPath,
			"--diff-out",
			diffOut,
			"--profile",
			"google-content-partners",
		])

		expect(codeHTML).toBe(0)
		expect(stdout.join("")).toBe("")

		const html = await readLocalTextFile(htmlOut)

		expect(html).toContain("ISO 19160-3 Address Register Quality Report")
		expect(html).toContain("PASS")

		const diffFeed = await readLocalJSONFile<RegisterDiffFeatureCollection>(diffOut)

		expect(diffFeed.type).toBe("FeatureCollection")
		expect(diffFeed.profile).toBe("google-content-partners")
		expect(diffFeed.features).toHaveLength(1)

		expect(diffFeed.features[0]?.properties).toMatchObject({
			operation: "ADD",
			source_record_id: "kr-2",
			country: "KR",
			street: "을지로",
			house_number: "1",
			postcode: "04533",
			locality: "서울특별시",
			placement: "rooftop",
		})
	})

	it("returns exit code 1 under --strict when error-severity issues exist and refuses invalid flag combinations", async () => {
		await using dir = await temporaryDirectory("register-cli-strict-")
		const badPath = dir.path("detail.db").toString()

		await writeFixtureDB(badPath, [
			{
				address_id: 1,
				source_id: 1,
				source_record_id: "bad-1",
				country: "US",
				number: "1",
				unit: null,
				street_raw: "Null Island Rd",
				postcode: "00000",
				names: stringifyJSON([{ level: "locality", form: "written", value: "Nowhere" }]),
				admin_code: null,
				lat: 0,
				lon: 0,
				placement: null,
				authority: null,
				status: null,
				superseded_by: null,
			},
		])

		await expect(run(["validate", "--detail", badPath, "--strict"])).resolves.toBe(1)

		await expect(run(["validate", "--detail", badPath, "--diff-out", dir.path("d.json").toString()])).rejects.toThrow(
			CLIUsageError
		)

		await expect(run(["validate"])).rejects.toThrow(CLIUsageError)

		await expect(run(["validate", "--detail", badPath, "--csv", dir.path("x.csv").toString()])).rejects.toThrow(
			CLIUsageError
		)

		await expect(run(["validate", "--detail", badPath, "--country", "US"])).rejects.toThrow(CLIUsageError)
		await expect(run(["validate", "--detail", badPath, "--license", "CC0-1.0"])).rejects.toThrow(CLIUsageError)
	})

	it("audits raw CSV files directly in one step and respects --license and --strict", async () => {
		await using dir = await temporaryDirectory("register-cli-csv-")
		const csvPath = dir.path("addressbase.csv").toString()

		await writeLocalTextFile(
			[
				"BUILDING_NUMBER,STREET_NAME,SUB_BUILDING,TOWN_NAME,POSTCODE,LATITUDE,LONGITUDE,UPRN",
				"10,Downing Street,,London,SW1A 2AA,51.5034,-0.1276,100023336956",
			].join("\n") + "\n",
			csvPath
		)

		const okCode = await run(["validate", "--csv", csvPath, "--license", "CC0-1.0", "--strict"])

		expect(okCode).toBe(0)
		const report = parseJSONStrict<AddressRegisterAuditReport>(stdout.join(""))

		expect(report.summary.pass).toBe(true)
		expect(report.completeness.totalRecords).toBe(1)
		expect(report.provenance.detailDBPath).toBe(csvPath)
		expect(report.provenance.manifest?.license).toBe("CC0-1.0")

		stdout = []

		const refusedCode = await run([
			"validate",
			"--csv",
			csvPath,
			"--license",
			"ODbL-1.0",
			"--policy",
			"no-share-alike",
			"--strict",
		])

		expect(refusedCode).toBe(1)
		const refusedReport = parseJSONStrict<AddressRegisterAuditReport>(stdout.join(""))

		expect(refusedReport.summary.pass).toBe(false)
		expect(refusedReport.provenance.obligationFindings).toHaveLength(1)
	})
})
