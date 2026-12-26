// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Trains a GBDT candidate ranker on `train.jsonl` and calibrates it on `calibration.jsonl`.
 *
 * Evaluates deterministic baseline top-1 against learned ranking on `dev.jsonl`,
 * breaking down performance by script, candidate list length, and missing-gold status.
 */

import { isODbLPlaceID } from "@mailwoman/core/resolver"
import { trainGBT, type GBTOpts } from "@mailwoman/match/gbt"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_NAMES_V1,
	LEARNED_RANKER_FEATURE_NAMES_V2,
	LEARNED_RANKER_FEATURE_NAMES_V3,
	LEARNED_RANKER_FEATURE_NAMES_V4,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4,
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
	RankerQueryWeighting,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import { CorrectionCategory, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"
import { checkZeroODbLRowOrigin, checkZeroODbLSourceAdmission } from "#tools/training/span-embed/pairs/policy"
import { EXCLUDED_ODBL_GAZETTEER_SOURCES } from "#tools/training/span-embed/rabitq-index/provenance"

const ODBL_SOURCE_OR_ID_RE =
	/(?:^|[-_:/])(?:osm|openstreetmap|odbl|overture|overture-divisions|overture-postal|ni-osm)(?:$|[-_:/])/iu

const ODBL_ORIGIN_TOKEN_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
	[/(?:^|[^a-z0-9])(rendered-(?:in|pk|bd|vn)-register)(?:$|[^a-z0-9])/iu, "$1"],
	[/(?:^|[^a-z0-9])(spliced-sub-venue)(?:$|[^a-z0-9])/iu, "$1"],
	[/(?:^|[^a-z0-9])(coarse-placer-cn-units)(?:$|[^a-z0-9])/iu, "$1"],
	[/(?:^|[-_:/])(overture-latam)(?:$|[-_:/])/iu, "overture-latam"],
	[/(?:^|[-_:/])(overture-divisions)(?:$|[-_:/])/iu, "overture-divisions"],
	[/(?:^|[-_:/])(overture-postal)(?:$|[-_:/])/iu, "overture-postal"],
	[/(?:^|[-_:/])(ni-osm)(?:$|[-_:/])/iu, "ni-osm"],
	[/(?:^|[-_:/])(overture)(?:$|[-_:/])/iu, "overture"],
	[/(?:^|[^a-z0-9])(openstreetmap)(?:$|[^a-z0-9])/iu, "openstreetmap"],
	[/(?:^|[^a-z0-9])(osm)(?:$|[^a-z0-9])/iu, "osm"],
	[/(?:^|[^a-z0-9])(odbl)(?:$|[^a-z0-9])/iu, "odbl"],
]

function extractODbLOriginToken(value: string): string {
	for (const [pattern, replacement] of ODBL_ORIGIN_TOKEN_PATTERNS) {
		const match = pattern.exec(value)

		if (match != null) {
			return replacement === "$1" ? match[1]!.toLowerCase() : replacement
		}
	}

	return "odbl"
}

/**
 * Audit counts of rows kept and dropped from one correction split by {@link filterZeroODbLRankerSplit}.
 */
export interface ZeroODbLSplitFilterReport {
	readonly inputCount: number
	readonly keptCount: number
	readonly droppedCount: number
	readonly droppedBySource: Readonly<Record<string, number>>
	readonly droppedByReason: Readonly<Record<string, number>>
}

/**
 * Minimal fields inspected by {@link checkZeroODbLRankerSplitRow} and {@link filterZeroODbLRankerSplit}.
 */
export type ZeroODbLRankerSplitRowInput = Pick<
	CorrectionEvalCase,
	"caseID" | "source" | "entityGroupID" | "linkedAliasGroupIDs" | "acceptableRecordIDs"
>

/**
 * Checks whether a raw correction-split row has non-zero-ODbL provenance.
 *
 * Inspects source, case, entity group, alias group, and acceptable record IDs.
 * Skips free-form `notes`, where permissive rows record `wof_zero_odbl=true`.
 *
 * Returns `null` when admissible, or a refusal reason key when excluded.
 */
export function checkZeroODbLRankerSplitRow(row: ZeroODbLRankerSplitRowInput): string | null {
	const sourceRefusal = checkZeroODbLSourceAdmission({ source: row.source, license: "CC0-1.0" })

	if (sourceRefusal != null) {
		return `source_admission:${row.source}`
	}

	if (ODBL_SOURCE_OR_ID_RE.test(row.source)) {
		return `odbl_source:${row.source}`
	}

	const originRefusal = checkZeroODbLRowOrigin({
		entityGroupID: row.entityGroupID,
		sourceRecordID: row.caseID,
		linkedAliasGroupIDs: row.linkedAliasGroupIDs,
		acceptableRecordIDs: row.acceptableRecordIDs,
	})

	if (originRefusal != null) {
		return `row_origin:${extractODbLOriginToken(originRefusal.value)}`
	}

	if (ODBL_SOURCE_OR_ID_RE.test(row.caseID)) {
		return `case_id_odbl:${extractODbLOriginToken(row.caseID)}`
	}

	if (ODBL_SOURCE_OR_ID_RE.test(row.entityGroupID)) {
		return `entity_group_odbl:${extractODbLOriginToken(row.entityGroupID)}`
	}

	for (const aliasID of row.linkedAliasGroupIDs) {
		if (ODBL_SOURCE_OR_ID_RE.test(aliasID)) {
			return `linked_alias_group_odbl:${extractODbLOriginToken(aliasID)}`
		}
	}

	for (const recordID of row.acceptableRecordIDs) {
		if (ODBL_SOURCE_OR_ID_RE.test(recordID) || isODbLPlaceID(recordID)) {
			return `acceptable_record_id_odbl:${extractODbLOriginToken(recordID)}`
		}
	}

	return null
}

function sortedCountRecord(counts: ReadonlyMap<string, number>): Readonly<Record<string, number>> {
	const entries = [...counts.entries()].toSorted((left, right) =>
		right[1] !== left[1] ? right[1] - left[1] : left[0].localeCompare(right[0])
	)

	return Object.fromEntries(entries)
}

/**
 * Filters non-zero-ODbL rows out of a correction split without modifying frozen split files.
 *
 * Returns surviving rows, dropped rows, and exact dropped counts by source and refusal reason.
 */
export function filterZeroODbLRankerSplit<T extends ZeroODbLRankerSplitRowInput>(
	rows: readonly T[]
): {
	readonly kept: T[]
	readonly dropped: T[]
	readonly report: ZeroODbLSplitFilterReport
} {
	const kept: T[] = []
	const dropped: T[] = []
	const droppedBySource = new Map<string, number>()
	const droppedByReason = new Map<string, number>()

	for (const row of rows) {
		const reason = checkZeroODbLRankerSplitRow(row)

		if (reason == null) {
			kept.push(row)

			continue
		}

		dropped.push(row)
		droppedBySource.set(row.source, (droppedBySource.get(row.source) ?? 0) + 1)
		droppedByReason.set(reason, (droppedByReason.get(reason) ?? 0) + 1)
	}

	return {
		kept,
		dropped,
		report: {
			inputCount: rows.length,
			keptCount: kept.length,
			droppedCount: dropped.length,
			droppedBySource: sortedCountRecord(droppedBySource),
			droppedByReason: sortedCountRecord(droppedByReason),
		},
	}
}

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

			const sourceRefusal = checkZeroODbLSourceAdmission({ source: example.source, license: "CC0-1.0" })

			if (sourceRefusal != null || ODBL_SOURCE_OR_ID_RE.test(example.source)) {
				throw new Error(
					`zero-ODbL verification failed on ${splitName} case "${example.caseID}": forbidden source "${example.source}"`
				)
			}

			const originRefusal = checkZeroODbLRowOrigin({
				entityGroupID: example.entityGroupID,
				sourceRecordID: example.caseID,
				...(example.linkedAliasGroupIDs != null ? { linkedAliasGroupIDs: example.linkedAliasGroupIDs } : {}),
			})

			if (originRefusal != null) {
				throw new Error(
					`zero-ODbL verification failed on ${splitName} case "${example.caseID}": ${originRefusal.reason}`
				)
			}

			if (
				ODBL_SOURCE_OR_ID_RE.test(example.caseID) ||
				ODBL_SOURCE_OR_ID_RE.test(example.entityGroupID) ||
				example.linkedAliasGroupIDs?.some((aliasID) => ODBL_SOURCE_OR_ID_RE.test(aliasID))
			) {
				throw new Error(
					`zero-ODbL verification failed on ${splitName} case "${example.caseID}": row origin carries ODbL/OSM provenance`
				)
			}

			for (const cand of example.candidates) {
				inspectedCandidates += 1

				if (ODBL_SOURCE_OR_ID_RE.test(cand.id) || isODbLPlaceID(cand.id)) {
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
	readonly queryWeighting?: RankerQueryWeighting
	readonly trainSplitSHA256: string
	readonly calibrationSplitSHA256: string
	readonly useNeuralSpanRetrieval?: boolean
	readonly retrieverVersion?: string | null
	readonly retrieverZeroODbLVerified?: boolean
	readonly quantizationMode?: "none" | "fp32" | "int8" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit" | "rbq1-8bit"
	readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion
}

/**
 * Per-stratum accuracy and decision breakdown reported by {@link evaluateRankerOnExamples}.
 */
export interface RankerStratumMetrics {
	readonly total: number
	readonly deterministicRecallAt1: number
	readonly learnedRecallAt1Unconstrained: number
	readonly fixCount: number
	readonly fixPrecision: number | null
	readonly confirmCount: number
	readonly confirmPrecision: number | null
	readonly abstainCount: number
	readonly missingGoldCount: number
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
	readonly byCandidateListLength: Readonly<Record<string, RankerStratumMetrics>>
	readonly byMissingGoldStatus: Readonly<{
		readonly has_gold: RankerStratumMetrics
		readonly missing_gold_or_abstain: RankerStratumMetrics
	}>
}

/**
 * Side-by-side diagnostic comparing equal total weight per query vs. row-weighted GBT training.
 */
export interface QueryWeightingComparisonReport {
	readonly equal: {
		readonly calibration: Pick<
			RankerCalibrationReport,
			| "allowFix"
			| "fixThreshold"
			| "confirmThreshold"
			| "achievedFixPrecision"
			| "fixSupportCount"
			| "confirmOnlyPrecision"
			| "calibratedECE"
			| "calibratedBrier"
		>
		readonly evaluation: RankerEvalSummary
	}
	readonly row: {
		readonly calibration: Pick<
			RankerCalibrationReport,
			| "allowFix"
			| "fixThreshold"
			| "confirmThreshold"
			| "achievedFixPrecision"
			| "fixSupportCount"
			| "confirmOnlyPrecision"
			| "calibratedECE"
			| "calibratedBrier"
		>
		readonly evaluation: RankerEvalSummary
	}
}

/**
 * Trains the GBDT ranker on `trainExamples` and fits group-split calibration on `calibrationExamples`.
 */
export function trainAndCalibrateRanker(
	trainExamples: readonly CandidateListExample[],
	calibrationExamples: readonly CandidateListExample[],
	options: TrainRankerOptions
): {
	readonly artifact: LearnedCandidateRankerArtifact
	readonly calibrationReport: RankerCalibrationReport
	readonly trainStats: {
		readonly queryWeighting: RankerQueryWeighting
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
	const queryWeighting = options.queryWeighting ?? RankerQueryWeighting.Row

	const featureNames =
		featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
			? [...LEARNED_RANKER_FEATURE_NAMES_V1]
			: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
				? [...LEARNED_RANKER_FEATURE_NAMES_V2]
				: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
					? [...LEARNED_RANKER_FEATURE_NAMES_V3]
					: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4
						? [...LEARNED_RANKER_FEATURE_NAMES_V4]
						: [...LEARNED_RANKER_FEATURE_NAMES]

	const zeroODbLAudit = verifyRankerTrainingZeroODbL(trainExamples, calibrationExamples, {
		useNeuralSpanRetrieval,
		...(options.retrieverZeroODbLVerified != null
			? { retrieverZeroODbLVerified: options.retrieverZeroODbLVerified }
			: {}),
	})

	const matrix = buildRankerTrainingMatrix(trainExamples, { featureSchemaVersion, queryWeighting })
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
		allowFix: calibrationReport.allowFix,
		fixThreshold: calibrationReport.fixThreshold,
		confirmThreshold: calibrationReport.confirmThreshold,
		minDistinguishabilityMargin: calibrationReport.minDistinguishabilityMargin,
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
			queryWeighting: matrix.queryWeighting,
			queryCount: matrix.queryCount,
			rowCount: matrix.X.length,
			positiveCandidateRows: matrix.positiveCandidateRows,
			negativeCandidateRows: matrix.negativeCandidateRows,
			noMatchPositiveRows: matrix.noMatchPositiveRows,
			noMatchNegativeRows: matrix.noMatchNegativeRows,
		},
	}
}

interface StratumAccumulator {
	total: number
	detHits: number
	learnedHits: number
	fixCount: number
	fixCorrect: number
	confirmCount: number
	confirmCorrect: number
	abstainCount: number
	missingGoldCount: number
}

function createStratumAccumulator(): StratumAccumulator {
	return {
		total: 0,
		detHits: 0,
		learnedHits: 0,
		fixCount: 0,
		fixCorrect: 0,
		confirmCount: 0,
		confirmCorrect: 0,
		abstainCount: 0,
		missingGoldCount: 0,
	}
}

function finalizeStratum(acc: StratumAccumulator): RankerStratumMetrics {
	return {
		total: acc.total,
		deterministicRecallAt1: acc.total > 0 ? acc.detHits / acc.total : 0,
		learnedRecallAt1Unconstrained: acc.total > 0 ? acc.learnedHits / acc.total : 0,
		fixCount: acc.fixCount,
		fixPrecision: acc.fixCount > 0 ? acc.fixCorrect / acc.fixCount : null,
		confirmCount: acc.confirmCount,
		confirmPrecision: acc.confirmCount > 0 ? acc.confirmCorrect / acc.confirmCount : null,
		abstainCount: acc.abstainCount,
		missingGoldCount: acc.missingGoldCount,
	}
}

const SMALL_CANDIDATE_LIST_MAX = 3
const MEDIUM_CANDIDATE_LIST_MAX = 7

function candidateListLengthBucket(length: number): string {
	if (length <= 1) return "1"

	if (length <= SMALL_CANDIDATE_LIST_MAX) return "2-3"

	if (length <= MEDIUM_CANDIDATE_LIST_MAX) return "4-7"

	return "8+"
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

	const scriptBuckets = new Map<string, StratumAccumulator>()

	const lengthBuckets = new Map<string, StratumAccumulator>([
		["1", createStratumAccumulator()],
		["2-3", createStratumAccumulator()],
		["4-7", createStratumAccumulator()],
		["8+", createStratumAccumulator()],
	])

	const hasGoldBucket = createStratumAccumulator()
	const missingGoldBucket = createStratumAccumulator()

	const eligibleExamples = examples.filter(isRankerTrainingExampleEligible)

	for (const example of eligibleExamples) {
		const scriptAcc = scriptBuckets.get(example.script) ?? createStratumAccumulator()

		scriptBuckets.set(example.script, scriptAcc)

		const lengthAcc = lengthBuckets.get(candidateListLengthBucket(example.candidates.length))!
		const isMissingOrAbstain = example.isMissingGold || example.expectAbstain
		const goldAcc = isMissingOrAbstain ? missingGoldBucket : hasGoldBucket

		const recordBoth = (fn: (acc: StratumAccumulator) => void): void => {
			fn(scriptAcc)
			fn(lengthAcc)
			fn(goldAcc)
		}

		recordBoth((acc) => {
			acc.total += 1

			if (isMissingOrAbstain) {
				acc.missingGoldCount += 1
			}
		})

		if (example.candidates.length) {
			queriesWithCandidates += 1
		}

		if (example.anyTopKCorrect && !example.expectAbstain) {
			queriesWithGoldInTopK += 1
		}

		if (example.deterministicTop1Correct) {
			deterministicTop1Hits += 1

			recordBoth((acc) => {
				acc.detHits += 1
			})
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

			recordBoth((acc) => {
				acc.learnedHits += 1
			})
		}

		if (isMissingOrAbstain) {
			missingGoldQueryCount += 1

			if (scored.abstained) {
				missingGoldAbstainedCount += 1
			}
		}

		if (scored.action === LearnedRankerAction.Fix && scored.winner != null) {
			fixCount += 1

			const correct = !example.expectAbstain && example.positiveCandidateIndices.includes(scored.winner.index)

			recordBoth((acc) => {
				acc.fixCount += 1

				if (correct) {
					acc.fixCorrect += 1
				}
			})

			if (correct) {
				fixCorrectCount += 1

				if (needsCorrection) {
					needsCorrectionFixedCount += 1
				}
			} else if (isClean) {
				cleanWrongFixCount += 1
			}
		} else if (scored.action === LearnedRankerAction.Confirm && scored.winner != null) {
			confirmCount += 1

			const correct = !example.expectAbstain && example.positiveCandidateIndices.includes(scored.winner.index)

			recordBoth((acc) => {
				acc.confirmCount += 1

				if (correct) {
					acc.confirmCorrect += 1
				}
			})

			if (correct) {
				confirmCorrectCount += 1
			}
		} else {
			abstainCount += 1

			recordBoth((acc) => {
				acc.abstainCount += 1
			})
		}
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

	const byCandidateListLength: Record<string, RankerStratumMetrics> = {}

	for (const [bucket, acc] of lengthBuckets) {
		byCandidateListLength[bucket] = finalizeStratum(acc)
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
		byCandidateListLength,
		byMissingGoldStatus: {
			has_gold: finalizeStratum(hasGoldBucket),
			missing_gold_or_abstain: finalizeStratum(missingGoldBucket),
		},
	}
}

/**
 * Trains and evaluates both `equal` and `row` GBT sample-weighting modes on identical splits.
 *
 * Reports calibration and evaluation metrics broken down by list length and missing-gold status.
 */
export function compareQueryWeightingModes(
	trainExamples: readonly CandidateListExample[],
	calibrationExamples: readonly CandidateListExample[],
	evalExamples: readonly CandidateListExample[],
	options: Omit<TrainRankerOptions, "queryWeighting">
): QueryWeightingComparisonReport {
	const runMode = (queryWeighting: RankerQueryWeighting) => {
		const trained = trainAndCalibrateRanker(trainExamples, calibrationExamples, {
			...options,
			queryWeighting,
		})

		const evaluation = evaluateRankerOnExamples(trained.artifact, evalExamples)
		const cal = trained.calibrationReport

		return {
			calibration: {
				allowFix: cal.allowFix,
				fixThreshold: cal.fixThreshold,
				confirmThreshold: cal.confirmThreshold,
				achievedFixPrecision: cal.achievedFixPrecision,
				fixSupportCount: cal.fixSupportCount,
				confirmOnlyPrecision: cal.confirmOnlyPrecision,
				calibratedECE: cal.calibratedECE,
				calibratedBrier: cal.calibratedBrier,
			},
			evaluation,
		}
	}

	return {
		equal: runMode(RankerQueryWeighting.Equal),
		row: runMode(RankerQueryWeighting.Row),
	}
}
