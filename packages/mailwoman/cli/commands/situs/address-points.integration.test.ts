// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `mailwoman situs address-points --oa-csv` on the compiled CLI, against a two-row OpenAddresses run.
 *
 *   The build reads the committed register. It elects `openaddresses:us/hi/honolulu` with no SPDX expression.
 *   Run `yarn compile` before this suite.
 */

import { readLayerManifest } from "@mailwoman/core/layers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { isSealed } from "@mailwoman/sqlite/sealed/db"
import { describe, expect, test, vi } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

vi.setConfig({ testTimeout: 180_000 })

const cliBin = await mailwomanCLIPath()

describe("mailwoman situs address-points --oa-csv", () => {
	test("records the run's publisher and the mixed identifier, counts the run's rows, and seals the database", async () => {
		await using directory = await temporaryDirectory("mw-situs-oa-")
		const csv = directory.path("us__hi__honolulu.csv")
		const out = directory.path("address-points-us-hi")

		await writeLocalTextFile(
			[
				"LON,LAT,NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,ID,HASH",
				"-157.8583,21.3069,1,KING ST,,HONOLULU,,HI,96813,,a1",
				"-157.8590,21.3075,3,KING ST,,HONOLULU,,HI,96813,,a2",
			].join("\n") + "\n",
			csv
		)

		const run = await withCLISpawnLockAsync(() =>
			runFile(
				process.execPath,
				[cliBin, "situs", "address-points", "--state", "HI", "--oa-csv", csv.toString(), "--out", out.toString()],
				{ env: childEnv({ NODE_NO_WARNINGS: "1" }), maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }
			)
		)

		const lookupPath = out("lookup.db")
		const detailPath = out("detail.db")

		expect(run.stdout).toContain("openaddresses:us/hi/honolulu")
		await expect(isSealed(lookupPath)).resolves.toBe(true)
		await expect(isSealed(detailPath)).resolves.toBe(true)

		using db = await openBuiltClient(lookupPath)
		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			license: "LicenseRef-US-Mixed",
			source: "openaddresses",
			sourceVintage: "openaddresses-latest",
			sourceRecords: { "openaddresses:us/hi/honolulu": 2 },
		})

		expect(manifest.attribution).toBe("City & County of Honolulu GIS, Hawaii (openaddresses:us/hi/honolulu)")
		expect(manifest.attribution).not.toContain("Overture")

		using lookup = openAddressLayerLookup(out, "US")

		expect(
			await lookup.find({
				street: "King St",
				number: "1",
				postcode: "96813",
				locality: "Honolulu",
				bbox: null,
			})
		).toMatchObject({
			lat: 21.3069,
			lon: -157.8583,
			source: "openaddresses:us/hi/honolulu",
		})
	})

	test("refuses --state without --oa-csv because the Overture US path is retired", async () => {
		const error = await withCLISpawnLockAsync(() =>
			runFile(process.execPath, [cliBin, "situs", "address-points", "--state", "WI"], {
				env: childEnv({ NODE_NO_WARNINGS: "1" }),
				maxBuffer: 16 * 1024 * 1024,
				timeout: 120_000,
			})
		).then(
			() => null,
			(caught: unknown) => caught as { code?: number; stdout?: string; stderr?: string }
		)

		expect(error).not.toBeNull()
		expect(error?.code).not.toBe(0)

		const output = `${error?.stdout ?? ""}\n${error?.stderr ?? ""}`

		expect(output).toContain("retired")
		expect(output).toContain("mailwoman situs layer")
	})
})
