// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { readSplitAttribute, type SplitAttributeFile } from "#overlay/split/attribute"
import { PARQUET_COLUMNS, type ParquetRow } from "#parquet/schema"
import { ParquetColumnKind, writeColumnParquetFile, type ParquetColumns } from "#parquet/writers"
import { compactCorpusV9, DEFAULT_TIER2_SOURCES, type CompactionReport } from "#tools/compact-v9"
import { useScratchDir } from "#tools/test-kit"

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

	it("keeps overture in Tier 1 by default and preserves bare single-letter ES/IT units even under rareSkeletonCap", async () => {
		expect(DEFAULT_TIER2_SOURCES).not.toContain("overture")

		const inDir = scratch.path("overture-units-in")

		await makeDirectories(inDir)

		const esUnitLabels = ["B-street", "I-street", "I-street", "B-unit", "B-house_number", "B-postcode", "B-locality"]
		const esUnitTags = ["street", "unit", "house_number", "postcode", "locality"]
		const itUnitLabels = ["B-locality", "B-street", "I-street", "B-unit", "B-house_number"]
		const itUnitTags = ["locality", "street", "unit", "house_number"]
		const czUnitLabels = ["B-street", "B-unit", "B-house_number", "B-locality"]
		const czUnitTags = ["street", "unit", "house_number", "locality"]

		const overtureRows: ParquetRow[] = [
			// 5 ES rows sharing one bare single-letter unit skeleton ("calle cruz chiquita p, #, # agaete").
			...[1, 2, 3, 4, 5].map((n) =>
				makeRow({
					raw: `CALLE CRUZ CHIQUITA P, ${n}, 35480 Agaete`,
					tokens: ["CALLE", "CRUZ", "CHIQUITA", "P", String(n), "35480", "Agaete"],
					labels: esUnitLabels,
					span_tags: esUnitTags,
					span_starts: [0, 20, 23, 26, 32],
					span_ends: [19, 21, 24, 31, 38],
					country: "ES",
					locale: "es-ES",
					source: "overture",
					source_id: `overture-es-unit-${n}`,
				})
			),
			// 5 IT rows sharing one bare single-letter unit skeleton ("oristano, via cagliari a #").
			...[1, 2, 3, 4, 5].map((n) =>
				makeRow({
					raw: `Oristano, VIA CAGLIARI A ${n}`,
					tokens: ["Oristano", "VIA", "CAGLIARI", "A", String(n)],
					labels: itUnitLabels,
					span_tags: itUnitTags,
					span_starts: [0, 10, 23, 25],
					span_ends: [8, 22, 24, 26],
					country: "IT",
					locale: "it-IT",
					source: "overture",
					source_id: `overture-it-unit-${n}`,
				})
			),
			// 5 CZ rows sharing one numeric unit skeleton ("palackeho # # vimperk").
			...[1, 2, 3, 4, 5].map((n) =>
				makeRow({
					raw: `Palackeho ${n} ${370 + n}, Vimperk`,
					tokens: ["Palackeho", String(n), String(370 + n), "Vimperk"],
					labels: czUnitLabels,
					span_tags: czUnitTags,
					span_starts: [0, 10, 12, 17],
					span_ends: [9, 11, 15, 24],
					country: "CZ",
					locale: "cs-CZ",
					source: "overture",
					source_id: `overture-cz-unit-${n}`,
				})
			),
		]

		const overturePath = inDir("overture-train.parquet").toString()

		await writeColumnParquetFile(overtureRows, FIXTURE_COLUMNS, overturePath)

		await writeLocalJSONFile(
			{
				corpus_version: "v0.9.1-overture-fixture",
				schema: PARQUET_COLUMNS,
				rows_per_file: 1_000_000,
				row_group_size: 50_000,
				files: [
					{
						path: overturePath,
						source: "overture",
						split: "train",
						rows: overtureRows.length,
						sha256: await sha256File(overturePath),
					},
				],
				counts: { train: overtureRows.length, val: 0, test: 0 },
				total_rows: overtureRows.length,
			},
			inDir("MANIFEST.json")
		)

		// Default tiers treat overture as Tier 1 and keep all 15 rows untouched.
		const defaultResult = await compactCorpusV9({
			inPath: inDir,
			outDir: scratch.path("overture-default-out"),
			skeletonCap: 1,
			rareSkeletonCap: 2,
		})

		expect(defaultResult.report.sources[0]).toMatchObject({
			source: "overture",
			tier: 1,
			inputTrainRows: 15,
			keptTrainRows: 15,
			droppedSkeletonCapRows: 0,
		})

		// Even when overture is explicitly placed in Tier 2 with rareSkeletonCap=2, the 5 ES
		// and 5 IT bare single-letter unit rows stay uncapped while the 5 CZ numeric unit rows cap at 2.
		const tier2Result = await compactCorpusV9({
			inPath: inDir,
			outDir: scratch.path("overture-tier2-out"),
			skeletonCap: 1,
			rareSkeletonCap: 2,
			tier2Sources: ["overture"],
		})

		expect(tier2Result.report.sources[0]).toMatchObject({
			source: "overture",
			tier: 2,
			inputTrainRows: 15,
			keptTrainRows: 12,
			droppedSkeletonCapRows: 3,
		})

		const manifest = await readLocalJSONFile<{ files: Array<{ path: string }> }>(tier2Result.manifestPath)

		using db = await openDuckDB()

		const kept = (
			await db.runAndReadAll(
				`SELECT country, count(*) AS n FROM read_parquet('${escapeSQLString(manifest.files[0]!.path)}') GROUP BY country ORDER BY country`
			)
		).getRowObjectsJson()

		expect(kept).toEqual([
			{ country: "CZ", n: "2" },
			{ country: "ES", n: "5" },
			{ country: "IT", n: "5" },
		])
	})
})
