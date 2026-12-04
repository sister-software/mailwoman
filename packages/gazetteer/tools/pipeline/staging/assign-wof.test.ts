// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { assignWOFToStaging, resolveDefaultBoundariesPath } from "#tools/pipeline/staging/assign-wof"
import { BoundaryRegressionError, WOF_ASSIGNMENT_MANIFEST_FILE } from "#tools/pipeline/staging/manifest"

const rectPolygon = (minLon: number, minLat: number, maxLon: number, maxLat: number) => ({
	type: "Polygon",
	coordinates: [
		[
			[minLon, minLat],
			[maxLon, minLat],
			[maxLon, maxLat],
			[minLon, maxLat],
			[minLon, minLat],
		],
	],
})

async function buildSyntheticStaging(root: ReturnType<Awaited<ReturnType<typeof temporaryDirectory>>["path"]>) {
	await makeDirectories(
		root("kind=address/country=lu"),
		root("kind=road/country=lu"),
		root("kind=place/country=lu"),
		root("kind=place/country=fr")
	)

	await writeLocalJSONFileAtomically({ schema_version: 1, tool: "hrt extract" }, root("staging-manifest.json"))

	using db = await openDuckDB({ memoryLimitBytes: 256 * 1024 * 1024, threads: 1 })

	await db.run(
		`COPY (
			SELECT 'node' AS element_type, 101::BIGINT AS element_id, 49.61::DOUBLE AS lat, 6.13::DOUBLE AS lon, '10' AS housenumber
			UNION ALL
			SELECT 'node', 102::BIGINT, 49.68::DOUBLE, 6.13::DOUBLE, '20'
			UNION ALL
			SELECT 'node', 103::BIGINT, 48.00::DOUBLE, 2.00::DOUBLE, '30'
		) TO '${escapeSQLString(root("kind=address/country=lu/part-00000.parquet").toString())}' (FORMAT PARQUET, COMPRESSION ZSTD)`
	)

	await db.run(
		`COPY (
			SELECT 'way' AS element_type, 201::BIGINT AS element_id, 'Rue Notre-Dame' AS name,
				49.61::DOUBLE AS mid_lat, 6.13::DOUBLE AS mid_lon, [1::BIGINT, 2::BIGINT] AS node_ids
		) TO '${escapeSQLString(root("kind=road/country=lu/part-00000.parquet").toString())}' (FORMAT PARQUET, COMPRESSION ZSTD)`
	)

	await db.run(
		`COPY (
			SELECT 'node' AS element_type, 301::BIGINT AS element_id, 'Luxembourg' AS name,
				'Q1842' AS wikidata, 49.61::DOUBLE AS lat, 6.13::DOUBLE AS lon, '{}' AS tags_json
		) TO '${escapeSQLString(root("kind=place/country=lu/part-00000.parquet").toString())}' (FORMAT PARQUET, COMPRESSION ZSTD)`
	)

	await db.run(
		`COPY (
			SELECT 'relation' AS element_type, 401::BIGINT AS element_id, 'Thionville' AS name,
				NULL::VARCHAR AS wikidata, 49.36::DOUBLE AS lat, 6.17::DOUBLE AS lon, '{"ref:INSEE":"57672"}' AS tags_json
		) TO '${escapeSQLString(root("kind=place/country=fr/part-00000.parquet").toString())}' (FORMAT PARQUET, COMPRESSION ZSTD)`
	)
}

describe("assignWOFToStaging", () => {
	it("enriches Parquet partitions with wof_ids, wof_basis, and concordances and enforces regression refusal", async () => {
		await using dir = await temporaryDirectory("assign-wof-")
		const stagingDir = dir.path("staging")
		const outDir = dir.path("enriched")
		const candidatePath = dir.path("candidate.db")
		const boundariesPath = dir.path("wof-polygons.db")
		const adminPath = dir.path("admin.db")

		await buildSyntheticStaging(stagingDir)

		{
			using db = new DatabaseClient<CandidateDatabase>(candidatePath)

			db.exec(
				`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
				 CREATE TABLE country_codes (id INTEGER, code TEXT);
				 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
				   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
				 CREATE TABLE concordances (id INTEGER, other_source TEXT, other_id TEXT);
				 INSERT INTO placetype_codes VALUES (1, 'locality'), (2, 'neighbourhood');
				 INSERT INTO country_codes VALUES (1, 'LU'), (2, 'FR');
				 -- LU locality 1000 covers [49.55, 49.70] x [6.05, 6.20], polygon covers only [49.55, 49.65]
				 -- LU neighborhood 2000 covers [49.60, 49.62] x [6.12, 6.14], full polygon
				 -- FR locality 3000 covers [49.30, 49.40] x [6.10, 6.25], full polygon
				 INSERT INTO candidate VALUES
				   (1000, 1, 1, 1, 49.55, 49.70, 6.05, 6.20),
				   (2000, 2, 1, 1, 49.60, 49.62, 6.12, 6.14),
				   (3000, 1, 2, 1, 49.30, 49.40, 6.10, 6.25);
				 INSERT INTO concordances VALUES (1000, 'wd:id', 'Q1842');`
			)
		}

		{
			using db = new DatabaseClient<PolygonDatabase>(boundariesPath)

			db.exec("CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL)")
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(1000, stringifyJSON(rectPolygon(6.05, 49.55, 6.2, 49.65)))
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(2000, stringifyJSON(rectPolygon(6.12, 49.6, 6.14, 49.62)))
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(3000, stringifyJSON(rectPolygon(6.1, 49.3, 6.25, 49.4)))
		}

		{
			using db = new DatabaseClient<CandidateDatabase>(adminPath)

			db.exec(
				`CREATE TABLE concordances (id INTEGER, other_source TEXT, other_id TEXT);
				 INSERT INTO concordances VALUES (3000, 'fra-insee:code', '57672');`
			)
		}

		const manifest = await assignWOFToStaging({
			stagingDir,
			outDir,
			candidatePath,
			boundariesPath,
			adminPath,
			duckdb: { memoryLimitBytes: 256 * 1024 * 1024, threads: 1 },
			generatedAt: "2026-12-04T07:00:00.000Z",
		})

		expect(manifest.totals).toMatchObject({ rows: 6, boundary: 4, bbox: 1, none: 1 })

		expect(manifest.concordanceTotals).toMatchObject({
			placeRows: 2,
			withWikidataTag: 1,
			withINSEETag: 1,
			matchedTotal: 2,
			matchedWikidata: 1,
			matchedINSEE: 1,
			matchedShare: 1,
		})

		expect(await pathExists(outDir("staging-manifest.json"))).toBe(true)
		expect(await pathExists(outDir(WOF_ASSIGNMENT_MANIFEST_FILE))).toBe(true)

		// Verify enriched Parquet outputs directly via DuckDB.
		{
			using db = await openDuckDB({ memoryLimitBytes: 256 * 1024 * 1024, threads: 1 })

			const addrRows = (
				await db.runAndReadAll(
					`SELECT element_id, wof_ids, wof_basis, concorded_wof_id, concordance_basis
					 FROM read_parquet('${escapeSQLString(outDir("kind=address/country=lu/part-00000.parquet").toString())}')
					 ORDER BY element_id`
				)
			).getRowObjects() as Array<{
				element_id: bigint
				wof_ids: { items: bigint[] }
				wof_basis: string
				concorded_wof_id: bigint | null
				concordance_basis: string | null
			}>

			expect(
				addrRows.map((r) => ({ id: Number(r.element_id), wof: r.wof_ids.items.map(Number), basis: r.wof_basis }))
			).toEqual([
				{ id: 101, wof: [2000, 1000], basis: "boundary" },
				{ id: 102, wof: [1000], basis: "bbox" },
				{ id: 103, wof: [], basis: "none" },
			])

			const roadRows = (
				await db.runAndReadAll(
					`SELECT element_id, node_ids, wof_ids, wof_basis
					 FROM read_parquet('${escapeSQLString(outDir("kind=road/country=lu/part-00000.parquet").toString())}')`
				)
			).getRowObjects() as Array<{
				element_id: bigint
				node_ids: { items: bigint[] }
				wof_ids: { items: bigint[] }
				wof_basis: string
			}>

			expect(roadRows).toHaveLength(1)
			expect(roadRows[0]!.node_ids.items.map(Number)).toEqual([1, 2])
			expect(roadRows[0]!.wof_ids.items.map(Number)).toEqual([2000, 1000])
			expect(roadRows[0]!.wof_basis).toBe("boundary")

			const frPlace = (
				await db.runAndReadAll(
					`SELECT element_id, wof_ids, wof_basis, concorded_wof_id, concordance_basis
					 FROM read_parquet('${escapeSQLString(outDir("kind=place/country=fr/part-00000.parquet").toString())}')`
				)
			).getRowObjects() as Array<{
				element_id: bigint
				wof_ids: { items: bigint[] }
				wof_basis: string
				concorded_wof_id: bigint | null
				concordance_basis: string | null
			}>

			expect(frPlace[0]!.wof_ids.items.map(Number)).toEqual([3000])
			expect(Number(frPlace[0]!.concorded_wof_id)).toBe(3000)
			expect(frPlace[0]!.concordance_basis).toBe("insee")
		}

		// Re-run without boundariesPath against previous manifest: boundary share drops to 0% -> refused!
		const regressedOut = dir.path("regressed")

		await expect(
			assignWOFToStaging({
				stagingDir,
				outDir: regressedOut,
				candidatePath,
				adminPath,
				duckdb: { memoryLimitBytes: 256 * 1024 * 1024, threads: 1 },
				previousManifestPath: outDir(WOF_ASSIGNMENT_MANIFEST_FILE),
				maxBoundaryDropPP: 1,
				minRegressionRows: 1,
			})
		).rejects.toThrow(BoundaryRegressionError)

		expect(await pathExists(regressedOut(WOF_ASSIGNMENT_MANIFEST_FILE))).toBe(false)
	})
})

describe("resolveDefaultBoundariesPath", () => {
	it("prefers wof-polygons.db, falls back to the latest wof-polygons-world*.db, and refuses absent polygons unless --allow-bbox-only", async () => {
		await using dir = await temporaryDirectory("wof-boundaries-resolve-")
		const wofDir = dir.path("wof")

		await makeDirectories(wofDir)

		// A regional polygon database doesn't satisfy the global default, so resolution throws with the searched paths.
		await writeLocalJSONFileAtomically({}, wofDir("wof-polygons-us-full.db"))

		await expect(resolveDefaultBoundariesPath(wofDir)).rejects.toThrow(/wof-polygons\.db/)

		expect(await resolveDefaultBoundariesPath(wofDir, { allowBboxOnly: true })).toBeUndefined()

		// Auto-resolves the latest dated wof-polygons-world*.db file.
		await writeLocalJSONFileAtomically({}, wofDir("wof-polygons-world-t0001.db"))
		await writeLocalJSONFileAtomically({}, wofDir("wof-polygons-world-t0001-2026-11-25.db"))

		expect(await resolveDefaultBoundariesPath(wofDir)).toBe(wofDir("wof-polygons-world-t0001-2026-11-25.db").toString())

		// Prefers canonical wof-polygons.db when present.
		await writeLocalJSONFileAtomically({}, wofDir("wof-polygons.db"))

		expect(await resolveDefaultBoundariesPath(wofDir)).toBe(wofDir("wof-polygons.db").toString())

		// Refuses missing explicit --boundaries path.
		await expect(
			resolveDefaultBoundariesPath(wofDir, { explicitPath: wofDir("missing.db").toString() })
		).rejects.toThrow(/missing\.db/)
	})
})
