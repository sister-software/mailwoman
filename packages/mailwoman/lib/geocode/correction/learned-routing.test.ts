// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { walkNodes } from "@mailwoman/core/decoder"
import { GeocodeResultSchema, type GeocodeResult } from "@mailwoman/core/geocode"
import { ScopeStrength, WorkBudgetTracker, type AddressPointRecord, type Resolver } from "@mailwoman/core/resolver"
import { trainGBT } from "@mailwoman/match/gbt"
import {
	buildBIOEndMask,
	buildBIOStartMask,
	buildBIOTransitionMask,
	STAGE3_BIO_LABELS,
	viterbi,
} from "@mailwoman/neural"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { CORRUPTION_CLASS_NAMES, CorruptionClass } from "@mailwoman/neural/mwn1/corruption"
import { buildRaBitQIndex, createRaBitQRotation, type RaBitQExpectedBinding } from "@mailwoman/neural/rabitq"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import {
	extractRankerFeatureMatrix,
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LearnedRankerAction,
	LearnedRankerDecisionReason,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import {
	CorrectionFixAuthorizationReason,
	MixedScriptProfile,
	UTS39RestrictionLevel,
} from "@mailwoman/resolver/ranking/learned-ranker/script"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { build } from "esbuild"
import { describe, expect, it, vi } from "vitest"

import { geocodeAddress, type GeocodeClassifier } from "#geocode"
import {
	applyOptInLearnedCorrection,
	createLearnedRoutingTelemetry,
	DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
	evaluateCorruptionRouting,
	finalizeLearned,
	isExactDeterministicMatch,
	runLearnedCorrectionRouting,
	violatesHardComponentInvariants,
	type LearnedRoutingDiagnostic,
	type LearnedRoutingTelemetry,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
	type SharedRetrievalCache,
} from "#geocode/correction/learned-routing"
import {
	buildRankerInputFromResult,
	classifyQueryPremise,
	computeHasUnresolvedPremise,
} from "#geocode/correction/learned-routing/ranker-input"
import { ScopedRBQ1IndexMap, type CountryRBQ1DirectoryManifest } from "#geocode/correction/learned-routing/scoped-index"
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
	it("defaults learnedRanker and neuralSpanRetrieval to true for Latin promotion while keeping corruptionHeadRouting false", () => {
		expect(GEOCODE_SWITCH_DEFAULTS.learnedRanker).toBe(true)
		expect(GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval).toBe(true)
		expect(GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting).toBe(false)
		expect(DEFAULT_PROMOTED_CORRECTION_SCRIPTS).toEqual(["Latin"])

		const resolved = geocodeSwitches({})

		expect(resolved.learnedRanker).toBe(true)
		expect(resolved.neuralSpanRetrieval).toBe(true)
		expect(resolved.corruptionHeadRouting).toBe(false)
	})

	it("degrades to deterministic resolution with zero fallback-budget spend when default-on switches lack loaded artifacts", async () => {
		const budget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 0,
		})

		const telemetry = createLearnedRoutingTelemetry()

		const nonExactResult = makeResult({
			input: "Redmund, WA",
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const outcome = await runLearnedCorrectionRouting(
			nonExactResult,
			{ raw: nonExactResult.input, roots: [] },
			{
				learnedRanker: GEOCODE_SWITCH_DEFAULTS.learnedRanker,
				neuralSpanRetrieval: GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval,
				corruptionHeadRouting: GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting,
				learnedRankerArtifact: null,
				spanEmbedRetriever: null,
				budget,
				telemetry,
			}
		)

		expect(outcome.invoked).toBe(false)
		expect(outcome.diagnostics).toEqual([])
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.spanEmbedCalls).toBe(0)
		expect(telemetry.rabitqBlobReads).toBe(0)
		expect(budget.snapshot().fallbackPasses).toBe(0)
		expect(budget.snapshot().budgetTruncated).toBe(false)
	})

	it("decouples automatic FIX authorization from non-mutating CONFIRM retrieval when neither request nor artifact sets allowedScripts", async () => {
		const unrestrictedArtifact = makeRankerArtifact()
		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)

		const retriever: LearnedSpanRetriever = {
			embedSpan: embedSpy,
			loadScopeBlob: blobSpy,
		}

		// Non-Latin query refuses automatic FIX while permitting non-mutating CONFIRM retrieval.
		const cyrillicResult = makeResult({
			input: "Москва, Тверская улица, 12",
			countryCode: "RU",
			locality: "Москва",
			street: "Тверская улица",
			components: {
				locality: "Москва",
				street: "Тверская улица",
				house_number: "12",
			},
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const cyrillicTelemetry = createLearnedRoutingTelemetry()
		const cyrillicDiagnostics: LearnedRoutingDiagnostic[] = []

		const cyrillicAction = await applyOptInLearnedCorrection(
			cyrillicResult,
			{ raw: cyrillicResult.input, roots: [] },
			{
				learnedRanker: GEOCODE_SWITCH_DEFAULTS.learnedRanker,
				neuralSpanRetrieval: GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval,
				corruptionHeadRouting: GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting,
			},
			{
				learnedRankerArtifact: unrestrictedArtifact,
				spanEmbedRetriever: retriever,
				learnedRoutingTelemetry: cyrillicTelemetry,
				onLearnedRoutingDiagnostic: (diag) => cyrillicDiagnostics.push(diag),
			}
		)

		expect(cyrillicAction).not.toBe(LearnedRankerAction.Fix)
		expect(cyrillicTelemetry.gbdtRankerCalls).toBe(1)
		expect(cyrillicTelemetry.spanEmbedCalls).toBe(1)
		expect(cyrillicDiagnostics.some((diag) => diag.code === "fix_restricted_to_confirm")).toBe(true)

		// An explicit `allowConfirmSuggestions: false` disables non-Latin retrieval with 0 learned calls.
		embedSpy.mockClear()
		blobSpy.mockClear()

		const disabledConfirmTelemetry = createLearnedRoutingTelemetry()
		const disabledConfirmDiagnostics: LearnedRoutingDiagnostic[] = []

		const disabledConfirmAction = await applyOptInLearnedCorrection(
			cyrillicResult,
			{ raw: cyrillicResult.input, roots: [] },
			{
				learnedRanker: GEOCODE_SWITCH_DEFAULTS.learnedRanker,
				neuralSpanRetrieval: GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval,
				corruptionHeadRouting: GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting,
			},
			{
				learnedRankerArtifact: unrestrictedArtifact,
				spanEmbedRetriever: retriever,
				allowConfirmSuggestions: false,
				learnedRoutingTelemetry: disabledConfirmTelemetry,
				onLearnedRoutingDiagnostic: (diag) => disabledConfirmDiagnostics.push(diag),
			}
		)

		expect(disabledConfirmAction).toBeNull()
		expect(disabledConfirmTelemetry.gbdtRankerCalls).toBe(0)
		expect(disabledConfirmTelemetry.spanEmbedCalls).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
		expect(disabledConfirmDiagnostics.some((diag) => diag.code === "script_not_allowed")).toBe(true)

		// An explicit `allowedScripts: null` opts out of the default Latin-only FIX restriction for multi-script evals.
		const evalTelemetry = createLearnedRoutingTelemetry()

		await applyOptInLearnedCorrection(
			cyrillicResult,
			{ raw: cyrillicResult.input, roots: [] },
			{
				learnedRanker: true,
				neuralSpanRetrieval: true,
				corruptionHeadRouting: false,
			},
			{
				learnedRankerArtifact: unrestrictedArtifact,
				spanEmbedRetriever: retriever,
				allowedScripts: null,
				learnedRoutingTelemetry: evalTelemetry,
			}
		)

		expect(evalTelemetry.gbdtRankerCalls).toBe(1)
		expect(evalTelemetry.spanEmbedCalls).toBe(1)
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

	it("Invariant 3: CORRUPTION head keeps valid attributes separate from error classes and matches corruption-head.json vocabulary", () => {
		// Index 1 (`valid_non_latin`) denotes a clean surface attribute.
		const nonLatinRow = new Array<number>(CORRUPTION_CLASS_NAMES.length).fill(-5)
		nonLatinRow[1] = 8
		const nonLatin = evaluateCorruptionRouting([nonLatinRow])

		expect(nonLatin.invokeFallbackRetrieval).toBe(false)
		expect(nonLatin.validAttributes).toEqual([CorruptionClass.ValidNonLatin])
		expect(nonLatin.flaggedErrorClasses).toEqual([])
		expect(nonLatin.authorizesMutation).toBe(false)

		// Index 4 (`typo_edit1`) selects fallback retrieval without authorizing a field mutation.
		const typoRow = new Array<number>(CORRUPTION_CLASS_NAMES.length).fill(-5)
		typoRow[4] = 8
		const typo = evaluateCorruptionRouting([typoRow])

		expect(typo.invokeFallbackRetrieval).toBe(true)
		expect(typo.flaggedErrorClasses).toEqual([CorruptionClass.TypoEdit1])
		expect(typo.authorizesMutation).toBe(false)

		// Explicit `meta.classes` from `corruption-head.json` produces identical routing.
		const metaClasses = [
			"clean",
			"valid_non_latin",
			"valid_exonym",
			"valid_abbreviation",
			"typo_edit1",
			"transposition",
			"phonetic_or_orthographic",
			"omitted_suffix",
			"omitted_directional",
			"wrong_postcode",
			"adjacent_suburb",
			"malformed_or_ambiguous",
		]

		expect(evaluateCorruptionRouting([nonLatinRow, typoRow], { classes: metaClasses })).toEqual(
			evaluateCorruptionRouting([nonLatinRow, typoRow])
		)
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
				contents: [
					'export { rankCandidatesWithGBDT, validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"',
					'export { classifyGeographicSpanScript, classifyMixedScriptProfile, evaluateCorrectionFixAuthorization } from "@mailwoman/resolver/ranking/learned-ranker/script"',
				].join("\n"),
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

	it("defers learned routing until the winning deterministic pass so a discarded coarse first pass executes zero learned calls", async () => {
		const classifier: GeocodeClassifier = {
			parse: async (text) => {
				if (text.startsWith("130Baird")) {
					return {
						raw: text,
						roots: [
							{
								tag: "street",
								value: "130Baird Street",
								start: 0,
								end: 15,
								confidence: 0.9,
								children: [],
							},
							{
								tag: "locality",
								value: "Redmond",
								start: 17,
								end: 24,
								confidence: 0.99,
								children: [],
							},
							{
								tag: "region",
								value: "WA",
								start: 26,
								end: 28,
								confidence: 0.99,
								children: [],
							},
							{
								tag: "postcode",
								value: "98052",
								start: 29,
								end: 34,
								confidence: 0.99,
								children: [],
							},
						],
					}
				}

				return {
					raw: text,
					roots: [
						{
							tag: "house_number",
							value: "130",
							start: 0,
							end: 3,
							confidence: 0.99,
							children: [],
						},
						{
							tag: "street",
							value: "Baird Street",
							start: 4,
							end: 16,
							confidence: 0.99,
							children: [],
						},
						{
							tag: "locality",
							value: "Redmond",
							start: 18,
							end: 25,
							confidence: 0.99,
							children: [],
						},
						{
							tag: "region",
							value: "WA",
							start: 27,
							end: 29,
							confidence: 0.99,
							children: [],
						},
						{
							tag: "postcode",
							value: "98052",
							start: 30,
							end: 35,
							confidence: 0.99,
							children: [],
						},
					],
				}
			},
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree) => {
				const hasHouseNumber = tree.roots.some((root) => root.tag === "house_number")

				if (!hasHouseNumber) {
					return {
						raw: tree.raw,
						roots: tree.roots.map((root) =>
							root.tag === "locality"
								? {
										...root,
										lat: 47.674,
										lon: -122.1215,
										placeID: "wof:101729803",
										metadata: {
											resolver_name: "Redmond",
											resolver_country: "US",
											resolver_fuzzy_match: true,
										},
									}
								: root
						),
					}
				}

				return {
					raw: tree.raw,
					roots: tree.roots.map((root) => {
						if (root.tag === "street") {
							return {
								...root,
								lat: 47.640115,
								lon: -122.128886,
								metadata: {
									resolution_tier: "address_point",
									address_point: {
										lat: 47.640115,
										lon: -122.128886,
										source: "usgov-nad",
										release: "2026-12-21",
										street_match: "written",
										number_match: "written",
										postcode_match: "exact",
									},
								},
							}
						}

						if (root.tag === "locality") {
							return {
								...root,
								lat: 47.674,
								lon: -122.1215,
								placeID: "wof:101729803",
								metadata: {
									resolver_name: "Redmond",
									resolver_country: "US",
								},
							}
						}

						return root
					}),
				}
			},
		}

		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)
		const telemetry = createLearnedRoutingTelemetry()

		let resolvedTree: AddressTree | null = null

		const geocoded = await geocodeAddress("130Baird Street, Redmond, WA 98052", {
			classifier,
			resolver,
			placeCountry: "none",
			learnedRanker: true,
			neuralSpanRetrieval: true,
			learnedRankerArtifact: makeRankerArtifact(),
			spanEmbedRetriever: {
				embedSpan: embedSpy,
				loadScopeBlob: blobSpy,
			},
			learnedRoutingTelemetry: telemetry,
			onResolvedTree: (tree) => {
				resolvedTree = tree
			},
		})

		expect(geocoded.input_rewrite?.kind).toBe("glued_house_number")
		expect(geocoded.resolution_tier).toBe("address_point")
		expect(resolvedTree).not.toBeNull()
		expect(isExactDeterministicMatch(geocoded, resolvedTree!)).toBe(true)
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.spanEmbedCalls).toBe(0)
		expect(blobSpy).not.toHaveBeenCalled()
		expect(telemetry.rabitqBlobReads).toBe(0)
		expect(telemetry.exactPathShortCircuited).toBe(true)
		expect("resolvedTree" in geocoded).toBe(false)
		expect(() => GeocodeResultSchema.parse(geocoded)).not.toThrow()
	})

	it("exposes winning resolved metadata via onResolvedTree and runs zero learned calls across inferred-scope retry on exact foreign matches", async () => {
		const raw = "18 Rue des Papillons, 98859 Koné"

		const parsedTree: AddressTree = {
			raw,
			roots: [
				{ tag: "house_number", value: "18", start: 0, end: 2, confidence: 0.99, children: [] },
				{ tag: "street", value: "des Papillons", start: 7, end: 20, confidence: 0.99, children: [] },
				{ tag: "postcode", value: "98859", start: 22, end: 27, confidence: 0.99, children: [] },
				{ tag: "locality", value: "Koné", start: 28, end: 32, confidence: 0.99, children: [] },
			],
		}

		const classifier: GeocodeClassifier = {
			parse: async () => parsedTree,
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				// First pass under inferred US scope misses in US.
				// The unscoped retry resolves an exact NC rooftop match.
				if (opts?.defaultCountry?.country === "US") {
					return { raw: tree.raw, roots: tree.roots.map((root) => ({ ...root })) }
				}

				return {
					raw: tree.raw,
					roots: tree.roots.map((root) => {
						if (root.tag === "street") {
							return {
								...root,
								lat: -21.0595,
								lon: 164.8658,
								metadata: {
									resolution_tier: "address_point",
									address_point: {
										lat: -21.0595,
										lon: 164.8658,
										source: "ban:etalab",
										release: "2026-12-21",
										street_match: "written",
										number_match: "written",
										postcode_match: "exact",
									},
								},
							}
						}

						if (root.tag === "locality") {
							return {
								...root,
								lat: -21.0595,
								lon: 164.8658,
								placeID: "wof:101850001",
								metadata: {
									resolver_name: "Koné",
									resolver_country: "NC",
									resolver_exact_match: true,
								},
							}
						}

						return root
					}),
				}
			},
		}

		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)
		const telemetry = createLearnedRoutingTelemetry()
		let capturedResolvedTree: AddressTree | null = null

		const result = await geocodeAddress(raw, {
			classifier,
			resolver,
			placeCountry: "none",
			parsedTree,
			defaultCountry: { country: "US", source: "inferred", strength: ScopeStrength.Hard },
			learnedRanker: true,
			neuralSpanRetrieval: true,
			learnedRankerArtifact: makeRankerArtifact(),
			spanEmbedRetriever: { embedSpan: embedSpy, loadScopeBlob: blobSpy },
			learnedRoutingTelemetry: telemetry,
			onResolvedTree: (tree) => {
				capturedResolvedTree = tree
			},
		})

		expect(result.resolution_tier).toBe("address_point")
		expect(result.countryCode).toBe("NC")
		expect(capturedResolvedTree).not.toBeNull()
		expect(capturedResolvedTree).not.toBe(parsedTree)

		const parsedHasMeta = [...walkNodes(parsedTree.roots)].some(
			(node) => node.metadata?.["address_point"] != null || node.metadata?.["resolver_exact_match"] != null
		)

		const resolvedHasMeta = [...walkNodes(capturedResolvedTree!.roots)].some(
			(node) => node.metadata?.["address_point"] != null
		)

		const resolvedHasExactFlag = [...walkNodes(capturedResolvedTree!.roots)].some(
			(node) => node.metadata?.["resolver_exact_match"] === true
		)

		expect(parsedHasMeta).toBe(false)
		expect(resolvedHasMeta).toBe(true)
		expect(resolvedHasExactFlag).toBe(true)
		expect(isExactDeterministicMatch(result, capturedResolvedTree!)).toBe(true)
		expect(telemetry.exactPathShortCircuited).toBe(true)
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.spanEmbedCalls).toBe(0)
		expect(telemetry.rabitqBlobReads).toBe(0)
		expect(telemetry.detailDBReads).toBe(0)
		expect(telemetry.constrainedDecodeCalls ?? 0).toBe(0)
		expect(telemetry.rankerVetoCalls ?? 0).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
		expect("resolvedTree" in result).toBe(false)
	})

	it("preserves exact-path short-circuit when deterministic exact admin enrichment emits FIX", async () => {
		const baseArtifact = makeRankerArtifact()

		// Push no_match logit above every candidate so any unintended veto call would demote FIX to CONFIRM.
		const abstainArtifact: LearnedCandidateRankerArtifact = {
			...baseArtifact,
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: -3 }, hi: { leaf: 4 } }],
			},
		}

		const raw = "Colonia Paulina"

		const exactAdminTree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Colonia Paulina",
					start: 0,
					end: raw.length,
					confidence: 0.99,
					lat: 18.211,
					lon: -66.59,
					placeID: "wof:1260215219",
					children: [],
					metadata: {
						resolver_name: "Colonia Paulina",
						resolver_country: "PR",
						resolver_exact_match: true,
					},
				},
			],
		}

		const result = extractGeocodeResult(raw, exactAdminTree)
		const telemetry = createLearnedRoutingTelemetry()

		expect(isExactDeterministicMatch(result, exactAdminTree)).toBe(true)

		await finalizeLearned(
			result,
			exactAdminTree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				learnedRankerArtifact: abstainArtifact,
				learnedRoutingTelemetry: telemetry,
			}
		)

		expect(result.standardized?.action).toBe("FIX")
		expect(result.standardized?.corrections.every((corr) => corr.kind === "enrichment")).toBe(true)
		expect(telemetry.exactPathShortCircuited).toBe(true)
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.constrainedDecodeCalls ?? 0).toBe(0)
		expect(telemetry.rankerVetoCalls ?? 0).toBe(0)
		expect(telemetry.rankerVetoed).toBe(false)
	})

	it("agrees with finalizeLearned on non-exact resolved metadata that the unresolved parsed tree lacks", async () => {
		const raw = "Redmund, WA"

		const parsedTree: AddressTree = {
			raw,
			roots: [
				{ tag: "locality", value: "Redmund", start: 0, end: 7, confidence: 0.98, children: [] },
				{ tag: "region", value: "WA", start: 9, end: 11, confidence: 0.99, children: [] },
			],
		}

		const resolvedTree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: {
						resolver_name: "Redmond",
						resolver_country: "US",
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
					},
				},
				{
					tag: "region",
					value: "WA",
					start: 9,
					end: 11,
					confidence: 0.99,
					lat: 47.4,
					lon: -120.5,
					placeID: "wof:85688623",
					children: [],
					metadata: { resolver_name: "Washington", resolver_country: "US", resolver_exact_match: true },
				},
			],
		}

		const result = extractGeocodeResult(raw, resolvedTree)

		// The unresolved parsed tree omits fuzzy resolver metadata and would falsely classify as exact.
		expect(isExactDeterministicMatch(result, parsedTree)).toBe(true)
		expect(isExactDeterministicMatch(result, resolvedTree)).toBe(false)

		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)
		const telemetry = createLearnedRoutingTelemetry()

		await finalizeLearned(
			result,
			resolvedTree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: true,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				learnedRankerArtifact: makeRankerArtifact(),
				spanEmbedRetriever: { embedSpan: embedSpy, loadScopeBlob: blobSpy },
				learnedRoutingTelemetry: telemetry,
			}
		)

		expect(telemetry.exactPathShortCircuited).toBe(false)
		expect(telemetry.spanEmbedCalls).toBe(1)
		expect(telemetry.gbdtRankerCalls).toBe(1)
	})

	it("keeps exactPathShortCircuited false across direct shared-telemetry calls in either pass order", async () => {
		const exactResult = makeResult()
		const exactTree = makeExactTree()
		const nonExactResult = makeResult({ lat: null, lon: null, resolution_tier: "admin", matched_key: undefined })
		const nonExactTree: AddressTree = { raw: nonExactResult.input, roots: [] }
		const artifact = makeRankerArtifact()

		// Order 1: non-exact pass followed by exact pass on shared telemetry.
		const nonExactThenExact = createLearnedRoutingTelemetry()

		await runLearnedCorrectionRouting(nonExactResult, nonExactTree, {
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			telemetry: nonExactThenExact,
		})

		await runLearnedCorrectionRouting(exactResult, exactTree, {
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			telemetry: nonExactThenExact,
		})

		expect(nonExactThenExact.gbdtRankerCalls).toBe(1)
		expect(nonExactThenExact.exactPathShortCircuited).toBe(false)

		// Order 2: exact pass followed by non-exact pass on shared telemetry.
		const exactThenNonExact = createLearnedRoutingTelemetry()

		await runLearnedCorrectionRouting(exactResult, exactTree, {
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			telemetry: exactThenNonExact,
		})

		expect(exactThenNonExact.exactPathShortCircuited).toBe(true)

		await runLearnedCorrectionRouting(nonExactResult, nonExactTree, {
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			telemetry: exactThenNonExact,
		})

		expect(exactThenNonExact.gbdtRankerCalls).toBe(1)
		expect(exactThenNonExact.exactPathShortCircuited).toBe(false)
	})

	it("gives the ranker real veto power over deterministic FIX on narrow distinguishability margin (14 Oak St 98% vs 14 Oak Ave 97%)", async () => {
		const baseArtifact = makeRankerArtifact()

		// Map candidate 0 to ~98% and candidate 1 to ~97%.
		// Top-1 clears fixThreshold (0.90) and fails minDistinguishabilityMargin (0.15).
		const closeMarginArtifact: LearnedCandidateRankerArtifact = {
			...baseArtifact,
			model: {
				base: 0,
				lr: 1,
				trees: [
					{ f: 0, thr: 0.5, lo: { leaf: 2 }, hi: { leaf: -4 } },
					{ f: 2, thr: 0.25, lo: { leaf: 0.04 }, hi: { leaf: 0 } },
				],
			},
			calibrator: {
				xs: [0, 0.45, 0.49, 0.51, 1],
				ys: [0, 0.95, 0.97, 0.98, 0.99],
			},
			fixThreshold: 0.9,
			confirmThreshold: 0.5,
			minDistinguishabilityMargin: 0.15,
		}

		const oakRecord: AddressPointRecord = {
			streetRaw: "Oak Street",
			number: "14",
			unit: null,
			postcode: "98052",
			locality: "REDMOND",
			region: "WA",
			names: [{ level: "locality", form: "postal", value: "REDMOND" }],
			adminCode: null,
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-14-OAK-ST",
			sourceTextDisagreement: false,
		}

		const raw = "14 Oake Street, Redmond, WA 98052"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "street",
					value: "Oake Street",
					start: 3,
					end: 14,
					confidence: 0.98,
					children: [
						{
							tag: "house_number",
							value: "14",
							start: 0,
							end: 2,
							confidence: 0.99,
							children: [],
							metadata: { resolution_tier: "address_point" },
						},
					],
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: 47.674,
							lon: -122.1215,
							source: "usgov-nad",
							release: "2026-12-21",
							matched_number: "14",
							number_match: "written",
							matched_street: "oak street",
							street_match: "fuzzy-edit1",
							record: oakRecord,
						},
					},
				},
				{
					tag: "locality",
					value: "Redmond",
					start: 16,
					end: 23,
					confidence: 0.99,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: { resolver_name: "Redmond", resolver_country: "US" },
				},
				{
					tag: "region",
					value: "WA",
					start: 25,
					end: 27,
					confidence: 0.99,
					children: [],
				},
				{
					tag: "postcode",
					value: "98052",
					start: 28,
					end: 33,
					confidence: 0.99,
					children: [],
				},
			],
		}

		const result = extractGeocodeResult(raw, tree)

		result.candidates = [
			{
				name: "14 Oak Street",
				tag: "street",
				value: "Oake Street",
				placetype: "street",
				lat: 47.674,
				lon: -122.1215,
				countryCode: "US",
				placeID: "nad:oak-st",
				score: 5,
			},
			{
				name: "14 Oaks Street",
				tag: "street",
				value: "Oake Street",
				placetype: "street",
				lat: 47.675,
				lon: -122.122,
				countryCode: "US",
				placeID: "nad:oaks-st",
				score: 4.98,
			},
		]

		const vetoTelemetry = createLearnedRoutingTelemetry()

		await finalizeLearned(
			result,
			tree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				postalStandard: "usps-pub28",
				learnedRankerArtifact: closeMarginArtifact,
				learnedRoutingTelemetry: vetoTelemetry,
			}
		)

		const std = result.standardized!

		// Deterministic fuzzy-edit1 with explicit thoroughfare class would have emitted FIX.
		// The ranker vetoes it to CONFIRM, records explicit veto telemetry/diagnostics,
		// and leaves caller fields intact.
		expect(std.action).toBe("CONFIRM")
		expect(std.components.street).toBe("OAKE ST")
		expect(std.corrections).toEqual([])
		expect(std.issues.some((issue) => issue.code === "vetoed_by_ranker")).toBe(true)
		expect(std.issues.some((issue) => issue.code === "low_distinguishability_margin")).toBe(true)
		expect(vetoTelemetry.rankerVetoed).toBe(true)
		expect(vetoTelemetry.rankerVetoReason).toBe(LearnedRankerDecisionReason.LowDistinguishabilityMargin)
		expect(vetoTelemetry.rankerVetoCalls).toBe(1)

		expect(result.diagnostics?.ranker_veto).toEqual({
			vetoed: true,
			reason: LearnedRankerDecisionReason.LowDistinguishabilityMargin,
			ranker_action: LearnedRankerAction.Confirm,
		})

		const labels = std.suggestions?.map((entry) => entry.label) ?? []

		expect(labels).toContain("14 Oak Street")
		expect(labels).toContain("14 Oaks Street")
		expect(std.suggestions?.[0]?.reason).toBe(LearnedRankerDecisionReason.LowDistinguishabilityMargin)
	})

	it("demotes admin/place deterministic FIX to CONFIRM on ranker abstain while preserving corroborated address_point FIXes when only WOF admin candidates exist", async () => {
		const baseArtifact = makeRankerArtifact()

		// Push no_match logit above every candidate so the ranker emits ABSTAIN.
		const abstainArtifact: LearnedCandidateRankerArtifact = {
			...baseArtifact,
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: -3 }, hi: { leaf: 4 } }],
			},
		}

		// Admin/place deterministic FIX (`Redmund, WA`) is vetoed to CONFIRM when the WOF ranker abstains.
		const adminTree: AddressTree = {
			raw: "Redmund, WA",
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: {
						resolver_name: "Redmond",
						resolver_country: "US",
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
					},
				},
				{
					tag: "region",
					value: "WA",
					start: 9,
					end: 11,
					confidence: 0.99,
					lat: 47.4,
					lon: -120.5,
					placeID: "wof:85688623",
					children: [],
					metadata: { resolver_name: "Washington", resolver_country: "US" },
				},
			],
		}

		const adminResult = extractGeocodeResult("Redmund, WA", adminTree)

		await finalizeLearned(
			adminResult,
			adminTree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				postalStandard: "usps-pub28",
				learnedRankerArtifact: abstainArtifact,
			}
		)

		expect(adminResult.standardized?.action).toBe("CONFIRM")
		expect(adminResult.standardized?.components.locality).toBe("REDMUND")
		expect(adminResult.standardized?.corrections).toEqual([])
		expect(adminResult.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")).toBe(true)
		expect(adminResult.standardized?.suggestions?.some((entry) => entry.formatted.includes("REDMOND"))).toBe(true)

		// Corroborated `address_point` FIX with only WOF admin candidates stays `FIX`.
		const redmondRecord: AddressPointRecord = {
			streetRaw: "Northeast ONE MICROSOFT Way",
			number: "15860",
			unit: null,
			postcode: "98052",
			locality: "REDMOND",
			region: "WA",
			names: [{ level: "locality", form: "postal", value: "REDMOND" }],
			adminCode: null,
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-1197343",
			sourceTextDisagreement: false,
		}

		const raw = "15860 NE One Microwsoft Way, Redmund, WA 98052"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "street",
					value: "NE One Microwsoft Way",
					start: 6,
					end: 27,
					confidence: 0.98,
					children: [
						{
							tag: "house_number",
							value: "15860",
							start: 0,
							end: 5,
							confidence: 0.99,
							children: [],
							metadata: { resolution_tier: "address_point" },
						},
					],
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: 47.640115,
							lon: -122.128886,
							source: "usgov-nad",
							release: "2026-12-21",
							matched_number: "15860",
							number_match: "written",
							matched_street: "northeast one microsoft way",
							street_match: "fuzzy-edit1",
							record: redmondRecord,
						},
					},
				},
				{
					tag: "locality",
					value: "Redmund",
					start: 29,
					end: 36,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: { resolver_name: "Redmond", resolver_country: "US" },
				},
				{ tag: "region", value: "WA", start: 38, end: 40, confidence: 0.99, children: [] },
				{ tag: "postcode", value: "98052", start: 41, end: 46, confidence: 0.99, children: [] },
			],
		}

		const apResult = extractGeocodeResult(raw, tree)

		await finalizeLearned(
			apResult,
			tree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				postalStandard: "usps-pub28",
				learnedRankerArtifact: abstainArtifact,
			}
		)

		expect(apResult.standardized?.action).toBe("FIX")
		expect(apResult.standardized?.formatted).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")

		// Explicit street/address-point candidates still allow the ranker to veto to CONFIRM.
		const apWithStreetCandidates = extractGeocodeResult(raw, tree)

		apWithStreetCandidates.candidates = [
			{
				name: "15860 NE One Microsoft Way",
				tag: "street",
				value: "NE One Microwsoft Way",
				placetype: "street",
				lat: 47.640115,
				lon: -122.128886,
				countryCode: "US",
				placeID: "nad:1197343",
				score: 4.5,
			},
		]

		await finalizeLearned(
			apWithStreetCandidates,
			tree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				postalStandard: "usps-pub28",
				learnedRankerArtifact: abstainArtifact,
			}
		)

		const vetoedStd = apWithStreetCandidates.standardized!

		expect(vetoedStd.action).toBe("CONFIRM")
		expect(vetoedStd.components.street).toBe("NE ONE MICROWSOFT WAY")
		expect(vetoedStd.components.locality).toBe("REDMUND")
		expect(vetoedStd.corrections).toEqual([])
		expect(vetoedStd.issues.some((issue) => issue.code === "vetoed_by_ranker")).toBe(true)
		expect(vetoedStd.suggestions?.some((entry) => entry.formatted.includes("NE ONE MICROSOFT WAY"))).toBe(true)
	})

	it("ScopedRBQ1IndexMap loads only the target country RBQ1 file and degrades when a country is absent", async () => {
		const rotation = await createRaBitQRotation(16, "country-seed-us")
		const usVec = new Float32Array(16)
		usVec[0] = 1

		const usBlob = buildRaBitQIndex({
			recordIDs: [101_729_803],
			vectors: [Array.from(usVec)],
			rotation,
			bitDepth: 8,
			encoderVersion: "span-embed-v1",
			normalizerVersion: "byte-units-v1",
			sourceSnapshotHash: "us-snap-1",
		})

		const manifest: CountryRBQ1DirectoryManifest = {
			schemaVersion: 1,
			createdAt: "2026-12-22T00:00:00Z",
			encoderVersion: "span-embed-v1",
			encoderSHA256: "a".repeat(64),
			normalizerVersion: "byte-units-v1",
			bitDepth: 8,
			dim: 16,
			maxRecordsPerCountry: 12_000,
			totalCountries: 1,
			totalRecords: 1,
			maxBlobBytes: usBlob.byteLength,
			entries: {
				US: {
					country: "US",
					file: "us.rbq1",
					recordCount: 1,
					blobByteLength: usBlob.byteLength,
					blobSHA256: "b".repeat(64),
					bitDepth: 8,
					dim: 16,
					encoderVersion: "span-embed-v1",
					normalizerVersion: "byte-units-v1",
					rotationSeed: "country-seed-us",
					rotationSeedHash: rotation.seedHash,
					sourceSnapshotHash: "us-snap-1",
				},
			},
		}

		const loadCountrySpy = vi.fn(async (country: string) => (country === "US" ? usBlob : null))

		const countryMap = new ScopedRBQ1IndexMap({
			manifest,
			embedSpan: async () => usVec,
			loadCountryBlob: loadCountrySpy,
			resolveHit: (country, hit) => ({
				recordID: hit.recordID,
				id: `wof:${hit.recordID}`,
				name: "Redmond",
				countryCode: country,
				placetype: "locality",
				embedCosine: hit.score,
			}),
		})

		expect(countryMap.countries()).toEqual(["US"])

		// US query loads only `us.rbq1` and returns the hit.
		const usResult = makeResult({
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
			countryCode: "US",
		})

		const usOutcome = await runLearnedCorrectionRouting(
			usResult,
			{ raw: usResult.input, roots: [] },
			{ neuralSpanRetrieval: true, spanEmbedRetriever: countryMap }
		)

		expect(loadCountrySpy).toHaveBeenCalledTimes(1)
		expect(loadCountrySpy).toHaveBeenCalledWith("US", manifest.entries["US"])
		expect(usOutcome.retrievedCandidates).toHaveLength(1)
		expect(usOutcome.retrievedCandidates[0]?.id).toBe("wof:101729803")

		// Absent country (JP) returns null without loading any blob and stays deterministic.
		const jpResult = makeResult({
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
			countryCode: "JP",
		})

		const jpOutcome = await runLearnedCorrectionRouting(
			jpResult,
			{ raw: jpResult.input, roots: [] },
			{ neuralSpanRetrieval: true, spanEmbedRetriever: countryMap }
		)

		expect(loadCountrySpy).toHaveBeenCalledTimes(1)
		expect(jpOutcome.retrievedCandidates).toEqual([])
	})

	it("restricts automatic FIX per verified script via allowedScripts while keeping CONFIRM retrieval independently controllable", async () => {
		const artifact: LearnedCandidateRankerArtifact = {
			...makeRankerArtifact(),
			allowedScripts: ["Latin", "Cyrillic", "Japanese", "Arabic", "Han"],
		}

		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)

		const retriever: LearnedSpanRetriever = {
			embedSpan: embedSpy,
			loadScopeBlob: blobSpy,
		}

		// Allowed script (Latin in US) authorizes FIX and invokes the ranker.
		const latinResult = makeResult({
			input: "Redmund, WA",
			countryCode: "US",
			locality: "Redmund",
			street: null,
			house_number: null,
			components: { locality: "Redmund", region: "WA" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const latinTelemetry = createLearnedRoutingTelemetry()

		const latinOutcome = await runLearnedCorrectionRouting(
			latinResult,
			{ raw: latinResult.input, roots: [] },
			{
				learnedRanker: true,
				neuralSpanRetrieval: true,
				learnedRankerArtifact: artifact,
				spanEmbedRetriever: retriever,
				telemetry: latinTelemetry,
			}
		)

		expect(latinOutcome.invoked).toBe(true)
		expect(latinOutcome.scriptBlocked).toBe(false)
		expect(latinOutcome.fixAuthorized).toBe(true)
		expect(latinOutcome.detectedScript).toBe("Latin")
		expect(latinTelemetry.gbdtRankerCalls).toBe(1)

		// Unpromoted script (Thai) refuses automatic FIX while permitting non-mutating CONFIRM retrieval by default.
		embedSpy.mockClear()
		blobSpy.mockClear()

		const thaiResult = makeResult({
			input: "กรุงเทพมหานคร 10200",
			countryCode: "TH",
			locality: "กรุงเทพมหานคร",
			street: null,
			house_number: null,
			components: { locality: "กรุงเทพมหานคร", postcode: "10200" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const thaiConfirmOutcome = await runLearnedCorrectionRouting(
			thaiResult,
			{ raw: thaiResult.input, roots: [] },
			{
				learnedRanker: true,
				neuralSpanRetrieval: true,
				learnedRankerArtifact: artifact,
				spanEmbedRetriever: retriever,
			}
		)

		expect(thaiConfirmOutcome.invoked).toBe(true)
		expect(thaiConfirmOutcome.scriptBlocked).toBe(false)
		expect(thaiConfirmOutcome.fixAuthorized).toBe(false)
		expect(thaiConfirmOutcome.fixAuthorizationReason).toBe(CorrectionFixAuthorizationReason.ScriptNotPromotedForFix)
		expect(thaiConfirmOutcome.confirmRetrievalAllowed).toBe(true)
		expect(thaiConfirmOutcome.detectedScript).toBe("Thai")
		expect(thaiConfirmOutcome.adoptedCandidate).toBeNull()
		expect(thaiConfirmOutcome.rankerResult?.action).not.toBe(LearnedRankerAction.Fix)

		// Explicit `allowConfirmSuggestions: false` disables Thai retrieval with 0 learned calls.
		embedSpy.mockClear()
		blobSpy.mockClear()

		const thaiTelemetry = createLearnedRoutingTelemetry()
		const thaiDiagnostics: LearnedRoutingDiagnostic[] = []

		const thaiOutcome = await runLearnedCorrectionRouting(
			thaiResult,
			{ raw: thaiResult.input, roots: [] },
			{
				learnedRanker: true,
				neuralSpanRetrieval: true,
				learnedRankerArtifact: artifact,
				spanEmbedRetriever: retriever,
				allowConfirmSuggestions: false,
				onDiagnostic: (diag) => thaiDiagnostics.push(diag),
				telemetry: thaiTelemetry,
			}
		)

		expect(thaiOutcome.invoked).toBe(false)
		expect(thaiOutcome.scriptBlocked).toBe(true)
		expect(thaiOutcome.fixAuthorized).toBe(false)
		expect(thaiOutcome.confirmRetrievalAllowed).toBe(false)
		expect(thaiOutcome.detectedScript).toBe("Thai")
		expect(thaiOutcome.rankerResult).toBeNull()
		expect(thaiTelemetry.gbdtRankerCalls).toBe(0)
		expect(thaiTelemetry.spanEmbedCalls).toBe(0)
		expect(thaiTelemetry.rabitqBlobReads).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
		expect(thaiDiagnostics.some((d) => d.code === "script_not_allowed")).toBe(true)

		// Option-level allowedScripts + confirmRetrievalScripts narrows both controls (intersection).
		const cyrillicResult = makeResult({
			input: "Москва, Тверская улица, 12",
			countryCode: "RU",
			locality: "Москва",
			street: "Тверская улица",
			components: { locality: "Москва", street: "Тверская улица", house_number: "12" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const narrowedOutcome = await runLearnedCorrectionRouting(
			cyrillicResult,
			{ raw: cyrillicResult.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: artifact,
				allowedScripts: ["Latin"],
				confirmRetrievalScripts: ["Latin"],
			}
		)

		expect(narrowedOutcome.invoked).toBe(false)
		expect(narrowedOutcome.scriptBlocked).toBe(true)
		expect(narrowedOutcome.fixAuthorized).toBe(false)
		expect(narrowedOutcome.confirmRetrievalAllowed).toBe(false)
		expect(narrowedOutcome.detectedScript).toBe("Cyrillic")
		expect(narrowedOutcome.telemetry.gbdtRankerCalls).toBe(0)
		expect(LearnedRankerAction.Fix).toBe("FIX")
	})

	it("threads real population, region-abbreviation parentAgreement, hasUnresolvedPremise, and isCoarseAdmin without fabricating candidate postcodes", () => {
		const raw = "999 Fake St, Pittsburgh, PA 15213"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Pittsburgh",
					start: 13,
					end: 23,
					confidence: 0.99,
					lat: 40.4406,
					lon: -79.9959,
					placeID: "wof:101718805",
					children: [],
					metadata: {
						resolver_name: "Pittsburgh",
						resolver_country: "US",
						resolver_score: 5.48,
						resolver_population: 302_971,
					},
					alternatives: [
						{
							id: 85_688_481,
							name: "Pennsylvania",
							placetype: "region",
							country: "US",
							lat: 40.9,
							lon: -77.8,
							score: 7.11,
							population: 13_002_700,
						},
					],
				},
				{
					tag: "region",
					value: "PA",
					start: 25,
					end: 27,
					confidence: 0.99,
					lat: 40.9,
					lon: -77.8,
					placeID: "wof:85688481",
					children: [],
					metadata: { resolver_name: "Pennsylvania", resolver_country: "US" },
				},
			],
		}

		const result = makeResult({
			input: raw,
			resolution_tier: "admin",
			street: "Fake St",
			house_number: "999",
			locality: "Pittsburgh",
			region: "PA",
			postcode: "15213",
			components: {
				house_number: "999",
				street: "Fake St",
				locality: "Pittsburgh",
				region: "PA",
				postcode: "15213",
			},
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
				{
					name: "Pennsylvania",
					tag: "region",
					value: "PA",
					placetype: "region",
					lat: 40.9,
					lon: -77.8,
					countryCode: "US",
					placeID: "wof:85688481",
					score: 7.11,
				},
			],
		})

		const { candidates } = buildRankerInputFromResult(result, [], { tree })

		expect(candidates[0]?.postcode).toBeNull()
		expect(candidates[0]?.population).toBe(302_971)
		expect(candidates[0]?.parentAgreement).toBe(true)
		expect(candidates[0]?.isCoarseAdmin).toBe(false)
		expect(candidates[1]?.population).toBe(13_002_700)
		expect(candidates[1]?.isCoarseAdmin).toBe(true)

		expect(computeHasUnresolvedPremise(result, candidates)).toBe(true)
		expect(classifyQueryPremise(result, candidates).hasStatedStreetAndNumber).toBe(true)
		expect(classifyQueryPremise(result, candidates).hasUnresolvedPremise).toBe(true)

		const localityOnly = makeResult({
			resolution_tier: "admin",
			street: null,
			house_number: null,
			components: { locality: "Pittsburgh", region: "PA" },
		})

		expect(computeHasUnresolvedPremise(localityOnly, candidates)).toBe(false)

		const bareVenueAdmin = makeResult({
			resolution_tier: "admin",
			street: null,
			house_number: null,
			components: { venue: "Upati", region: "KwaZulu-Natal" },
		})

		expect(classifyQueryPremise(bareVenueAdmin, candidates).hasStatedVenue).toBe(true)
		expect(computeHasUnresolvedPremise(bareVenueAdmin, candidates)).toBe(true)
	})

	it("skips constrained Viterbi scoring on exact matches and address_point skips while scoring non-exact candidates without mutating cached emissions", async () => {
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

		const emissionsSnapshot = emissions.map((row) => [...row])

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

		const artifact = makeRankerArtifact()

		// Exact-match fast path: zero constrained Viterbi calls.
		const exactTelemetry = createLearnedRoutingTelemetry()

		const exactOutcome = await runLearnedCorrectionRouting(makeResult(), makeExactTree(), {
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			cachedViterbiDecodeState,
			telemetry: exactTelemetry,
		})

		expect(exactOutcome.invoked).toBe(false)
		expect(exactTelemetry.exactPathShortCircuited).toBe(true)
		expect(exactTelemetry.constrainedDecodeCalls).toBe(0)
		expect(exactTelemetry.gbdtRankerCalls).toBe(0)

		// Non-exact address_point with only WOF admin candidates (`shouldConsultRankerForResult === false`): zero calls.
		const skippedAPTelemetry = createLearnedRoutingTelemetry()

		const skippedAPResult = makeResult({
			resolution_tier: "address_point",
			matched_key: {
				matchedNumber: "15860",
				numberMatch: "written",
				matchedStreet: "northeast one microsoft way",
				streetMatch: "fuzzy-edit1",
			},
			candidates: [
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
		})

		await runLearnedCorrectionRouting(
			skippedAPResult,
			{ raw: skippedAPResult.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: artifact,
				cachedViterbiDecodeState,
				telemetry: skippedAPTelemetry,
			}
		)

		expect(skippedAPTelemetry.constrainedDecodeCalls).toBe(0)
		expect(skippedAPTelemetry.gbdtRankerCalls).toBe(0)

		// Non-exact admin candidate list: constrained Viterbi runs once per candidate without mutating emissions.
		const nonExactTelemetry = createLearnedRoutingTelemetry()

		const nonExactResult = makeResult({
			input: "123 Paris St London",
			resolution_tier: "admin",
			street: "Paris St",
			house_number: "123",
			locality: "London",
			countryCode: "GB",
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
		})

		const nonExactOutcome = await runLearnedCorrectionRouting(
			nonExactResult,
			{ raw: nonExactResult.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: artifact,
				cachedViterbiDecodeState,
				telemetry: nonExactTelemetry,
			}
		)

		expect(nonExactTelemetry.constrainedDecodeCalls).toBe(2)
		expect(nonExactOutcome.rankerCandidates[0]?.hasConstrainedDecodeSignal).toBe(true)
		expect(nonExactOutcome.rankerCandidates[0]?.constrainedDecodeGap).toBeLessThan(0)
		expect(nonExactOutcome.rankerCandidates[1]?.hasConstrainedDecodeSignal).toBe(true)
		expect(nonExactOutcome.rankerCandidates[1]?.constrainedDecodeGap).toBe(0)
		expect(viterbiInput.emissions).toEqual(emissionsSnapshot)
		expect(stringifyJSON(nonExactResult)).not.toContain("viterbiInput")
	})

	it("exposes isDisputedCoordinate in learned routing and downgrades disputed FIX to CONFIRM", async () => {
		const disputedResult = makeResult({
			disputed: true,
			rooftop: { localityNorm: "redmond", postcode: "98052", disputed: true },
			candidates: [
				{
					name: "NE ONE MICROSOFT WAY",
					tag: "street",
					value: "NE ONE MICROSOFT WAY",
					placetype: "address_point",
					lat: 47.640115,
					lon: -122.128886,
					countryCode: "US",
					placeID: "nad:1197343",
					score: 9.5,
				},
			],
		})

		const disputedTree = makeExactTree()

		// Disputed coordinates do not take the exact-match short-circuit when learned routing is opted in.
		expect(isExactDeterministicMatch(disputedResult, disputedTree)).toBe(false)

		const highConfidenceArtifact = {
			...makeRankerArtifact(),
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: 3 }, hi: { leaf: -3 } }],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
		}

		const routing = await runLearnedCorrectionRouting(disputedResult, disputedTree, {
			learnedRanker: true,
			learnedRankerArtifact: highConfidenceArtifact,
		})

		expect(routing.invoked).toBe(true)
		expect(routing.rankerCandidates[0]?.isDisputedCoordinate).toBe(true)
		expect(routing.rankerResult?.action).toBe(LearnedRankerAction.Confirm)
		expect(routing.rankerResult?.decisionReason).toBe("disputed_source_coordinates")
		expect(routing.rankerResult?.ranked[0]?.features).toHaveLength(LEARNED_RANKER_FEATURE_NAMES.length)
		expect(routing.rankerResult?.ranked[0]?.features[25]).toBe(1)

		// finalizeLearned downgrades disputed FIX to CONFIRM even when learned switches stay off.
		const disputedForStandardize = makeResult({
			input: "15860 NE One Microwsoft Way, Redmund, WA",
			street: "NE One Microwsoft Way",
			locality: "Redmund",
			postcode: null,
			components: {
				house_number: "15860",
				street: "NE One Microwsoft Way",
				locality: "Redmund",
				region: "WA",
			},
			disputed: true,
			rooftop: { localityNorm: "redmond", postcode: "98052", disputed: true },
		})

		const disputedStdTree: AddressTree = {
			raw: disputedForStandardize.input,
			roots: [
				{
					tag: "street",
					value: "NE One Microwsoft Way",
					start: 6,
					end: 27,
					confidence: 0.99,
					children: [
						{
							tag: "house_number",
							value: "15860",
							start: 0,
							end: 5,
							confidence: 0.99,
							children: [],
							metadata: { resolution_tier: "address_point" },
						},
					],
					metadata: {
						resolution_tier: "address_point",
						address_point: {
							lat: 47.640115,
							lon: -122.128886,
							source: "usgov-nad",
							release: "2026-12-21",
							matched_number: "15860",
							number_match: "written",
							matched_street: "northeast one microsoft way",
							street_match: "fuzzy-edit1",
							disputed: true,
							record: {
								streetRaw: "Northeast ONE MICROSOFT Way",
								number: "15860",
								unit: null,
								postcode: "98052",
								locality: "REDMOND",
								region: "WA",
								names: [
									{ level: "locality", form: "postal", value: "REDMOND" },
									{ level: "region", form: "written", value: "WA" },
								],
								adminCode: "5357535",
								authority: "co.king.wa.us",
								source: "usgov-nad",
								license: "LicenseRef-USGov-Public-Domain",
								sourceRecordID: "NAD-1197343",
								sourceTextDisagreement: false,
								disputed: true,
							},
						},
					},
				},
			],
		}

		await finalizeLearned(
			disputedForStandardize,
			disputedStdTree,
			{
				learnedRanker: false,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{ includeStandardized: true, postalStandard: "usps-pub28" }
		)

		expect(disputedForStandardize.standardized?.action).toBe("CONFIRM")
		expect(disputedForStandardize.standardized?.disputed).toBe(true)
		expect(disputedForStandardize.standardized?.issues.some((i) => i.code === "disputed_source_coordinates")).toBe(true)
	})

	it("binds retrieval cache keys to index version and topK, counts rabitqBlobReads only on misses, bounds LRU cache, and degrades on load/embed failures", async () => {
		const rotUS = await createRaBitQRotation(16, "cache-seed-us")
		const rotFR = await createRaBitQRotation(16, "cache-seed-fr")
		const rotDE = await createRaBitQRotation(16, "cache-seed-de")

		const vec = new Float32Array(16)
		vec[0] = 1

		const makeBlob = (rot: typeof rotUS, snap: string) =>
			buildRaBitQIndex({
				recordIDs: [0, 1],
				vectors: [Array.from(vec), Array.from(vec)],
				rotation: rot,
				bitDepth: 8,
				encoderVersion: "span-embed-v1",
				normalizerVersion: "byte-units-v1",
				sourceSnapshotHash: snap,
			})

		const usBlobV1 = makeBlob(rotUS, "snap-us-v1")
		const usBlobV2 = makeBlob(rotUS, "snap-us-v2")
		const frBlob = makeBlob(rotFR, "snap-fr-v1")
		const deBlob = makeBlob(rotDE, "snap-de-v1")

		const makeManifest = (usSnap: string, usHash: string): CountryRBQ1DirectoryManifest => ({
			schemaVersion: 1,
			createdAt: "2026-12-23T00:00:00Z",
			encoderVersion: "span-embed-v1",
			encoderSHA256: "a".repeat(64),
			normalizerVersion: "byte-units-v1",
			bitDepth: 8,
			dim: 16,
			maxRecordsPerCountry: 12_000,
			totalCountries: 3,
			totalRecords: 6,
			maxBlobBytes: usBlobV1.byteLength,
			entries: {
				US: {
					country: "US",
					file: "us.rbq1",
					recordCount: 2,
					blobByteLength: usBlobV1.byteLength,
					blobSHA256: usHash,
					bitDepth: 8,
					dim: 16,
					encoderVersion: "span-embed-v1",
					normalizerVersion: "byte-units-v1",
					rotationSeed: "cache-seed-us",
					rotationSeedHash: rotUS.seedHash,
					sourceSnapshotHash: usSnap,
				},
				FR: {
					country: "FR",
					file: "fr.rbq1",
					recordCount: 2,
					blobByteLength: frBlob.byteLength,
					blobSHA256: "c".repeat(64),
					bitDepth: 8,
					dim: 16,
					encoderVersion: "span-embed-v1",
					normalizerVersion: "byte-units-v1",
					rotationSeed: "cache-seed-fr",
					rotationSeedHash: rotFR.seedHash,
					sourceSnapshotHash: "snap-fr-v1",
				},
				DE: {
					country: "DE",
					file: "de.rbq1",
					recordCount: 2,
					blobByteLength: deBlob.byteLength,
					blobSHA256: "d".repeat(64),
					bitDepth: 8,
					dim: 16,
					encoderVersion: "span-embed-v1",
					normalizerVersion: "byte-units-v1",
					rotationSeed: "cache-seed-de",
					rotationSeedHash: rotDE.seedHash,
					sourceSnapshotHash: "snap-de-v1",
				},
			},
		})

		const mapV1 = new ScopedRBQ1IndexMap({
			manifest: makeManifest("snap-us-v1", "1".repeat(64)),
			maxLoadedCountries: 2,
			embedSpan: async () => vec,
			loadCountryBlob: async (cc) => (cc === "US" ? usBlobV1 : cc === "FR" ? frBlob : cc === "DE" ? deBlob : null),
			resolveHit: (country, hit) => ({
				recordID: hit.recordID,
				id: `wof:${country}:v1:${hit.recordID}`,
				name: `${country}-v1-${hit.recordID}`,
				countryCode: country,
				placetype: "locality",
				embedCosine: hit.score,
			}),
		})

		const mapV2 = new ScopedRBQ1IndexMap({
			manifest: makeManifest("snap-us-v2", "2".repeat(64)),
			maxLoadedCountries: 2,
			embedSpan: async () => vec,
			loadCountryBlob: async (cc) => (cc === "US" ? usBlobV2 : null),
			resolveHit: (country, hit) => ({
				recordID: hit.recordID,
				id: `wof:${country}:v2:${hit.recordID}`,
				name: `${country}-v2-${hit.recordID}`,
				countryCode: country,
				placetype: "locality",
				embedCosine: hit.score,
			}),
		})

		const backingCache = new Map<string, readonly LearnedSpanRetrievalCandidate[]>()

		const sharedCache: SharedRetrievalCache = {
			get: (k) => backingCache.get(k),
			set: (k, v) => {
				backingCache.set(k, v)
			},
		}

		const nonExactUS = () =>
			makeResult({
				lat: null,
				lon: null,
				resolution_tier: "admin",
				matched_key: undefined,
				countryCode: "US",
				street: null,
				house_number: null,
				locality: "Redmund",
			})

		// 1. Cold query (topK=1, v1): 1 embed, 1 blob read.
		const t1 = createLearnedRoutingTelemetry()

		const o1 = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: mapV1,
				sharedRetrievalCache: sharedCache,
				topK: 1,
				telemetry: t1,
			}
		)

		expect(o1.retrievedCandidates).toHaveLength(1)
		expect(o1.retrievedCandidates[0]?.id).toBe("wof:US:v1:0")
		expect(t1.spanEmbedCalls).toBe(1)
		expect(t1.rabitqBlobReads).toBe(1)

		// 2. Identical query + topK + index version hits sharedRetrievalCache: 0 embed calls, 0 blob reads.
		const t2 = createLearnedRoutingTelemetry()

		const o2 = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: mapV1,
				sharedRetrievalCache: sharedCache,
				topK: 1,
				telemetry: t2,
			}
		)

		expect(o2.retrievedCandidates).toHaveLength(1)
		expect(t2.spanEmbedCalls).toBe(0)
		expect(t2.rabitqBlobReads).toBe(0)

		// 3. A topK change to 2 misses sharedRetrievalCache because the key binds topK.
		//    ScopedRBQ1IndexMap serves the cached blob (1 embed, 0 blob reads).
		const t3 = createLearnedRoutingTelemetry()

		const o3 = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: mapV1,
				sharedRetrievalCache: sharedCache,
				topK: 2,
				telemetry: t3,
			}
		)

		expect(o3.retrievedCandidates).toHaveLength(2)
		expect(t3.spanEmbedCalls).toBe(1)
		expect(t3.rabitqBlobReads).toBe(0)

		// 4. A different index version (mapV2) misses sharedRetrievalCache because the key binds index version.
		const t4 = createLearnedRoutingTelemetry()

		const o4 = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: mapV2,
				sharedRetrievalCache: sharedCache,
				topK: 1,
				telemetry: t4,
			}
		)

		expect(o4.retrievedCandidates[0]?.id).toBe("wof:US:v2:0")
		expect(t4.spanEmbedCalls).toBe(1)
		expect(t4.rabitqBlobReads).toBe(1)

		// 5. LRU eviction in ScopedRBQ1IndexMap (maxLoadedCountries = 2): loading FR and DE evicts US.
		await mapV1.loadScopeBlob("FR:global")
		await mapV1.loadScopeBlob("DE:global")
		const diag = mapV1.diagnostics()

		expect(diag.loadedCountryCount).toBe(2)
		expect(diag.maxLoadedCountries).toBe(2)
		expect(diag.evictionCount).toBe(1)
		expect(diag.loadedCountries).toEqual(["FR", "DE"])
		expect(diag.loadedBlobBytes).toBe(frBlob.byteLength + deBlob.byteLength)

		// 6. Embed and load failures degrade to deterministic service without crashing.
		//    Private-query cache bypass remains preserved.
		const failingEmbedDiagnostics: LearnedRoutingDiagnostic[] = []
		const failingEmbedTelemetry = createLearnedRoutingTelemetry()

		const failedEmbedOutcome = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				isPrivateOrBYODQuery: true,
				sharedRetrievalCache: sharedCache,
				spanEmbedRetriever: {
					embedSpan: async () => {
						throw new Error("simulated WASM embed failure")
					},
					loadScopeBlob: async () => null,
				},
				onDiagnostic: (d) => failingEmbedDiagnostics.push(d),
				telemetry: failingEmbedTelemetry,
			}
		)

		expect(failedEmbedOutcome.retrievedCandidates).toEqual([])
		expect(failingEmbedTelemetry.degradedFromRaBitQError).toBe(true)
		expect(failingEmbedTelemetry.privacyBypassedSharedCache).toBe(true)

		expect(failingEmbedDiagnostics.some((d) => d.code === "rabitq_format_error" && d.degradedToDeterministic)).toBe(
			true
		)

		const failingLoadDiagnostics: LearnedRoutingDiagnostic[] = []
		const failingLoadTelemetry = createLearnedRoutingTelemetry()

		const failedLoadOutcome = await runLearnedCorrectionRouting(
			nonExactUS(),
			{ raw: "Redmund", roots: [] },
			{
				neuralSpanRetrieval: true,
				spanEmbedRetriever: {
					embedSpan: async () => vec,
					loadScopeBlob: async () => {
						throw new Error("simulated R2 sidecar fetch error")
					},
				},
				onDiagnostic: (d) => failingLoadDiagnostics.push(d),
				telemetry: failingLoadTelemetry,
			}
		)

		expect(failedLoadOutcome.retrievedCandidates).toEqual([])
		expect(failingLoadTelemetry.degradedFromRaBitQError).toBe(true)
		expect(failingLoadDiagnostics.some((d) => d.code === "rabitq_format_error" && d.degradedToDeterministic)).toBe(true)
	})

	it("Decision 3A: treats missing corruptionLogits as unavailable and skips exact matches before consulting the corruption head", async () => {
		// Missing or empty corruptionLogits reports available=false.
		expect(evaluateCorruptionRouting(null).available).toBe(false)
		expect(evaluateCorruptionRouting(undefined).available).toBe(false)
		expect(evaluateCorruptionRouting([]).available).toBe(false)
		expect(evaluateCorruptionRouting([[]]).available).toBe(false)

		// Missing corruptionLogits with corruptionHeadRouting: true and non-null lat keeps retrieval active.
		const embedSpy = vi.fn(async () => new Float32Array(16).fill(0.1))
		const blobSpy = vi.fn(async () => null)

		const nonExactWithLat = makeResult({
			input: "Redmund, WA",
			street: null,
			house_number: null,
			locality: "Redmund",
			region: "WA",
			lat: 47.674,
			lon: -122.1215,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const fuzzyTree: AddressTree = {
			raw: "Redmund, WA",
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					children: [],
					metadata: { resolver_fuzzy_match: true, resolver_name: "Redmond", resolver_country: "US" },
				},
			],
		}

		const missingLogitsOutcome = await runLearnedCorrectionRouting(nonExactWithLat, fuzzyTree, {
			neuralSpanRetrieval: true,
			corruptionHeadRouting: true,
			corruptionLogits: null,
			spanEmbedRetriever: { embedSpan: embedSpy, loadScopeBlob: blobSpy },
		})

		expect(missingLogitsOutcome.invoked).toBe(true)
		expect(missingLogitsOutcome.corruptionVerdict).toBeNull()
		expect(embedSpy).toHaveBeenCalledTimes(1)

		// Positive error logits never defeat the deterministic exact-match short-circuit.
		embedSpy.mockClear()
		blobSpy.mockClear()

		const typoRow = new Array<number>(CORRUPTION_CLASS_NAMES.length).fill(-5)
		typoRow[4] = 8
		const exactTelemetry = createLearnedRoutingTelemetry()

		const exactOutcome = await runLearnedCorrectionRouting(makeResult(), makeExactTree(), {
			learnedRanker: true,
			neuralSpanRetrieval: true,
			corruptionHeadRouting: true,
			learnedRankerArtifact: makeRankerArtifact(),
			spanEmbedRetriever: { embedSpan: embedSpy, loadScopeBlob: blobSpy },
			corruptionLogits: [typoRow],
			telemetry: exactTelemetry,
		})

		expect(exactOutcome.invoked).toBe(false)
		expect(exactOutcome.corruptionVerdict).toBeNull()
		expect(exactTelemetry.exactPathShortCircuited).toBe(true)
		expect(exactTelemetry.gbdtRankerCalls).toBe(0)
		expect(exactTelemetry.spanEmbedCalls).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
	})

	it("keeps coordinates, countryCode, candidates, and hierarchy intact on ranker CONFIRM", async () => {
		const baseArtifact = makeRankerArtifact()

		// Produce a CONFIRM decision favoring candidate index 1 over candidate index 0.
		const confirmRunnerUpArtifact: LearnedCandidateRankerArtifact = {
			...baseArtifact,
			model: {
				base: 0,
				lr: 1,
				trees: [
					{ f: 0, thr: 0.5, lo: { leaf: 0.5 }, hi: { leaf: -2 } },
					{ f: 2, thr: 0.5, lo: { leaf: 0 }, hi: { leaf: 1.5 } },
				],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0.1, 0.55, 0.7] },
			fixThreshold: 0.95,
			confirmThreshold: 0.4,
		}

		const raw = "Springfield, US"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Springfield",
					start: 0,
					end: 11,
					confidence: 0.98,
					lat: 39.7817,
					lon: -89.6501,
					placeID: "wof:101711867",
					children: [],
					metadata: { resolver_name: "Springfield", resolver_country: "US" },
				},
			],
		}

		const result = makeResult({
			input: raw,
			street: null,
			house_number: null,
			postcode: null,
			region: null,
			locality: "Springfield",
			countryCode: "US",
			lat: 39.7817,
			lon: -89.6501,
			resolution_tier: "admin",
			matched_key: undefined,
			components: { locality: "Springfield" },
			hierarchy: [
				{
					tag: "locality",
					value: "Springfield",
					name: "Springfield",
					lat: 39.7817,
					lon: -89.6501,
					placeID: "wof:101711867",
					in_winner_lineage: true,
				},
			],
			candidates: [
				{
					name: "Springfield",
					tag: "locality",
					value: "Springfield",
					placetype: "locality",
					lat: 39.7817,
					lon: -89.6501,
					countryCode: "US",
					placeID: "wof:101711867",
					score: 5,
				},
				{
					name: "Springfield",
					tag: "locality",
					value: "Springfield",
					placetype: "locality",
					lat: 42.1015,
					lon: -72.5898,
					countryCode: "CA",
					placeID: "wof:85950651",
					score: 4.8,
				},
			],
		})

		const outcome = await runLearnedCorrectionRouting(result, tree, {
			learnedRanker: true,
			learnedRankerArtifact: confirmRunnerUpArtifact,
		})

		expect(outcome.rankerResult?.action).toBe(LearnedRankerAction.Confirm)
		expect(outcome.adoptedCandidate).toBeNull()
		expect(result.lat).toBe(39.7817)
		expect(result.lon).toBe(-89.6501)
		expect(result.countryCode).toBe("US")
		expect(result.candidates[0]?.placeID).toBe("wof:101711867")
		expect(result.hierarchy[0]?.placeID).toBe("wof:101711867")
	})

	it("excludes ODbL-origin candidates from buildRankerInputFromResult when excludeOSMSources is true", () => {
		const result = makeResult({
			input: "Huambo",
			street: null,
			house_number: null,
			postcode: null,
			region: null,
			locality: "Huambo",
			countryCode: "AO",
			lat: -12.7761,
			lon: 15.7392,
			resolution_tier: "admin",
			candidates: [
				{
					name: "Huambo",
					tag: "locality",
					value: "Huambo",
					placetype: "locality",
					lat: -12.7761,
					lon: 15.7392,
					countryCode: "AO",
					placeID: "wof:421188309",
					score: 6.1,
				},
				{
					name: "Huambo",
					tag: "locality",
					value: "Huambo",
					placetype: "locality",
					lat: -15.731,
					lon: -72.106,
					countryCode: "PE",
					placeID: "overture:8827432997701",
					score: 3.5,
				},
				{
					name: "BT1 1AA",
					tag: "postcode",
					value: "BT1 1AA",
					placetype: "postalcode",
					lat: 54.5973,
					lon: -5.9301,
					countryCode: "GB",
					placeID: "ni-osm:9800000000001",
					score: 2,
				},
			],
		})

		const retrieved = [
			{
				recordID: 8_993_610_587_523,
				id: "overture:8993610587523",
				name: "Lobito",
				countryCode: "AO",
				placetype: "locality",
				embedCosine: 0.91,
				source: "overture-divisions",
			},
			{
				recordID: 421_188_310,
				id: "wof:421188310",
				name: "Huambo Province",
				countryCode: "AO",
				placetype: "region",
				embedCosine: 0.88,
				source: "whosonfirst",
			},
		]

		const defaultBuilt = buildRankerInputFromResult(result, retrieved)

		expect(defaultBuilt.candidates.map((cand) => cand.id)).toEqual([
			"wof:421188309",
			"overture:8827432997701",
			"ni-osm:9800000000001",
			"overture:8993610587523",
			"wof:421188310",
		])

		const filteredBuilt = buildRankerInputFromResult(result, retrieved, { excludeOSMSources: true })

		expect(filteredBuilt.candidates.map((cand) => cand.id)).toEqual(["wof:421188309", "wof:421188310"])
	})

	it("routes multilingual venue, trailing UPU country, visitor, and homoglyph addresses with decoupled FIX and CONFIRM policies", async () => {
		const highConfidenceArtifact: LearnedCandidateRankerArtifact = {
			...makeRankerArtifact(),
			model: {
				base: 0,
				lr: 1,
				trees: [{ f: 0, thr: 0.5, lo: { leaf: 4 }, hi: { leaf: -4 } }],
			},
			calibrator: { xs: [0, 0.5, 1], ys: [0, 0.7, 0.99] },
			allowFix: true,
			fixThreshold: 0.85,
			confirmThreshold: 0.4,
		}

		// 1. Chinese restaurant in a Western country -> geographic script Latin, Han venue preserved.
		const sfRestaurant = makeResult({
			input: "金龍酒家 123 Main St, San Francisco, CA 94108",
			countryCode: "US",
			venue: "金龍酒家",
			house_number: "123",
			street: "Main St",
			locality: "San Francisco",
			region: "CA",
			postcode: "94108",
			components: {
				venue: "金龍酒家",
				house_number: "123",
				street: "Main St",
				locality: "San Francisco",
				region: "CA",
				postcode: "94108",
			},
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const sfOutcome = await runLearnedCorrectionRouting(
			sfRestaurant,
			{ raw: sfRestaurant.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
				allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			}
		)

		expect(sfOutcome.detectedScript).toBe("Latin")
		expect(sfOutcome.fixAuthorized).toBe(true)
		expect(sfOutcome.mixedScriptProfile?.mixedScriptProfile).toBe(MixedScriptProfile.ExpectedMultilingual)
		expect(sfOutcome.mixedScriptProfile?.restrictionLevel).toBe(UTS39RestrictionLevel.HighlyRestrictive)
		expect(sfRestaurant.components.venue).toBe("金龍酒家")

		// 2. English venue in JP/TW -> Japanese/Han on geographic spans, automatic FIX blocked.
		const starbucksJP = makeResult({
			input: "Starbucks Coffee 東京都渋谷区宇田川町21-6",
			countryCode: "JP",
			venue: "Starbucks Coffee",
			house_number: null,
			street: null,
			locality: null,
			region: null,
			postcode: null,
			components: {
				venue: "Starbucks Coffee",
				prefecture: "東京都",
				municipality: "渋谷区",
				dependent_locality: "宇田川町",
				block: "21-6",
			},
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const starbucksOutcome = await runLearnedCorrectionRouting(
			starbucksJP,
			{ raw: starbucksJP.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
				allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			}
		)

		expect(starbucksOutcome.detectedScript).toBe("Japanese")
		expect(starbucksOutcome.fixAuthorized).toBe(false)
		expect(starbucksOutcome.confirmRetrievalAllowed).toBe(true)
		expect(starbucksOutcome.rankerResult?.action).toBe(LearnedRankerAction.Confirm)
		expect(starbucksOutcome.rankerResult?.decisionReason).toBe(LearnedRankerDecisionReason.FixDisabled)
		expect(starbucksOutcome.adoptedCandidate).toBeNull()

		const hsrTW = makeResult({
			input: "HSR Hsinchu Station 302新竹縣竹北市高鐵七路6號",
			countryCode: "TW",
			venue: "HSR Hsinchu Station",
			house_number: "6號",
			street: "高鐵七路",
			locality: "竹北市",
			region: null,
			postcode: "302",
			components: {
				venue: "HSR Hsinchu Station",
				postcode: "302",
				prefecture: "新竹縣",
				locality: "竹北市",
				street: "高鐵七路",
				house_number: "6號",
			},
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const hsrOutcome = await runLearnedCorrectionRouting(
			hsrTW,
			{ raw: hsrTW.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
				allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			}
		)

		expect(hsrOutcome.detectedScript).toBe("Han")
		expect(hsrOutcome.fixAuthorized).toBe(false)
		expect(hsrOutcome.rankerResult?.action).toBe(LearnedRankerAction.Confirm)

		// 3. Native CJK with trailing UPU uppercase country -> Japanese / Han, FIX blocked.
		const upuJP = makeResult({
			input: "東京都渋谷区道玄坂1-2-3, JAPAN",
			countryCode: "JP",
			house_number: null,
			street: null,
			locality: null,
			region: null,
			postcode: null,
			components: {
				prefecture: "東京都",
				municipality: "渋谷区",
				dependent_locality: "道玄坂",
				block: "1-2-3",
				country: "JAPAN",
			},
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const upuJPOutcome = await runLearnedCorrectionRouting(
			upuJP,
			{ raw: upuJP.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
				allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			}
		)

		expect(upuJPOutcome.detectedScript).toBe("Japanese")
		expect(upuJPOutcome.fixAuthorized).toBe(false)

		// 4. US ja-Jpan katakana visitor (`ニューヨーク市`) -> FIX blocked, CONFIRM suggestions returned,
		// user script never rewritten into English.
		const nyKatakana = makeResult({
			input: "ニューヨーク市",
			countryCode: "US",
			house_number: null,
			street: null,
			locality: "ニューヨーク市",
			region: null,
			postcode: null,
			components: { locality: "ニューヨーク市" },
			lat: 40.7128,
			lon: -74.006,
			resolution_tier: "admin",
			matched_key: undefined,
			hierarchy: [
				{
					tag: "locality",
					value: "ニューヨーク市",
					name: "New York",
					lat: 40.7128,
					lon: -74.006,
					placeID: "wof:85977539",
					in_winner_lineage: true,
				},
			],
			candidates: [
				{
					name: "New York",
					tag: "locality",
					value: "ニューヨーク市",
					placetype: "locality",
					lat: 40.7128,
					lon: -74.006,
					countryCode: "US",
					placeID: "wof:85977539",
					score: 6.5,
				},
			],
		})

		const nyFuzzyTree: AddressTree = {
			raw: "ニューヨーク市",
			roots: [
				{
					tag: "locality",
					value: "ニューヨーク市",
					start: 0,
					end: 7,
					confidence: 0.99,
					lat: 40.7128,
					lon: -74.006,
					placeID: "wof:85977539",
					children: [],
					metadata: {
						resolver_name: "New York",
						resolver_country: "US",
						resolver_fuzzy_match: true,
					},
				},
			],
		}

		await finalizeLearned(
			nyKatakana,
			nyFuzzyTree,
			{
				learnedRanker: true,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				allowOSMStandardization: false,
			},
			{
				includeStandardized: true,
				learnedRankerArtifact: highConfidenceArtifact,
			}
		)

		expect(nyKatakana.standardized?.action).toBe("CONFIRM")
		expect(nyKatakana.standardized?.corrections).toEqual([])
		expect(nyKatakana.standardized?.components.locality).toBe("ニューヨーク市")
		expect(nyKatakana.standardized?.suggestions?.some((entry) => entry.label.includes("New York"))).toBe(true)

		// 5. JP en-Latn visitor (`Shibuya, Tokyo, Japan`) -> admin CONFIRM allowed, never Latin premise FIX.
		const jpLatinVisitor = makeResult({
			input: "Shibuya, Tokyo, Japan",
			countryCode: "JP",
			house_number: null,
			street: null,
			locality: "Shibuya",
			region: "Tokyo",
			postcode: null,
			components: { locality: "Shibuya", region: "Tokyo", country: "Japan" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
			candidates: [
				{
					name: "Shibuya",
					tag: "locality",
					value: "Shibuya",
					placetype: "locality",
					lat: 35.658,
					lon: 139.7016,
					countryCode: "JP",
					placeID: "wof:101934461",
					score: 6.2,
				},
			],
		})

		const jpLatinOutcome = await runLearnedCorrectionRouting(
			jpLatinVisitor,
			{ raw: jpLatinVisitor.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
				allowedScripts: DEFAULT_PROMOTED_CORRECTION_SCRIPTS,
			}
		)

		expect(jpLatinOutcome.detectedScript).toBe("Latin")
		expect(jpLatinOutcome.fixAuthorized).toBe(false)

		expect(jpLatinOutcome.fixAuthorizationReason).toBe(CorrectionFixAuthorizationReason.CountryScriptNotSupportedForFix)

		expect(jpLatinOutcome.confirmRetrievalAllowed).toBe(true)
		expect(jpLatinOutcome.rankerResult?.action).toBe(LearnedRankerAction.Confirm)
		expect(jpLatinOutcome.adoptedCandidate).toBeNull()

		// 6. Intra-token Latn+Cyrl homoglyph (`Mоscow`) flags homoglyph_suspect on routing outcome.
		const homoglyphResult = makeResult({
			input: "123 M\u043Escow St, ID 83843",
			countryCode: "US",
			house_number: "123",
			street: "M\u043Escow St",
			locality: null,
			region: "ID",
			postcode: "83843",
			components: { house_number: "123", street: "M\u043Escow St", region: "ID", postcode: "83843" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			matched_key: undefined,
		})

		const homoglyphOutcome = await runLearnedCorrectionRouting(
			homoglyphResult,
			{ raw: homoglyphResult.input, roots: [] },
			{
				learnedRanker: true,
				learnedRankerArtifact: highConfidenceArtifact,
			}
		)

		expect(homoglyphOutcome.mixedScriptProfile?.mixedScriptProfile).toBe(MixedScriptProfile.HomoglyphSuspect)
		expect(homoglyphOutcome.mixedScriptProfile?.homoglyphSuspectTokens).toEqual(["M\u043Escow"])

		// 7. Exact deterministic match on a non-Latin query executes 0 embedder, 0 RBQ1, and 0 GBDT calls.
		const embedSpy = vi.fn(async () => new Float32Array(16))
		const blobSpy = vi.fn(async () => null)
		const exactNonLatinTelemetry = createLearnedRoutingTelemetry()

		const exactJapaneseResult = makeResult({
			input: "東京都渋谷区道玄坂1-2-3",
			countryCode: "JP",
			house_number: null,
			street: null,
			locality: "渋谷区",
			region: "東京都",
			postcode: null,
			components: { prefecture: "東京都", municipality: "渋谷区", dependent_locality: "道玄坂", block: "1-2-3" },
			lat: 35.6595,
			lon: 139.6982,
			resolution_tier: "admin",
			matched_key: undefined,
			candidates: [
				{
					name: "渋谷区",
					tag: "locality",
					value: "渋谷区",
					placetype: "locality",
					lat: 35.6595,
					lon: 139.6982,
					countryCode: "JP",
					placeID: "wof:101934461",
					score: 8,
				},
			],
		})

		const exactJapaneseTree: AddressTree = {
			raw: "東京都渋谷区道玄坂1-2-3",
			roots: [
				{
					tag: "locality",
					value: "渋谷区",
					start: 3,
					end: 6,
					confidence: 0.99,
					lat: 35.6595,
					lon: 139.6982,
					placeID: "wof:101934461",
					children: [],
					metadata: { resolver_exact_match: true },
				},
			],
		}

		const exactNonLatinOutcome = await runLearnedCorrectionRouting(exactJapaneseResult, exactJapaneseTree, {
			learnedRanker: true,
			neuralSpanRetrieval: true,
			learnedRankerArtifact: highConfidenceArtifact,
			spanEmbedRetriever: { embedSpan: embedSpy, loadScopeBlob: blobSpy },
			telemetry: exactNonLatinTelemetry,
		})

		expect(exactNonLatinOutcome.invoked).toBe(false)
		expect(exactNonLatinOutcome.detectedScript).toBe("Japanese")
		expect(exactNonLatinTelemetry.exactPathShortCircuited).toBe(true)
		expect(exactNonLatinTelemetry.gbdtRankerCalls).toBe(0)
		expect(exactNonLatinTelemetry.spanEmbedCalls).toBe(0)
		expect(exactNonLatinTelemetry.rabitqBlobReads).toBe(0)
		expect(embedSpy).not.toHaveBeenCalled()
		expect(blobSpy).not.toHaveBeenCalled()
	})
})
