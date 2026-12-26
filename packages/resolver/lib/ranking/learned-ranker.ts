// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Calibrated GBDT candidate ranker with an explicit `no_match` option.
 *
 * Loads a JSON artifact, extracts candidate features, and calibrates scores.
 * Imports no `node:` modules so it runs on Node, Workers, and browsers.
 */

import { gbtScore, type GBT } from "@mailwoman/match/gbt"

import { clampUnit, computeRankerFeatureMatrix, RANKER_SCRIPT_PATTERNS } from "#ranking/learned-ranker/helpers"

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
 * Legacy v4 feature vector layout version retained for `correction-ranker-v6.json` (26 features).
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 = 4

/**
 * Current feature vector layout version (schema v5, 31 features).
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_SCHEMA_VERSION = 5

/**
 * Supported feature schema versions for {@link validateLearnedRankerArtifact} and scoring.
 *
 * @public
 */
export type LearnedRankerFeatureSchemaVersion =
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
	| typeof LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4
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
 * Placetypes representing street-level or address-point premise records.
 *
 * @public
 */
export const STREET_PREMISE_PLACETYPES: ReadonlySet<string> = new Set(["address_point", "street"])

/**
 * Placetypes representing premise-level targets (address points, streets, and venues).
 *
 * @public
 */
export const PREMISE_PLACETYPES: ReadonlySet<string> = new Set(["address_point", "street", "venue"])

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
	UnresolvedPremise: "unresolved_premise",
	OutsideScope: "outside_scope",
	MissingRequiredEvidence: "missing_required_evidence",
	FixDisabled: "fix_disabled",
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
 * Ordered v4 feature names retained for `featureSchemaVersion = 4` (26 features).
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES_V4 = [...LEARNED_RANKER_FEATURE_NAMES_V3, "isDisputedCoordinate"] as const

/**
 * Ordered feature names matching the 31 columns extracted under {@link LEARNED_RANKER_FEATURE_SCHEMA_VERSION}.
 *
 * @public
 */
export const LEARNED_RANKER_FEATURE_NAMES = [
	...LEARNED_RANKER_FEATURE_NAMES_V4,
	"isCrossScriptExonymMatch",
	"isOrthographicVariantFoldMatch",
	"isCrossScriptTransliteration",
	"scriptNormalizedEditRatio",
	"inputIsValidInGazetteer",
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
	readonly quantizationMode: "none" | "fp32" | "int8" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit" | "rbq1-8bit"
	readonly zeroODbLAttested: boolean
	readonly excludedSources: readonly string[]
	readonly calibrationECE: number
	readonly calibrationBrier: number
	readonly lockedPrecisionAtFixThreshold: number | null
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
	/**
	 * Explicit switch disabling automatic `FIX` when calibration lacked qualifying support.
	 *
	 * Defaults to `true` when omitted for backward compatibility with v1–v4 artifacts.
	 */
	readonly allowFix?: boolean
	/**
	 * Calibrated confidence threshold required for `FIX`, or `null` when `allowFix` is `false`.
	 */
	readonly fixThreshold: number | null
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
	 * Whether the query stated a `street`, `house_number`, or `venue` without premise-level resolution.
	 */
	readonly hasUnresolvedPremise?: boolean | null
	/**
	 * Whether the unmodified query span itself matches a valid in-scope entity in the gazetteer.
	 */
	readonly inputIsValidInGazetteer?: boolean | null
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
	readonly isCoarseAdmin?: boolean | null
	readonly constrainedDecodeGap?: number | null
	readonly hasConstrainedDecodeSignal?: boolean | null
	readonly isDisputedCoordinate?: boolean | null
	readonly isCrossScriptExonymMatch?: boolean | null
	readonly isOrthographicVariantFoldMatch?: boolean | null
	readonly isCrossScriptTransliteration?: boolean | null
	readonly inputIsValidInGazetteer?: boolean | null
	readonly lat?: number | null
	readonly lon?: number | null
	readonly h3Cell?: string | null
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

const LOGIT_CLAMP = 40
const MIN_CONSTRAINED_DECODE_GAP = -10
const COARSE_ADMIN_PLACETYPES: ReadonlySet<string> = new Set(["country", "macroregion", "region", "dependency"])

/**
 * Reports whether `placetype` is a street-level premise (`address_point` or `street`).
 *
 * @public
 */
export function isStreetPremisePlacetype(placetype: string | null | undefined): boolean {
	if (placetype == null) return false

	return STREET_PREMISE_PLACETYPES.has(placetype.trim().toLowerCase())
}

/**
 * Reports whether `placetype` is a premise-level target (`address_point`, `street`, or `venue`).
 *
 * @public
 */
export function isPremisePlacetype(placetype: string | null | undefined): boolean {
	if (placetype == null) return false

	return PREMISE_PLACETYPES.has(placetype.trim().toLowerCase())
}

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

	if (hasKana && kanaCount + hanCount >= latinCount) return "Japanese"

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

	if (!xs.length || xs.length !== ys.length) return clampUnit(rawProbability)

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

	return clampUnit(y0 + ((x - x0) / (x1 - x0)) * (y1 - y0))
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
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 &&
		schemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	) {
		throw new Error(
			`Unsupported learned ranker featureSchemaVersion ${String(schemaVersion)}; ` +
				`expected ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1}, ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2}, ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3}, ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4}, or ${LEARNED_RANKER_FEATURE_SCHEMA_VERSION}`
		)
	}

	const expectedFeatureNames: readonly string[] =
		schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1
			? LEARNED_RANKER_FEATURE_NAMES_V1
			: schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2
				? LEARNED_RANKER_FEATURE_NAMES_V2
				: schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3
					? LEARNED_RANKER_FEATURE_NAMES_V3
					: schemaVersion === LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4
						? LEARNED_RANKER_FEATURE_NAMES_V4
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

	const allowFix = doc["allowFix"]

	if (allowFix != null && typeof allowFix !== "boolean") {
		throw new Error(`Invalid learned ranker allowFix: ${String(allowFix)}`)
	}

	const fixEnabled = allowFix !== false
	const fixThreshold = doc["fixThreshold"]
	const confirmThreshold = doc["confirmThreshold"]

	if (fixEnabled) {
		if (typeof fixThreshold !== "number" || !Number.isFinite(fixThreshold) || fixThreshold < 0 || fixThreshold > 1) {
			throw new Error(`Invalid learned ranker fixThreshold: ${String(fixThreshold)}`)
		}
	} else if (
		fixThreshold != null &&
		(typeof fixThreshold !== "number" || !Number.isFinite(fixThreshold) || fixThreshold < 0 || fixThreshold > 1)
	) {
		throw new Error(`Invalid learned ranker fixThreshold: ${String(fixThreshold)}`)
	}

	const confirmUpperBound = typeof fixThreshold === "number" ? fixThreshold : 1

	if (
		typeof confirmThreshold !== "number" ||
		!Number.isFinite(confirmThreshold) ||
		confirmThreshold < 0 ||
		confirmThreshold > confirmUpperBound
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

/**
 * Extracts feature vectors for every candidate plus a trailing synthetic `no_match` row.
 *
 * Defaults to schema v5 (31 columns) and emits 21-, 23-, 25-, or 26-column vectors for v1–v4.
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

	return computeRankerFeatureMatrix({
		query,
		candidates,
		featureSchemaVersion,
		detectScript: detectRankerScript,
	})
}

/**
 * Evaluates serving invariants that refuse automatic `FIX` above `fixThreshold`.
 *
 * Shared by {@link rankCandidatesWithGBDT} and offline calibration.
 *
 * @public
 */
export function evaluateRankerFixEligibility(params: {
	readonly query: RankerQueryContext
	readonly winner: RankerCandidateInput | null | undefined
	readonly hasRunnerUp: boolean
	readonly calibratedMarginToSecond: number
	readonly minDistinguishabilityMargin: number
}): LearnedRankerDecisionReason | null {
	const { query, winner, hasRunnerUp, calibratedMarginToSecond, minDistinguishabilityMargin } = params

	if (
		winner == null ||
		!winner.id.trim() ||
		!winner.name.trim() ||
		(winner.baseScore == null && winner.embedCosine == null)
	) {
		return LearnedRankerDecisionReason.MissingRequiredEvidence
	}

	if (winner.isDisputedCoordinate === true) {
		return LearnedRankerDecisionReason.DisputedSourceCoordinates
	}

	if (query.hasUnresolvedPremise === true && !isPremisePlacetype(winner.placetype)) {
		return LearnedRankerDecisionReason.UnresolvedPremise
	}

	const queryCountry = query.countryScope?.trim().toUpperCase() || null
	const candCountry = winner.countryCode?.trim().toUpperCase() || null

	if (winner.outsideScope === true || (queryCountry != null && candCountry != null && candCountry !== queryCountry)) {
		return LearnedRankerDecisionReason.OutsideScope
	}

	if (hasRunnerUp && calibratedMarginToSecond < minDistinguishabilityMargin) {
		return LearnedRankerDecisionReason.LowDistinguishabilityMargin
	}

	return null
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

	const fixEnabled =
		artifact.allowFix !== false && artifact.fixThreshold != null && Number.isFinite(artifact.fixThreshold)

	let action: LearnedRankerAction
	let decisionReason: LearnedRankerDecisionReason

	if (noMatchLogit >= best.rawLogit) {
		action = LearnedRankerAction.Abstain
		decisionReason = LearnedRankerDecisionReason.NoMatchWon
	} else if (calibratedConfidence < artifact.confirmThreshold) {
		action = LearnedRankerAction.Abstain
		decisionReason = LearnedRankerDecisionReason.BelowConfirmThreshold
	} else if (!fixEnabled) {
		action = LearnedRankerAction.Confirm
		decisionReason = LearnedRankerDecisionReason.FixDisabled
	} else if (calibratedConfidence >= artifact.fixThreshold!) {
		const refusalReason = evaluateRankerFixEligibility({
			query,
			winner: candidates[best.index],
			hasRunnerUp: runnerUp != null,
			calibratedMarginToSecond,
			minDistinguishabilityMargin,
		})

		if (refusalReason != null) {
			action = LearnedRankerAction.Confirm
			decisionReason = refusalReason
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
