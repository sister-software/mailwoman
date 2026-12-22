// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { extractCandidateListExample, type CandidateListExample } from "#tools/eval-harness/correction/ranker/features"
import { evaluateRankerOnExamples, trainAndCalibrateRanker } from "#tools/eval-harness/correction/ranker/train"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeSyntheticExamples(prefix: string, count: number): CandidateListExample[] {
	const out: CandidateListExample[] = []

	for (let i = 0; i < count; i++) {
		const isMissingGold = i % 3 === 0

		if (isMissingGold) {
			out.push({
				caseID: `${prefix}:miss:${i}`,
				entityGroupID: `${prefix}:g:${i}`,
				source: "synthetic",
				country: "US",
				script: "Latin",
				category: CorrectionCategory.Clean,
				expectAbstain: false,
				query: { text: "Nowhereville", countryScope: "US", script: "Latin", postcode: "99999" },
				candidates: [
					{
						id: `wrong:${i}`,
						name: "CompletelyDifferentPlace",
						countryCode: "GB",
						baseScore: 0.4,
						postcode: "00000",
						parentAgreement: false,
						postcodeAgreement: false,
						exactMatch: false,
						fuzzyMatch: true,
						outsideScope: true,
					},
				],
				positiveCandidateIndices: [],
				isMissingGold: true,
				deterministicTop1Correct: false,
				anyTopKCorrect: false,
			})
		} else {
			out.push({
				caseID: `${prefix}:hit:${i}`,
				entityGroupID: `${prefix}:g:${i}`,
				source: "synthetic",
				country: "US",
				script: "Latin",
				category: i % 2 === 0 ? CorrectionCategory.MixedError : CorrectionCategory.Clean,
				expectAbstain: false,
				query: { text: "Redmund", countryScope: "US", script: "Latin", postcode: "98052" },
				candidates: [
					{
						id: `distractor:${i}`,
						name: "Wrongtown",
						countryCode: "GB",
						baseScore: 1,
						postcode: "11111",
						parentAgreement: false,
						postcodeAgreement: false,
						exactMatch: false,
						fuzzyMatch: true,
					},
					{
						id: `gold:${i}`,
						name: "Redmond",
						countryCode: "US",
						baseScore: 0.85,
						postcode: "98052",
						parentAgreement: true,
						postcodeAgreement: true,
						exactMatch: false,
						fuzzyMatch: true,
					},
				],
				positiveCandidateIndices: [1],
				isMissingGold: false,
				deterministicTop1Correct: false,
				anyTopKCorrect: true,
			})
		}
	}

	return out
}

describe("correction/ranker train + calibrate + evaluate", () => {
	it("trains on train split, calibrates on calibration split, locks >= 98% precision, and beats deterministic top-1", () => {
		const train = makeSyntheticExamples("train", 90)
		const cal = makeSyntheticExamples("cal", 60)
		const dev = makeSyntheticExamples("dev", 60)

		const { artifact, calibrationReport } = trainAndCalibrateRanker(train, cal, {
			gbtOpts: { rounds: 20, depth: 3, lr: 0.2, minLeaf: 2 },
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
		})

		expect(artifact.provenance.zeroODbLAttested).toBe(true)
		expect(calibrationReport.achievedFixPrecision).toBeGreaterThanOrEqual(0.98)
		expect(artifact.confirmThreshold).toBeLessThanOrEqual(artifact.fixThreshold)

		const devEval = evaluateRankerOnExamples(artifact, dev)

		expect(devEval.learnedRecallAt1Unconstrained).toBeGreaterThan(devEval.deterministicRecallAt1)
		expect(devEval.fixCount).toBeGreaterThan(0)
		expect(devEval.fixPrecision).toBeGreaterThanOrEqual(0.98)
		expect(devEval.missingGoldAbstentionRate).toBeGreaterThanOrEqual(0.9)
		expect(devEval.cleanWrongFixCount).toBe(0)
	})

	it("enforces aligned useNeuralSpanRetrieval provenance and merges retrieved embedCosine identically to serving", () => {
		const train = makeSyntheticExamples("train-align", 60)
		const cal = makeSyntheticExamples("cal-align", 40)

		expect(() =>
			trainAndCalibrateRanker(train, cal, {
				gbtOpts: { rounds: 10, depth: 2, lr: 0.2, minLeaf: 2 },
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
				useNeuralSpanRetrieval: true,
			})
		).toThrow(/retrieverVersion/u)

		const aligned = trainAndCalibrateRanker(train, cal, {
			gbtOpts: { rounds: 10, depth: 2, lr: 0.2, minLeaf: 2 },
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			useNeuralSpanRetrieval: true,
			retrieverVersion: "span-embed-v1",
			quantizationMode: "rbq1-8bit",
		})

		expect(aligned.artifact.provenance.retrieverVersion).toBe("span-embed-v1")
		expect(aligned.artifact.provenance.quantizationMode).toBe("rbq1-8bit")

		const extracted = extractCandidateListExample(
			{
				caseID: "align:1",
				source: "synthetic",
				input: "Redmund, WA",
				country: "US",
				script: "Latin",
				category: CorrectionCategory.MixedError,
				entityGroupID: "ent:align:1",
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: ["wof:101729803"],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { locality: "Redmond", region: "WA" },
				addressKey: null,
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unknown,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: null,
			},
			{
				lat: null,
				lon: null,
				countryCode: "US",
				locality: "Redmund",
				street: null,
				postcode: null,
				region: "WA",
				hierarchy: [],
				candidates: [],
			},
			{
				wofRecord: null,
				truthLat: 47.674,
				truthLon: -122.1215,
				truthGeohash10: null,
				coordinateToleranceM: 5000,
				expectTier: null,
				expectPlaceName: "Redmond",
				defaultCountry: "US",
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: null,
				expectedScopeInCandidateDB: true,
			},
			[
				{
					recordID: 101_729_803,
					id: "wof:101729803",
					name: "Redmond",
					countryCode: "US",
					placetype: "locality",
					lat: 47.674,
					lon: -122.1215,
					embedCosine: 0.94,
				},
			]
		)

		expect(extracted.candidates).toHaveLength(1)
		expect(extracted.candidates[0]?.embedCosine).toBe(0.94)
		expect(extracted.positiveCandidateIndices).toEqual([0])
		expect(extracted.anyTopKCorrect).toBe(true)
		expect(extracted.deterministicTop1Correct).toBe(false)
	})
})
