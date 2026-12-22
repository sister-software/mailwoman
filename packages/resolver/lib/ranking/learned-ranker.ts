// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Calibrated GBDT candidate ranker with an explicit `no_match` option.
 *
 * Loads a JSON artifact, extracts candidate features, and calibrates scores.
 * Imports no `node:` modules so it runs on Node, Workers, and browsers.
 */

import { isEligibleSkeleton, placeSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import { gbtScore, type GBT } from "@mailwoman/match/gbt"
import { keyboardLayoutForLocale, weightedEditSimilarity } from "@mailwoman/match/weighted-edit"

import {
	agreementToNumber,
	bestOtherValue,
	clampUnit,
	foldForRankerComparison,
	normalizeEmbedCosine,
	RANKER_SCRIPT_PATTERNS,
	rankerPostcodeKey,
	roundEmbedDelta,
} from "#ranking/learned-ranker/helpers"

/**
 * Schema version for {@link LearnedCandidateRankerArtifact}.
 *
 * @public
 */
export const LEARNED_RANKER_ARTIFACT_VERSION = 1

/**
 * Legacy v1 feature vector layout version supported for backward-compatible artifact loading.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1 = 1

/**
 * Legacy v2 feature vector layout version supported for backward-compatible artifact loading.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2 = 2

/**
 * Legacy v3 feature vector layout version supported for backward-compatible artifact loading.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3 = 3

/**
 * Current feature vector layout version emitted by training and accepted by artifact loading.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION = 4

/**
 * Supported feature schema versions for {@link validateLearnedRankerArtifact} and scoring.
 *
 * @public
 */
export type LearnedRankerFeatureSchemaVersion =
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION

/**
 * Default minimum calibrated probability gap between top-1 and top-2 required for `FIX`.
 *
 * Emits `CONFIRM` with `low_distinguishability_margin` when the top two are closer than this gap.
 *
 * @public
 */
export const DEFAULT_MIN_DISTINGUISHABILITY_MARGIN = 0.15

/**
 * Dominant writing-script labels recognized by the ranker and per-script routing guards.
 *
 * @public
 */
export const RANKER_ADDRESS_SCRIPTS = [
	"Latin",
	"Cyrillic",
	"Arabic",
	"Han",
	"Japanese",
	"Hangul",
	"Devanagari",
	"Bengali",
	"Tamil",
	"Telugu",
	"Gujarati",
	"Kannada",
	"Malayalam",
	"Gurmukhi",
	"Greek",
	"Hebrew",
	"Thai",
	"Armenian",
	"Georgian",
	"Numeric",
	"Other",
] as const

/**
 * One writing-script label recognized by {@link detectRankerScript} and `allowedScripts` guards.
 *
 * @public
 */
export type RankerAddressScript = (typeof RANKER_ADDRESS_SCRIPTS)[number]

/**
 * Reason code explaining the {@link LearnedRankerAction} emitted by `rankCandidatesWithGBDT`.
 *
 * @public
 */
export const LearnedRankerDecisionReason = {
	HighConfidenceFix: "high_confidence_fix",
	LowDistinguishabilityMargin: "low_distinguishability_margin",
	DisputedSourceCoordinates: "disputed_source_coordinates",
	BelowFixThreshold: "below_fix_threshold",
	NoMatchWon: "no_match_won",
	BelowConfirmThreshold: "below_confirm_threshold",
	EmptyCandidates: "empty_candidates",
} as const

export type LearnedRankerDecisionReason = (typeof LearnedRankerDecisionReason)[keyof typeof LearnedRankerDecisionReason]

/**
 * Ordered v1 feature names retained for loading and scoring `featureSchemaVersion = 1` artifacts.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES_V1 = [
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
 * Ordered v2 feature names retained for loading and scoring `featureSchemaVersion = 2` artifacts.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES_V2 = [
	...LEARNED_RANKER_FEATURE_NAMES_V1,
	"hasUnresolvedPremise",
	"isCoarseAdmin",
] as const

/**
 * Ordered v3 feature names retained for loading and scoring `featureSchemaVersion = 3` artifacts.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES_V3 = [
	...LEARNED_RANKER_FEATURE_NAMES_V2,
	"constrainedDecodeGap",
	"hasConstrainedDecodeSignal",
] as const

/**
 * Ordered feature names matching the columns extracted by {@link extractRankerFeatureMatrix}
 * under {@link LEARNED_RANKER_FEATURE_SCHEMA_VERSION}.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES = [...LEARNED_RANKER_FEATURE_NAMES_V3, "isDisputedCoordinate"] as const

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
	readonly quantizationMode: "none" | "fp32" | "int8" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit" | "rbq1-8bit"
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
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
	readonly featureNames: readonly string[]
	readonly model: GBT
	readonly calibrator: IsotonicCurve
	readonly fixThreshold: number
	readonly confirmThreshold: number
	/**
	 * Minimum calibrated probability gap between top-1 and top-2 required before emitting `FIX`.
	 *
	 * Defaults to {@link DEFAULT_MIN_DISTINGUISHABILITY_MARGIN} when omitted.
	 */
	readonly minDistinguishabilityMargin?: number
	/**
	 * Optional per-script allowlist restricting learned routing and ranker promotion to verified scripts.
	 */
	readonly allowedScripts?: readonly RankerAddressScript[]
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
	/**
	 * Whether the query stated a `street` or `house_number` without premise-level resolution.
	 */
	readonly hasUnresolvedPremise?: boolean | null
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
	/**
	 * Explicit indicator for coarse admin units (`country`, `macroregion`, `region`, `dependency`).
	 *
	 * Derived automatically from `placetype` when omitted.
	 */
	readonly isCoarseAdmin?: boolean | null
	/**
	 * Normalized negative Viterbi gap `Math.max(-10, gap / Math.max(1, constrainedTokenCount))`
	 * from constrained joint decoding, or `null` when cached emissions were absent.
	 */
	readonly constrainedDecodeGap?: number | null
	/**
	 * Whether {@link constrainedDecodeGap} was computed from cached parse emissions.
	 */
	readonly hasConstrainedDecodeSignal?: boolean | null
	/**
	 * Whether the candidate's answering address-point record has build-time disputed coordinate provenance.
	 */
	readonly isDisputedCoordinate?: boolean | null
	/**
	 * Optional WGS-84 latitude bridge field for future spatial-prior feature schemas.
	 *
	 * Ignored under `featureSchemaVersion` 1, 2, 3, and 4.
	 */
	readonly lat?: number | null
	/**
	 * Optional WGS-84 longitude bridge field for future spatial-prior feature schemas.
	 *
	 * Ignored under `featureSchemaVersion` 1, 2, 3, and 4.
	 */
	readonly lon?: number | null
	/**
	 * Optional H3 cell identifier bridge field for future spatial-prior feature schemas.
	 *
	 * Ignored under `featureSchemaVersion` 1, 2, 3, and 4.
	 */
	readonly h3Cell?: string | null
	/**
	 * Optional spatial-prior feature bag (for example GHSL or TESSERA signals) for future schemas.
	 *
	 * Ignored under `featureSchemaVersion` 1, 2, 3, and 4.
	 */
	readonly spatialContext?: Readonly<Record<string, number>>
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
	readonly decisionReason: LearnedRankerDecisionReason
	readonly abstained: boolean
	readonly winner: ScoredRankerCandidate | null
	readonly ranked: readonly ScoredRankerCandidate[]
	readonly noMatchLogit: number
	readonly noMatchProbability: number
	readonly rawWinnerProbability: number
	readonly calibratedConfidence: number
	readonly calibratedMarginToSecond: number
	readonly scoreMarginToSecond: number
	readonly scoreMarginOverNoMatch: number
	readonly changedTop1: boolean
}

const MAX_NORMALIZED_CANDIDATES = 20
const MAX_SAME_POSTCODE_COUNT = 10
const MAX_POPULATION_LOG10 = 8
const LOGIT_CLAMP = 40
const MIN_CONSTRAINED_DECODE_GAP = -10

const COARSE_ADMIN_PLACETYPES: ReadonlySet<string> = new Set(["country", "macroregion", "region", "dependency"])

/**
 * Normalizes a constrained Viterbi score gap per constrained token, clamped to `[-10, 0]`.
 *
 * @public
 */
export function normalizeConstrainedDecodeGap(gap: number, constrainedTokenCount: number): number {
	if (!Number.isFinite(gap)) return 0

	const clampedGap = Math.min(0, gap)
	const denom = Math.max(1, Number.isFinite(constrainedTokenCount) ? constrainedTokenCount : 1)
	const normalized = Math.max(MIN_CONSTRAINED_DECODE_GAP, clampedGap / denom)

	return normalized === 0 ? 0 : normalized
}

/**
 * Reports whether `placetype` is a coarse admin fallback (`country`, `region`, etc.).
 *
 * @public
 */
export function isCoarseAdminPlacetype(placetype: string | null | undefined): boolean {
	if (placetype == null) return false

	return COARSE_ADMIN_PLACETYPES.has(placetype.trim().toLowerCase())
}

/**
 * Classifies the dominant writing script of an address or place string.
 *
 * Hiragana and Katakana map to `Japanese`.
 * A string with Kana and Han letters maps to `Japanese` when CJK letters equal or exceed Latin letters.
 * Strings with zero Unicode letters return `Numeric`.
 *
 * @public
 */
export function detectRankerScript(text: string): RankerAddressScript {
	const counts = new Map<RankerAddressScript, number>()
	let hasKana = false
	let letterCount = 0

	for (const character of text) {
		if (!/\p{L}/u.test(character)) continue

		letterCount += 1

		let matched: RankerAddressScript = "Other"

		for (const [script, pattern] of RANKER_SCRIPT_PATTERNS) {
			if (pattern.test(character)) {
				if (script === "Hiragana" || script === "Katakana") {
					hasKana = true
					matched = "Japanese"
				} else {
					matched = script as RankerAddressScript
				}

				break
			}
		}

		counts.set(matched, (counts.get(matched) ?? 0) + 1)
	}

	if (!letterCount) return "Numeric"

	const kanaCount = counts.get("Japanese") ?? 0
	const hanCount = counts.get("Han") ?? 0
	const latinCount = counts.get("Latin") ?? 0

	if (hasKana && kanaCount + hanCount >= latinCount) {
		return "Japanese"
	}

	let best: RankerAddressScript = "Other"
	let most = 0

	for (const [script, count] of counts) {
		if (count > most) {
			best = script
			most = count
		}
	}

	return best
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

	const schemaVersion = doc["featureSchemaVersion"]

	if (
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1 &&
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2 &&
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3 &&
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	) {
		throw new Error(
			`Unsupported learned ranker featureSchemaVersion ${String(schemaVersion)}; ` +
				`expected ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1}, ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2}, ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3}, or ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION}`
		)
	}

	const expectedFeatureNames: readonly string[] =
		schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
			? LEARNED_RANKER_FEATURE_NAMES_V1
			: schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
				? LEARNED_RANKER_FEATURE_NAMES_V2
				: schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
					? LEARNED_RANKER_FEATURE_NAMES_V3
					: LEARNED_RANKER_FEATURE_NAMES

	const featureNames = doc["featureNames"]

	if (
		!Array.isArray(featureNames) ||
		featureNames.length !== expectedFeatureNames.length ||
		featureNames.some((name, idx) => name !== expectedFeatureNames[idx])
	) {
		throw new Error(`Learned ranker featureNames do not match expected schema v${schemaVersion} feature list`)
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

	const minDistinguishabilityMargin = doc["minDistinguishabilityMargin"]

	if (
		minDistinguishabilityMargin != null &&
		(typeof minDistinguishabilityMargin !== "number" ||
			!Number.isFinite(minDistinguishabilityMargin) ||
			minDistinguishabilityMargin < 0 ||
			minDistinguishabilityMargin > 1)
	) {
		throw new Error(`Invalid learned ranker minDistinguishabilityMargin: ${String(minDistinguishabilityMargin)}`)
	}

	const allowedScripts = doc["allowedScripts"]

	if (
		allowedScripts != null &&
		(!Array.isArray(allowedScripts) || allowedScripts.some((entry) => typeof entry !== "string" || !entry.trim()))
	) {
		throw new Error("Invalid learned ranker allowedScripts: expected an array of non-empty script names")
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

	const normalizedEmbeds = candidates.map((cand) => normalizeEmbedCosine(cand.embedCosine))
	const hasEmbedSignal = normalizedEmbeds.some((val) => val != null)

	let maxEmbed = Number.NEGATIVE_INFINITY
	let secondEmbed = Number.NEGATIVE_INFINITY

	if (hasEmbedSignal) {
		for (const rawVal of normalizedEmbeds) {
			const val = rawVal ?? 0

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
		const pc = rankerPostcodeKey(cand.postcode)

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
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
}

function buildCandidateFeatureRow(cand: RankerCandidateInput, index: number, ctx: CandidateRowContext): number[] {
	const { stats } = ctx
	const baseScore = stats.numericScores[index]!
	const normalizedBaseScore = stats.count > 0 ? baseScore - stats.maxScore : 0
	const rankIndex = stats.count > 0 ? index / stats.count : 0
	const bestOtherScore = stats.count > 1 ? bestOtherValue(stats.numericScores, index) : Number.NEGATIVE_INFINITY
	const scoreGapToSecond = stats.count > 1 && Number.isFinite(bestOtherScore) ? baseScore - bestOtherScore : 0

	const candPostcode = rankerPostcodeKey(cand.postcode)
	const samePostcodeRaw = candPostcode ? (stats.postcodeCounts.get(candPostcode) ?? 1) : 0
	const samePostcodeNorm = Math.min(samePostcodeRaw, MAX_SAME_POSTCODE_COUNT) / MAX_SAME_POSTCODE_COUNT

	const candCountry = cand.countryCode?.trim().toUpperCase() || null
	const scopeMatch = ctx.queryCountry != null && candCountry != null ? (candCountry === ctx.queryCountry ? 1 : -1) : 0
	const candScript = detectRankerScript(cand.name)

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
		stats.hasEmbedSignal && stats.count > 1 && Number.isFinite(bestOtherEmbed)
			? roundEmbedDelta(embedCosine - bestOtherEmbed)
			: 0

	const hasUnresolvedPremise = ctx.query.hasUnresolvedPremise === true ? 1 : 0

	const isCoarseAdmin =
		cand.isCoarseAdmin != null ? (cand.isCoarseAdmin ? 1 : 0) : isCoarseAdminPlacetype(cand.placetype) ? 1 : 0

	const v1Row = [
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

	if (ctx.featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1) {
		return v1Row
	}

	const v2Row = [...v1Row, hasUnresolvedPremise, isCoarseAdmin]

	if (ctx.featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2) {
		return v2Row
	}

	const hasFiniteGap = typeof cand.constrainedDecodeGap === "number" && Number.isFinite(cand.constrainedDecodeGap)

	const hasConstrainedSignal =
		cand.hasConstrainedDecodeSignal === true || (cand.hasConstrainedDecodeSignal == null && hasFiniteGap)

	const clampedGap =
		hasConstrainedSignal && hasFiniteGap
			? Math.max(MIN_CONSTRAINED_DECODE_GAP, Math.min(0, cand.constrainedDecodeGap!))
			: 0

	const constrainedDecodeGap = clampedGap === 0 ? 0 : clampedGap
	const v3Row = [...v2Row, constrainedDecodeGap, hasConstrainedSignal ? 1 : 0]

	if (ctx.featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3) {
		return v3Row
	}

	const isDisputedCoordinate = cand.isDisputedCoordinate === true ? 1 : 0

	return [...v3Row, isDisputedCoordinate]
}

/**
 * Extracts feature vectors for every candidate plus a trailing synthetic `no_match` row.
 *
 * Defaults to schema version 4 and emits 21-, 23-, or 25-column vectors for v1, v2, or v3 artifacts.
 *
 * @public
 */
export function extractRankerFeatureMatrix(
	query: RankerQueryContext,
	candidates: readonly RankerCandidateInput[],
	options: { readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion } = {}
): {
	readonly candidateFeatures: number[][]
	readonly noMatchFeatures: number[]
} {
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	const stats = summarizeCandidateListStats(candidates)
	const foldedQuery = foldForRankerComparison(query.text)
	const queryScript = query.script?.trim() || detectRankerScript(query.text)
	const queryCountry = query.countryScope?.trim().toUpperCase() || null
	const queryPostcode = rankerPostcodeKey(query.postcode)
	const layout = keyboardLayoutForLocale(query.locale ?? queryCountry ?? undefined)

	const querySkel = query.isStreet
		? streetSkeleton(query.text, query.locale ?? queryCountry ?? undefined)
		: placeSkeleton(query.text)

	const embedValues = candidates.map((cand) => normalizeEmbedCosine(cand.embedCosine) ?? 0)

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
		featureSchemaVersion,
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
			? roundEmbedDelta(stats.maxEmbed - stats.secondEmbed)
			: 0

	const noMatchBase: number[] = [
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

	const noMatchFeatures: number[] =
		featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
			? noMatchBase
			: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
				? [...noMatchBase, query.hasUnresolvedPremise === true ? 1 : 0, topRow?.[22] ?? 0]
				: featureSchemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
					? [...noMatchBase, query.hasUnresolvedPremise === true ? 1 : 0, topRow?.[22] ?? 0, 0, 0]
					: [...noMatchBase, query.hasUnresolvedPremise === true ? 1 : 0, topRow?.[22] ?? 0, 0, 0, 0]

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
	const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(query, candidates, {
		featureSchemaVersion: artifact.featureSchemaVersion,
	})

	const noMatchLogit = gbtScore(artifact.model, noMatchFeatures)

	if (!candidates.length) {
		return {
			action: LearnedRankerAction.Abstain,
			decisionReason: LearnedRankerDecisionReason.EmptyCandidates,
			abstained: true,
			winner: null,
			ranked: [],
			noMatchLogit,
			noMatchProbability: 1,
			rawWinnerProbability: 0,
			calibratedConfidence: 0,
			calibratedMarginToSecond: 0,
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

	const calibratedMarginToSecond =
		runnerUp != null
			? Math.max(0, best.calibratedConfidence - runnerUp.calibratedConfidence)
			: best.calibratedConfidence

	const minDistinguishabilityMargin = artifact.minDistinguishabilityMargin ?? DEFAULT_MIN_DISTINGUISHABILITY_MARGIN

	let action: LearnedRankerAction
	let decisionReason: LearnedRankerDecisionReason

	if (noMatchLogit >= best.rawLogit) {
		action = LearnedRankerAction.Abstain
		decisionReason = LearnedRankerDecisionReason.NoMatchWon
	} else if (calibratedConfidence < artifact.confirmThreshold) {
		action = LearnedRankerAction.Abstain
		decisionReason = LearnedRankerDecisionReason.BelowConfirmThreshold
	} else if (calibratedConfidence >= artifact.fixThreshold) {
		if (candidates[best.index]?.isDisputedCoordinate === true) {
			action = LearnedRankerAction.Confirm
			decisionReason = LearnedRankerDecisionReason.DisputedSourceCoordinates
		} else if (runnerUp != null && calibratedMarginToSecond < minDistinguishabilityMargin) {
			action = LearnedRankerAction.Confirm
			decisionReason = LearnedRankerDecisionReason.LowDistinguishabilityMargin
		} else {
			action = LearnedRankerAction.Fix
			decisionReason = LearnedRankerDecisionReason.HighConfidenceFix
		}
	} else {
		action = LearnedRankerAction.Confirm
		decisionReason = LearnedRankerDecisionReason.BelowFixThreshold
	}

	const abstained = action === LearnedRankerAction.Abstain

	return {
		action,
		decisionReason,
		abstained,
		winner: abstained ? null : best,
		ranked,
		noMatchLogit,
		noMatchProbability,
		rawWinnerProbability: best.probability,
		calibratedConfidence,
		calibratedMarginToSecond,
		scoreMarginToSecond,
		scoreMarginOverNoMatch,
		changedTop1: !abstained && best.index !== 0,
	}
}
