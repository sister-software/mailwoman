// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mwdev_reliability` collects graded confidences for one surface and curves them.
 *
 * The report states the number of correct answers each threshold would keep and discard.
 * A well-calibrated surface can still have no threshold that keeps enough correct answers to set.
 */

import { ignoreProgress, type ReportProgress } from "@mailwoman/mcp/progress/notifier"
import { resolvePath } from "path-ts"

import type { EngineConfig, EngineRegistryLike } from "#dev-mcp/engine/registry"
import { curveByStratum, errorClasses, reliabilityCurve, thresholdTable } from "#dev-mcp/reliability"
import {
	coarsePlacerReliabilitySample,
	ComponentAggregate,
	decodeReliabilitySample,
	UnassertedPolicy,
	type SurfaceSample,
} from "#dev-mcp/reliability/surfaces"
import { describeObservedRate, type Selection } from "#dev-mcp/result/power"
import { provenanceFor } from "#dev-mcp/result/tool-kit"
import { resolveInputSet, type InputSetRef } from "#dev-mcp/runs/input-sets"

/**
 * The confidence surfaces this tool can grade.
 *
 * Each is a distinct head over distinct features, so adding one means adding a
 * sample function rather than widening an existing one.
 */
export const ReliabilitySurface = {
	Decode: "decode",
	CoarsePlacer: "coarse_placer",
} as const

/**
 * The identifier of one gradeable confidence surface.
 */
export type ReliabilitySurface = (typeof ReliabilitySurface)[keyof typeof ReliabilitySurface]

/**
 * Where the coarse placer's held-out split lives, relative to the repo root.
 *
 * It is untracked in git.
 * The surface reports its absence rather than substituting a split that would
 * be the temperature fit reporting on itself.
 */
const PLACER_TEST_SPLIT = ["data", "coarse-placer", "test.jsonl"] as const

/**
 * A starting table of eval positions, open to revision once the eval's proper position is chosen.
 */
const DEFAULT_THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.99] as const

const DEFAULT_BIN_COUNT = 10

/**
 * Which strata each surface can split by, fixed per surface because a caller stratifying
 * a decode curve by `expected` would get one `(unset)` group and read it as a finding.
 */
const STRATA_FOR: Record<ReliabilitySurface, readonly string[]> = {
	[ReliabilitySurface.Decode]: ["tag", "country", "address_kind"],
	[ReliabilitySurface.CoarsePlacer]: ["expected"],
}

/**
 * One surface's collected sample plus the facts a confidence-bound sentence
 * needs to describe it without overstating it.
 */
interface SurfaceRun {
	sample: SurfaceSample
	provenance: unknown
	nRequested: number
	selection: Selection
	eventLabel: string
}

/**
 * Grade one confidence surface and return its curve, threshold table and error classes.
 */
export async function runReliability(
	registry: EngineRegistryLike,
	args: Record<string, unknown>,
	progress: ReportProgress = ignoreProgress
): Promise<unknown> {
	const surface = (args["surface"] as ReliabilitySurface | null) ?? ReliabilitySurface.Decode
	const binCount = (args["bins"] as number | null) ?? DEFAULT_BIN_COUNT
	const thresholds = (args["thresholds"] as number[] | null) ?? [...DEFAULT_THRESHOLDS]
	const requestedStrata = (args["stratify"] as string[] | null) ?? STRATA_FOR[surface]

	const { sample, provenance, nRequested, selection, eventLabel } =
		surface === ReliabilitySurface.CoarsePlacer
			? await placerRun(registry, args, progress)
			: await decodeRun(registry, args, progress)

	const overall = reliabilityCurve(sample.observations, binCount)
	const check = thresholdTable(sample.observations, thresholds)

	// Read at the lowest threshold that admits anything, so the classes describe an
	// eval someone could set rather than an empty confusion matrix.
	const thresholdForClasses = check.find((row) => row.admitted > 0)?.threshold ?? thresholds[0] ?? 0

	const reading = describeObservedRate({
		events: sample.observations.filter((observation) => !observation.correct).length,
		n: sample.observations.length,
		selection,
		eventLabel,
	})

	const errors = sample.errors ?? []

	return {
		surface,
		provenance,
		n_requested: nRequested,
		n_evaluated: sample.observations.length,
		n_errored: errors.length,
		...(errors.length ? { errors } : {}),
		n_excluded: sample.excluded.reduce((total, entry) => total + entry.n, 0),
		excluded: sample.excluded,
		unasserted: sample.unasserted,
		overall,
		by_stratum: Object.fromEntries(
			requestedStrata
				.filter((key) => STRATA_FOR[surface].includes(key))
				.map((key) => [key, curveByStratum(sample.observations, key, binCount)])
		),
		thresholds: check,
		error_classes_at: thresholdForClasses,
		error_classes: errorClasses(sample.observations, thresholdForClasses, 12),
		notes: sample.notes,
		summary: summarize(surface, overall, check, sample, reading.sentence),
	}
}

async function decodeRun(
	registry: EngineRegistryLike,
	args: Record<string, unknown>,
	progress: ReportProgress
): Promise<SurfaceRun> {
	const set = await resolveInputSet((args["inputs"] as InputSetRef | null) ?? { kind: "board" })
	const config = (args["config"] as EngineConfig | null) ?? {}

	progress({ stage: "Starting a tracing engine" })
	// The per-token softmax is the measurement, so tracing is forced on regardless of what the caller passed.
	using engine = await registry.acquire({ ...config, trace: true })
	const limit = args["limit"] as number | undefined
	const selected = limit ? set.inputs.slice(0, limit) : set.inputs

	const sample = await decodeReliabilitySample(
		engine,
		selected,
		(args["aggregate"] as ComponentAggregate | null) ?? ComponentAggregate.Min,
		(args["unasserted"] as UnassertedPolicy | null) ?? UnassertedPolicy.Exclude,
		progress
	)

	return {
		sample,
		provenance: provenanceFor(engine, set),
		nRequested: selected.length,
		// A `limit` makes a full board a subset.
		// The set's own selection would let a 20-row probe use a full board's confidence wording.
		selection: limit && limit < set.inputs.length ? "subset" : set.selection,
		eventLabel: "incorrect component",
	}
}

async function placerRun(
	registry: EngineRegistryLike,
	args: Record<string, unknown>,
	progress: ReportProgress
): Promise<SurfaceRun> {
	const corpus = (args["corpus"] as string | null) ?? resolvePath(registry.repoRoot, ...PLACER_TEST_SPLIT)
	const sample = await coarsePlacerReliabilitySample(corpus, progress)

	return {
		sample,
		// No engine and no input set: the placer is loaded from its own bundle and graded against a
		// corpus on disk, so the standard provenance block would be a shape with every field empty.
		// The corpus and the tree identify it.
		provenance: {
			corpus,
			tree_fingerprint: (await registry.fingerprint()).digest,
			note: "coarse-placer surface: no geocode engine is involved, so no engine_id or input_set applies",
		},
		nRequested: sample.observations.length + sample.excluded.reduce((total, entry) => total + entry.n, 0),
		// The whole held-out split is the population this surface has, so it is `full` —
		// not a claim that it represents every address.
		selection: "full",
		eventLabel: "misplaced country",
	}
}

function summarize(
	surface: ReliabilitySurface,
	overall: ReturnType<typeof reliabilityCurve>,
	check: ReturnType<typeof thresholdTable>,
	sample: SurfaceSample,
	powerSentence: string
): string {
	if (overall.ece === null) {
		return `No gradeable observations on the ${surface} surface, so nothing was measured. ${powerSentence}`
	}

	// The most useful single row: the highest threshold that still admits a majority of what it could,
	// prioritized because a table gives each row equal prominence while the threshold doesn't.
	const workable = check.toReversed().find((row) => row.admitted_share >= 0.5)

	const thresholdSentence = workable
		? `A check at ${workable.threshold} admits ${(workable.admitted_share * 100).toFixed(1)}% of observations at ` +
			`precision ${workable.precision_above?.toFixed(3) ?? "n/a"}, letting ${workable.errors_admitted} errors ` +
			`through and turning away ${workable.correct_below} correct ones.`
		: "No threshold in the table admits half the observations, so the check table describes only the tail."

	const excludedTotal = sample.excluded.reduce((total, entry) => total + entry.n, 0)
	const excludedSentence = excludedTotal ? ` ${excludedTotal} rows were excluded and are itemized.` : ""

	// Stated in the sentence as well as in a field, because the curve covers only the components
	// truth asserted and a reader could otherwise read the ECE as covering the parse.
	const unassertedSentence = sample.unasserted?.n
		? ` A further ${sample.unasserted.n} produced components were not asserted by any truth row (mean confidence ` +
			`${sample.unasserted.mean_confidence?.toFixed(3)}) and are counted, not curved.`
		: ""

	return (
		`${surface}: ${overall.n} graded observations, accuracy ${overall.accuracy?.toFixed(3)}, ` +
		`ECE ${overall.ece.toFixed(3)} / MCE ${overall.mce?.toFixed(3)}. ${thresholdSentence}${excludedSentence}` +
		`${unassertedSentence} ` +
		`${powerSentence}`
	)
}
