// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Candidate-list feature extraction and training-matrix assembly for ranker training and calibration.
 *
 * Delegates runtime feature assembly to {@link buildRankerInputFromResult}.
 * Constructs edit-eligible gold labels afterward via {@link evaluateCandidateGoldMatch}.
 */

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { isODbLPlaceID } from "@mailwoman/core/resolver"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import {
	extractRankerFeatureMatrix,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedRankerFeatureSchemaVersion,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"

import type { LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"
import {
	buildRankerInputFromResult,
	hasPremiseRankerCandidates,
	rankerCandidateID,
	type RankerResultObservation,
} from "#geocode/correction/learned-routing/ranker-input"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import type { WOFAliasVerificationIndex } from "#tools/eval-harness/correction/ranker/alias-index"
import {
	evaluateCandidateGoldMatch,
	legacyCandidateMatchesGold,
	type GoldMatchObservationContext,
	type MatchableCandidate,
} from "#tools/eval-harness/correction/ranker/gold-grading"
import type { CorrectionCategory, CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * Sample-weighting mode used when constructing {@link RankerTrainingMatrix}.
 */
export const RankerQueryWeighting = {
	Row: "row",
	Equal: "equal",
} as const

export type RankerQueryWeighting = (typeof RankerQueryWeighting)[keyof typeof RankerQueryWeighting]

/**
 * One extracted production candidate list with edit-eligible gold labels for training or calibration.
 */
export interface CandidateListExample {
	readonly caseID: string
	readonly entityGroupID: string
	readonly input?: string
	readonly linkedAliasGroupIDs?: readonly string[]
	readonly addressKey?: string | null
	readonly source: string
	readonly country: string
	readonly script: string
	readonly category: CorrectionCategory
	readonly expectAbstain: boolean
	readonly resolutionTier?: GeocodeResult["resolution_tier"]
	readonly query: RankerQueryContext
	readonly candidates: readonly RankerCandidateInput[]
	readonly positiveCandidateIndices: readonly number[]
	readonly placeRetrievalPositiveIndices?: readonly number[]
	readonly quarantinedCandidateIndices?: readonly number[]
	readonly quarantineReasons?: readonly string[]
	readonly legacyPositiveCandidateIndices?: readonly number[]
	readonly isMissingGold: boolean
	readonly deterministicTop1Correct: boolean
	readonly anyTopKCorrect: boolean
}

/**
 * Training feature matrix and class weights constructed from {@link CandidateListExample} rows.
 */
export interface RankerTrainingMatrix {
	readonly X: number[][]
	readonly y: number[]
	readonly w: number[]
	readonly queryWeighting: RankerQueryWeighting
	readonly queryCount: number
	readonly positiveCandidateRows: number
	readonly negativeCandidateRows: number
	readonly noMatchPositiveRows: number
	readonly noMatchNegativeRows: number
}

/**
 * Reports whether `example` falls inside the ranker's serving scope.
 *
 * Excludes empty candidate lists and `address_point` rows without premise candidates.
 */
export function isRankerTrainingExampleEligible(
	example: Pick<CandidateListExample, "resolutionTier" | "candidates">
): boolean {
	if (!example.candidates.length) return false

	if (example.resolutionTier === "address_point" && !hasPremiseRankerCandidates(example.candidates)) {
		return false
	}

	return true
}

/**
 * Observation subset consumed by {@link extractCandidateListExample}.
 */
export type RankerObservationInput = RankerResultObservation

/**
 * Extracts one {@link CandidateListExample} from a production geocode observation and ground truth.
 *
 * Builds the 26-feature runtime input through {@link buildRankerInputFromResult} first.
 * Constructs edit-eligible gold labels strictly after runtime features are finalized.
 */
export function extractCandidateListExample(
	item: CorrectionEvalCase,
	obs: RankerObservationInput,
	truth: HeadroomCaseTruth,
	retrievedCandidates: readonly LearnedSpanRetrievalCandidate[] = [],
	options: {
		readonly tree?: AddressTree | null
		readonly countryScope?: string | null
		readonly populationByPlaceID?: ReadonlyMap<string, number> | null
		readonly cachedViterbiDecodeState?: CachedViterbiDecodeState | null
		readonly aliasVerificationIndex?: WOFAliasVerificationIndex | null
		readonly excludeOSMSources?: boolean
	} = {}
): CandidateListExample {
	// 1. Build runtime-only ranker input identically to live serving (zero expectedComponents leakage).
	const runtimeResult: RankerResultObservation = {
		...obs,
		input: obs.input ?? item.input,
	}

	const built = buildRankerInputFromResult(runtimeResult, retrievedCandidates, {
		tree: options.tree,
		countryScope: options.countryScope,
		populationByPlaceID: options.populationByPlaceID,
		cachedViterbiDecodeState: options.cachedViterbiDecodeState,
		...(options.excludeOSMSources === true ? { excludeOSMSources: true } : {}),
	})

	// 2. Construct gold labels strictly after runtime features are built.
	const placeIDByCandidateID = new Map<string, string | null>()

	for (const cand of obs.candidates) {
		const id = rankerCandidateID(cand)

		if (!placeIDByCandidateID.has(id)) {
			placeIDByCandidateID.set(id, cand.placeID)
		}
	}

	for (const hit of retrievedCandidates) {
		if (!placeIDByCandidateID.has(hit.id)) {
			placeIDByCandidateID.set(hit.id, hit.id)
		}
	}

	const matchable: MatchableCandidate[] = built.candidates.map((cand) => ({
		placeID: placeIDByCandidateID.get(cand.id) ?? null,
		name: cand.name,
		placetype: cand.placetype ?? null,
		countryCode: cand.countryCode ?? null,
		lat: cand.lat ?? null,
		lon: cand.lon ?? null,
		...(cand.outsideScope ? { outsideScope: true } : {}),
		parentAgreement: cand.parentAgreement ?? null,
	}))

	const hasPostalcodeCandidate = matchable.some(
		(cand) => cand.placetype === "postalcode" || cand.placetype === "postcode"
	)

	const obsCtx: GoldMatchObservationContext = {
		obsPostcode: built.query.postcode ?? null,
		hasPostalcodeCandidate,
		hasUnresolvedPremise: built.query.hasUnresolvedPremise === true,
		hierarchy: obs.hierarchy,
		aliasIndex: options.aliasVerificationIndex ?? null,
	}

	const positiveCandidateIndices: number[] = []
	const placeRetrievalPositiveIndices: number[] = []
	const quarantinedCandidateIndices: number[] = []
	const quarantineReasonSet = new Set<string>()
	const legacyPositiveCandidateIndices: number[] = []

	for (let i = 0; i < matchable.length; i++) {
		const cand = matchable[i]!
		const editVerdict = evaluateCandidateGoldMatch(cand, item, truth, obsCtx, "edit")

		if (editVerdict.matched) {
			positiveCandidateIndices.push(i)
		} else if (editVerdict.quarantined) {
			quarantinedCandidateIndices.push(i)
			quarantineReasonSet.add(editVerdict.reason)
		}

		const placeVerdict = evaluateCandidateGoldMatch(cand, item, truth, obsCtx, "place_retrieval")

		if (placeVerdict.matched) {
			placeRetrievalPositiveIndices.push(i)
		}

		if (legacyCandidateMatchesGold(cand, item, truth, obsCtx)) {
			legacyPositiveCandidateIndices.push(i)
		}
	}

	const isMissingGold = positiveCandidateIndices.length === 0

	const visibleObsCandidateCount =
		options.excludeOSMSources === true
			? obs.candidates.filter((cand) => !isODbLPlaceID(cand.placeID) && !isODbLPlaceID(rankerCandidateID(cand))).length
			: obs.candidates.length

	const deterministicTop1Correct = item.expectAbstain
		? obs.lat == null || obs.lon == null
		: visibleObsCandidateCount > 0 && positiveCandidateIndices.includes(0)

	const anyTopKCorrect = item.expectAbstain ? true : positiveCandidateIndices.length > 0

	return {
		caseID: item.caseID,
		entityGroupID: item.entityGroupID,
		input: item.input,
		linkedAliasGroupIDs: [...item.linkedAliasGroupIDs],
		addressKey: item.addressKey,
		source: item.source,
		country: item.country,
		script: item.script,
		category: item.category,
		expectAbstain: item.expectAbstain,
		...(obs.resolution_tier != null ? { resolutionTier: obs.resolution_tier } : {}),
		query: built.query,
		candidates: built.candidates,
		positiveCandidateIndices,
		placeRetrievalPositiveIndices,
		quarantinedCandidateIndices,
		quarantineReasons: [...quarantineReasonSet].toSorted(),
		legacyPositiveCandidateIndices,
		isMissingGold,
		deterministicTop1Correct,
		anyTopKCorrect,
	}
}

/**
 * Builds the `(X, y, w)` training matrix across candidate rows and explicit `no_match` rows.
 *
 * Skips empty candidate lists and `address_point` rows without premise candidates.
 * Supports `"row"` (row-weighted) and `"equal"` (equal total weight per query) weighting modes.
 */
export function buildRankerTrainingMatrix(
	examples: readonly CandidateListExample[],
	options: {
		readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion
		readonly queryWeighting?: RankerQueryWeighting
	} = {}
): RankerTrainingMatrix {
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	const queryWeighting = options.queryWeighting ?? RankerQueryWeighting.Row
	const X: number[][] = []
	const y: number[] = []
	const rowKind: Array<"pos_cand" | "neg_cand" | "pos_nomatch" | "neg_nomatch"> = []
	const queryRowSpans: Array<{ readonly start: number; readonly length: number }> = []

	let eligibleQueryCount = 0
	let positiveCandidateRows = 0
	let negativeCandidateRows = 0
	let noMatchPositiveRows = 0
	let noMatchNegativeRows = 0

	for (const example of examples) {
		if (!isRankerTrainingExampleEligible(example)) continue

		eligibleQueryCount += 1

		const start = X.length

		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(example.query, example.candidates, {
			featureSchemaVersion,
		})

		const posSet = new Set(example.positiveCandidateIndices)

		for (let i = 0; i < candidateFeatures.length; i++) {
			const isPos = posSet.has(i)

			X.push(candidateFeatures[i]!)
			y.push(isPos ? 1 : 0)

			if (isPos) {
				rowKind.push("pos_cand")
				positiveCandidateRows += 1
			} else {
				rowKind.push("neg_cand")
				negativeCandidateRows += 1
			}
		}

		// Every eligible query adds one `no_match` row labeled 1 when gold is absent or abstention is expected.
		const noMatchIsPositive = example.isMissingGold || example.expectAbstain

		X.push(noMatchFeatures)
		y.push(noMatchIsPositive ? 1 : 0)

		if (noMatchIsPositive) {
			rowKind.push("pos_nomatch")
			noMatchPositiveRows += 1
		} else {
			rowKind.push("neg_nomatch")
			noMatchNegativeRows += 1
		}

		queryRowSpans.push({ start, length: X.length - start })
	}

	const totalPos = Math.max(1, positiveCandidateRows + noMatchPositiveRows)
	const totalNeg = Math.max(1, negativeCandidateRows + noMatchNegativeRows)
	const posWeight = totalNeg / totalPos

	const rawWeights = rowKind.map((kind) => {
		if (kind === "pos_cand") return posWeight

		if (kind === "pos_nomatch") return posWeight * 1.25

		return 1
	})

	let w: number[]

	if (queryWeighting === RankerQueryWeighting.Equal) {
		w = new Array<number>(rawWeights.length)

		for (const span of queryRowSpans) {
			let queryWeightSum = 0

			for (let i = span.start; i < span.start + span.length; i++) {
				queryWeightSum += rawWeights[i]!
			}

			const normalizer = queryWeightSum > 0 ? queryWeightSum : 1

			for (let i = span.start; i < span.start + span.length; i++) {
				w[i] = rawWeights[i]! / normalizer
			}
		}
	} else {
		w = rawWeights
	}

	return {
		X,
		y,
		w,
		queryWeighting,
		queryCount: eligibleQueryCount,
		positiveCandidateRows,
		negativeCandidateRows,
		noMatchPositiveRows,
		noMatchNegativeRows,
	}
}
