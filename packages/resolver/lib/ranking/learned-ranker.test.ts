// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { trainGBT } from "@mailwoman/match/gbt"
import { describe, expect, it } from "vitest"

import {
	applyIsotonicCurve,
	DEFAULT_MIN_DISTINGUISHABILITY_MARGIN,
	detectRankerScript,
	extractRankerFeatureMatrix,
	isCoarseAdminPlacetype,
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_NAMES_V1,
	LEARNED_RANKER_FEATURE_NAMES_V2,
	LEARNED_RANKER_FEATURE_NAMES_V3,
	LEARNED_RANKER_FEATURE_NAMES_V4,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4,
	LearnedRankerAction,
	LearnedRankerDecisionReason,
	normalizeConstrainedDecodeGap,
	rankCandidatesWithGBDT,
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "#ranking/learned-ranker"

function makeSyntheticTrainedArtifact(): LearnedCandidateRankerArtifact {
	const X: number[][] = []
	const y: number[] = []
	const w: number[] = []

	// Positive lists: exact/fuzzy in-scope candidate beats wrong-scope or low-similarity distractors.
	for (let i = 0; i < 40; i++) {
		const query: RankerQueryContext = {
			text: i % 2 === 0 ? "Redmund" : "Saint Etienne",
			countryScope: i % 2 === 0 ? "US" : "FR",
			postcode: i % 2 === 0 ? "98052" : "42000",
		}

		const candidates: RankerCandidateInput[] = [
			{
				id: `distractor:${i}`,
				name: "Completely Different Town",
				countryCode: i % 2 === 0 ? "GB" : "DE",
				baseScore: 5.5,
				population: 500_000,
				postcode: "00000",
				parentAgreement: false,
				postcodeAgreement: false,
				exactMatch: false,
				fuzzyMatch: false,
			},
			{
				id: `gold:${i}`,
				name: i % 2 === 0 ? "Redmond" : "Saint-Étienne",
				countryCode: i % 2 === 0 ? "US" : "FR",
				baseScore: 5.2,
				population: 75_000,
				postcode: i % 2 === 0 ? "98052" : "42000",
				parentAgreement: true,
				postcodeAgreement: true,
				exactMatch: i % 2 !== 0,
				fuzzyMatch: i % 2 === 0,
			},
		]

		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(query, candidates)

		X.push(candidateFeatures[0]!, candidateFeatures[1]!, noMatchFeatures)
		y.push(0, 1, 0)
		w.push(1, 2, 1)
	}

	// Missing-gold / wrong-scope / singleton-mismatch lists where `no_match` must win.
	for (let i = 0; i < 40; i++) {
		const query: RankerQueryContext = {
			text: "Nonexistentville",
			countryScope: "US",
			postcode: "99999",
		}

		const candidates: RankerCandidateInput[] = [
			{
				id: `wrong-scope:${i}`,
				name: "Otherplace",
				countryCode: "CA",
				baseScore: 2,
				population: 1000,
				postcode: "11111",
				parentAgreement: false,
				postcodeAgreement: false,
				exactMatch: false,
				fuzzyMatch: true,
				outsideScope: true,
			},
		]

		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(query, candidates)

		X.push(candidateFeatures[0]!, noMatchFeatures)
		y.push(0, 1)
		w.push(1, 2)
	}

	const model = trainGBT(X, y, w, { rounds: 24, depth: 3, lr: 0.2, minLeaf: 2 })

	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model,
		calibrator: {
			xs: [0, 0.25, 0.5, 0.75, 1],
			ys: [0, 0.2, 0.55, 0.85, 0.99],
		},
		fixThreshold: 0.8,
		confirmThreshold: 0.45,
		provenance: {
			trainedAt: "2026-12-21T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 80,
			trainRowCount: X.length,
			calibrationQueryCount: 20,
			retrieverVersion: null,
			quantizationMode: "none",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.02,
			calibrationBrier: 0.03,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
	}
}

describe("ranking/learned-ranker", () => {
	it("interpolates monotone isotonic calibration curves and clamps out-of-range inputs", () => {
		const curve = { xs: [0.1, 0.5, 0.9], ys: [0.05, 0.6, 0.98] }

		expect(applyIsotonicCurve(curve, -1)).toBeCloseTo(0.05, 6)
		expect(applyIsotonicCurve(curve, 0.1)).toBeCloseTo(0.05, 6)
		expect(applyIsotonicCurve(curve, 0.3)).toBeCloseTo(0.325, 6)
		expect(applyIsotonicCurve(curve, 0.9)).toBeCloseTo(0.98, 6)
		expect(applyIsotonicCurve(curve, 2)).toBeCloseTo(0.98, 6)
	})

	it("validates artifact schema versions, thresholds, and zero-ODbL attestation", () => {
		const valid = makeSyntheticTrainedArtifact()

		expect(validateLearnedRankerArtifact(valid)).toEqual(valid)

		expect(() => validateLearnedRankerArtifact({ ...valid, version: 99 })).toThrow(/version/iu)

		expect(() =>
			validateLearnedRankerArtifact({
				...valid,
				provenance: { ...valid.provenance, zeroODbLAttested: false },
			})
		).toThrow(/zeroODbLAttested/iu)

		expect(() =>
			validateLearnedRankerArtifact({
				...valid,
				fixThreshold: 0.5,
				confirmThreshold: 0.8,
			})
		).toThrow(/confirmThreshold/iu)
	})

	it("promotes the in-scope high-similarity candidate over a higher-population distractor and emits FIX", () => {
		const artifact = makeSyntheticTrainedArtifact()

		const result = rankCandidatesWithGBDT(artifact, { text: "Redmund", countryScope: "US", postcode: "98052" }, [
			{
				id: "wrong:1",
				name: "Completely Different Town",
				countryCode: "GB",
				baseScore: 5.5,
				population: 500_000,
				postcode: "00000",
				parentAgreement: false,
				postcodeAgreement: false,
				exactMatch: false,
				fuzzyMatch: false,
			},
			{
				id: "wof:redmond",
				name: "Redmond",
				countryCode: "US",
				baseScore: 5.2,
				population: 75_000,
				postcode: "98052",
				parentAgreement: true,
				postcodeAgreement: true,
				exactMatch: false,
				fuzzyMatch: true,
			},
		])

		expect(result.abstained).toBe(false)
		expect(result.action).toBe(LearnedRankerAction.Fix)
		expect(result.winner?.id).toBe("wof:redmond")
		expect(result.changedTop1).toBe(true)
		expect(artifact.fixThreshold).not.toBeNull()
		expect(result.calibratedConfidence).toBeGreaterThanOrEqual(artifact.fixThreshold!)
		expect(result.scoreMarginOverNoMatch).toBeGreaterThan(0)
	})

	it("abstains via the explicit no_match option on wrong-scope singleton mismatches and empty candidate lists", () => {
		const artifact = makeSyntheticTrainedArtifact()

		const mismatch = rankCandidatesWithGBDT(
			artifact,
			{ text: "Nonexistentville", countryScope: "US", postcode: "99999" },
			[
				{
					id: "wrong:singleton",
					name: "Otherplace",
					countryCode: "CA",
					baseScore: 2,
					population: 1000,
					postcode: "11111",
					parentAgreement: false,
					postcodeAgreement: false,
					exactMatch: false,
					fuzzyMatch: true,
					outsideScope: true,
				},
			]
		)

		expect(mismatch.abstained).toBe(true)
		expect(mismatch.action).toBe(LearnedRankerAction.Abstain)
		expect(mismatch.winner).toBeNull()
		expect(mismatch.noMatchProbability).toBeGreaterThan(0.5)

		const empty = rankCandidatesWithGBDT(artifact, { text: "Empty", countryScope: "US" }, [])

		expect(empty.abstained).toBe(true)
		expect(empty.action).toBe(LearnedRankerAction.Abstain)
		expect(empty.decisionReason).toBe(LearnedRankerDecisionReason.EmptyCandidates)
		expect(empty.winner).toBeNull()
	})

	it("accepts spatial-prior bridge fields without changing schema v1 feature vectors", () => {
		const query: RankerQueryContext = { text: "Redmond", countryScope: "US", postcode: "98052" }

		const plain: RankerCandidateInput = {
			id: "wof:redmond",
			name: "Redmond",
			countryCode: "US",
			baseScore: 5.2,
			population: 75_000,
			postcode: "98052",
			exactMatch: true,
		}

		const withSpatialBridge: RankerCandidateInput = {
			...plain,
			lat: 47.674,
			lon: -122.1215,
			h3Cell: "8828d54289fffff",
			spatialContext: { ghslBuiltUpDensity: 0.72, tesseraUrbanScore: 0.88 },
		}

		const plainFeatures = extractRankerFeatureMatrix(query, [plain])
		const bridgeFeatures = extractRankerFeatureMatrix(query, [withSpatialBridge])

		expect(bridgeFeatures).toEqual(plainFeatures)
	})

	it("refuses FIX and emits CONFIRM with low_distinguishability_margin when top-1 and top-2 calibrated probabilities are close", () => {
		const base = makeSyntheticTrainedArtifact()

		// Calibrator maps two near-tied candidates (~0.50 vs ~0.49 softmax prob) to 0.98 and 0.97,
		// matching UK Address Matcher's `14 Oak Street 98%` vs `14 Oak Avenue 97%` distinguishability rule.
		const closePairArtifact: LearnedCandidateRankerArtifact = {
			...base,
			model: {
				base: 0,
				lr: 1,
				trees: [
					// Feature 0 is `isNoMatch`: push `no_match` logit low so both real candidates beat `no_match`.
					{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -4 } },
					// Feature 2 is `rankIndex`: give candidate 0 a tiny logit lead over candidate 1.
					{ f: 2, thr: 0.25, lo: { leaf: 0.04 }, hi: { leaf: 0 } },
				],
			},
			calibrator: {
				xs: [0, 0.45, 0.49, 0.51, 1],
				ys: [0, 0.95, 0.97, 0.98, 0.99],
			},
			fixThreshold: 0.9,
			confirmThreshold: 0.5,
			minDistinguishabilityMargin: DEFAULT_MIN_DISTINGUISHABILITY_MARGIN,
		}

		expect(validateLearnedRankerArtifact(closePairArtifact)).toEqual(closePairArtifact)

		const closeResult = rankCandidatesWithGBDT(
			closePairArtifact,
			{ text: "14 Oak", countryScope: "GB", isStreet: true },
			[
				{ id: "street:oak-st", name: "14 Oak Street", placetype: "street", countryCode: "GB", baseScore: 5 },
				{ id: "street:oak-ave", name: "14 Oak Avenue", placetype: "street", countryCode: "GB", baseScore: 4.98 },
			]
		)

		expect(closePairArtifact.fixThreshold).not.toBeNull()
		expect(closeResult.calibratedConfidence).toBeGreaterThanOrEqual(closePairArtifact.fixThreshold!)
		expect(closeResult.calibratedMarginToSecond).toBeLessThan(DEFAULT_MIN_DISTINGUISHABILITY_MARGIN)
		expect(closeResult.action).toBe(LearnedRankerAction.Confirm)
		expect(closeResult.decisionReason).toBe(LearnedRankerDecisionReason.LowDistinguishabilityMargin)
		expect(closeResult.ranked.map((entry) => entry.id)).toEqual(["street:oak-st", "street:oak-ave"])
	})

	it("validates allowedScripts and minDistinguishabilityMargin and detects dominant writing scripts", () => {
		const valid = makeSyntheticTrainedArtifact()

		expect(
			validateLearnedRankerArtifact({
				...valid,
				minDistinguishabilityMargin: 0.15,
				allowedScripts: ["Latin", "Cyrillic", "Japanese", "Arabic", "Han"],
			})
		).toBeDefined()

		expect(() => validateLearnedRankerArtifact({ ...valid, minDistinguishabilityMargin: -0.1 })).toThrow(
			/minDistinguishabilityMargin/iu
		)

		const invalidScripts: unknown = { ...valid, allowedScripts: [""] }

		expect(() => validateLearnedRankerArtifact(invalidScripts)).toThrow(/allowedScripts/iu)

		expect(detectRankerScript("15860 NE One Microsoft Way, Redmond WA")).toBe("Latin")
		expect(detectRankerScript("Москва, Тверская улица, 12")).toBe("Cyrillic")
		expect(detectRankerScript("〒100-0005 東京都千代田区丸の内")).toBe("Japanese")
		expect(detectRankerScript("600, النعيمية")).toBe("Arabic")
		expect(detectRankerScript("北京市朝阳区建国门外大街1号")).toBe("Han")
		expect(detectRankerScript("กรุงเทพมหานคร 10200")).toBe("Thai")
		expect(detectRankerScript("12345")).toBe("Numeric")
	})

	it("clamps embedCosine to [-1, 1] and rounds to 1e-3 to eliminate int8 quantization jitter", () => {
		const query: RankerQueryContext = { text: "Redmond", countryScope: "US" }

		const jittered = extractRankerFeatureMatrix(query, [
			{ id: "a", name: "Redmond", placetype: "locality", countryCode: "US", baseScore: 5, embedCosine: 1.0007 },
			{ id: "b", name: "Redmond", placetype: "locality", countryCode: "US", baseScore: 4, embedCosine: -1.0004 },
		])

		const exact = extractRankerFeatureMatrix(query, [
			{ id: "a", name: "Redmond", placetype: "locality", countryCode: "US", baseScore: 5, embedCosine: 1 },
			{ id: "b", name: "Redmond", placetype: "locality", countryCode: "US", baseScore: 4, embedCosine: -1 },
		])

		expect(jittered.candidateFeatures[0]?.[18]).toBe(1)
		expect(jittered.candidateFeatures[1]?.[18]).toBe(-1)
		expect(jittered.noMatchFeatures[18]).toBe(1)
		expect(jittered).toEqual(exact)
	})

	it("extracts schema v4 isDisputedCoordinate feature, downgrades disputed FIX to CONFIRM, and preserves v1, v2, v3, and v4 artifact compatibility", () => {
		expect(LEARNED_RANKER_FEATURE_SCHEMA_VERSION).toBe(5)
		expect(LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4).toBe(4)
		expect(LEARNED_RANKER_FEATURE_NAMES).toHaveLength(31)
		expect(LEARNED_RANKER_FEATURE_NAMES_V4).toHaveLength(26)
		expect(LEARNED_RANKER_FEATURE_NAMES_V3).toHaveLength(25)
		expect(LEARNED_RANKER_FEATURE_NAMES_V2).toHaveLength(23)
		expect(LEARNED_RANKER_FEATURE_NAMES_V1).toHaveLength(21)
		expect(LEARNED_RANKER_FEATURE_NAMES_V4[25]).toBe("isDisputedCoordinate")
		expect(LEARNED_RANKER_FEATURE_NAMES[25]).toBe("isDisputedCoordinate")

		expect(LEARNED_RANKER_FEATURE_NAMES.slice(26)).toEqual([
			"isCrossScriptExonymMatch",
			"isOrthographicVariantFoldMatch",
			"isCrossScriptTransliteration",
			"scriptNormalizedEditRatio",
			"inputIsValidInGazetteer",
		])

		expect(isCoarseAdminPlacetype("country")).toBe(true)
		expect(isCoarseAdminPlacetype("macroregion")).toBe(true)
		expect(isCoarseAdminPlacetype("region")).toBe(true)
		expect(isCoarseAdminPlacetype("dependency")).toBe(true)
		expect(isCoarseAdminPlacetype("locality")).toBe(false)
		expect(normalizeConstrainedDecodeGap(0, 3)).toBe(0)
		expect(normalizeConstrainedDecodeGap(0.001, 2)).toBe(0)
		expect(normalizeConstrainedDecodeGap(-6, 2)).toBe(-3)
		expect(normalizeConstrainedDecodeGap(-100, 2)).toBe(-10)

		const v4Matrix = extractRankerFeatureMatrix(
			{ text: "Redmond", countryScope: "US", hasUnresolvedPremise: true },
			[
				{
					id: "wof:us",
					name: "United States",
					placetype: "country",
					countryCode: "US",
					baseScore: 8,
					constrainedDecodeGap: -14,
					hasConstrainedDecodeSignal: true,
					isDisputedCoordinate: true,
				},
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5,
					constrainedDecodeGap: 0,
					hasConstrainedDecodeSignal: true,
					isDisputedCoordinate: false,
				},
				{
					id: "wof:no-signal",
					name: "Redondo",
					placetype: "locality",
					countryCode: "US",
					baseScore: 4,
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 }
		)

		expect(v4Matrix.candidateFeatures[0]).toHaveLength(26)
		expect(v4Matrix.candidateFeatures[0]?.[21]).toBe(1) // hasUnresolvedPremise
		expect(v4Matrix.candidateFeatures[0]?.[22]).toBe(1) // isCoarseAdmin (`country`)
		expect(v4Matrix.candidateFeatures[0]?.[23]).toBe(-10) // constrainedDecodeGap clamped to -10
		expect(v4Matrix.candidateFeatures[0]?.[24]).toBe(1) // hasConstrainedDecodeSignal
		expect(v4Matrix.candidateFeatures[0]?.[25]).toBe(1) // isDisputedCoordinate
		expect(v4Matrix.candidateFeatures[1]?.[21]).toBe(1) // hasUnresolvedPremise
		expect(v4Matrix.candidateFeatures[1]?.[22]).toBe(0) // isCoarseAdmin (`locality`)
		expect(v4Matrix.candidateFeatures[1]?.[23]).toBe(0) // constrainedDecodeGap
		expect(v4Matrix.candidateFeatures[1]?.[24]).toBe(1) // hasConstrainedDecodeSignal
		expect(v4Matrix.candidateFeatures[1]?.[25]).toBe(0) // isDisputedCoordinate = 0
		expect(v4Matrix.candidateFeatures[2]?.[23]).toBe(0) // absent cached emissions
		expect(v4Matrix.candidateFeatures[2]?.[24]).toBe(0) // hasConstrainedDecodeSignal = 0
		expect(v4Matrix.candidateFeatures[2]?.[25]).toBe(0) // default isDisputedCoordinate = 0
		expect(v4Matrix.noMatchFeatures).toHaveLength(26)
		expect(v4Matrix.noMatchFeatures[21]).toBe(1)
		expect(v4Matrix.noMatchFeatures[22]).toBe(1)
		expect(v4Matrix.noMatchFeatures[23]).toBe(0) // no_match constrainedDecodeGap = 0
		expect(v4Matrix.noMatchFeatures[24]).toBe(0) // no_match hasConstrainedDecodeSignal = 0
		expect(v4Matrix.noMatchFeatures[25]).toBe(0) // no_match isDisputedCoordinate = 0

		// Legacy v1 artifact validates and scores using 21-column v1 vectors without error.
		const baseV4 = makeSyntheticTrainedArtifact()

		const legacyV1Artifact: LearnedCandidateRankerArtifact = {
			...baseV4,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES_V1],
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -2 } }],
			},
		}

		expect(validateLearnedRankerArtifact(legacyV1Artifact)).toEqual(legacyV1Artifact)

		const v1Scored = rankCandidatesWithGBDT(
			legacyV1Artifact,
			{ text: "Redmond", countryScope: "US", hasUnresolvedPremise: true },
			[
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5,
					constrainedDecodeGap: -2.5,
					hasConstrainedDecodeSignal: true,
				},
			]
		)

		expect(v1Scored.ranked[0]?.features).toHaveLength(21)
		expect(v1Scored.abstained).toBe(false)

		// Legacy v2 artifact validates and scores using 23-column v2 vectors without error.
		const legacyV2Artifact: LearnedCandidateRankerArtifact = {
			...baseV4,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES_V2],
			model: {
				base: 0,
				lr: 1,
				trees: [
					{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -2 } },
					{ f: 22, thr: 0.5, lo: { leaf: 1 }, hi: { leaf: -3 } },
				],
			},
		}

		expect(validateLearnedRankerArtifact(legacyV2Artifact)).toEqual(legacyV2Artifact)

		const v2Scored = rankCandidatesWithGBDT(
			legacyV2Artifact,
			{ text: "Redmond", countryScope: "US", hasUnresolvedPremise: true },
			[
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5,
					constrainedDecodeGap: -2.5,
					hasConstrainedDecodeSignal: true,
				},
			]
		)

		expect(v2Scored.ranked[0]?.features).toHaveLength(23)
		expect(v2Scored.abstained).toBe(false)

		// Legacy v3 artifact validates and scores using 25-column v3 vectors without error.
		const legacyV3Artifact: LearnedCandidateRankerArtifact = {
			...baseV4,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES_V3],
			model: {
				base: 0,
				lr: 1,
				trees: [
					{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -2 } },
					{ f: 24, thr: 0.5, lo: { leaf: 0 }, hi: { leaf: 1 } },
				],
			},
		}

		expect(validateLearnedRankerArtifact(legacyV3Artifact)).toEqual(legacyV3Artifact)

		const v3Scored = rankCandidatesWithGBDT(
			legacyV3Artifact,
			{ text: "Redmond", countryScope: "US", hasUnresolvedPremise: true },
			[
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5,
					constrainedDecodeGap: 0,
					hasConstrainedDecodeSignal: true,
					isDisputedCoordinate: false,
				},
			]
		)

		expect(v3Scored.ranked[0]?.features).toHaveLength(25)
		expect(v3Scored.abstained).toBe(false)

		// A disputed top candidate never emits automatic FIX.
		// It downgrades to CONFIRM with disputed_source_coordinates.
		const highConfidenceV4Artifact: LearnedCandidateRankerArtifact = {
			...baseV4,
			featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4,
			featureNames: [...LEARNED_RANKER_FEATURE_NAMES_V4],
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: 3 }, hi: { leaf: -3 } }],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
		}

		expect(validateLearnedRankerArtifact(highConfidenceV4Artifact)).toEqual(highConfidenceV4Artifact)

		const undisputedResult = rankCandidatesWithGBDT(
			highConfidenceV4Artifact,
			{ text: "Main St", countryScope: "US", isStreet: true },
			[
				{
					id: "ap:1",
					name: "Main St",
					placetype: "address_point",
					countryCode: "US",
					baseScore: 9,
					isDisputedCoordinate: false,
				},
			]
		)

		expect(undisputedResult.action).toBe(LearnedRankerAction.Fix)
		expect(undisputedResult.decisionReason).toBe(LearnedRankerDecisionReason.HighConfidenceFix)

		const disputedResult = rankCandidatesWithGBDT(
			highConfidenceV4Artifact,
			{ text: "Main St", countryScope: "US", isStreet: true },
			[
				{
					id: "ap:1",
					name: "Main St",
					placetype: "address_point",
					countryCode: "US",
					baseScore: 9,
					isDisputedCoordinate: true,
				},
			]
		)

		expect(disputedResult.action).toBe(LearnedRankerAction.Confirm)
		expect(disputedResult.decisionReason).toBe(LearnedRankerDecisionReason.DisputedSourceCoordinates)
		expect(disputedResult.ranked[0]?.features).toHaveLength(26)
		expect(disputedResult.ranked[0]?.features[25]).toBe(1)
	})

	it("refuses FIX on unresolved non-premise targets, outside-scope hits, missing evidence, and disabled FIX even when isotonic reaches 1.0", () => {
		const base = makeSyntheticTrainedArtifact()

		// Artifact whose isotonic curve reaches 1.0 and gives candidate 0 high raw margin over no_match.
		const perfectCurveArtifact: LearnedCandidateRankerArtifact = {
			...base,
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: 4 }, hi: { leaf: -4 } }],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.7, 1] },
			allowFix: true,
			fixThreshold: 0.9,
			confirmThreshold: 0.4,
		}

		// 1. Unresolved premise with non-premise top candidate (`locality` or `postalcode`)
		// demotes FIX to CONFIRM.
		const unresolvedLocality = rankCandidatesWithGBDT(
			perfectCurveArtifact,
			{ text: "DN2 4PE", countryScope: "GB", postcode: "DN2 4PE", hasUnresolvedPremise: true },
			[
				{
					id: "codepoint:9700000422767",
					name: "DN24PE",
					placetype: "postalcode",
					countryCode: "GB",
					baseScore: 7.5,
					postcode: "DN24PE",
				},
			]
		)

		expect(unresolvedLocality.action).toBe(LearnedRankerAction.Confirm)
		expect(unresolvedLocality.decisionReason).toBe(LearnedRankerDecisionReason.UnresolvedPremise)

		// Premise-level top candidate (`address_point`) still qualifies for FIX when unresolved premise flag is true.
		const premiseCandidate = rankCandidatesWithGBDT(
			perfectCurveArtifact,
			{ text: "15860 NE One Microsoft Way", countryScope: "US", isStreet: true, hasUnresolvedPremise: true },
			[
				{
					id: "nad:1",
					name: "15860 NE One Microsoft Way",
					placetype: "address_point",
					countryCode: "US",
					baseScore: 9,
				},
			]
		)

		expect(premiseCandidate.action).toBe(LearnedRankerAction.Fix)
		expect(premiseCandidate.decisionReason).toBe(LearnedRankerDecisionReason.HighConfidenceFix)

		// 2. Outside-scope or cross-country top candidate demotes FIX -> CONFIRM with `outside_scope`.
		const outsideScope = rankCandidatesWithGBDT(perfectCurveArtifact, { text: "Paris", countryScope: "US" }, [
			{
				id: "wof:101751119",
				name: "Paris",
				placetype: "locality",
				countryCode: "FR",
				baseScore: 8,
				outsideScope: true,
			},
		])

		expect(outsideScope.action).toBe(LearnedRankerAction.Confirm)
		expect(outsideScope.decisionReason).toBe(LearnedRankerDecisionReason.OutsideScope)

		const crossCountry = rankCandidatesWithGBDT(perfectCurveArtifact, { text: "Paris", countryScope: "US" }, [
			{
				id: "wof:101751119",
				name: "Paris",
				placetype: "locality",
				countryCode: "FR",
				baseScore: 8,
			},
		])

		expect(crossCountry.action).toBe(LearnedRankerAction.Confirm)
		expect(crossCountry.decisionReason).toBe(LearnedRankerDecisionReason.OutsideScope)

		// 3. Candidate lacking scoring evidence (`baseScore: null` and no `embedCosine`) refuses FIX.
		const missingEvidence = rankCandidatesWithGBDT(perfectCurveArtifact, { text: "Redmond", countryScope: "US" }, [
			{
				id: "wof:101729803",
				name: "Redmond",
				placetype: "locality",
				countryCode: "US",
				baseScore: null,
			},
		])

		expect(missingEvidence.action).toBe(LearnedRankerAction.Confirm)
		expect(missingEvidence.decisionReason).toBe(LearnedRankerDecisionReason.MissingRequiredEvidence)

		// 4. Explicit `allowFix: false` (`fixThreshold: null` or `1`)
		// never emits FIX even when calibratedConfidence reaches 1.0.
		const disabledNullThreshold: LearnedCandidateRankerArtifact = {
			...perfectCurveArtifact,
			allowFix: false,
			fixThreshold: null,
			provenance: { ...perfectCurveArtifact.provenance, lockedPrecisionAtFixThreshold: null },
		}

		expect(validateLearnedRankerArtifact(disabledNullThreshold)).toEqual(disabledNullThreshold)

		const disabledOneThreshold: LearnedCandidateRankerArtifact = {
			...perfectCurveArtifact,
			allowFix: false,
			fixThreshold: 1,
		}

		expect(validateLearnedRankerArtifact(disabledOneThreshold)).toEqual(disabledOneThreshold)

		// `fixThreshold: null` without `allowFix: false` is refused by artifact validation.
		expect(() =>
			validateLearnedRankerArtifact({
				...perfectCurveArtifact,
				allowFix: true,
				fixThreshold: null,
			})
		).toThrow(/fixThreshold/iu)

		for (const disabledArtifact of [disabledNullThreshold, disabledOneThreshold]) {
			const result = rankCandidatesWithGBDT(disabledArtifact, { text: "Redmond", countryScope: "US" }, [
				{
					id: "wof:101729803",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 8,
				},
			])

			expect(result.calibratedConfidence).toBeCloseTo(1, 3)
			expect(result.action).toBe(LearnedRankerAction.Confirm)
			expect(result.decisionReason).toBe(LearnedRankerDecisionReason.FixDisabled)
		}
	})

	it("folds Han Traditional/Simplified variants separately from Japanese and computes Korean Jamo edit similarity", () => {
		const weightedEditIdx = LEARNED_RANKER_FEATURE_NAMES.indexOf("weightedEditSim")
		const exactMatchIdx = LEARNED_RANKER_FEATURE_NAMES.indexOf("exactNameMatch")

		const cnMatrix = extractRankerFeatureMatrix({ text: "廣州市", countryScope: "CN" }, [
			{ id: "wof:gz", name: "广州市", countryCode: "CN", baseScore: 5 },
		])

		expect(cnMatrix.candidateFeatures[0]).toHaveLength(LEARNED_RANKER_FEATURE_NAMES.length)
		expect(cnMatrix.candidateFeatures[0]![exactMatchIdx]).toBe(1)
		expect(cnMatrix.candidateFeatures[0]![weightedEditIdx]).toBeCloseTo(1, 6)

		const twMatrix = extractRankerFeatureMatrix({ text: "新竹縣", countryScope: "TW" }, [
			{ id: "wof:hc", name: "新竹县", countryCode: "TW", baseScore: 5 },
		])

		expect(twMatrix.candidateFeatures[0]![exactMatchIdx]).toBe(1)
		expect(twMatrix.candidateFeatures[0]![weightedEditIdx]).toBeCloseTo(1, 6)

		// Japanese shinjitai remains isolated from Chinese Han folding.
		const jpMatrix = extractRankerFeatureMatrix({ text: "東京都澁谷區", countryScope: "JP" }, [
			{ id: "wof:shibuya", name: "東京都渋谷区", countryCode: "JP", baseScore: 5 },
		])

		expect(jpMatrix.candidateFeatures[0]![exactMatchIdx]).toBe(1)
		expect(jpMatrix.candidateFeatures[0]![weightedEditIdx]).toBeCloseTo(1, 6)

		// Korean Hangul similarity operates on NFD Jamo (`1 - 1/3`, `1 - 1/6`, `1 - 5/6`).
		const krSingle = extractRankerFeatureMatrix({ text: "곰", countryScope: "KR" }, [
			{ id: "wof:kr1", name: "공", countryCode: "KR", baseScore: 4 },
		])

		expect(krSingle.candidateFeatures[0]![weightedEditIdx]).toBeCloseTo(2 / 3, 6)

		const krPair = extractRankerFeatureMatrix({ text: "강남", countryScope: "KR" }, [
			{ id: "wof:kr2", name: "강담", countryCode: "KR", baseScore: 4 },
			{ id: "wof:kr3", name: "부산", countryCode: "KR", baseScore: 4 },
		])

		expect(krPair.candidateFeatures[0]![weightedEditIdx]).toBeCloseTo(5 / 6, 6)
		expect(krPair.candidateFeatures[1]![weightedEditIdx]).toBeCloseTo(1 / 6, 6)
	})

	it("extracts schema v5 cross-script, orthographic-fold, script-aware edit, and gazetteer-validity features while keeping v4 26-column scoring unchanged", () => {
		const idxExonym = LEARNED_RANKER_FEATURE_NAMES.indexOf("isCrossScriptExonymMatch")
		const idxOrthoFold = LEARNED_RANKER_FEATURE_NAMES.indexOf("isOrthographicVariantFoldMatch")
		const idxTranslit = LEARNED_RANKER_FEATURE_NAMES.indexOf("isCrossScriptTransliteration")
		const idxScriptEdit = LEARNED_RANKER_FEATURE_NAMES.indexOf("scriptNormalizedEditRatio")
		const idxInputValid = LEARNED_RANKER_FEATURE_NAMES.indexOf("inputIsValidInGazetteer")

		// 1. Japanese katakana exonym in US: ニューヨーク <-> New York.
		const usJaMatrix = extractRankerFeatureMatrix(
			{ text: "ニューヨーク", countryScope: "US", script: "Japanese" },
			[
				{
					id: "wof:85977539",
					name: "New York",
					placetype: "locality",
					countryCode: "US",
					baseScore: 4.2,
					matchedAlias: true,
					embedCosine: 0.89,
				},
				{
					id: "wof:85977540",
					name: "Newark",
					placetype: "locality",
					countryCode: "US",
					baseScore: 2.1,
					matchedAlias: false,
					embedCosine: 0.41,
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(usJaMatrix.candidateFeatures[0]).toHaveLength(31)
		expect(usJaMatrix.candidateFeatures[0]![idxExonym]).toBe(1)
		expect(usJaMatrix.candidateFeatures[0]![idxOrthoFold]).toBe(0)
		expect(usJaMatrix.candidateFeatures[0]![idxTranslit]).toBe(1)
		expect(usJaMatrix.candidateFeatures[0]![idxScriptEdit]).toBe(0)
		expect(usJaMatrix.candidateFeatures[0]![idxInputValid]).toBe(0)
		expect(usJaMatrix.candidateFeatures[1]![idxExonym]).toBe(0)
		expect(usJaMatrix.candidateFeatures[1]![idxTranslit]).toBe(1)
		expect(usJaMatrix.noMatchFeatures[idxExonym]).toBe(1)
		expect(usJaMatrix.noMatchFeatures[idxTranslit]).toBe(1)

		// 2. Latin visitor in Japan: Shibuya <-> 渋谷 via span-embed cosine.
		const jpLatnMatrix = extractRankerFeatureMatrix(
			{ text: "Shibuya", countryScope: "JP", script: "Latin" },
			[
				{
					id: "wof:shibuya",
					name: "渋谷",
					placetype: "locality",
					countryCode: "JP",
					baseScore: null,
					embedCosine: 0.84,
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(jpLatnMatrix.candidateFeatures[0]![idxExonym]).toBe(1)
		expect(jpLatnMatrix.candidateFeatures[0]![idxTranslit]).toBe(1)
		expect(jpLatnMatrix.candidateFeatures[0]![idxOrthoFold]).toBe(0)

		// 3. Han Traditional <-> Simplified orthographic variant fold (廣州市 <-> 广州市).
		const hanFoldMatrix = extractRankerFeatureMatrix(
			{ text: "廣州市", countryScope: "CN" },
			[
				{ id: "wof:gz", name: "广州市", placetype: "locality", countryCode: "CN", baseScore: 6 },
				{ id: "wof:gz-same", name: "廣州市", placetype: "locality", countryCode: "CN", baseScore: 6 },
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(hanFoldMatrix.candidateFeatures[0]![idxOrthoFold]).toBe(1)
		expect(hanFoldMatrix.candidateFeatures[0]![idxScriptEdit]).toBe(1)
		expect(hanFoldMatrix.candidateFeatures[0]![idxExonym]).toBe(0)
		// Literal identical text has exactNameMatch = 1 and isOrthographicVariantFoldMatch = 0.
		expect(hanFoldMatrix.candidateFeatures[1]![idxOrthoFold]).toBe(0)
		expect(hanFoldMatrix.candidateFeatures[1]![idxScriptEdit]).toBe(1)

		// 4. Arabic orthographic variant fold (القاهرة <-> القاهره) and Cyrillic exonym (Москва <-> Moscow).
		const arMatrix = extractRankerFeatureMatrix(
			{ text: "القاهرة", countryScope: "EG" },
			[{ id: "wof:cairo", name: "القاهره", placetype: "locality", countryCode: "EG", baseScore: 5 }],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(arMatrix.candidateFeatures[0]![idxOrthoFold]).toBe(1)
		expect(arMatrix.candidateFeatures[0]![idxScriptEdit]).toBe(1)

		const cyrlMatrix = extractRankerFeatureMatrix(
			{ text: "Москва", countryScope: "RU" },
			[
				{
					id: "wof:moscow",
					name: "Moscow",
					placetype: "locality",
					countryCode: "RU",
					baseScore: null,
					embedCosine: 0.914,
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(cyrlMatrix.candidateFeatures[0]![idxExonym]).toBe(1)
		expect(cyrlMatrix.candidateFeatures[0]![idxTranslit]).toBe(1)

		// 5. Hangul NFD Jamo scriptNormalizedEditRatio (곰 <-> 공 = 2/3) and Latin bigram-blended edit ratio.
		const krMatrix = extractRankerFeatureMatrix(
			{ text: "곰", countryScope: "KR" },
			[{ id: "wof:kr", name: "공", placetype: "locality", countryCode: "KR", baseScore: 4 }],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(krMatrix.candidateFeatures[0]![idxScriptEdit]).toBeCloseTo(2 / 3, 6)

		const latnMatrix = extractRankerFeatureMatrix(
			{ text: "Redmund", countryScope: "US" },
			[
				{ id: "wof:redmond", name: "Redmond", placetype: "locality", countryCode: "US", baseScore: 5 },
				{ id: "wof:paris", name: "Paris", placetype: "locality", countryCode: "US", baseScore: 3 },
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(latnMatrix.candidateFeatures[0]![idxScriptEdit]).toBeGreaterThan(0.7)
		expect(latnMatrix.candidateFeatures[1]![idxScriptEdit]).toBeLessThan(0.2)

		// 6. inputIsValidInGazetteer marks non-exact candidate 大阪 as 1 when exact 2-char city 大垣 exists.
		const validCityMatrix = extractRankerFeatureMatrix(
			{ text: "大垣", countryScope: "JP" },
			[
				{ id: "wof:ogaki", name: "大垣", placetype: "locality", countryCode: "JP", baseScore: 4, exactMatch: true },
				{ id: "wof:osaka", name: "大阪", placetype: "locality", countryCode: "JP", baseScore: 7, fuzzyMatch: true },
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(validCityMatrix.candidateFeatures[0]![idxInputValid]).toBe(0)
		expect(validCityMatrix.candidateFeatures[1]![idxInputValid]).toBe(1)
		expect(validCityMatrix.noMatchFeatures[idxInputValid]).toBe(1)

		// 7. v4 feature matrix is prefix-identical to v5 columns [0..25] and stays 26 columns.
		const v4Check = extractRankerFeatureMatrix(
			{ text: "ニューヨーク", countryScope: "US", script: "Japanese" },
			[
				{
					id: "wof:85977539",
					name: "New York",
					placetype: "locality",
					countryCode: "US",
					baseScore: 4.2,
					matchedAlias: true,
					embedCosine: 0.89,
				},
				{
					id: "wof:85977540",
					name: "Newark",
					placetype: "locality",
					countryCode: "US",
					baseScore: 2.1,
					matchedAlias: false,
					embedCosine: 0.41,
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 }
		)

		expect(v4Check.candidateFeatures[0]).toHaveLength(26)
		expect(v4Check.candidateFeatures[0]).toEqual(usJaMatrix.candidateFeatures[0]!.slice(0, 26))
		expect(v4Check.candidateFeatures[1]).toEqual(usJaMatrix.candidateFeatures[1]!.slice(0, 26))
		expect(v4Check.noMatchFeatures).toHaveLength(26)
		expect(v4Check.noMatchFeatures).toEqual(usJaMatrix.noMatchFeatures.slice(0, 26))
	})
})
