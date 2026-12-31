// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal scalar, folding, feature, and script helpers for the calibrated GBDT candidate ranker.
 */

import { countriesOfScript, hasCountry } from "@mailwoman/codex/country/sets"
import {
	decomposeHangulJamo,
	expandSaintAbbreviation,
	foldArabicPersian,
	foldHanVariants,
	foldJapaneseVariants,
	foldLatinNonNFKD,
	scriptAwareNormalizedEditDistance,
} from "@mailwoman/codex/names/script-folds"
import { isEligibleSkeleton, placeSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import { keyboardLayoutForLocale, weightedEditSimilarity } from "@mailwoman/match/weighted-edit"

import type {
	LearnedRankerFeatureSchemaVersion,
	RankerCandidateInput,
	RankerQueryContext,
} from "#ranking/learned-ranker"

const EMBED_COSINE_ROUND_SCALE = 1000
const MAX_NORMALIZED_CANDIDATES = 20
const MAX_SAME_POSTCODE_COUNT = 10
const MAX_POPULATION_LOG10 = 8
const MIN_CONSTRAINED_DECODE_GAP = -10
const FEATURE_SCHEMA_V1 = 1
const FEATURE_SCHEMA_V2 = 2
const FEATURE_SCHEMA_V3 = 3
const FEATURE_SCHEMA_V4 = 4
const CROSS_SCRIPT_EXONYM_EMBED_THRESHOLD = 0.72

const COARSE_ADMIN_PLACETYPES: ReadonlySet<string> = new Set(["country", "macroregion", "region", "dependency"])

const ADMIN_LEVEL_FAMILIES: Readonly<Record<string, string>> = {
	address_point: "premise",
	street: "premise",
	venue: "venue",
	poi: "venue",
	landmark: "venue",
	building: "venue",
	building_name: "venue",
	postalcode: "postcode",
	postcode: "postcode",
	locality: "locality",
	localadmin: "locality",
	borough: "locality",
	town: "locality",
	city: "locality",
	municipality: "locality",
	neighbourhood: "dependent_locality",
	neighborhood: "dependent_locality",
	microhood: "dependent_locality",
	macrohood: "dependent_locality",
	dependent_locality: "dependent_locality",
	suburb: "dependent_locality",
	district: "dependent_locality",
	county: "subregion",
	macrocounty: "subregion",
	subregion: "subregion",
	region: "region",
	macroregion: "region",
	state: "region",
	province: "region",
	prefecture: "region",
	country: "country",
	dependency: "country",
}

const JAPANESE_SCRIPT_COUNTRIES = countriesOfScript("Hira")
const JAPANESE_KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Unicode script detection regex table shared by `detectRankerScript`.
 */
export const RANKER_SCRIPT_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
	["Latin", /\p{Script=Latin}/u],
	["Cyrillic", /\p{Script=Cyrillic}/u],
	["Arabic", /\p{Script=Arabic}/u],
	["Han", /\p{Script=Han}/u],
	["Hiragana", /\p{Script=Hiragana}/u],
	["Katakana", /\p{Script=Katakana}/u],
	["Hangul", /\p{Script=Hangul}/u],
	["Devanagari", /\p{Script=Devanagari}/u],
	["Bengali", /\p{Script=Bengali}/u],
	["Tamil", /\p{Script=Tamil}/u],
	["Telugu", /\p{Script=Telugu}/u],
	["Gujarati", /\p{Script=Gujarati}/u],
	["Kannada", /\p{Script=Kannada}/u],
	["Malayalam", /\p{Script=Malayalam}/u],
	["Gurmukhi", /\p{Script=Gurmukhi}/u],
	["Greek", /\p{Script=Greek}/u],
	["Hebrew", /\p{Script=Hebrew}/u],
	["Thai", /\p{Script=Thai}/u],
	["Armenian", /\p{Script=Armenian}/u],
	["Georgian", /\p{Script=Georgian}/u],
]

/**
 * Clamps a finite embedding cosine into `[-1, 1]` and rounds it to `1e-3`.
 *
 * Removes `int8` quantization overshoot (`1.0002..1.0007`) so trees cannot split on noise above `1.0`.
 */
function normalizeEmbedCosine(raw: number | null | undefined): number | null {
	if (typeof raw !== "number" || !Number.isFinite(raw)) return null

	const clamped = Math.max(-1, Math.min(1, raw))

	return Math.round(clamped * EMBED_COSINE_ROUND_SCALE) / EMBED_COSINE_ROUND_SCALE
}

/**
 * Rounds an embedding cosine delta to `1e-3`.
 */
function roundEmbedDelta(delta: number): number {
	return Math.round(delta * EMBED_COSINE_ROUND_SCALE) / EMBED_COSINE_ROUND_SCALE
}

/**
 * Folds a candidate or query span for deterministic similarity comparison across scripts.
 *
 * Routes Japanese inputs (countries in `countriesOfScript("Hira")`, Japanese/kana script labels,
 * or text containing kana) through {@link foldJapaneseVariants}, other Han inputs through
 * {@link foldHanVariants}, and Korean Hangul through {@link decomposeHangulJamo}.
 */
export function foldForRankerComparison(
	text: string,
	options?: { readonly country?: string | null; readonly script?: string | null }
): string {
	const expanded = expandSaintAbbreviation(text.normalize("NFKC"))
	const country = options?.country?.trim().toUpperCase() || null
	const script = options?.script?.trim() ?? ""

	const useJapaneseFold =
		hasCountry(JAPANESE_SCRIPT_COUNTRIES, country) ||
		script === "Japanese" ||
		script === "Hiragana" ||
		script === "Katakana" ||
		JAPANESE_KANA_RE.test(expanded)

	const baseFolded = foldArabicPersian(foldLatinNonNFKD(expanded))
	const scriptFolded = useJapaneseFold ? foldJapaneseVariants(baseFolded) : foldHanVariants(baseFolded)

	return decomposeHangulJamo(scriptFolded)
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Normalizes a postcode string for exact equality and same-postcode counts.
 */
function rankerPostcodeKey(raw: string | null | undefined): string | null {
	if (raw == null) return null

	const cleaned = raw
		.trim()
		.toUpperCase()
		.replaceAll(/[\s-]+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Maps a nullable boolean agreement flag into `1`, `-1`, or `0`.
 */
function agreementToNumber(value: boolean | null | undefined): number {
	if (value === true) return 1

	if (value === false) return -1

	return 0
}

/**
 * Normalizes text for raw equality checks before script-specific orthographic folding.
 */
function normalizeRawForVariantComparison(text: string): string {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Computes multiset character-bigram Dice similarity in `[0, 1]` over space-stripped strings.
 */
function characterBigramDice(left: string, right: string): number {
	const a = left.replaceAll(/\s+/gu, "")
	const b = right.replaceAll(/\s+/gu, "")

	if (!a.length || !b.length) return 0

	if (a === b) return 1

	const charsA = Array.from(a)
	const charsB = Array.from(b)

	if (charsA.length < 2 || charsB.length < 2) {
		return charsA[0] === charsB[0] ? 1 : 0
	}

	const countsA = new Map<string, number>()

	for (let i = 0; i < charsA.length - 1; i++) {
		const bg = `${charsA[i]}${charsA[i + 1]}`

		countsA.set(bg, (countsA.get(bg) ?? 0) + 1)
	}

	let overlap = 0

	for (let i = 0; i < charsB.length - 1; i++) {
		const bg = `${charsB[i]}${charsB[i + 1]}`
		const remaining = countsA.get(bg) ?? 0

		if (remaining > 0) {
			overlap += 1
			countsA.set(bg, remaining - 1)
		}
	}

	return clampUnit((2 * overlap) / (charsA.length - 1 + (charsB.length - 1)))
}

/**
 * Computes script-aware normalized edit similarity in `[0, 1]`.
 *
 * Uses NFD Jamo distance for Hangul, blends codepoint edit similarity with character-bigram
 * Dice for Latin cross-variant toponyms, and uses folded codepoint edit similarity otherwise.
 */
function computeScriptNormalizedEditRatio(
	foldedQuery: string,
	foldedCand: string,
	queryScript: string,
	candScript: string
): number {
	if (!foldedQuery.length || !foldedCand.length) return 0

	if (foldedQuery === foldedCand) return 1

	const editSim = clampUnit(1 - scriptAwareNormalizedEditDistance(foldedQuery, foldedCand))

	if (queryScript === "Latin" && candScript === "Latin") {
		return clampUnit(0.5 * editSim + 0.5 * characterBigramDice(foldedQuery, foldedCand))
	}

	return editSim
}

function adminLevelFamily(placetype: string | null | undefined): string | null {
	if (placetype == null) return null

	const normalized = placetype.trim().toLowerCase()

	return normalized.length ? (ADMIN_LEVEL_FAMILIES[normalized] ?? normalized) : null
}

/**
 * Clamps a numeric probability value into `[0, 1]`.
 */
export function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 0

	if (value < 0) return 0

	if (value > 1) return 1

	return value
}

/**
 * Finds the maximum element in `values` excluding `skipIndex`.
 */
function bestOtherValue(values: readonly number[], skipIndex: number): number {
	let best = Number.NEGATIVE_INFINITY

	for (let j = 0; j < values.length; j++) {
		if (j !== skipIndex && values[j]! > best) {
			best = values[j]!
		}
	}

	return best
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
	readonly rawNormQuery: string
	readonly queryScript: string
	readonly queryCountry: string | null
	readonly queryPostcode: string | null
	readonly layout: ReturnType<typeof keyboardLayoutForLocale>
	readonly querySkel: string
	readonly querySkelEligible: boolean
	readonly stats: ListFeatureStats
	readonly embedValues: readonly number[]
	readonly candidates: readonly RankerCandidateInput[]
	readonly candCountries: readonly (string | null)[]
	readonly candScripts: readonly string[]
	readonly candFolded: readonly string[]
	readonly candRawNorm: readonly string[]
	readonly candExactMatches: readonly number[]
	readonly candAdminFamilies: readonly (string | null)[]
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
	readonly detectScript: (text: string) => string
}

function createCandidateRowContext(params: {
	readonly query: RankerQueryContext
	readonly candidates: readonly RankerCandidateInput[]
	readonly stats: ListFeatureStats
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
	readonly detectScript: (text: string) => string
}): CandidateRowContext {
	const { query, candidates, stats, featureSchemaVersion, detectScript } = params
	const queryScript = query.script?.trim() || detectScript(query.text)
	const queryCountry = query.countryScope?.trim().toUpperCase() || null
	const foldedQuery = foldForRankerComparison(query.text, { country: queryCountry, script: queryScript })
	const rawNormQuery = normalizeRawForVariantComparison(query.text)
	const queryPostcode = rankerPostcodeKey(query.postcode)
	const layout = keyboardLayoutForLocale(query.locale ?? queryCountry ?? undefined)

	const querySkel = query.isStreet
		? streetSkeleton(query.text, query.locale ?? queryCountry ?? undefined)
		: placeSkeleton(query.text)

	const embedValues = candidates.map((cand) => normalizeEmbedCosine(cand.embedCosine) ?? 0)
	const candCountries = candidates.map((cand) => cand.countryCode?.trim().toUpperCase() || null)
	const candScripts = candidates.map((cand) => detectScript(cand.name))

	const candFolded = candidates.map((cand, idx) =>
		foldForRankerComparison(cand.name, {
			country: candCountries[idx] ?? queryCountry,
			script: candScripts[idx],
		})
	)

	const candRawNorm = candidates.map((cand) => normalizeRawForVariantComparison(cand.name))

	const candExactMatches = candidates.map((cand, idx) =>
		cand.exactMatch === true || (foldedQuery.length && foldedQuery === candFolded[idx]) ? 1 : 0
	)

	const candAdminFamilies = candidates.map((cand) => adminLevelFamily(cand.placetype))

	return {
		query,
		foldedQuery,
		rawNormQuery,
		queryScript,
		queryCountry,
		queryPostcode,
		layout,
		querySkel,
		querySkelEligible: isEligibleSkeleton(querySkel),
		stats,
		embedValues,
		candidates,
		candCountries,
		candScripts,
		candFolded,
		candRawNorm,
		candExactMatches,
		candAdminFamilies,
		featureSchemaVersion,
		detectScript,
	}
}

function hasDistinctExactMatchInCandidateSet(
	cand: RankerCandidateInput,
	index: number,
	ctx: CandidateRowContext
): boolean {
	const candFamily = ctx.candAdminFamilies[index]

	for (let j = 0; j < ctx.candidates.length; j++) {
		if (j === index) continue

		const other = ctx.candidates[j]!

		if (other.id === cand.id || other.outsideScope === true) continue

		if (ctx.candExactMatches[j] !== 1) continue

		const otherCountry = ctx.candCountries[j]

		if (ctx.queryCountry != null && otherCountry != null && otherCountry !== ctx.queryCountry) {
			continue
		}

		const otherFamily = ctx.candAdminFamilies[j]

		if (candFamily != null && otherFamily != null && candFamily !== otherFamily) {
			continue
		}

		return true
	}

	return false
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

	const candCountry = ctx.candCountries[index]!
	const scopeMatch = ctx.queryCountry != null && candCountry != null ? (candCountry === ctx.queryCountry ? 1 : -1) : 0
	const candScript = ctx.candScripts[index]!

	const scriptMatch =
		ctx.queryScript === "Numeric" || candScript === "Numeric" ? 0 : ctx.queryScript === candScript ? 1 : -1

	const foldedCand = ctx.candFolded[index]!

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
	const exactNameMatch = ctx.candExactMatches[index]!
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
		cand.isCoarseAdmin != null
			? cand.isCoarseAdmin
				? 1
				: 0
			: cand.placetype != null && COARSE_ADMIN_PLACETYPES.has(cand.placetype.trim().toLowerCase())
				? 1
				: 0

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

	if (ctx.featureSchemaVersion === FEATURE_SCHEMA_V1) return v1Row

	const v2Row = [...v1Row, hasUnresolvedPremise, isCoarseAdmin]

	if (ctx.featureSchemaVersion === FEATURE_SCHEMA_V2) return v2Row

	const hasFiniteGap = typeof cand.constrainedDecodeGap === "number" && Number.isFinite(cand.constrainedDecodeGap)

	const hasConstrainedSignal =
		cand.hasConstrainedDecodeSignal === true || (cand.hasConstrainedDecodeSignal == null && hasFiniteGap)

	const clampedGap =
		hasConstrainedSignal && hasFiniteGap
			? Math.max(MIN_CONSTRAINED_DECODE_GAP, Math.min(0, cand.constrainedDecodeGap!))
			: 0

	const constrainedDecodeGap = clampedGap === 0 ? 0 : clampedGap
	const v3Row = [...v2Row, constrainedDecodeGap, hasConstrainedSignal ? 1 : 0]

	if (ctx.featureSchemaVersion === FEATURE_SCHEMA_V3) return v3Row

	const isDisputedCoordinate = cand.isDisputedCoordinate === true ? 1 : 0
	const v4Row = [...v3Row, isDisputedCoordinate]

	if (ctx.featureSchemaVersion === FEATURE_SCHEMA_V4) return v4Row

	const isCrossScript = scriptMatch === -1

	const isCrossScriptExonymMatch =
		cand.isCrossScriptExonymMatch != null
			? cand.isCrossScriptExonymMatch
				? 1
				: 0
			: isCrossScript &&
				  (matchedAlias === 1 || (stats.hasEmbedSignal && embedCosine >= CROSS_SCRIPT_EXONYM_EMBED_THRESHOLD))
				? 1
				: 0

	const isOrthographicVariantFoldMatch =
		cand.isOrthographicVariantFoldMatch != null
			? cand.isOrthographicVariantFoldMatch
				? 1
				: 0
			: ctx.foldedQuery.length && ctx.foldedQuery === foldedCand && ctx.rawNormQuery !== ctx.candRawNorm[index]
				? 1
				: 0

	const isCrossScriptTransliteration =
		cand.isCrossScriptTransliteration != null
			? cand.isCrossScriptTransliteration
				? 1
				: 0
			: isCrossScript && stats.hasEmbedSignal && embedCosine > 0
				? 1
				: 0

	const scriptNormalizedEditRatio = computeScriptNormalizedEditRatio(
		ctx.foldedQuery,
		foldedCand,
		ctx.queryScript,
		candScript
	)

	const inputIsValidInGazetteer =
		cand.inputIsValidInGazetteer != null
			? cand.inputIsValidInGazetteer
				? 1
				: 0
			: exactNameMatch === 1
				? 0
				: ctx.query.inputIsValidInGazetteer === true || hasDistinctExactMatchInCandidateSet(cand, index, ctx)
					? 1
					: 0

	return [
		...v4Row,
		isCrossScriptExonymMatch,
		isOrthographicVariantFoldMatch,
		isCrossScriptTransliteration,
		scriptNormalizedEditRatio,
		inputIsValidInGazetteer,
	]
}

function buildNoMatchFeatureRow(params: {
	readonly query: RankerQueryContext
	readonly candidateFeatures: readonly (readonly number[])[]
	readonly stats: ListFeatureStats
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
}): number[] {
	const { query, candidateFeatures, stats, featureSchemaVersion } = params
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

	if (featureSchemaVersion === FEATURE_SCHEMA_V1) return noMatchBase

	const unresolvedFlag = query.hasUnresolvedPremise === true ? 1 : 0
	const topCoarse = topRow?.[22] ?? 0

	if (featureSchemaVersion === FEATURE_SCHEMA_V2) return [...noMatchBase, unresolvedFlag, topCoarse]

	if (featureSchemaVersion === FEATURE_SCHEMA_V3) return [...noMatchBase, unresolvedFlag, topCoarse, 0, 0]

	const v4NoMatch = [...noMatchBase, unresolvedFlag, topCoarse, 0, 0, 0]

	if (featureSchemaVersion === FEATURE_SCHEMA_V4) return v4NoMatch

	let maxCrossScriptExonym = 0
	let maxOrthoVariantFold = 0
	let maxCrossScriptTranslit = 0
	let maxScriptNormEditRatio = 0
	let maxInputValidInGazetteer = 0

	for (const row of candidateFeatures) {
		maxCrossScriptExonym = Math.max(maxCrossScriptExonym, row[26] ?? 0)
		maxOrthoVariantFold = Math.max(maxOrthoVariantFold, row[27] ?? 0)
		maxCrossScriptTranslit = Math.max(maxCrossScriptTranslit, row[28] ?? 0)
		maxScriptNormEditRatio = Math.max(maxScriptNormEditRatio, row[29] ?? 0)
		maxInputValidInGazetteer = Math.max(maxInputValidInGazetteer, row[30] ?? 0)
	}

	return [
		...v4NoMatch,
		maxCrossScriptExonym,
		maxOrthoVariantFold,
		maxCrossScriptTranslit,
		maxScriptNormEditRatio,
		maxInputValidInGazetteer,
	]
}

/**
 * Computes candidate feature rows and the trailing synthetic `no_match` row for one query.
 */
export function computeRankerFeatureMatrix(params: {
	readonly query: RankerQueryContext
	readonly candidates: readonly RankerCandidateInput[]
	readonly featureSchemaVersion: LearnedRankerFeatureSchemaVersion
	readonly detectScript: (text: string) => string
}): { readonly candidateFeatures: number[][]; readonly noMatchFeatures: number[] } {
	const { query, candidates, featureSchemaVersion, detectScript } = params
	const stats = summarizeCandidateListStats(candidates)
	const ctx = createCandidateRowContext({ query, candidates, stats, featureSchemaVersion, detectScript })
	const candidateFeatures = candidates.map((cand, index) => buildCandidateFeatureRow(cand, index, ctx))
	const noMatchFeatures = buildNoMatchFeatureRow({ query, candidateFeatures, stats, featureSchemaVersion })

	return { candidateFeatures, noMatchFeatures }
}
