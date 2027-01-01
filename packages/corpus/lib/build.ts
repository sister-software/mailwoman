// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The corpus build, as the four phases it runs in order: adapters, align, split, parquet.
 *
 *   Each phase is its own module. This module defines their sequence and shared paths.
 *   It assembles the manifest from the phase reports.
 *
 *   With `jobs` above 1 the same phases run per source in worker processes (`#build/parallel`),
 *   and the coordinator assembles the same files from the sources' records.
 */

import { createLogger } from "@mailwoman/logger"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { heapLimitBytes } from "@mailwoman/platform-node/utils/system"
import { openSourceRightsAdmission } from "@mailwoman/source-register/corpus-inputs"
import { PathBuilder } from "path-ts"

import { defaultAdapterRegistry } from "#adapters/registry"
import { adapterRunInputs, runAdapterPhase } from "#build/adapters"
import { runAlignPhase, trainSharesOf } from "#build/align"
import { alignTotalsOf } from "#build/align/totals"
import { planWorkerBudget } from "#build/budget"
import { readSourceDecisionTable, readSourceEligibility } from "#build/eligibility"
import {
	admitParquetManifest,
	stageAdmittedManifestForResume,
	UNCHECKED_PARQUET_MANIFEST_FILE,
} from "#build/holdout-check"
import { acquireBuildLock } from "#build/lock"
import { writeBuildManifests } from "#build/manifest"
import { runParallelBuild } from "#build/parallel"
import { settlePriorWork } from "#build/prior-output"
import { streamJSONL } from "#build/rows"
import { adapterDerivations, derivationConfig, resolveCorpusSettings } from "#build/settings"
import { BuildProfile, type BuildCorpusManifest, type BuildCorpusOptions } from "#build/types"
import { corpusDirectoryName } from "#directory"
import { shuffleSplitRows, SPLIT_SHUFFLE_SALT } from "#parquet/shuffle"
import { writeParquetSplits } from "#parquet/writers"
import type { LabeledRow } from "#types"
import { defaultHoldouts, writeSplitManifestsFromLabeledFiles, type SplitName } from "#utils/split"

export * from "#build/types"

/**
 * Drive the full corpus build to completion.
 */
export async function buildCorpus(opts: BuildCorpusOptions): Promise<BuildCorpusManifest> {
	const adapters = opts.adapters ?? defaultAdapterRegistry.list()
	const settings = resolveCorpusSettings(opts)
	const { synthesize, rowsPerFile, shuffleWindow, shuffleSeed, profile, licensePolicy, resume } = settings
	const jobs = opts.jobs ?? 1
	const built_at = new Date().toISOString()

	if (!Number.isInteger(jobs) || jobs < 1) {
		throw new Error(`buildCorpus: jobs is ${jobs}; it is a positive integer, 1 for a serial build.`)
	}

	// The heap limit is reported so an out-of-memory abort can be read against it.
	const heapLimit = heapLimitBytes()
	const configured = adapters.filter((adapter) => opts.adapterInputs[adapter.id]).map((adapter) => adapter.id)

	// Refused before any work, since it depends only on the host.
	const budget = jobs > 1 ? planWorkerBudget({ jobs, hostMemoryBytes: opts.hostMemoryBytes }) : null

	opts.onProgress?.(
		"adapter-run",
		`heap limit ${(heapLimit / 1024 / 1024 / 1024).toFixed(1)} GiB, ${configured.length} adapters configured`
	)

	const logger = opts.logger ?? createLogger({ name: "corpus-build" })

	// An adapter stamps its own id into each row's `source`, so the configured
	// adapters are the sources this build will emit.
	// This check refuses an unmapped source before hours of adapter work.
	const rights = await openSourceRightsAdmission({
		context: `corpus build ${opts.corpusVersion}`,
		unshippableReason: opts.unshippableReason ?? null,
		logger,
	})

	rights.admitAll(configured)

	const outputDir = PathBuilder.from(opts.outputDir)
	const intermediateDir = outputDir("intermediate")

	await makeDirectories(outputDir, intermediateDir)

	// Held until this function returns or throws, so a second build into the same directory refuses.
	await using _lock = await acquireBuildLock(outputDir)

	const labeledPaths: Record<SplitName, PathBuilder> = {
		train: intermediateDir("labeled-train.jsonl"),
		val: intermediateDir("labeled-val.jsonl"),
		test: intermediateDir("labeled-test.jsonl"),
	}

	const sourceIDPaths: Record<SplitName, PathBuilder> = {
		train: intermediateDir("source-ids-train.txt"),
		val: intermediateDir("source-ids-val.txt"),
		test: intermediateDir("source-ids-test.txt"),
	}

	const quarantinePath = intermediateDir("quarantine.jsonl")
	const checkpointPath = intermediateDir("align-checkpoint.json")

	// Settled before any phase opens an output, because both phases overwrite unless they resume.
	await settlePriorWork(settings.priorOutput, {
		intermediateDir,
		checkpointPath,
		alignPaths: {
			...labeledPaths,
			quarantine: quarantinePath,
			"source-ids-train": sourceIDPaths.train,
			"source-ids-val": sourceIDPaths.val,
			"source-ids-test": sourceIDPaths.test,
		},
		adapterIDs: configured,
	})

	// Awaited here, so the lock is released after the build settles rather than when it starts.
	if (budget) {
		return await runParallelBuild({
			opts,
			adapters: adapters.filter((adapter) => configured.includes(adapter.id)),
			skipped: adapters.filter((adapter) => !configured.includes(adapter.id)).map((adapter) => adapter.id),
			settings,
			rights,
			outputDir,
			intermediateDir,
			builtAt: built_at,
			budget,
		})
	}

	const holdouts = defaultHoldouts()

	// The adapter phase records each run's derivation digest, and a resume compares it before reusing a run.
	const derivationFor = await adapterDerivations(
		adapters.filter((adapter) => configured.includes(adapter.id)),
		opts.adapterInputs,
		derivationConfig(settings, holdouts)
	)

	const { runs: adapterRuns, skipped } = await runAdapterPhase({
		adapters,
		adapterInputs: opts.adapterInputs,
		corpusVersion: opts.corpusVersion,
		intermediateDir,
		inputsFor: async (adapterID) => adapterRunInputs(await derivationFor(adapterID)),
		resume,
		onProgress: opts.onProgress,
	})

	const decisionTable = await readSourceDecisionTable()

	const align = await runAlignPhase({
		adapterRuns,
		corpusVersion: opts.corpusVersion,
		synthesize,
		profile,
		licensePolicy,
		excludeLicenses: settings.excludeLicenses,
		holdouts,
		trainShares: trainSharesOf(opts.adapterInputs),
		eligibility: profile === BuildProfile.ReleaseEligible ? await readSourceEligibility() : null,
		labeledPaths,
		sourceIDPaths,
		quarantinePath,
		checkpointPath,
		resume,
		onProgress: opts.onProgress,
	})

	// A row's `source` can differ from its adapter's id, so every source the align phase
	// admitted is checked again before any of its rows reach a split or a parquet file.
	rights.admitAll(align.rowsBySource.keys())

	opts.onProgress?.("split", `splitting ${align.aligned} aligned rows`)

	const splitCounts = await writeSplitManifestsFromLabeledFiles({
		labeledPaths,
		sourceIDPaths: align.sourceIDPaths,
		outputDir: outputDir("splits"),
		corpusVersion: opts.corpusVersion,
		counts: align.counts,
		holdouts,
	})

	opts.onProgress?.("parquet", "writing parquet files")

	const shuffled = (split: SplitName) =>
		shuffleSplitRows(streamJSONL<LabeledRow>(labeledPaths[split]), {
			seed: shuffleSeed,
			salt: SPLIT_SHUFFLE_SALT[split],
			window: shuffleWindow,
		})

	opts.onProgress?.(
		"parquet",
		shuffleWindow > 1
			? `shuffling each split within a ${shuffleWindow.toLocaleString("en-US")}-row window, seed ${shuffleSeed}`
			: "writing rows in arrival order (shuffle window disabled)"
	)

	const corpusDir = outputDir(corpusDirectoryName(opts.corpusVersion))

	if (resume) {
		await stageAdmittedManifestForResume(corpusDir)
	}

	// The parquet writer stages its manifest under the unchecked name,
	// and the held-out span check moves it to `MANIFEST.json` once it passes,
	// so a corpus the check refuses has no manifest a training run reads.
	const parquetManifest = await writeParquetSplits(
		{ train: shuffled("train"), val: shuffled("val"), test: shuffled("test") },
		{
			outputDir,
			corpusVersion: opts.corpusVersion,
			rowsPerFile,
			resume,
			derivationFor,
			manifestPath: corpusDir(UNCHECKED_PARQUET_MANIFEST_FILE),
		}
	)

	const holdoutCheck = await admitParquetManifest({ corpusDir, holdouts, onProgress: opts.onProgress })

	return await writeBuildManifests({
		outputDir,
		corpusVersion: opts.corpusVersion,
		builtAt: built_at,
		profile,
		licensePolicy,
		adapterRuns,
		skipped,
		splitCounts,
		holdouts,
		parquetManifest,
		holdoutCheck,
		totals: alignTotalsOf(align),
		rights,
		decisionTable,
		onProgress: opts.onProgress,
	})
}
