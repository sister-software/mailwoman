// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { describe, expect, it } from "vitest"

import { createLearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import { extractGeocodeResult } from "#geocode/result"
import {
	aggregateCrossScriptPairedEval,
	extractScenarioFromNotes,
	observeCrossScriptArmRow,
} from "#tools/eval-harness/correction/cross-script-eval"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeEvalCase(overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase {
	return {
		caseID: "case:us-ja:1",
		source: "wof-cross-script-noisy",
		input: "ニュヨーク, US",
		country: "US",
		script: "Japanese",
		category: CorrectionCategory.Transliterated,
		entityGroupID: "wof:85977539",
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: ["wof:85977539"],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: { locality: "New York" },
		addressKey: "place:us||new york|",
		atlas_searchable: AtlasSearchableStatus.Searchable,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unseen,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: "scenario=us_ja_jpan; canon=New York",
		...overrides,
	}
}

function makeGeocodeResultWithSuggestions(
	input: string,
	action: "ACCEPT" | "CONFIRM" | "FIX" | "ABSTAIN",
	suggestions: Array<{ label: string; score: number; locality?: string }>
): GeocodeResult {
	const base = extractGeocodeResult(input, { raw: input, roots: [] })

	return {
		...base,
		countryCode: "US",
		resolution_tier: "admin",
		candidates: [],
		standardized: {
			action,
			basis: "admin",
			components: { locality: input },
			formatted: input,
			single_line: input,
			lines: [input],
			standard: "national",
			field_provenance: { locality: "input" },
			componentMatchGrades: { locality: "unmatched" },
			corrections: [],
			formatting_changes: [],
			issues: [],
			source_text_disagreement: false,
			record_source: null,
			suggestions: suggestions.map((s) => ({
				label: s.label,
				formatted: s.label,
				components: { locality: s.locality ?? s.label.split(",")[0]!.trim(), country: "US" },
				score: s.score,
				marginToTop: 0,
				basis: "admin",
				reason: "below_fix_threshold",
				source: "whosonfirst",
			})),
		},
	}
}

describe("correction/cross-script-eval", () => {
	it("measures calibrated CONFIRM recall, non-Latin FIX guards, JP/TW hard negatives, and exact-path zero overhead", () => {
		const usJaCase = makeEvalCase({})

		const jpHNCase = makeEvalCase({
			caseID: "hn:jp:1",
			input: "沖縄県石垣市字崎枝99999番地",
			country: "JP",
			script: "Han",
			category: CorrectionCategory.AbsentFromRegister,
			expectAbstain: true,
			acceptableRecordIDs: [],
			expectedComponents: { locality: "沖縄県石垣市", street: "字崎枝", house_number: "99999" },
			notes: "scenario=jp_native_hard_negative",
		})

		const twHNCase = makeEvalCase({
			caseID: "hn:tw:1",
			input: "高雄市旗津區旗下巷99999號",
			country: "TW",
			script: "Han",
			category: CorrectionCategory.AbsentFromRegister,
			expectAbstain: true,
			acceptableRecordIDs: [],
			expectedComponents: { locality: "高雄市旗津區", street: "旗下巷", house_number: "99999" },
			notes: "scenario=tw_native_hard_negative",
		})

		expect(extractScenarioFromNotes(usJaCase.notes)).toBe("us_ja_jpan")

		const v6Row = observeCrossScriptArmRow({
			item: usJaCase,
			result: makeGeocodeResultWithSuggestions(usJaCase.input, "CONFIRM", [{ label: "New York, US", score: 0 }]),
			confirmThreshold: 0.45,
			isDeterministicExact: false,
			telemetry: createLearnedRoutingTelemetry(),
		})

		const v7Row = observeCrossScriptArmRow({
			item: usJaCase,
			result: makeGeocodeResultWithSuggestions(usJaCase.input, "CONFIRM", [{ label: "New York, US", score: 0.86 }]),
			confirmThreshold: 0.45,
			isDeterministicExact: false,
			telemetry: createLearnedRoutingTelemetry(),
		})

		expect(v6Row.top1SuggestionHit).toBe(true)
		expect(v6Row.calibratedTop1ConfirmHit).toBe(false)
		expect(v7Row.calibratedTop1ConfirmHit).toBe(true)
		expect(v7Row.nonLatinAutoFix).toBe(false)

		const jpAbstain = observeCrossScriptArmRow({
			item: jpHNCase,
			result: makeGeocodeResultWithSuggestions(jpHNCase.input, "ABSTAIN", []),
			confirmThreshold: 0.45,
			isDeterministicExact: false,
			telemetry: createLearnedRoutingTelemetry(),
		})

		const twAbstain = observeCrossScriptArmRow({
			item: twHNCase,
			result: makeGeocodeResultWithSuggestions(twHNCase.input, "CONFIRM", []),
			confirmThreshold: 0.45,
			isDeterministicExact: false,
			telemetry: createLearnedRoutingTelemetry(),
		})

		const report = aggregateCrossScriptPairedEval(
			[
				{
					rowIndex: 0,
					caseID: usJaCase.caseID,
					input: usJaCase.input,
					country: usJaCase.country,
					script: usJaCase.script,
					category: usJaCase.category,
					scenario: "us_ja_jpan",
					expectAbstain: false,
					isDeterministicExact: false,
					v6: v6Row,
					v7: v7Row,
				},
				{
					rowIndex: 1,
					caseID: jpHNCase.caseID,
					input: jpHNCase.input,
					country: jpHNCase.country,
					script: jpHNCase.script,
					category: jpHNCase.category,
					scenario: "jp_native_hard_negative",
					expectAbstain: true,
					isDeterministicExact: false,
					v6: jpAbstain,
					v7: jpAbstain,
				},
				{
					rowIndex: 2,
					caseID: twHNCase.caseID,
					input: twHNCase.input,
					country: twHNCase.country,
					script: twHNCase.script,
					category: twHNCase.category,
					scenario: "tw_native_hard_negative",
					expectAbstain: true,
					isDeterministicExact: false,
					v6: twAbstain,
					v7: twAbstain,
				},
			],
			new Map([
				[usJaCase.caseID, usJaCase],
				[jpHNCase.caseID, jpHNCase],
				[twHNCase.caseID, twHNCase],
			])
		)

		expect(report.v6.calibratedTop1ConfirmRecall).toBe(0)
		expect(report.v7.calibratedTop1ConfirmRecall).toBe(1)
		expect(report.v7.nonLatinAutoFixCount).toBe(0)
		expect(report.jpHardNegatives.v7DiscriminationRate).toBe(1)
		expect(report.twHardNegatives.v7DiscriminationRate).toBe(1)
		expect(report.exactPathZeroOverheadVerified).toBe(true)
		expect(report.visitorScenarioExamples).toHaveLength(1)
	})
})
