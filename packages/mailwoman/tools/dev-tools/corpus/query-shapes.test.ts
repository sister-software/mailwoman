// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file End-to-end CLI tests for the internal `query-shapes.run.ts` dev tool.
 */

import type { ParquetRow } from "@mailwoman/corpus/parquet/schema"
import { writeParquetFile } from "@mailwoman/corpus/parquet/writers"
import type { ShapeQueryResult } from "@mailwoman/corpus/tools/query-shapes"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

const SCRIPT = resolvePath(import.meta.dirname, "query-shapes.run.ts").toString()
const root = await temporaryDirectory("mw-query-shapes-cli-")

afterAll(() => root[Symbol.asyncDispose]())

const FIXTURE_DERIVATION = { extractHash: "fixture", codeHash: "fixture", config: {} }

function execQueryShapesTool(args: readonly string[]) {
	return spawnProcessSync("node", [SCRIPT, ...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	})
}

function makeFixtureRow(
	sourceID: string,
	raw: string,
	spans: ReadonlyArray<readonly [tag: string, start: number, end: number]>
): ParquetRow {
	return {
		raw,
		tokens: raw.split(" "),
		labels: raw.split(" ").map(() => "O"),
		span_starts: spans.map((span) => span[1]),
		span_ends: spans.map((span) => span[2]),
		span_tags: spans.map((span) => span[0]),
		country: "US",
		locale: "en-US",
		source: "usgov-nad",
		source_id: sourceID,
		license: "CC0-1.0",
		register: null,
		surface: "composed",
		augmentation: null,
		base_source_id: null,
	}
}

describe("query-shapes.run.ts", () => {
	it("prints usage on --help and exits 0", () => {
		const res = execQueryShapesTool(["--help"])

		expect(res.status).toBe(0)
		expect(res.stdout).toContain("query-shapes.run.ts")
		expect(res.stdout).toContain("--mode")
		expect(res.stdout).toContain("--seed")
	})

	it("returns JSON and human-readable output and rejects unknown tags", async () => {
		const parquet = root.path("train.parquet")
		const manifest = root.path("MANIFEST.json")

		await writeParquetFile(
			[
				makeFixtureRow("nad-1#a", "10 Main St Austin", [
					["house_number", 0, 2],
					["street", 3, 7],
					["street_suffix", 8, 10],
					["locality", 11, 17],
				]),
				makeFixtureRow("nad-2#b", "Cafe 20 Oak Rd Denver 80202", [
					["venue", 0, 4],
					["house_number", 5, 7],
					["street", 8, 11],
					["street_suffix", 12, 14],
					["locality", 15, 21],
					["postcode", 22, 27],
				]),
			],
			parquet,
			FIXTURE_DERIVATION
		)

		await writeLocalJSONFile(
			{
				corpus_version: "cli-fixture-v1",
				files: [{ path: parquet.toString(), source: "usgov-nad", split: "train" }],
			},
			manifest
		)

		const jsonRun = execQueryShapesTool([
			"--manifest",
			manifest.toString(),
			"--shape",
			"house_number,street,street_suffix,locality",
			"--mode",
			"contains",
			"--country",
			"us",
			"--limit",
			"2",
			"--seed",
			"7",
			"--json",
		])

		expect(jsonRun.status).toBe(0)
		const parsed = parseJSONStrict<ShapeQueryResult>(jsonRun.stdout)

		expect(parsed.availability_scope).toBe("corpus_manifest")
		expect(parsed.query.mode).toBe("contains")
		expect(parsed.selection.order).toBe("seeded_sample")
		expect(parsed.selection.seed).toBe(7)
		expect(parsed.selection.returned_rows).toBe(2)
		expect(parsed.selection.total_matching_rows).toBe(2)
		expect(parsed.rows.map((row) => row.record_id).toSorted()).toEqual(["nad-1", "nad-2"])

		const textRun = execQueryShapesTool([
			"--manifest",
			manifest.toString(),
			"--shape",
			"house_number,street,street_suffix,locality",
			"--mode",
			"exact",
		])

		expect(textRun.status).toBe(0)
		expect(textRun.stdout).toContain("Corpus availability (not training exposure)")
		expect(textRun.stdout).toContain("10 Main St Austin")
		expect(textRun.stdout).toContain('street_suffix[8:10]="St"')

		const badTagRun = execQueryShapesTool(["--manifest", manifest.toString(), "--shape", "house_number,bogus_tag"])

		expect(badTagRun.status).not.toBe(0)
		expect(badTagRun.stderr).toContain('unknown ComponentTag(s): "bogus_tag"')
	})
})
