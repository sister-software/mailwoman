// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal statistical and arm-aggregation helpers for Checkpoint 3 evaluation.
 */

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import type {
	Checkpoint3ArmSummary,
	Checkpoint3HardNegativeQuery,
	Checkpoint3HardNegativeSummary,
	Checkpoint3PairedQueryResult,
	Checkpoint3RankerVetoSummary,
	Checkpoint3Verdict,
	Checkpoint3WorkBudgetSummary,
	PerScriptCleanErrorBound,
	PerScriptPromotionVerdict,
} from "#tools/eval-harness/correction/checkpoint3"
import { buildEntityClusters } from "#tools/eval-harness/correction/grouping"
import {
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
} from "#tools/eval-harness/correction/schema"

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
 */
export function computeClopperPearsonUpperBound(k: number, n: number, alpha = 0.05): number | null {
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

/**
 * Reports whether `components[key]` holds a non-empty string or string array.
 */
export function hasExpectedComponentValue(components: ExpectedComponents | null, key: string): boolean {
	if (components == null) return false

	const raw = components[key]

	if (raw == null) return false

	if (Array.isArray(raw)) {
		return raw.some((entry) => entry.trim().length > 0)
	}

	return raw.trim().length > 0
}

/**
 * Summarizes precision, recall, and semantic vs. enrichment `FIX` counts for one Checkpoint 3 arm.
 */
export function summarizeCheckpoint3ArmRows(
	rows: readonly Checkpoint3PairedQueryResult[],
	arm: "deterministic" | "learned"
): Checkpoint3ArmSummary {
	let needsCorrectionCount = 0
	let fixCount = 0
	let fixCorrectCount = 0
	let needsCorrectionFixedCorrectCount = 0
	let semanticFixCount = 0
	let semanticFixCorrectCount = 0
	let enrichmentFixCount = 0
	let enrichmentFixCorrectCount = 0
	let confirmCount = 0
	let confirmCorrectCount = 0
	let acceptCount = 0
	let abstainCount = 0
	let ungradedCount = 0
	let overallCorrect = 0

	for (const row of rows) {
		const obs = row[arm]

		if (obs.action === "UNGRADED") {
			ungradedCount += 1

			continue
		}

		if (row.needsCorrection) {
			needsCorrectionCount += 1
		}

		if (obs.correct) {
			overallCorrect += 1
		}

		if (obs.action === "FIX") {
			fixCount += 1

			if (obs.fixKind === "enrichment") {
				enrichmentFixCount += 1

				if (obs.correct) {
					enrichmentFixCorrectCount += 1
				}
			} else {
				semanticFixCount += 1

				if (obs.correct) {
					semanticFixCorrectCount += 1
				}
			}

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
	const gradedQueries = totalQueries - ungradedCount

	return {
		totalQueries,
		needsCorrectionCount,
		fixCount,
		fixCorrectCount,
		fixPrecision: fixCount > 0 ? fixCorrectCount / fixCount : null,
		fixRecallOverNeedsCorrection:
			needsCorrectionCount > 0 ? needsCorrectionFixedCorrectCount / needsCorrectionCount : null,
		semanticFixCount,
		semanticFixCorrectCount,
		semanticFixPrecision: semanticFixCount > 0 ? semanticFixCorrectCount / semanticFixCount : null,
		enrichmentFixCount,
		enrichmentFixCorrectCount,
		enrichmentFixPrecision: enrichmentFixCount > 0 ? enrichmentFixCorrectCount / enrichmentFixCount : null,
		confirmCount,
		confirmCorrectCount,
		confirmPrecision: confirmCount > 0 ? confirmCorrectCount / confirmCount : null,
		acceptCount,
		abstainCount,
		ungradedCount,
		overallCorrectRate: gradedQueries > 0 ? overallCorrect / gradedQueries : 0,
	}
}

/**
 * Maps each clean evaluation case ID to its connected-component cluster ID from `buildEntityClusters`.
 *
 * Matches the denominator used by `auditCleanScriptPower` (`devIndependentCleanGroups`).
 */
export function buildCleanClusterIDMap(cases: readonly CorrectionEvalCase[]): Map<string, string> {
	const cleanCases = cases.filter((item) => item.category === CorrectionCategory.Clean)
	const clusters = buildEntityClusters(cleanCases)
	const byCaseID = new Map<string, string>()

	for (const cluster of clusters) {
		for (const item of cluster.cases) {
			byCaseID.set(item.caseID, cluster.clusterID)
		}
	}

	return byCaseID
}

/**
 * Summarizes deterministic vs. learned `WorkBudget` truncation and counter maxima across paired rows.
 */
export function summarizeCheckpoint3WorkBudget(
	rows: readonly Checkpoint3PairedQueryResult[]
): Checkpoint3WorkBudgetSummary {
	let deterministicTruncatedCount = 0
	let learnedTruncatedCount = 0
	let deterministicMaxQueries = 0
	let learnedMaxQueries = 0
	let deterministicMaxRowsScanned = 0
	let learnedMaxRowsScanned = 0
	let deterministicMaxFallbackPasses = 0
	let learnedMaxFallbackPasses = 0

	for (const row of rows) {
		if (row.deterministic.budgetTruncated === true || row.deterministic.workBudgetUsage?.budgetTruncated === true) {
			deterministicTruncatedCount += 1
		}

		if (row.learned.budgetTruncated === true || row.learned.workBudgetUsage?.budgetTruncated === true) {
			learnedTruncatedCount += 1
		}

		const detUsage = row.deterministic.workBudgetUsage

		if (detUsage) {
			if (detUsage.queries > deterministicMaxQueries) {
				deterministicMaxQueries = detUsage.queries
			}

			if (detUsage.rowsScanned > deterministicMaxRowsScanned) {
				deterministicMaxRowsScanned = detUsage.rowsScanned
			}

			if (detUsage.fallbackPasses > deterministicMaxFallbackPasses) {
				deterministicMaxFallbackPasses = detUsage.fallbackPasses
			}
		}

		const learnedUsage = row.learned.workBudgetUsage

		if (learnedUsage) {
			if (learnedUsage.queries > learnedMaxQueries) {
				learnedMaxQueries = learnedUsage.queries
			}

			if (learnedUsage.rowsScanned > learnedMaxRowsScanned) {
				learnedMaxRowsScanned = learnedUsage.rowsScanned
			}

			if (learnedUsage.fallbackPasses > learnedMaxFallbackPasses) {
				learnedMaxFallbackPasses = learnedUsage.fallbackPasses
			}
		}
	}

	return {
		totalQueries: rows.length,
		deterministicTruncatedCount,
		learnedTruncatedCount,
		deterministicMaxQueries,
		learnedMaxQueries,
		deterministicMaxRowsScanned,
		learnedMaxRowsScanned,
		deterministicMaxFallbackPasses,
		learnedMaxFallbackPasses,
	}
}

/**
 * Aggregates learned-ranker vetoes and hard-invariant blocks across paired Checkpoint 3 rows.
 */
export function summarizeCheckpoint3RankerVetoes(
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
 * Computes independent per-script promotion verdicts alongside global safety checks.
 */
export function computePerScriptPromotionVerdicts(
	input: {
		readonly pairedResults: readonly Checkpoint3PairedQueryResult[]
		readonly cleanErrorByScript: readonly PerScriptCleanErrorBound[]
		readonly hardNegativeQueries: readonly Checkpoint3HardNegativeQuery[]
		readonly globalHardNegative: Checkpoint3HardNegativeSummary
		readonly exactPathQueriesChecked: number
		readonly zeroOverheadVerified: boolean
		readonly minFixPrecision?: number
		readonly minHardNegativeDiscrimination?: number
	},
	defaults: {
		readonly defaultMinFixPrecision: number
		readonly defaultMinHardNegativeDiscrimination: number
	}
): {
	readonly perScriptPromotion: readonly PerScriptPromotionVerdict[]
	readonly promotedScripts: readonly string[]
	readonly heldScripts: readonly string[]
	readonly insufficientEvidenceScripts: readonly string[]
} {
	const minFixPrecision = input.minFixPrecision ?? defaults.defaultMinFixPrecision
	const minHardNegDisc = input.minHardNegativeDiscrimination ?? defaults.defaultMinHardNegativeDiscrimination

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
		const cleanBoundVerdict: Checkpoint3Verdict = cleanEntry?.verdict ?? "insufficient_evidence"
		const fixPrecisionPassed = arm.fixCount > 0 && arm.fixPrecision != null && arm.fixPrecision >= minFixPrecision

		const scriptHardNegQueries = (hardNegByScript.get(script) ?? []).filter((q) => q.isHardNegative)
		const scriptHardNegWrongFixes = scriptHardNegQueries.filter((q) => q.action === "FIX").length
		const hardNegativeSupportMissing = scriptHardNegQueries.length === 0

		const scriptHardNegRate = scriptHardNegQueries.length
			? 1 - scriptHardNegWrongFixes / scriptHardNegQueries.length
			: null

		let hardNegativeVerdict: Checkpoint3Verdict

		if (
			input.globalHardNegative.verdict === "fail" ||
			(scriptHardNegRate != null && scriptHardNegRate < minHardNegDisc)
		) {
			hardNegativeVerdict = "fail"
		} else if (hardNegativeSupportMissing) {
			hardNegativeVerdict = "insufficient_evidence"
		} else {
			hardNegativeVerdict = input.globalHardNegative.verdict
		}

		const reasons: string[] = []
		let verdict: Checkpoint3Verdict = "pass"

		const downgrade = (next: Checkpoint3Verdict, reason: string): void => {
			reasons.push(reason)

			if (next === "fail") {
				verdict = "fail"
			} else if (next === "insufficient_evidence" && verdict !== "fail") {
				verdict = "insufficient_evidence"
			}
		}

		if (cleanBoundVerdict !== "pass") {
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
					"insufficient_evidence",
					"Zero automatic FIX decisions emitted for script; cannot verify FIX precision."
				)
			} else {
				downgrade(
					"fail",
					`Script FIX precision ${((arm.fixPrecision ?? 0) * 100).toFixed(2)}% (${arm.fixCorrectCount}/${arm.fixCount}) is below ${(minFixPrecision * 100).toFixed(1)}% floor.`
				)
			}
		}

		if (hardNegativeVerdict !== "pass") {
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
				input.exactPathQueriesChecked === 0 ? "insufficient_evidence" : "fail",
				"Exact-path zero-overhead check did not pass."
			)
		}

		if (verdict === "pass") {
			promotedScripts.push(script)
		} else if (verdict === "fail") {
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
