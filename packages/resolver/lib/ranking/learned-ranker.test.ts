// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { trainGBT } from "@mailwoman/match/gbt"
import { describe, expect, it } from "vitest"

import {
	applyIsotonicCurve,
	extractRankerFeatureMatrix,
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LearnedRankerAction,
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
		expect(result.calibratedConfidence).toBeGreaterThanOrEqual(artifact.fixThreshold)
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
		expect(empty.winner).toBeNull()
	})
})
