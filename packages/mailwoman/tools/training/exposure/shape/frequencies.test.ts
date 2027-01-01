// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Synthetic fixture tests for ordered address-shape frequency aggregation, segment validation,
 *   corpus availability reading, and MDX page rendering.
 */

import { buildSupportIndex } from "@mailwoman/corpus/tools/support-index"
import { openDuckDB } from "@mailwoman/duckdb"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { afterAll, describe, expect, test } from "vitest"

import { readCorpusShapeAvailability, readRealizedShapeCounts, RealizedExposureSourceMode } from "./frequencies.ts"
import { buildShapeFrequenciesDataset, renderShapeFrequenciesMDX } from "./render.ts"

const scratch = await temporaryDirectory("mw-shape-frequencies-")

afterAll(() => scratch[Symbol.asyncDispose]())

async function writeCorpusParquet(name: string, valuesSQL: string): Promise<string> {
	const path = scratch.path(name).toString()
	using db = await openDuckDB({ threads: 1 })

	await db.run(
		`COPY (SELECT * FROM (VALUES ${valuesSQL}) t(source_id, source, country, raw, span_starts, span_ends, span_tags)) ` +
			`TO '${path}' (FORMAT parquet)`
	)

	return path
}

describe("readRealizedShapeCounts", () => {
	test("combines resumed exposure-shapes segments, keeps terminal checkpoints, and counts unreadable labels", async () => {
		const runDir = scratch.path("run-resumed-shapes").toString()

		await writeLocalJSONFile(
			{ run_id: "mwrun_test_1", corpus_manifest_sha256: "abc1234567890def" },
			`${runDir}/TRAINING.json`
		)

		await writeLocalJSONFile({ corpus_version: "0.9.3-test" }, `${runDir}/CORPUS.json`)
		await writeLocalJSONFile({ step: 200 }, `${runDir}/training-complete.json`)

		// Intermediate checkpoint for segment 0..100 must be superseded by the step-100 checkpoint.
		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 50,
				row_count: 5,
				shapes: { "US|house_number -> street": 5 },
			},
			`${runDir}/exposure-shapes-50.json`
		)

		// Terminal checkpoint for segment 0..100 (10 rows: 8 valid, 1 unknown tag, 1 unkeyed).
		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 100,
				row_count: 10,
				shapes: {
					"FR|house_number -> street -> postcode -> locality": 5,
					"GB|house_number -> street -> locality -> postcode": 3,
					"US|made_up_tag -> street": 1,
				},
			},
			`${runDir}/exposure-shapes-100.json`
		)

		// Resumed segment 100..200 (6 rows: 6 valid).
		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 100,
				counted_to_step: 200,
				row_count: 6,
				shapes: {
					"FR|house_number -> street -> postcode -> locality": 4,
					"GB|house_number -> street -> locality -> postcode": 2,
				},
			},
			`${runDir}/exposure-shapes-200.json`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.realized-rows/v1",
				rows: "exposure-realized-from-0.rows.jsonl",
				row_count: 10,
				label_set: "stage3-intl",
				inputs: { output_dir: runDir, corpus_dir: "/corpus", counted_from_step: "0", counted_to_step: "100" },
			},
			`${runDir}/exposure-realized-from-0.rows.json`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.realized-rows/v1",
				rows: "exposure-realized-from-100.rows.jsonl",
				row_count: 6,
				label_set: "stage3-intl",
				inputs: { output_dir: runDir, corpus_dir: "/corpus", counted_from_step: "100", counted_to_step: "200" },
			},
			`${runDir}/exposure-realized-from-100.rows.json`
		)

		const exposure = await readRealizedShapeCounts(runDir)

		expect(exposure.sourceKind).toBe("exposure-shapes")
		expect(exposure.segmentCount).toBe(2)
		expect(exposure.coveredFromStep).toBe(0)
		expect(exposure.coveredToStep).toBe(200)
		expect(exposure.consumedRows).toBe(16)

		expect(
			buildShapeFrequenciesDataset(exposure, null).countries.find((country) => country.code === "US")
		).toMatchObject({
			trainingRows: 1,
			trainingDistinctShapes: 0,
		})

		expect(exposure.unreadable).toEqual({
			total: 2,
			missingCountry: 0,
			missingOrEmptySpans: 0,
			unknownTags: 1,
			unkeyedRows: 1,
		})

		expect(exposure.byCountry.get("FR")?.get("house_number -> street -> postcode -> locality")).toBe(9)
		expect(exposure.byCountry.get("GB")?.get("house_number -> street -> locality -> postcode")).toBe(5)
		expect(exposure.uniqueAddresses.status).toBe("unavailable")
	})

	test("streams realized row segments and distinguishes repeated presentations from distinct source_id records", async () => {
		const runDir = scratch.path("run-streamed-rows").toString()

		const seg0Rows = [
			{
				raw: "10 Rue A 75001 Paris",
				country: "FR",
				source_id: "fr-1",
				span_tags: ["house_number", "street", "postcode", "locality"],
			},
			{
				raw: "10 Rue A 75001 Paris",
				country: "FR",
				source_id: "fr-1",
				span_tags: ["house_number", "street", "postcode", "locality"],
			},
			{ raw: "missing country", country: null, source_id: "x-1", span_tags: ["street"] },
		]

		const seg1Rows = [
			{
				raw: "10 High St London SW1A",
				country: "GB",
				source_id: "gb-1",
				span_tags: ["house_number", "street", "locality", "postcode"],
			},
			{ raw: "empty spans", country: "GB", source_id: null, span_tags: [] },
			{ raw: "bad tag", country: "GB", source_id: "gb-2", span_tags: ["bogus_tag"] },
		]

		await writeLocalTextFile(
			seg0Rows.map((row) => stringifyJSON(row)).join("\n") + "\n",
			`${runDir}/exposure-realized-from-0.rows.jsonl`
		)

		await writeLocalTextFile(
			seg1Rows.map((row) => stringifyJSON(row)).join("\n") + "\n",
			`${runDir}/exposure-realized-from-50.rows.jsonl`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.realized-rows/v1",
				rows: "exposure-realized-from-0.rows.jsonl",
				row_count: 3,
				label_set: "stage3-intl",
				inputs: { output_dir: runDir, corpus_dir: "/corpus", counted_from_step: "0", counted_to_step: "50" },
			},
			`${runDir}/exposure-realized-from-0.rows.json`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.realized-rows/v1",
				rows: "exposure-realized-from-50.rows.jsonl",
				row_count: 3,
				label_set: "stage3-intl",
				inputs: { output_dir: runDir, corpus_dir: "/corpus", counted_from_step: "50", counted_to_step: "100" },
			},
			`${runDir}/exposure-realized-from-50.rows.json`
		)

		const exposure = await readRealizedShapeCounts(runDir, { mode: RealizedExposureSourceMode.Rows })

		expect(exposure.sourceKind).toBe("realized-rows")
		expect(exposure.consumedRows).toBe(6)
		expect(exposure.byCountry.get("FR")?.get("house_number -> street -> postcode -> locality")).toBe(2)
		expect(exposure.byCountry.get("GB")?.get("house_number -> street -> locality -> postcode")).toBe(1)

		expect(exposure.unreadable).toEqual({
			total: 3,
			missingCountry: 1,
			missingOrEmptySpans: 1,
			unknownTags: 1,
			unkeyedRows: 0,
		})

		expect(exposure.uniqueAddresses).toEqual({
			status: "measured",
			distinctSourceIDs: 4,
			rowsWithSourceID: 5,
			rowsWithoutSourceID: 1,
		})
	})

	test("refuses missing gaps, overlapping segments, and trailing truncation", async () => {
		const gapDir = scratch.path("run-gap").toString()

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 100,
				row_count: 1,
				shapes: { "US|street": 1 },
			},
			`${gapDir}/exposure-shapes-100.json`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 150,
				counted_to_step: 200,
				row_count: 1,
				shapes: { "US|street": 1 },
			},
			`${gapDir}/exposure-shapes-200.json`
		)

		await expect(readRealizedShapeCounts(gapDir)).rejects.toThrow(/missing segment covering steps \[100, 150\)/)

		const overlapDir = scratch.path("run-overlap").toString()

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 150,
				row_count: 1,
				shapes: { "US|street": 1 },
			},
			`${overlapDir}/exposure-shapes-150.json`
		)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 100,
				counted_to_step: 200,
				row_count: 1,
				shapes: { "US|street": 1 },
			},
			`${overlapDir}/exposure-shapes-200.json`
		)

		await expect(readRealizedShapeCounts(overlapDir)).rejects.toThrow(/overlapping segments/)

		const truncatedDir = scratch.path("run-truncated").toString()

		await writeLocalJSONFile({ step: 200 }, `${truncatedDir}/training-complete.json`)

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 100,
				row_count: 1,
				shapes: { "US|street": 1 },
			},
			`${truncatedDir}/exposure-shapes-100.json`
		)

		await expect(readRealizedShapeCounts(truncatedDir)).rejects.toThrow(/expected final step 200/)
	})
})

describe("readCorpusShapeAvailability and MDX rendering", () => {
	test("reads corpus availability from both manifest train split (with deletions) and built support-index/shapes.parquet", async () => {
		const parquet = await writeCorpusParquet(
			"corpus.parquet",
			`('r1', 'src', 'FR', '10 Rue A 75001 Paris', [0, 3, 9, 15], [2, 8, 14, 20], ['house_number', 'street', 'postcode', 'locality']),
			 ('r2', 'src', 'GB', '10 High St London SW1A', [0, 3, 11, 18], [2, 10, 17, 22], ['house_number', 'street', 'locality', 'postcode']),
			 ('r3', 'src', 'GB', 'deleted row', [0], [7], ['locality']),
			 ('r4', 'src', 'US', 'heldout val row', [0], [7], ['locality'])`
		)

		const splitPath = scratch.path("corpus.split.json").toString()
		const manifestPath = scratch.path("corpus-manifest/MANIFEST.json").toString()

		await writeLocalJSONFile({ attribute: "split", val: ["r4"], test: [] }, splitPath)

		await writeLocalJSONFile(
			{
				corpus_version: "0.9.3-synthetic",
				files: [{ path: parquet, source: "src", split_attribute: { path: splitPath } }],
				deletions: [{ issue: "#test", target: { source: "src" }, source_ids: ["r3"] }],
			},
			manifestPath
		)

		// First read directly from MANIFEST.json (no support-index built yet).
		const fromManifest = await readCorpusShapeAvailability({ manifestPath, limits: { threads: 1 } })

		expect(fromManifest.sourceKind).toBe("manifest-train-split")
		expect(fromManifest.trainRows).toBe(2)
		expect(fromManifest.deletionsApplied).toBe(1)
		expect(fromManifest.byCountry.get("FR")?.get("house_number -> street -> postcode -> locality")).toBe(1)
		expect(fromManifest.byCountry.get("GB")?.get("house_number -> street -> locality -> postcode")).toBe(1)
		expect(fromManifest.byCountry.get("US")).toBeUndefined()

		// Build a real support-index/shapes.parquet beside the manifest and confirm identical counts.
		await buildSupportIndex(manifestPath, { limits: { threads: 1 } })

		const fromIndex = await readCorpusShapeAvailability({ manifestPath, limits: { threads: 1 } })

		expect(fromIndex.sourceKind).toBe("support-index")
		expect(fromIndex.trainRows).toBe(2)
		expect(fromIndex.byCountry.get("FR")?.get("house_number -> street -> postcode -> locality")).toBe(1)
		expect(fromIndex.byCountry.get("GB")?.get("house_number -> street -> locality -> postcode")).toBe(1)
	})

	test("keeps ordered shapes distinct despite identical tag sets and renders explicit unavailable cells when corpus is omitted", async () => {
		const runDir = scratch.path("run-order-test").toString()

		await writeLocalJSONFile(
			{
				schema: "mailwoman.exposure-shapes/v1",
				counted_from_step: 0,
				counted_to_step: 100,
				row_count: 10,
				shapes: {
					"FR|house_number -> street -> postcode -> locality": 7,
					"GB|house_number -> street -> locality -> postcode": 3,
				},
			},
			`${runDir}/exposure-shapes-100.json`
		)

		const exposure = await readRealizedShapeCounts(runDir)
		const dataset = buildShapeFrequenciesDataset(exposure, null, { releaseVersion: "12.2.0", topGlobal: 10 })

		expect(dataset.topGlobal).toHaveLength(2)
		expect(dataset.topGlobal[0]!.tagSet).toBe(dataset.topGlobal[1]!.tagSet)
		expect(dataset.topGlobal[0]!.shape).not.toBe(dataset.topGlobal[1]!.shape)
		expect(dataset.topGlobal[0]!.trainingShare).toBeCloseTo(0.7, 10)
		expect(dataset.topGlobal[1]!.trainingShare).toBeCloseTo(0.3, 10)
		expect(dataset.topGlobal[0]!.corpusRows).toBeNull()
		expect(dataset.topGlobal[0]!.corpusShare).toBeNull()

		const mdx = renderShapeFrequenciesMDX(dataset)

		expect(mdx).toContain("role: reference")

		expect(mdx).toContain("100.00% of training presentations")
		expect(mdx).toContain("Unavailable (no corpus artifact provided)")
		expect(mdx).toContain("<AddressShapeTable global />")
		expect(mdx).toContain("<AddressShapeTable />")
	})
})
