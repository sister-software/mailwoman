// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { repoRootPath } from "@mailwoman/core/paths"
import { trainGBT } from "@mailwoman/match/gbt"
import { buildRaBitQIndex, createRaBitQRotation, type RaBitQExpectedBinding } from "@mailwoman/neural/rabitq"
import {
	extractRankerFeatureMatrix,
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { build } from "esbuild"
import { describe, expect, it, vi } from "vitest"

import {
	CORRUPTION_HEAD_CLASSES,
	evaluateCorruptionRouting,
	isExactDeterministicMatch,
	runLearnedCorrectionRouting,
	violatesHardComponentInvariants,
	type LearnedRoutingDiagnostic,
	type LearnedRoutingTelemetry,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
	type SharedRetrievalCache,
} from "#geocode/correction/learned-routing"
import { GEOCODE_SWITCH_DEFAULTS, geocodeSwitches } from "#geocode/options/switches"
import { extractGeocodeResult } from "#geocode/result"

function makeResult(overrides: Partial<GeocodeResult> = {}): GeocodeResult {
	const base = extractGeocodeResult("15860 NE One Microsoft Way, Redmond, WA 98052", {
		raw: "15860 NE One Microsoft Way, Redmond, WA 98052",
		roots: [],
	})

	return {
		...base,
		lat: 47.640115,
		lon: -122.128886,
		kind: "address",
		resolution_tier: "address_point",
		epistemic_status: "designated",
		countryCode: "US",
		house_number: "15860",
		street: "NE One Microsoft Way",
		unit: null,
		locality: "Redmond",
		region: "WA",
		postcode: "98052",
		components: {
			house_number: "15860",
			street: "NE One Microsoft Way",
			locality: "Redmond",
			region: "WA",
			postcode: "98052",
		},
		hierarchy: [
			{
				tag: "locality",
				value: "Redmond",
				name: "Redmond",
				lat: 47.674,
				lon: -122.1215,
				placeID: "wof:101729803",
				in_winner_lineage: true,
			},
		],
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
				score: 5,
			},
		],
		coordinate_source: { source: "usgov-nad", release: "2026-12-21" },
		matched_key: {
			matchedNumber: "15860",
			numberMatch: "written",
			matchedStreet: "northeast one microsoft way",
			streetMatch: "written",
		},
		intent_markers: [],
		...overrides,
	}
}

function makeExactTree(): AddressTree {
	return {
		raw: "15860 NE One Microsoft Way, Redmond, WA 98052",
		roots: [
			{
				tag: "street",
				value: "NE One Microsoft Way",
				start: 6,
				end: 26,
				confidence: 0.99,
				children: [],
				metadata: {
					resolution_tier: "address_point",
					address_point: {
						street_match: "written",
						number_match: "written",
						postcode_match: "exact",
					},
				},
			},
		],
	}
}

function makeRankerArtifact(): LearnedCandidateRankerArtifact {
	const X: number[][] = []
	const y: number[] = []
	const w: number[] = []

	for (let i = 0; i < 20; i++) {
		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(
			{ text: "Redmund", countryScope: "US", postcode: "98052" },
			[
				{ id: "bad", name: "Wrongtown", countryCode: "GB", baseScore: 4, embedCosine: 0.1 },
				{ id: "good", name: "Redmond", countryCode: "US", baseScore: 3.8, embedCosine: 0.95 },
			]
		)

		X.push(candidateFeatures[0]!, candidateFeatures[1]!, noMatchFeatures)
		y.push(0, 1, 0)
		w.push(1, 2, 1)
	}

	const model = trainGBT(X, y, w, { rounds: 16, depth: 3, lr: 0.25, minLeaf: 2 })

	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model,
		calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
		fixThreshold: 0.8,
		confirmThreshold: 0.4,
		provenance: {
			trainedAt: "2026-12-21T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 20,
			trainRowCount: X.length,
			calibrationQueryCount: 10,
			retrieverVersion: "span-embed-v1",
			quantizationMode: "rbq1-2bit",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.01,
			calibrationBrier: 0.01,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
	}
}

describe("geocode/correction/learned-routing safety invariants", () => {
	it("defaults all learned switches to false (strictly opt-in)", () => {
		expect(GEOCODE_SWITCH_DEFAULTS.learnedRanker).toBe(false)
		expect(GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval).toBe(false)
		expect(GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting).toBe(false)

		const resolved = geocodeSwitches({})

		expect(resolved.learnedRanker).toBe(false)
		expect(resolved.neuralSpanRetrieval).toBe(false)
		expect(resolved.corruptionHeadRouting).toBe(false)
	})

	it("Invariant 1: executes 0 GBDT, 0 span-embed, 0 RBQ1 blob, and 0 detail.db calls on deterministic exact matches", async () => {
		const result = makeResult()
		const tree = makeExactTree()
		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)

		const retriever: LearnedSpanRetriever = {
			embedSpan: embedSpy,
			loadScopeBlob: blobSpy,
		}

		const telemetry: LearnedRoutingTelemetry = {
			exactPathShortCircuited: false,
			gbdtRankerCalls: 0,
			spanEmbedCalls: 0,
			rabitqBlobReads: 0,
			detailDBReads: 0,
			degradedFromRaBitQError: false,
			privacyBypassedSharedCache: false,
			hardInvariantBlocks: 0,
		}

		expect(isExactDeterministicMatch(result, tree)).toBe(true)

		const outcome = await runLearnedCorrectionRouting(result, tree, {
			learnedRanker: true,
			neuralSpanRetrieval: true,
			corruptionHeadRouting: true,
			learnedRankerArtifact: makeRankerArtifact(),
			spanEmbedRetriever: retriever,
			corruptionLogits: [[10, 0, 0, 0, -5, -5, -5, -5, -5, -5, -5, -5]], // CLEAN
			telemetry,
		})

		expect(outcome.invoked).toBe(false)
		expect(telemetry.exactPathShortCircuited).toBe(true)
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.spanEmbedCalls).toBe(0)
		expect(telemetry.rabitqBlobReads).toBe(0)
		expect(telemetry.detailDBReads).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
	})

	it("Invariant 2: blocks overriding caller-stated house number, unit, opposite directional, and unverified base-hit units", () => {
		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "15860", street: "NE One Microsoft Way" },
				{ houseNumber: "15862", street: "NE One Microsoft Way" }
			)
		).toEqual({ violated: true, reason: "house_number_override" })

		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "700", unit: "Apt 999", street: "Tower Ave" },
				{ houseNumber: "700", unit: "Apt 205", street: "Tower Ave" }
			)
		).toEqual({ violated: true, reason: "unit_override" })

		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "700", unit: "Apt 999", street: "Tower Ave" },
				{ houseNumber: "700", unit: null, unitMatched: false, street: "Tower Ave" }
			)
		).toEqual({ violated: true, reason: "base_hit_cannot_verify_unit" })

		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "100", street: "N Main St" },
				{ houseNumber: "100", street: "S Main St" }
			)
		).toEqual({ violated: true, reason: "opposite_directional_override" })

		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "100", street: "NE One Microsoft Way" },
				{ houseNumber: "100", street: "SW One Microsoft Way" }
			)
		).toEqual({ violated: true, reason: "opposite_directional_override" })

		// Omitted directional on query is allowed to be filled by register candidate.
		expect(
			violatesHardComponentInvariants(
				{ houseNumber: "15800", street: "One Microsoft Way" },
				{ houseNumber: "15800", street: "NE One Microsoft Way" }
			)
		).toEqual({ violated: false, reason: null })
	})

	it("Invariant 3: CORRUPTION head keeps valid attributes separate from error classes and never authorizes a mutation alone", () => {
		// VALID_CROSS_SCRIPT (index 2) denotes a clean surface attribute.
		const crossScriptRow = new Array<number>(CORRUPTION_HEAD_CLASSES.length).fill(-5)
		crossScriptRow[2] = 8
		const crossScript = evaluateCorruptionRouting([crossScriptRow])

		expect(crossScript.invokeFallbackRetrieval).toBe(false)
		expect(crossScript.validAttributes).toEqual(["VALID_CROSS_SCRIPT"])
		expect(crossScript.flaggedErrorClasses).toEqual([])
		expect(crossScript.authorizesMutation).toBe(false)

		// SUSPECTED_TYPO (index 4) selects fallback retrieval without authorizing a field mutation.
		const typoRow = new Array<number>(CORRUPTION_HEAD_CLASSES.length).fill(-5)
		typoRow[4] = 8
		const typo = evaluateCorruptionRouting([typoRow])

		expect(typo.invokeFallbackRetrieval).toBe(true)
		expect(typo.flaggedErrorClasses).toEqual(["SUSPECTED_TYPO"])
		expect(typo.authorizesMutation).toBe(false)
	})

	it("Invariant 4: degrades cleanly to deterministic service on RaBitQHeaderMismatchError with a warning diagnostic", async () => {
		const rotation = await createRaBitQRotation(16, "test-seed")

		const blob = buildRaBitQIndex({
			recordIDs: [101],
			vectors: [Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0))],
			rotation,
			bitDepth: 2,
			encoderVersion: "span-embed-v1",
			normalizerVersion: "norm-v1",
			sourceSnapshotHash: "snapshot-old",
		})

		const expectedBinding: RaBitQExpectedBinding = {
			encoderVersion: "span-embed-v2", // intentional mismatch
			normalizerVersion: "norm-v1",
			rotationSeedHash: rotation.seedHash,
			bitDepth: 2,
			sourceSnapshotHash: "snapshot-new", // intentional mismatch
			dim: 16,
		}

		const result = makeResult({
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const diagnostics: LearnedRoutingDiagnostic[] = []

		const outcome = await runLearnedCorrectionRouting(
			result,
			{ raw: result.input, roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: {
					embedSpan: async () => new Float32Array(16).fill(0.25),
					loadScopeBlob: async () => ({
						bytes: blob,
						expectedBinding,
						rotation,
						resolveHit: () => null,
					}),
				},
				onDiagnostic: (diag) => diagnostics.push(diag),
			}
		)

		expect(outcome.telemetry.degradedFromRaBitQError).toBe(true)
		expect(outcome.retrievedCandidates).toEqual([])

		expect(diagnostics.some((d) => d.code === "rabitq_header_mismatch" && d.degradedToDeterministic === true)).toBe(
			true
		)
	})

	it("Invariant 5: bypasses shared retrieval cache for private and BYOD queries and records", async () => {
		const rotation = await createRaBitQRotation(16, "privacy-seed")
		const queryVec = new Float32Array(16)
		queryVec[0] = 1

		const blob = buildRaBitQIndex({
			recordIDs: [501],
			vectors: [Array.from(queryVec)],
			rotation,
			bitDepth: 2,
			encoderVersion: "span-embed-v1",
			normalizerVersion: "norm-v1",
			sourceSnapshotHash: "snap-1",
		})

		const expectedBinding: RaBitQExpectedBinding = {
			encoderVersion: "span-embed-v1",
			normalizerVersion: "norm-v1",
			rotationSeedHash: rotation.seedHash,
			bitDepth: 2,
			sourceSnapshotHash: "snap-1",
			dim: 16,
		}

		const cacheGet = vi.fn(() => undefined)
		const cacheSet = vi.fn()

		const sharedCache: SharedRetrievalCache = {
			get: cacheGet,
			set: cacheSet,
		}

		const byodCandidate: LearnedSpanRetrievalCandidate = {
			recordID: 501,
			id: "custom:byod-501",
			name: "Private HQ",
			countryCode: "US",
			embedCosine: 0.99,
			isBYOD: true,
		}

		const privateResult = makeResult({
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const outcome = await runLearnedCorrectionRouting(
			privateResult,
			{ raw: privateResult.input, roots: [] },
			{
				neuralSpanRetrieval: true,
				isPrivateOrBYODQuery: true,
				sharedRetrievalCache: sharedCache,
				spanEmbedRetriever: {
					embedSpan: async () => queryVec,
					loadScopeBlob: async () => ({
						bytes: blob,
						expectedBinding,
						rotation,
						resolveHit: () => byodCandidate,
					}),
				},
			}
		)

		expect(outcome.telemetry.privacyBypassedSharedCache).toBe(true)
		expect(cacheGet).not.toHaveBeenCalled()
		expect(cacheSet).not.toHaveBeenCalled()
	})

	it("bundles learned-ranker cleanly for workerd and browser runtimes with zero node builtins", async () => {
		const bundled = await build({
			stdin: {
				contents:
					'export { rankCandidatesWithGBDT, validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"',
				resolveDir: repoRootPath().toString(),
				sourcefile: "workerd-ranker-entry.ts",
				loader: "ts",
			},
			bundle: true,
			format: "esm",
			platform: "browser",
			conditions: ["workerd", "worker", "browser"],
			write: false,
			logLevel: "silent",
		})

		expect(bundled.errors).toEqual([])
		expect(bundled.outputFiles[0]?.contents.byteLength ?? 0).toBeGreaterThan(0)
	})
})
