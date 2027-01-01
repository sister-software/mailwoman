// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { defaultDuckDBMemoryLimitBytes, defaultDuckDBThreads, type DuckDBLimits, openDuckDB } from "@mailwoman/duckdb"
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import type { SourceRightsRecord } from "@mailwoman/source-register/corpus-inputs"
import { basename } from "path-ts"
import { describe, expect, it, vi } from "vitest"

import {
	assembleOverlayManifest,
	baseManifestFiles,
	RETIRED_FILES_KEYS,
	OVERLAY_PLAN_FILE,
	rerootBaseFilePath,
} from "#overlay/manifest"
import { writeParquetFile } from "#parquet/writers"
import { splitOverlaySlice } from "#tools/overlay/split/overlay"
import { gbOverlayRow as gbRow, useScratchDir } from "#tools/test-kit"
import { type EvaluationGroupPolicy, evaluationGroupPolicyIdentity } from "#utils/validation-groups"

/**
 * The `memory_limit` and `threads` each DuckDB connection reports back as it opens.
 */
const opened = vi.hoisted(() => [] as Array<{ memoryLimit: string; threads: string }>)

vi.mock("@mailwoman/duckdb", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@mailwoman/duckdb")>()

	return {
		...actual,
		openDuckDB: async (...args: Parameters<typeof actual.openDuckDB>) => {
			const db = await actual.openDuckDB(...args)

			const result = await db.runAndReadAll(
				"SELECT current_setting('memory_limit') AS memory_limit, current_setting('threads') AS threads"
			)

			const row = result.getRowObjectsJS()[0] as { memory_limit: unknown; threads: unknown }

			opened.push({ memoryLimit: String(row.memory_limit), threads: String(row.threads) })

			return db
		},
	}
})

const BASE_MANIFEST = "/mnt/corpus/versioned/v0.27.0-house-venue-intl/corpus-v0.27.0-house-venue-intl/MANIFEST.json"

/**
 * The oldest retired file-list key.
 */
const PRE_RENAME_FILES_KEY = RETIRED_FILES_KEYS.at(-1)!

/**
 * A base manifest carrying only what {@link baseManifestFiles} reads.
 */
function manifestWith(key: string, paths: readonly string[]): Parameters<typeof baseManifestFiles>[0] {
	return {
		schema: {},
		row_group_size: 50_000,
		counts: { train: 0, val: 0, test: 0 },
		total_rows: 0,
		[key]: paths.map((path) => ({ path })),
	} as Parameters<typeof baseManifestFiles>[0]
}

describe("assembleOverlayManifest", () => {
	const scratch = useScratchDir("overlay-manifest")

	/**
	 * A base manifest on disk with one file.
	 * The guard runs after this state.
	 */
	async function writeBase(): Promise<string> {
		// A string, because the overlay's `base` option is re-rooted as text.
		const path = scratch.path("MANIFEST.json").toString()

		await writeLocalJSONFile(
			{
				corpus_version: "0.1.0",
				schema: {},
				row_group_size: 50_000,
				rows_per_file: 1_000_000,
				counts: { train: 1, val: 0, test: 0 },
				total_rows: 1,
				files: [{ split: "train", path: "/data/corpus/versioned/v0.1.0/corpus-v0.1.0/train/part-0000.parquet" }],
			},
			path
		)

		return path
	}

	const overlay = (parquet: string) => ({
		base: "",
		newDir: scratch.path,
		modalRoot: "/data/corpus/versioned/v0.2.0/corpus-v0.2.0",
		version: "0.2.0",
		files: [{ parquet, source: "syn-de" }],
		note: "",
		// These fixtures use sources no register row permits.
		// The source-rights tests below run without the override.
		unshippableReason: "test fixture: overlay mechanics",
		logger: silentLogger(),
	})

	it("adds a file with a split attribute at the overlay root and counts each split from the attribute", async () => {
		const base = await writeBase()
		const input = scratch.path("part-gb-attr.parquet")

		await writeParquetFile(
			[gbRow("gb-a", "Parc Venton Close", "Camborne", "TR14 7TT"), gbRow("gb-b", "Baker Street", "London", "NW1 6XE")],
			input,
			{ extractHash: "fixture", codeHash: "fixture", config: {} }
		)

		const split = await splitOverlaySlice({ input, outputDir: scratch.path })

		await assembleOverlayManifest({
			...overlay("part-gb-attr.parquet"),
			base,
			files: [
				{ parquet: "part-gb-attr.parquet", source: "rendered-gb-os-open", splitAttribute: basename(split.attribute) },
			],
		})

		const written = await readLocalJSONFile<{
			files: Array<{ path: string; split?: string; split_attribute?: { policy_hash: string } }>
			counts: Record<string, number>
			split_decided_by: { policy_hashes: string[] }
		}>(scratch.path("MANIFEST.json").toString())

		const added = written.files.at(-1)!

		expect(added.path).toBe("/data/corpus/versioned/v0.2.0/corpus-v0.2.0/part-gb-attr.parquet")
		expect(added.split).toBeUndefined()
		expect(added.split_attribute?.policy_hash).toBe(split.policyHash)
		expect(written.split_decided_by.policy_hashes).toEqual([split.policyHash])

		expect(written.counts).toEqual({
			train: 1 + split.counts.train,
			val: split.counts.val,
			test: split.counts.test,
		})
	})

	it("keeps the base's evaluation-group record only while every row is split by the lists it names", async () => {
		const derivation = { extractHash: "fixture", codeHash: "fixture", config: {} }
		const baseInput = scratch.path("base-gb.parquet")

		const policyOver = (frozenSHA256: string): EvaluationGroupPolicy => ({
			frozen: {
				path: "groups.json",
				sha256: frozenSHA256,
				datasets: [],
				groups: new Set(["gb-frozen"]),
				addressKeys: new Set(),
			},
			validation: {
				path: "validation.json",
				sha256: "validation",
				quota: { margin: 2, minimumRows: 200, capRows: 20_000 },
				evaluationGroupsSHA256: frozenSHA256,
				groups: new Set(),
			},
		})

		const policy = policyOver("frozen")

		await writeParquetFile([gbRow("gb-e", "Baker Street", "London", "NW1 6XE")], baseInput, derivation)

		const baseSplit = await splitOverlaySlice({ input: baseInput, outputDir: scratch.path, evaluationGroups: policy })

		const record = {
			paths: { evaluationGroups: "groups.json", validationGroups: "validation.json" },
			...evaluationGroupPolicyIdentity(policy),
		}

		const base = scratch.path("BASE_MANIFEST.json").toString()

		await writeLocalJSONFile(
			{
				corpus_version: "0.1.0-retention-overlay",
				schema: {},
				row_group_size: 50_000,
				rows_per_file: 1_000_000,
				counts: baseSplit.counts,
				total_rows: baseSplit.rows,
				split_decided_by: { file: 0, attribute: "split", policy_hashes: [baseSplit.policyHash] },
				evaluation_groups: record,
				files: [
					{
						path: baseInput.toString(),
						source: "rendered-gb-os-open",
						split_attribute: {
							path: baseSplit.attribute.toString(),
							sha256: "fixture",
							policy_hash: baseSplit.policyHash,
							counts: baseSplit.counts,
						},
					},
				],
			},
			base
		)

		const input = scratch.path("part-gb-carried.parquet")

		await writeParquetFile([gbRow("gb-f", "Hope Street", "Liverpool", "L1 9BP")], input, derivation)

		const read = () => readLocalJSONFile<{ evaluation_groups?: unknown }>(scratch.path("MANIFEST.json").toString())

		const assembleUnder = async (filePolicy: EvaluationGroupPolicy) => {
			const split = await splitOverlaySlice({ input, outputDir: scratch.path, evaluationGroups: filePolicy })

			await assembleOverlayManifest({
				...overlay("part-gb-carried.parquet"),
				base,
				files: [
					{
						parquet: "part-gb-carried.parquet",
						source: "rendered-gb-os-open",
						splitAttribute: basename(split.attribute),
					},
				],
			})
		}

		await assembleUnder(policy)

		expect((await read()).evaluation_groups).toEqual(record)

		await assembleUnder(policyOver("another frozen list"))

		expect((await read()).evaluation_groups).toBeUndefined()

		await makeDirectories(scratch.path("train"))

		await writeParquetFile(
			[gbRow("gb-g", "Hope Street", "Liverpool", "L1 9BP")],
			scratch.path("train", "t.parquet"),
			derivation
		)

		await assembleOverlayManifest({
			...overlay("t.parquet"),
			base,
			files: [{ parquet: "t.parquet", source: "rendered-gb-os-open" }],
		})

		expect((await read()).evaluation_groups).toBeUndefined()
	})

	it("refuses an attribute that describes other bytes than the file beside it", async () => {
		const base = await writeBase()
		const input = scratch.path("part-gb-stale.parquet")
		const derivation = { extractHash: "fixture", codeHash: "fixture", config: {} }

		await writeParquetFile([gbRow("gb-c", "Baker Street", "London", "NW1 6XE")], input, derivation)

		const split = await splitOverlaySlice({ input, outputDir: scratch.path })

		await writeParquetFile([gbRow("gb-d", "Hope Street", "Liverpool", "L1 9BP")], input, derivation)

		await expect(
			assembleOverlayManifest({
				...overlay("part-gb-stale.parquet"),
				base,
				files: [
					{
						parquet: "part-gb-stale.parquet",
						source: "rendered-gb-os-open",
						splitAttribute: basename(split.attribute),
					},
				],
			})
		).rejects.toThrow(/Run 'mailwoman corpus split-overlay'/)
	})

	/**
	 * One overlay parquet holding the `source` and `source_id` columns `descriptor` reads.
	 */
	async function writeOverlayParquet(name: string, source: string): Promise<string> {
		using db = await openDuckDB()

		// `assembleOverlayManifest` resolves an added file at `<newDir>/<split>/<name>`.
		await makeDirectories(scratch.path("train"))

		const path = scratch.path("train", name).toString()

		await db.run(
			`COPY (SELECT '${source}' AS source, 'row-1' AS source_id) TO '${path}' (FORMAT parquet, COMPRESSION snappy)`
		)

		return name
	}

	it("refuses a manifest label the file's own source column contradicts", async () => {
		const base = await writeBase()
		const parquet = await writeOverlayParquet("part-mismatch.train.parquet", "rendered-de")

		// The loader groups rows by the column.
		// The caller's label would make the manifest disagree with the rows the run trains on.
		await expect(
			assembleOverlayManifest({
				...overlay(parquet),
				base,
				files: [{ parquet, source: "synth-german" }],
			})
		).rejects.toThrow(/holds source "rendered-de".*asked to record "synth-german"/s)
	})

	it("records the label when the file's source column agrees with it", async () => {
		const base = await writeBase()
		const parquet = await writeOverlayParquet("part-agrees.train.parquet", "rendered-de")

		await assembleOverlayManifest({
			...overlay(parquet),
			base,
			files: [{ parquet, source: "rendered-de" }],
		})

		// `assembleOverlayManifest` writes the manifest rather than returning it.
		const written = await readLocalJSONFile<{ files: Array<{ path: string; source: string; rows: number }> }>(
			scratch.path("MANIFEST.json").toString()
		)

		const added = written.files.filter((file) => file.path.endsWith("part-agrees.train.parquet"))

		expect(added).toHaveLength(1)
		expect(added[0]!.source).toBe("rendered-de")
		expect(added[0]!.rows).toBe(1)
	})

	/**
	 * A base manifest with one `rendered-gb` file in each split and one file from another source.
	 */
	async function writeBaseWithGB(): Promise<string> {
		const path = scratch.path("MANIFEST.json").toString()
		const root = "/data/corpus/versioned/v0.1.0/corpus-v0.1.0"

		await writeLocalJSONFile(
			{
				corpus_version: "0.1.0",
				schema: {},
				row_group_size: 50_000,
				rows_per_file: 1_000_000,
				counts: { train: 15, val: 2, test: 3 },
				total_rows: 20,
				files: [
					{ split: "train", rows: 10, source: "wof-admin", path: `${root}/train/part-0000.parquet` },
					{ split: "train", rows: 5, source: "rendered-gb", path: `${root}/train/part-gb.train.parquet` },
					{ split: "val", rows: 2, source: "rendered-gb", path: `${root}/val/part-gb.val.parquet` },
					{ split: "test", rows: 3, source: "rendered-gb", path: `${root}/test/part-gb.test.parquet` },
				],
			},
			path
		)

		return path
	}

	it("drops a replaced source's base files and subtracts their rows from each split", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-gb-v2.train.parquet", "rendered-gb")

		await assembleOverlayManifest({
			...overlay(parquet),
			base,
			files: [{ parquet, source: "rendered-gb" }],
			replaceSources: ["rendered-gb"],
		})

		const written = await readLocalJSONFile<{
			files: Array<{ path: string; source: string }>
			counts: { train: number; val: number; test: number }
			total_rows: number
		}>(scratch.path("MANIFEST.json").toString())

		expect(written.files.map((file) => file.path.split("/").at(-1))).toEqual([
			"part-0000.parquet",
			"part-gb-v2.train.parquet",
		])

		expect(written.counts).toEqual({ train: 11, val: 0, test: 0 })
		expect(written.total_rows).toBe(11)
	})

	it("refuses to replace a source the base does not hold", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-de.train.parquet", "rendered-de")

		await expect(
			assembleOverlayManifest({
				...overlay(parquet),
				base,
				files: [{ parquet, source: "rendered-de" }],
				replaceSources: ["rendered-de"],
			})
		).rejects.toThrow(/holds no file with source 'rendered-de'/)
	})

	it("refuses to add rendered-gb, which reads the refused Price Paid Data row, without the override", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-gb-v3.train.parquet", "rendered-gb")

		await expect(
			assembleOverlayManifest({
				...overlay(parquet),
				base,
				files: [{ parquet, source: "rendered-gb" }],
				unshippableReason: null,
			})
		).rejects.toThrow(/corpus source rendered-gb reads register source gb-property-building-1 .*refused/s)

		await expect(pathExists(scratch.path(OVERLAY_PLAN_FILE))).resolves.toBe(false)
	})

	it("refuses a base whose files name no source when its manifest carries no rights record", async () => {
		const base = await writeBase()
		const parquet = await writeOverlayParquet("part-fr.train.parquet", "ban")

		await expect(
			assembleOverlayManifest({
				...overlay(parquet),
				base,
				files: [{ parquet, source: "ban" }],
				unshippableReason: null,
			})
		).rejects.toThrow(/cannot check the corpus sources of 1 file\(s\) of base.*absent locally/s)
	})

	it("reads the source column of a base file that names no source when the base carries no rights record", async () => {
		const parquet = await writeOverlayParquet("part-fr.train.parquet", "ban")
		const baseFile = await writeOverlayParquet("part-0000.parquet", "wof-admin")
		const base = scratch.path("MANIFEST.json").toString()

		await writeLocalJSONFile(
			{
				corpus_version: "0.1.0",
				schema: {},
				row_group_size: 50_000,
				rows_per_file: 1_000_000,
				counts: { train: 1, val: 0, test: 0 },
				total_rows: 1,
				files: [{ split: "train", rows: 1, path: scratch.path("train", baseFile).toString() }],
			},
			base
		)

		await assembleOverlayManifest({
			...overlay(parquet),
			base,
			files: [{ parquet, source: "ban" }],
			unshippableReason: null,
		})

		const written = await readLocalJSONFile<{ source_rights: SourceRightsRecord }>(
			scratch.path("MANIFEST.json").toString()
		)

		expect(written.source_rights.shippable).toBe(true)
		expect(written.source_rights.sources_checked).toEqual(expect.arrayContaining(["ban", "wof-admin"]))
	})

	it("records a deletion with the rows it removes and nets them out of the split counts", async () => {
		const base = await writeBaseWithGB()
		const path = scratch.path("train", "part-de-del.train.parquet").toString()

		await makeDirectories(scratch.path("train"))

		{
			using db = await openDuckDB()

			await db.run(
				`COPY (SELECT 'rendered-de' AS source, 'de-' || i AS source_id FROM range(5) t(i)) TO '${path}' (FORMAT parquet)`
			)
		}

		await assembleOverlayManifest({
			...overlay("part-de-del.train.parquet"),
			base,
			files: [{ parquet: "part-de-del.train.parquet", source: "rendered-de" }],
			deletions: [
				{
					target: { source: "rendered-de" },
					sourceIDs: ["de-1", "de-3", "de-absent"],
					reason: "fixture",
					issue: "#2741",
				},
			],
		})

		const written = await readLocalJSONFile<{
			counts: { train: number; val: number; test: number }
			deletions: Array<{ source_ids: string[]; rows_deleted: Record<string, number>; issue: string }>
		}>(scratch.path("MANIFEST.json").toString())

		expect(written.deletions).toHaveLength(1)
		expect(written.deletions[0]!.rows_deleted).toEqual({ train: 2, val: 0, test: 0 })
		expect(written.deletions[0]!.source_ids).toEqual(["de-1", "de-3", "de-absent"])
		// The base's 15 train rows plus 5 added, less the 2 the deletion removes.
		expect(written.counts).toEqual({ train: 18, val: 2, test: 3 })
	})

	describe("DuckDB limits", () => {
		/**
		 * Assemble a version that adds a file and deletes rows from it through a sidecar,
		 * so the descriptor read, the sidecar read and the deletion tally each open a connection.
		 */
		async function assembleWithDeletion(limits?: DuckDBLimits): Promise<void> {
			const base = await writeBaseWithGB()
			const name = "part-de-lim.train.parquet"
			const path = scratch.path("train", name).toString()
			const sidecar = scratch.path("delete-ids.parquet").toString()

			await makeDirectories(scratch.path("train"))

			{
				using db = await openDuckDB()

				await db.run(
					`COPY (SELECT 'rendered-de' AS source, 'de-' || i AS source_id FROM range(5) t(i)) TO '${path}' (FORMAT parquet)`
				)

				await db.run(`COPY (SELECT 'de-2' AS source_id) TO '${sidecar}' (FORMAT parquet)`)
			}

			opened.length = 0

			// The suite shares each worker's module cache, so a file earlier in the worker
			// may have loaded the overlay modules over the real `@mailwoman/duckdb`.
			// The test reloads them here to make them open connections through the mock.
			vi.resetModules()

			const { assembleOverlayManifest: assembleThroughMock } = await import("#overlay/manifest")

			await assembleThroughMock({
				...overlay(name),
				base,
				files: [{ parquet: name, source: "rendered-de" }],
				deletions: [{ target: { source: "rendered-de" }, sourceIDsFile: sidecar, reason: "fixture", issue: "#2741" }],
				limits,
			})
		}

		it("opens every connection at the limits the caller passes", async () => {
			await assembleWithDeletion({ memoryLimitBytes: 512 * 1024 * 1024, threads: 2 })

			// The descriptor, the sidecar read and the tally.
			expect(opened.length).toBeGreaterThanOrEqual(3)
			expect(new Set(opened.map((setting) => setting.memoryLimit))).toEqual(new Set(["512.0 MiB"]))
			expect(new Set(opened.map((setting) => setting.threads))).toEqual(new Set(["2"]))
		})

		it("applies openDuckDB's stated defaults when the caller passes none", async () => {
			await assembleWithDeletion()

			const threads = String(await defaultDuckDBThreads())
			const expected = await defaultDuckDBMemoryLimitBytes()

			expect(opened.length).toBeGreaterThanOrEqual(3)

			for (const setting of opened) {
				expect(setting.threads).toBe(threads)

				const [value, unit] = setting.memoryLimit.split(" ")
				const bytes = Number(value) * (unit === "GiB" ? 1024 ** 3 : unit === "MiB" ? 1024 ** 2 : 1)

				// DuckDB rounds the value it reports, so the assertion is a band rather than an equality.
				expect(bytes).toBeGreaterThan(expected * 0.9)
				expect(bytes).toBeLessThan(expected * 1.1)
			}
		})
	})

	it("refuses a deletion that names no issue or no file of the version", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-de-del2.train.parquet", "rendered-de")

		const args = {
			...overlay(parquet),
			base,
			files: [{ parquet, source: "rendered-de" }],
		}

		await expect(
			assembleOverlayManifest({
				...args,
				deletions: [{ target: { source: "rendered-de" }, sourceIDs: ["row-1"], reason: "fixture", issue: "2741" }],
			})
		).rejects.toThrow(/spell it #<number>/)

		await expect(
			assembleOverlayManifest({
				...args,
				deletions: [{ target: { source: "nowhere" }, sourceIDs: ["row-1"], reason: "fixture", issue: "#2741" }],
			})
		).rejects.toThrow(/names no file of this version/)
	})

	it("records the overlay as not shippable when the override admits an unpermitted source", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-gb-v4.train.parquet", "rendered-gb")

		await assembleOverlayManifest({
			...overlay(parquet),
			base,
			files: [{ parquet, source: "rendered-gb" }],
			replaceSources: ["rendered-gb"],
		})

		const written = await readLocalJSONFile<{ source_rights: SourceRightsRecord }>(
			scratch.path("MANIFEST.json").toString()
		)

		expect(written.source_rights.shippable).toBe(false)

		expect(written.source_rights.gaps.map((gap) => `${gap.source}:${gap.registerSource}`)).toEqual(
			expect.arrayContaining(["rendered-gb:gb-property-building-1"])
		)
	})

	it("routes duplicate-source warnings and summary lines through the injected logger", async () => {
		const base = await writeBaseWithGB()
		const parquet = await writeOverlayParquet("part-gb-dup.train.parquet", "rendered-gb")
		const { logger, entries } = createCollectorLogger()

		await assembleOverlayManifest({
			...overlay(parquet),
			base,
			files: [{ parquet, source: "rendered-gb" }],
			logger,
		})

		const warnings = entries.filter((entry) => entry.level === "warn").map((entry) => String(entry.args[0]))
		const infos = entries.filter((entry) => entry.level === "info").map((entry) => String(entry.args[0]))

		expect(warnings).toContain("base already contains source 'rendered-gb' — is this the right base?")
		expect(warnings.some((line) => line.startsWith("UNSHIPPABLE overlay assembly 0.2.0:"))).toBe(true)
		expect(infos.some((line) => line.startsWith("wrote ") && line.endsWith("MANIFEST.json"))).toBe(true)
		expect(infos.some((line) => line.startsWith("counts: "))).toBe(true)
	})
})

describe("rerootBaseFilePath", () => {
	it("preserves versioned ancestry when a base overlay used /data/train", () => {
		expect(rerootBaseFilePath("/data/train/part-house-venue-intl-v27.parquet", BASE_MANIFEST)).toBe(
			"/data/corpus/versioned/v0.27.0-house-venue-intl/corpus-v0.27.0-house-venue-intl/train/part-house-venue-intl-v27.parquet"
		)
	})

	it("re-roots local versioned paths and leaves unrelated paths unchanged", () => {
		expect(rerootBaseFilePath("/mnt/corpus/versioned/v0.15.0/corpus-v0.15.0/train/a.parquet", BASE_MANIFEST)).toBe(
			"/data/corpus/versioned/v0.15.0/corpus-v0.15.0/train/a.parquet"
		)

		expect(rerootBaseFilePath("relative/train/a.parquet", BASE_MANIFEST)).toBe("relative/train/a.parquet")
	})
})

describe("baseManifestFiles", () => {
	it("prefers the current key when a manifest carries both", () => {
		const both = {
			...manifestWith("files", ["new.parquet"]),
			[PRE_RENAME_FILES_KEY]: [{ path: "old.parquet" }],
		} as Parameters<typeof baseManifestFiles>[0]

		expect(baseManifestFiles(both)).toEqual([{ path: "new.parquet" }])
	})

	it("REFUSES a manifest that holds no file list under any key", () => {
		// No key holds an array.
		// The manifest makes no statement about the file count.
		// An empty list would report a false absence.
		const neither = { corpus_version: "v0.0.0" } as Parameters<typeof baseManifestFiles>[0]

		expect(() => baseManifestFiles(neither)).toThrow(/holds no file list/u)
	})

	it("reads every retired file-list key, as manifests built before each rename hold them", () => {
		// Every corpus built before a rename lists its Parquet files under the old key.
		// A built corpus is an immutable artifact.
		for (const key of RETIRED_FILES_KEYS) {
			expect(baseManifestFiles(manifestWith(key, ["old.parquet"]))).toEqual([{ path: "old.parquet" }])
		}
	})

	it("answers an empty list for a manifest that declares one, because that is a measurement", () => {
		// `files: []` means the corpus holds no file.
		// The overlay assembler's requirement for a non-empty base lives in its own caller.
		expect(baseManifestFiles(manifestWith("files", []))).toEqual([])
	})

	it("REFUSES a manifest that lists one path twice, after normalizing it", () => {
		const twice = manifestWith("files", ["/c/test/part-0000.parquet", "/c/test/./part-0000.parquet"])

		expect(() => baseManifestFiles(twice)).toThrow(/lists \/c\/test\/part-0000\.parquet twice/u)
	})

	it("REFUSES a manifest that lists the same bytes under two paths", () => {
		const sameBytes = {
			...manifestWith("files", []),
			files: [
				{ path: "/c/v1/test/ban.parquet", sha256: "ab".repeat(32) },
				{ path: "/c/v2/test/ban.parquet", sha256: "ab".repeat(32) },
			],
		} as Parameters<typeof baseManifestFiles>[0]

		expect(() => baseManifestFiles(sameBytes)).toThrow(/sha256 (ab){32} twice/u)
	})

	it("refuses a repeat under the pre-rename key too", () => {
		expect(() => baseManifestFiles(manifestWith(PRE_RENAME_FILES_KEY, ["a.parquet", "a.parquet"]))).toThrow(/twice/u)
	})
})
