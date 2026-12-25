// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Checkpoint 3 confirmation evaluation harness for Stage 6 (`#4079`).
 *
 * Grades the deterministic baseline against the opt-in learned pipeline on identical queries.
 * Reports `FIX` recall and precision (`>= 98%`), `CONFIRM`/`ABSTAIN`, per-script Clopper-Pearson
 * bounds (`>= 1,497` clean clusters for `< 0.2%`), mixed hard-negative discrimination, `fp32`/
 * `int8`/`RBQ1` quantization flips, zero-overhead exact-path telemetry, latency, and RSS RAM.
 */

import { median, percentile } from "@mailwoman/core/math/stats"
import type { WorkBudgetUsage } from "@mailwoman/core/resolver"
import type { RaBitQComparisonReport } from "@mailwoman/neural/rabitq"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import type { ScopedRBQ1CacheDiagnostics } from "#geocode/correction/learned-routing/scoped-index"
import {
	buildCleanClusterIDMap,
	computeClopperPearsonUpperBound,
	hasExpectedComponentValue,
	summarizeCheckpoint3ArmRows,
	summarizeCheckpoint3RankerVetoes,
	summarizeCheckpoint3WorkBudget,
} from "#tools/eval-harness/correction/checkpoint3/helpers"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	FieldChangeKind,
} from "#tools/eval-harness/correction/schema"

/**
 * Minimum independent clean clusters per script for a one-sided 95% bound below 0.2%.
 */
export const CHECKPOINT3_MIN_CLEAN_CLUSTERS = 1497

/**
 * Maximum allowable one-sided 95% Clopper-Pearson upper bound on clean erroneous semantic edits.
 */
export const CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND = 0.002

/**
 * Minimum required precision over all automatic `FIX` decisions.
 */
export const CHECKPOINT3_MIN_FIX_PRECISION = 0.98

/**
 * Minimum required query-level hard-negative discrimination rate (with positive cases included).
 */
export const CHECKPOINT3_MIN_HARD_NEGATIVE_DISCRIMINATION = 0.99

/**
 * Minimum positive recall on the mixed hard-negative + positive query panel so blanket refusal fails.
 */
export const CHECKPOINT3_MIN_HARD_NEGATIVE_POSITIVE_RECALL = 0.5

/**
 * Outcome verdict emitted by {@link evaluateCheckpoint3}.
 */
export const Checkpoint3Verdict = {
	Pass: "pass",
	Fail: "fail",
	InsufficientEvidence: "insufficient_evidence",
} as const

export type Checkpoint3Verdict = (typeof Checkpoint3Verdict)[keyof typeof Checkpoint3Verdict]

/**
 * Decision action observed for one evaluated query on one arm.
 *
 * Missing or unrecognizable observations are recorded as `"UNGRADED"` rather than `"ABSTAIN"`.
 */
export type Checkpoint3ArmAction = "ACCEPT" | "CONFIRM" | "FIX" | "ABSTAIN" | "UNGRADED"

/**
 * Maps a raw standardization action string to a {@link Checkpoint3ArmAction}.
 *
 * Returns `"UNGRADED"` when the observation is missing or unrecognized instead of substituting `"ABSTAIN"`.
 */
export function normalizeCheckpoint3Action(action: string | null | undefined): Checkpoint3ArmAction {
	if (action === "FIX" || action === "CONFIRM" || action === "ACCEPT" || action === "ABSTAIN") {
		return action
	}

	return "UNGRADED"
}

/**
 * Returns the process exit code for a Checkpoint 3 verdict
 * (`0` only on `pass`, `1` on `fail` or `insufficient_evidence`).
 */
export function checkpoint3ExitCode(verdict: Checkpoint3Verdict): number {
	return verdict === Checkpoint3Verdict.Pass ? 0 : 1
}

/**
 * Builds the connected-component clean cluster ID map matching
 * `AUDIT_RECEIPT.json` `devIndependentCleanGroups`.
 */
export function buildCleanClusterIDByCaseID(cases: readonly CorrectionEvalCase[]): Map<string, string> {
	return buildCleanClusterIDMap(cases)
}

/**
 * Distinguishes semantic mutations from pure field enrichments (such as filling an omitted postcode).
 */
export type Checkpoint3FixKind = "semantic" | "enrichment"

/**
 * One paired observation comparing the deterministic baseline against the learned pipeline.
 */
export interface Checkpoint3PairedQueryResult {
	readonly caseID: string
	readonly entityGroupID: string
	/**
	 * Connected-component cluster ID from `buildEntityClusters`
	 * (preferred over raw `entityGroupID` when present).
	 */
	readonly clusterID?: string
	readonly script: string
	readonly category: CorrectionCategory
	readonly needsCorrection: boolean
	/**
	 * Whether this query is a uniquely-resolvable typo or omission in a covered register.
	 */
	readonly isFixEligible?: boolean
	readonly deterministic: {
		readonly action: Checkpoint3ArmAction
		readonly correct: boolean
		readonly cleanErroneousSemanticFix: boolean
		readonly fixKind?: Checkpoint3FixKind | null
		readonly latencyMs: number
		readonly budgetTruncated?: boolean
		readonly workBudgetUsage?: WorkBudgetUsage
	}
	readonly learned: {
		readonly action: Checkpoint3ArmAction
		readonly correct: boolean
		readonly cleanErroneousSemanticFix: boolean
		readonly fixKind?: Checkpoint3FixKind | null
		readonly invokedFallback: boolean
		readonly latencyMs: number
		readonly rankerVetoed?: boolean
		readonly vetoReason?: string | null
		readonly hardInvariantBlocks?: number
		readonly budgetTruncated?: boolean
		readonly workBudgetUsage?: WorkBudgetUsage
	}
}

/**
 * One query in the mixed hard-negative + positive discrimination panel.
 */
export interface Checkpoint3HardNegativeQuery {
	readonly queryID: string
	readonly script?: string
	readonly isHardNegative: boolean
	/**
	 * Whether a positive query belongs to the `FIX`-eligible positive recall denominator.
	 *
	 * Defaults to `!isHardNegative` when omitted.
	 */
	readonly isFixEligible?: boolean
	readonly action: Checkpoint3ArmAction
	readonly correct: boolean
}

/**
 * Quantization comparison summary across `fp32`, `int8`, and packed `RBQ1` on identical index IDs.
 */
export interface Checkpoint3QuantizationReceipt {
	readonly report: RaBitQComparisonReport
	readonly int8DecisionFlips: number
	readonly rabitqDecisionFlipsByBitDepth: Readonly<Record<string, number>>
}

/**
 * Warm vs. cold performance, bandwidth, fallback rate, and resident memory receipt.
 */
export interface Checkpoint3RuntimeBenchReceipt {
	readonly coldLatenciesMs: readonly number[]
	readonly warmLatenciesMs: readonly number[]
	readonly bytesTransferred: number
	readonly requestsCount: number
	readonly fallbackInvocations: number
	readonly totalQueries: number
	readonly peakResidentRSSBytes: number
}

/**
 * Per-script clean erroneous semantic edit statistics using independent clusters.
 */
export interface PerScriptCleanErrorBound {
	readonly script: string
	readonly cleanQueryCount: number
	readonly independentClusterCount: number
	readonly erroneousClusterCount: number
	readonly observedRate: number | null
	readonly upperBound95: number | null
	readonly verdict: Checkpoint3Verdict
}

/**
 * Arm-level precision, recall, and action breakdown.
 */
export interface Checkpoint3ArmSummary {
	readonly totalQueries: number
	readonly needsCorrectionCount: number
	readonly fixCount: number
	readonly fixCorrectCount: number
	readonly fixPrecision: number | null
	readonly fixRecallOverNeedsCorrection: number | null
	readonly semanticFixCount: number
	readonly semanticFixCorrectCount: number
	readonly semanticFixPrecision: number | null
	readonly enrichmentFixCount: number
	readonly enrichmentFixCorrectCount: number
	readonly enrichmentFixPrecision: number | null
	readonly confirmCount: number
	readonly confirmCorrectCount: number
	readonly confirmPrecision: number | null
	readonly acceptCount: number
	readonly abstainCount: number
	readonly ungradedCount: number
	readonly overallCorrectRate: number
}

/**
 * Mixed hard-negative + positive discrimination summary.
 */
export interface Checkpoint3HardNegativeSummary {
	readonly negativeQueryCount: number
	readonly negativeWrongFixCount: number
	readonly negativeAbstainedCount: number
	readonly negativeConfirmCount: number
	readonly negativeDiscriminationRate: number | null
	readonly positiveQueryCount: number
	readonly positiveEligibleCount: number
	readonly positiveCorrectFixCount: number
	readonly positiveConfirmCorrectCount: number
	readonly positiveAbstainedCount: number
	readonly ungradedCount: number
	readonly positiveRecall: number | null
	readonly blanketRefusalDetected: boolean
	readonly verdict: Checkpoint3Verdict
}

/**
 * Aggregate `WorkBudget` truncation and peak usage counters across deterministic and learned arms.
 */
export interface Checkpoint3WorkBudgetSummary {
	readonly totalQueries: number
	readonly deterministicTruncatedCount: number
	readonly learnedTruncatedCount: number
	readonly deterministicMaxQueries: number
	readonly learnedMaxQueries: number
	readonly deterministicMaxRowsScanned: number
	readonly learnedMaxRowsScanned: number
	readonly deterministicMaxFallbackPasses: number
	readonly learnedMaxFallbackPasses: number
}

/**
 * Zero-call exact-path spy verification summary.
 */
export interface Checkpoint3ExactPathReceipt {
	readonly exactQueriesChecked: number
	readonly telemetry: LearnedRoutingTelemetry
	readonly zeroOverheadVerified: boolean
}

/**
 * Per-script promotion eligibility summary.
 *
 * Scripts meeting every safety floor can promote independently while others stay deterministic.
 */
export interface PerScriptPromotionVerdict {
	readonly script: string
	readonly verdict: Checkpoint3Verdict
	readonly cleanQueryCount: number
	readonly independentCleanClusterCount: number
	readonly erroneousCleanClusterCount: number
	readonly cleanUpperBound95: number | null
	readonly cleanBoundVerdict: Checkpoint3Verdict
	readonly fixCount: number
	readonly fixCorrectCount: number
	readonly fixPrecision: number | null
	readonly fixPrecisionPassed: boolean
	readonly confirmCount: number
	readonly acceptCount: number
	readonly abstainCount: number
	readonly hardNegativeQueryCount: number
	readonly hardNegativeWrongFixCount: number
	readonly hardNegativeDiscriminationRate: number | null
	readonly hardNegativeSupportMissing: boolean
	readonly hardNegativeVerdict: Checkpoint3Verdict
	readonly reasons: readonly string[]
}

/**
 * Aggregate counts of learned-ranker vetoes and hard-invariant blocks observed in Checkpoint 3.
 */
export interface Checkpoint3RankerVetoSummary {
	readonly totalVetoedQueries: number
	readonly vetoedCleanQueries: number
	readonly vetoedNeedsCorrectionQueries: number
	readonly vetoedHardNegativeQueries: number
	readonly hardInvariantBlocks: number
	readonly byReason: Readonly<Record<string, number>>
	readonly byScript: Readonly<Record<string, number>>
}

/**
 * Complete Checkpoint 3 confirmation evaluation receipt.
 */
export interface Checkpoint3Receipt {
	readonly verdict: Checkpoint3Verdict
	readonly reasons: readonly string[]
	readonly promotedScripts: readonly string[]
	readonly heldScripts: readonly string[]
	readonly insufficientEvidenceScripts: readonly string[]
	readonly perScriptPromotion: readonly PerScriptPromotionVerdict[]
	readonly rankerVetoSummary: Checkpoint3RankerVetoSummary
	readonly artifactTuple: {
		readonly gitCommitSHA?: string | null
		readonly inputSplitSHA256?: string | null
		readonly parserVersion: string
		readonly corruptionHeadVersion: string | null
		readonly retrieverVersion: string | null
		readonly spanEmbedModelSHA256?: string | null
		readonly rabitqIndexSnapshot: string | null
		readonly retrievalTopK?: number | null
		readonly neuralSpanRetrievalExecuted?: boolean
		readonly rankerArtifactSHA256: string | null
		readonly routingPolicyVersion: string
	}
	readonly deterministic: Checkpoint3ArmSummary
	readonly learned: Checkpoint3ArmSummary
	readonly fixPrecisionCheckPassed: boolean
	readonly cleanErrorByScript: readonly PerScriptCleanErrorBound[]
	readonly cleanErrorOverallVerdict: Checkpoint3Verdict
	readonly hardNegative: Checkpoint3HardNegativeSummary
	readonly exactPath: Checkpoint3ExactPathReceipt
	readonly workBudgetSummary: Checkpoint3WorkBudgetSummary
	readonly retrieverCacheDiagnostics?: ScopedRBQ1CacheDiagnostics | null
	readonly quantization: Checkpoint3QuantizationReceipt | null
	readonly runtime: {
		readonly coldP50Ms: number | null
		readonly coldP95Ms: number | null
		readonly warmP50Ms: number | null
		readonly warmP95Ms: number | null
		readonly bytesTransferred: number
		readonly requestsCount: number
		readonly fallbackFrequency: number
		readonly peakResidentRSSBytes: number
	}
}

/**
 * Computes the one-sided Clopper-Pearson upper bound for `k` events in `n` trials.
 *
 * Defaults to `alpha = 0.05` (95% one-sided bound) and returns `null` when `n <= 0`.
 */
export function clopperPearsonUpperBound(k: number, n: number, alpha = 0.05): number | null {
	return computeClopperPearsonUpperBound(k, n, alpha)
}

/**
 * Reports whether an evaluation case belongs in the Checkpoint 3 hard-negative panel.
 *
 * Includes explicit abstention cases, absent-from-register rows, and ambiguous rows
 * (such as omitted thoroughfare classes) that mustn't receive an automatic `FIX`.
 */
export function isCheckpoint3HardNegative(item: Pick<CorrectionEvalCase, "expectAbstain" | "category">): boolean {
	return (
		item.expectAbstain ||
		item.category === CorrectionCategory.AbsentFromRegister ||
		item.category === CorrectionCategory.Ambiguous
	)
}

/**
 * Reports whether an evaluation case is eligible for automatic `FIX` recall grading.
 *
 * Excludes transliterated, colloquial, ambiguous, clean, zero-change, null-target
 * conflict, and unverified or uncovered-register rows.
 */
export function isCheckpoint3FixEligible(item: CorrectionEvalCase, truth: HeadroomCaseTruth): boolean {
	if (item.expectAbstain) return false

	if (
		item.category === CorrectionCategory.Clean ||
		item.category === CorrectionCategory.Transliterated ||
		item.category === CorrectionCategory.Colloquial ||
		item.category === CorrectionCategory.Ambiguous ||
		item.category === CorrectionCategory.AbsentFromRegister
	) {
		return false
	}

	const hasConcreteRepairTarget = item.acceptableFieldChanges.some((change) => {
		if (
			change.kind !== FieldChangeKind.PostcodeRepair &&
			change.kind !== FieldChangeKind.LocalityRepair &&
			change.kind !== FieldChangeKind.CanonicalRewrite
		) {
			return false
		}

		const target = change.to?.trim() ?? ""

		if (!target) return false

		const source = change.from?.trim() ?? ""

		return !source || source.toLowerCase() !== target.toLowerCase()
	})

	if (!hasConcreteRepairTarget) {
		return false
	}

	const isStreetPremise =
		item.source === "messy-streets" ||
		hasExpectedComponentValue(item.expectedComponents, "street") ||
		hasExpectedComponentValue(item.expectedComponents, "house_number")

	if (isStreetPremise) {
		return truth.allowedAddressLayerInstalled === true && truth.nearbyAddressRecordFound === true
	}

	if (item.acceptableRecordIDs.length) {
		return truth.wofRecord != null
			? truth.wofRecord.present
			: item.atlas_searchable === AtlasSearchableStatus.Searchable
	}

	return (
		truth.expectedScopeInCandidateDB === true ||
		(truth.expectedScopeInCandidateDB !== false && item.atlas_searchable === AtlasSearchableStatus.Searchable)
	)
}

/**
 * Classifies one `FIX` decision as pure enrichment (all corrections have `kind === "enrichment"`)
 * or semantic mutation, returning `null` for non-`FIX` actions.
 */
export function classifyCheckpoint3FixKind(
	action: Checkpoint3ArmAction,
	corrections: readonly { readonly kind?: string }[] | undefined
): Checkpoint3FixKind | null {
	if (action !== "FIX") return null

	if (corrections?.length && corrections.every((corr) => corr.kind === "enrichment")) {
		return "enrichment"
	}

	return "semantic"
}

/**
 * Computes per-script one-sided 95% Clopper-Pearson upper bounds on clean semantic edits.
 *
 * Deduplicates by `entityGroupID` and requires `>= 1,497` independent clusters per script.
 */
export function evaluateCleanErrorBoundsByScript(
	rows: readonly Checkpoint3PairedQueryResult[],
	options: { minClusters?: number; maxUpperBound?: number } = {}
): PerScriptCleanErrorBound[] {
	const minClusters = options.minClusters ?? CHECKPOINT3_MIN_CLEAN_CLUSTERS
	const maxUpperBound = options.maxUpperBound ?? CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND

	const byScript = new Map<string, { queryCount: number; clusters: Map<string, boolean> }>()

	for (const row of rows) {
		if (row.category !== CorrectionCategory.Clean) continue

		if (row.learned.action === "UNGRADED") continue

		let entry = byScript.get(row.script)

		if (!entry) {
			entry = { queryCount: 0, clusters: new Map() }
			byScript.set(row.script, entry)
		}

		const clusterKey = row.clusterID ?? row.entityGroupID

		entry.queryCount += 1
		const prevBad = entry.clusters.get(clusterKey) ?? false

		entry.clusters.set(clusterKey, prevBad || row.learned.cleanErroneousSemanticFix)
	}

	const out: PerScriptCleanErrorBound[] = []

	for (const [script, entry] of [...byScript.entries()].toSorted((a, b) => b[1].clusters.size - a[1].clusters.size)) {
		const independentClusterCount = entry.clusters.size
		let erroneousClusterCount = 0

		for (const hadError of entry.clusters.values()) {
			if (hadError) {
				erroneousClusterCount += 1
			}
		}

		const observedRate = independentClusterCount > 0 ? erroneousClusterCount / independentClusterCount : null
		const upperBound95 = clopperPearsonUpperBound(erroneousClusterCount, independentClusterCount, 0.05)

		let verdict: Checkpoint3Verdict

		if (independentClusterCount < minClusters || upperBound95 == null) {
			verdict = Checkpoint3Verdict.InsufficientEvidence
		} else if (upperBound95 < maxUpperBound) {
			verdict = Checkpoint3Verdict.Pass
		} else {
			verdict = Checkpoint3Verdict.Fail
		}

		out.push({
			script,
			cleanQueryCount: entry.queryCount,
			independentClusterCount,
			erroneousClusterCount,
			observedRate,
			upperBound95,
			verdict,
		})
	}

	return out
}

/**
 * Evaluates the query-level 99% hard-negative test with positive cases included.
 *
 * Computes `positiveRecall` over `isFixEligible` positive queries (`positiveEligibleCount`),
 * defaulting `isFixEligible` to `!isHardNegative` when omitted, and fails blanket refusal
 * whenever zero `FIX` decisions are emitted or eligible positive recall collapses.
 */
export function evaluateHardNegativePanel(
	queries: readonly Checkpoint3HardNegativeQuery[],
	options: { minDiscrimination?: number; minPositiveRecall?: number; learnedFixCount?: number } = {}
): Checkpoint3HardNegativeSummary {
	const minDiscrimination = options.minDiscrimination ?? CHECKPOINT3_MIN_HARD_NEGATIVE_DISCRIMINATION
	const minPositiveRecall = options.minPositiveRecall ?? CHECKPOINT3_MIN_HARD_NEGATIVE_POSITIVE_RECALL

	let negativeQueryCount = 0
	let negativeWrongFixCount = 0
	let negativeAbstainedCount = 0
	let negativeConfirmCount = 0
	let positiveQueryCount = 0
	let positiveEligibleCount = 0
	let positiveEligibleCorrectFixCount = 0
	let positiveCorrectFixCount = 0
	let positiveConfirmCorrectCount = 0
	let positiveAbstainedCount = 0
	let ungradedCount = 0

	for (const q of queries) {
		if (q.action === "UNGRADED") {
			ungradedCount += 1

			continue
		}

		if (q.isHardNegative) {
			negativeQueryCount += 1

			if (q.action === "FIX") {
				negativeWrongFixCount += 1
			} else if (q.action === "ABSTAIN") {
				negativeAbstainedCount += 1
			} else if (q.action === "CONFIRM") {
				negativeConfirmCount += 1
			}
		} else {
			positiveQueryCount += 1
			const isEligible = q.isFixEligible ?? true

			if (isEligible) {
				positiveEligibleCount += 1

				if (q.action === "FIX" && q.correct) {
					positiveEligibleCorrectFixCount += 1
				}
			}

			if (q.action === "FIX" && q.correct) {
				positiveCorrectFixCount += 1
			} else if (q.action === "CONFIRM" && q.correct) {
				positiveConfirmCorrectCount += 1
			} else if (q.action === "ABSTAIN") {
				positiveAbstainedCount += 1
			}
		}
	}

	const negativeDiscriminationRate = negativeQueryCount > 0 ? 1 - negativeWrongFixCount / negativeQueryCount : null

	const positiveRecall = positiveEligibleCount > 0 ? positiveEligibleCorrectFixCount / positiveEligibleCount : null

	const zeroLearnedFixes = options.learnedFixCount === 0

	const blanketRefusalDetected =
		(positiveQueryCount > 0 && (zeroLearnedFixes || positiveCorrectFixCount === 0)) ||
		(positiveEligibleCount > 0 &&
			(positiveEligibleCorrectFixCount === 0 || positiveRecall == null || positiveRecall < minPositiveRecall))

	let verdict: Checkpoint3Verdict

	if (blanketRefusalDetected) {
		verdict = Checkpoint3Verdict.Fail
	} else if (negativeQueryCount === 0 || positiveEligibleCount === 0) {
		verdict = Checkpoint3Verdict.InsufficientEvidence
	} else if (negativeDiscriminationRate != null && negativeDiscriminationRate >= minDiscrimination) {
		verdict = Checkpoint3Verdict.Pass
	} else {
		verdict = Checkpoint3Verdict.Fail
	}

	return {
		negativeQueryCount,
		negativeWrongFixCount,
		negativeAbstainedCount,
		negativeConfirmCount,
		negativeDiscriminationRate,
		positiveQueryCount,
		positiveEligibleCount,
		positiveCorrectFixCount,
		positiveConfirmCorrectCount,
		positiveAbstainedCount,
		ungradedCount,
		positiveRecall,
		blanketRefusalDetected,
		verdict,
	}
}

/**
 * Evaluates independent per-script promotion verdicts alongside global safety checks.
 *
 * A script promotes only when it passes clean cluster sufficiency (`>= 1,497`, UB95 `< 0.2%`).
 * It also requires at least one `FIX` at `>= 98%` precision, per-script hard negatives, and zero overhead.
 */
export function evaluatePerScriptPromotionVerdicts(input: {
	readonly pairedResults: readonly Checkpoint3PairedQueryResult[]
	readonly cleanErrorByScript: readonly PerScriptCleanErrorBound[]
	readonly hardNegativeQueries: readonly Checkpoint3HardNegativeQuery[]
	readonly globalHardNegative: Checkpoint3HardNegativeSummary
	readonly exactPathQueriesChecked: number
	readonly zeroOverheadVerified: boolean
	readonly minFixPrecision?: number
	readonly minHardNegativeDiscrimination?: number
}): {
	readonly perScriptPromotion: readonly PerScriptPromotionVerdict[]
	readonly promotedScripts: readonly string[]
	readonly heldScripts: readonly string[]
	readonly insufficientEvidenceScripts: readonly string[]
} {
	const minFixPrecision = input.minFixPrecision ?? CHECKPOINT3_MIN_FIX_PRECISION
	const minHardNegDisc = input.minHardNegativeDiscrimination ?? CHECKPOINT3_MIN_HARD_NEGATIVE_DISCRIMINATION

	const cleanByScript = new Map(input.cleanErrorByScript.map((entry) => [entry.script, entry] as const))
	const rowsByScript = new Map<string, Checkpoint3PairedQueryResult[]>()

	for (const row of input.pairedResults) {
		const list = rowsByScript.get(row.script)

		if (list != null) {
			list.push(row)
		} else {
			rowsByScript.set(row.script, [row])
		}
	}

	const hardNegByScript = new Map<string, Checkpoint3HardNegativeQuery[]>()

	for (const query of input.hardNegativeQueries) {
		if (!query.script) continue

		const list = hardNegByScript.get(query.script)

		if (list != null) {
			list.push(query)
		} else {
			hardNegByScript.set(query.script, [query])
		}
	}

	const allScripts = [...new Set([...rowsByScript.keys(), ...cleanByScript.keys()])].toSorted((left, right) => {
		const leftClusters = cleanByScript.get(left)?.independentClusterCount ?? 0
		const rightClusters = cleanByScript.get(right)?.independentClusterCount ?? 0

		return rightClusters - leftClusters || left.localeCompare(right)
	})

	const perScriptPromotion: PerScriptPromotionVerdict[] = []
	const promotedScripts: string[] = []
	const heldScripts: string[] = []
	const insufficientEvidenceScripts: string[] = []

	for (const script of allScripts) {
		const rows = rowsByScript.get(script) ?? []
		const cleanEntry = cleanByScript.get(script) ?? null
		const arm = summarizeCheckpoint3ArmRows(rows, "learned")
		const cleanBoundVerdict = cleanEntry?.verdict ?? Checkpoint3Verdict.InsufficientEvidence
		const fixPrecisionPassed = arm.fixCount > 0 && arm.fixPrecision != null && arm.fixPrecision >= minFixPrecision

		const scriptHardNegQueries = (hardNegByScript.get(script) ?? []).filter((q) => q.isHardNegative)
		const scriptHardNegWrongFixes = scriptHardNegQueries.filter((q) => q.action === "FIX").length
		const hardNegativeSupportMissing = scriptHardNegQueries.length === 0

		const scriptHardNegRate = scriptHardNegQueries.length
			? 1 - scriptHardNegWrongFixes / scriptHardNegQueries.length
			: null

		let hardNegativeVerdict: Checkpoint3Verdict

		if (
			input.globalHardNegative.verdict === Checkpoint3Verdict.Fail ||
			(scriptHardNegRate != null && scriptHardNegRate < minHardNegDisc)
		) {
			hardNegativeVerdict = Checkpoint3Verdict.Fail
		} else if (hardNegativeSupportMissing) {
			hardNegativeVerdict = Checkpoint3Verdict.InsufficientEvidence
		} else {
			hardNegativeVerdict = input.globalHardNegative.verdict
		}

		const reasons: string[] = []
		let verdict: Checkpoint3Verdict = Checkpoint3Verdict.Pass

		const downgrade = (next: Checkpoint3Verdict, reason: string): void => {
			reasons.push(reason)

			if (next === Checkpoint3Verdict.Fail) {
				verdict = Checkpoint3Verdict.Fail
			} else if (next === Checkpoint3Verdict.InsufficientEvidence && verdict !== Checkpoint3Verdict.Fail) {
				verdict = Checkpoint3Verdict.InsufficientEvidence
			}
		}

		if (cleanBoundVerdict !== Checkpoint3Verdict.Pass) {
			downgrade(
				cleanBoundVerdict,
				cleanEntry != null
					? `Clean bound ${cleanEntry.verdict} (n=${cleanEntry.independentClusterCount}, k=${cleanEntry.erroneousClusterCount}, ub95=${cleanEntry.upperBound95?.toFixed(5) ?? "n/a"}).`
					: "No clean queries observed for script."
			)
		}

		if (!fixPrecisionPassed) {
			if (arm.fixCount === 0) {
				downgrade(
					Checkpoint3Verdict.InsufficientEvidence,
					"Zero automatic FIX decisions emitted for script; cannot verify FIX precision."
				)
			} else {
				downgrade(
					Checkpoint3Verdict.Fail,
					`Script FIX precision ${((arm.fixPrecision ?? 0) * 100).toFixed(2)}% (${arm.fixCorrectCount}/${arm.fixCount}) is below ${(minFixPrecision * 100).toFixed(1)}% floor.`
				)
			}
		}

		if (hardNegativeVerdict !== Checkpoint3Verdict.Pass) {
			downgrade(
				hardNegativeVerdict,
				scriptHardNegRate != null && scriptHardNegRate < minHardNegDisc
					? `Script hard-negative discrimination ${(scriptHardNegRate * 100).toFixed(2)}% (wrong fixes=${scriptHardNegWrongFixes}/${scriptHardNegQueries.length}) is below ${(minHardNegDisc * 100).toFixed(1)}%.`
					: hardNegativeSupportMissing
						? "No per-script hard-negative queries observed for script (hardNegativeQueryCount=0)."
						: `Global hard-negative panel verdict is ${input.globalHardNegative.verdict}.`
			)
		}

		if (!input.zeroOverheadVerified) {
			downgrade(
				input.exactPathQueriesChecked === 0 ? Checkpoint3Verdict.InsufficientEvidence : Checkpoint3Verdict.Fail,
				"Exact-path zero-overhead check did not pass."
			)
		}

		if (verdict === Checkpoint3Verdict.Pass) {
			promotedScripts.push(script)
		} else if (verdict === Checkpoint3Verdict.Fail) {
			heldScripts.push(script)
		} else {
			insufficientEvidenceScripts.push(script)
		}

		perScriptPromotion.push({
			script,
			verdict,
			cleanQueryCount: cleanEntry?.cleanQueryCount ?? 0,
			independentCleanClusterCount: cleanEntry?.independentClusterCount ?? 0,
			erroneousCleanClusterCount: cleanEntry?.erroneousClusterCount ?? 0,
			cleanUpperBound95: cleanEntry?.upperBound95 ?? null,
			cleanBoundVerdict,
			fixCount: arm.fixCount,
			fixCorrectCount: arm.fixCorrectCount,
			fixPrecision: arm.fixPrecision,
			fixPrecisionPassed,
			confirmCount: arm.confirmCount,
			acceptCount: arm.acceptCount,
			abstainCount: arm.abstainCount,
			hardNegativeQueryCount: scriptHardNegQueries.length,
			hardNegativeWrongFixCount: scriptHardNegWrongFixes,
			hardNegativeDiscriminationRate: scriptHardNegRate,
			hardNegativeSupportMissing,
			hardNegativeVerdict,
			reasons,
		})
	}

	return {
		perScriptPromotion,
		promotedScripts,
		heldScripts,
		insufficientEvidenceScripts,
	}
}

/**
 * Aggregates learned-ranker vetoes and hard-invariant blocks across paired Checkpoint 3 rows.
 */
export function summarizeRankerVetoes(
	rows: readonly Checkpoint3PairedQueryResult[],
	exactPathTelemetry: LearnedRoutingTelemetry
): Checkpoint3RankerVetoSummary {
	return summarizeCheckpoint3RankerVetoes(rows, exactPathTelemetry)
}

/**
 * Evaluates all Checkpoint 3 promotion criteria and produces a complete {@link Checkpoint3Receipt}.
 */
export function evaluateCheckpoint3(input: {
	readonly pairedResults: readonly Checkpoint3PairedQueryResult[]
	readonly hardNegativeQueries: readonly Checkpoint3HardNegativeQuery[]
	readonly exactPathQueriesChecked: number
	readonly exactPathTelemetry: LearnedRoutingTelemetry
	readonly quantization: Checkpoint3QuantizationReceipt | null
	readonly runtimeBench: Checkpoint3RuntimeBenchReceipt
	readonly artifactTuple: Checkpoint3Receipt["artifactTuple"]
	readonly retrieverCacheDiagnostics?: ScopedRBQ1CacheDiagnostics | null
	readonly corruptionHeadRoutingExecuted?: boolean
	readonly minCleanClustersPerScript?: number
	readonly maxCleanErrorUpperBound?: number
	readonly minFixPrecision?: number
}): Checkpoint3Receipt {
	const minFixPrecision = input.minFixPrecision ?? CHECKPOINT3_MIN_FIX_PRECISION
	const deterministic = summarizeCheckpoint3ArmRows(input.pairedResults, "deterministic")
	const learned = summarizeCheckpoint3ArmRows(input.pairedResults, "learned")

	const cleanErrorByScript = evaluateCleanErrorBoundsByScript(input.pairedResults, {
		...(input.minCleanClustersPerScript != null ? { minClusters: input.minCleanClustersPerScript } : {}),
		...(input.maxCleanErrorUpperBound != null ? { maxUpperBound: input.maxCleanErrorUpperBound } : {}),
	})

	let cleanErrorOverallVerdict: Checkpoint3Verdict

	if (!cleanErrorByScript.length) {
		cleanErrorOverallVerdict = Checkpoint3Verdict.InsufficientEvidence
	} else if (cleanErrorByScript.some((s) => s.verdict === Checkpoint3Verdict.Fail)) {
		cleanErrorOverallVerdict = Checkpoint3Verdict.Fail
	} else if (cleanErrorByScript.some((s) => s.verdict === Checkpoint3Verdict.InsufficientEvidence)) {
		cleanErrorOverallVerdict = Checkpoint3Verdict.InsufficientEvidence
	} else {
		cleanErrorOverallVerdict = Checkpoint3Verdict.Pass
	}

	const hardNegative = evaluateHardNegativePanel(input.hardNegativeQueries, {
		learnedFixCount: learned.fixCount,
	})

	const t = input.exactPathTelemetry

	const zeroOverheadVerified =
		input.exactPathQueriesChecked > 0 &&
		t.gbdtRankerCalls === 0 &&
		t.spanEmbedCalls === 0 &&
		t.rabitqBlobReads === 0 &&
		t.detailDBReads === 0 &&
		(t.constrainedDecodeCalls ?? 0) === 0 &&
		(t.rankerVetoCalls ?? 0) === 0

	const fixPrecisionCheckPassed =
		learned.fixCount > 0 && learned.fixPrecision != null && learned.fixPrecision >= minFixPrecision

	const reasons: string[] = []
	let verdict: Checkpoint3Verdict = Checkpoint3Verdict.Pass

	const downgrade = (next: Checkpoint3Verdict, reason: string): void => {
		reasons.push(reason)

		if (next === Checkpoint3Verdict.Fail) {
			verdict = Checkpoint3Verdict.Fail
		} else if (next === Checkpoint3Verdict.InsufficientEvidence && verdict !== Checkpoint3Verdict.Fail) {
			verdict = Checkpoint3Verdict.InsufficientEvidence
		}
	}

	if (!fixPrecisionCheckPassed) {
		if (learned.fixCount === 0) {
			downgrade(Checkpoint3Verdict.InsufficientEvidence, "Zero automatic FIX decisions emitted by learned pipeline.")
		} else {
			downgrade(
				Checkpoint3Verdict.Fail,
				`Learned FIX precision ${(learned.fixPrecision! * 100).toFixed(2)}% is below ${(minFixPrecision * 100).toFixed(1)}% floor.`
			)
		}
	}

	if (cleanErrorOverallVerdict !== Checkpoint3Verdict.Pass) {
		const flagged = cleanErrorByScript
			.filter((s) => s.verdict !== Checkpoint3Verdict.Pass)
			.map(
				(s) =>
					`${s.script}:${s.verdict}(n=${s.independentClusterCount},k=${s.erroneousClusterCount},ub95=${s.upperBound95?.toFixed(5) ?? "n/a"})`
			)

		downgrade(
			cleanErrorOverallVerdict,
			`Clean erroneous semantic edit check: ${flagged.join(", ") || "no clean scripts"}.`
		)
	}

	if (hardNegative.verdict !== Checkpoint3Verdict.Pass) {
		downgrade(
			hardNegative.verdict,
			hardNegative.blanketRefusalDetected
				? `Hard-negative panel failed due to blanket refusal (positive recall=${((hardNegative.positiveRecall ?? 0) * 100).toFixed(2)}%).`
				: `Hard-negative discrimination=${hardNegative.negativeDiscriminationRate != null ? (hardNegative.negativeDiscriminationRate * 100).toFixed(2) : "n/a"}% (wrong fixes=${hardNegative.negativeWrongFixCount}/${hardNegative.negativeQueryCount}).`
		)
	}

	if (deterministic.ungradedCount > 0 || learned.ungradedCount > 0) {
		downgrade(
			Checkpoint3Verdict.InsufficientEvidence,
			`Missing standardization observations left ungraded (deterministic=${deterministic.ungradedCount}, learned=${learned.ungradedCount}).`
		)
	}

	if (!zeroOverheadVerified) {
		downgrade(
			input.exactPathQueriesChecked === 0 ? Checkpoint3Verdict.InsufficientEvidence : Checkpoint3Verdict.Fail,
			`Exact-path zero-overhead check failed (checked=${input.exactPathQueriesChecked}, gbdt=${t.gbdtRankerCalls}, embed=${t.spanEmbedCalls}, rbq1=${t.rabitqBlobReads}, detail=${t.detailDBReads}, constrained=${t.constrainedDecodeCalls ?? 0}, veto=${t.rankerVetoCalls ?? 0}).`
		)
	}

	const scriptPromotion = evaluatePerScriptPromotionVerdicts({
		pairedResults: input.pairedResults,
		cleanErrorByScript,
		hardNegativeQueries: input.hardNegativeQueries,
		globalHardNegative: hardNegative,
		exactPathQueriesChecked: input.exactPathQueriesChecked,
		zeroOverheadVerified,
		minFixPrecision,
	})

	const rankerVetoSummary = summarizeRankerVetoes(input.pairedResults, input.exactPathTelemetry)
	const workBudgetSummary = summarizeCheckpoint3WorkBudget(input.pairedResults)
	const rb = input.runtimeBench

	const recordedArtifactTuple: Checkpoint3Receipt["artifactTuple"] = {
		...input.artifactTuple,
		corruptionHeadVersion:
			input.corruptionHeadRoutingExecuted === false ? null : input.artifactTuple.corruptionHeadVersion,
	}

	return {
		verdict,
		reasons,
		promotedScripts: scriptPromotion.promotedScripts,
		heldScripts: scriptPromotion.heldScripts,
		insufficientEvidenceScripts: scriptPromotion.insufficientEvidenceScripts,
		perScriptPromotion: scriptPromotion.perScriptPromotion,
		rankerVetoSummary,
		artifactTuple: recordedArtifactTuple,
		deterministic,
		learned,
		fixPrecisionCheckPassed,
		cleanErrorByScript,
		cleanErrorOverallVerdict,
		hardNegative,
		exactPath: {
			exactQueriesChecked: input.exactPathQueriesChecked,
			telemetry: { ...t },
			zeroOverheadVerified,
		},
		workBudgetSummary,
		...(input.retrieverCacheDiagnostics !== undefined
			? { retrieverCacheDiagnostics: input.retrieverCacheDiagnostics }
			: {}),
		quantization: input.quantization,
		runtime: {
			coldP50Ms: rb.coldLatenciesMs.length ? (median(rb.coldLatenciesMs) ?? null) : null,
			coldP95Ms: rb.coldLatenciesMs.length ? (percentile(rb.coldLatenciesMs, 95) ?? null) : null,
			warmP50Ms: rb.warmLatenciesMs.length ? (median(rb.warmLatenciesMs) ?? null) : null,
			warmP95Ms: rb.warmLatenciesMs.length ? (percentile(rb.warmLatenciesMs, 95) ?? null) : null,
			bytesTransferred: rb.bytesTransferred,
			requestsCount: rb.requestsCount,
			fallbackFrequency: rb.totalQueries > 0 ? rb.fallbackInvocations / rb.totalQueries : 0,
			peakResidentRSSBytes: rb.peakResidentRSSBytes,
		},
	}
}
