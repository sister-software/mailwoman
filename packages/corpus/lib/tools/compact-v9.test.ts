// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256File } from "@mailwoman/core/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { describe, expect, it } from "vitest"

import { escapeSQLString, openDuckDB } from "#parquet/duckdb"
import { PARQUET_COLUMNS, type ParquetRow } from "#parquet/schema"
import { ParquetColumnKind, writeColumnParquetFile, type ParquetColumns } from "#parquet/writers"
import { useScratchDir } from "#test-kit"
import { compactCorpusV9, type CompactionReport } from "#tools/compact-v9"
import { readSplitAttribute, type SplitAttributeFile } from "#tools/overlay/split/attribute"

const FIXTURE_COLUMNS: ParquetColumns = [
	["raw", ParquetColumnKind.String],
	["tokens", ParquetColumnKind.StringList],
	["labels", ParquetColumnKind.StringList],
	["span_starts", ParquetColumnKind.Int32List],
	["span_ends", ParquetColumnKind.Int32List],
	["span_tags", ParquetColumnKind.StringList],
	["country", ParquetColumnKind.String],
	["locale", ParquetColumnKind.String],
	["source", ParquetColumnKind.String],
	["source_id", ParquetColumnKind.String],
	["license", ParquetColumnKind.String],
	["register", ParquetColumnKind.String],
	["surface", ParquetColumnKind.String],
	["augmentation", ParquetColumnKind.String],
	["base_source_id", ParquetColumnKind.String],
]

function makeRow(overrides: Partial<ParquetRow> & { raw: string; source: string; source_id: string }): ParquetRow {
	const tokens = overrides.tokens ?? overrides.raw.split(/\s+/u)
	const labels = overrides.labels ?? tokens.map(() => "B-street")

	return {
		raw: overrides.raw,
		tokens,
		labels,
		span_starts: overrides.span_starts ?? [0],
		span_ends: overrides.span_ends ?? [overrides.raw.length],
		span_tags: overrides.span_tags ?? ["street"],
		country: overrides.country ?? "US",
		locale: overrides.locale ?? "en-US",
		source: overrides.source,
		source_id: overrides.source_id,
		license: overrides.license ?? "CC0-1.0",
		register: overrides.register ?? null,
		surface: overrides.surface ?? "publisher",
		augmentation: overrides.augmentation ?? null,
		base_source_id: overrides.base_source_id ?? null,
	}
}

describe("compactCorpusV9", () => {
	const scratch = useScratchDir("compact-v9")

	async function buildFixtureManifest() {
		const inDir = scratch.path("in")

		await makeDirectories(inDir)

		// 1. Tier-1 source (wof-admin) with a split_attribute holding val, test, and train rows.
		const wofRows: ParquetRow[] = [
			makeRow({
				raw: "Austin, TX",
				tokens: ["Austin", "TX"],
				labels: ["B-locality", "B-region"],
				span_tags: ["locality", "region"],
				span_starts: [0, 8],
				span_ends: [6, 10],
				source: "wof-admin",
				source_id: "wof-1",
			}),
			// Identical base text in Tier 1 is still kept (Tier 1 keeps 100% of canonical base rows).
			makeRow({
				raw: "Austin, TX",
				tokens: ["Austin", "TX"],
				labels: ["B-locality", "B-region"],
				span_tags: ["locality", "region"],
				span_starts: [0, 8],
				span_ends: [6, 10],
				source: "wof-admin",
				source_id: "wof-2",
			}),
			// Build-time augmented train copy — must be dropped.
			makeRow({
				raw: "austin tx",
				tokens: ["austin", "tx"],
				labels: ["B-locality", "B-region"],
				span_tags: ["locality", "region"],
				span_starts: [0, 7],
				span_ends: [6, 9],
				source: "wof-admin",
				source_id: "wof-1+drop-commas",
				augmentation: "drop-commas",
				base_source_id: "wof-1",
			}),
			// Held-out val row (even with an augmentation set) — must be preserved untouched!
			makeRow({
				raw: "portland or",
				tokens: ["portland", "or"],
				labels: ["B-locality", "B-region"],
				span_tags: ["locality", "region"],
				span_starts: [0, 9],
				span_ends: [8, 11],
				source: "wof-admin",
				source_id: "wof-val-1",
				augmentation: "case-lower",
				base_source_id: "wof-val-0",
			}),
			// Held-out test row — must be preserved untouched!
			makeRow({
				raw: "Seattle, WA",
				tokens: ["Seattle", "WA"],
				labels: ["B-locality", "B-region"],
				span_tags: ["locality", "region"],
				span_starts: [0, 9],
				span_ends: [7, 11],
				source: "wof-admin",
				source_id: "wof-test-1",
			}),
		]

		const wofPath = inDir("wof-admin.parquet").toString()

		await writeColumnParquetFile(wofRows, FIXTURE_COLUMNS, wofPath)

		const wofSHA = await sha256File(wofPath)
		const policyHash = "a".repeat(64)

		const wofAttr: SplitAttributeFile = {
			attribute: "split",
			policyHash,
			policy: { holdouts: {}, codeHash: "codehash" },
			file: { name: "wof-admin.parquet", sha256: wofSHA, rows: wofRows.length },
			counts: { train: 3, val: 1, test: 1 },
			val: ["wof-val-1"],
			test: ["wof-test-1"],
		}

		const wofAttrPath = inDir(`wof-admin.split.${policyHash}.json`).toString()

		await writeLocalJSONFile(wofAttr, wofAttrPath)

		// 2. Tier-2 source A (tiger): 5 rows on one skeleton, 1 augmented copy, and 4 rare unit rows.
		const streetLabels = ["B-house_number", "B-street", "I-street", "B-locality"]
		const streetTags = ["house_number", "street", "locality"]
		const unitLabels = ["B-house_number", "B-street", "B-unit", "I-unit"]
		const unitTags = ["house_number", "street", "unit"]

		const tigerRows: ParquetRow[] = [
			makeRow({
				raw: "100 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-1",
			}),
			makeRow({
				raw: "200 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-2",
			}),
			makeRow({
				raw: "300 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-3",
			}),
			makeRow({
				raw: "400 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-4",
			}),
			makeRow({
				raw: "500 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-5",
			}),
			// Augmented row — must be dropped.
			makeRow({
				raw: "100 main st austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "tiger",
				source_id: "tiger-1+case-lower",
				augmentation: "case-lower",
				base_source_id: "tiger-1",
			}),
			// 4 rare unit rows on one skeleton — must all be kept uncapped!
			makeRow({
				raw: "10 Oak Apt 1",
				labels: unitLabels,
				span_tags: unitTags,
				span_starts: [0, 3, 7],
				span_ends: [2, 6, 12],
				source: "tiger",
				source_id: "tiger-unit-1",
			}),
			makeRow({
				raw: "20 Oak Apt 2",
				labels: unitLabels,
				span_tags: unitTags,
				span_starts: [0, 3, 7],
				span_ends: [2, 6, 12],
				source: "tiger",
				source_id: "tiger-unit-2",
			}),
			makeRow({
				raw: "30 Oak Apt 3",
				labels: unitLabels,
				span_tags: unitTags,
				span_starts: [0, 3, 7],
				span_ends: [2, 6, 12],
				source: "tiger",
				source_id: "tiger-unit-3",
			}),
			makeRow({
				raw: "40 Oak Apt 4",
				labels: unitLabels,
				span_tags: unitTags,
				span_starts: [0, 3, 7],
				span_ends: [2, 6, 12],
				source: "tiger",
				source_id: "tiger-unit-4",
			}),
		]

		const tigerPath = inDir("tiger-train.parquet").toString()

		await writeColumnParquetFile(tigerRows, FIXTURE_COLUMNS, tigerPath)

		// 3. Tier-2 source B (usgov-nad): cross-source duplicates of tiger-1 and tiger-2.
		const nadRows: ParquetRow[] = [
			makeRow({
				raw: "  100 MAIN ST AUSTIN  ",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [2, 6, 14],
				span_ends: [5, 13, 20],
				source: "usgov-nad",
				source_id: "nad-dup-1",
			}),
			makeRow({
				raw: "200 Main St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 12],
				span_ends: [3, 11, 18],
				source: "usgov-nad",
				source_id: "nad-dup-2",
			}),
			// Distinct street skeleton in usgov-nad — kept.
			makeRow({
				raw: "77 Pine Rd Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 3, 11],
				span_ends: [2, 10, 17],
				source: "usgov-nad",
				source_id: "nad-unique-1",
			}),
		]

		const nadPath = inDir("nad-train.parquet").toString()

		await writeColumnParquetFile(nadRows, FIXTURE_COLUMNS, nadPath)

		// 4. Dedicated val file for usgov-nad — must be preserved verbatim (even with augmented copy).
		const nadValRows: ParquetRow[] = [
			makeRow({
				raw: "999 Elm St Austin",
				labels: streetLabels,
				span_tags: streetTags,
				span_starts: [0, 4, 11],
				span_ends: [3, 10, 17],
				source: "usgov-nad",
				source_id: "nad-val-1",
				augmentation: "case-upper",
				base_source_id: "nad-val-0",
			}),
		]

		const nadValPath = inDir("nad-val.parquet").toString()

		await writeColumnParquetFile(nadValRows, FIXTURE_COLUMNS, nadValPath)

		const manifest = {
			corpus_version: "v0.8.24-fixture",
			schema: PARQUET_COLUMNS,
			rows_per_file: 1_000_000,
			row_group_size: 50_000,
			files: [
				{
					path: wofPath,
					source: "wof-admin",
					rows: wofRows.length,
					sha256: wofSHA,
					split_attribute: {
						path: wofAttrPath,
						sha256: await sha256File(wofAttrPath),
						policy_hash: policyHash,
						counts: wofAttr.counts,
					},
				},
				{
					path: tigerPath,
					source: "tiger",
					split: "train",
					rows: tigerRows.length,
					sha256: await sha256File(tigerPath),
				},
				{
					path: nadPath,
					source: "usgov-nad",
					split: "train",
					rows: nadRows.length,
					sha256: await sha256File(nadPath),
				},
				{
					path: nadValPath,
					source: "usgov-nad",
					split: "val",
					rows: nadValRows.length,
					sha256: await sha256File(nadValPath),
				},
			],
			counts: { train: 16, val: 2, test: 1 },
			total_rows: 19,
		}

		await writeLocalJSONFile(manifest, inDir("MANIFEST.json"))

		return inDir
	}

	it("filters augmentations, deduplicates across Tier-2 sources, caps Tier-2 skeletons, keeps rare patterns, and preserves val/test", async () => {
		const inDir = await buildFixtureManifest()
		const outDirA = scratch.path("out-a")
		const outDirB = scratch.path("out-b")

		const resultA = await compactCorpusV9({
			inPath: inDir,
			outDir: outDirA,
			version: "v0.9.0-fixture",
			skeletonCap: 2,
		})

		const resultB = await compactCorpusV9({
			inPath: inDir,
			outDir: outDirB,
			version: "v0.9.0-fixture",
			skeletonCap: 2,
		})

		const report = await readLocalJSONFile<CompactionReport>(resultA.reportPath)

		const manifestA = await readLocalJSONFile<{
			corpus_version: string
			counts: { train: number; val: number; test: number }
			total_rows: number
			files: Array<{
				source: string
				split?: string
				path: string
				sha256: string
				rows: number
				split_attribute?: { path: string; sha256: string; counts: { train: number; val: number; test: number } }
			}>
		}>(resultA.manifestPath)

		const manifestB = await readLocalJSONFile<typeof manifestA>(resultB.manifestPath)

		// Deterministic Parquet output across runs.
		expect(manifestA.files.map((file) => file.sha256)).toEqual(manifestB.files.map((file) => file.sha256))
		expect(manifestA.corpus_version).toBe("v0.9.0-fixture")

		// Val and test rows are completely untouched across both split files and split_attribute files.
		expect(report.totals.input_val_rows).toBe(2)
		expect(report.totals.kept_val_rows).toBe(2)
		expect(report.totals.input_test_rows).toBe(1)
		expect(report.totals.kept_test_rows).toBe(1)
		expect(manifestA.counts.val).toBe(2)
		expect(manifestA.counts.test).toBe(1)

		// Augmentation rows dropped in train: 1 from wof-admin + 1 from tiger = 2.
		expect(report.totals.dropped_augmentation_rows).toBe(2)

		// Cross-source duplicates dropped across tiger/usgov-nad: 2 (100 Main St + 200 Main St).
		expect(report.totals.dropped_dedup_rows).toBe(2)

		// Skeleton cap K=2 keeps 2 of 5 unique rows on "# main st austin".
		// The 4 rare unit rows on "# oak apt #" stay uncapped, and "77 Pine Rd Austin" is kept.
		expect(report.totals.dropped_skeleton_cap_rows).toBe(3)

		// Total kept train rows: wof-admin: 2 base rows (both identical "Austin, TX" kept in Tier 1)
		// tiger + usgov-nad: 2 (# main st austin) + 4 (rare unit) + 1 (77 Pine Rd) = 7 Total train = 9.
		expect(report.totals.kept_train_rows).toBe(9)
		expect(manifestA.counts.train).toBe(9)
		expect(manifestA.total_rows).toBe(12)

		// Inspect the rewritten split_attribute file for wof-admin.
		const wofFile = manifestA.files.find((file) => file.source === "wof-admin")!

		expect(wofFile.split_attribute).toBeDefined()
		const updatedAttr = await readSplitAttribute(wofFile.split_attribute!.path)

		expect(updatedAttr.val).toEqual(["wof-val-1"])
		expect(updatedAttr.test).toEqual(["wof-test-1"])
		expect(updatedAttr.counts).toEqual({ train: 2, val: 1, test: 1 })
		expect(updatedAttr.file.sha256).toBe(wofFile.sha256)
		expect(updatedAttr.file.rows).toBe(4)

		// Read back actual Parquet rows to verify zero augmented train rows and intact rare/val/test rows.
		using db = await openDuckDB()

		const wofOut = (
			await db.runAndReadAll(`SELECT source_id, augmentation FROM read_parquet('${escapeSQLString(wofFile.path)}')`)
		).getRowObjectsJson()

		expect(wofOut.map((row) => row["source_id"])).toEqual(["wof-1", "wof-2", "wof-val-1", "wof-test-1"])

		const tier2TrainPaths = manifestA.files
			.filter((file) => file.split === "train" && (file.source === "tiger" || file.source === "usgov-nad"))
			.map((file) => `'${escapeSQLString(file.path)}'`)
			.join(", ")

		const tier2Out = (
			await db.runAndReadAll(
				`SELECT source, source_id, raw, augmentation, labels FROM read_parquet([${tier2TrainPaths}])`
			)
		).getRowObjectsJson()

		expect(tier2Out).toHaveLength(7)
		expect(tier2Out.every((row) => row["augmentation"] === null)).toBe(true)

		const unitIDs = tier2Out
			.filter((row) => String(row["source_id"]).startsWith("tiger-unit-"))
			.map((row) => String(row["source_id"]))
			.toSorted()

		expect(unitIDs).toEqual(["tiger-unit-1", "tiger-unit-2", "tiger-unit-3", "tiger-unit-4"])
		expect(tier2Out.some((row) => row["source_id"] === "nad-unique-1")).toBe(true)
	})
})
