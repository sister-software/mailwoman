// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit tests for the live-database county coverage check in `situs interpolation-database`.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import {
	createStreetSegmentTable,
	STREET_SEGMENT_COLUMNS,
	type StreetSegmentDatabase,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"
import { describe, expect, it } from "vitest"

import { assertLiveCountyCoverage, extractCountyFIPSFromShapefile, readLiveDatabaseCounties } from "./database.tsx"

/**
 * Creates a minimal interpolation SQLite database containing one street segment per county FIPS code.
 */
async function createLiveInterpolationDB(dbPath: PathBuilderLike, counties: readonly string[]): Promise<void> {
	using kdb = new DatabaseClient<StreetSegmentDatabase>(dbPath)

	await createStreetSegmentTable(kdb)

	const insert = kdb.prepare(
		`INSERT INTO street_segment (${STREET_SEGMENT_COLUMNS.join(", ")})
		 VALUES (${STREET_SEGMENT_COLUMNS.map(() => "?").join(", ")})`
	)

	for (const fips of counties) {
		insert.run(
			"main street",
			"L",
			1,
			99,
			1,
			99,
			"odd",
			"05601",
			fips,
			"Main St",
			"[[-72.5754,44.2601],[-72.5744,44.2601]]",
			"tiger:edges",
			"TIGER2023"
		)
	}
}

describe("extractCountyFIPSFromShapefile", () => {
	it("extracts the five-digit FIPS code from a TIGER EDGES shapefile path", () => {
		expect(extractCountyFIPSFromShapefile("/tmp/edges/tl_2023_17031_edges.shp")).toBe("17031")
		expect(extractCountyFIPSFromShapefile("tl_2024_50023_edges.shp")).toBe("50023")
	})

	it("returns null for paths that do not match the TIGER EDGES shapefile pattern", () => {
		expect(extractCountyFIPSFromShapefile("/tmp/edges/tl_2023_17031_edges.zip")).toBeNull()
		expect(extractCountyFIPSFromShapefile("/tmp/edges/other.shp")).toBeNull()
	})
})

describe("readLiveDatabaseCounties", () => {
	it("reads distinct county FIPS codes from street_segment", async () => {
		await using scratch = await temporaryDirectory("interp-read-counties-")
		const dbPath = scratch.path("interpolation-us-vt.db")

		await createLiveInterpolationDB(dbPath, ["50023", "50001", "50023", "50007"])

		const counties = await readLiveDatabaseCounties(dbPath)

		expect([...counties].toSorted()).toEqual(["50001", "50007", "50023"])
	})

	it("throws CommandError when an existing file cannot be queried as an interpolation database", async () => {
		await using scratch = await temporaryDirectory("interp-corrupt-db-")
		const dbPath = scratch.path("interpolation-us-vt.db")

		await writeLocalTextFile("not a sqlite database", dbPath)

		await expect(readLiveDatabaseCounties(dbPath)).rejects.toBeInstanceOf(CommandError)
	})
})

describe("assertLiveCountyCoverage", () => {
	it("allows building when no live database exists yet", async () => {
		await using scratch = await temporaryDirectory("interp-no-live-")
		const dbPath = scratch.path("interpolation-us-vt.db")

		await expect(assertLiveCountyCoverage(dbPath, [scratch.path("tl_2023_50001_edges.shp")])).resolves.toBeUndefined()
	})

	it("refuses replacement when edges on disk cover fewer counties and lists every missing FIPS code", async () => {
		await using scratch = await temporaryDirectory("interp-partial-")
		const dbPath = scratch.path("interpolation-us-il.db")

		await createLiveInterpolationDB(dbPath, ["17001", "17031", "17043", "17089"])

		const error = await assertLiveCountyCoverage(dbPath, [scratch.path("tl_2023_17031_edges.shp")]).catch(
			(caught: unknown) => caught
		)

		expect(error).toBeInstanceOf(CommandError)
		const message = (error as Error).message

		expect(message).toContain("1 of 4 counties")
		expect(message).toContain("missing 3: 17001, 17043, 17089")
		expect(message).not.toContain("17031")
	})

	it("allows replacement when edges on disk cover all counties in the live database", async () => {
		await using scratch = await temporaryDirectory("interp-complete-")
		const dbPath = scratch.path("interpolation-us-vt.db")

		await createLiveInterpolationDB(dbPath, ["50001", "50003", "50005"])

		await expect(
			assertLiveCountyCoverage(dbPath, [
				scratch.path("tl_2023_50001_edges.shp"),
				scratch.path("tl_2023_50003_edges.shp"),
				scratch.path("tl_2023_50005_edges.shp"),
			])
		).resolves.toBeUndefined()
	})

	it("allows replacement when edges on disk cover more counties than the live database", async () => {
		await using scratch = await temporaryDirectory("interp-expanded-")
		const dbPath = scratch.path("interpolation-us-vt.db")

		await createLiveInterpolationDB(dbPath, ["50001", "50003"])

		await expect(
			assertLiveCountyCoverage(dbPath, [
				scratch.path("tl_2023_50001_edges.shp"),
				scratch.path("tl_2023_50003_edges.shp"),
				scratch.path("tl_2023_50005_edges.shp"),
			])
		).resolves.toBeUndefined()
	})
})
