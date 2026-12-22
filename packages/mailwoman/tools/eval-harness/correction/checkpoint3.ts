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
import type { RaBitQComparisonReport } from "@mailwoman/neural/rabitq"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import { CorrectionCategory } from "#tools/eval-harness/correction/schema"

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
 */
export type Checkpoint3ArmAction = "ACCEPT" | "CONFIRM" | "FIX" | "ABSTAIN"

/**
 * One paired observation comparing the deterministic baseline against the learned pipeline.
 */
export interface Checkpoint3PairedQueryResult {
	readonly caseID: string
	readonly entityGroupID: string
	readonly script: string
	readonly category: CorrectionCategory
	readonly needsCorrection: boolean
	readonly deterministic: {
		readonly action: Checkpoint3ArmAction
		readonly correct: boolean
		readonly cleanErroneousSemanticFix: boolean
		readonly latencyMs: number
	}
	readonly learned: {
		readonly action: Checkpoint3ArmAction
		readonly correct: boolean
		readonly cleanErroneousSemanticFix: boolean
		readonly invokedFallback: boolean
		readonly latencyMs: number
		readonly rankerVetoed?: boolean
		readonly vetoReason?: string | null
		readonly hardInvariantBlocks?: number
	}
}

/**
 * One query in the mixed hard-negative + positive discrimination panel.
 */
export interface Checkpoint3HardNegativeQuery {
	readonly queryID: string
	readonly script?: string
	readonly isHardNegative: boolean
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
	readonly confirmCount: number
	readonly confirmCorrectCount: number
	readonly confirmPrecision: number | null
	readonly acceptCount: number
	readonly abstainCount: number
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
	readonly positiveCorrectFixCount: number
	readonly positiveConfirmCorrectCount: number
	readonly positiveAbstainedCount: number
	readonly positiveRecall: number | null
	readonly blanketRefusalDetected: boolean
	readonly verdict: Checkpoint3Verdict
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
		readonly parserVersion: string
		readonly corruptionHeadVersion: string | null
		readonly retrieverVersion: string | null
		readonly rabitqIndexSnapshot: string | null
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
 * Iteration count for Clopper-Pearson bisection (`2^-80 < 1e-24` width).
 */
const CLOPPER_PEARSON_BISECTION_STEPS = 80

function logBinomialCoeff(n: number, k: number): number {
	const m = Math.min(k, n - k)
	let sum = 0

	for (let i = 1; i <= m; i++) {
		sum += Math.log(n - m + i) - Math.log(i)
	}

	return sum
}

/**
 * Evaluates the binomial lower tail `P(X <= k)` for `X ~ Binomial(n, p)` using log-space summation.
 */
function binomialCDF(k: number, n: number, p: number): number {
	if (p <= 0) return 1

	if (p >= 1) return k >= n ? 1 : 0

	const logP = Math.log(p)
	const logQ = Math.log(1 - p)
	let maxLog = Number.NEGATIVE_INFINITY
	const terms: number[] = []

	for (let i = 0; i <= k; i++) {
		const lt = logBinomialCoeff(n, i) + i * logP + (n - i) * logQ

		terms.push(lt)

		if (lt > maxLog) {
			maxLog = lt
		}
	}

	let sum = 0

	for (const lt of terms) {
		sum += Math.exp(lt - maxLog)
	}

	return Math.exp(maxLog) * sum
}

/**
 * Computes the one-sided Clopper-Pearson upper bound for `k` events in `n` trials.
 *
 * Defaults to `alpha = 0.05` (95% one-sided bound) and returns `null` when `n <= 0`.
 */
export function clopperPearsonUpperBound(k: number, n: number, alpha = 0.05): number | null {
	if (n <= 0) return null

	if (k <= 0) return 1 - Math.pow(alpha, 1 / n)

	if (k >= n) return 1

	let lo = k / n
	let hi = 1

	for (let iter = 0; iter < CLOPPER_PEARSON_BISECTION_STEPS; iter++) {
		const mid = 0.5 * (lo + hi)
		const cdf = binomialCDF(k, n, mid)

		if (cdf > alpha) {
			lo = mid
		} else {
			hi = mid
		}
	}

	return 0.5 * (lo + hi)
}

function summarizeCheckpoint3Arm(
	rows: readonly Checkpoint3PairedQueryResult[],
	arm: "deterministic" | "learned"
): Checkpoint3ArmSummary {
	let needsCorrectionCount = 0
	let fixCount = 0
	let fixCorrectCount = 0
	let needsCorrectionFixedCorrectCount = 0
	let confirmCount = 0
	let confirmCorrectCount = 0
	let acceptCount = 0
	let abstainCount = 0
	let overallCorrect = 0

	for (const row of rows) {
		const obs = row[arm]

		if (row.needsCorrection) {
			needsCorrectionCount += 1
		}

		if (obs.correct) {
			overallCorrect += 1
		}

		if (obs.action === "FIX") {
			fixCount += 1

			if (obs.correct) {
				fixCorrectCount += 1

				if (row.needsCorrection) {
					needsCorrectionFixedCorrectCount += 1
				}
			}
		} else if (obs.action === "CONFIRM") {
			confirmCount += 1

			if (obs.correct) {
				confirmCorrectCount += 1
			}
		} else if (obs.action === "ACCEPT") {
			acceptCount += 1
		} else {
			abstainCount += 1
		}
	}

	const totalQueries = rows.length

	return {
		totalQueries,
		needsCorrectionCount,
		fixCount,
		fixCorrectCount,
		fixPrecision: fixCount > 0 ? fixCorrectCount / fixCount : null,
		fixRecallOverNeedsCorrection:
			needsCorrectionCount > 0 ? needsCorrectionFixedCorrectCount / needsCorrectionCount : null,
		confirmCount,
		confirmCorrectCount,
		confirmPrecision: confirmCount > 0 ? confirmCorrectCount / confirmCount : null,
		acceptCount,
		abstainCount,
		overallCorrectRate: totalQueries > 0 ? overallCorrect / totalQueries : 0,
	}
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

		let entry = byScript.get(row.script)

		if (!entry) {
			entry = { queryCount: 0, clusters: new Map() }
			byScript.set(row.script, entry)
		}

		entry.queryCount += 1
		const prevBad = entry.clusters.get(row.entityGroupID) ?? false

		entry.clusters.set(row.entityGroupID, prevBad || row.learned.cleanErroneousSemanticFix)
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
 * Reports wrong fixes and abstentions separately and fails blanket refusal when positive recall collapses.
 */
export function evaluateHardNegativePanel(
	queries: readonly Checkpoint3HardNegativeQuery[],
	options: { minDiscrimination?: number; minPositiveRecall?: number } = {}
): Checkpoint3HardNegativeSummary {
	const minDiscrimination = options.minDiscrimination ?? CHECKPOINT3_MIN_HARD_NEGATIVE_DISCRIMINATION
	const minPositiveRecall = options.minPositiveRecall ?? CHECKPOINT3_MIN_HARD_NEGATIVE_POSITIVE_RECALL

	let negativeQueryCount = 0
	let negativeWrongFixCount = 0
	let negativeAbstainedCount = 0
	let negativeConfirmCount = 0
	let positiveQueryCount = 0
	let positiveCorrectFixCount = 0
	let positiveConfirmCorrectCount = 0
	let positiveAbstainedCount = 0

	for (const q of queries) {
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

	const positiveRecall = positiveQueryCount > 0 ? positiveCorrectFixCount / positiveQueryCount : null

	const blanketRefusalDetected =
		positiveQueryCount > 0 &&
		(positiveCorrectFixCount === 0 || positiveRecall == null || positiveRecall < minPositiveRecall)

	let verdict: Checkpoint3Verdict

	if (negativeQueryCount === 0 || positiveQueryCount === 0) {
		verdict = Checkpoint3Verdict.InsufficientEvidence
	} else if (
		!blanketRefusalDetected &&
		negativeDiscriminationRate != null &&
		negativeDiscriminationRate >= minDiscrimination
	) {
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
		positiveCorrectFixCount,
		positiveConfirmCorrectCount,
		positiveAbstainedCount,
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
		const arm = summarizeCheckpoint3Arm(rows, "learned")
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
	let totalVetoedQueries = 0
	let vetoedCleanQueries = 0
	let vetoedNeedsCorrectionQueries = 0
	let vetoedHardNegativeQueries = 0
	let hardInvariantBlocks = exactPathTelemetry.hardInvariantBlocks
	const byReason: Record<string, number> = {}
	const byScript: Record<string, number> = {}

	for (const row of rows) {
		if (row.learned.hardInvariantBlocks != null && row.learned.hardInvariantBlocks > 0) {
			hardInvariantBlocks += row.learned.hardInvariantBlocks
		}

		const vetoed =
			row.learned.rankerVetoed === true || (row.learned.vetoReason != null && row.learned.vetoReason.length > 0)

		if (!vetoed) continue

		totalVetoedQueries += 1

		if (row.category === CorrectionCategory.Clean) {
			vetoedCleanQueries += 1
		}

		if (row.needsCorrection) {
			vetoedNeedsCorrectionQueries += 1
		}

		if (row.category === CorrectionCategory.AbsentFromRegister) {
			vetoedHardNegativeQueries += 1
		}

		const reason = row.learned.vetoReason?.trim() || "ranker_veto"

		byReason[reason] = (byReason[reason] ?? 0) + 1
		byScript[row.script] = (byScript[row.script] ?? 0) + 1
	}

	return {
		totalVetoedQueries,
		vetoedCleanQueries,
		vetoedNeedsCorrectionQueries,
		vetoedHardNegativeQueries,
		hardInvariantBlocks,
		byReason,
		byScript,
	}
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
	readonly corruptionHeadRoutingExecuted?: boolean
	readonly minCleanClustersPerScript?: number
	readonly maxCleanErrorUpperBound?: number
	readonly minFixPrecision?: number
}): Checkpoint3Receipt {
	const minFixPrecision = input.minFixPrecision ?? CHECKPOINT3_MIN_FIX_PRECISION
	const deterministic = summarizeCheckpoint3Arm(input.pairedResults, "deterministic")
	const learned = summarizeCheckpoint3Arm(input.pairedResults, "learned")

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

	const hardNegative = evaluateHardNegativePanel(input.hardNegativeQueries)

	const t = input.exactPathTelemetry

	const zeroOverheadVerified =
		input.exactPathQueriesChecked > 0 &&
		t.gbdtRankerCalls === 0 &&
		t.spanEmbedCalls === 0 &&
		t.rabitqBlobReads === 0 &&
		t.detailDBReads === 0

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

	if (!zeroOverheadVerified) {
		downgrade(
			input.exactPathQueriesChecked === 0 ? Checkpoint3Verdict.InsufficientEvidence : Checkpoint3Verdict.Fail,
			`Exact-path zero-overhead check failed (checked=${input.exactPathQueriesChecked}, gbdt=${t.gbdtRankerCalls}, embed=${t.spanEmbedCalls}, rbq1=${t.rabitqBlobReads}, detail=${t.detailDBReads}).`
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
