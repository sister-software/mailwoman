// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { buildAddressTree, orderedShapeOfTree } from "@mailwoman/core/decoder"
import { SHAPE_EXPOSURE_STATUS } from "@mailwoman/core/geocode"
import {
	createShapeExposureLookup,
	type ModelArtifactIdentity,
	SHAPE_EXPOSURE_INDEX_SCHEMA,
} from "@mailwoman/core/geocode/shape-exposure"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, test } from "vitest"

import {
	buildShapeExposureIndexFromRealizedSegments,
	buildShapeExposureIndexFromRunDir,
	discoverRealizedSegments,
	REALIZED_ROWS_SCHEMA,
	SHAPE_COUNTS_SCHEMA,
} from "./builder.ts"

const MODEL_IDENTITY: ModelArtifactIdentity = {
	model_version: "12.2.0",
	run_id: "mwrun_466cd8b5b531916388c4d76b",
	model_sha256: "bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267",
	model_md5: "2eef55657e38234e7455e825d5cbc943",
}

interface FixtureRow {
	raw: string
	country: string | null
	source: string
	span_tags: string[] | null
}

async function writeRealizedSegment(
	dir: TemporaryDirectory,
	fromStep: number,
	toStep: number,
	rows: readonly FixtureRow[],
	overrideRowCount?: number
): Promise<string> {
	const rowsFile = `exposure-realized-from-${fromStep}.rows.jsonl`
	const descFile = `exposure-realized-from-${fromStep}.rows.json`

	await writeLocalTextFile(rows.map((row) => stringifyJSON(row)).join("\n") + "\n", dir.path(rowsFile))

	const descPath = dir.path(descFile)

	await writeLocalJSONFile(
		{
			schema: REALIZED_ROWS_SCHEMA,
			rows: rowsFile,
			row_count: overrideRowCount ?? rows.length,
			label_set: "stage3-intl",
			inputs: {
				output_dir: "/data/run/checkpoints",
				corpus_dir: "/data/corpus/v0.9.3-compact",
				counted_from_step: String(fromStep),
				counted_to_step: String(toStep),
			},
		},
		descPath
	)

	return descPath.toString()
}

describe("buildShapeExposureIndexFromRealizedSegments", () => {
	test("aggregates resumed contiguous segments and matches parser AddressTree ordered shapes", async () => {
		await using dir = await temporaryDirectory("mw-shape-index-resumed-")

		const seg0 = await writeRealizedSegment(dir, 0, 1000, [
			{
				raw: "123 Main St, Austin, TX 78701",
				country: "us",
				source: "usgov-nad",
				span_tags: ["house_number", "street", "street_suffix", "locality", "region", "postcode"],
			},
			{
				raw: "22 Rue Pascal, 75005 Paris",
				country: "FR",
				source: "ban",
				span_tags: ["house_number", "street_prefix", "street", "postcode", "locality"],
			},
			{
				raw: "unkeyed row without country",
				country: null,
				source: "misc",
				span_tags: ["locality"],
			},
		])

		const seg1 = await writeRealizedSegment(dir, 1000, 2000, [
			{
				raw: "456 Oak Ave, Dallas, TX 75201",
				country: "US",
				source: "usgov-nad",
				span_tags: ["house_number", "street", "street_suffix", "locality", "region", "postcode"],
			},
			{
				raw: "75001 Paris",
				country: "FR",
				source: "ban",
				span_tags: ["postcode", "locality"],
			},
		])

		const artifact = await buildShapeExposureIndexFromRealizedSegments([seg1, seg0], {
			model: MODEL_IDENTITY,
			expectedFinalStep: 2000,
		})

		expect(artifact.schema).toBe(SHAPE_EXPOSURE_INDEX_SCHEMA)
		expect(artifact.training.final_step).toBe(2000)
		expect(artifact.training.total_consumed_rows).toBe(5)
		expect(artifact.training.counted_rows).toBe(4)
		expect(artifact.training.unkeyed_rows).toBe(1)

		expect(artifact.training.segments.map((segment) => [segment.counted_from_step, segment.counted_to_step])).toEqual([
			[0, 1000],
			[1000, 2000],
		])

		const lookup = createShapeExposureLookup(artifact)

		// Parser tree for a US street address produces the exact same canonical shape string.
		const parsedTree = buildAddressTree("123 Main St, Austin, TX 78701", [
			{ piece: "123", start: 0, end: 3, label: "B-house_number", confidence: 1 },
			{ piece: "Main", start: 4, end: 8, label: "B-street", confidence: 1 },
			{ piece: "St", start: 9, end: 11, label: "B-street_suffix", confidence: 1 },
			{ piece: "Austin", start: 13, end: 19, label: "B-locality", confidence: 1 },
			{ piece: "TX", start: 21, end: 23, label: "B-region", confidence: 1 },
			{ piece: "78701", start: 24, end: 29, label: "B-postcode", confidence: 1 },
		])

		const evaluation = lookup.evaluate({
			orderedShape: orderedShapeOfTree(parsedTree),
			inferredCountry: "US",
			servedModel: MODEL_IDENTITY,
		})

		expect(evaluation).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Observed,
			ordered_shape: "house_number -> street -> street_suffix -> locality -> region -> postcode",
			inferred_country: "US",
			consumed_rows: 2,
			observed_globally: true,
			global_consumed_rows: 2,
		})
	})

	test("refuses gaps, overlaps, missing initial segment, and truncated row streams", async () => {
		await using dir = await temporaryDirectory("mw-shape-index-invalid-")

		const seg0 = await writeRealizedSegment(dir, 0, 1000, [
			{ raw: "Austin", country: "US", source: "wof", span_tags: ["locality"] },
		])

		const segGap = await writeRealizedSegment(dir, 1500, 2000, [
			{ raw: "Paris", country: "FR", source: "wof", span_tags: ["locality"] },
		])

		const segOverlap = await writeRealizedSegment(dir, 900, 2000, [
			{ raw: "Paris", country: "FR", source: "wof", span_tags: ["locality"] },
		])

		await expect(buildShapeExposureIndexFromRealizedSegments([segGap], { model: MODEL_IDENTITY })).rejects.toThrow(
			/missing initial training segment/u
		)

		await expect(
			buildShapeExposureIndexFromRealizedSegments([seg0, segGap], { model: MODEL_IDENTITY })
		).rejects.toThrow(/missing training segment gap \[1000, 1500\)/u)

		await expect(
			buildShapeExposureIndexFromRealizedSegments([seg0, segOverlap], { model: MODEL_IDENTITY })
		).rejects.toThrow(/overlapping training segments/u)

		await using truncDir = await temporaryDirectory("mw-shape-index-trunc-")

		const truncated = await writeRealizedSegment(
			truncDir,
			0,
			500,
			[{ raw: "Austin", country: "US", source: "wof", span_tags: ["locality"] }],
			5
		)

		await expect(buildShapeExposureIndexFromRealizedSegments([truncated], { model: MODEL_IDENTITY })).rejects.toThrow(
			/read 1 rows, but .* records 5/u
		)
	})
})

describe("discoverRealizedSegments and buildShapeExposureIndexFromRunDir", () => {
	test("refuses directories with partial or unclosed realized segments", async () => {
		await using dir = await temporaryDirectory("mw-shape-index-partial-")

		await writeRealizedSegment(dir, 0, 1000, [{ raw: "Austin", country: "US", source: "wof", span_tags: ["locality"] }])
		await writeLocalTextFile("incomplete", dir.path("exposure-realized-from-1000.rows.jsonl.zst.partial"))

		await expect(discoverRealizedSegments(dir.path)).rejects.toThrow(/incomplete realized segment/u)

		await using orphanDir = await temporaryDirectory("mw-shape-index-orphan-")

		await writeRealizedSegment(orphanDir, 0, 1000, [
			{ raw: "Austin", country: "US", source: "wof", span_tags: ["locality"] },
		])

		await writeLocalTextFile("{}\n", orphanDir.path("exposure-realized-from-1000.rows.jsonl"))

		await expect(discoverRealizedSegments(orphanDir.path)).rejects.toThrow(/unclosed realized segment/u)
	})

	test("produces identical counts from realized-rows and verified shape-counts, and refuses mismatched shape-counts", async () => {
		await using dir = await temporaryDirectory("mw-shape-index-rundir-")

		await writeLocalJSONFile(
			{
				format: "mailwoman-training-record/1",
				run_id: "mwrun_466cd8b5b531916388c4d76b",
				corpus_manifest_sha256: "fe97101c260f2721abc825dc043fffaa441d98e29f0492a8281810ae49080728",
			},
			dir.path("TRAINING.json")
		)

		await writeLocalJSONFile({ step: 1000 }, dir.path("training-complete.json"))
		await writeLocalTextFile("fake-int8-onnx", dir.path("export", "model-int8.onnx"))

		await writeRealizedSegment(dir, 0, 1000, [
			{ raw: "Austin, TX", country: "US", source: "wof", span_tags: ["locality", "region"] },
			{ raw: "75001 Paris", country: "FR", source: "ban", span_tags: ["postcode", "locality"] },
		])

		await writeLocalJSONFile(
			{
				schema: SHAPE_COUNTS_SCHEMA,
				counted_from_step: 0,
				counted_to_step: 1000,
				row_count: 2,
				shapes: {
					"US|locality -> region": 1,
					"FR|postcode -> locality": 1,
				},
			},
			dir.path("exposure-shapes-1000.json")
		)

		const builtAt = "2026-12-05T18:30:00.000Z"

		const fromRows = await buildShapeExposureIndexFromRunDir(dir.path, {
			source: "realized-rows",
			model: { model_version: "12.2.0" },
			builtAt,
		})

		const fromShapeCounts = await buildShapeExposureIndexFromRunDir(dir.path, {
			source: "shape-counts",
			model: { model_version: "12.2.0" },
			builtAt,
		})

		expect(fromShapeCounts.shapes).toEqual(fromRows.shapes)
		expect(fromShapeCounts.global_counts).toEqual(fromRows.global_counts)
		expect(fromShapeCounts.by_country).toEqual(fromRows.by_country)
		expect(fromShapeCounts.model).toEqual(fromRows.model)
		expect(fromShapeCounts.model.run_id).toBe("mwrun_466cd8b5b531916388c4d76b")
		expect(fromShapeCounts.model.model_sha256).toMatch(/^[0-9a-f]{64}$/u)

		// A corrupted exposure-shapes-1000.json row_count must be rejected in shape-counts mode.
		await writeLocalJSONFile(
			{
				schema: SHAPE_COUNTS_SCHEMA,
				counted_from_step: 0,
				counted_to_step: 1000,
				row_count: 99,
				shapes: { "US|locality -> region": 99 },
			},
			dir.path("exposure-shapes-1000.json")
		)

		await expect(
			buildShapeExposureIndexFromRunDir(dir.path, { source: "shape-counts", model: { model_version: "12.2.0" } })
		).rejects.toThrow(/shape-counts verification failed/u)

		// Auto mode safely falls back to streaming the verified realized-rows file.
		const autoFallback = await buildShapeExposureIndexFromRunDir(dir.path, {
			source: "auto",
			model: { model_version: "12.2.0" },
			builtAt,
		})

		expect(autoFallback.training.total_consumed_rows).toBe(2)
	})
})
