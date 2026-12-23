// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { workspacePath } from "@mailwoman/core/paths"
import { isProcessError, runFile } from "@mailwoman/core/scripting/process"
import {
	buildBIOEndMask,
	buildBIOStartMask,
	buildBIOTransitionMask,
	STAGE3_BIO_LABELS,
	viterbi,
} from "@mailwoman/neural"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { describe, expect, it } from "vitest"

import { runLearnedCorrectionRouting } from "#geocode/correction/learned-routing"
import { extractGeocodeResult } from "#geocode/result"
import {
	buildRankerTrainingMatrix,
	extractCandidateListExample,
	isRankerTrainingExampleEligible,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import {
	evaluateRankerOnExamples,
	trainAndCalibrateRanker,
	verifyRankerTrainingZeroODbL,
} from "#tools/eval-harness/correction/ranker/train"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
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

	it("removes fabricated candidate postcode, skips address_point rows without premise candidates, fixes B1/B2 gold matching, expands abbreviated parentAgreement, populates population, and emits schema v2", () => {
		const baseCase = (overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase => ({
			caseID: "case:1",
			source: "wof-postalcode",
			input: "Pittsburgh, PA 15213",
			country: "US",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: "ent:1",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: { locality: "Pittsburgh", region: "PA", postcode: "15213" },
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: null,
			...overrides,
		})

		const baseTruth = {
			wofRecord: null,
			truthLat: null,
			truthLon: null,
			truthGeohash10: null,
			coordinateToleranceM: null,
			expectTier: null,
			expectPlaceName: null,
			defaultCountry: "US",
			allowedAddressLayerInstalled: true,
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: true,
		}

		// B1: wof-postalcode case with postalcode acceptableRecordIDs and only a locality candidate.
		const b1Example = extractCandidateListExample(
			baseCase({
				caseID: "wof-postalcode-15213",
				source: "wof-postalcode",
				acceptableRecordIDs: ["wof:558732011"],
			}),
			{
				lat: 40.4406,
				lon: -79.9959,
				countryCode: "US",
				resolution_tier: "admin",
				locality: "Pittsburgh",
				street: null,
				postcode: "15213",
				region: "PA",
				hierarchy: [
					{
						tag: "locality",
						value: "Pittsburgh",
						name: "Pittsburgh",
						lat: 40.4406,
						lon: -79.9959,
						placeID: "wof:101718805",
						in_winner_lineage: true,
					},
					{
						tag: "region",
						value: "PA",
						name: "Pennsylvania",
						lat: 40.9,
						lon: -77.8,
						placeID: "wof:85688481",
						in_winner_lineage: true,
					},
				],
				candidates: [
					{
						name: "Pittsburgh",
						tag: "locality",
						value: "Pittsburgh",
						placetype: "locality",
						lat: 40.4406,
						lon: -79.9959,
						countryCode: "US",
						placeID: "wof:101718805",
						score: 5.48,
					},
				],
			},
			baseTruth,
			[],
			{ populationByPlaceID: new Map([["wof:101718805", 302_971]]) }
		)

		expect(b1Example.candidates[0]?.postcode).toBeNull()
		expect(b1Example.candidates[0]?.parentAgreement).toBe(true)
		expect(b1Example.candidates[0]?.population).toBe(302_971)
		expect(b1Example.candidates[0]?.isCoarseAdmin).toBe(false)
		expect(b1Example.query.hasUnresolvedPremise).toBe(false)
		expect(b1Example.positiveCandidateIndices).toEqual([0])
		expect(b1Example.isMissingGold).toBe(false)

		// B2: city-state gleif-lei record omitting locality in expectedComponents (Singapore SG).
		const b2Example = extractCandidateListExample(
			baseCase({
				caseID: "gleif-lei:sg:1",
				source: "gleif-lei",
				input: "10 Marina Blvd, 018983, Singapore",
				country: "SG",
				expectedComponents: { street: "Marina Blvd", house_number: "10", postcode: "018983", country: "SG" },
			}),
			{
				lat: 1.2897,
				lon: 103.8501,
				countryCode: "SG",
				resolution_tier: "admin",
				locality: "Singapore",
				street: "Marina Blvd",
				house_number: "10",
				postcode: "018983",
				region: null,
				hierarchy: [],
				candidates: [
					{
						name: "Singapore",
						tag: "locality",
						value: "Singapore",
						placetype: "locality",
						lat: 1.2897,
						lon: 103.8501,
						countryCode: "SG",
						placeID: "wof:102030663",
						score: 6.76,
					},
				],
			},
			{ ...baseTruth, defaultCountry: "SG" }
		)

		expect(b2Example.positiveCandidateIndices).toEqual([0])
		expect(b2Example.query.hasUnresolvedPremise).toBe(true)

		// Scope alignment: address_point row without premise candidates is skipped by training/calibration/eval.
		const skippedAddressPoint = extractCandidateListExample(
			baseCase({ caseID: "ap:skip:1", source: "usgov-nad" }),
			{
				lat: 47.6401,
				lon: -122.1288,
				countryCode: "US",
				resolution_tier: "address_point",
				locality: "Redmond",
				street: "NE One Microsoft Way",
				house_number: "15860",
				postcode: "98052",
				region: "WA",
				hierarchy: [],
				candidates: [
					{
						name: "Redmond",
						tag: "locality",
						value: "Redmond",
						placetype: "locality",
						lat: 47.674,
						lon: -122.1215,
						countryCode: "US",
						placeID: "wof:101729803",
						score: 4.88,
					},
				],
			},
			baseTruth
		)

		expect(isRankerTrainingExampleEligible(skippedAddressPoint)).toBe(false)
		expect(isRankerTrainingExampleEligible(b1Example)).toBe(true)

		const matrix = buildRankerTrainingMatrix([skippedAddressPoint, b1Example])

		expect(matrix.queryCount).toBe(1)
		expect(matrix.X[0]).toHaveLength(26)

		const trained = trainAndCalibrateRanker(
			[...makeSyntheticExamples("tr", 40), skippedAddressPoint],
			[...makeSyntheticExamples("ca", 30), skippedAddressPoint],
			{
				gbtOpts: { rounds: 10, depth: 2, lr: 0.2, minLeaf: 2 },
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
			}
		)

		expect(trained.artifact.featureSchemaVersion).toBe(LEARNED_RANKER_FEATURE_SCHEMA_VERSION)
		expect(trained.artifact.featureNames).toHaveLength(26)
		expect(trained.trainStats.queryCount).toBe(40)
		expect(trained.calibrationReport.calibrationQueryCount).toBe(30)
	})

	it("computes identical constrainedDecodeGap and hasConstrainedDecodeSignal in offline extraction and live serving", async () => {
		const labels: readonly string[] = STAGE3_BIO_LABELS
		const tokens = ["123", "Paris", "St", "London"]

		const emissions = (
			[
				["B-house_number", 6],
				["B-street", 5.2],
				["B-street_suffix", 4.5],
				["B-locality", 5.8],
			] as const
		).map(([label, score]) => {
			const row = new Array<number>(labels.length).fill(-2)
			row[labels.indexOf(label)] = score

			return row
		})

		const viterbiInput = {
			emissions,
			transitions: buildBIOTransitionMask(labels),
			startTransitions: buildBIOStartMask(labels),
			endTransitions: buildBIOEndMask(labels),
		}

		const cachedViterbiDecodeState: CachedViterbiDecodeState = {
			viterbiInput,
			labels,
			unconstrainedScore: viterbi(viterbiInput).score,
			tokens,
		}

		const baseResult = extractGeocodeResult("123 Paris St London", { raw: "123 Paris St London", roots: [] })

		const geocodeResult: GeocodeResult = {
			...baseResult,
			lat: 48.8566,
			lon: 2.3522,
			countryCode: "GB",
			resolution_tier: "admin",
			house_number: "123",
			unit: null,
			street: "Paris St",
			locality: "London",
			region: null,
			postcode: null,
			components: { house_number: "123", street: "Paris St", locality: "London" },
			hierarchy: [],
			candidates: [
				{
					name: "Paris",
					tag: "locality",
					value: "Paris",
					placetype: "locality",
					lat: 48.8566,
					lon: 2.3522,
					countryCode: "FR",
					placeID: "wof:101751119",
					score: 6,
				},
				{
					name: "London",
					tag: "locality",
					value: "London",
					placetype: "locality",
					lat: 51.5074,
					lon: -0.1278,
					countryCode: "GB",
					placeID: "wof:101750367",
					score: 5.5,
				},
			],
			intent_markers: [],
		}

		const evalCase: CorrectionEvalCase = {
			caseID: "parity:constrained:1",
			source: "synthetic",
			input: geocodeResult.input,
			country: "GB",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: "ent:parity:1",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: ["wof:101750367"],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: { street: "Paris St", locality: "London" },
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: null,
		}

		const extracted = extractCandidateListExample(
			evalCase,
			geocodeResult,
			{
				wofRecord: null,
				truthLat: 51.5074,
				truthLon: -0.1278,
				truthGeohash10: null,
				coordinateToleranceM: 5000,
				expectTier: null,
				expectPlaceName: "London",
				defaultCountry: "GB",
				allowedAddressLayerInstalled: true,
				nearbyAddressRecordFound: null,
				expectedScopeInCandidateDB: true,
			},
			[],
			{ cachedViterbiDecodeState }
		)

		const stubArtifact: LearnedCandidateRankerArtifact = {
			version: LEARNED_RANKER_ARTIFACT_VERSION,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
			model: { base: 0, lr: 1, trees: [{ f: 23, thr: -1, lo: { leaf: -2 }, hi: { leaf: 2 } }] },
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
			provenance: {
				trainedAt: "2026-12-22T00:00:00.000Z",
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
				trainQueryCount: 10,
				trainRowCount: 30,
				calibrationQueryCount: 10,
				retrieverVersion: null,
				quantizationMode: "none",
				zeroODbLAttested: true,
				excludedSources: ["openstreetmap"],
				calibrationECE: 0.01,
				calibrationBrier: 0.01,
				lockedPrecisionAtFixThreshold: 0.99,
				targetFixPrecision: 0.98,
			},
		}

		const servingOutcome = await runLearnedCorrectionRouting(
			structuredClone(geocodeResult),
			{ raw: geocodeResult.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: stubArtifact,
				cachedViterbiDecodeState,
			}
		)

		expect(extracted.candidates).toHaveLength(2)
		expect(servingOutcome.rankerCandidates).toHaveLength(2)
		expect(extracted.candidates[0]?.hasConstrainedDecodeSignal).toBe(true)
		expect(extracted.candidates[1]?.hasConstrainedDecodeSignal).toBe(true)
		// Swapped candidate ("Paris" as locality while parsed as street) has a negative gap; "London" agrees (0).
		expect(extracted.candidates[0]?.constrainedDecodeGap).toBeLessThan(0)
		expect(extracted.candidates[1]?.constrainedDecodeGap).toBe(0)
		expect(servingOutcome.rankerCandidates[0]?.constrainedDecodeGap).toBe(extracted.candidates[0]?.constrainedDecodeGap)
		expect(servingOutcome.rankerCandidates[1]?.constrainedDecodeGap).toBe(extracted.candidates[1]?.constrainedDecodeGap)

		expect(servingOutcome.rankerCandidates[0]?.hasConstrainedDecodeSignal).toBe(
			extracted.candidates[0]?.hasConstrainedDecodeSignal
		)

		expect(servingOutcome.rankerCandidates[1]?.hasConstrainedDecodeSignal).toBe(
			extracted.candidates[1]?.hasConstrainedDecodeSignal
		)

		// Offline feature extraction aligns `isDisputedCoordinate` with live serving on disputed premise candidates.
		const disputedPremiseResult: GeocodeResult = {
			...geocodeResult,
			resolution_tier: "address_point",
			disputed: true,
			rooftop: { localityNorm: "london", postcode: "SW1A 1AA", disputed: true },
			candidates: [
				{
					name: "Paris St",
					tag: "street",
					value: "Paris St",
					placetype: "address_point",
					lat: 51.5074,
					lon: -0.1278,
					countryCode: "GB",
					placeID: "os:1",
					score: 9.2,
				},
			],
		}

		const disputedExtracted = extractCandidateListExample(evalCase, disputedPremiseResult, {
			wofRecord: null,
			truthLat: 51.5074,
			truthLon: -0.1278,
			truthGeohash10: null,
			coordinateToleranceM: 50,
			expectTier: null,
			expectPlaceName: "London",
			defaultCountry: "GB",
			allowedAddressLayerInstalled: true,
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: true,
		})

		const disputedServing = await runLearnedCorrectionRouting(
			structuredClone(disputedPremiseResult),
			{ raw: disputedPremiseResult.input, roots: [] },
			{ learnedRanker: true, learnedRankerArtifact: stubArtifact }
		)

		expect(disputedExtracted.candidates[0]?.isDisputedCoordinate).toBe(true)
		expect(disputedServing.rankerCandidates[0]?.isDisputedCoordinate).toBe(true)
		expect(disputedServing.rankerResult?.ranked[0]?.features[25]).toBe(1)
	})

	it("verifies real zero-ODbL provenance during ranker training and requires explicit --out in train.run.ts", async () => {
		const train = makeSyntheticExamples("tr-prov", 30)
		const cal = makeSyntheticExamples("cal-prov", 20)

		// Overture candidate ID is rejected before training.
		const poisonedTrain = [
			...train,
			{
				...train[0]!,
				caseID: "poison:overture:1",
				candidates: [{ ...train[0]!.candidates[0]!, id: "overture:8282006706209" }],
			},
		]

		expect(() => verifyRankerTrainingZeroODbL(poisonedTrain, cal)).toThrow(/ODbL\/OSM provenance/u)

		expect(() =>
			trainAndCalibrateRanker(poisonedTrain, cal, {
				gbtOpts: { rounds: 8, depth: 2, lr: 0.2, minLeaf: 2 },
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
			})
		).toThrow(/ODbL\/OSM provenance/u)

		// Unverified neural retriever manifest is rejected when neural span retrieval is enabled.
		expect(() =>
			trainAndCalibrateRanker(train, cal, {
				gbtOpts: { rounds: 8, depth: 2, lr: 0.2, minLeaf: 2 },
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
				useNeuralSpanRetrieval: true,
				retrieverVersion: "span-embed-v1",
				retrieverZeroODbLVerified: false,
			})
		).toThrow(/zeroODbLVerified/u)

		// train.run.ts refuses to run without explicit --out <path>.
		const trainScript = workspacePath(
			"mailwoman",
			"tools",
			"eval-harness",
			"correction",
			"ranker",
			"train.run.ts"
		).toString()

		const missingOutErr = await runFile(process.execPath, [trainScript]).then(
			() => null,
			(error: unknown) => error
		)

		expect(isProcessError(missingOutErr)).toBe(true)
		expect(isProcessError(missingOutErr) ? missingOutErr.stderr : "").toContain("missing required --out")
	})
})
