// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Defines the `buildCorpus` options and the profile that determines source eligibility.
 *   It also defines the top-level manifest for each build stage.
 *
 *   These sit apart from `buildCorpus` because every phase module reads them and the orchestrator imports
 *   each phase. These types live separately because placing them beside the orchestrator would make phases import it.
 */

import type { LicensePolicy, LicenseRefusalKind } from "@mailwoman/license/policy"
import type { IRuntimeLogger } from "@mailwoman/logger"
import type { SourceRightsRecord } from "@mailwoman/source-register/corpus-inputs"
import type { PathBuilderLike } from "path-ts"

import type { ParquetManifest } from "#parquet/writers"
import type { AdapterRunManifest } from "#runner"
import type { AdapterOptions, CorpusAdapter } from "#types"
import type { SplitManifest } from "#utils/split"

/**
 * Stage tags surfaced to `onProgress`.
 */
export type BuildStage = "adapter-run" | "align" | "split" | "parquet" | "manifest"

/**
 * The frozen source record's filename, beside the build's own `MANIFEST.json`.
 */
export const TRAINING_MANIFEST_FILE = "TRAINING_SOURCES.json"

/**
 * Defines the purpose of a corpus build.
 *
 * The profile determines whether a source must be eligible before its rows enter.
 *
 * `excludeLicenses` is orthogonal to this: it is a refusal rather than positive eligibility.
 */
export const BuildProfile = {
	/**
	 * Include every row an adapter yields.
	 * A measurement runs under this profile.
	 */
	Exploratory: "exploratory",
	/**
	 * Include a row only when the register marks its source eligible for ingest.
	 * A source whose terms remain unread is refused here.
	 */
	ReleaseEligible: "release-eligible",
} as const

export type BuildProfile = (typeof BuildProfile)[keyof typeof BuildProfile]

/**
 * What a build does with the work a previous build left under its output directory.
 *
 * No choice is implicit: a build that finds prior work and was given neither `Resume`
 * nor `Fresh` refuses before it opens any output.
 */
export const PriorOutput = {
	/**
	 * Refuse when the output directory holds an align checkpoint, a non-empty
	 * align output, or a finished adapter run.
	 */
	Refuse: "refuse",
	/**
	 * Reuse each finished adapter run, continue the align phase from its checkpoint,
	 * and keep the parquet files the parquet manifest records.
	 */
	Resume: "resume",
	/**
	 * Remove the checkpoint, the align outputs and every adapter manifest, then build from the start.
	 */
	Fresh: "fresh",
} as const

export type PriorOutput = (typeof PriorOutput)[keyof typeof PriorOutput]

/**
 * Per-invocation options for `buildCorpus`.
 */
export interface BuildCorpusOptions {
	/**
	 * Root output directory.
	 * Every build artifact lands beneath it.
	 */
	outputDir: PathBuilderLike

	/**
	 * Corpus version (e.g. `"0.1.0"`), stamped onto every row and into the output directory name.
	 */
	corpusVersion: string

	/**
	 * Adapters to drive, in order.
	 *
	 * @defaultValue `defaultAdapterRegistry.list()`, and an explicit list filters the run.
	 */
	adapters?: readonly CorpusAdapter[]

	/**
	 * Per-adapter `AdapterOptions` looked up by adapter id.
	 *
	 * An adapter whose id is missing is skipped and recorded in the manifest.
	 */
	adapterInputs: Record<string, AdapterOptions>

	/**
	 * Enable the synthesis pass.
	 *
	 * @defaultValue `true`, and a fixture-driven smoke test passes `false`.
	 */
	synthesize?: boolean

	/**
	 * Max rows per `.parquet` file, forwarded to `writeParquetSplits`.
	 *
	 * @defaultValue `1_000_000`
	 */
	rowsPerFile?: number

	/**
	 * Rows held in memory while shuffling each split before it is written to parquet.
	 *
	 * Rows arrive in adapter order.
	 * Within one source, that order groups rows by country.
	 *
	 * An unshuffled row group therefore holds rows from one to eleven countries in its source.
	 * A bounded epoch draw reads only those countries.
	 *
	 * @defaultValue `DEFAULT_SHUFFLE_WINDOW`, where `0` or `1` writes arrival
	 * order unchanged and consumes no random draw.
	 */
	shuffleWindow?: number

	/**
	 * Seed for {@linkcode BuildCorpusOptions.shuffleWindow}'s draw.
	 *
	 * It is fixed by default, so two builds of one input write the same row order.
	 */
	shuffleSeed?: number

	/**
	 * Reports each build stage.
	 * An error thrown from it aborts the build.
	 */
	onProgress?: (stage: BuildStage, message: string) => void

	/**
	 * Diagnostic logger for build warnings, such as `UNSHIPPABLE` source-rights notices.
	 *
	 * @defaultValue `createLogger({ name: "corpus-build" })`
	 */
	logger?: IRuntimeLogger

	/**
	 * License prefixes supplied in `--exclude-licenses`.
	 *
	 * A row whose `license` starts with one is dropped at ingest.
	 * The default excludes no prefix.
	 */
	excludeLicenses?: readonly RegExp[] | null

	/**
	 * Which rows this build admits on the evidence of their license obligations.
	 *
	 * @defaultValue `LicensePolicy.All`, admitting every row an adapter yields.
	 *
	 * A weights build that must have no share-alike obligation passes `LicensePolicy.ShareAlikeFree`.
	 */
	licensePolicy?: LicensePolicy

	/**
	 * What this corpus is being built for.
	 *
	 * @defaultValue {@linkcode BuildProfile.Exploratory}
	 */
	profile?: BuildProfile

	/**
	 * Why a local experiment admits sources whose register rows lack an elected
	 * decision permitting `transform` and `train`.
	 *
	 * Without it the build refuses such a source before any adapter runs.
	 * With it the build logs every gap and records the corpus as not shippable
	 * in {@linkcode BuildCorpusManifest.source_rights}.
	 */
	unshippableReason?: string

	/**
	 * What to do with a previous build's work under `outputDir`.
	 *
	 * @defaultValue {@linkcode PriorOutput.Refuse}
	 */
	priorOutput?: PriorOutput

	/**
	 * Worker processes the build runs at once.
	 *
	 * `1` runs every phase in this process, in the serial order this function has always used.
	 * Above `1` a coordinator runs each source's adapter, align and parquet work in
	 * worker processes, each with its own heap, DuckDB limits and temporary directory,
	 * and assembles the same corpus from their records.
	 *
	 * `planWorkerBudget` refuses a value whose workers do not fit in host memory.
	 *
	 * @defaultValue `1`
	 */
	jobs?: number

	/**
	 * Host memory the worker budget is computed from.
	 *
	 * @defaultValue the host's total memory
	 */
	hostMemoryBytes?: number

	/**
	 * Canonical bytes per align range when `jobs` is above `1`.
	 *
	 * A source whose `canonical.jsonl` is larger is aligned in contiguous ranges by several workers.
	 *
	 * @defaultValue `ALIGN_RANGE_BYTES`
	 */
	alignRangeBytes?: number

	/**
	 * Sources whose parallel-build state is deleted before a resumed build, so they're
	 * built again from their adapter run while every other finished source is reused.
	 */
	freshSources?: readonly string[]

	/**
	 * Input rows per adapter partition when `jobs` is above `1`, for an adapter that declares `inputRowCount`.
	 *
	 * @defaultValue `PARTITION_ROWS`
	 */
	partitionRows?: number

	/**
	 * Earlier builds' output directories, searched in order for each source a
	 * parallel build would otherwise build.
	 *
	 * A source whose `SOURCE_COMPLETE.json` there matches this build's derivation and settings, apart
	 * from the corpus and builder versions, is cloned into this build instead of built (`#build/reuse`).
	 */
	reuseFrom?: readonly PathBuilderLike[]

	/**
	 * Cancels a parallel build: the coordinator stops its workers, keeps every finished
	 * source's record for a later `--resume`, releases the output lock and rejects.
	 */
	signal?: AbortSignal
}

/**
 * Top-level manifest tying every stage together.
 */
export interface BuildCorpusManifest {
	corpus_version: string
	built_at: string
	adapters: AdapterRunManifest[]
	skipped_adapters: string[]
	splits: { counts: SplitManifest["counts"]; holdouts: SplitManifest["holdouts"] }
	files: { counts: ParquetManifest["counts"]; total_rows: number }
	/**
	 * The held-out span check that admitted the parquet manifest: when it ran,
	 * the declared countries it read and the files it counted.
	 *
	 * The full record, findings included, is `HOLDOUT_CHECK.json` beside the parquet manifest.
	 * A build whose check found anything wrote no top-level manifest at all.
	 */
	holdout_check: { checked_at: string; countries: string[]; files_read: number }
	quarantine_count: number
	/**
	 * Base rows failing each component rule (`componentFindings`), per `source` then rule.
	 *
	 * A row failing a rule in {@linkcode enforced_component_rules} was quarantined
	 * with reason `component-invalid:<rule>`.
	 * A row failing only the other rules was aligned, and is counted so a rule can be
	 * read against the rows it would refuse before it is enforced.
	 */
	component_findings_by_source: Record<string, Record<string, number>>
	/**
	 * The component rules this build quarantined rows for.
	 */
	enforced_component_rules: string[]
	/**
	 * The component rules this build couldn't check, because the data a rule reads wasn't
	 * on the host (`region:unknown` reads the WOF admin database).
	 *
	 * Their counts in {@linkcode component_findings_by_source} are absent rather than zero.
	 */
	unchecked_component_rules: string[]
	total_aligned_rows: number
	/**
	 * Resolved license set across all included rows (license string → row count).
	 *
	 * The model card derives its data-attribution table from it.
	 *
	 * It covers the rows this build aligned.
	 * An overlay parquet added afterwards by `corpus overlay-manifest` contains
	 * its own rows and its own licenses.
	 *
	 * The overlay corpus's `MANIFEST.json` copies this set forward without them.
	 * {@linkcode licenses_cover} records this in the artifact, so a reader deriving an attribution
	 * table from a corpus with overlays knows the set is incomplete rather than complete.
	 */
	licenses: Record<string, number>
	/**
	 * Which rows the `licenses` set was measured over.
	 *
	 * A base build writes `adapter-rows`, because no overlay had been assembled when it ran.
	 */
	licenses_cover: string
	excluded_by_license: number
	/**
	 * The policy this build admitted rows under, so a consumer can tell a corpus that
	 * was never filtered from one filtered and found clean.
	 */
	license_policy: LicensePolicy
	/**
	 * Rows refused per `LicenseRefusalKind`, summing to `excluded_by_license`.
	 *
	 * The classes rest on different evidence and a reader deciding what to do needs them apart.
	 */
	refused_by_license_kind: Record<string, number>
	/**
	 * Every distinct license value this build refused, with the class it was refused under.
	 *
	 * A build that dropped rows records the values it dropped them for rather than only the count.
	 */
	refused_license_values: Record<string, LicenseRefusalKind>
	/**
	 * Rows the license policy refused, counted per `source`.
	 *
	 * A source listed here contributed no row to this corpus, whatever `adapters[].written` reports
	 * for it: that field records what an adapter emitted, and the license filter runs after it.
	 * Model provenance is generated from what survived every filter, so a source present in corpus
	 * provenance may be absent from model provenance, and this field is where the difference reads.
	 */
	refused_rows_by_source: Record<string, number>
	/**
	 * Training draws each source's `trainShare` left out, so a reader can tell
	 * a capped source from a small one.
	 *
	 * A draw is a row the share dropped, or an augmentation it kept from running.
	 * A skipped augmentation would have written one row or none, so the count is
	 * an upper bound on the rows left out.
	 * Validation and test rows are never left out.
	 */
	train_rows_left_out_by_source: Record<string, number>
	/**
	 * Admitted rows whose license resolves to no SPDX expression.
	 * Their obligations are unknown rather than empty.
	 *
	 * Under `LicensePolicy.ResolvedOnly` this reads zero because those rows are refused instead.
	 */
	admitted_unresolved_license_rows: number
	/**
	 * The profile this build ran under, so a consumer can tell whether the corpus's sources were checked.
	 */
	profile: BuildProfile
	/**
	 * Rows dropped because the register doesn't call their source eligible.
	 *
	 * This reads zero under {@linkcode BuildProfile.Exploratory}, applying no eligibility check.
	 */
	excluded_by_eligibility: number
	/**
	 * Every source refused under {@linkcode BuildProfile.ReleaseEligible}, with the reasons the
	 * register gave, so a blocked build reports what to fix along with the fact that it stopped.
	 */
	ineligible_sources: Record<string, readonly string[]>
	/**
	 * The `contentDigest` of the `TRAINING_SOURCES.json` written beside this manifest.
	 *
	 * That file is the frozen record of which sources contributed and under which terms.
	 */
	training_manifest_digest: string
	/**
	 * Whether every source this build emitted reads only register sources whose decisions permit
	 * `transform` and `train`, and the gaps an `unshippableReason` admitted when they do not.
	 */
	source_rights: SourceRightsRecord
}
