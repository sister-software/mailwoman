// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   End-to-end corpus build: drives every registered adapter (or the filtered subset) from `--inputs`.
 *
 *   It runs synthesis and alignment.
 *   It computes the locality-holdout split and writes the final jsonl and parquet
 *   files plus per-stage manifests under `<out>/corpus-v<version>/`.
 *
 *   Adapters whose id is missing from `--inputs` are skipped and noted in the manifest.
 *   This lets the CLI handles partial builds during development.
 *
 *   `buildCorpus` prints the heap limit it has.
 */

import { isAlpha2CodeShape } from "@mailwoman/codex/country"
import { allKeyed } from "@mailwoman/core/async/promises"
import { BuildProfile, PriorOutput } from "@mailwoman/corpus/build/types"
import type { AdapterOptions } from "@mailwoman/corpus/types"
import { LicensePolicy } from "@mailwoman/license/policy"
import { createLogger } from "@mailwoman/logger"
import { createInkLogger, createInkLogSink, type InkLogRecord } from "@mailwoman/logger/ink"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { Box, Text } from "ink"
import { useEffect, useState } from "react"

import {
	isCorpusVersion,
	type CommandSpec,
	CommandTaskResult,
	type CommandComponent,
	StageLine,
	useCommandTask,
	useStageProgress,
} from "#cli-kit"

/**
 * The accepted `--license-policy` values, for the flag's validation message.
 *
 * Derived from {@linkcode LicensePolicy} so a value added there reaches the CLI.
 */
const LICENSE_POLICIES: readonly LicensePolicy[] = Object.values(LicensePolicy)

/**
 * The accepted `--profile` values, for the flag's validation message.
 *
 * Derived from {@linkcode BuildProfile} so a value added there reaches the CLI.
 */
const BUILD_PROFILES: readonly BuildProfile[] = Object.values(BuildProfile)

/**
 * `--inputs` accepts a bare path string when an adapter needs no extra options.
 *
 * An `AdapterOptions` object supplies options such as an OpenAddresses country filter or a fixture `limit`.
 */
export const spec = {
	name: "build",
	description: "Build a versioned corpus.",
	options: {
		"corpus-version": {
			type: "string",
			default: "0.1.0-dev",
			description: "Corpus version",
			validate: isCorpusVersion,
			validationMessage:
				"--corpus-version is the version alone, without the `corpus-v` prefix, as `0.7.0` or `0.7.0-de-holdout`.",
		},
		out: { type: "string", required: true, description: "Output root", deprecatedName: "output" },
		inputs: {
			type: "string",
			required: true,
			description:
				"Adapter inputs: a path to a committed record under `packages/corpus/data/builds/<version>/inputs.json`, " +
				"or a JSON map from adapter id to an input path or options object",
		},
		synthesize: { type: "boolean", default: true, description: "Enable augmentation" },
		"rows-per-file": {
			type: "number",
			default: 1_000_000,
			validate: (value) => Number.isInteger(value) && value > 0,
			validationMessage: "--rows-per-file must be a positive integer.",
			description: "Max rows per parquet file",
		},
		"shuffle-window": {
			type: "number",
			validate: (value) => Number.isInteger(value) && value >= 0,
			validationMessage: "--shuffle-window must be a non-negative integer.",
			description: "Rows held in memory while shuffling each split. 0 writes arrival order",
		},
		"shuffle-seed": {
			type: "number",
			validate: (value) => Number.isInteger(value) && value >= 0,
			validationMessage: "--shuffle-seed must be a non-negative integer.",
			description: "Seed for --shuffle-window",
		},
		profile: {
			type: "string",
			default: BuildProfile.Exploratory,
			validate: (value): boolean => BUILD_PROFILES.includes(value as BuildProfile),
			validationMessage: `--profile must be one of ${BUILD_PROFILES.join(", ")}.`,
			description:
				"Whether a row's source must be eligible for ingest before the row enters: " +
				"exploratory admits every row an adapter yields, and release-eligible admits a row only " +
				"when the address-source register marks its source eligible",
		},
		"license-policy": {
			type: "string",
			default: LicensePolicy.All,
			validate: (value): boolean => LICENSE_POLICIES.includes(value as LicensePolicy),
			validationMessage: `--license-policy must be one of ${LICENSE_POLICIES.join(", ")}.`,
			description:
				"Which rows to admit on the evidence of their license obligations: " +
				"all, share-alike-free (refuse a license carrying or mentioning share-alike), " +
				"or resolved-only (also refuse a license resolving to no SPDX expression)",
		},
		"exclude-licenses": {
			type: "string",
			description: "Comma-separated license prefixes to refuse, e.g. ODbL,CC-BY-SA",
		},
		"unshippable-reason": {
			type: "string",
			description:
				"Admit sources whose register rows lack an elected decision permitting transform and train, for a " +
				"local experiment. States why; the corpus manifest records it as not shippable",
		},
		resume: {
			type: "boolean",
			default: false,
			description:
				"Continue a previous build under --out: reuse its finished adapter runs, continue align from " +
				"align-checkpoint.json and keep the parquet files its manifest records",
		},
		fresh: {
			type: "boolean",
			default: false,
			description:
				"Delete a previous build's align checkpoint, align outputs and adapter manifests under --out " +
				"and build from the start. Without --resume or --fresh, a build refuses an --out holding prior work",
		},
		jobs: {
			type: "number",
			validate: (value) => Number.isInteger(value) && value > 0,
			validationMessage: "--jobs must be a positive integer.",
			description:
				"Worker processes to run at once (default: as many as host memory and CPUs hold). 1 builds serially " +
				"in this process; above 1 each source's adapter, align and parquet work runs in workers with their " +
				"own heap and DuckDB limits, and a --jobs whose workers do not fit in host memory is refused",
		},
		"align-range-mib": {
			type: "number",
			validate: (value) => Number.isInteger(value) && value > 0,
			validationMessage: "--align-range-mib must be a positive integer.",
			description:
				"With --jobs above 1: canonical MiB per align worker, so a larger source aligns in several byte ranges " +
				"at once (default 2048). The ranges change which worker aligns a row and never the bytes written",
		},
		"fresh-sources": {
			type: "string",
			description:
				"With --resume and --jobs above 1: comma-separated sources whose finished work is discarded and built " +
				"again, while every other finished source is reused",
		},
		"reuse-from": {
			type: "string",
			description:
				"With --jobs above 1: comma-separated earlier build --out directories. A source whose finished files there " +
				"match this build's input, code, data files and settings is cloned instead of built",
		},
	},
} as const satisfies CommandSpec

type AdapterInput = string | AdapterOptions

function isAdapterInputMap(input: unknown): input is Record<string, AdapterInput> {
	if (typeof input !== "object" || !input || Array.isArray(input)) return false

	return Object.values(input).every((value) => {
		if (typeof value === "string") return true

		if (typeof value !== "object" || value === null || Array.isArray(value)) return false

		if (!("inputPath" in value) || typeof value.inputPath !== "string") return false

		if ("outputDir" in value && value.outputDir && typeof value.outputDir !== "string") return false

		// Check the shape because a lower-case `nl` is still a string.
		// The four adapters that filter per row compare it with the row's upper-case code.
		// A lower-case value selects zero rows and reports no matches.
		if ("country" in value && value.country && !isAlpha2CodeShape(value.country)) return false

		return (
			!("limit" in value) ||
			!value.limit ||
			(typeof value.limit === "number" && Number.isInteger(value.limit) && value.limit > 0)
		)
	})
}

/**
 * Read the inline `--inputs` JSON map.
 *
 * @throws {CommandError} When the text isn't JSON, or an entry isn't an input path or options object.
 */
function readInlineAdapterInputs(
	text: string,
	parseJSONStrict: (text: string) => unknown
): Record<string, AdapterOptions> {
	let parsed: unknown

	try {
		parsed = parseJSONStrict(text)

		if (!isAdapterInputMap(parsed)) throw new TypeError("expected an adapter-id to input map")
	} catch (error) {
		throw new CommandError(`invalid --inputs JSON: ${(error as Error).message}`)
	}

	return Object.fromEntries(
		Object.entries(parsed).map(([id, value]) => [id, typeof value === "string" ? { inputPath: value } : value])
	)
}

function BuildLogLines({ entries }: { entries: readonly InkLogRecord[] }) {
	if (!entries.length) return null

	return (
		<Box flexDirection="column" marginTop={1}>
			{entries.map((entry) => (
				<Text
					key={`log-${entry.id}`}
					color={
						entry.level === "error" || entry.level === "fatal" ? "red" : entry.level === "warn" ? "yellow" : "gray"
					}
				>
					{entry.msg}
				</Text>
			))}
		</Box>
	)
}

const CorpusBuild: CommandComponent<typeof spec> = ({ options }) => {
	const progress = useStageProgress()
	const [inkSink] = useState(() => (progress.live ? createInkLogSink({ maxEntries: 50 }) : null))
	const [logEntries, setLogEntries] = useState<readonly InkLogRecord[]>([])

	useEffect(() => {
		if (!inkSink) return

		return inkSink.subscribe(() => setLogEntries(inkSink.snapshot()))
	}, [inkSink])

	const state = useCommandTask(async () => {
		const {
			json: { parseJSONStrict },
			build: { buildCorpus },
			adapters: { defaultAdapterRegistry },
			budget: { defaultBuildJobs },
			inputs: { readBuildInputs },
			license: { compileLicenseExcludes },
		} = await allKeyed({
			json: import("@mailwoman/sdk/values/json"),
			build: import("@mailwoman/corpus/build"),
			adapters: import("@mailwoman/corpus/sdk/adapters"),
			budget: import("@mailwoman/corpus/build/budget"),
			inputs: import("@mailwoman/corpus/build/inputs"),
			license: import("@mailwoman/corpus/utils/license"),
		})

		// A record's `inputPath` is data-root-relative and a JSON map's is absolute,
		// so the two forms are read by different functions rather than normalized into one.
		const adapterInputs = options.inputs.trimStart().startsWith("{")
			? readInlineAdapterInputs(options.inputs, parseJSONStrict)
			: await readBuildInputs(options.inputs).catch((error: Error) => {
					throw new CommandError(`--inputs ${options.inputs} could not be read as a build record: ${error.message}`)
				})

		if (options.resume && options.fresh) {
			throw new CommandError("--resume and --fresh are opposite choices; pass one.")
		}

		const adapters = defaultAdapterRegistry.list()
		const jobs = options.jobs ?? defaultBuildJobs()

		if (options.freshSources && !(options.resume && jobs > 1)) {
			throw new CommandError("--fresh-sources applies to a parallel build resumed with --resume and --jobs above 1.")
		}

		if (options.reuseFrom && jobs <= 1) {
			throw new CommandError("--reuse-from applies to a parallel build with --jobs above 1.")
		}

		const commaList = (value: string): string[] =>
			value
				.split(",")
				.map((entry) => entry.trim())
				.filter((entry) => entry.length > 0)

		const logger = inkSink
			? createInkLogger(inkSink, { name: "corpus-build", level: "info" })
			: createLogger({ name: "corpus-build" })

		const m = await buildCorpus({
			outputDir: options.out,
			corpusVersion: options.corpusVersion,
			adapters,
			adapterInputs,
			synthesize: options.synthesize,
			rowsPerFile: options.rowsPerFile,
			shuffleWindow: options.shuffleWindow,
			shuffleSeed: options.shuffleSeed,
			profile: options.profile as BuildProfile,
			licensePolicy: options.licensePolicy as LicensePolicy,
			excludeLicenses: options.excludeLicenses ? compileLicenseExcludes(options.excludeLicenses) : null,
			unshippableReason: options.unshippableReason,
			priorOutput: options.resume ? PriorOutput.Resume : options.fresh ? PriorOutput.Fresh : PriorOutput.Refuse,
			jobs,
			alignRangeBytes: options.alignRangeMib ? options.alignRangeMib * 1024 ** 2 : undefined,
			freshSources: options.freshSources ? commaList(options.freshSources) : undefined,
			reuseFrom: options.reuseFrom ? commaList(options.reuseFrom) : undefined,
			onProgress: progress.report,
			logger,
		})

		return {
			total: m.files.total_rows,
			aligned: m.total_aligned_rows,
			quarantined: m.quarantine_count,
			adapters: m.adapters.length,
			refusedByLicense: m.excluded_by_license,
			refusedKinds: m.refused_by_license_kind,
			unresolvedLicenseRows: m.admitted_unresolved_license_rows,
			refusedByEligibility: m.excluded_by_eligibility,
			ineligibleSources: Object.keys(m.ineligible_sources),
			unshippableSources: [...new Set(m.source_rights.gaps.map((gap) => gap.source))],
		}
	})

	if (state.status === "error") {
		return (
			<Box flexDirection="column">
				<BuildLogLines entries={logEntries} />
				<CommandTaskResult state={state} />
			</Box>
		)
	}

	if (state.status === "done") {
		const done = state.result

		return (
			<Box flexDirection="column">
				<Text>
					corpus-v{options.corpusVersion}: <Text color="green">{done.total}</Text> rows ({done.adapters} adapters,{" "}
					<Text dimColor>{done.quarantined} quarantined</Text>)
				</Text>
				<Text dimColor>
					license policy {options.licensePolicy}: {done.refusedByLicense} rows refused
					{Object.keys(done.refusedKinds).length
						? ` (${Object.entries(done.refusedKinds)
								.map(([kind, rows]) => `${kind}=${rows}`)
								.join(", ")})`
						: ""}
					, {done.unresolvedLicenseRows} admitted whose license resolves to no expression
				</Text>
				{done.ineligibleSources.length ? (
					<Text color="yellow">
						profile {options.profile}: {done.refusedByEligibility} rows refused from {done.ineligibleSources.join(", ")}
						. MANIFEST.json records each reason under `ineligible_sources`.
					</Text>
				) : null}
				{done.unshippableSources.length ? (
					<Text color="red">
						NOT SHIPPABLE: --unshippable-reason admitted {done.unshippableSources.join(", ")}, whose register rows lack
						a permission for transform and train. MANIFEST.json records each gap under `source_rights`.
					</Text>
				) : null}
				<BuildLogLines entries={logEntries} />
				<Text dimColor>{options.out}</Text>
			</Box>
		)
	}

	return (
		<Box flexDirection="column">
			<Text>building corpus-v{options.corpusVersion}…</Text>
			<StageLine progress={progress} />
			<BuildLogLines entries={logEntries} />
		</Box>
	)
}

export default CorpusBuild
