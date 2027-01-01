// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `data pull` installs published artifacts.
 *
 *   It plans the request with the same planner `setup` reads, prints the plan's terms, sizes, disk
 *   and activation changes, and with `--dry-run` stops there without network access or data writes.
 *   Otherwise it executes the plan: each artifact is acquired with a receipt into
 *   the data root's staging area, verified, sealed and installed, and a bundle whose
 *   readers consult the active selection is activated by one atomic replacement of
 *   `active.json` once every artifact of the bundle is installed.
 *
 *   On a terminal, each download redraws one line with a bar, its bytes, total,
 *   percent, rate and time remaining.
 *   Without a terminal, the same line is written to stderr at every tenth of the transfer.
 *
 *   Each bundle's terms print first as a summary: the recorded expression, the publishers,
 *   the first sentence of each condition, and the number of open rights questions.
 *   `--terms` prints the full prose.
 *
 *   It never builds from source.
 *   For a request with no published artifact, it prints the build as a separate command.
 */

import { DATA_POLICY_RULES, dataPolicyRuleOf, parseDataPolicy } from "@mailwoman/license/refusals"
import { createConsoleLogger, type IRuntimeLogger } from "@mailwoman/logger"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { Box, Text, useApp } from "ink"
import { type ReactElement, useEffect, useState } from "react"

import {
	type Check,
	CheckList,
	type CommandSpec,
	CommandTaskResult,
	type CommandComponent,
	mailwomanCommandPrefix,
	ProgressLines,
	TransferProgress,
	useCommandTask,
	useProgressFeed,
	useStageProgress,
	writeRawStdout,
} from "#cli-kit"
import { BundlePicker } from "#cli/kit/bundle-picker"
import { installedBundleNames } from "#data/catalog/ceiling"
import { ArtifactOutcome, type ArtifactResult, executeInstallation } from "#data/install"
import {
	describePlannedArtifact,
	describePlanSummary,
	type InstallationPlan,
	planInstallation,
	type PlanProblem,
	planProblems,
	ProblemKind,
} from "#data/install/plan"
import { BUNDLES, type BundleRightsSummary, type DataBundle, summarizeBundleRights } from "#data/published/bundles"
import { type LoadedPublishedCatalog, loadPublishedCatalog } from "#data/published/catalog"
import { readConfiguredKey } from "#data/published/licensed"
import { $public } from "#env"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "pull",
	description: "Install published data bundles (interactive picker when run with no arguments on a terminal)",
	positionals: [
		{
			name: "bundle",
			required: false,
			multiple: true,
			description: `Bundle name(s) to pull: ${Object.keys(BUNDLES).join(", ")} (omit on a terminal for interactive selection)`,
		},
	],
	options: {
		"dry-run": {
			type: "boolean",
			default: false,
			description: "Print the installation plan without network access or data writes",
		},
		only: {
			type: "string",
			hint: "pattern",
			description: "Only pull artifacts whose path or state slug matches this substring (e.g. --only nh)",
		},
		force: {
			type: "boolean",
			default: false,
			description: "Re-download even when a local copy already appears present",
		},
		"data-root": {
			type: "string",
			hint: "dir",
			description: "Override the data root directory ($MAILWOMAN_DATA_ROOT or built-in default)",
		},
		host: {
			type: "string",
			hint: "url",
			validate: (value: string) => URL.canParse(value),
			description: "Mirror or private-registry base URL serving the same object keys (default: public bucket)",
		},
		policy: {
			type: "string",
			hint: "rules",
			multiple: true,
			description:
				`Data-license policy: standard, strict, or comma-separated rules (${DATA_POLICY_RULES.join(" / ")}). ` +
				"Repeatable ($MAILWOMAN_DATA_POLICY)",
		},
		terms: {
			type: "boolean",
			default: false,
			description: "Print each bundle's full license terms, conditions, and open rights questions",
		},
		json: {
			type: "boolean",
			default: false,
			description: "Emit the plan, problems, and per-artifact outcomes as JSON",
		},
	},
	examples: [
		"mailwoman data pull places",
		"mailwoman data pull us --only nh",
		"mailwoman data pull places --dry-run --terms",
	],
} as const satisfies CommandSpec

/**
 * One bundle's terms as the pull prints them before its checks.
 */
interface BundleTerms {
	bundle: string
	summary: BundleRightsSummary
	/**
	 * The full rights lines, present when `--terms` asked for them.
	 */
	full: string[] | null
	/**
	 * What copies of the bundle already on disk record.
	 * With `--terms`, it also covers the artifacts not on disk.
	 */
	onDisk: string[]
	/**
	 * The command that prints the full terms, as the reader would type it.
	 */
	termsCommand: string
}

interface PullResult {
	ok: boolean
	terms: BundleTerms[]
	checks: Check[]
	/**
	 * The structured result `--json` prints: the plan's problems by kind, each artifact's
	 * outcome with its problem kind, and the generation written.
	 */
	report: {
		dataRoot: string
		basedOnGeneration: number | null
		problems: PlanProblem[]
		artifacts: Array<{ bundle: string; remotePath: string; action: string; destination: string }>
		results: ArtifactResult[]
		generation: number | null
		activationError: string | null
		cancelled: boolean
	}
}

/**
 * Each known bundle's terms: the summary, and with `fullTerms` the complete prose
 * and a line for artifacts not yet on disk.
 */
function planTerms(plan: InstallationPlan, fullTerms: boolean, command: string): BundleTerms[] {
	return plan.bundles.flatMap((bundle) =>
		bundle.bundle
			? [
					{
						bundle: bundle.name,
						summary: summarizeBundleRights(bundle.bundle),
						full: fullTerms ? bundle.terms : null,
						onDisk: fullTerms ? bundle.artifactTerms : bundle.artifactTermsOnDisk,
						termsCommand: `${command} data pull ${bundle.name} --dry-run --terms`,
					},
				]
			: []
	)
}

/**
 * The plan's checks: each bundle's problems, refusals and access, its artifacts,
 * then the transfer, disk and dependency summary.
 */
function planChecks(plan: InstallationPlan, dryRun: boolean): { ok: boolean; checks: Check[] } {
	const checks: Check[] = []
	let ok = true

	for (const bundle of plan.bundles) {
		for (const problem of bundle.problems) {
			ok = false
			checks.push({ ok: false, check: `${bundle.name}: ${ProblemKind.Unavailable}`, detail: problem })
		}

		for (const { subject, finding } of bundle.refusals) {
			ok = false

			checks.push({
				ok: false,
				check: `${bundle.name}: blocked by --policy ${dataPolicyRuleOf(finding.refusal)}`,
				detail: `${finding.reason} (${subject})`,
			})
		}

		if (bundle.access?.kind === "refused") {
			ok = false

			for (const line of bundle.access.lines) {
				checks.push({ ok: false, check: `${bundle.name}: ${ProblemKind.InsufficientAccess}`, detail: line })
			}
		}

		if (!dryRun) continue

		for (const artifact of bundle.artifacts) {
			checks.push({
				ok: true,
				check: `${bundle.name}: ${artifact.artifact.remotePath}`,
				detail: `[dry-run] ${describePlannedArtifact(artifact)}`,
			})
		}
	}

	for (const line of describePlanSummary(plan)) {
		checks.push({ ok: true, check: dryRun ? "[dry-run] plan" : "plan", detail: line })
	}

	if (plan.fitsOnDisk === false) {
		ok = false

		checks.push({
			ok: false,
			check: "disk",
			detail: "the transfer does not fit in the available space; free space or choose another --data-root",
		})
	}

	return { ok, checks }
}

async function pull(
	bundleNames: readonly string[],
	opts: {
		dryRun: boolean
		only?: string
		force: boolean
		dataRoot: string
		host?: string
		registry?: Readonly<Record<string, DataBundle>>
		aliases?: Readonly<Record<string, string>>
		refuse: ReturnType<typeof parseDataPolicy>
		fullTerms: boolean
		/**
		 * The prefix that runs this CLI, as {@linkcode mailwomanCommandPrefix} answers it.
		 */
		command: string
		/**
		 * Receives the terms once the plan exists, so they print before any transfer starts.
		 */
		onTerms?: (terms: BundleTerms[]) => void
		/**
		 * Receives each download's bytes.
		 */
		onTransfer: (remotePath: string, received: number, total: number | null) => void
		/**
		 * Receives each installation step's message.
		 */
		onProgress: (message: string) => void
	}
): Promise<PullResult> {
	const plan = await planInstallation({
		bundles: bundleNames,
		only: opts.only ?? null,
		force: opts.force,
		dataRoot: opts.dataRoot,
		...(opts.host ? { host: opts.host } : {}),
		...(opts.registry ? { registry: opts.registry } : {}),
		...(opts.aliases ? { aliases: opts.aliases } : {}),
		refuse: opts.refuse,
		configuredKey: readConfiguredKey,
	})

	const planned = planChecks(plan, opts.dryRun)
	const terms = planTerms(plan, opts.fullTerms, opts.command)

	opts.onTerms?.(terms)

	const report: PullResult["report"] = {
		dataRoot: plan.dataRoot,
		basedOnGeneration: plan.basedOnGeneration,
		problems: planProblems(plan),
		artifacts: plan.bundles.flatMap((bundle) =>
			bundle.artifacts.map((artifact) => ({
				bundle: bundle.name,
				remotePath: artifact.artifact.remotePath,
				action: artifact.action,
				destination: artifact.destination,
			}))
		),
		results: [],
		generation: null,
		activationError: null,
		cancelled: false,
	}

	if (opts.dryRun || plan.fitsOnDisk === false) return { ...planned, terms, report }

	const { APIClient } = await import("@mailwoman/transport")

	// The client's request lines are diagnostics for a developer.
	// Its warnings and errors still print.
	const logger: IRuntimeLogger = { ...createConsoleLogger("mailwoman data"), debug: () => {}, trace: () => {} }

	const { dataClientHeaders } = await import("#data/published/remote")

	await using client = new APIClient({
		displayName: "mailwoman data",
		logger,
		minRequestIntervalMs: 150,
		retry: true,
		axios: { headers: await dataClientHeaders() },
	})

	const controller = new AbortController()
	const abort = () => controller.abort()

	process.once("SIGINT", abort)

	try {
		const result = await executeInstallation(plan, {
			client,
			signal: controller.signal,
			onProgress: opts.onProgress,
			onTransfer: opts.onTransfer,
		})

		const checks = [...planned.checks]

		for (const artifact of result.results) {
			checks.push({
				ok: artifact.outcome !== ArtifactOutcome.Failed && artifact.outcome !== ArtifactOutcome.Cancelled,
				check: `${artifact.bundle}: ${artifact.remotePath}`,
				detail: `${artifact.outcome}${artifact.problem ? ` (${artifact.problem})` : ""}: ${artifact.detail}`,
			})
		}

		if (result.selection) {
			checks.push({
				ok: true,
				check: "selection",
				detail: `generation ${result.selection.generation} is active (${plan.dataRoot}/active.json); \`${opts.command} data status\` lists it`,
			})
		}

		if (result.activationError) {
			checks.push({ ok: false, check: "selection", detail: result.activationError })
		}

		if (result.cancelled) {
			checks.push({ ok: false, check: "cancelled", detail: "run the same command again to resume the transfer" })
		}

		const installedSomething = result.results.some(
			(artifact) => artifact.outcome === ArtifactOutcome.Installed || artifact.outcome === ArtifactOutcome.Activated
		)

		if (result.ok && installedSomething) {
			checks.push({
				ok: true,
				check: "next",
				detail: `${opts.command} geocode "<an address in the installed area>" --format text`,
			})
		}

		return {
			ok: planned.ok && result.ok,
			terms,
			checks,
			report: {
				...report,
				results: result.results,
				generation: result.selection?.generation ?? null,
				activationError: result.activationError,
				cancelled: result.cancelled,
			},
		}
	} finally {
		process.off("SIGINT", abort)
	}
}

/**
 * Render a bundle's terms as a concise summary, or with `--terms` the full legal prose and SPDX expression.
 */
function TermsBlock({ terms }: { terms: BundleTerms }): ReactElement {
	const { bundle, summary, full, onDisk, termsCommand } = terms

	if (full) {
		return (
			<Box flexDirection="column" marginBottom={1}>
				<Text>
					<Text bold>{bundle}</Text> <Text color="gray">license</Text> {summary.license}
				</Text>
				{[...full, ...onDisk].map((line, index) => (
					<Box key={index} marginLeft={2}>
						<Text wrap="wrap">{line}</Text>
					</Box>
				))}
			</Box>
		)
	}

	const unresolvedNote = summary.unresolvedCount
		? ` (${summary.unresolvedCount} open rights question${summary.unresolvedCount === 1 ? "" : "s"})`
		: ""

	return (
		<Box flexDirection="column" marginBottom={1}>
			<Text>
				<Text bold>{bundle}</Text> <Text color="gray">license</Text> {summary.brief}
			</Text>
			<Box marginLeft={2}>
				<Text wrap="wrap">
					<Text color="gray">Sources:</Text> {summary.publishers.join("; ")}
				</Text>
			</Box>
			{onDisk.map((line, index) => (
				<Box key={index} marginLeft={2}>
					<Text wrap="wrap">{line}</Text>
				</Box>
			))}
			<Box marginLeft={2}>
				<Text color="gray" wrap="wrap">
					Run `{termsCommand}` for full terms{unresolvedNote}.
				</Text>
			</Box>
		</Box>
	)
}

function DataPullTask({
	bundleNames,
	catalog,
	options,
}: {
	bundleNames: readonly string[]
	catalog: LoadedPublishedCatalog | null
	options: Parameters<CommandComponent<typeof spec>>[0]["options"]
}): ReactElement | null {
	// `--json` keeps stdout for the report, so its progress goes to stderr.
	const feed = useProgressFeed({ inline: !options.json })
	const progress = useStageProgress({ inline: !options.json })

	// Without a frame that redraws in place, a line per tenth of each transfer goes to stderr.
	const [transfers] = useState(() =>
		feed.live
			? new TransferProgress()
			: new TransferProgress({ percentStep: 10, unsizedStepBytes: 100_000_000, refreshMs: Infinity })
	)

	const [plannedTerms, setPlannedTerms] = useState<BundleTerms[]>([])
	const { watch } = feed

	useEffect(() => watch(transfers), [watch, transfers])

	const state = useCommandTask(
		async () => {
			const command = await mailwomanCommandPrefix()

			const loaded =
				catalog ??
				(await loadPublishedCatalog({
					...(options.host ? { host: options.host } : {}),
					fetchLive: !options.dryRun,
				}))

			if (!bundleNames.length) {
				throw new CommandError(
					`Missing required argument: bundle.\n\n` +
						`Usage: ${command} data pull <bundle...> [options]\n` +
						`  Available bundles: ${Object.keys(loaded.manifest.bundles).join(", ")}\n\n` +
						`Run '${command} data pull --help' for options.`
				)
			}

			// A flag sets the policy for this pull.
			// The variable is the installation's standing policy.
			const policyInput = options.policy?.length ? options.policy : $public.MAILWOMAN_DATA_POLICY

			const result = await pull(bundleNames, {
				dryRun: options.dryRun,
				...(options.only ? { only: options.only } : {}),
				force: options.force,
				dataRoot: (options.dataRoot ?? dataRootPath()).toString(),
				...(options.host ? { host: options.host } : {}),
				registry: loaded.manifest.bundles,
				aliases: loaded.manifest.aliases,
				refuse: parseDataPolicy(policyInput),
				fullTerms: options.terms,
				command,
				onTerms: setPlannedTerms,
				onTransfer: transfers.report.bind(transfers),
				onProgress: progress.stage("pull"),
			})

			if (options.json) {
				writeRawStdout({ ok: result.ok, ...result.report })
			}

			return result
		},
		(result) => (result.ok ? 0 : 1)
	)

	if (state.status !== "done") {
		return (
			<CommandTaskResult
				state={state}
				progress={progress}
				running={
					<Box flexDirection="column">
						{options.json ? null : plannedTerms.map((terms) => <TermsBlock key={terms.bundle} terms={terms} />)}
						<Text color="gray">{options.dryRun ? "planning…" : "pulling…"}</Text>
						<ProgressLines entries={feed.entries} />
					</Box>
				}
			/>
		)
	}

	if (options.json) return null

	return (
		<Box flexDirection="column">
			{state.result.terms.map((terms) => (
				<TermsBlock key={terms.bundle} terms={terms} />
			))}
			<CheckList checks={state.result.checks} verdict={state.result.ok} />
		</Box>
	)
}

const DataPull: CommandComponent<typeof spec> = ({ options, args }) => {
	const canPrompt = args.length === 0 && process.stdin.isTTY === true && process.stdout.isTTY === true && !options.json
	const { exit } = useApp()
	const [selected, setSelected] = useState<string[] | null>(canPrompt ? null : [...args])
	const [cancelled, setCancelled] = useState(false)

	const [pickerState, setPickerState] = useState<{
		catalog: LoadedPublishedCatalog
		installed: ReadonlySet<string>
	} | null>(null)

	const [pickerError, setPickerError] = useState<string | null>(null)

	useEffect(() => {
		if (!canPrompt) return

		let active = true
		const root = (options.dataRoot ?? dataRootPath()).toString()

		void (async () => {
			try {
				const catalog = await loadPublishedCatalog({
					...(options.host ? { host: options.host } : {}),
					fetchLive: !options.dryRun,
				})

				const installed = await installedBundleNames(root, catalog.manifest.bundles)

				if (active) {
					setPickerState({ catalog, installed })
				}
			} catch (error) {
				if (active) {
					setPickerError(error instanceof Error ? error.message : String(error))
					process.exitCode = 1
					setImmediate(() => exit())
				}
			}
		})()

		return () => {
			active = false
		}
	}, [canPrompt, exit, options.dataRoot, options.dryRun, options.host])

	if (pickerError) {
		return <Text color="red">{pickerError}</Text>
	}

	if (cancelled) {
		return <Text color="gray">Cancelled — no bundles selected.</Text>
	}

	if (selected === null) {
		if (!pickerState) {
			return <Text color="gray">Loading published bundle catalog…</Text>
		}

		const catalogLabel =
			pickerState.catalog.source === "remote" ? `live catalog: ${pickerState.catalog.url}` : "bundled catalog snapshot"

		return (
			<BundlePicker
				bundles={Object.values(pickerState.catalog.manifest.bundles)}
				installed={pickerState.installed}
				catalogLabel={catalogLabel}
				onSubmit={(chosen) => setSelected(chosen)}
				onCancel={() => {
					setCancelled(true)
					process.exitCode = 130
					setImmediate(() => exit())
				}}
			/>
		)
	}

	return <DataPullTask bundleNames={selected} catalog={pickerState?.catalog ?? null} options={options} />
}

export default DataPull
