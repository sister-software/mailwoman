// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Isotonic calibration and precision-locked threshold selection on `calibration.jsonl`.
 *
 * Reuses `fitIsotonic`, `ece`, and `brier` from `calibration/isotonic.ts`.
 * Compresses the monotone fit into a piecewise-linear {@link IsotonicCurve}.
 */

import { gbtScore, type GBT } from "@mailwoman/match/gbt"
import {
	applyIsotonicCurve,
	extractRankerFeatureMatrix,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type IsotonicCurve,
	type LearnedRankerFeatureSchemaVersion,
} from "@mailwoman/resolver/ranking/learned-ranker"

import { brier, ece, fitIsotonic, type ReliabilityBin } from "#tools/eval-harness/calibration/isotonic"
import { numpyInterp, numpyLinspace } from "#tools/eval-harness/calibration/numpy"
import {
	isRankerTrainingExampleEligible,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"

const DEFAULT_TARGET_FIX_PRECISION = 0.98
const DEFAULT_CONFIRM_PRECISION = 0.8
const DEFAULT_CURVE_KNOTS = 61
const DEFAULT_ECE_BINS = 10
const MIN_SCRIPT_CALIBRATION_SAMPLES = 20
const LOGIT_CLAMP = 40
const HIGH_TAIL_SPLIT_X = 0.8

/**
 * Precision-versus-coverage operating point on the calibration split.
 */
export interface CalibrationOperatingPoint {
	readonly threshold: number
	readonly acceptedCount: number
	readonly correctCount: number
	readonly coverage: number
	readonly precision: number | null
}

/**
 * Per-script calibration summary reported on `calibration.jsonl`.
 */
export interface PerScriptCalibrationReport {
	readonly script: string
	readonly n: number
	readonly rawECE: number
	readonly calibratedECE: number
	readonly rawBrier: number
	readonly calibratedBrier: number
	readonly fixCoverage: number
	readonly fixPrecision: number | null
}

/**
 * Complete calibration fit and reliability receipt produced strictly from `calibration.jsonl`.
 */
export interface RankerCalibrationReport {
	readonly curve: IsotonicCurve
	readonly fixThreshold: number
	readonly confirmThreshold: number
	readonly targetFixPrecision: number
	readonly achievedFixPrecision: number
	readonly calibrationQueryCount: number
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
	readonly curveKnots?: number
	readonly eceBins?: number
	readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion
}

function scoreWinnerProbability(
	model: GBT,
	example: CandidateListExample,
	featureSchemaVersion: LearnedRankerFeatureSchemaVersion
): { rawWinnerProb: number; winnerIsCorrect: boolean; winnerBeatNoMatch: boolean } {
	if (!example.candidates.length) {
		return { rawWinnerProb: 0, winnerIsCorrect: false, winnerBeatNoMatch: false }
	}

	const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(example.query, example.candidates, {
		featureSchemaVersion,
	})

	const noMatchLogit = gbtScore(model, noMatchFeatures)
	const logits = candidateFeatures.map((features) => gbtScore(model, features))

	let maxLogit = noMatchLogit
	let bestIdx = 0
	let bestLogit = Number.NEGATIVE_INFINITY

	for (let i = 0; i < logits.length; i++) {
		const val = logits[i]!

		if (val > maxLogit) {
			maxLogit = val
		}

		if (val > bestLogit) {
			bestLogit = val
			bestIdx = i
		}
	}

	const expNoMatch = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, noMatchLogit - maxLogit)))
	let sumExp = expNoMatch
	let bestExp = 0

	for (let i = 0; i < logits.length; i++) {
		const e = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, logits[i]! - maxLogit)))

		sumExp += e

		if (i === bestIdx) {
			bestExp = e
		}
	}

	const rawWinnerProb = sumExp > 0 ? bestExp / sumExp : 0
	const winnerIsCorrect = !example.expectAbstain && example.positiveCandidateIndices.includes(bestIdx)
	const winnerBeatNoMatch = bestLogit > noMatchLogit

	return { rawWinnerProb, winnerIsCorrect, winnerBeatNoMatch }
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

/**
 * Fits isotonic calibration on `calibrationExamples`.
 *
 * Locks `fixThreshold` at or above the `>= 98%` precision floor and `confirmThreshold` below it.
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
	const curveKnots = options.curveKnots ?? DEFAULT_CURVE_KNOTS
	const eceBins = options.eceBins ?? DEFAULT_ECE_BINS
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION

	const scored = eligibleExamples.map((example) => ({
		script: example.script,
		...scoreWinnerProbability(model, example, featureSchemaVersion),
	}))

	const rawProbs = scored.map((row) => row.rawWinnerProb)
	const labels = scored.map((row) => (row.winnerIsCorrect ? 1 : 0))

	const { xs, g } = fitIsotonic(rawProbs, labels)
	const curve = compressIsotonicCurve(xs, g, curveKnots)
	const calProbs = rawProbs.map((p) => applyIsotonicCurve(curve, p))

	const rawReliability = ece(rawProbs, labels, eceBins)
	const calReliability = ece(calProbs, labels, eceBins)
	const rawBrier = brier(rawProbs, labels)
	const calibratedBrier = brier(calProbs, labels)

	// Scan calibrated threshold grid to lock `fixThreshold` strictly at >= targetFixPrecision.
	const thresholdGrid = numpyLinspace(0.5, 0.999, 200).map((t) => Number(t.toFixed(4)))
	const minSamplesForLock = Math.min(20, Math.max(1, Math.floor(scored.length * 0.01)))

	let lockedFixThreshold = 1
	let achievedFixPrecision = 1
	let foundFix = false

	for (const threshold of thresholdGrid) {
		let accepted = 0
		let correct = 0

		for (let i = 0; i < scored.length; i++) {
			if (scored[i]!.winnerBeatNoMatch && calProbs[i]! >= threshold) {
				accepted += 1

				if (scored[i]!.winnerIsCorrect) {
					correct += 1
				}
			}
		}

		if (accepted >= minSamplesForLock) {
			const prec = correct / accepted

			if (prec >= targetFixPrecision) {
				lockedFixThreshold = threshold
				achievedFixPrecision = prec
				foundFix = true

				break
			}
		}
	}

	// Fall back to a smaller tail if no threshold cleared minSamplesForLock.
	// Fail closed at threshold 1 when no point meets targetFixPrecision.
	if (!foundFix) {
		for (const threshold of thresholdGrid) {
			let accepted = 0
			let correct = 0

			for (let i = 0; i < scored.length; i++) {
				if (scored[i]!.winnerBeatNoMatch && calProbs[i]! >= threshold) {
					accepted += 1

					if (scored[i]!.winnerIsCorrect) {
						correct += 1
					}
				}
			}

			if (accepted > 0) {
				const prec = correct / accepted

				if (prec >= targetFixPrecision) {
					lockedFixThreshold = threshold
					achievedFixPrecision = prec

					break
				}
			}
		}
	}

	const maxConfirmThreshold = Math.max(0.45, Number((lockedFixThreshold - 0.01).toFixed(4)))
	let lockedConfirmThreshold = Math.min(0.65, maxConfirmThreshold)

	for (const threshold of numpyLinspace(0.45, maxConfirmThreshold, 30).map((t) => Number(t.toFixed(4)))) {
		let accepted = 0
		let correct = 0

		for (let i = 0; i < scored.length; i++) {
			if (scored[i]!.winnerBeatNoMatch && calProbs[i]! >= threshold) {
				accepted += 1

				if (scored[i]!.winnerIsCorrect) {
					correct += 1
				}
			}
		}

		if (accepted > 0 && correct / accepted >= targetConfirmPrecision) {
			lockedConfirmThreshold = Math.min(threshold, maxConfirmThreshold)

			break
		}
	}

	const reportThresholds = [0.5, 0.7, 0.8, 0.9, 0.95, 0.98, lockedFixThreshold]
		.filter((t, idx, arr) => arr.indexOf(t) === idx)
		.toSorted((a, b) => a - b)

	const precisionCoverageCurve: CalibrationOperatingPoint[] = reportThresholds.map((threshold) => {
		let accepted = 0
		let correct = 0

		for (let i = 0; i < scored.length; i++) {
			if (scored[i]!.winnerBeatNoMatch && calProbs[i]! >= threshold) {
				accepted += 1

				if (scored[i]!.winnerIsCorrect) {
					correct += 1
				}
			}
		}

		return {
			threshold,
			acceptedCount: accepted,
			correctCount: correct,
			coverage: accepted / scored.length,
			precision: accepted > 0 ? correct / accepted : null,
		}
	})

	const scripts = [...new Set(scored.map((row) => row.script))].toSorted()
	const perScript: PerScriptCalibrationReport[] = []

	for (const script of scripts) {
		const idxs = scored.flatMap((row, idx) => (row.script === script ? [idx] : []))

		if (idxs.length < MIN_SCRIPT_CALIBRATION_SAMPLES) continue

		const subRaw = idxs.map((i) => rawProbs[i]!)
		const subCal = idxs.map((i) => calProbs[i]!)
		const subLab = idxs.map((i) => labels[i]!)

		let fixAccepted = 0
		let fixCorrect = 0

		for (const i of idxs) {
			if (scored[i]!.winnerBeatNoMatch && calProbs[i]! >= lockedFixThreshold) {
				fixAccepted += 1

				if (scored[i]!.winnerIsCorrect) {
					fixCorrect += 1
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
			fixCoverage: fixAccepted / idxs.length,
			fixPrecision: fixAccepted > 0 ? fixCorrect / fixAccepted : null,
		})
	}

	return {
		curve,
		fixThreshold: lockedFixThreshold,
		confirmThreshold: lockedConfirmThreshold,
		targetFixPrecision,
		achievedFixPrecision,
		calibrationQueryCount: scored.length,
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
