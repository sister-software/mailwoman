// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Trains a GBDT candidate ranker on `train.jsonl` and calibrates it on `calibration.jsonl`.
 *
 * Evaluates deterministic baseline top-1 against learned ranking on `dev.jsonl`.
 */

import { trainGBT, type GBTOpts } from "@mailwoman/match/gbt"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_NAMES_V1,
	LEARNED_RANKER_FEATURE_NAMES_V2,
	LEARNED_RANKER_FEATURE_NAMES_V3,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3,
	LearnedRankerAction,
	rankCandidatesWithGBDT,
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
	type LearnedRankerFeatureSchemaVersion,
} from "@mailwoman/resolver/ranking/learned-ranker"

import {
	calibrateRankerModel,
	type CalibrateRankerOptions,
	type RankerCalibrationReport,
} from "#tools/eval-harness/correction/ranker/calibrate"
import {
	buildRankerTrainingMatrix,
	isRankerTrainingExampleEligible,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import { CorrectionCategory } from "#tools/eval-harness/correction/schema"
import { checkZeroODbLRowOrigin } from "#tools/training/span-embed/pairs/policy"
import { EXCLUDED_ODBL_GAZETTEER_SOURCES } from "#tools/training/span-embed/rabitq-index/provenance"

const ODBL_SOURCE_OR_ID_RE =
	/(?:^|[-_:/])(?:osm|openstreetmap|odbl|overture|overture-divisions|overture-postal|ni-osm)(?:$|[-_:/])/iu

/**
 * Verifies that every eligible training and calibration example and candidate
 * is free of OSM and ODbL provenance.
 *
 * Throws before stamping `zeroODbLAttested: true` if any row, candidate ID,
 * or retriever fails verification.
 */
export function verifyRankerTrainingZeroODbL(
	trainExamples: readonly CandidateListExample[],
	calibrationExamples: readonly CandidateListExample[],
	options: {
		readonly useNeuralSpanRetrieval?: boolean
		readonly retrieverZeroODbLVerified?: boolean
	} = {}
): {
	readonly verified: true
	readonly inspectedExamples: number
	readonly inspectedCandidates: number
	readonly excludedSources: readonly string[]
} {
	if (options.useNeuralSpanRetrieval === true && options.retrieverZeroODbLVerified === false) {
		throw new Error(
			"zero-ODbL verification failed: neural span retriever manifest does not verify zeroODbLVerified === true"
		)
	}

	let inspectedExamples = 0
	let inspectedCandidates = 0

	for (const [splitName, examples] of [
		["train", trainExamples],
		["calibration", calibrationExamples],
	] as const) {
		for (const example of examples) {
			if (!isRankerTrainingExampleEligible(example)) continue

			inspectedExamples += 1

			if (ODBL_SOURCE_OR_ID_RE.test(example.source)) {
				throw new Error(
					`zero-ODbL verification failed on ${splitName} case "${example.caseID}": forbidden source "${example.source}"`
				)
			}

			const originRefusal = checkZeroODbLRowOrigin({
				entityGroupID: example.entityGroupID,
				sourceRecordID: example.caseID,
			})

			if (originRefusal != null) {
				throw new Error(
					`zero-ODbL verification failed on ${splitName} case "${example.caseID}": ${originRefusal.reason}`
				)
			}

			for (const cand of example.candidates) {
				inspectedCandidates += 1

				if (ODBL_SOURCE_OR_ID_RE.test(cand.id)) {
					throw new Error(
						`zero-ODbL verification failed on ${splitName} case "${example.caseID}": candidate "${cand.id}" carries ODbL/OSM provenance`
					)
				}
			}
		}
	}

	return {
		verified: true,
		inspectedExamples,
		inspectedCandidates,
		excludedSources: EXCLUDED_ODBL_GAZETTEER_SOURCES,
	}
}

/**
 * Default compact GBDT hyperparameters keeping the JSON artifact well below 100 KB.
 */
export const DEFAULT_RANKER_GBT_OPTS: Readonly<GBTOpts> = {
	rounds: 80,
	depth: 4,
	lr: 0.12,
	minLeaf: 12,
}

/**
 * Options for {@link trainAndCalibrateRanker}.
 */
export interface TrainRankerOptions {
	readonly gbtOpts?: GBTOpts
	readonly calibrationOpts?: CalibrateRankerOptions
	readonly trainSplitSHA256: string
	readonly calibrationSplitSHA256: string
	readonly useNeuralSpanRetrieval?: boolean
	readonly retrieverVersion?: string | null
	readonly retrieverZeroODbLVerified?: boolean
	readonly quantizationMode?: "none" | "fp32" | "int8" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit" | "rbq1-8bit"
	readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion
}

/**
 * Evaluation summary comparing deterministic top-1 vs. calibrated GBDT ranking on identical candidate lists.
 */
export interface RankerEvalSummary {
	readonly totalQueries: number
	readonly queriesWithCandidates: number
	readonly queriesWithGoldInTopK: number
	readonly deterministicTop1Hits: number
	readonly deterministicRecallAt1: number
	readonly topKRecallCeiling: number
	readonly learnedTop1HitsUnconstrained: number
	readonly learnedRecallAt1Unconstrained: number
	readonly rankerHeadroomCaptured: number
	readonly fixCount: number
	readonly fixCorrectCount: number
	readonly fixPrecision: number | null
	readonly fixCoverage: number
	readonly fixRecallOverNeedsCorrection: number | null
	readonly confirmCount: number
	readonly confirmCorrectCount: number
	readonly confirmPrecision: number | null
	readonly abstainCount: number
	readonly missingGoldQueryCount: number
	readonly missingGoldAbstainedCount: number
	readonly missingGoldAbstentionRate: number | null
	readonly cleanWrongFixCount: number
	readonly cleanQueryCount: number
	readonly byScript: Readonly<
		Record<
			string,
			{
				total: number
				deterministicRecallAt1: number
				learnedRecallAt1Unconstrained: number
				fixCount: number
				fixPrecision: number | null
				confirmCount: number
				abstainCount: number
			}
		>
	>
}

/**
 * Trains the GBDT ranker on `trainExamples` and fits isotonic calibration on `calibrationExamples`.
 */
export function trainAndCalibrateRanker(
	trainExamples: readonly CandidateListExample[],
	calibrationExamples: readonly CandidateListExample[],
	options: TrainRankerOptions
): {
	readonly artifact: LearnedCandidateRankerArtifact
	readonly calibrationReport: RankerCalibrationReport
	readonly trainStats: {
		readonly queryCount: number
		readonly rowCount: number
		readonly positiveCandidateRows: number
		readonly negativeCandidateRows: number
		readonly noMatchPositiveRows: number
		readonly noMatchNegativeRows: number
	}
} {
	const useNeuralSpanRetrieval = options.useNeuralSpanRetrieval === true

	if (useNeuralSpanRetrieval && !options.retrieverVersion) {
		throw new Error("useNeuralSpanRetrieval is true; supply retrieverVersion to prevent train/serve skew")
	}

	const resolvedRetrieverVersion = useNeuralSpanRetrieval ? (options.retrieverVersion ?? null) : null
	const resolvedQuantizationMode = useNeuralSpanRetrieval ? (options.quantizationMode ?? "rbq1-8bit") : "none"
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION

	const featureNames =
		featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
			? [...LEARNED_RANKER_FEATURE_NAMES_V1]
			: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
				? [...LEARNED_RANKER_FEATURE_NAMES_V2]
				: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
					? [...LEARNED_RANKER_FEATURE_NAMES_V3]
					: [...LEARNED_RANKER_FEATURE_NAMES]

	const zeroODbLAudit = verifyRankerTrainingZeroODbL(trainExamples, calibrationExamples, {
		useNeuralSpanRetrieval,
		...(options.retrieverZeroODbLVerified != null
			? { retrieverZeroODbLVerified: options.retrieverZeroODbLVerified }
			: {}),
	})

	const matrix = buildRankerTrainingMatrix(trainExamples, { featureSchemaVersion })
	const gbtOpts = options.gbtOpts ?? DEFAULT_RANKER_GBT_OPTS
	const model = trainGBT(matrix.X, matrix.y, matrix.w, gbtOpts)

	const calibrationReport = calibrateRankerModel(model, calibrationExamples, {
		...options.calibrationOpts,
		featureSchemaVersion,
	})

	const artifact: LearnedCandidateRankerArtifact = validateLearnedRankerArtifact({
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion,
		featureNames,
		model,
		calibrator: calibrationReport.curve,
		fixThreshold: calibrationReport.fixThreshold,
		confirmThreshold: calibrationReport.confirmThreshold,
		provenance: {
			trainedAt: new Date().toISOString(),
			trainSplitSHA256: options.trainSplitSHA256,
			calibrationSplitSHA256: options.calibrationSplitSHA256,
			trainQueryCount: matrix.queryCount,
			trainRowCount: matrix.X.length,
			calibrationQueryCount: calibrationReport.calibrationQueryCount,
			retrieverVersion: resolvedRetrieverVersion,
			quantizationMode: resolvedQuantizationMode,
			zeroODbLAttested: zeroODbLAudit.verified,
			excludedSources: zeroODbLAudit.excludedSources,
			calibrationECE: calibrationReport.calibratedECE,
			calibrationBrier: calibrationReport.calibratedBrier,
			lockedPrecisionAtFixThreshold: calibrationReport.achievedFixPrecision,
			targetFixPrecision: calibrationReport.targetFixPrecision,
		},
	})

	return {
		artifact,
		calibrationReport,
		trainStats: {
			queryCount: matrix.queryCount,
			rowCount: matrix.X.length,
			positiveCandidateRows: matrix.positiveCandidateRows,
			negativeCandidateRows: matrix.negativeCandidateRows,
			noMatchPositiveRows: matrix.noMatchPositiveRows,
			noMatchNegativeRows: matrix.noMatchNegativeRows,
		},
	}
}

/**
 * Evaluates a trained {@link LearnedCandidateRankerArtifact} on held-out candidate lists.
 *
 * Runs against `dev.jsonl` during development and never `confirm.jsonl` before Checkpoint 3.
 */
export function evaluateRankerOnExamples(
	artifact: LearnedCandidateRankerArtifact,
	examples: readonly CandidateListExample[]
): RankerEvalSummary {
	let queriesWithCandidates = 0
	let queriesWithGoldInTopK = 0
	let deterministicTop1Hits = 0
	let learnedTop1HitsUnconstrained = 0
	let fixCount = 0
	let fixCorrectCount = 0
	let confirmCount = 0
	let confirmCorrectCount = 0
	let abstainCount = 0
	let missingGoldQueryCount = 0
	let missingGoldAbstainedCount = 0
	let needsCorrectionCount = 0
	let needsCorrectionFixedCount = 0
	let cleanQueryCount = 0
	let cleanWrongFixCount = 0

	const scriptBuckets = new Map<
		string,
		{
			total: number
			detHits: number
			learnedHits: number
			fixCount: number
			fixCorrect: number
			confirmCount: number
			abstainCount: number
		}
	>()

	const eligibleExamples = examples.filter(isRankerTrainingExampleEligible)

	for (const example of eligibleExamples) {
		const bucket = scriptBuckets.get(example.script) ?? {
			total: 0,
			detHits: 0,
			learnedHits: 0,
			fixCount: 0,
			fixCorrect: 0,
			confirmCount: 0,
			abstainCount: 0,
		}

		bucket.total += 1

		if (example.candidates.length) {
			queriesWithCandidates += 1
		}

		if (example.anyTopKCorrect && !example.expectAbstain) {
			queriesWithGoldInTopK += 1
		}

		if (example.deterministicTop1Correct) {
			deterministicTop1Hits += 1
			bucket.detHits += 1
		}

		const isClean = example.category === CorrectionCategory.Clean

		if (isClean) {
			cleanQueryCount += 1
		}

		const needsCorrection =
			example.category === CorrectionCategory.MixedError ||
			example.category === CorrectionCategory.Colloquial ||
			example.category === CorrectionCategory.Transliterated

		if (needsCorrection) {
			needsCorrectionCount += 1
		}

		const scored = rankCandidatesWithGBDT(artifact, example.query, example.candidates)
		const topScoredIdx = scored.ranked[0]?.index ?? -1

		const unconstrainedCorrect = example.expectAbstain
			? scored.abstained
			: topScoredIdx >= 0 && example.positiveCandidateIndices.includes(topScoredIdx)

		if (unconstrainedCorrect) {
			learnedTop1HitsUnconstrained += 1
			bucket.learnedHits += 1
		}

		if (example.isMissingGold || example.expectAbstain) {
			missingGoldQueryCount += 1

			if (scored.abstained) {
				missingGoldAbstainedCount += 1
			}
		}

		if (scored.action === LearnedRankerAction.Fix && scored.winner != null) {
			fixCount += 1
			bucket.fixCount += 1

			const correct = !example.expectAbstain && example.positiveCandidateIndices.includes(scored.winner.index)

			if (correct) {
				fixCorrectCount += 1
				bucket.fixCorrect += 1

				if (needsCorrection) {
					needsCorrectionFixedCount += 1
				}
			} else if (isClean) {
				cleanWrongFixCount += 1
			}
		} else if (scored.action === LearnedRankerAction.Confirm && scored.winner != null) {
			confirmCount += 1
			bucket.confirmCount += 1

			if (!example.expectAbstain && example.positiveCandidateIndices.includes(scored.winner.index)) {
				confirmCorrectCount += 1
			}
		} else {
			abstainCount += 1
			bucket.abstainCount += 1
		}

		scriptBuckets.set(example.script, bucket)
	}

	const totalQueries = eligibleExamples.length
	const denom = Math.max(1, totalQueries)

	const byScript: Record<
		string,
		{
			total: number
			deterministicRecallAt1: number
			learnedRecallAt1Unconstrained: number
			fixCount: number
			fixPrecision: number | null
			confirmCount: number
			abstainCount: number
		}
	> = {}

	for (const [script, b] of [...scriptBuckets.entries()].toSorted((left, right) => right[1].total - left[1].total)) {
		byScript[script] = {
			total: b.total,
			deterministicRecallAt1: b.total > 0 ? b.detHits / b.total : 0,
			learnedRecallAt1Unconstrained: b.total > 0 ? b.learnedHits / b.total : 0,
			fixCount: b.fixCount,
			fixPrecision: b.fixCount > 0 ? b.fixCorrect / b.fixCount : null,
			confirmCount: b.confirmCount,
			abstainCount: b.abstainCount,
		}
	}

	return {
		totalQueries,
		queriesWithCandidates,
		queriesWithGoldInTopK,
		deterministicTop1Hits,
		deterministicRecallAt1: deterministicTop1Hits / denom,
		topKRecallCeiling: queriesWithGoldInTopK / denom,
		learnedTop1HitsUnconstrained,
		learnedRecallAt1Unconstrained: learnedTop1HitsUnconstrained / denom,
		rankerHeadroomCaptured: (learnedTop1HitsUnconstrained - deterministicTop1Hits) / denom,
		fixCount,
		fixCorrectCount,
		fixPrecision: fixCount > 0 ? fixCorrectCount / fixCount : null,
		fixCoverage: fixCount / denom,
		fixRecallOverNeedsCorrection: needsCorrectionCount > 0 ? needsCorrectionFixedCount / needsCorrectionCount : null,
		confirmCount,
		confirmCorrectCount,
		confirmPrecision: confirmCount > 0 ? confirmCorrectCount / confirmCount : null,
		abstainCount,
		missingGoldQueryCount,
		missingGoldAbstainedCount,
		missingGoldAbstentionRate: missingGoldQueryCount > 0 ? missingGoldAbstainedCount / missingGoldQueryCount : null,
		cleanWrongFixCount,
		cleanQueryCount,
		byScript,
	}
}
