// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests for {@linkcode activeTrainingSources} and {@linkcode corpusSchemaInvariantsReport}.
 */

import type { ParquetRow } from "@mailwoman/corpus/parquet/schema"
import { writeParquetFile } from "@mailwoman/corpus/parquet/writers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { activeTrainingSources, corpusSchemaInvariantsReport } from "./invariants.ts"

const root = await temporaryDirectory("mw-training-schema-audit-")

afterAll(() => root[Symbol.asyncDispose]())

const FIXTURE_DERIVATION = { extractHash: "fixture", codeHash: "fixture", config: {} }

function usRow(source: string, sourceID: string, prefix: string, street: string): ParquetRow {
	const raw = `100 ${prefix} ${street}, Dumas`
	const prefixStart = 4
	const prefixEnd = prefixStart + prefix.length
	const streetStart = prefixEnd + 1
	const streetEnd = streetStart + street.length
	const tokens = raw.split(" ")

	return {
		raw,
		tokens,
		labels: tokens.map(() => "O"),
		span_starts: [0, prefixStart, streetStart],
		span_ends: [3, prefixEnd, streetEnd],
		span_tags: ["house_number", "street_prefix", "street"],
		country: "US",
		locale: "en-US",
		source,
		source_id: sourceID,
		license: "CC-BY-4.0",
		register: null,
		surface: "composed",
		augmentation: null,
		base_source_id: null,
	}
}

describe("activeTrainingSources", () => {
	it("returns sorted positive-weight sources and null when source_weights is null", () => {
		expect(
			activeTrainingSources({
				data: { corpus_dir: "/x", source_weights: { tiger: 0.5, "usgov-nad": 0, ban: 0.2 } },
			})
		).toEqual(["ban", "tiger"])

		expect(
			activeTrainingSources({
				data: { corpus_dir: "/x", source_weights: null },
			})
		).toBeNull()
	})
})

describe("corpusSchemaInvariantsReport", () => {
	it("scopes config runs to positive-weight sources and fails when an active source violates US street_prefix", async () => {
		const dir = root.path("corpus")

		await writeParquetFile([usRow("tiger", "t-1", "N", "Main St")], dir("tiger.parquet"), FIXTURE_DERIVATION)
		await writeParquetFile([usRow("usgov-nad", "n-1", "Highway", "54")], dir("nad.parquet"), FIXTURE_DERIVATION)

		await writeLocalJSONFile(
			{
				files: [
					{ path: "tiger.parquet", split: "train" },
					{ path: "nad.parquet", split: "train" },
				],
			},
			dir("MANIFEST.json")
		)

		const zeroWeighted = await corpusSchemaInvariantsReport(
			{
				data: { corpus_dir: dir.toString(), source_weights: { tiger: 1, "usgov-nad": 0 } },
			},
			{ corpusDir: dir.toString() }
		)

		expect(zeroWeighted.error).toBeNull()
		expect(zeroWeighted.report.status).toBe("pass")

		const activeStale = await corpusSchemaInvariantsReport(
			{
				data: { corpus_dir: dir.toString(), source_weights: { tiger: 0.5, "usgov-nad": 0.5 } },
			},
			{ corpusDir: dir.toString() }
		)

		expect(activeStale.error).not.toBeNull()
		expect(activeStale.error?.message).toContain("usgov-nad: 1/1")
		expect(activeStale.report.status).toBe("fail")
	})
})
