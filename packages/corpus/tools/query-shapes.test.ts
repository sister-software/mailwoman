// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit and integration tests for ordered-shape corpus row queries.
 */

import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { SPLIT_ATTRIBUTE, type SplitAttributeFile } from "#overlay/split/attribute"
import type { ParquetRow } from "#parquet/schema"
import { writeParquetFile } from "#parquet/writers"
import { formatShapeQueryResult, parseOrderedShape, queryCorpusShapes } from "#tools/query-shapes"

const root = await temporaryDirectory("mw-query-shapes-")

afterAll(() => root[Symbol.asyncDispose]())

const FIXTURE_DERIVATION = { extractHash: "fixture", codeHash: "fixture", config: {} }

function makeRow(
	sourceID: string,
	country: string,
	source: string,
	parts: ReadonlyArray<readonly [tag: string, text: string]>,
	separator = ", "
): ParquetRow {
	const starts: number[] = []
	const ends: number[] = []
	const tags: string[] = []
	let raw = ""

	for (const [tag, text] of parts) {
		if (raw) {
			raw += separator
		}

		starts.push(raw.length)
		raw += text
		ends.push(raw.length)
		tags.push(tag)
	}

	return {
		raw,
		tokens: raw.split(" "),
		labels: raw.split(" ").map(() => "O"),
		span_starts: starts,
		span_ends: ends,
		span_tags: tags,
		country,
		locale: country === "GB" ? "en-GB" : "en-US",
		source,
		source_id: sourceID,
		license: "CC-BY-4.0",
		register: null,
		surface: "composed",
		augmentation: null,
		base_source_id: null,
	}
}

function makeSplitAttribute(fileName: string, rows: number, val: string[], test: string[]): SplitAttributeFile {
	return {
		attribute: SPLIT_ATTRIBUTE,
		policyHash: "fixture-policy-hash",
		policy: { holdouts: {}, codeHash: "fixture-code-hash" },
		file: { name: fileName, sha256: "fixture-sha", rows },
		counts: { train: rows - val.length - test.length, val: val.length, test: test.length },
		val,
		test,
	}
}

describe("parseOrderedShape", () => {
	it("parses comma-separated tags, trims whitespace and preserves order and repeated tags", () => {
		expect(parseOrderedShape("house_number, street , street_suffix, locality")).toEqual([
			"house_number",
			"street",
			"street_suffix",
			"locality",
		])

		expect(parseOrderedShape("locality, locality")).toEqual(["locality", "locality"])
		expect(parseOrderedShape(["street", "locality"])).toEqual(["street", "locality"])
	})

	it("rejects empty shapes and unknown tags explicitly", () => {
		expect(() => parseOrderedShape("")).toThrow(/at least one ComponentTag/)
		expect(() => parseOrderedShape("   ,  ")).toThrow(/at least one ComponentTag/)
		expect(() => parseOrderedShape([])).toThrow(/at least one ComponentTag/)

		expect(() => parseOrderedShape("house_number, not_a_tag, city")).toThrow(
			/unknown ComponentTag\(s\): "not_a_tag", "city"/
		)
	})
})

describe("queryCorpusShapes", () => {
	it("matches exact and contiguous contains shapes, repeated labels, splits, deletions and astral UTF-16 offsets", async () => {
		const suiteDir = root.path("main-suite")
		const file1 = suiteDir("file1.parquet")
		const file2 = suiteDir("file2.parquet")
		const testOnlyFile = suiteDir("test-only.parquet")
		const attr1 = suiteDir("file1.split.json")
		const deletionSidecar = suiteDir("deleted-wof.parquet")
		const manifest = suiteDir("MANIFEST.json")

		await writeParquetFile(
			[
				// Exact target: house_number, street, street_suffix, locality
				makeRow(
					"nad-100#form1",
					"US",
					"usgov-nad",
					[
						["house_number", "123"],
						["street", "Maple"],
						["street_suffix", "Ave"],
						["locality", "Austin"],
					],
					" "
				),
				// Contains target with prefix venue and suffix postcode
				makeRow(
					"nad-101#form2",
					"US",
					"usgov-nad",
					[
						["venue", "Central Library"],
						["house_number", "45"],
						["street", "Oak"],
						["street_suffix", "Rd"],
						["locality", "Denver"],
						["postcode", "80202"],
					],
					" "
				),
				// Non-contiguous: region intervenes between street_suffix and locality
				makeRow(
					"nad-102",
					"US",
					"usgov-nad",
					[
						["house_number", "77"],
						["street", "Pine"],
						["street_suffix", "St"],
						["region", "TX"],
						["locality", "Dallas"],
					],
					" "
				),
				// Astral Unicode prefix (UTF-16 surrogate pair length 2, Unicode code point length 1)
				makeRow(
					"nad-103",
					"US",
					"usgov-nad",
					[
						["venue", "𐍀 Plaza"],
						["house_number", "9"],
						["street", "Cedar"],
						["street_suffix", "Ln"],
						["locality", "Boise"],
					],
					" "
				),
				// Held out as val via split attribute
				makeRow(
					"nad-val-1",
					"US",
					"usgov-nad",
					[
						["house_number", "88"],
						["street", "Elm"],
						["street_suffix", "Blvd"],
						["locality", "Montpelier"],
					],
					" "
				),
				// Held out as test via split attribute
				makeRow(
					"nad-test-1",
					"US",
					"usgov-nad",
					[
						["house_number", "99"],
						["street", "Birch"],
						["street_suffix", "Dr"],
						["locality", "Cheyenne"],
					],
					" "
				),
				// Deleted via inline manifest deletion
				makeRow(
					"nad-deleted-1",
					"US",
					"usgov-nad",
					[
						["house_number", "1"],
						["street", "Ghost"],
						["street_suffix", "Way"],
						["locality", "Nowhere"],
					],
					" "
				),
			],
			file1,
			FIXTURE_DERIVATION
		)

		await writeLocalJSONFile(makeSplitAttribute("file1.parquet", 7, ["nad-val-1"], ["nad-test-1"]), attr1)

		await writeParquetFile(
			[
				// Repeated contiguous locality,locality
				makeRow("wof-1", "GB", "wof-admin", [
					["locality", "Camden"],
					["locality", "London"],
				]),
				// Non-contiguous locality,region,locality (excluded by locality,locality)
				makeRow("wof-2", "GB", "wof-admin", [
					["locality", "Bath"],
					["region", "Somerset"],
					["locality", "Weston"],
				]),
				// Repeated locality,locality with prefix venue (matches contains only)
				makeRow("wof-3", "GB", "wof-admin", [
					["venue", "Market"],
					["locality", "Soho"],
					["locality", "London"],
				]),
				// Deleted via sidecar Parquet targeting source wof-admin
				makeRow("wof-deleted-1", "GB", "wof-admin", [
					["locality", "Drop"],
					["locality", "Me"],
				]),
				// Tag boundary check: street_suffix stays distinct from street in contains mode
				makeRow("wof-4", "GB", "wof-admin", [
					["house_number", "10"],
					["street_suffix", "Road"],
					["locality", "York"],
				]),
			],
			file2,
			FIXTURE_DERIVATION
		)

		await writeParquetFile(
			[
				makeRow(
					"test-file-1",
					"US",
					"usgov-nad",
					[
						["house_number", "500"],
						["street", "State"],
						["street_suffix", "St"],
						["locality", "Casper"],
					],
					" "
				),
			],
			testOnlyFile,
			FIXTURE_DERIVATION
		)

		using db = await openDuckDB({ threads: 1 })

		await db.run(
			`COPY (SELECT 'wof-deleted-1' AS source_id) TO '${escapeSQLString(deletionSidecar.toString())}' (FORMAT parquet)`
		)

		await writeLocalJSONFile(
			{
				corpus_version: "fixture-v1",
				files: [
					{ path: file1.toString(), source: "usgov-nad", split_attribute: { path: attr1.toString() } },
					{ path: file2.toString(), source: "wof-admin", split: "train" },
					{ path: testOnlyFile.toString(), source: "usgov-nad", split: "test" },
				],
				deletions: [
					{
						target: { path: file1.toString() },
						source_ids: ["nad-deleted-1"],
						reason: "inline fixture deletion",
						issue: "#2892",
						rows_deleted: { train: 1, val: 0, test: 0 },
					},
					{
						target: { source: "wof-admin" },
						source_ids_file: { path: deletionSidecar.toString(), sha256: "fixture", ids: 1 },
						reason: "sidecar fixture deletion",
						issue: "#2892",
						rows_deleted: { train: 1, val: 0, test: 0 },
					},
				],
			},
			manifest
		)

		// 1. Exact mode on default train split excludes val, test and deleted rows
		const exactTrain = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,street_suffix,locality",
			country: "us",
		})

		expect(exactTrain.availability_scope).toBe("corpus_manifest")
		expect(exactTrain.query.mode).toBe("exact")
		expect(exactTrain.query.split).toBe("train")
		expect(exactTrain.query.country).toBe("US")
		expect(exactTrain.selection.returned_rows).toBe(1)
		expect(exactTrain.selection.total_matching_rows).toBe(1)
		expect(exactTrain.selection.truncated).toBe(false)
		expect(exactTrain.scope.files_skipped_by_split).toBe(1)
		expect(exactTrain.scope.rows_excluded_by_deletions).toBe(2)
		expect(exactTrain.scope.rows_excluded_by_split).toBe(2)

		expect(exactTrain.rows[0]).toMatchObject({
			raw: "123 Maple Ave Austin",
			span_tags: ["house_number", "street", "street_suffix", "locality"],
			shape: "house_number -> street -> street_suffix -> locality",
			country: "US",
			source: "usgov-nad",
			source_id: "nad-100#form1",
			record_id: "nad-100",
			split: "train",
		})

		expect(exactTrain.rows[0]!.spans).toEqual([
			{ tag: "house_number", start: 0, end: 3, text: "123" },
			{ tag: "street", start: 4, end: 9, text: "Maple" },
			{ tag: "street_suffix", start: 10, end: 13, text: "Ave" },
			{ tag: "locality", start: 14, end: 20, text: "Austin" },
		])

		// 2. Contiguous contains mode matches exact, prefix/suffix and astral rows.
		// Non-contiguous sequences stay excluded.
		const containsTrain = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,street_suffix,locality",
			mode: "contains",
			source: "usgov-nad",
		})

		expect(containsTrain.scope.files_skipped_by_source).toBe(1)
		expect(containsTrain.rows.map((row) => row.source_id)).toEqual(["nad-100#form1", "nad-101#form2", "nad-103"])

		// Verify astral UTF-16 span slicing matches JavaScript offsets exactly
		const astralRow = containsTrain.rows[2]!
		expect(astralRow.raw).toBe("𐍀 Plaza 9 Cedar Ln Boise")

		expect(astralRow.spans).toEqual([
			{ tag: "venue", start: 0, end: 8, text: "𐍀 Plaza" },
			{ tag: "house_number", start: 9, end: 10, text: "9" },
			{ tag: "street", start: 11, end: 16, text: "Cedar" },
			{ tag: "street_suffix", start: 17, end: 19, text: "Ln" },
			{ tag: "locality", start: 20, end: 25, text: "Boise" },
		])

		// 3. Split filters: val, test, and all
		const valRows = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,street_suffix,locality",
			split: "val",
		})

		expect(valRows.rows.map((row) => [row.source_id, row.split])).toEqual([["nad-val-1", "val"]])

		const testRows = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,street_suffix,locality",
			split: "test",
		})

		expect(testRows.rows.map((row) => [row.source_id, row.split])).toEqual([
			["nad-test-1", "test"],
			["test-file-1", "test"],
		])

		const allRows = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,street_suffix,locality",
			split: "all",
		})

		expect(allRows.rows.map((row) => [row.source_id, row.split])).toEqual([
			["nad-100#form1", "train"],
			["nad-val-1", "val"],
			["nad-test-1", "test"],
			["test-file-1", "test"],
		])

		// 4. Repeated labels and tag-boundary isolation
		const repeatedExact = await queryCorpusShapes(manifest.toString(), {
			shape: "locality,locality",
			mode: "exact",
		})

		expect(repeatedExact.rows.map((row) => row.source_id)).toEqual(["wof-1"])

		const repeatedContains = await queryCorpusShapes(manifest.toString(), {
			shape: "locality,locality",
			mode: "contains",
		})

		expect(repeatedContains.rows.map((row) => row.source_id)).toEqual(["wof-1", "wof-3"])

		// Tag boundary: "street" stays distinct from "street_suffix"
		const streetContains = await queryCorpusShapes(manifest.toString(), {
			shape: "street",
			mode: "contains",
			source: "wof-admin",
		})

		expect(streetContains.rows).toEqual([])
	})

	it("reports truncation and unscanned files accurately in manifest order and supports deterministic seeded sampling", async () => {
		const suiteDir = root.path("sampling-suite")
		const files = [suiteDir("a.parquet"), suiteDir("b.parquet"), suiteDir("c.parquet")]
		const manifest = suiteDir("MANIFEST.json")

		for (const [fileIndex, file] of files.entries()) {
			const rows: ParquetRow[] = []

			for (let i = 0; i < 4; i++) {
				rows.push(
					makeRow(
						`f${fileIndex}-r${i}`,
						"US",
						"usgov-nad",
						[
							["house_number", String(fileIndex * 10 + i + 1)],
							["street", `Street ${fileIndex}-${i}`],
							["locality", "Austin"],
						],
						" "
					)
				)
			}

			await writeParquetFile(rows, file, FIXTURE_DERIVATION)
		}

		await writeLocalJSONFile(
			{
				corpus_version: "sampling-v1",
				files: files.map((file) => ({ path: file.toString(), source: "usgov-nad", split: "train" })),
			},
			manifest
		)

		// Manifest order with limit 2 stops after file 0 (which has 4 matches) and leaves total_matching_rows null
		const limited = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 2,
		})

		expect(limited.selection.order).toBe("manifest")
		expect(limited.selection.returned_rows).toBe(2)
		expect(limited.selection.total_matching_rows).toBeNull()
		expect(limited.selection.matched_in_scanned_files).toBe(4)
		expect(limited.selection.truncated).toBe(true)
		expect(limited.scope.files_scanned).toBe(1)
		expect(limited.scope.files_unscanned).toBe(2)
		expect(limited.rows.map((row) => row.source_id)).toEqual(["f0-r0", "f0-r1"])

		// Exact boundary of file 0 (limit=4) must scan file 1 to detect truncation, then stop before file 2
		const boundary = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 4,
		})

		expect(boundary.selection.returned_rows).toBe(4)
		expect(boundary.selection.truncated).toBe(true)
		expect(boundary.selection.total_matching_rows).toBeNull()
		expect(boundary.scope.files_scanned).toBe(2)
		expect(boundary.scope.files_unscanned).toBe(1)

		// Exact total match count (limit=12) scans every file and proves truncated=false
		const exactTotal = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 12,
		})

		expect(exactTotal.selection.returned_rows).toBe(12)
		expect(exactTotal.selection.total_matching_rows).toBe(12)
		expect(exactTotal.selection.truncated).toBe(false)
		expect(exactTotal.scope.files_unscanned).toBe(0)

		// Seeded sampling scans all eligible files, reports exact population total and is deterministic per seed
		const sampleA1 = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 5,
			seed: 42,
		})

		const sampleA2 = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 5,
			seed: 42,
		})

		const sampleB = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			limit: 5,
			seed: 99,
		})

		expect(sampleA1.selection.order).toBe("seeded_sample")
		expect(sampleA1.selection.seed).toBe(42)
		expect(sampleA1.selection.returned_rows).toBe(5)
		expect(sampleA1.selection.total_matching_rows).toBe(12)
		expect(sampleA1.selection.truncated).toBe(true)
		expect(sampleA1.scope.files_scanned).toBe(3)
		expect(sampleA1.scope.files_unscanned).toBe(0)
		expect(sampleA1.rows).toEqual(sampleA2.rows)
		expect(sampleA1.rows.map((row) => row.source_id)).not.toEqual(sampleB.rows.map((row) => row.source_id))
	})

	it("reports rows with missing fields or invalid spans explicitly instead of silently dropping them", async () => {
		const suiteDir = root.path("unreadable-suite")
		await makeDirectories(suiteDir)
		const parquet = suiteDir("corrupt-rows.parquet")
		const manifest = suiteDir("MANIFEST.json")

		using db = await openDuckDB({ threads: 1 })

		await db.run(`
			COPY (
				SELECT * FROM (VALUES
					-- Valid row
					('12 Main St, Austin', ['house_number', 'street', 'locality'], [0, 3, 12], [2, 10, 18], 'US', 'usgov-nad', 'good-1', 'en-US', 'composed'),
					-- Missing raw
					(NULL::VARCHAR, ['house_number', 'street', 'locality'], [0, 3, 12], [2, 10, 18], 'US', 'usgov-nad', 'null-raw', 'en-US', 'composed'),
					-- Missing span_tags
					('34 Oak St, Austin', NULL::VARCHAR[], [0, 3, 11], [2, 9, 17], 'US', 'usgov-nad', 'null-tags', 'en-US', 'composed'),
					-- Missing country
					('56 Pine St, Austin', ['house_number', 'street', 'locality'], [0, 3, 12], [2, 10, 18], NULL::VARCHAR, 'usgov-nad', 'null-country', 'en-US', 'composed'),
					-- Non-parallel span arrays
					('78 Elm St, Austin', ['house_number', 'street', 'locality'], [0, 3], [2, 9, 17], 'US', 'usgov-nad', 'bad-len', 'en-US', 'composed'),
					-- Out-of-bounds span end (past raw length)
					('90 Ash, Austin', ['house_number', 'street', 'locality'], [0, 3, 8], [2, 6, 99], 'US', 'usgov-nad', 'bad-oob', 'en-US', 'composed')
				) t(raw, span_tags, span_starts, span_ends, country, source, source_id, locale, surface)
			) TO '${escapeSQLString(parquet.toString())}' (FORMAT parquet)
		`)

		await writeLocalJSONFile(
			{ corpus_version: "unreadable-v1", files: [{ path: parquet.toString(), split: "train" }] },
			manifest
		)

		const result = await queryCorpusShapes(manifest.toString(), {
			shape: "house_number,street,locality",
			country: "US",
		})

		expect(result.rows.map((row) => row.source_id)).toEqual(["good-1"])
		expect(result.unreadable.missing_fields).toBe(3)
		expect(result.unreadable.invalid_spans).toBe(2)
		expect(result.unreadable.total).toBe(5)
		expect(result.unreadable.samples).toHaveLength(5)

		const formatted = formatShapeQueryResult(result)
		expect(formatted).toContain("Corpus availability (not training exposure)")
		expect(formatted).toContain("Unreadable rows: 5 (missing_fields=3, invalid_spans=2)")
		expect(formatted).toContain("12 Main St, Austin")
		expect(formatted).toContain('house_number[0:2]="12"')
	})

	it("fails explicitly on missing files, missing split metadata, missing columns and invalid options", async () => {
		const suiteDir = root.path("errors-suite")
		const validParquet = suiteDir("valid.parquet")
		const missingColParquet = suiteDir("missing-col.parquet")

		await writeParquetFile(
			[makeRow("r1", "US", "usgov-nad", [["locality", "Austin"]])],
			validParquet,
			FIXTURE_DERIVATION
		)

		using db = await openDuckDB({ threads: 1 })

		await db.run(
			`COPY (SELECT '12 Main' AS raw, 'US' AS country, 'src' AS source, 'id1' AS source_id) TO '${escapeSQLString(missingColParquet.toString())}' (FORMAT parquet)`
		)

		// Absent manifest file
		await expect(queryCorpusShapes(suiteDir("no-manifest.json").toString(), { shape: "locality" })).rejects.toThrow(
			/manifest does not exist/
		)

		// Absent Parquet file
		const missingParquetManifest = suiteDir("missing-parquet.json")

		await writeLocalJSONFile(
			{ files: [{ path: suiteDir("absent.parquet").toString(), split: "train" }] },
			missingParquetManifest
		)

		await expect(queryCorpusShapes(missingParquetManifest.toString(), { shape: "locality" })).rejects.toThrow(
			/corpus parquet file is missing/
		)

		// Manifest entry without split or split_attribute
		const unsplitManifest = suiteDir("unsplit.json")
		await writeLocalJSONFile({ files: [{ path: validParquet.toString() }] }, unsplitManifest)

		await expect(queryCorpusShapes(unsplitManifest.toString(), { shape: "locality" })).rejects.toThrow(
			/neither a split nor a split attribute/
		)

		// Absent split attribute file
		const missingAttrManifest = suiteDir("missing-attr.json")

		await writeLocalJSONFile(
			{
				files: [{ path: validParquet.toString(), split_attribute: { path: suiteDir("absent.split.json").toString() } }],
			},
			missingAttrManifest
		)

		await expect(queryCorpusShapes(missingAttrManifest.toString(), { shape: "locality" })).rejects.toThrow(
			/split attribute file is missing/
		)

		// Absent deletion sidecar
		const missingDeletionManifest = suiteDir("missing-deletion.json")

		await writeLocalJSONFile(
			{
				files: [{ path: validParquet.toString(), split: "train" }],
				deletions: [
					{
						target: { path: validParquet.toString() },
						source_ids_file: { path: suiteDir("absent-del.parquet").toString(), sha256: "x", ids: 1 },
						reason: "test",
						issue: "#2892",
						rows_deleted: { train: 0, val: 0, test: 0 },
					},
				],
			},
			missingDeletionManifest
		)

		await expect(queryCorpusShapes(missingDeletionManifest.toString(), { shape: "locality" })).rejects.toThrow(
			/missing sidecar/
		)

		// Parquet file lacking required span columns
		const missingColManifest = suiteDir("missing-col.json")
		await writeLocalJSONFile({ files: [{ path: missingColParquet.toString(), split: "train" }] }, missingColManifest)

		await expect(queryCorpusShapes(missingColManifest.toString(), { shape: "locality" })).rejects.toThrow(
			/missing required corpus column\(s\): span_tags, span_starts, span_ends/
		)

		// Invalid options
		const validManifest = suiteDir("valid-manifest.json")
		await writeLocalJSONFile({ files: [{ path: validParquet.toString(), split: "train" }] }, validManifest)

		await expect(queryCorpusShapes(validManifest.toString(), { shape: "not_a_tag" })).rejects.toThrow(
			/unknown ComponentTag/
		)

		await expect(queryCorpusShapes(validManifest.toString(), { shape: "locality", limit: 0 })).rejects.toThrow(
			/positive integer/
		)

		await expect(queryCorpusShapes(validManifest.toString(), { shape: "locality", seed: 1.5 })).rejects.toThrow(
			/safe integer/
		)
	})
})
