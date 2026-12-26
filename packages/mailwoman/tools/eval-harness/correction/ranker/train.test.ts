// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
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
import { CANDIDATE_KEY_FOLD_TABLE, CandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import {
	extractRankerFeatureMatrix,
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LearnedRankerAction,
	LearnedRankerDecisionReason,
	rankCandidatesWithGBDT,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql } from "kysely"
import { describe, expect, it } from "vitest"

import { runLearnedCorrectionRouting, type LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"
import { extractGeocodeResult } from "#geocode/result"
import {
	filterWOFAliasIndexForCase,
	preloadWOFAliasVerificationIndex,
} from "#tools/eval-harness/correction/ranker/alias-index"
import { calibrateRankerModel, splitCalibrationByEntityGroups } from "#tools/eval-harness/correction/ranker/calibrate"
import {
	buildRankerTrainingMatrix,
	extractCandidateListExample,
	isRankerTrainingExampleEligible,
	RankerQueryWeighting,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import { auditGoldLabelDiff } from "#tools/eval-harness/correction/ranker/gold-grading"
import {
	compareQueryWeightingModes,
	evaluateRankerOnExamples,
	filterZeroODbLRankerSplit,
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
		expect(calibrationReport.allowFix).toBe(true)
		expect(calibrationReport.achievedFixPrecision).toBeGreaterThanOrEqual(0.98)
		expect(artifact.fixThreshold).not.toBeNull()
		expect(artifact.confirmThreshold).toBeLessThanOrEqual(artifact.fixThreshold!)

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

		// B2a: city-state gleif-lei record without an unresolved street premise credits Singapore locality.
		const b2AdminOnly = extractCandidateListExample(
			baseCase({
				caseID: "gleif-lei:sg:admin-only",
				source: "gleif-lei",
				input: "018983, Singapore",
				country: "SG",
				expectedComponents: { postcode: "018983", country: "SG" },
			}),
			{
				lat: 1.2897,
				lon: 103.8501,
				countryCode: "SG",
				resolution_tier: "admin",
				locality: "Singapore",
				street: null,
				house_number: null,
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

		expect(b2AdminOnly.query.hasUnresolvedPremise).toBe(false)
		expect(b2AdminOnly.positiveCandidateIndices).toEqual([0])
		expect(b2AdminOnly.isMissingGold).toBe(false)

		// B2b: city-state record with an unresolved street premise excludes non-premise locality
		// from edit labels and recomputes no_match while tracking place retrieval credit separately.
		const b2UnresolvedPremise = extractCandidateListExample(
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

		expect(b2UnresolvedPremise.query.hasUnresolvedPremise).toBe(true)
		expect(b2UnresolvedPremise.positiveCandidateIndices).toEqual([])
		expect(b2UnresolvedPremise.isMissingGold).toBe(true)
		expect(b2UnresolvedPremise.placeRetrievalPositiveIndices).toEqual([0])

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
		expect(matrix.X[0]).toHaveLength(LEARNED_RANKER_FEATURE_NAMES.length)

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
		expect(trained.artifact.featureNames).toHaveLength(LEARNED_RANKER_FEATURE_NAMES.length)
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

	it("achieves bit-identical 26-feature + no_match parity between offline extraction and live serving with zero expectedComponents leakage", async () => {
		const stubArtifact: LearnedCandidateRankerArtifact = {
			version: LEARNED_RANKER_ARTIFACT_VERSION,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
			model: { base: 0, lr: 1, trees: [{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -2 } }] },
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
			allowFix: true,
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
			provenance: {
				trainedAt: "2026-12-23T00:00:00.000Z",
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

		// Case 1: Postcode formatting spaces ("DN2 4PE" vs "DN24PE") never set `hasFuzzyMatch = 1`.
		const postcodeInput = "Wheatley Hall Road Doncaster  DN2 4PE Großbritannien"

		const postcodeResult: GeocodeResult = {
			...extractGeocodeResult(postcodeInput, { raw: postcodeInput, roots: [] }),
			lat: 53.5326,
			lon: -1.1194,
			countryCode: "GB",
			resolution_tier: "postcode",
			street: "Wheatley Hall Road",
			locality: "Doncaster",
			postcode: "DN2 4PE",
			unfollowed_components: [{ tag: "street", value: "Wheatley Hall Road", reason: "street_fuzzy_edit1" }],
			components: { street: "Wheatley Hall Road", locality: "Doncaster", postcode: "DN2 4PE" },
			hierarchy: [],
			candidates: [
				{
					name: "DN24PE",
					tag: "postcode",
					value: "DN2 4PE",
					placetype: "postalcode",
					lat: 53.5326,
					lon: -1.1194,
					countryCode: "GB",
					placeID: "codepoint:9700000422767",
					score: 6.4,
				},
			],
		}

		const postcodeTree: AddressTree = { raw: postcodeInput, roots: [] }

		const postcodeCase: CorrectionEvalCase = {
			caseID: "parity:dn24pe",
			source: "gleif-lei",
			input: postcodeInput,
			country: "GB",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: "ent:dn24pe",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: { street: "Wheatley Hall Road", locality: "Doncaster", postcode: "DN2 4PE" },
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: null,
		}

		const postcodeTruth = {
			wofRecord: null,
			truthLat: null,
			truthLon: null,
			truthGeohash10: null,
			coordinateToleranceM: null,
			expectTier: null,
			expectPlaceName: null,
			defaultCountry: "GB",
			allowedAddressLayerInstalled: true,
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: true,
		}

		const extractedPostcode = extractCandidateListExample(postcodeCase, postcodeResult, postcodeTruth, [], {
			tree: postcodeTree,
		})

		const servingPostcode = await runLearnedCorrectionRouting(structuredClone(postcodeResult), postcodeTree, {
			learnedRanker: true,
			learnedRankerArtifact: stubArtifact,
		})

		const trainPostcodeMatrix = extractRankerFeatureMatrix(extractedPostcode.query, extractedPostcode.candidates)

		const servePostcodeMatrix = extractRankerFeatureMatrix(
			{
				text: extractedPostcode.query.text,
				countryScope: postcodeResult.countryCode,
				script: servingPostcode.detectedScript,
				postcode: postcodeResult.postcode,
				regionQualifier: postcodeResult.region,
				isStreet: false,
				hasUnresolvedPremise: true,
			},
			servingPostcode.rankerCandidates
		)

		expect(extractedPostcode.candidates).toEqual(servingPostcode.rankerCandidates)
		expect(trainPostcodeMatrix).toEqual(servePostcodeMatrix)
		expect(servingPostcode.rankerResult?.ranked[0]?.features).toEqual(trainPostcodeMatrix.candidateFeatures[0])
		// Feature 13 (`postcodeAgreement`) = 1, Feature 14 (`hasFuzzyMatch`) = 0, Feature 15 (`exactNameMatch`) = 1.
		expect(trainPostcodeMatrix.candidateFeatures[0]?.[13]).toBe(1)
		expect(trainPostcodeMatrix.candidateFeatures[0]?.[14]).toBe(0)
		expect(trainPostcodeMatrix.candidateFeatures[0]?.[15]).toBe(1)
		// Unresolved premise excludes non-premise postalcode candidate from edit labels (`positiveCandidateIndices = []`).
		expect(extractedPostcode.query.hasUnresolvedPremise).toBe(true)
		expect(extractedPostcode.positiveCandidateIndices).toEqual([])
		expect(extractedPostcode.isMissingGold).toBe(true)

		// Case 2: Complex tree with fuzzy match, alias, fallback ID, out-of-scope, absent country,
		// tree-disputed address point, missing/present populations, and retrieved hits.
		const complexInput = "Redmund, WA"

		const complexTree: AddressTree = {
			raw: complexInput,
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.96,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: {
						resolver_name: "Redmond",
						resolver_country: "US",
						resolver_population: 75_000,
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
					},
					alternatives: [
						{
							id: 101_751_119,
							name: "Redmond Alias",
							placetype: "locality",
							country: "CA",
							lat: 49.2,
							lon: -123.1,
							score: 4.1,
							matchedAlias: true,
						},
					],
				},
			],
		}

		const complexResult: GeocodeResult = {
			...extractGeocodeResult(complexInput, complexTree),
			lat: 47.674,
			lon: -122.1215,
			countryCode: null, // absent runtime country
			resolution_tier: "admin",
			locality: "Redmund",
			region: "WA",
			postcode: null,
			components: { locality: "Redmund", region: "WA" },
			hierarchy: [],
			candidates: [
				{
					name: "Redmond",
					tag: "locality",
					value: "Redmund",
					placetype: "locality",
					lat: 47.674,
					lon: -122.1215,
					countryCode: "US",
					placeID: "wof:101729803",
					score: 6.2,
				},
				{
					name: "Redmond Alias",
					tag: "locality",
					value: "Redmund",
					placetype: "locality",
					lat: 49.2,
					lon: -123.1,
					countryCode: "CA",
					placeID: "wof:101751119",
					score: 4.1,
					matchedAlias: true,
					outsideScope: true,
				},
				{
					name: "Synthetic Town",
					tag: "locality",
					value: "Redmund",
					placetype: "locality",
					lat: 47.7,
					lon: -122.2,
					countryCode: null,
					placeID: null, // exercises fallback ID parity
					score: 3.5,
				},
			],
		}

		const retrievedHit: LearnedSpanRetrievalCandidate = {
			recordID: 101_729_803,
			id: "wof:101729803",
			name: "Redmond",
			countryCode: "US",
			placetype: "locality",
			embedCosine: 0.91,
		}

		const complexCaseBase: CorrectionEvalCase = {
			...postcodeCase,
			caseID: "parity:complex",
			input: complexInput,
			country: "US",
			script: "Latin",
			expectedComponents: { locality: "OriginalGoldLocality", region: "WA" },
		}

		const complexCaseMutated: CorrectionEvalCase = {
			...complexCaseBase,
			script: "Cyrillic", // dataset script changes mustn't affect runtime features
			expectedComponents: { locality: "CompletelyDifferentMutatedLocality", region: "TX", postcode: "99999" },
		}

		const extractedBase = extractCandidateListExample(
			complexCaseBase,
			complexResult,
			{ ...postcodeTruth, defaultCountry: "FR" }, // truth.defaultCountry changes mustn't leak
			[retrievedHit],
			{ tree: complexTree }
		)

		const extractedMutated = extractCandidateListExample(
			complexCaseMutated,
			complexResult,
			{ ...postcodeTruth, defaultCountry: "DE" },
			[retrievedHit],
			{ tree: complexTree }
		)

		const matrixBase = extractRankerFeatureMatrix(extractedBase.query, extractedBase.candidates)
		const matrixMutated = extractRankerFeatureMatrix(extractedMutated.query, extractedMutated.candidates)

		// Changes to expectedComponents, item.script, and truth.defaultCountry leave all 26 features unchanged.
		expect(extractedMutated.query).toEqual(extractedBase.query)
		expect(extractedMutated.candidates).toEqual(extractedBase.candidates)
		expect(matrixMutated).toEqual(matrixBase)

		// Verify live serving produces identical candidate IDs, order, flags, and 26-column feature vectors.
		const servingComplex = await runLearnedCorrectionRouting(structuredClone(complexResult), complexTree, {
			learnedRanker: true,
			learnedRankerArtifact: stubArtifact,
		})

		const extractedNoRetrieve = extractCandidateListExample(complexCaseBase, complexResult, postcodeTruth, [], {
			tree: complexTree,
		})

		expect(extractedNoRetrieve.candidates).toEqual(servingComplex.rankerCandidates)

		expect(extractedNoRetrieve.candidates.map((c) => c.id)).toEqual([
			"wof:101729803",
			"wof:101751119",
			"locality:Synthetic Town:",
		])

		const matrixNoRetrieve = extractRankerFeatureMatrix(extractedNoRetrieve.query, extractedNoRetrieve.candidates)

		for (const scored of servingComplex.rankerResult!.ranked) {
			expect(scored.features).toEqual(matrixNoRetrieve.candidateFeatures[scored.index])
		}

		// Feature 14 (`hasFuzzyMatch`) is 1 for resolver_fuzzy_match=true candidate 0 identically in train and serving!
		expect(matrixNoRetrieve.candidateFeatures[0]?.[14]).toBe(1)
		// Alias candidate 1 has matchedAlias=1, fuzzyMatch=0, outsideScope=1.
		expect(matrixNoRetrieve.candidateFeatures[1]?.[14]).toBe(0)
		expect(matrixNoRetrieve.candidateFeatures[1]?.[16]).toBe(1)
		expect(matrixNoRetrieve.candidateFeatures[1]?.[17]).toBe(1)

		// Empty candidate list is excluded by offline eligibility, matching live serving.
		const emptyExtracted = extractCandidateListExample(
			complexCaseBase,
			{ ...complexResult, candidates: [] },
			postcodeTruth,
			[],
			{ tree: complexTree }
		)

		expect(emptyExtracted.candidates).toEqual([])
		expect(isRankerTrainingExampleEligible(emptyExtracted)).toBe(false)
	})

	it("enforces strict candidateMatchesGold WOF alias verification via exact candidate.db PK seeks and rejects all four non-equivalent error classes", async () => {
		await using tempDir = await temporaryDirectory("ranker-alias-index-")
		const dbPath = tempDir.path("candidate.db")

		// Build a minimal WITHOUT ROWID `candidate.db` matching production clustered PK layout.
		using db = new DatabaseClient<CandidateDatabase>(dbPath.toString())

		await db.schema
			.createTable("country_codes")
			.addColumn("id", "integer", (c) => c.primaryKey())
			.addColumn("code", "text", (c) => c.notNull())
			.execute()

		await db.schema
			.createTable("placetype_codes")
			.addColumn("id", "integer", (c) => c.primaryKey())
			.addColumn("placetype", "text", (c) => c.notNull())
			.execute()

		await db.schema
			.createTable(CANDIDATE_KEY_FOLD_TABLE)
			.addColumn("fold", "text", (c) => c.primaryKey())
			.execute()

		await db.schema
			.createTable("candidate")
			.addColumn("name_key", "text", (c) => c.notNull())
			.addColumn("country_id", "integer", (c) => c.notNull())
			.addColumn("region_id", "integer", (c) => c.notNull())
			.addColumn("placetype_id", "integer", (c) => c.notNull())
			.addColumn("neg_rank", "real", (c) => c.notNull())
			.addColumn("spr_id", "integer", (c) => c.notNull())
			.addColumn("name", "text")
			.addColumn("latitude", "real")
			.addColumn("longitude", "real")
			.addColumn("population", "integer")
			.addColumn("is_primary", "integer")
			.addPrimaryKeyConstraint("pk_candidate", [
				"name_key",
				"country_id",
				"region_id",
				"placetype_id",
				"neg_rank",
				"spr_id",
			])
			.modifyEnd(sql`without rowid`)
			.execute()

		await db
			.insertInto("country_codes")
			.values([
				{ id: 1, code: "US" },
				{ id: 2, code: "BR" },
				{ id: 3, code: "YE" },
				{ id: 4, code: "AF" },
				{ id: 5, code: "ZA" },
			])
			.execute()

		await db
			.insertInto("placetype_codes")
			.values([
				{ id: 1, placetype: "locality" },
				{ id: 2, placetype: "region" },
				{ id: 3, placetype: "neighbourhood" },
				{ id: 4, placetype: "localadmin" },
				{ id: 5, placetype: "county" },
				{ id: 6, placetype: "venue" },
			])
			.execute()

		db.prepare(`INSERT INTO ${CANDIDATE_KEY_FOLD_TABLE} (fold) VALUES (?)`).run(CandidateKeyFold.ArabicLetterVariants)

		const insertCand = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		// US North Dakota region + Moselle primary & Armenian exonym alias `Մոզել` on exact same spr_id 1276677887.
		insertCand.run("north dakota", 1, 0, 2, -5.8, 85_688_525, "North Dakota", 47.55, -101, 779_094, 1)
		insertCand.run("moselle", 1, 85_688_525, 1, -2, 1_276_677_887, "Moselle", 46.23, -96.95, 100, 1)
		insertCand.run("մոզել", 1, 85_688_525, 1, -2, 1_276_677_887, "Moselle", 46.23, -96.95, 100, 0)

		// Yemen Al Jawf region 85681007 vs different region 85680973, with two `الشارع` villages in different regions.
		insertCand.run("الجوف", 3, 0, 2, -5.7, 85_681_007, "Al Jawf", 16.5, 45.5, 500_000, 1)
		insertCand.run("الشارع", 3, 85_681_007, 1, -3, 890_418_223, "الشارع", 16.1, 44.8, 1000, 1)
		insertCand.run("الشارع", 3, 85_680_973, 1, -3, 890_451_857, "الشارع", 14.2, 44.1, 1000, 1)

		// Brazil Santa Catarina: localadmin `Vila Nova` 404565487 vs `neighbourhood` `Vila Nova` 85767897 (~158 km away).
		insertCand.run("santa catarina", 2, 0, 2, -6.8, 85_682_021, "Santa Catarina", -27.2, -50.2, 7_000_000, 1)
		insertCand.run("vila nova", 2, 85_682_021, 4, -4, 404_565_487, "Vila Nova", -28.293574, -48.720202, 5000, 1)
		insertCand.run("vila nova", 2, 85_682_021, 3, -4, 85_767_897, "Vila Nova", -26.911786, -49.088188, 5000, 1)

		// Verify exact PK seek via EXPLAIN QUERY PLAN (zero table scan).
		const planRows = db
			.prepare("EXPLAIN QUERY PLAN SELECT name_key, spr_id FROM candidate WHERE name_key IN ('moselle', 'մոզել')")
			.all() as Array<{ detail: string }>

		expect(planRows.some((row) => /SEARCH candidate USING PRIMARY KEY/iu.test(row.detail))).toBe(true)
		expect(planRows.some((row) => /SCAN candidate/iu.test(row.detail))).toBe(false)

		const makeCase = (overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase => ({
			caseID: "strict:case",
			source: "wof-admin",
			input: "test",
			country: "US",
			script: "Latin",
			category: CorrectionCategory.Transliterated,
			entityGroupID: "ent:strict",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: {},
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
			defaultCountry: null,
			allowedAddressLayerInstalled: false,
			nearbyAddressRecordFound: null,
			expectedScopeInCandidateDB: true,
		}

		const moselleCase = makeCase({
			caseID: "us:exonym:moselle",
			input: "Մոզել, North Dakota",
			country: "US",
			script: "Armenian",
			expectedComponents: { locality: "Մոզել", region: "North Dakota" },
		})

		const vilaNovaCase = makeCase({
			caseID: "br:vila-nova",
			input: "Vila Nova SC",
			country: "BR",
			expectedComponents: { subregion: "Vila Nova", region: "SC" },
		})

		const yemenCase = makeCase({
			caseID: "ye:al-jawf",
			input: "الشارع, الجوف",
			country: "YE",
			script: "Arabic",
			expectedComponents: { locality: "الشارع", region: "الجوف" },
		})

		const ajristanCase = makeCase({
			caseID: "af:ajristan",
			input: "Ajristan Ghazni",
			country: "AF",
			expectedComponents: { subregion: "Ajristan", region: "Ghazni" },
		})

		const upatiCase = makeCase({
			caseID: "za:upati",
			input: "Upati, KwaZulu-Natal",
			country: "ZA",
			expectedComponents: { venue: "Upati", region: "KwaZulu-Natal" },
		})

		const fullAliasIndex = await preloadWOFAliasVerificationIndex(dbPath, [
			moselleCase,
			vilaNovaCase,
			yemenCase,
			ajristanCase,
			upatiCase,
		])

		// 1. Verified same-record US exonym (`Մոզել, North Dakota` -> Moselle `wof:1276677887`) PASSES (`y = 1`).
		const moselleEx = extractCandidateListExample(
			moselleCase,
			{
				lat: 46.23,
				lon: -96.95,
				countryCode: "US",
				resolution_tier: "admin",
				locality: "Մոզել",
				street: null,
				postcode: null,
				region: "North Dakota",
				hierarchy: [],
				candidates: [
					{
						name: "Moselle",
						tag: "locality",
						value: "Մոզել",
						placetype: "locality",
						lat: 46.23,
						lon: -96.95,
						countryCode: "US",
						placeID: "wof:1276677887",
						score: 5.5,
						matchedAlias: true,
					},
				],
			},
			baseTruth,
			[],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, moselleCase) }
		)

		expect(moselleEx.positiveCandidateIndices).toEqual([0])
		expect(moselleEx.isMissingGold).toBe(false)

		// 2. `Vila Nova SC`: expected subregion vs `neighbourhood` (~158 km apart) stays negative.
		const vilaNovaEx = extractCandidateListExample(
			vilaNovaCase,
			{
				lat: -26.911786,
				lon: -49.088188,
				countryCode: "BR",
				resolution_tier: "admin",
				locality: "Vila Nova",
				street: null,
				postcode: null,
				region: "SC",
				hierarchy: [],
				candidates: [
					{
						name: "Vila Nova",
						tag: "dependent_locality",
						value: "Vila Nova",
						placetype: "neighbourhood",
						lat: -26.911786,
						lon: -49.088188,
						countryCode: "BR",
						placeID: "wof:85767897",
						score: 5.1,
					},
				],
			},
			{ ...baseTruth, truthLat: -28.293574, truthLon: -48.720202, coordinateToleranceM: 25_000 },
			[],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, vilaNovaCase) }
		)

		expect(vilaNovaEx.positiveCandidateIndices).toEqual([])
		expect(vilaNovaEx.isMissingGold).toBe(true)

		// 3. Yemeni `الشارع, الجوف`: candidate in region `85680973` disagrees with `85681007`.
		const yemenEx = extractCandidateListExample(
			yemenCase,
			{
				lat: 14.2,
				lon: 44.1,
				countryCode: "YE",
				resolution_tier: "admin",
				locality: "الشارع",
				street: null,
				postcode: null,
				region: "الجوف",
				hierarchy: [],
				candidates: [
					{
						name: "الشارع",
						tag: "locality",
						value: "الشارع",
						placetype: "locality",
						lat: 14.2,
						lon: 44.1,
						countryCode: "YE",
						placeID: "wof:890451857",
						score: 5,
					},
				],
			},
			baseTruth,
			[],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, yemenCase) }
		)

		expect(yemenEx.positiveCandidateIndices).toEqual([])
		expect(yemenEx.isMissingGold).toBe(true)

		// 4. `Ajristan Ghazni`: expected subregion vs locality `Wuleswali Ajristan` stays negative.
		const ajristanEx = extractCandidateListExample(
			ajristanCase,
			{
				lat: 33.4,
				lon: 67.2,
				countryCode: "AF",
				resolution_tier: "admin",
				locality: "Ajristan",
				street: null,
				postcode: null,
				region: "Ghazni",
				hierarchy: [],
				candidates: [
					{
						name: "Wuleswali Ajristan",
						tag: "locality",
						value: "Ajristan",
						placetype: "locality",
						lat: 33.4,
						lon: 67.2,
						countryCode: "AF",
						placeID: "wof:1242672951",
						score: 5,
					},
				],
			},
			baseTruth,
			[],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, ajristanCase) }
		)

		expect(ajristanEx.positiveCandidateIndices).toEqual([])
		expect(ajristanEx.isMissingGold).toBe(true)

		// 5. `Upati, KwaZulu-Natal`: expected venue `Upati` vs locality `Opati` stays negative.
		const upatiEx = extractCandidateListExample(
			upatiCase,
			{
				lat: -28.2,
				lon: 31.3,
				countryCode: "ZA",
				resolution_tier: "admin",
				locality: "Upati",
				street: null,
				postcode: null,
				region: "KwaZulu-Natal",
				hierarchy: [],
				candidates: [
					{
						name: "Opati",
						tag: "locality",
						value: "Upati",
						placetype: "locality",
						lat: -28.2,
						lon: 31.3,
						countryCode: "ZA",
						placeID: "wof:1293892555",
						score: 4.8,
					},
				],
			},
			baseTruth,
			[],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, upatiCase) }
		)

		expect(upatiEx.positiveCandidateIndices).toEqual([])
		expect(upatiEx.isMissingGold).toBe(true)

		// 6. Missing coordinate distance with truth coordinates mustn't pass radius silently.
		const missingDistEx = extractCandidateListExample(
			moselleCase,
			{
				lat: null,
				lon: null,
				countryCode: "US",
				resolution_tier: "admin",
				locality: "Մոզել",
				street: null,
				postcode: null,
				region: "North Dakota",
				hierarchy: [],
				candidates: [],
			},
			{ ...baseTruth, truthLat: 46.23, truthLon: -96.95, coordinateToleranceM: 5000 },
			[
				{
					recordID: 1_276_677_887,
					id: "wof:1276677887",
					name: "Moselle",
					countryCode: "US",
					placetype: "locality",
					lat: null,
					lon: null,
					embedCosine: 0.9,
				},
			],
			{ aliasVerificationIndex: filterWOFAliasIndexForCase(fullAliasIndex, moselleCase) }
		)

		expect(missingDistEx.positiveCandidateIndices).toEqual([])
		expect(missingDistEx.quarantinedCandidateIndices).toEqual([0])
		expect(missingDistEx.quarantineReasons).toContain("missing_measured_distance")

		// Bidirectional label diff tracks newly positive aliases and newly negative mismatches.
		const diff = auditGoldLabelDiff([moselleEx, vilaNovaEx, yemenEx, ajristanEx, upatiEx, missingDistEx])

		expect(diff.newlyPositiveCandidates).toBe(1) // Moselle verified alias
		expect(diff.newlyNegativeCandidates).toBe(1) // Yemen cross-region rejected
		expect(diff.quarantinedCandidateCount).toBe(1) // missing measured distance
		expect(diff.sampleNewlyPositiveCaseIDs).toContain("us:exonym:moselle")
		expect(diff.sampleNewlyNegativeCaseIDs).toContain("ye:al-jawf")
	})

	it("splits calibration across connected entity groups, disables FIX on insufficient support without threshold 1.0 leak, and compares equal vs row query weighting", () => {
		// 1. Connected entity group split keeps alias-linked and text-linked rows strictly in one fold.
		const groupedExamples: CandidateListExample[] = [
			...makeSyntheticExamples("grp", 16),
			{
				...makeSyntheticExamples("linked", 1)[0]!,
				caseID: "linked:a",
				entityGroupID: "ent:alpha",
				linkedAliasGroupIDs: ["alias:shared-1"],
				input: "123 Shared Street, Redmond WA",
			},
			{
				...makeSyntheticExamples("linked", 1)[0]!,
				caseID: "linked:b",
				entityGroupID: "ent:beta",
				linkedAliasGroupIDs: ["alias:shared-1"],
				input: "456 Different Street, Redmond WA",
			},
			{
				...makeSyntheticExamples("linked", 1)[0]!,
				caseID: "linked:c",
				entityGroupID: "ent:gamma",
				linkedAliasGroupIDs: [],
				input: "123 Shared Street, Redmond WA", // identical folded input links to linked:a & linked:b
			},
		]

		const { fitFold, selectFold, fitClusterCount, selectClusterCount } = splitCalibrationByEntityGroups(groupedExamples)

		expect(fitClusterCount).toBeGreaterThan(0)
		expect(selectClusterCount).toBeGreaterThan(0)
		expect(fitFold.length + selectFold.length).toBe(groupedExamples.length)

		const fitIDs = new Set(fitFold.map((e) => e.caseID))
		const selectIDs = new Set(selectFold.map((e) => e.caseID))
		const linkedInFit = ["linked:a", "linked:b", "linked:c"].filter((id) => fitIDs.has(id)).length
		const linkedInSelect = ["linked:a", "linked:b", "linked:c"].filter((id) => selectIDs.has(id)).length

		// All three connected cases must stay in the exact same fold (zero cross-fold entity leakage).
		expect(linkedInFit === 3 || linkedInSelect === 3).toBe(true)
		expect(linkedInFit === 0 || linkedInSelect === 0).toBe(true)

		// 2. Insufficient support disables automatic FIX explicitly (`allowFix: false`, `fixThreshold: null`).
		// It emits 0 FIXes even when isotonic reaches 1.0.
		const train = makeSyntheticExamples("tr-insuf", 60)
		const calSmall = makeSyntheticExamples("ca-insuf", 12) // only ~4 positives in selectFold (< minFixSupportCount=20)
		const dev = makeSyntheticExamples("dv-insuf", 30)

		const disabledRun = trainAndCalibrateRanker(train, calSmall, {
			gbtOpts: { rounds: 16, depth: 3, lr: 0.2, minLeaf: 2 },
			calibrationOpts: { minFixSupportCount: 20 },
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
		})

		expect(disabledRun.calibrationReport.allowFix).toBe(false)
		expect(disabledRun.calibrationReport.fixThreshold).toBeNull()
		expect(disabledRun.calibrationReport.achievedFixPrecision).toBeNull()
		expect(disabledRun.artifact.allowFix).toBe(false)
		expect(disabledRun.artifact.fixThreshold).toBeNull()
		expect(disabledRun.artifact.provenance.lockedPrecisionAtFixThreshold).toBeNull()

		const disabledDevEval = evaluateRankerOnExamples(disabledRun.artifact, dev)

		expect(disabledDevEval.fixCount).toBe(0)
		expect(disabledDevEval.fixPrecision).toBeNull()

		// Confirm directly on a high-confidence positive query that rankCandidatesWithGBDT emits CONFIRM (`fix_disabled`).
		const positiveDev = dev.find((ex) => !ex.isMissingGold)!
		const scoredDisabled = rankCandidatesWithGBDT(disabledRun.artifact, positiveDev.query, positiveDev.candidates)

		expect(scoredDisabled.action).not.toBe(LearnedRankerAction.Fix)

		if (scoredDisabled.action === LearnedRankerAction.Confirm) {
			expect(scoredDisabled.decisionReason).toBe(LearnedRankerDecisionReason.FixDisabled)
		}

		// 3. Full-policy calibration blocks unresolved-premise non-premise winners from counting as FIX.
		const unresolvedCal = makeSyntheticExamples("ca-unres", 40).map((ex) => ({
			...ex,
			query: { ...ex.query, hasUnresolvedPremise: true },
			candidates: ex.candidates.map((c) => ({ ...c, placetype: "locality" })),
		}))

		const unresolvedCalReport = calibrateRankerModel(disabledRun.artifact.model, unresolvedCal, {
			minFixSupportCount: 5,
		})

		expect(unresolvedCalReport.allowFix).toBe(false)
		expect(unresolvedCalReport.fixThreshold).toBeNull()
		expect(unresolvedCalReport.achievedFixPrecision).toBeNull()

		// 4. Equal-weight-per-query gives every eligible query total weight 1.0 regardless of list length.
		const shortQuery: CandidateListExample = makeSyntheticExamples("short", 1)[0]!

		const longQuery: CandidateListExample = {
			...makeSyntheticExamples("long", 2)[1]!,
			candidates: Array.from({ length: 10 }, (_, idx) => ({
				id: `c:${idx}`,
				name: idx === 0 ? "Redmond" : `Other${idx}`,
				placetype: "locality",
				countryCode: "US",
				baseScore: 5 - idx * 0.2,
			})),
			positiveCandidateIndices: [0],
			isMissingGold: false,
		}

		const equalMatrix = buildRankerTrainingMatrix([shortQuery, longQuery], {
			queryWeighting: RankerQueryWeighting.Equal,
		})

		const shortRowCount = shortQuery.candidates.length + 1
		const longRowCount = longQuery.candidates.length + 1
		const shortWeightSum = equalMatrix.w.slice(0, shortRowCount).reduce((sum, val) => sum + val, 0)
		const longWeightSum = equalMatrix.w.slice(shortRowCount, shortRowCount + longRowCount).reduce((s, v) => s + v, 0)

		expect(equalMatrix.queryWeighting).toBe(RankerQueryWeighting.Equal)
		expect(shortWeightSum).toBeCloseTo(1, 10)
		expect(longWeightSum).toBeCloseTo(1, 10)

		// 5. The query-weighting comparison and evaluation report list-length and missing-gold breakdowns.
		const comparison = compareQueryWeightingModes(
			makeSyntheticExamples("tr-cmp", 60),
			makeSyntheticExamples("ca-cmp", 60),
			[...makeSyntheticExamples("dv-cmp", 30), longQuery],
			{
				gbtOpts: { rounds: 12, depth: 3, lr: 0.2, minLeaf: 2 },
				trainSplitSHA256: "a".repeat(64),
				calibrationSplitSHA256: "b".repeat(64),
			}
		)

		expect(comparison.equal.evaluation.byCandidateListLength["1"]?.total).toBeGreaterThan(0)
		expect(comparison.equal.evaluation.byCandidateListLength["2-3"]?.total).toBeGreaterThan(0)
		expect(comparison.equal.evaluation.byCandidateListLength["8+"]?.total).toBe(1)
		expect(comparison.equal.evaluation.byMissingGoldStatus.has_gold.total).toBeGreaterThan(0)
		expect(comparison.equal.evaluation.byMissingGoldStatus.missing_gold_or_abstain.total).toBeGreaterThan(0)
		expect(comparison.row.evaluation.totalQueries).toBe(comparison.equal.evaluation.totalQueries)
	})

	it("filters non-zero-ODbL rows with exact counts while keeping verifyRankerTrainingZeroODbL fail-closed", () => {
		const makeRow = (overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase => ({
			caseID: "golden:us:1",
			source: "golden-v0.1.3-us",
			input: "Redmond, WA 98052",
			country: "US",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: "ent:us:1",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: ["wof:101729803"],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: { locality: "Redmond", region: "WA", postcode: "98052" },
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: null,
			...overrides,
		})

		const rows: CorrectionEvalCase[] = [
			makeRow({
				caseID: "wof-script-expansion:arabic:101921351",
				source: "wof-script-expansion",
				entityGroupID: "wof:101921351",
				acceptableRecordIDs: ["wof:101921351"],
				notes: "placetype=locality; wof_zero_odbl=true",
			}),
			makeRow({
				caseID: "gauntlet:ao-cs-huambo",
				source: "gauntlet-regression",
				entityGroupID: "gauntlet:ao-cs-huambo",
			}),
			makeRow({ caseID: "jp-overture-gold:0", source: "jp-overture-gold", entityGroupID: "jp-overture:100-0001:0" }),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:overture:overture-000a578b50b2",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "overture:overture-000a578b50b2",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:overture-latam:overture-004b3c11a210",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "overture-latam:overture-004b3c11a210",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:osm-ae:osm-4b98280eec78",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "osm-ae:osm-4b98280eec78",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:rendered-pk-register:synth-pk-register-02eae1c60c4c",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "rendered-pk-register:synth-pk-register-02eae1c60c4c",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:rendered-bd-register:synth-bd-register-0150540494cf",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "rendered-bd-register:synth-bd-register-0150540494cf",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "heldout-dev-v0.8.18.v4:spliced-sub-venue:spliced-sub-venue-012e48814723",
				source: "heldout-dev-v0.8.18.v4",
				entityGroupID: "spliced-sub-venue:spliced-sub-venue-012e48814723",
				acceptableRecordIDs: [],
			}),
			makeRow({
				caseID: "custom:record-id-check",
				source: "golden-v0.1.3-us",
				entityGroupID: "ent:record-id-check",
				acceptableRecordIDs: ["overture:8827432997701"],
			}),
		]

		const filtered = filterZeroODbLRankerSplit(rows)

		expect(filtered.kept.map((row) => row.caseID)).toEqual([
			"wof-script-expansion:arabic:101921351",
			"gauntlet:ao-cs-huambo",
		])

		expect(filtered.report.inputCount).toBe(10)
		expect(filtered.report.keptCount).toBe(2)
		expect(filtered.report.droppedCount).toBe(8)

		expect(filtered.report.droppedBySource).toEqual({
			"heldout-dev-v0.8.18.v4": 6,
			"golden-v0.1.3-us": 1,
			"jp-overture-gold": 1,
		})

		expect(filtered.report.droppedByReason).toEqual({
			"acceptable_record_id_odbl:overture": 1,
			"case_id_odbl:overture": 1,
			"case_id_odbl:overture-latam": 1,
			"odbl_source:jp-overture-gold": 1,
			"row_origin:osm": 1,
			"row_origin:rendered-bd-register": 1,
			"row_origin:rendered-pk-register": 1,
			"row_origin:spliced-sub-venue": 1,
		})

		// verifyRankerTrainingZeroODbL stays strictly fail-closed if any ODbL row or candidate slips past filtering.
		const clean = makeSyntheticExamples("tr-clean", 4)
		const cleanCal = makeSyntheticExamples("ca-clean", 4)

		expect(() =>
			verifyRankerTrainingZeroODbL(
				[
					...clean,
					{
						...clean[0]!,
						caseID: "heldout-dev-v0.8.18.v4:overture:overture-000a578b50b2",
						source: "heldout-dev-v0.8.18.v4",
						entityGroupID: "overture:overture-000a578b50b2",
					},
				],
				cleanCal
			)
		).toThrow(/ODbL\/OSM provenance/u)

		expect(() =>
			verifyRankerTrainingZeroODbL(
				[
					...clean,
					{
						...clean[0]!,
						caseID: "gauntlet:ao-cs-huambo",
						candidates: [{ ...clean[0]!.candidates[0]!, id: "overture:8827432997701" }],
					},
				],
				cleanCal
			)
		).toThrow(/candidate "overture:8827432997701" carries ODbL\/OSM provenance/u)
	})
})
