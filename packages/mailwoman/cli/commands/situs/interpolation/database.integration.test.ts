// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file End-to-end tests for `mailwoman situs interpolation-database` live county-coverage enforcement.
 *
 *   Run `yarn compile` before this suite.
 */

import { stripANSI } from "@mailwoman/core/strings/terminal"
import { openDuckDB } from "@mailwoman/duckdb"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import type { StreetSegmentDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import type { PathBuilder } from "path-ts"
import { describe, expect, test, vi } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

vi.setConfig({ testTimeout: 180_000 })

const cliBin = await mailwomanCLIPath()

/**
 * Writes a minimal TIGER EDGES shapefile using DuckDB spatial's GDAL writer.
 */
async function writeEdgesShapefile(
	edgesDir: PathBuilder,
	countyFIPS: string,
	streetName: string,
	postcode: string
): Promise<void> {
	const shpPath = edgesDir(`tl_2023_${countyFIPS}_edges.shp`).toString()

	using db = await openDuckDB({ threads: 1 })

	await db.run("INSTALL spatial; LOAD spatial;")

	const escapedName = streetName.replaceAll("'", "''")

	await db.run(`
		COPY (
			SELECT
				'${escapedName}' AS FULLNAME,
				'S1400' AS MTFCC,
				'1' AS LFROMADD,
				'99' AS LTOADD,
				'2' AS RFROMADD,
				'100' AS RTOADD,
				'${postcode}' AS ZIPL,
				'${postcode}' AS ZIPR,
				ST_GeomFromText('LINESTRING(-72.5754 44.2601, -72.5744 44.2601)') AS geom
		) TO '${shpPath.replaceAll("'", "''")}'
		WITH (FORMAT GDAL, DRIVER 'ESRI Shapefile')
	`)
}

async function removeShapefile(edgesDir: PathBuilder, countyFIPS: string): Promise<void> {
	for (const ext of ["shp", "dbf", "shx", "prj"]) {
		await removePathIfPresent(edgesDir(`tl_2023_${countyFIPS}_edges.${ext}`))
	}
}

async function readCountiesAndStreets(dbPath: PathBuilder): Promise<{ counties: string[]; streets: string[] }> {
	using db = await openBuiltClient<StreetSegmentDatabase>(dbPath)

	const countyRows = await db
		.selectFrom("street_segment")
		.select("county_fips")
		.distinct()
		.orderBy("county_fips")
		.execute()

	const streetRows = await db
		.selectFrom("street_segment")
		.select("street_raw")
		.distinct()
		.orderBy("street_raw")
		.execute()

	return {
		counties: countyRows.map((row) => row.county_fips),
		streets: streetRows.map((row) => row.street_raw),
	}
}

describe("mailwoman situs interpolation-database county guard", () => {
	test("builds from scratch, refuses partial-county replacement, and replaces once all counties are present", async () => {
		await using scratch = await temporaryDirectory("mw-situs-interp-db-")
		const edgesDir = scratch.path("edges")
		const outDB = scratch.path("interpolation-us-vt.db")

		await makeDirectories(edgesDir)
		await writeEdgesShapefile(edgesDir, "50001", "Main St", "05753")
		await writeEdgesShapefile(edgesDir, "50003", "Elm St", "05201")

		const runBuild = () =>
			withCLISpawnLockAsync(() =>
				runFile(
					process.execPath,
					[
						cliBin,
						"situs",
						"interpolation-database",
						"--state",
						"VT",
						"--edges-dir",
						edgesDir.toString(),
						"--release",
						"TIGER2023",
						"--out",
						outDB.toString(),
					],
					{ env: childEnv({ NODE_NO_WARNINGS: "1" }), maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }
				)
			)

		// Initial build succeeds when no live database exists yet.
		const initial = await runBuild()

		expect(initial.stdout).toContain("4 segment-sides")

		expect(await readCountiesAndStreets(outDB)).toEqual({
			counties: ["50001", "50003"],
			streets: ["Elm St", "Main St"],
		})

		// When one county shapefile is absent, the rebuild refuses to replace the live database.
		await removeShapefile(edgesDir, "50003")

		let failedError: unknown = null

		try {
			await runBuild()
		} catch (error) {
			failedError = error
		}

		expect(failedError).toBeTruthy()
		const childError = failedError as { stderr?: string; stdout?: string; message?: string }
		const errorText = stripANSI(`${childError.stdout ?? ""}\n${childError.stderr ?? ""}\n${childError.message ?? ""}`)

		expect(errorText).toContain("1 of 2 counties")
		expect(errorText).toContain("50003")

		// The live database remains intact with both original counties.
		expect(await readCountiesAndStreets(outDB)).toEqual({
			counties: ["50001", "50003"],
			streets: ["Elm St", "Main St"],
		})

		// Once the missing county returns on disk, the rebuild replaces the live database.
		await writeEdgesShapefile(edgesDir, "50003", "Maple Ave", "05201")

		const rebuilt = await runBuild()

		expect(rebuilt.stdout).toContain("4 segment-sides")

		expect(await readCountiesAndStreets(outDB)).toEqual({
			counties: ["50001", "50003"],
			streets: ["Main St", "Maple Ave"],
		})
	})
})
