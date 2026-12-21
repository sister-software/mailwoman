// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Calibrated GBDT candidate ranker with an explicit `no_match` option.
 *
 * Loads a JSON artifact, extracts candidate features, and calibrates scores.
 * Imports no `node:` modules so it runs on Node, Workers, and browsers.
 */

import {
	expandSaintAbbreviation,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "@mailwoman/codex/names/script-folds"
import { isEligibleSkeleton, placeSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import { gbtScore, type GBT } from "@mailwoman/match/gbt"
import { keyboardLayoutForLocale, weightedEditSimilarity } from "@mailwoman/match/weighted-edit"

/**
 * Schema version for {@link LearnedCandidateRankerArtifact}.
 *
 * @public
 */
export const LEARNED_RANKER_ARTIFACT_VERSION = 1

/**
 * Feature vector layout version checked when loading a ranker artifact.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION = 1

/**
 * Ordered feature names matching the columns extracted by {@link extractRankerFeatureMatrix}.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES = [
	"isNoMatch",
	"normalizedBaseScore",
	"rankIndex",
	"scoreGapToSecond",
	"candidateCount",
	"isSingleton",
	"samePostcodeCount",
	"scopeMatch",
	"scriptMatch",
	"weightedEditSim",
	"skeletonMatch",
	"populationLog",
	"parentAgreement",
	"postcodeAgreement",
	"hasFuzzyMatch",
	"exactNameMatch",
	"matchedAlias",
	"outsideScope",
	"optionalEmbedCosine",
	"optionalEmbedGap",
	"hasEmbedSignal",
] as const

/**
 * Decision emitted by the calibrated GBDT candidate ranker.
 *
 * - `FIX`: calibrated confidence clears `fixThreshold` and `no_match` lost.
 * - `CONFIRM`: candidate beats `no_match` and clears `confirmThreshold`, below `fixThreshold`.
 * - `ABSTAIN`: `no_match` wins or calibrated confidence falls below `confirmThreshold`.
 *
 * @public
 */
export const LearnedRankerAction = {
	Fix: "FIX",
	Confirm: "CONFIRM",
	Abstain: "ABSTAIN",
} as const

export type LearnedRankerAction = (typeof LearnedRankerAction)[keyof typeof LearnedRankerAction]

/**
 * Monotone non-decreasing piecewise-linear isotonic calibration curve.
 *
 * @public
 */
export interface IsotonicCurve {
	readonly xs: readonly number[]
	readonly ys: readonly number[]
}

/**
 * Provenance and zero-ODbL attestation stored inside {@link LearnedCandidateRankerArtifact}.
 *
 * @public
 */
export interface LearnedRankerProvenance {
	readonly trainedAt: string
	readonly trainSplitSHA256: string
	readonly calibrationSplitSHA256: string
	readonly trainQueryCount: number
	readonly trainRowCount: number
	readonly calibrationQueryCount: number
	readonly retrieverVersion: string | null
	readonly quantizationMode: "none" | "fp32" | "int8" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit"
	readonly zeroODbLAttested: boolean
	readonly excludedSources: readonly string[]
	readonly calibrationECE: number
	readonly calibrationBrier: number
	readonly lockedPrecisionAtFixThreshold: number
	readonly targetFixPrecision: number
}

/**
 * Compact JSON artifact for the calibrated GBDT candidate ranker.
 *
 * @public
 */
export interface LearnedCandidateRankerArtifact {
	readonly version: typeof LEARNED_RANKER_ARTIFACT_VERSION
	readonly featureSchemaVersion: typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	readonly featureNames: readonly string[]
	readonly model: GBT
	readonly calibrator: IsotonicCurve
	readonly fixThreshold: number
	readonly confirmThreshold: number
	readonly provenance: LearnedRankerProvenance
}

/**
 * Query context supplied to {@link extractRankerFeatureMatrix} and {@link rankCandidatesWithGBDT}.
 *
 * @public
 */
export interface RankerQueryContext {
	readonly text: string
	readonly countryScope?: string | null
	readonly script?: string | null
	readonly postcode?: string | null
	readonly regionQualifier?: string | null
	readonly parentPlaceID?: string | null
	readonly isStreet?: boolean
	readonly locale?: string | null
}

/**
 * One candidate item supplied to the calibrated GBDT ranker.
 *
 * @public
 */
export interface RankerCandidateInput {
	readonly id: string
	readonly name: string
	readonly placetype?: string | null
	readonly countryCode?: string | null
	readonly baseScore: number | null
	readonly population?: number | null
	readonly postcode?: string | null
	readonly parentAgreement?: boolean | null
	readonly postcodeAgreement?: boolean | null
	readonly exactMatch?: boolean | null
	readonly fuzzyMatch?: boolean | null
	readonly matchedAlias?: boolean | null
	readonly outsideScope?: boolean | null
	readonly embedCosine?: number | null
}

/**
 * Scored output for one candidate in {@link LearnedRankerResult}.
 *
 * @public
 */
export interface ScoredRankerCandidate {
	readonly id: string
	readonly index: number
	readonly rawLogit: number
	readonly probability: number
	readonly calibratedConfidence: number
	readonly features: readonly number[]
}

/**
 * Full ranking, abstention, and calibrated decision output for one candidate list.
 *
 * @public
 */
export interface LearnedRankerResult {
	readonly action: LearnedRankerAction
	readonly abstained: boolean
	readonly winner: ScoredRankerCandidate | null
	readonly ranked: readonly ScoredRankerCandidate[]
	readonly noMatchLogit: number
	readonly noMatchProbability: number
	readonly rawWinnerProbability: number
	readonly calibratedConfidence: number
	readonly scoreMarginToSecond: number
	readonly scoreMarginOverNoMatch: number
	readonly changedTop1: boolean
}

const MAX_NORMALIZED_CANDIDATES = 20
const MAX_SAME_POSTCODE_COUNT = 10
const MAX_POPULATION_LOG10 = 8
const LOGIT_CLAMP = 40

const SCRIPT_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
	["Latin", /\p{Script=Latin}/u],
	["Cyrillic", /\p{Script=Cyrillic}/u],
	["Arabic", /\p{Script=Arabic}/u],
	["Han", /\p{Script=Han}/u],
	["Japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
	["Hangul", /\p{Script=Hangul}/u],
	["Greek", /\p{Script=Greek}/u],
	["Hebrew", /\p{Script=Hebrew}/u],
	["Devanagari", /\p{Script=Devanagari}/u],
	["Thai", /\p{Script=Thai}/u],
	["Armenian", /\p{Script=Armenian}/u],
	["Georgian", /\p{Script=Georgian}/u],
]

/**
 * Detects a coarse script tag for short place or street names without allocating regex objects.
 */
function detectCoarseScript(text: string): string {
	for (const [script, pattern] of SCRIPT_PATTERNS) {
		if (pattern.test(text)) return script
	}

	return "Numeric"
}

/**
 * Folds a candidate or query span for deterministic similarity comparison across scripts.
 */
function foldForRankerComparison(text: string): string {
	const expanded = expandSaintAbbreviation(text.normalize("NFKC"))
	const folded = foldJapaneseVariants(foldArabicPersian(foldLatinNonNFKD(expanded)))

	return folded
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

function normalizePostcodeToken(raw: string | null | undefined): string | null {
	if (raw == null) return null

	const cleaned = raw
		.trim()
		.toUpperCase()
		.replaceAll(/[\s-]+/gu, "")

	return cleaned.length ? cleaned : null
}

function agreementToNumber(value: boolean | null | undefined): number {
	if (value === true) return 1

	if (value === false) return -1

	return 0
}

function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 0

	if (value < 0) return 0

	if (value > 1) return 1

	return value
}

/**
 * Evaluates a monotone piecewise-linear {@link IsotonicCurve} at `rawProbability`, clamping to `[0, 1]`.
 *
 * @public
 */
export function applyIsotonicCurve(curve: IsotonicCurve, rawProbability: number): number {
	const { xs, ys } = curve

	if (!xs.length || xs.length !== ys.length) {
		return clampUnit(rawProbability)
	}

	const x = clampUnit(rawProbability)

	if (x <= xs[0]!) return clampUnit(ys[0]!)

	const last = xs.length - 1

	if (x >= xs[last]!) return clampUnit(ys[last]!)

	let lo = 0
	let hi = last

	while (hi - lo > 1) {
		const mid = (lo + hi) >>> 1

		if (xs[mid]! <= x) {
			lo = mid
		} else {
			hi = mid
		}
	}

	const x0 = xs[lo]!
	const x1 = xs[hi]!
	const y0 = ys[lo]!
	const y1 = ys[hi]!

	if (x1 === x0) return clampUnit(y0)

	const t = (x - x0) / (x1 - x0)

	return clampUnit(y0 + t * (y1 - y0))
}

/**
 * Validates that an unknown JSON value satisfies the {@link LearnedCandidateRankerArtifact} schema.
 *
 * @throws {Error} When a required field, schema version, or threshold check fails.
 * @public
 */
export function validateLearnedRankerArtifact(raw: unknown): LearnedCandidateRankerArtifact {
	if (raw == null || typeof raw !== "object") {
		throw new Error("LearnedCandidateRankerArtifact must be a JSON object")
	}

	const doc = raw as Record<string, unknown>

	if (doc["version"] !== LEARNED_RANKER_ARTIFACT_VERSION) {
		throw new Error(
			`Unsupported learned ranker artifact version ${String(doc["version"])}; expected ${LEARNED_RANKER_ARTIFACT_VERSION}`
		)
	}

	if (doc["featureSchemaVersion"] !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION) {
		throw new Error(
			`Unsupported learned ranker featureSchemaVersion ${String(doc["featureSchemaVersion"])}; ` +
				`expected ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION}`
		)
	}

	const featureNames = doc["featureNames"]

	if (
		!Array.isArray(featureNames) ||
		featureNames.length !== LEARNED_RANKER_FEATURE_NAMES.length ||
		featureNames.some((name, idx) => name !== LEARNED_RANKER_FEATURE_NAMES[idx])
	) {
		throw new Error("Learned ranker featureNames do not match LEARNED_RANKER_FEATURE_NAMES")
	}

	const model = doc["model"] as Record<string, unknown> | null

	if (
		!model ||
		typeof model !== "object" ||
		!Array.isArray(model["trees"]) ||
		typeof model["lr"] !== "number" ||
		typeof model["base"] !== "number"
	) {
		throw new Error("Learned ranker artifact is missing a valid GBT model")
	}

	const calibrator = doc["calibrator"] as Record<string, unknown> | null

	if (
		!calibrator ||
		typeof calibrator !== "object" ||
		!Array.isArray(calibrator["xs"]) ||
		!Array.isArray(calibrator["ys"]) ||
		!calibrator["xs"].length ||
		calibrator["xs"].length !== calibrator["ys"].length
	) {
		throw new Error("Learned ranker artifact is missing a valid isotonic calibrator curve")
	}

	const fixThreshold = doc["fixThreshold"]
	const confirmThreshold = doc["confirmThreshold"]

	if (typeof fixThreshold !== "number" || !Number.isFinite(fixThreshold) || fixThreshold < 0 || fixThreshold > 1) {
		throw new Error(`Invalid learned ranker fixThreshold: ${String(fixThreshold)}`)
	}

	if (
		typeof confirmThreshold !== "number" ||
		!Number.isFinite(confirmThreshold) ||
		confirmThreshold < 0 ||
		confirmThreshold > fixThreshold
	) {
		throw new Error(`Invalid learned ranker confirmThreshold: ${String(confirmThreshold)}`)
	}

	const provenance = doc["provenance"] as Record<string, unknown> | null

	if (!provenance || typeof provenance !== "object" || provenance["zeroODbLAttested"] !== true) {
		throw new Error("Learned ranker artifact must declare provenance.zeroODbLAttested === true")
	}

	return raw as LearnedCandidateRankerArtifact
}

interface ListFeatureStats {
	readonly count: number
	readonly numericScores: readonly number[]
	readonly maxScore: number
	readonly secondScore: number
	readonly hasEmbedSignal: boolean
	readonly maxEmbed: number
	readonly secondEmbed: number
	readonly postcodeCounts: ReadonlyMap<string, number>
	readonly normCandidateCount: number
	readonly isSingleton: number
}

function summarizeCandidateListStats(candidates: readonly RankerCandidateInput[]): ListFeatureStats {
	const count = candidates.length

	const numericScores = candidates.map((cand) =>
		typeof cand.baseScore === "number" && Number.isFinite(cand.baseScore) ? cand.baseScore : 0
	)

	let maxScore = count > 0 ? Number.NEGATIVE_INFINITY : 0
	let secondScore = Number.NEGATIVE_INFINITY

	for (const score of numericScores) {
		if (score >= maxScore) {
			secondScore = maxScore
			maxScore = score
		} else if (score > secondScore) {
			secondScore = score
		}
	}

	if (!Number.isFinite(maxScore)) {
		maxScore = 0
	}

	const hasEmbedSignal = candidates.some(
		(cand) => typeof cand.embedCosine === "number" && Number.isFinite(cand.embedCosine)
	)

	let maxEmbed = Number.NEGATIVE_INFINITY
	let secondEmbed = Number.NEGATIVE_INFINITY

	if (hasEmbedSignal) {
		for (const cand of candidates) {
			const val = typeof cand.embedCosine === "number" && Number.isFinite(cand.embedCosine) ? cand.embedCosine : 0

			if (val >= maxEmbed) {
				secondEmbed = maxEmbed
				maxEmbed = val
			} else if (val > secondEmbed) {
				secondEmbed = val
			}
		}
	}

	const postcodeCounts = new Map<string, number>()

	for (const cand of candidates) {
		const pc = normalizePostcodeToken(cand.postcode)

		if (pc) {
			postcodeCounts.set(pc, (postcodeCounts.get(pc) ?? 0) + 1)
		}
	}

	return {
		count,
		numericScores,
		maxScore,
		secondScore,
		hasEmbedSignal,
		maxEmbed,
		secondEmbed,
		postcodeCounts,
		normCandidateCount: Math.min(count, MAX_NORMALIZED_CANDIDATES) / MAX_NORMALIZED_CANDIDATES,
		isSingleton: count === 1 ? 1 : 0,
	}
}

function bestOtherValue(values: readonly number[], skipIndex: number): number {
	let best = Number.NEGATIVE_INFINITY

	for (let j = 0; j < values.length; j++) {
		if (j !== skipIndex && values[j]! > best) {
			best = values[j]!
		}
	}

	return best
}

interface CandidateRowContext {
	readonly query: RankerQueryContext
	readonly foldedQuery: string
	readonly queryScript: string
	readonly queryCountry: string | null
	readonly queryPostcode: string | null
	readonly layout: ReturnType<typeof keyboardLayoutForLocale>
	readonly querySkel: string
	readonly querySkelEligible: boolean
	readonly stats: ListFeatureStats
	readonly embedValues: readonly number[]
}

function buildCandidateFeatureRow(cand: RankerCandidateInput, index: number, ctx: CandidateRowContext): number[] {
	const { stats } = ctx
	const baseScore = stats.numericScores[index]!
	const normalizedBaseScore = stats.count > 0 ? baseScore - stats.maxScore : 0
	const rankIndex = stats.count > 0 ? index / stats.count : 0
	const bestOtherScore = stats.count > 1 ? bestOtherValue(stats.numericScores, index) : Number.NEGATIVE_INFINITY
	const scoreGapToSecond = stats.count > 1 && Number.isFinite(bestOtherScore) ? baseScore - bestOtherScore : 0

	const candPostcode = normalizePostcodeToken(cand.postcode)
	const samePostcodeRaw = candPostcode ? (stats.postcodeCounts.get(candPostcode) ?? 1) : 0
	const samePostcodeNorm = Math.min(samePostcodeRaw, MAX_SAME_POSTCODE_COUNT) / MAX_SAME_POSTCODE_COUNT

	const candCountry = cand.countryCode?.trim().toUpperCase() || null
	const scopeMatch = ctx.queryCountry != null && candCountry != null ? (candCountry === ctx.queryCountry ? 1 : -1) : 0
	const candScript = detectCoarseScript(cand.name)

	const scriptMatch =
		ctx.queryScript === "Numeric" || candScript === "Numeric" ? 0 : ctx.queryScript === candScript ? 1 : -1

	const foldedCand = foldForRankerComparison(cand.name)

	const weightedEditSim =
		ctx.foldedQuery.length && foldedCand.length
			? weightedEditSimilarity(ctx.foldedQuery, foldedCand, { layout: ctx.layout })
			: 0

	const candSkel = ctx.query.isStreet
		? streetSkeleton(cand.name, ctx.query.locale ?? candCountry ?? undefined)
		: placeSkeleton(cand.name)

	const skeletonMatch = ctx.querySkelEligible && candSkel === ctx.querySkel ? 1 : 0

	const popLog =
		typeof cand.population === "number" && cand.population > 0
			? Math.min(1, Math.log10(cand.population + 1) / MAX_POPULATION_LOG10)
			: 0

	const parentAgreement = agreementToNumber(cand.parentAgreement)

	const postcodeAgreement =
		cand.postcodeAgreement != null
			? agreementToNumber(cand.postcodeAgreement)
			: ctx.queryPostcode != null && candPostcode != null
				? ctx.queryPostcode === candPostcode
					? 1
					: -1
				: 0

	const hasFuzzyMatch = cand.fuzzyMatch === true ? 1 : 0
	const exactNameMatch = cand.exactMatch === true || (ctx.foldedQuery.length && ctx.foldedQuery === foldedCand) ? 1 : 0
	const matchedAlias = cand.matchedAlias === true ? 1 : 0
	const outsideScope = cand.outsideScope === true ? 1 : 0
	const embedCosine = stats.hasEmbedSignal ? ctx.embedValues[index]! : 0

	const bestOtherEmbed =
		stats.hasEmbedSignal && stats.count > 1 ? bestOtherValue(ctx.embedValues, index) : Number.NEGATIVE_INFINITY

	const embedGap =
		stats.hasEmbedSignal && stats.count > 1 && Number.isFinite(bestOtherEmbed) ? embedCosine - bestOtherEmbed : 0

	return [
		0, // isNoMatch
		normalizedBaseScore,
		rankIndex,
		scoreGapToSecond,
		stats.normCandidateCount,
		stats.isSingleton,
		samePostcodeNorm,
		scopeMatch,
		scriptMatch,
		weightedEditSim,
		skeletonMatch,
		popLog,
		parentAgreement,
		postcodeAgreement,
		hasFuzzyMatch,
		exactNameMatch,
		matchedAlias,
		outsideScope,
		embedCosine,
		embedGap,
		stats.hasEmbedSignal ? 1 : 0,
	]
}

/**
 * Extracts deterministic feature vectors for every candidate in `candidates` plus a trailing
 * synthetic `no_match` feature vector summarizing list-level ambiguity and evidence strength.
 *
 * @public
 */
export function extractRankerFeatureMatrix(
	query: RankerQueryContext,
	candidates: readonly RankerCandidateInput[]
): {
	readonly candidateFeatures: number[][]
	readonly noMatchFeatures: number[]
} {
	const stats = summarizeCandidateListStats(candidates)
	const foldedQuery = foldForRankerComparison(query.text)
	const queryScript = query.script?.trim() || detectCoarseScript(query.text)
	const queryCountry = query.countryScope?.trim().toUpperCase() || null
	const queryPostcode = normalizePostcodeToken(query.postcode)
	const layout = keyboardLayoutForLocale(query.locale ?? queryCountry ?? undefined)

	const querySkel = query.isStreet
		? streetSkeleton(query.text, query.locale ?? queryCountry ?? undefined)
		: placeSkeleton(query.text)

	const embedValues = candidates.map((cand) =>
		typeof cand.embedCosine === "number" && Number.isFinite(cand.embedCosine) ? cand.embedCosine : 0
	)

	const ctx: CandidateRowContext = {
		query,
		foldedQuery,
		queryScript,
		queryCountry,
		queryPostcode,
		layout,
		querySkel,
		querySkelEligible: isEligibleSkeleton(querySkel),
		stats,
		embedValues,
	}

	const candidateFeatures = candidates.map((cand, index) => buildCandidateFeatureRow(cand, index, ctx))

	let maxEditSim = 0
	let maxSkelMatch = 0
	let maxExactMatch = 0
	let bestScopeMatch = candidateFeatures[0]?.[7] ?? 0
	let bestScriptMatch = candidateFeatures[0]?.[8] ?? 0
	let maxSamePostcode = 0

	for (const row of candidateFeatures) {
		maxSamePostcode = Math.max(maxSamePostcode, row[6]!)
		bestScopeMatch = Math.max(bestScopeMatch, row[7]!)
		bestScriptMatch = Math.max(bestScriptMatch, row[8]!)
		maxEditSim = Math.max(maxEditSim, row[9]!)
		maxSkelMatch = Math.max(maxSkelMatch, row[10]!)
		maxExactMatch = Math.max(maxExactMatch, row[15]!)
	}

	const topRow = candidateFeatures[0]
	const topScoreGap = stats.count > 1 && Number.isFinite(stats.secondScore) ? stats.maxScore - stats.secondScore : 0
	const topEmbedMax = stats.hasEmbedSignal && Number.isFinite(stats.maxEmbed) ? stats.maxEmbed : 0

	const topEmbedGap =
		stats.hasEmbedSignal && stats.count > 1 && Number.isFinite(stats.secondEmbed)
			? stats.maxEmbed - stats.secondEmbed
			: 0

	const noMatchFeatures: number[] = [
		1, // isNoMatch
		stats.maxScore,
		1, // rankIndex
		topScoreGap,
		stats.normCandidateCount,
		stats.isSingleton,
		maxSamePostcode,
		bestScopeMatch,
		bestScriptMatch,
		maxEditSim,
		maxSkelMatch,
		topRow?.[11] ?? 0,
		topRow?.[12] ?? 0,
		topRow?.[13] ?? 0,
		topRow?.[14] ?? 0,
		maxExactMatch,
		topRow?.[16] ?? 0,
		topRow?.[17] ?? 0,
		topEmbedMax,
		topEmbedGap,
		stats.hasEmbedSignal ? 1 : 0,
	]

	return { candidateFeatures, noMatchFeatures }
}

/**
 * Scores `candidates` beside `no_match` using a trained {@link LearnedCandidateRankerArtifact}.
 *
 * Applies isotonic calibration and returns the ranked list with `FIX`, `CONFIRM`, or `ABSTAIN`.
 *
 * @public
 */
export function rankCandidatesWithGBDT(
	artifact: LearnedCandidateRankerArtifact,
	query: RankerQueryContext,
	candidates: readonly RankerCandidateInput[]
): LearnedRankerResult {
	const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(query, candidates)
	const noMatchLogit = gbtScore(artifact.model, noMatchFeatures)

	if (!candidates.length) {
		return {
			action: LearnedRankerAction.Abstain,
			abstained: true,
			winner: null,
			ranked: [],
			noMatchLogit,
			noMatchProbability: 1,
			rawWinnerProbability: 0,
			calibratedConfidence: 0,
			scoreMarginToSecond: 0,
			scoreMarginOverNoMatch: Number.NEGATIVE_INFINITY,
			changedTop1: false,
		}
	}

	const rawLogits = candidateFeatures.map((features) => gbtScore(artifact.model, features))

	// Numerically stable softmax across every candidate plus the explicit `no_match` option.
	let maxLogit = noMatchLogit

	for (const logit of rawLogits) {
		if (logit > maxLogit) {
			maxLogit = logit
		}
	}

	const expNoMatch = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, noMatchLogit - maxLogit)))
	let sumExp = expNoMatch
	const expCandidates = new Float64Array(candidates.length)

	for (let i = 0; i < candidates.length; i++) {
		const e = Math.exp(Math.max(-LOGIT_CLAMP, Math.min(LOGIT_CLAMP, rawLogits[i]! - maxLogit)))

		expCandidates[i] = e
		sumExp += e
	}

	const noMatchProbability = sumExp > 0 ? expNoMatch / sumExp : 1

	const scored: ScoredRankerCandidate[] = candidates.map((cand, index) => {
		const probability = sumExp > 0 ? expCandidates[index]! / sumExp : 0

		return {
			id: cand.id,
			index,
			rawLogit: rawLogits[index]!,
			probability,
			calibratedConfidence: applyIsotonicCurve(artifact.calibrator, probability),
			features: candidateFeatures[index]!,
		}
	})

	const ranked = scored.toSorted((a, b) => b.rawLogit - a.rawLogit || a.index - b.index)
	const best = ranked[0]!
	const runnerUp = ranked[1] ?? null

	const scoreMarginToSecond = runnerUp != null ? best.rawLogit - runnerUp.rawLogit : best.rawLogit - noMatchLogit
	const scoreMarginOverNoMatch = best.rawLogit - noMatchLogit
	const calibratedConfidence = best.calibratedConfidence

	let action: LearnedRankerAction

	if (noMatchLogit >= best.rawLogit || calibratedConfidence < artifact.confirmThreshold) {
		action = LearnedRankerAction.Abstain
	} else if (calibratedConfidence >= artifact.fixThreshold) {
		action = LearnedRankerAction.Fix
	} else {
		action = LearnedRankerAction.Confirm
	}

	const abstained = action === LearnedRankerAction.Abstain

	return {
		action,
		abstained,
		winner: abstained ? null : best,
		ranked,
		noMatchLogit,
		noMatchProbability,
		rawWinnerProbability: best.probability,
		calibratedConfidence,
		scoreMarginToSecond,
		scoreMarginOverNoMatch,
		changedTop1: !abstained && best.index !== 0,
	}
}
