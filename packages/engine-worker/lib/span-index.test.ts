// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import type { SpanIndexSearchHit } from "@mailwoman/gazetteer-worker/span-index"
import { buildBIOEndMask, buildBIOStartMask, buildBIOTransitionMask, viterbi } from "@mailwoman/neural"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { createLearnedRoutingTelemetry } from "mailwoman/geocode/correction/learned-routing"
import { describe, expect, test, vi } from "vitest"

import { createEngineWorkerEngine, type ReleasePipeline, type ReleasePipelineParseOptions } from "#engine"

type LookupQuery = Parameters<MailwomanLookupLike["findPlace"]>[0]

function node(tag: AddressNode["tag"], value: string, start: number, end: number): AddressNode {
	return { tag, value, start, end, confidence: 0.9, children: [] }
}

const UNIQUE_SEATTLE = [
	{ id: 101_730_401, name: "Seattle", placetype: "locality", country: "US", lat: 47.6062, lon: -122.3321, score: 1 },
]

const AMBIGUOUS_SPRINGFIELDS = [
	{ id: 85_971_363, name: "Springfield", placetype: "locality", country: "US", lat: 37.21, lon: -93.29, score: 1 },
	{ id: 85_950_393, name: "Springfield", placetype: "locality", country: "US", lat: 42.1, lon: -72.59, score: 0.9 },
]

const SAMPLE_HITS: SpanIndexSearchHit[] = [
	{
		recordID: 0,
		fullID: "wof:8589934593",
		name: "Redmond",
		country: "US",
		parentID: "wof:85688623",
		placetype: "locality",
		lat: 47.674,
		lon: -122.1215,
		population: 73_256,
		sourceLineage: "whosonfirst",
		score: 0.94,
	},
	{
		recordID: 1,
		fullID: "openstreetmap:node:999",
		name: "Redmond OSM",
		country: "US",
		parentID: "wof:85688623",
		placetype: "locality",
		lat: 47.674,
		lon: -122.1215,
		population: null,
		sourceLineage: "openstreetmap",
		score: 0.91,
	},
]

describe("engine-worker lazy opt-in span-index RPC client", () => {
	test("executes zero embedSpan and zero searchSpanIndex calls by default even on fallback misses", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Redmund", 0, 7), node("country", "US", 9, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (_query: LookupQuery) => []),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
		})

		await engine.geocode!("Redmund, US", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
	})

	test("executes zero embedSpan and zero searchSpanIndex calls on exact deterministic matches even when opted in", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Seattle", 0, 7)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => (query.text.toLowerCase() === "seattle" ? UNIQUE_SEATTLE : [])),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
		})

		const response = await engine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(response).toMatchObject({ locality: "Seattle", lat: 47.6062, lon: -122.3321 })
		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
	})

	test("delegates lazily to GAZETTEER.searchSpanIndex on opt-in fallback misses and filters ODbL hits when excludeOSMSources is true", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Springfield", 0, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "springfield" ? AMBIGUOUS_SPRINGFIELDS : []
			),
		}

		const queryVec = new Float32Array([0.5, 0.5, 0.5, 0.5])
		const embedSpan = vi.fn(async () => queryVec)
		const search = vi.fn(async () => SAMPLE_HITS)
		const onSpanRetrievalHits = vi.fn()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
			retrievalTopK: 6,
			onSpanRetrievalHits,
		})

		await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			excludeOSMSources: true,
		})

		expect(embedSpan).toHaveBeenCalledTimes(1)
		expect(search).toHaveBeenCalledTimes(1)

		expect(search).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "US",
				queryVector: queryVec,
				topK: 6,
			})
		)

		// ODbL hit was filtered out while permissive WOF hit with wide spr_id > 2^32 passed through.
		expect(onSpanRetrievalHits).toHaveBeenCalledTimes(1)
		const received = onSpanRetrievalHits.mock.calls[0]?.[0] as SpanIndexSearchHit[]

		expect(received.map((hit) => hit.fullID)).toEqual(["wof:8589934593"])
	})

	test("degrades gracefully when GAZETTEER.searchSpanIndex throws on an opt-in fallback miss", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Springfield", 0, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "springfield" ? AMBIGUOUS_SPRINGFIELDS : []
			),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))

		const search = vi.fn(async () => {
			throw new Error("R2 transient failure")
		})

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
		})

		const response = await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(response).toMatchObject({ locality: "Springfield", lat: 37.21, lon: -93.29 })
		expect(search).toHaveBeenCalledTimes(1)
	})
})

function makeWorkerRankerArtifact(): LearnedCandidateRankerArtifact {
	const hasConstrainedIdx = LEARNED_RANKER_FEATURE_NAMES.indexOf("hasConstrainedDecodeSignal")
	const hasFuzzyIdx = LEARNED_RANKER_FEATURE_NAMES.indexOf("hasFuzzyMatch")
	const popLogIdx = LEARNED_RANKER_FEATURE_NAMES.indexOf("populationLog")

	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: {
			base: 0,
			lr: 1,
			trees: [
				{
					f: hasConstrainedIdx,
					thr: 0.5,
					lo: { leaf: -1 },
					hi: {
						f: hasFuzzyIdx,
						thr: 0.5,
						lo: { leaf: 0.5 },
						hi: {
							f: popLogIdx,
							thr: 3,
							lo: { leaf: 0.2 },
							hi: { leaf: 3 },
						},
					},
				},
			],
		},
		calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
		fixThreshold: 0.8,
		confirmThreshold: 0.4,
		provenance: {
			trainedAt: "2026-12-26T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 20,
			trainRowCount: 60,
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

function makeSampleViterbiState(tokens: readonly string[]): CachedViterbiDecodeState {
	const labels = ["O", "B-locality", "I-locality"]
	const emissions = tokens.map(() => [0.1, 2.4, 0.5])

	const viterbiInput = {
		emissions,
		transitions: buildBIOTransitionMask(labels),
		startTransitions: buildBIOStartMask(labels),
		endTransitions: buildBIOEndMask(labels),
	}

	return {
		viterbiInput,
		labels,
		unconstrainedScore: viterbi(viterbiInput).score,
		tokens,
	}
}

describe("engine-worker finalizeLearned orchestration and Viterbi decode-state parity", () => {
	test("captures CachedViterbiDecodeState only when learnedRanker is enabled and runs zero learned calls on exact matches", async () => {
		const artifact = makeWorkerRankerArtifact()
		const decodeState = makeSampleViterbiState(["Seattle"])
		const observedParseOpts: Array<ReleasePipelineParseOptions | undefined> = []

		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input, opts): Promise<AddressTree> => {
				observedParseOpts.push(opts)
				opts?.onViterbiDecodeState?.(decodeState)

				return { raw: input, roots: [node("locality", "Seattle", 0, 7)] }
			},
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "seattle" ? [{ ...UNIQUE_SEATTLE[0]!, exactMatch: true, population: 737_015 }] : []
			),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		// Default engine (learnedRanker: false) passes no onViterbiDecodeState callback.
		const defaultEngine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRankerArtifact: artifact,
			spanIndexLookup: { search },
			embedSpan,
		})

		await defaultEngine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(observedParseOpts[0]).toBeUndefined()

		// Opted-in engine captures decode state, yet short-circuits exact deterministic matches with 0 learned calls.
		const exactTelemetry = createLearnedRoutingTelemetry()

		const optedInEngine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			neuralSpanRetrieval: true,
			spanIndexLookup: { search },
			embedSpan,
			learnedRoutingTelemetry: exactTelemetry,
		})

		await optedInEngine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(typeof observedParseOpts[1]?.onViterbiDecodeState).toBe("function")
		expect(exactTelemetry.exactPathShortCircuited).toBe(true)
		expect(exactTelemetry.gbdtRankerCalls).toBe(0)
		expect(exactTelemetry.spanEmbedCalls).toBe(0)
		expect(exactTelemetry.constrainedDecodeCalls).toBe(0)
		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
	})

	test("threads preserved fuzzyMatch, population, and CachedViterbiDecodeState into finalizeLearned on non-exact fuzzy hits", async () => {
		const artifact = makeWorkerRankerArtifact()
		const decodeState = makeSampleViterbiState(["Redmund"])

		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input, opts): Promise<AddressTree> => {
				opts?.onViterbiDecodeState?.(decodeState)

				return { raw: input, roots: [node("locality", "Redmund", 0, 7)] }
			},
		}

		// A single fuzzy-recovered candidate stays non-exact once CandidateResolverBackend
		// preserves fuzzyMatch and population.
		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async () => [
				{
					id: 101_729_803,
					name: "Redmond",
					placetype: "locality",
					country: "US",
					lat: 47.674,
					lon: -122.1215,
					score: 4.86,
					population: 73_256,
					exactMatch: false,
					fuzzyMatch: true as const,
				},
			]),
		}

		const embedSpan = vi.fn(async () => new Float32Array([0.5, 0.5, 0.5, 0.5]))
		const search = vi.fn(async () => [SAMPLE_HITS[0]!])
		const telemetry = createLearnedRoutingTelemetry()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			neuralSpanRetrieval: true,
			spanIndexLookup: { search },
			embedSpan,
			learnedRoutingTelemetry: telemetry,
		})

		const response = await engine.geocode!("Redmund", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			includeStandardized: true,
		})

		expect(telemetry.exactPathShortCircuited).toBe(false)
		expect(telemetry.spanEmbedCalls).toBe(1)
		expect(telemetry.gbdtRankerCalls).toBe(1)
		expect(telemetry.constrainedDecodeCalls).toBeGreaterThan(0)
		expect(embedSpan).toHaveBeenCalledTimes(1)
		expect(search).toHaveBeenCalledTimes(1)
		expect(response.standardized).toBeDefined()
	})

	test("enforces geographic-span script policy and allowConfirmSuggestions independently in finalizeLearned", async () => {
		const artifact = makeWorkerRankerArtifact()

		const jpPipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "渋谷", 0, 2)],
			}),
		}

		const ambiguousJPLookup: MailwomanLookupLike = {
			findPlace: vi.fn(async () => [
				{
					id: 1,
					name: "渋谷",
					placetype: "locality",
					country: "JP",
					lat: 35.66,
					lon: 139.7,
					score: 5,
					exactMatch: true,
				},
				{
					id: 2,
					name: "渋谷区",
					placetype: "locality",
					country: "JP",
					lat: 35.67,
					lon: 139.71,
					score: 4,
					exactMatch: true,
				},
			]),
		}

		const jpHits: SpanIndexSearchHit[] = [
			{
				recordID: 10,
				fullID: "wof:102030999",
				name: "渋谷",
				country: "JP",
				parentID: "wof:85672779",
				placetype: "locality",
				lat: 35.66,
				lon: 139.7,
				population: 243_000,
				sourceLineage: "whosonfirst",
				score: 0.96,
			},
		]

		// With allowConfirmSuggestions: false, non-Latin script stays strictly deterministic with 0 learned calls.
		const embedBlocked = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const searchBlocked = vi.fn(async () => jpHits)
		const blockedTelemetry = createLearnedRoutingTelemetry()

		const blockedEngine = createEngineWorkerEngine({
			pipeline: async () => jpPipeline,
			lookup: ambiguousJPLookup,
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			neuralSpanRetrieval: true,
			allowConfirmSuggestions: false,
			spanIndexLookup: { search: searchBlocked },
			embedSpan: embedBlocked,
			learnedRoutingTelemetry: blockedTelemetry,
		})

		await blockedEngine.geocode!("渋谷", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			includeStandardized: true,
		})

		expect(embedBlocked).not.toHaveBeenCalled()
		expect(searchBlocked).not.toHaveBeenCalled()
		expect(blockedTelemetry.gbdtRankerCalls).toBe(0)

		// With allowConfirmSuggestions enabled, non-Latin queries run non-mutating
		// CONFIRM retrieval while refusing automatic FIX.
		const embedConfirm = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const searchConfirm = vi.fn(async () => jpHits)
		const confirmTelemetry = createLearnedRoutingTelemetry()

		const confirmEngine = createEngineWorkerEngine({
			pipeline: async () => jpPipeline,
			lookup: ambiguousJPLookup,
			learnedRanker: true,
			learnedRankerArtifact: artifact,
			neuralSpanRetrieval: true,
			allowConfirmSuggestions: true,
			spanIndexLookup: { search: searchConfirm },
			embedSpan: embedConfirm,
			learnedRoutingTelemetry: confirmTelemetry,
		})

		const confirmRes = await confirmEngine.geocode!("渋谷", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			includeStandardized: true,
		})

		expect(embedConfirm).toHaveBeenCalledTimes(1)
		expect(searchConfirm).toHaveBeenCalledTimes(1)
		expect(confirmTelemetry.gbdtRankerCalls).toBe(1)
		expect(confirmRes.standardized?.action).not.toBe("FIX")
	})
})
