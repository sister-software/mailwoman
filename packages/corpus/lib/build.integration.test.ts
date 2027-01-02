// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicensePolicy, LicenseRefusalKind } from "@mailwoman/license/policy"
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { appendLocalTextFile, removeFile, removePath, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { committedRowLicenses } from "@mailwoman/source-register/row-license"
import { AddressRole } from "@mailwoman/source-register/types"
import type { PathBuilder } from "path-ts"
import { JSONSpliterator, TextSpliterator } from "spliterator"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { buildCorpus, BuildProfile, PriorOutput, type BuildStage } from "#build"
import type { AlignCheckpoint } from "#build/checkpoint"
import { readParquetRecord } from "#parquet/record"
import type { ParquetRow } from "#parquet/schema"
import { openParquetRowStream } from "#parquet/streams"
import type { ParquetManifest } from "#parquet/writers"
import { SourceRegister } from "#registers"
import { wofAdminAdapter } from "#sdk/adapters/wof/admin/json/adapter"
import { type CanonicalRow, type CorpusAdapter, SurfaceOrigin } from "#types"
import { compileLicenseExcludes } from "#utils/license"
import { defaultHoldouts, writeSplitManifestsFromLabeledFiles } from "#utils/split"

const fixtureRoot = workspacePath("corpus", "fixtures", "wof-admin-json")

/**
 * The fixture is Who's On First data.
 *
 * Its register row reads unchecked, so every build here passes the override.
 * The rights tests below drive the refusal itself.
 */
const FIXTURE_RIGHTS = "test fixture: Who's On First rows read for build mechanics"

let scratch: TemporaryDirectory

beforeEach(async () => {
	scratch = await temporaryDirectory("mailwoman-build-")
})

afterEach(async () => {
	await scratch[Symbol.asyncDispose]()
})

// Each test runs a whole buildCorpus over the fixture, some of them twice.
// On the self-hosted CI runners one test takes longer than the suite's 15-second default.
describe("buildCorpus end-to-end against wof-admin JSON-bundle fixture", { timeout: 120_000 }, () => {
	it("produces top-level MANIFEST.json + parquet files + splits + quarantine pile", async () => {
		const outDir = scratch.path("build")
		const stages: BuildStage[] = []

		const manifest = await buildCorpus({
			outputDir: outDir,
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: true,
			onProgress: (stage) => stages.push(stage),
		})

		expect(stages).toEqual(expect.arrayContaining(["adapter-run", "align", "split", "parquet", "manifest"]))

		expect(manifest.corpus_version).toBe("0.1.0")
		expect(manifest.adapters).toHaveLength(1)
		expect(manifest.adapters[0]!.adapter_id).toBe("wof-admin")
		expect(manifest.total_aligned_rows).toBeGreaterThan(0)
		expect(manifest.files.total_rows).toBe(manifest.total_aligned_rows)
		expect(manifest.splits.counts.train).toBeGreaterThan(0)

		const onDisk = await readLocalJSONFile<{ corpus_version: string }>(outDir("MANIFEST.json"))
		expect(onDisk.corpus_version).toBe("0.1.0")

		const corpusManifest = await readLocalJSONFile<{
			total_rows: number
			files: Array<{ split: string; format: string; path: string; rows: number }>
		}>(outDir("corpus-v0.1.0", "MANIFEST.json"))

		expect(corpusManifest.total_rows).toBe(manifest.total_aligned_rows)
		expect(corpusManifest.files.length).toBeGreaterThanOrEqual(1)

		const splitManifest = await readLocalJSONFile<{ corpus_version: string; holdouts: Record<string, string[]> }>(
			outDir("splits", "SPLIT_MANIFEST.json")
		)

		expect(splitManifest.corpus_version).toBe("0.1.0")
		expect(splitManifest.holdouts.US).toEqual(defaultHoldouts().US)

		const trainFile = corpusManifest.files.find((s) => s.split === "train")!
		expect(trainFile).toBeDefined()
		expect(trainFile.format).toBe("parquet")
		expect(trainFile.path).toMatch(/\.parquet$/)
		const firstRow = (await openParquetRowStream<ParquetRow>(trainFile.path).next()).value ?? null

		expect(firstRow).not.toBeNull()
		expect(firstRow).not.toHaveProperty("corpus_version")
		expect(firstRow).toHaveProperty("augmentation")
		expect(firstRow!.tokens).toHaveLength(firstRow!.labels.length)

		for (const file of corpusManifest.files) {
			const record = await readParquetRecord(file.path)

			expect(file.path).toMatch(new RegExp(`/store/${record!.source}/${record!.derivationHash}/data\\.parquet$`, "u"))
			expect(record!.rows).toBe(file.rows)
		}
	})

	it("trains on Vermont admin rows, because no holdout keys on a region (#2777)", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({
			outputDir: outDir,
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot, country: "US" } },
			synthesize: false,
		})

		const readVermontRows = (path: PathBuilder) =>
			JSONSpliterator.fromAsync<{ source_id: string; components: { region?: string } }>(path)
				.filter((row) => row.components.region === "Vermont")
				.toArray()

		const [trainVermont, valVermont, testVermont] = await Promise.all([
			readVermontRows(outDir("intermediate", "labeled-train.jsonl")),
			readVermontRows(outDir("intermediate", "labeled-val.jsonl")),
			readVermontRows(outDir("intermediate", "labeled-test.jsonl")),
		])

		// The fixture's Vermont rows contain no postcode, so no declared US district holds them out.
		expect([...valVermont, ...testVermont]).toEqual([])
		expect(trainVermont.length).toBeGreaterThan(0)

		const trainIDs = new Set(await TextSpliterator.fromAsync(outDir("splits", "train.txt")).toArray())

		for (const r of trainVermont) {
			expect(trainIDs.has(r.source_id)).toBe(true)
		}
	})

	it("synthesis fan-out increases row count over the non-synth path", async () => {
		const noSynth = await buildCorpus({
			outputDir: scratch.path("no-synth"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: false,
		})

		const withSynth = await buildCorpus({
			outputDir: scratch.path("with-synth"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: true,
		})

		expect(withSynth.total_aligned_rows).toBeGreaterThan(noSynth.total_aligned_rows)
	})

	it("admits every row under the exploratory profile, which asks the register nothing", async () => {
		const manifest = await buildCorpus({
			outputDir: scratch.path("exploratory"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
		})

		expect(manifest.profile).toBe(BuildProfile.Exploratory)
		expect(manifest.excluded_by_eligibility).toBe(0)
		expect(manifest.ineligible_sources).toEqual({})
		expect(manifest.total_aligned_rows).toBeGreaterThan(0)
	})

	it("admits no row under the release-eligible profile while every source's terms are unread", async () => {
		const manifest = await buildCorpus({
			outputDir: scratch.path("release-eligible"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: true,
			profile: BuildProfile.ReleaseEligible,
		})

		expect(manifest.total_aligned_rows).toBe(0)
		expect(manifest.excluded_by_eligibility).toBeGreaterThan(0)

		// A refusal is keyed by the adapter and the jurisdiction together, so one adapter reading
		// three countries records which of them went unreviewed rather than one entry for all three.
		expect(Object.keys(manifest.ineligible_sources).toSorted()).toEqual([
			"wof-admin:FR",
			"wof-admin:NL",
			"wof-admin:US",
		])

		expect(manifest.ineligible_sources["wof-admin:US"]?.[0]).toContain(
			'no register source declares "wof-admin" as its adapter in "US"'
		)
	})

	it("keeps a refused source out of the synthetic rows fanned from it", async () => {
		// An augmentation inherits its ancestor's `source`, so the eligibility check must run
		// before `synthesizeRow` for the ancestor's refusal to cover the fan-out.
		const withSynth = await buildCorpus({
			outputDir: scratch.path("release-eligible-synth"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: true,
			profile: BuildProfile.ReleaseEligible,
		})

		const withoutSynth = await buildCorpus({
			outputDir: scratch.path("release-eligible-nosynth"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: false,
			profile: BuildProfile.ReleaseEligible,
		})

		expect(withSynth.total_aligned_rows).toBe(0)
		expect(withoutSynth.total_aligned_rows).toBe(0)
		expect(withSynth.excluded_by_eligibility).toBe(withoutSynth.excluded_by_eligibility)
	})

	it("notes skipped adapters when no inputs configured", async () => {
		const manifest = await buildCorpus({
			outputDir: scratch.path("build"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: {},
		})

		expect(manifest.skipped_adapters).toContain("wof-admin")
		expect(manifest.adapters).toHaveLength(0)
		expect(manifest.total_aligned_rows).toBe(0)
	})

	it("records the license policy it ran under, so an unfiltered corpus reads apart from a clean one", async () => {
		const manifest = await buildCorpus({
			outputDir: scratch.path("build"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
		})

		expect(manifest.license_policy).toBe(LicensePolicy.All)
		expect(manifest.excluded_by_license).toBe(0)
		expect(manifest.refused_license_values).toEqual({})
		// Every fixture row is stamped `CC0-1.0`, which resolves to an expression with no obligations.
		expect(manifest.admitted_unresolved_license_rows).toBe(0)
	})

	it("admits the CC0 fixture under the share-alike-free policy", async () => {
		const all = await buildCorpus({
			outputDir: scratch.path("all"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
		})

		const free = await buildCorpus({
			outputDir: scratch.path("free"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			licensePolicy: LicensePolicy.ShareAlikeFree,
		})

		expect(free.license_policy).toBe(LicensePolicy.ShareAlikeFree)
		expect(free.excluded_by_license).toBe(0)
		expect(free.total_aligned_rows).toBe(all.total_aligned_rows)
	})

	it("refuses every row under an operator prefix and records the value it refused them for", async () => {
		const manifest = await buildCorpus({
			outputDir: scratch.path("build"),
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			excludeLicenses: compileLicenseExcludes("CC0"),
		})

		expect(manifest.excluded_by_license).toBeGreaterThan(0)

		expect(manifest.refused_by_license_kind).toEqual({
			[LicenseRefusalKind.OperatorExcluded]: manifest.excluded_by_license,
		})

		expect(manifest.refused_license_values).toEqual({ "CC0-1.0": LicenseRefusalKind.OperatorExcluded })
		expect(manifest.total_aligned_rows).toBe(0)
		// The license set records what the adapters yielded rather than what survived the refusal.
		expect(manifest.licenses["CC0-1.0"]).toBe(manifest.excluded_by_license)
	})

	it("aligns one intermediate to the same four digests twice, which is what makes a resumed align safe", async () => {
		// A resumed build reuses an adapter's canonical rows and re-runs the align phase over them.
		// That's sound only where the phase is a function of its input: the split routing,
		// the augmentation draw and the write order all have to land the same way on a second pass.
		// This pins the four files the phase writes rather than the row counts,
		// because a count matches across two runs that ordered their rows differently.
		const digests = async (outDir: PathBuilder): Promise<Record<string, string>> => {
			const named: Record<string, string> = {}

			for (const name of ["labeled-train.jsonl", "labeled-val.jsonl", "labeled-test.jsonl", "quarantine.jsonl"]) {
				const path = outDir("intermediate", name)

				named[name] = (await pathExists(path)) ? await sha256File(path) : "absent"
			}

			return named
		}

		const options = {
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: true,
		} as const

		const firstDir = scratch.path("align-1")
		const secondDir = scratch.path("align-2")

		await buildCorpus({ ...options, outputDir: firstDir })
		await buildCorpus({ ...options, outputDir: secondDir })

		const first = await digests(firstDir)

		await expect(digests(secondDir)).resolves.toEqual(first)
		// A run that wrote no labeled rows would pass a digest comparison of two empty files.
		expect(first["labeled-train.jsonl"]).not.toBe("absent")
	})
})

/**
 * An adapter that yields `rows` under its own id, as the runner requires.
 */
function rowsAdapter(
	id: string,
	register: SourceRegister,
	rows: readonly Omit<CanonicalRow, "source">[]
): CorpusAdapter {
	return {
		id,
		defaultLicense: "CC0-1.0",
		addressRole: AddressRole.Premise,
		register,
		surface: SurfaceOrigin.Attested,
		description: `fixture adapter ${id}`,
		async *rows() {
			for (const row of rows) {
				yield { ...row, source: id }
			}
		},
	}
}

// Share-alike rows (OpenStreetMap's `osm`) must stay separate from every other source's rows (#2559).
// The two sources here emit one address with the same text, components and `source_id`.
// A cross-source dedup, merge or relabel anywhere from the runner to the parquet
// writer changes what this reads back.
describe("buildCorpus keeps sources independent", { timeout: 60_000 }, () => {
	// A serial build only: a parallel build's workers load adapters from the registry,
	// and `#build/parallel.integration.test` holds the parallel bytes equal to the serial ones.
	it("writes each source's copy of one address to that source's own files, under its own license", async () => {
		const outDir = scratch.path("independent")

		const address = {
			raw: "12 Rue de la Paix 75002 Paris",
			components: { house_number: "12", street: "Rue de la Paix", postcode: "75002", locality: "Paris" },
			country: "FR",
			source_id: "shared-address-1",
		}

		// The adapters yield their rows from memory, and each source's derivation fingerprints its input path.
		const inputPath = scratch.path("input.json")

		await writeLocalJSONFile(address, inputPath)

		const manifest = await buildCorpus({
			outputDir: outDir,
			corpusVersion: "0.1.0",
			adapters: [
				rowsAdapter("osm", SourceRegister.OpenStreetMap, [{ ...address, license: "ODbL-1.0" }]),
				rowsAdapter("ban", SourceRegister.BaseAdresseNationale, [{ ...address, license: "etalab-2.0" }]),
			],
			unshippableReason: "test fixture: one invented address emitted under two source ids",
			adapterInputs: { osm: { inputPath }, ban: { inputPath } },
			synthesize: false,
			shuffleWindow: 1,
			logger: silentLogger(),
		})

		expect(manifest.total_aligned_rows).toBe(2)

		const corpusManifest = await readLocalJSONFile<ParquetManifest>(outDir("corpus-v0.1.0", "MANIFEST.json"))
		const licenses = await committedRowLicenses()
		const read: Array<{ file: string; source: string; source_id: string; license: string }> = []

		for (const file of corpusManifest.files) {
			for await (const row of openParquetRowStream<ParquetRow>(file.path)) {
				read.push({ file: file.source!, source: row.source, source_id: row.source_id, license: row.license })
			}
		}

		expect(read.toSorted((a, b) => a.source.localeCompare(b.source))).toEqual([
			{ file: "ban", source: "ban", source_id: "shared-address-1", license: licenses.licenseOf("ban") },
			{ file: "osm", source: "osm", source_id: "shared-address-1", license: "ODbL-1.0" },
		])
	})
})

// Each test runs two builds, so the block takes the end-to-end tests' limit.
describe("buildCorpus resume", { timeout: 120_000 }, () => {
	const options = {
		corpusVersion: "0.1.0",
		adapters: [wofAdminAdapter],
		unshippableReason: FIXTURE_RIGHTS,
		adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
		synthesize: true,
	} as const

	const alignDigests = async (outDir: PathBuilder): Promise<Record<string, string>> => {
		const named: Record<string, string> = {}

		for (const name of ["labeled-train.jsonl", "labeled-val.jsonl", "labeled-test.jsonl", "quarantine.jsonl"]) {
			const path = outDir("intermediate", name)

			named[name] = (await pathExists(path)) ? await sha256File(path) : "absent"
		}

		return named
	}

	const parquetManifest = (outDir: PathBuilder) =>
		readLocalJSONFile<ParquetManifest>(outDir("corpus-v0.1.0", "MANIFEST.json"))

	it("reuses the aligned rows and the parquet files a finished build recorded", async () => {
		const outDir = scratch.path("build")
		const first = await buildCorpus({ ...options, outputDir: outDir })
		const firstParquet = await parquetManifest(outDir)
		const firstDigests = await alignDigests(outDir)

		const checkpoint = await readLocalJSONFile<AlignCheckpoint>(outDir("intermediate", "align-checkpoint.json"))

		expect(checkpoint.completed_adapters).toEqual(["wof-admin"])
		expect(checkpoint.aligned).toBe(first.total_aligned_rows)
		expect(checkpoint.offsets.train).toBe((await statPath(outDir("intermediate", "labeled-train.jsonl"))).size)

		const stages: string[] = []

		const second = await buildCorpus({
			...options,
			outputDir: outDir,
			priorOutput: PriorOutput.Resume,
			onProgress: (_stage, message) => stages.push(message),
		})

		expect(stages.some((message) => message.startsWith("resumed align after wof-admin"))).toBe(true)
		expect(second.total_aligned_rows).toBe(first.total_aligned_rows)
		expect(second.splits.counts).toEqual(first.splits.counts)
		expect(second.files.total_rows).toBe(first.files.total_rows)

		const secondParquet = await parquetManifest(outDir)

		expect(secondParquet.files.map((file) => file.sha256)).toEqual(firstParquet.files.map((s) => s.sha256))
		await expect(alignDigests(outDir)).resolves.toEqual(firstDigests)
	})

	it("sorts the ids align recorded into the split files a parse of the labeled rows writes", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const checkpoint = await readLocalJSONFile<AlignCheckpoint>(outDir("intermediate", "align-checkpoint.json"))

		expect(checkpoint.source_id_offsets?.train).toBe(
			(await statPath(outDir("intermediate", "source-ids-train.txt"))).size
		)

		const reparsed = scratch.path("reparsed")

		await writeSplitManifestsFromLabeledFiles({
			labeledPaths: {
				train: outDir("intermediate", "labeled-train.jsonl"),
				val: outDir("intermediate", "labeled-val.jsonl"),
				test: outDir("intermediate", "labeled-test.jsonl"),
			},
			outputDir: reparsed,
			corpusVersion: "0.1.0",
			counts: { train: 0, val: 0, test: 0 },
		})

		for (const name of ["train.txt", "val.txt", "test.txt"]) {
			await expect(sha256File(outDir("splits", name))).resolves.toBe(await sha256File(reparsed(name)))
		}

		expect((await statPath(outDir("splits", "train.txt"))).size).toBeGreaterThan(0)
	})

	it("reads the ids from the labeled rows when the checkpoint predates the id lists", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const before = await sha256File(outDir("splits", "train.txt"))
		const checkpointPath = outDir("intermediate", "align-checkpoint.json")
		const { source_id_offsets: _offsets, ...older } = await readLocalJSONFile<AlignCheckpoint>(checkpointPath)

		await writeLocalJSONFile(older, checkpointPath)

		for (const split of ["train", "val", "test"]) {
			await removePath(outDir("intermediate", `source-ids-${split}.txt`))
		}

		await removePath(outDir("splits"))
		await buildCorpus({ ...options, outputDir: outDir, priorOutput: PriorOutput.Resume })

		await expect(sha256File(outDir("splits", "train.txt"))).resolves.toBe(before)
		await expect(pathExists(outDir("intermediate", "source-ids-train.txt"))).resolves.toBe(false)
	})

	it("discards bytes written past the checkpoint rather than appending after them", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const trainPath = outDir("intermediate", "labeled-train.jsonl")
		const before = await sha256File(trainPath)

		// Stands for the rows an interrupted adapter wrote after the last checkpoint.
		// The checkpoint's accumulators do not count them, so a resume that appended would
		// report fewer rows than the file holds and every later reader would accept that count.
		await appendLocalTextFile(`${stringifyJSON({ raw: "partial row from an interrupted run" })}\n`, trainPath)

		await expect(sha256File(trainPath)).resolves.not.toBe(before)

		await buildCorpus({ ...options, outputDir: outDir, priorOutput: PriorOutput.Resume })

		await expect(sha256File(trainPath)).resolves.toBe(before)
	})

	it("refuses to resume under align settings the checkpoint was not written under", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		await expect(
			buildCorpus({ ...options, outputDir: outDir, synthesize: false, priorOutput: PriorOutput.Resume })
		).rejects.toThrow(/resume refused.*align-checkpoint\.json/s)
	})

	it("refuses to resume onto an adapter run made from other adapter options", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		await expect(
			buildCorpus({
				...options,
				adapterInputs: { "wof-admin": { inputPath: fixtureRoot, country: "US" } },
				outputDir: outDir,
				priorOutput: PriorOutput.Resume,
			})
		).rejects.toThrow(/resume refused for wof-admin.*other inputs/s)
	})

	it("refuses to resume when a recorded parquet file is no longer on disk", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const recorded = (await parquetManifest(outDir)).files[0]!

		await removeFile(recorded.path)
		await removePath(outDir("intermediate", "align-checkpoint.json"))

		await expect(buildCorpus({ ...options, outputDir: outDir, priorOutput: PriorOutput.Resume })).rejects.toThrow(
			/resume refused.*no file sits at that path/s
		)
	})

	const intermediateSizes = async (outDir: PathBuilder): Promise<Record<string, number | null>> => {
		const sizes: Record<string, number | null> = {}

		for (const name of [
			"labeled-train.jsonl",
			"labeled-val.jsonl",
			"labeled-test.jsonl",
			"quarantine.jsonl",
			"align-checkpoint.json",
			"wof-admin/canonical.jsonl",
			"wof-admin/MANIFEST.json",
		]) {
			const path = outDir("intermediate", ...name.split("/"))

			sizes[name] = (await pathExists(path)) ? (await statPath(path)).size : null
		}

		return sizes
	}

	it("refuses a rerun into an output holding a checkpoint and leaves every file as it was", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const before = await intermediateSizes(outDir)
		const trainDigest = await sha256File(outDir("intermediate", "labeled-train.jsonl"))

		expect(before["labeled-train.jsonl"]).toBeGreaterThan(0)

		await expect(buildCorpus({ ...options, outputDir: outDir })).rejects.toThrow(
			/corpus build refused.*align-checkpoint\.json records 1 aligned adapters: wof-admin.*labeled-train\.jsonl: [\d,]+ bytes.*--resume.*--fresh/s
		)

		await expect(intermediateSizes(outDir)).resolves.toEqual(before)
		await expect(sha256File(outDir("intermediate", "labeled-train.jsonl"))).resolves.toBe(trainDigest)
	})

	it("refuses a rerun when only a finished adapter run is present", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		for (const name of ["labeled-train.jsonl", "labeled-val.jsonl", "labeled-test.jsonl", "quarantine.jsonl"]) {
			await removePath(outDir("intermediate", name))
		}

		await removePath(outDir("intermediate", "align-checkpoint.json"))

		const before = await intermediateSizes(outDir)

		await expect(buildCorpus({ ...options, outputDir: outDir })).rejects.toThrow(/adapter run wof-admin/)
		await expect(intermediateSizes(outDir)).resolves.toEqual(before)
	})

	it("continues from the checkpoint on a resume rather than aligning a completed adapter again", async () => {
		const outDir = scratch.path("build")

		await buildCorpus({ ...options, outputDir: outDir })

		const before = await intermediateSizes(outDir)
		const stages: string[] = []

		await buildCorpus({
			...options,
			outputDir: outDir,
			priorOutput: PriorOutput.Resume,
			onProgress: (_stage, message) => stages.push(message),
		})

		expect(stages.some((message) => message.startsWith("resumed wof-admin"))).toBe(true)
		expect(stages.some((message) => message.startsWith("aligning wof-admin"))).toBe(false)

		const after = await intermediateSizes(outDir)

		expect(after["labeled-train.jsonl"]).toBe(before["labeled-train.jsonl"])
		expect(after["wof-admin/canonical.jsonl"]).toBe(before["wof-admin/canonical.jsonl"])
	})

	it("deletes the prior work and builds from the start under an explicit fresh choice", async () => {
		const outDir = scratch.path("build")

		const first = await buildCorpus({ ...options, outputDir: outDir })
		const trainPath = outDir("intermediate", "labeled-train.jsonl")
		const digest = await sha256File(trainPath)

		// Append a row that a fresh build must not keep.
		await appendLocalTextFile(`${stringifyJSON({ raw: "row from the earlier build" })}\n`, trainPath)

		const stages: string[] = []

		const second = await buildCorpus({
			...options,
			outputDir: outDir,
			priorOutput: PriorOutput.Fresh,
			onProgress: (_stage, message) => stages.push(message),
		})

		expect(stages.some((message) => message.startsWith("aligning wof-admin"))).toBe(true)
		expect(stages.some((message) => message.startsWith("resumed"))).toBe(false)
		expect(second.total_aligned_rows).toBe(first.total_aligned_rows)
		await expect(sha256File(trainPath)).resolves.toBe(digest)
	})
})

// Who's On First's committed decision is elected, so these tests refuse its
// register row in a copy of the register.
// They measure how a build treats a refused row, regardless of the committed decision.
vi.mock("@mailwoman/source-register/register", async (importOriginal) => {
	const original = await importOriginal<typeof import("@mailwoman/source-register/register")>()

	return {
		...original,
		// The worker shares this mocked module with later test files, so it reads the path a caller names.
		readAddressSourceRegister: async (...args: Parameters<typeof original.readAddressSourceRegister>) => {
			const register = await original.readAddressSourceRegister(...args)

			if (!refuseWhosOnFirst.active) return register

			const license = register.sources.find((row) => row.sourceID === "us-geodata-aggregate-2")?.license

			return {
				...register,
				licenses: register.licenses.map((decision) =>
					decision.licenseID === license
						? { ...decision, state: "refused" as const, refusedBecause: "test fixture refusal" }
						: decision
				),
			}
		},
	}
})

const refuseWhosOnFirst = vi.hoisted(() => ({ active: false }))

describe("buildCorpus source rights", { timeout: 120_000 }, () => {
	// The suite runs with `isolate: false`, so a file earlier in the worker may
	// already have loaded `#build` over the real register.
	// The test reloads it here so the module reads the register through the mock above.
	let buildWithMockedRegister: typeof buildCorpus

	beforeAll(async () => {
		vi.resetModules()
		buildWithMockedRegister = (await import("#build")).buildCorpus
	})

	beforeEach(() => {
		refuseWhosOnFirst.active = true
	})

	afterEach(() => {
		refuseWhosOnFirst.active = false
	})

	it("refuses a source whose register row lacks a transform and train permission before any adapter runs", async () => {
		const outDir = scratch.path("refused")

		await expect(
			buildWithMockedRegister({
				outputDir: outDir,
				corpusVersion: "0.1.0",
				adapters: [wofAdminAdapter],
				adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			})
		).rejects.toThrow(
			/corpus source wof-admin reads register source us-geodata-aggregate-2 .*refused.*transform and train/s
		)

		await expect(pathExists(outDir("intermediate", "labeled-train.jsonl"))).resolves.toBe(false)
		await expect(pathExists(outDir("MANIFEST.json"))).resolves.toBe(false)
	})

	it("records the corpus as not shippable when the override admits the source", async () => {
		const outDir = scratch.path("override")
		const { logger, entries } = createCollectorLogger()

		const manifest = await buildWithMockedRegister({
			outputDir: outDir,
			corpusVersion: "0.1.0",
			adapters: [wofAdminAdapter],
			unshippableReason: FIXTURE_RIGHTS,
			adapterInputs: { "wof-admin": { inputPath: fixtureRoot } },
			synthesize: false,
			logger,
		})

		expect(manifest.source_rights.shippable).toBe(false)
		expect(manifest.source_rights.unshippable_reason).toBe(FIXTURE_RIGHTS)
		expect(manifest.source_rights.gaps.map((gap) => gap.registerSource)).toContain("us-geodata-aggregate-2")
		expect((await readLocalJSONFile<typeof manifest>(outDir("MANIFEST.json"))).source_rights.shippable).toBe(false)

		const warnings = entries.filter((entry) => entry.level === "warn").map((entry) => String(entry.args[0]))

		expect(warnings).toHaveLength(1)

		expect(warnings[0]).toMatch(
			/^UNSHIPPABLE corpus build 0\.1\.0: corpus source wof-admin reads register source us-geodata-aggregate-2 .*the decision is refused: test fixture refusal \(override: test fixture: Who's On First rows read for build mechanics\)$/
		)
	})
})
