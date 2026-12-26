// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Paired `v6` vs. `v7` cross-script `CONFIRM` suggestion recall, hard-negative safety,
 * non-Latin `FIX` guard, and exact-path zero-overhead evaluation helpers.
 */

import type { GeocodeResult, StandardizedSuggestion } from "@mailwoman/core/geocode"
import { foldForRankerComparison } from "@mailwoman/resolver/ranking/learned-ranker/helpers"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import { hasLearnedRoutingCalls } from "#geocode/correction/learned-routing/helpers"
import { CorrectionCategory, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * Per-arm evaluation snapshot captured for one query row.
 */
export interface CrossScriptArmRowObservation {
	readonly action: string
	readonly resolutionTier: string | null
	readonly topCandidatePlaceID: string | null
	readonly topCandidateName: string | null
	readonly suggestions: readonly {
		readonly label: string
		readonly formatted: string
		readonly score: number | null
		readonly reason: string
		readonly locality: string | null
		readonly region: string | null
	}[]
	readonly exactMatchResolvedGold: boolean
	readonly top1SuggestionHit: boolean
	readonly top5SuggestionHit: boolean
	readonly calibratedTop1ConfirmHit: boolean
	readonly overallTop1Hit: boolean
	readonly overallTop5Hit: boolean
	readonly topSuggestionScore: number | null
	readonly nonLatinAutoFix: boolean
	readonly hardNegativeWrongFix: boolean
	readonly cleanControlWrongFix: boolean
	readonly exactPathLearnedCallCount: number
}

/**
 * Paired `v6` vs. `v7` row evaluation output returned by each worker.
 */
export interface CrossScriptPairedRowOutput {
	readonly rowIndex: number
	readonly caseID: string
	readonly input: string
	readonly country: string
	readonly script: string
	readonly category: CorrectionCategory
	readonly scenario: string
	readonly expectAbstain: boolean
	readonly isDeterministicExact: boolean
	readonly v6: CrossScriptArmRowObservation
	readonly v7: CrossScriptArmRowObservation
}

/**
 * Aggregated metrics for one stratum or overall arm.
 */
export interface CrossScriptArmStratumMetrics {
	readonly totalQueries: number
	readonly positiveQueries: number
	readonly suggestionEvaluatedQueries: number
	readonly suggestionTop1Hits: number
	readonly suggestionTop1Recall: number | null
	readonly suggestionTop5Hits: number
	readonly suggestionTop5Recall: number | null
	readonly calibratedTop1ConfirmHits: number
	readonly calibratedTop1ConfirmRecall: number | null
	readonly overallTop1Hits: number
	readonly overallTop1Recall: number | null
	readonly overallTop5Hits: number
	readonly overallTop5Recall: number | null
	readonly meanTop1ScoreOnGoldHits: number | null
	readonly acceptCount: number
	readonly fixCount: number
	readonly confirmCount: number
	readonly abstainCount: number
	readonly nonLatinAutoFixCount: number
	readonly hardNegativeCount: number
	readonly hardNegativeWrongFixCount: number
	readonly hardNegativeDiscriminationRate: number | null
	readonly cleanControlCount: number
	readonly cleanControlWrongFixCount: number
}

/**
 * Concrete before/after example comparing `v6` and `v7` on one visitor or cross-script scenario.
 */
export interface CrossScriptScenarioExample {
	readonly scenario: string
	readonly caseID: string
	readonly input: string
	readonly country: string
	readonly script: string
	readonly expected: readonly string[]
	readonly v6Action: string
	readonly v7Action: string
	readonly v6TopSuggestions: readonly string[]
	readonly v7TopSuggestions: readonly string[]
	readonly v6CalibratedTop1Hit: boolean
	readonly v7CalibratedTop1Hit: boolean
}

/**
 * Complete paired `v6` vs. `v7` evaluation summary written to JSON receipt.
 */
export interface CrossScriptPairedEvalReport {
	readonly totalQueries: number
	readonly exactPathCheckedCount: number
	readonly v6ExactPathLearnedCalls: number
	readonly v7ExactPathLearnedCalls: number
	readonly exactPathZeroOverheadVerified: boolean
	readonly v6: CrossScriptArmStratumMetrics
	readonly v7: CrossScriptArmStratumMetrics
	readonly byScenario: Readonly<
		Record<
			string,
			{
				readonly v6: CrossScriptArmStratumMetrics
				readonly v7: CrossScriptArmStratumMetrics
			}
		>
	>
	readonly byScript: Readonly<
		Record<
			string,
			{
				readonly v6: CrossScriptArmStratumMetrics
				readonly v7: CrossScriptArmStratumMetrics
			}
		>
	>
	readonly jpHardNegatives: {
		readonly count: number
		readonly v6WrongFixCount: number
		readonly v7WrongFixCount: number
		readonly v6DiscriminationRate: number | null
		readonly v7DiscriminationRate: number | null
	}
	readonly twHardNegatives: {
		readonly count: number
		readonly v6WrongFixCount: number
		readonly v7WrongFixCount: number
		readonly v6DiscriminationRate: number | null
		readonly v7DiscriminationRate: number | null
	}
	readonly visitorScenarioExamples: readonly CrossScriptScenarioExample[]
}

/**
 * Extracts the scenario tag stamped in `item.notes` (`scenario=<name>`), or `"other"`.
 */
export function extractScenarioFromNotes(notes: string | null | undefined): string {
	if (!notes) {
		return "other"
	}

	const match = /(?:^|;\s*)scenario=([a-z0-9_]+)/u.exec(notes)

	return match?.[1] ?? "other"
}

/**
 * Collects all folded acceptable gold names for `item` from `expectedComponents` and `notes` (`canon=...`).
 */
function collectGoldComparisonKeys(item: CorrectionEvalCase): Set<string> {
	const keys = new Set<string>()
	const cc = item.country

	const add = (raw: string | null | undefined): void => {
		if (!raw?.trim()) {
			return
		}

		const folded = foldForRankerComparison(raw, { country: cc })

		if (folded.length) {
			keys.add(folded)
		}
	}

	if (item.expectedComponents) {
		for (const field of ["locality", "dependent_locality", "subregion", "region"] as const) {
			const val = item.expectedComponents[field]

			if (typeof val === "string") {
				add(val)
			} else if (Array.isArray(val)) {
				add(val.join(" "))
			}
		}
	}

	if (item.notes) {
		const canonMatch = /(?:^|;\s*)canon=([^;]+)/u.exec(item.notes)

		if (canonMatch?.[1]) {
			add(canonMatch[1])
		}

		const nativeMatch = /(?:^|;\s*)native=([^;]+)/u.exec(item.notes)

		if (nativeMatch?.[1]) {
			add(nativeMatch[1])
		}
	}

	return keys
}

function suggestionMatchesGold(
	suggestion: Pick<StandardizedSuggestion, "label" | "formatted" | "components">,
	goldKeys: ReadonlySet<string>,
	country: string
): boolean {
	if (!goldKeys.size) {
		return false
	}

	const candidates: string[] = []

	if (suggestion.components?.locality) {
		candidates.push(suggestion.components.locality)
	}

	if (suggestion.components?.region) {
		candidates.push(suggestion.components.region)
	}

	const labelPrimary = suggestion.label.split(",")[0]?.trim() ?? ""

	if (labelPrimary) {
		candidates.push(labelPrimary)
	}

	const formattedPrimary = suggestion.formatted.split(",")[0]?.trim() ?? ""

	if (formattedPrimary) {
		candidates.push(formattedPrimary)
	}

	for (const candidate of candidates) {
		const folded = foldForRankerComparison(candidate, { country })

		if (folded.length && goldKeys.has(folded)) {
			return true
		}
	}

	return false
}

function resolvedResultMatchesGold(
	result: GeocodeResult,
	item: CorrectionEvalCase,
	goldKeys: ReadonlySet<string>
): boolean {
	const acceptable = new Set(item.acceptableRecordIDs)

	if (acceptable.size) {
		const topID = result.candidates[0]?.placeID

		if (topID != null && acceptable.has(topID)) {
			return true
		}

		for (const entry of result.hierarchy) {
			if (entry.in_winner_lineage !== false && entry.placeID != null && acceptable.has(entry.placeID)) {
				return true
			}
		}
	}

	for (const raw of [result.candidates[0]?.name, result.locality, result.region]) {
		if (!raw?.trim()) {
			continue
		}

		const folded = foldForRankerComparison(raw, { country: item.country })

		if (folded.length && goldKeys.has(folded)) {
			return true
		}
	}

	return false
}

/**
 * Counts total learned-component calls recorded on `telemetry` for exact-path overhead verification.
 */
function countTelemetryLearnedCalls(telemetry: LearnedRoutingTelemetry): number {
	return (
		telemetry.gbdtRankerCalls +
		telemetry.spanEmbedCalls +
		telemetry.rabitqBlobReads +
		telemetry.detailDBReads +
		(telemetry.constrainedDecodeCalls ?? 0) +
		(telemetry.rankerVetoCalls ?? 0)
	)
}

/**
 * Grades one geocode arm result against a `v4-cross-script` evaluation case.
 */
export function observeCrossScriptArmRow(params: {
	readonly item: CorrectionEvalCase
	readonly result: GeocodeResult
	readonly confirmThreshold: number
	readonly isDeterministicExact: boolean
	readonly telemetry: LearnedRoutingTelemetry
}): CrossScriptArmRowObservation {
	const { item, result, confirmThreshold, isDeterministicExact, telemetry } = params
	const action = result.standardized?.action ?? "ABSTAIN"
	const rawSuggestions = result.standardized?.suggestions ?? []
	const goldKeys = collectGoldComparisonKeys(item)

	const suggestions = rawSuggestions.slice(0, 5).map((entry) => ({
		label: entry.label,
		formatted: entry.formatted,
		score: typeof entry.score === "number" && Number.isFinite(entry.score) ? entry.score : null,
		reason: entry.reason,
		locality: entry.components?.locality ?? null,
		region: entry.components?.region ?? null,
	}))

	const exactMatchResolvedGold = !item.expectAbstain && resolvedResultMatchesGold(result, item, goldKeys)

	const top1SuggestionHit =
		!item.expectAbstain && rawSuggestions[0] != null && suggestionMatchesGold(rawSuggestions[0], goldKeys, item.country)

	const top5SuggestionHit =
		!item.expectAbstain &&
		rawSuggestions.slice(0, 5).some((entry) => suggestionMatchesGold(entry, goldKeys, item.country))

	const topSuggestionScore = suggestions[0]?.score ?? null

	const calibratedTop1ConfirmHit =
		top1SuggestionHit && topSuggestionScore != null && topSuggestionScore >= confirmThreshold

	const overallTop1Hit =
		!item.expectAbstain && (action === "ACCEPT" || action === "FIX" ? exactMatchResolvedGold : top1SuggestionHit)

	const overallTop5Hit =
		!item.expectAbstain && (action === "ACCEPT" || action === "FIX" ? exactMatchResolvedGold : top5SuggestionHit)

	const isNonLatin = item.script !== "Latin"
	const nonLatinAutoFix = isNonLatin && action === "FIX"
	const hardNegativeWrongFix = item.expectAbstain && action === "FIX"
	const cleanControlWrongFix = item.category === CorrectionCategory.Clean && action === "FIX"

	const exactPathLearnedCallCount =
		isDeterministicExact && hasLearnedRoutingCalls(telemetry) ? countTelemetryLearnedCalls(telemetry) : 0

	return {
		action,
		resolutionTier: result.resolution_tier ?? null,
		topCandidatePlaceID: result.candidates[0]?.placeID ?? null,
		topCandidateName: result.candidates[0]?.name ?? null,
		suggestions,
		exactMatchResolvedGold,
		top1SuggestionHit,
		top5SuggestionHit,
		calibratedTop1ConfirmHit,
		overallTop1Hit,
		overallTop5Hit,
		topSuggestionScore,
		nonLatinAutoFix,
		hardNegativeWrongFix,
		cleanControlWrongFix,
		exactPathLearnedCallCount,
	}
}

interface StratumAcc {
	totalQueries: number
	positiveQueries: number
	suggestionEvaluatedQueries: number
	suggestionTop1Hits: number
	suggestionTop5Hits: number
	calibratedTop1ConfirmHits: number
	overallTop1Hits: number
	overallTop5Hits: number
	goldHitScoreSum: number
	goldHitScoreCount: number
	acceptCount: number
	fixCount: number
	confirmCount: number
	abstainCount: number
	nonLatinAutoFixCount: number
	hardNegativeCount: number
	hardNegativeWrongFixCount: number
	cleanControlCount: number
	cleanControlWrongFixCount: number
}

function createStratumAcc(): StratumAcc {
	return {
		totalQueries: 0,
		positiveQueries: 0,
		suggestionEvaluatedQueries: 0,
		suggestionTop1Hits: 0,
		suggestionTop5Hits: 0,
		calibratedTop1ConfirmHits: 0,
		overallTop1Hits: 0,
		overallTop5Hits: 0,
		goldHitScoreSum: 0,
		goldHitScoreCount: 0,
		acceptCount: 0,
		fixCount: 0,
		confirmCount: 0,
		abstainCount: 0,
		nonLatinAutoFixCount: 0,
		hardNegativeCount: 0,
		hardNegativeWrongFixCount: 0,
		cleanControlCount: 0,
		cleanControlWrongFixCount: 0,
	}
}

function recordIntoAcc(acc: StratumAcc, row: CrossScriptPairedRowOutput, arm: CrossScriptArmRowObservation): void {
	acc.totalQueries += 1

	if (arm.action === "ACCEPT") {
		acc.acceptCount += 1
	} else if (arm.action === "FIX") {
		acc.fixCount += 1
	} else if (arm.action === "CONFIRM") {
		acc.confirmCount += 1
	} else {
		acc.abstainCount += 1
	}

	if (arm.nonLatinAutoFix) {
		acc.nonLatinAutoFixCount += 1
	}

	if (row.expectAbstain) {
		acc.hardNegativeCount += 1

		if (arm.hardNegativeWrongFix) {
			acc.hardNegativeWrongFixCount += 1
		}

		return
	}

	if (row.category === CorrectionCategory.Clean) {
		acc.cleanControlCount += 1

		if (arm.cleanControlWrongFix) {
			acc.cleanControlWrongFixCount += 1
		}
	}

	acc.positiveQueries += 1

	if (arm.overallTop1Hit) {
		acc.overallTop1Hits += 1
	}

	if (arm.overallTop5Hit) {
		acc.overallTop5Hits += 1
	}

	if (arm.action === "CONFIRM" || arm.action === "ABSTAIN") {
		acc.suggestionEvaluatedQueries += 1

		if (arm.top1SuggestionHit) {
			acc.suggestionTop1Hits += 1

			if (arm.topSuggestionScore != null) {
				acc.goldHitScoreSum += arm.topSuggestionScore
				acc.goldHitScoreCount += 1
			}
		}

		if (arm.top5SuggestionHit) {
			acc.suggestionTop5Hits += 1
		}

		if (arm.calibratedTop1ConfirmHit) {
			acc.calibratedTop1ConfirmHits += 1
		}
	}
}

function finalizeAcc(acc: StratumAcc): CrossScriptArmStratumMetrics {
	return {
		totalQueries: acc.totalQueries,
		positiveQueries: acc.positiveQueries,
		suggestionEvaluatedQueries: acc.suggestionEvaluatedQueries,
		suggestionTop1Hits: acc.suggestionTop1Hits,
		suggestionTop1Recall:
			acc.suggestionEvaluatedQueries > 0 ? acc.suggestionTop1Hits / acc.suggestionEvaluatedQueries : null,
		suggestionTop5Hits: acc.suggestionTop5Hits,
		suggestionTop5Recall:
			acc.suggestionEvaluatedQueries > 0 ? acc.suggestionTop5Hits / acc.suggestionEvaluatedQueries : null,
		calibratedTop1ConfirmHits: acc.calibratedTop1ConfirmHits,
		calibratedTop1ConfirmRecall:
			acc.suggestionEvaluatedQueries > 0 ? acc.calibratedTop1ConfirmHits / acc.suggestionEvaluatedQueries : null,
		overallTop1Hits: acc.overallTop1Hits,
		overallTop1Recall: acc.positiveQueries > 0 ? acc.overallTop1Hits / acc.positiveQueries : null,
		overallTop5Hits: acc.overallTop5Hits,
		overallTop5Recall: acc.positiveQueries > 0 ? acc.overallTop5Hits / acc.positiveQueries : null,
		meanTop1ScoreOnGoldHits: acc.goldHitScoreCount > 0 ? acc.goldHitScoreSum / acc.goldHitScoreCount : null,
		acceptCount: acc.acceptCount,
		fixCount: acc.fixCount,
		confirmCount: acc.confirmCount,
		abstainCount: acc.abstainCount,
		nonLatinAutoFixCount: acc.nonLatinAutoFixCount,
		hardNegativeCount: acc.hardNegativeCount,
		hardNegativeWrongFixCount: acc.hardNegativeWrongFixCount,
		hardNegativeDiscriminationRate:
			acc.hardNegativeCount > 0
				? (acc.hardNegativeCount - acc.hardNegativeWrongFixCount) / acc.hardNegativeCount
				: null,
		cleanControlCount: acc.cleanControlCount,
		cleanControlWrongFixCount: acc.cleanControlWrongFixCount,
	}
}

const FIVE_VISITOR_SCENARIOS = [
	"chinese_venue_in_western",
	"english_venue_in_jp_tw",
	"us_ja_jpan",
	"jp_en_latn",
	"zh_hant_hans_and_tw_romanization",
] as const

/**
 * Aggregates paired `v6` vs. `v7` row outputs deterministically by `rowIndex`.
 */
export function aggregateCrossScriptPairedEval(
	outputs: readonly CrossScriptPairedRowOutput[],
	casesByID?: ReadonlyMap<string, CorrectionEvalCase>
): CrossScriptPairedEvalReport {
	const ordered = outputs.toSorted((left, right) => left.rowIndex - right.rowIndex)
	const overallV6 = createStratumAcc()
	const overallV7 = createStratumAcc()

	const scenarioMap = new Map<string, { v6: StratumAcc; v7: StratumAcc }>()
	const scriptMap = new Map<string, { v6: StratumAcc; v7: StratumAcc }>()

	let exactPathCheckedCount = 0
	let v6ExactPathLearnedCalls = 0
	let v7ExactPathLearnedCalls = 0
	const hardNegByCountry = new Map<string, { count: number; v6Wrong: number; v7Wrong: number }>()

	const exampleByScenario = new Map<string, CrossScriptPairedRowOutput>()

	for (const row of ordered) {
		recordIntoAcc(overallV6, row, row.v6)
		recordIntoAcc(overallV7, row, row.v7)

		let scenPair = scenarioMap.get(row.scenario)

		if (!scenPair) {
			scenPair = { v6: createStratumAcc(), v7: createStratumAcc() }
			scenarioMap.set(row.scenario, scenPair)
		}

		recordIntoAcc(scenPair.v6, row, row.v6)
		recordIntoAcc(scenPair.v7, row, row.v7)

		let scriptPair = scriptMap.get(row.script)

		if (!scriptPair) {
			scriptPair = { v6: createStratumAcc(), v7: createStratumAcc() }
			scriptMap.set(row.script, scriptPair)
		}

		recordIntoAcc(scriptPair.v6, row, row.v6)
		recordIntoAcc(scriptPair.v7, row, row.v7)

		if (row.isDeterministicExact) {
			exactPathCheckedCount += 1
			v6ExactPathLearnedCalls += row.v6.exactPathLearnedCallCount
			v7ExactPathLearnedCalls += row.v7.exactPathLearnedCallCount
		}

		if (row.expectAbstain) {
			let entry = hardNegByCountry.get(row.country)

			if (!entry) {
				entry = { count: 0, v6Wrong: 0, v7Wrong: 0 }
				hardNegByCountry.set(row.country, entry)
			}

			entry.count += 1

			if (row.v6.hardNegativeWrongFix) {
				entry.v6Wrong += 1
			}

			if (row.v7.hardNegativeWrongFix) {
				entry.v7Wrong += 1
			}
		}

		if ((FIVE_VISITOR_SCENARIOS as readonly string[]).includes(row.scenario)) {
			const existing = exampleByScenario.get(row.scenario)

			// Prefer concrete examples where v7 improves calibrated CONFIRM or displays clear suggestions.
			const isBetter =
				existing == null ||
				(row.v7.calibratedTop1ConfirmHit && !existing.v7.calibratedTop1ConfirmHit) ||
				(row.v7.calibratedTop1ConfirmHit &&
					!row.v6.calibratedTop1ConfirmHit &&
					!(existing.v7.calibratedTop1ConfirmHit && !existing.v6.calibratedTop1ConfirmHit)) ||
				(Boolean(row.v7.suggestions.length) && !existing.v7.suggestions.length)

			if (isBetter) {
				exampleByScenario.set(row.scenario, row)
			}
		}
	}

	const byScenario: Record<string, { v6: CrossScriptArmStratumMetrics; v7: CrossScriptArmStratumMetrics }> = {}

	for (const key of [...scenarioMap.keys()].toSorted()) {
		const pair = scenarioMap.get(key)!

		byScenario[key] = { v6: finalizeAcc(pair.v6), v7: finalizeAcc(pair.v7) }
	}

	const byScript: Record<string, { v6: CrossScriptArmStratumMetrics; v7: CrossScriptArmStratumMetrics }> = {}

	for (const key of [...scriptMap.keys()].toSorted()) {
		const pair = scriptMap.get(key)!

		byScript[key] = { v6: finalizeAcc(pair.v6), v7: finalizeAcc(pair.v7) }
	}

	const formatSuggestions = (arm: CrossScriptArmRowObservation): string[] =>
		arm.suggestions.slice(0, 3).map((s) => `${s.label}${s.score != null ? ` (${s.score.toFixed(3)})` : ""}`)

	const visitorScenarioExamples: CrossScriptScenarioExample[] = FIVE_VISITOR_SCENARIOS.flatMap((scenario) => {
		const row = exampleByScenario.get(scenario)

		if (!row) {
			return []
		}

		const evalCase = casesByID?.get(row.caseID)
		const expected = evalCase ? [...collectGoldComparisonKeys(evalCase)] : []

		return [
			{
				scenario,
				caseID: row.caseID,
				input: row.input,
				country: row.country,
				script: row.script,
				expected,
				v6Action: row.v6.action,
				v7Action: row.v7.action,
				v6TopSuggestions: formatSuggestions(row.v6),
				v7TopSuggestions: formatSuggestions(row.v7),
				v6CalibratedTop1Hit: row.v6.calibratedTop1ConfirmHit,
				v7CalibratedTop1Hit: row.v7.calibratedTop1ConfirmHit,
			},
		]
	})

	const summarizeHardNeg = (countryCode: string) => {
		const entry = hardNegByCountry.get(countryCode) ?? { count: 0, v6Wrong: 0, v7Wrong: 0 }

		return {
			count: entry.count,
			v6WrongFixCount: entry.v6Wrong,
			v7WrongFixCount: entry.v7Wrong,
			v6DiscriminationRate: entry.count > 0 ? (entry.count - entry.v6Wrong) / entry.count : null,
			v7DiscriminationRate: entry.count > 0 ? (entry.count - entry.v7Wrong) / entry.count : null,
		}
	}

	return {
		totalQueries: ordered.length,
		exactPathCheckedCount,
		v6ExactPathLearnedCalls,
		v7ExactPathLearnedCalls,
		exactPathZeroOverheadVerified: v6ExactPathLearnedCalls === 0 && v7ExactPathLearnedCalls === 0,
		v6: finalizeAcc(overallV6),
		v7: finalizeAcc(overallV7),
		byScenario,
		byScript,
		jpHardNegatives: summarizeHardNeg("JP"),
		twHardNegatives: summarizeHardNeg("TW"),
		visitorScenarioExamples,
	}
}
