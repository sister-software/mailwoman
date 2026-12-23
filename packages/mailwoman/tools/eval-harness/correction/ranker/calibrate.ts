// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Group-split isotonic calibration and policy threshold selection.
 *
 * Splits examples across connected entity groups (`buildEntityClusters`).
 * Fits pooled PAVA on the fit fold and locks thresholds out of fold.
 *
 * Disables `FIX` when no threshold clears `targetFixPrecision` and support.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { gbtScore, type GBT } from "@mailwoman/match/gbt"
import {
	applyIsotonicCurve,
	DEFAULT_MIN_DISTINGUISHABILITY_MARGIN,
	evaluateRankerFixEligibility,
	extractRankerFeatureMatrix,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type IsotonicCurve,
	type LearnedRankerDecisionReason,
	type LearnedRankerFeatureSchemaVersion,
} from "@mailwoman/resolver/ranking/learned-ranker"

import { brier, ece, fitIsotonic, type ReliabilityBin } from "#tools/eval-harness/calibration/isotonic"
import { numpyInterp, numpyLinspace } from "#tools/eval-harness/calibration/numpy"
import { buildEntityClusters } from "#tools/eval-harness/correction/grouping"
import {
	isRankerTrainingExampleEligible,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import {
	AtlasSearchableStatus,
	TrainingExposureStatus,
	type CorrectionEvalCase,
} from "#tools/eval-harness/correction/schema"

const DEFAULT_TARGET_FIX_PRECISION = 0.98
const DEFAULT_CONFIRM_PRECISION = 0.8
const DEFAULT_CURVE_KNOTS = 61
const DEFAULT_ECE_BINS = 10
const DEFAULT_MIN_FIX_SUPPORT = 20
const MIN_SMALL_SPLIT_FIX_SUPPORT = 5
const MIN_SCRIPT_CALIBRATION_SAMPLES = 20
const LOGIT_CLAMP = 40
const HIGH_TAIL_SPLIT_X = 0.8
const DEFAULT_CALIBRATION_FOLD_SEED = "ranker-calibration-fold-v1"

/**
 * Precision-versus-coverage operating point evaluated under the full serving policy.
 */
export interface CalibrationOperatingPoint {
	readonly threshold: number
	readonly acceptedCount: number
	readonly correctCount: number
	readonly coverage: number
	readonly precision: number | null
	readonly blockedByPolicyCount: number
}

/**
 * Per-script out-of-fold calibration summary reported on the selection fold of `calibration.jsonl`.
 */
export interface PerScriptCalibrationReport {
	readonly script: string
	readonly n: number
	readonly rawECE: number
	readonly calibratedECE: number
	readonly rawBrier: number
	readonly calibratedBrier: number
	readonly fixCount: number
	readonly fixCoverage: number
	readonly fixPrecision: number | null
	readonly confirmOnlyCount: number
	readonly confirmOnlyCoverage: number
	readonly confirmOnlyPrecision: number | null
}

/**
 * Complete group-split calibration fit and reliability receipt produced strictly from `calibration.jsonl`.
 */
export interface RankerCalibrationReport {
	readonly curve: IsotonicCurve
	readonly allowFix: boolean
	readonly fixThreshold: number | null
	readonly confirmThreshold: number
	readonly minDistinguishabilityMargin: number
	readonly minFixSupportCount: number
	readonly targetFixPrecision: number
	readonly achievedFixPrecision: number | null
	readonly fixSupportCount: number
	readonly confirmOnlyCount: number
	readonly confirmOnlyCorrectCount: number
	readonly confirmOnlyPrecision: number | null
	readonly confirmOnlyCoverage: number
	readonly calibrationQueryCount: number
	readonly fitFoldQueryCount: number
	readonly selectFoldQueryCount: number
	readonly fitFoldClusterCount: number
	readonly selectFoldClusterCount: number
	readonly rawECE: number
	readonly calibratedECE: number
	readonly rawBrier: number
	readonly calibratedBrier: number
	readonly reliabilityRaw: readonly ReliabilityBin[]
	readonly reliabilityCalibrated: readonly ReliabilityBin[]
	readonly precisionCoverageCurve: readonly CalibrationOperatingPoint[]
	readonly perScript: readonly PerScriptCalibrationReport[]
}

/**
 * Options controlling {@link calibrateRankerModel}.
 */
export interface CalibrateRankerOptions {
	readonly targetFixPrecision?: number
	readonly targetConfirmPrecision?: number
	readonly minDistinguishabilityMargin?: number
	readonly minFixSupportCount?: number
	readonly curveKnots?: number
	readonly eceBins?: number
	readonly foldSeed?: string
	readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion
}

interface RawScoredExample {
	readonly example: CandidateListExample
	readonly rawWinnerProb: number
	readonly rawRunnerUpProb: number | null
	readonly winnerIndex: number
	readonly hasRunnerUp: boolean
	readonly winnerIsCorrect: boolean
	readonly winnerBeatNoMatch: boolean
}

interface SelectFoldScoredExample {
	readonly script: string
	readonly rawWinnerProb: number
	readonly calibratedConfidence: number
	readonly calibratedMarginToSecond: number
	readonly winnerIsCorrect: boolean
	readonly winnerBeatNoMatch: boolean
	readonly fixRefusalReason: LearnedRankerDecisionReason | null
}

function toClusterEvalCase(example: CandidateListExample): CorrectionEvalCase {
	return {
		caseID: example.caseID,
		source: example.source,
		input: example.input ?? example.caseID,
		country: example.country,
		script: example.script,
		category: example.category,
		entityGroupID: example.entityGroupID,
		linkedAliasGroupIDs: [...(example.linkedAliasGroupIDs ?? [])],
		acceptableRecordIDs: [],
		expectAbstain: example.expectAbstain,
		acceptableFieldChanges: [],
		expectedComponents: null,
		addressKey: example.addressKey ?? null,
		atlas_searchable: AtlasSearchableStatus.Unverified,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unknown,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: null,
	}
}

/**
 * Deterministically partitions eligible calibration examples into two disjoint entity-group folds.
 *
 * The fit fold fits isotonic regression and the selection fold measures reliability and locks thresholds.
 */
export function splitCalibrationByEntityGroups(
	eligibleExamples: readonly CandidateListExample[],
	foldSeed: string = DEFAULT_CALIBRATION_FOLD_SEED
): {
	readonly fitFold: readonly CandidateListExample[]
	readonly selectFold: readonly CandidateListExample[]
	readonly fitClusterCount: number
	readonly selectClusterCount: number
} {
	const byCaseID = new Map<string, CandidateListExample>()

	for (const example of eligibleExamples) {
		byCaseID.set(example.caseID, example)
	}

	const clusters = buildEntityClusters(eligibleExamples.map(toClusterEvalCase))

	if (clusters.length < 2) {
		throw new Error(
			"calibrateRankerModel requires at least two connected entity groups to separate isotonic fitting from threshold selection"
		)
	}

	const orderedClusters = [...clusters].toSorted((left, right) => {
		const leftHash = sha256Hex(`${foldSeed}|${left.clusterID}`)
		const rightHash = sha256Hex(`${foldSeed}|${right.clusterID}`)

		return leftHash.localeCompare(rightHash) || left.clusterID.localeCompare(right.clusterID)
	})

	const fitFold: CandidateListExample[] = []
	const selectFold: CandidateListExample[] = []
	let fitClusterCount = 0
	let selectClusterCount = 0

	for (const cluster of orderedClusters) {
		const members = cluster.cases
			.map((entry) => byCaseID.get(entry.caseID))
			.filter((entry): entry is CandidateListExample => entry != null)

		if (!members.length) continue

		// Guarantee both folds stay non-empty while keeping cluster sizes balanced near 50/50.
		const assignToFit =
			fitClusterCount === 0 ? true : selectClusterCount === 0 ? false : fitFold.length <= selectFold.length

		if (assignToFit) {
			fitFold.push(...members)
			fitClusterCount += 1
		} else {
			selectFold.push(...members)
			selectClusterCount += 1
		}
	}

	return {
		fitFold,
		selectFold,
		fitClusterCount,
		selectClusterCount,
	}
}

function scoreExampleRaw(
	model: GBT,
	example: CandidateListExample,
	featureSchemaVersion: LearnedRankerFeatureSchemaVersion
): RawScoredExample {
	if (!example.candidates.length) {
		return {
			example,
			rawWinnerProb: 0,
			rawRunnerUpProb: null,
			winnerIndex: -1,
			hasRunnerUp: false,
			winnerIsCorrect: false,
			winnerBeatNoMatch: false,
		}
	}

	const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(example.query, example.candidates, {
		featureSchemaVersion,
	})

	const noMatchLogit = gbtScore(model, noMatchFeatures)
	const logits = candidateFeatures.map((features) => gbtScore(model, features))

	let maxLogit = noMatchLogit

	for (const val of logits) {
		if (val > maxLogit) {
			maxLogit = val
		}
	}

	const expNoMatch = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, noMatchLogit - maxLogit)))
	let sumExp = expNoMatch
	const exps = new Float64Array(logits.length)

	for (let i = 0; i < logits.length; i++) {
		const e = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, logits[i]! - maxLogit)))

		exps[i] = e
		sumExp += e
	}

	const order = Array.from({ length: logits.length }, (_, idx) => idx).toSorted(
		(a, b) => logits[b]! - logits[a]! || a - b
	)

	const bestIdx = order[0]!
	const runnerUpIdx = order.length > 1 ? order[1]! : -1
	const rawWinnerProb = sumExp > 0 ? exps[bestIdx]! / sumExp : 0
	const rawRunnerUpProb = runnerUpIdx >= 0 && sumExp > 0 ? exps[runnerUpIdx]! / sumExp : null
	const winnerIsCorrect = !example.expectAbstain && example.positiveCandidateIndices.includes(bestIdx)
	const winnerBeatNoMatch = logits[bestIdx]! > noMatchLogit

	return {
		example,
		rawWinnerProb,
		rawRunnerUpProb,
		winnerIndex: bestIdx,
		hasRunnerUp: runnerUpIdx >= 0,
		winnerIsCorrect,
		winnerBeatNoMatch,
	}
}

/**
 * Compresses a raw PAVA fit into a compact monotone piecewise-linear {@link IsotonicCurve}.
 */
export function compressIsotonicCurve(
	xs: readonly number[],
	g: readonly number[],
	knots: number = DEFAULT_CURVE_KNOTS
): IsotonicCurve {
	if (!xs.length) {
		return { xs: [0, 1], ys: [0, 1] }
	}

	const totalKnots = Math.max(2, knots)
	const lowerCount = Math.max(2, Math.floor(totalKnots / 3))
	const upperCount = Math.max(2, totalKnots - lowerCount + 1)

	const grid = [
		...numpyLinspace(0, HIGH_TAIL_SPLIT_X, lowerCount),
		...numpyLinspace(HIGH_TAIL_SPLIT_X, 1, upperCount).slice(1),
	]

	const curveXs: number[] = []
	const curveYs: number[] = []

	for (const x of grid) {
		const y = Math.max(0, Math.min(1, numpyInterp(x, xs, g)))
		const roundedX = Number(x.toFixed(6))
		const roundedY = Number(y.toFixed(6))

		// Preserve monotonicity against floating-point rounding.
		const prevY = curveYs.at(-1) ?? 0

		curveXs.push(roundedX)
		curveYs.push(Math.max(prevY, roundedY))
	}

	return { xs: curveXs, ys: curveYs }
}

function emitsFixAtThreshold(row: SelectFoldScoredExample, threshold: number): boolean {
	return row.winnerBeatNoMatch && row.calibratedConfidence >= threshold && row.fixRefusalReason == null
}

function emitsConfirmOnly(
	row: SelectFoldScoredExample,
	confirmThreshold: number,
	allowFix: boolean,
	fixThreshold: number | null
): boolean {
	if (!row.winnerBeatNoMatch || row.calibratedConfidence < confirmThreshold) return false

	if (allowFix && fixThreshold != null && emitsFixAtThreshold(row, fixThreshold)) {
		return false
	}

	return true
}

/**
 * Fits pooled isotonic calibration on the fit fold and locks thresholds on the selection fold.
 *
 * Evaluates every candidate threshold under the full serving policy.
 * Disables automatic `FIX` (`allowFix: false`, `fixThreshold: null`) when support is insufficient.
 */
export function calibrateRankerModel(
	model: GBT,
	calibrationExamples: readonly CandidateListExample[],
	options: CalibrateRankerOptions = {}
): RankerCalibrationReport {
	const eligibleExamples = calibrationExamples.filter(isRankerTrainingExampleEligible)

	if (!eligibleExamples.length) {
		throw new Error("calibrateRankerModel requires at least one eligible calibration example")
	}

	const targetFixPrecision = options.targetFixPrecision ?? DEFAULT_TARGET_FIX_PRECISION
	const targetConfirmPrecision = options.targetConfirmPrecision ?? DEFAULT_CONFIRM_PRECISION
	const minDistinguishabilityMargin = options.minDistinguishabilityMargin ?? DEFAULT_MIN_DISTINGUISHABILITY_MARGIN
	const curveKnots = options.curveKnots ?? DEFAULT_CURVE_KNOTS
	const eceBins = options.eceBins ?? DEFAULT_ECE_BINS
	const foldSeed = options.foldSeed ?? DEFAULT_CALIBRATION_FOLD_SEED
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION

	const { fitFold, selectFold, fitClusterCount, selectClusterCount } = splitCalibrationByEntityGroups(
		eligibleExamples,
		foldSeed
	)

	// 1. Fit pooled isotonic calibration curve strictly on `fitFold`.
	const fitScored = fitFold.map((example) => scoreExampleRaw(model, example, featureSchemaVersion))
	const fitRawProbs = fitScored.map((row) => row.rawWinnerProb)
	const fitLabels = fitScored.map((row) => (row.winnerIsCorrect ? 1 : 0))

	const { xs, g } = fitIsotonic(fitRawProbs, fitLabels)
	const curve = compressIsotonicCurve(xs, g, curveKnots)

	// 2. Score `selectFold` out-of-fold against the full serving policy.
	const selectScored: SelectFoldScoredExample[] = selectFold.map((example) => {
		const raw = scoreExampleRaw(model, example, featureSchemaVersion)
		const calibratedConfidence = applyIsotonicCurve(curve, raw.rawWinnerProb)

		const calibratedRunnerUp = raw.rawRunnerUpProb != null ? applyIsotonicCurve(curve, raw.rawRunnerUpProb) : null

		const calibratedMarginToSecond =
			calibratedRunnerUp != null ? Math.max(0, calibratedConfidence - calibratedRunnerUp) : calibratedConfidence

		const winnerInput = raw.winnerIndex >= 0 ? example.candidates[raw.winnerIndex] : null

		const fixRefusalReason = evaluateRankerFixEligibility({
			query: example.query,
			winner: winnerInput,
			hasRunnerUp: raw.hasRunnerUp,
			calibratedMarginToSecond,
			minDistinguishabilityMargin,
		})

		return {
			script: example.script,
			rawWinnerProb: raw.rawWinnerProb,
			calibratedConfidence,
			calibratedMarginToSecond,
			winnerIsCorrect: raw.winnerIsCorrect,
			winnerBeatNoMatch: raw.winnerBeatNoMatch,
			fixRefusalReason,
		}
	})

	const selectRawProbs = selectScored.map((row) => row.rawWinnerProb)
	const selectCalProbs = selectScored.map((row) => row.calibratedConfidence)
	const selectLabels = selectScored.map((row) => (row.winnerIsCorrect ? 1 : 0))

	const rawReliability = ece(selectRawProbs, selectLabels, eceBins)
	const calReliability = ece(selectCalProbs, selectLabels, eceBins)
	const rawBrier = brier(selectRawProbs, selectLabels)
	const calibratedBrier = brier(selectCalProbs, selectLabels)

	// 3. Scan candidate thresholds under the full serving policy on `selectFold`.
	// Never fall back to a 1-sample tail or threshold 1.0: disable `FIX` explicitly on insufficient support.
	const thresholdGrid = numpyLinspace(0.5, 0.999, 200).map((t) => Number(t.toFixed(4)))

	const minFixSupportCount =
		options.minFixSupportCount ??
		Math.min(DEFAULT_MIN_FIX_SUPPORT, Math.max(MIN_SMALL_SPLIT_FIX_SUPPORT, Math.floor(selectScored.length * 0.1)))

	let allowFix = false
	let lockedFixThreshold: number | null = null
	let achievedFixPrecision: number | null = null
	let fixSupportCount = 0

	for (const threshold of thresholdGrid) {
		let accepted = 0
		let correct = 0

		for (const row of selectScored) {
			if (emitsFixAtThreshold(row, threshold)) {
				accepted += 1

				if (row.winnerIsCorrect) {
					correct += 1
				}
			}
		}

		if (accepted >= minFixSupportCount) {
			const prec = correct / accepted

			if (prec >= targetFixPrecision) {
				allowFix = true
				lockedFixThreshold = threshold
				achievedFixPrecision = prec
				fixSupportCount = accepted

				break
			}
		}
	}

	// 4. Select `confirmThreshold` evaluating CONFIRM-only predictions (excluding FIX emissions).
	const maxConfirmThreshold =
		lockedFixThreshold != null ? Math.max(0.45, Number((lockedFixThreshold - 0.01).toFixed(4))) : 0.99

	let lockedConfirmThreshold = Math.min(0.65, maxConfirmThreshold)

	for (const threshold of numpyLinspace(0.45, maxConfirmThreshold, 30).map((t) => Number(t.toFixed(4)))) {
		let confirmAccepted = 0
		let confirmCorrect = 0

		for (const row of selectScored) {
			if (emitsConfirmOnly(row, threshold, allowFix, lockedFixThreshold)) {
				confirmAccepted += 1

				if (row.winnerIsCorrect) {
					confirmCorrect += 1
				}
			}
		}

		if (confirmAccepted > 0 && confirmCorrect / confirmAccepted >= targetConfirmPrecision) {
			lockedConfirmThreshold = Math.min(threshold, maxConfirmThreshold)

			break
		}
	}

	let confirmOnlyCount = 0
	let confirmOnlyCorrectCount = 0

	for (const row of selectScored) {
		if (emitsConfirmOnly(row, lockedConfirmThreshold, allowFix, lockedFixThreshold)) {
			confirmOnlyCount += 1

			if (row.winnerIsCorrect) {
				confirmOnlyCorrectCount += 1
			}
		}
	}

	const confirmOnlyPrecision = confirmOnlyCount > 0 ? confirmOnlyCorrectCount / confirmOnlyCount : null
	const confirmOnlyCoverage = confirmOnlyCount / selectScored.length

	const reportThresholds = [0.5, 0.7, 0.8, 0.9, 0.95, 0.98, ...(lockedFixThreshold != null ? [lockedFixThreshold] : [])]
		.filter((t, idx, arr) => arr.indexOf(t) === idx)
		.toSorted((a, b) => a - b)

	const precisionCoverageCurve: CalibrationOperatingPoint[] = reportThresholds.map((threshold) => {
		let accepted = 0
		let correct = 0
		let blockedByPolicy = 0

		for (const row of selectScored) {
			if (row.winnerBeatNoMatch && row.calibratedConfidence >= threshold) {
				if (row.fixRefusalReason != null) {
					blockedByPolicy += 1
				} else {
					accepted += 1

					if (row.winnerIsCorrect) {
						correct += 1
					}
				}
			}
		}

		return {
			threshold,
			acceptedCount: accepted,
			correctCount: correct,
			coverage: accepted / selectScored.length,
			precision: accepted > 0 ? correct / accepted : null,
			blockedByPolicyCount: blockedByPolicy,
		}
	})

	const scripts = [...new Set(selectScored.map((row) => row.script))].toSorted()
	const perScript: PerScriptCalibrationReport[] = []

	for (const script of scripts) {
		const idxs = selectScored.flatMap((row, idx) => (row.script === script ? [idx] : []))

		if (idxs.length < MIN_SCRIPT_CALIBRATION_SAMPLES) continue

		const subRaw = idxs.map((i) => selectRawProbs[i]!)
		const subCal = idxs.map((i) => selectCalProbs[i]!)
		const subLab = idxs.map((i) => selectLabels[i]!)

		let fixAccepted = 0
		let fixCorrect = 0
		let scriptConfirmCount = 0
		let scriptConfirmCorrect = 0

		for (const i of idxs) {
			const row = selectScored[i]!

			if (allowFix && lockedFixThreshold != null && emitsFixAtThreshold(row, lockedFixThreshold)) {
				fixAccepted += 1

				if (row.winnerIsCorrect) {
					fixCorrect += 1
				}
			} else if (emitsConfirmOnly(row, lockedConfirmThreshold, allowFix, lockedFixThreshold)) {
				scriptConfirmCount += 1

				if (row.winnerIsCorrect) {
					scriptConfirmCorrect += 1
				}
			}
		}

		perScript.push({
			script,
			n: idxs.length,
			rawECE: ece(subRaw, subLab, eceBins).e,
			calibratedECE: ece(subCal, subLab, eceBins).e,
			rawBrier: brier(subRaw, subLab),
			calibratedBrier: brier(subCal, subLab),
			fixCount: fixAccepted,
			fixCoverage: fixAccepted / idxs.length,
			fixPrecision: fixAccepted > 0 ? fixCorrect / fixAccepted : null,
			confirmOnlyCount: scriptConfirmCount,
			confirmOnlyCoverage: scriptConfirmCount / idxs.length,
			confirmOnlyPrecision: scriptConfirmCount > 0 ? scriptConfirmCorrect / scriptConfirmCount : null,
		})
	}

	return {
		curve,
		allowFix,
		fixThreshold: lockedFixThreshold,
		confirmThreshold: lockedConfirmThreshold,
		minDistinguishabilityMargin,
		minFixSupportCount,
		targetFixPrecision,
		achievedFixPrecision,
		fixSupportCount,
		confirmOnlyCount,
		confirmOnlyCorrectCount,
		confirmOnlyPrecision,
		confirmOnlyCoverage,
		calibrationQueryCount: eligibleExamples.length,
		fitFoldQueryCount: fitFold.length,
		selectFoldQueryCount: selectFold.length,
		fitFoldClusterCount: fitClusterCount,
		selectFoldClusterCount: selectClusterCount,
		rawECE: rawReliability.e,
		calibratedECE: calReliability.e,
		rawBrier,
		calibratedBrier,
		reliabilityRaw: rawReliability.rows,
		reliabilityCalibrated: calReliability.rows,
		precisionCoverageCurve,
		perScript,
	}
}
