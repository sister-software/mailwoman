// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import type { AddressPointRecord } from "@mailwoman/core/resolver"
import { WORK_BUDGET_WORKER_DEFAULT } from "@mailwoman/core/resolver/work-budget"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { AddressPointWorkerHit } from "@mailwoman/gazetteer-worker/address-points"
import type { SpanIndexSearchHit } from "@mailwoman/gazetteer-worker/span-index"
import { buildBIOEndMask, buildBIOStartMask, buildBIOTransitionMask, viterbi } from "@mailwoman/neural"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { CandidateResolverBackend, type MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { createWOFResolver } from "@mailwoman/resolver/resolve"
import { geocodeAddress } from "mailwoman/geocode/core"
import { createLearnedRoutingTelemetry } from "mailwoman/geocode/correction/learned-routing"
import { describe, expect, test, vi } from "vitest"

import { createEngineWorkerEngine, type ReleasePipeline, type ReleasePipelineParseOptions } from "#engine"
import { createCorrectionRankerLoader } from "#services"

function emptyRankerCache() {
	return { entries: new Map() }
}

type LookupQuery = Parameters<MailwomanLookupLike["findPlace"]>[0]

function node(tag: AddressNode["tag"], value: string, start: number, end: number): AddressNode {
	return { tag, value, start, end, confidence: 0.9, children: [] }
}

const UNIQUE_SEATTLE = [
	{
		id: 101_730_401,
		name: "Seattle",
		placetype: "locality",
		country: "US",
		lat: 47.6062,
		lon: -122.3321,
		score: 1,
		exactMatch: true,
		population: 737_015,
	},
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

function makeWorkerRankerArtifact(
	overrides: Partial<LearnedCandidateRankerArtifact> = {}
): LearnedCandidateRankerArtifact {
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
			quantizationMode: "rbq1-8bit",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.01,
			calibrationBrier: 0.01,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
		...overrides,
	}
}

function makeHighConfidenceFixArtifact(): LearnedCandidateRankerArtifact {
	return makeWorkerRankerArtifact({
		model: {
			base: 0,
			lr: 1,
			trees: [
				{
					f: 0,
					thr: 0.5,
					lo: { f: 2, thr: 0.01, lo: { leaf: 4 }, hi: { leaf: -2 } },
					hi: { leaf: -4 },
				},
			],
		},
		calibrator: { xs: [0, 0.5, 1], ys: [0, 0.7, 0.99] },
		allowFix: true,
		fixThreshold: 0.85,
		confirmThreshold: 0.4,
	})
}

function makeAbstainVetoArtifact(): LearnedCandidateRankerArtifact {
	return makeWorkerRankerArtifact({
		model: {
			base: 0,
			lr: 1,
			trees: [{ f: 0, thr: 0.5, lo: { leaf: -3 }, hi: { leaf: 4 } }],
		},
	})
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

describe("engine-worker default-on learned correction and Option B span-index RPC client", () => {
	test("executes zero embedSpan and zero searchSpanIndex calls when neuralSpanRetrieval is explicitly disabled", async () => {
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
		const searchByText = vi.fn(async () => SAMPLE_HITS)

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search, searchByText },
			embedSpan,
			neuralSpanRetrieval: false,
			learnedRanker: false,
		})

		await engine.geocode!("Redmund, US", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
		expect(searchByText).not.toHaveBeenCalled()
	})

	test("executes zero embedder, zero ranker loader, and zero searchSpanIndexByText calls on exact matches by default", async () => {
		const artifact = makeWorkerRankerArtifact()

		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			locale: "en-us",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Seattle", 0, 7)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => (query.text.toLowerCase() === "seattle" ? UNIQUE_SEATTLE : [])),
		}

		const searchByText = vi.fn(async () => SAMPLE_HITS)

		const readRanker = vi.fn(async () => ({
			artifact,
			sha256: "a".repeat(64),
			byteLength: 512,
			key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
		}))

		const loadLearnedRankerArtifact = createCorrectionRankerLoader(
			{ read: readRanker },
			{ cache: emptyRankerCache(), fallbackVersion: "v13.1.0" }
		)

		const telemetry = createLearnedRoutingTelemetry()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { searchByText },
			loadLearnedRankerArtifact,
			learnedRoutingTelemetry: telemetry,
		})

		const response = await engine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(response).toMatchObject({ locality: "Seattle", lat: 47.6062, lon: -122.3321 })
		expect(telemetry.exactPathShortCircuited).toBe(true)
		expect(telemetry.gbdtRankerCalls).toBe(0)
		expect(telemetry.spanEmbedCalls).toBe(0)
		expect(readRanker).not.toHaveBeenCalled()
		expect(searchByText).not.toHaveBeenCalled()
	})

	test("delegates lazily to GAZETTEER.searchSpanIndexByText and caches correction-ranker.json on non-exact Latin fallback misses", async () => {
		const artifact = makeWorkerRankerArtifact()

		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			locale: "en-us",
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

		const searchByText = vi.fn(async () => SAMPLE_HITS)

		const readRanker = vi.fn(async () => ({
			artifact,
			sha256: "b".repeat(64),
			byteLength: 512,
			key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
		}))

		const cache = emptyRankerCache()
		const onSpanRetrievalHits = vi.fn()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { searchByText },
			loadLearnedRankerArtifact: createCorrectionRankerLoader(
				{ read: readRanker },
				{ cache, fallbackVersion: "v13.1.0" }
			),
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

		expect(readRanker).toHaveBeenCalledTimes(1)
		expect(searchByText).toHaveBeenCalledTimes(1)

		expect(searchByText).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "US",
				spanText: "Springfield",
				topK: 6,
			})
		)

		// ODbL hit was filtered out while permissive WOF hit with wide spr_id > 2^32 passed through.
		expect(onSpanRetrievalHits).toHaveBeenCalledTimes(1)
		const received = onSpanRetrievalHits.mock.calls[0]?.[0] as SpanIndexSearchHit[]

		expect(received.map((hit) => hit.fullID)).toEqual(["wof:8589934593"])

		// A second fallback miss reuses the cached ranker artifact with 0 additional ranker RPCs.
		await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(readRanker).toHaveBeenCalledTimes(1)
		expect(searchByText).toHaveBeenCalledTimes(2)
	})

	test("degrades gracefully with HTTP 200 when searchSpanIndexByText and readCorrectionRanker throw transient errors", async () => {
		const artifact = makeWorkerRankerArtifact()

		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			locale: "en-us",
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

		let failTransient = true

		const searchByText = vi.fn(async () => {
			if (failTransient) throw new Error("R2 transient failure")

			return [SAMPLE_HITS[0]!]
		})

		const readRanker = vi.fn(async () => {
			if (failTransient) throw new Error("GAZETTEER RPC transient failure")

			return {
				artifact,
				sha256: "c".repeat(64),
				byteLength: 512,
				key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
			}
		})

		const cache = emptyRankerCache()

		const makeEngine = () =>
			createEngineWorkerEngine({
				pipeline: async () => pipeline,
				lookup,
				spanIndexLookup: { searchByText },
				loadLearnedRankerArtifact: createCorrectionRankerLoader(
					{ read: readRanker },
					{ cache, fallbackVersion: "v13.1.0" }
				),
			})

		// First request fails both RPCs yet returns HTTP 200 with deterministic Springfield coordinates.
		const failedApp = createMailwomanAPI(makeEngine())

		const failedRes = await failedApp.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Springfield", include_standardized: true }),
		})

		expect(failedRes.status).toBe(200)
		await expect(failedRes.json()).resolves.toMatchObject({ locality: "Springfield", lat: 37.21, lon: -93.29 })
		expect(cache.entries.size).toBe(0)

		// Transient failure clears, so the next request retries and caches the ranker artifact.
		failTransient = false
		const recoveredApp = createMailwomanAPI(makeEngine())

		const recoveredRes = await recoveredApp.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Springfield", include_standardized: true }),
		})

		expect(recoveredRes.status).toBe(200)
		expect(readRanker).toHaveBeenCalledTimes(2)
		expect(searchByText).toHaveBeenCalledTimes(2)
		expect(cache.entries.size).toBe(1)
	})
})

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
			findPlace: vi.fn(async (query: LookupQuery) => (query.text.toLowerCase() === "seattle" ? UNIQUE_SEATTLE : [])),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		// Explicitly disabled engine (learnedRanker: false) passes no onViterbiDecodeState callback.
		const disabledEngine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRanker: false,
			neuralSpanRetrieval: false,
			learnedRankerArtifact: artifact,
			spanIndexLookup: { search },
			embedSpan,
		})

		await disabledEngine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(observedParseOpts[0]).toBeUndefined()

		// Default-on engine captures decode state, yet short-circuits exact deterministic matches with 0 learned calls.
		const exactTelemetry = createLearnedRoutingTelemetry()

		const defaultOnEngine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRankerArtifact: artifact,
			spanIndexLookup: { search },
			embedSpan,
			learnedRoutingTelemetry: exactTelemetry,
		})

		await defaultOnEngine.geocode!("Seattle", {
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

		const searchByText = vi.fn(async () => [SAMPLE_HITS[0]!])
		const telemetry = createLearnedRoutingTelemetry()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			learnedRankerArtifact: artifact,
			spanIndexLookup: { searchByText },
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
		expect(searchByText).toHaveBeenCalledTimes(1)
		expect(response.standardized).toBeDefined()
	})
})

/**
 * Runs one address through both Node (`geocodeAddress`) and Cloudflare Worker
 * (`createEngineWorkerEngine`) under `WORK_BUDGET_WORKER_DEFAULT` with identical parsed trees,
 * lookups, address-point hits, ranker artifact, and span-index hits.
 */
async function runNodeVsWorkerParity(params: {
	readonly input: string
	readonly tree: AddressTree
	readonly lookup: MailwomanLookupLike
	readonly addressPointHit?: AddressPointWorkerHit | null
	readonly spanHits?: readonly SpanIndexSearchHit[]
	readonly rankerArtifact: LearnedCandidateRankerArtifact
	readonly postalStandard?: "usps-pub28" | "national"
	readonly allowConfirmSuggestions?: boolean
}) {
	const cloneTree = (): AddressTree => structuredClone(params.tree)
	const spanHits = params.spanHits ?? []
	const nodeTelemetry = createLearnedRoutingTelemetry()
	const workerTelemetry = createLearnedRoutingTelemetry()

	const nodeResult = await geocodeAddress(params.input, {
		classifier: {
			parse: async () => cloneTree(),
		},
		resolver: createWOFResolver(new CandidateResolverBackend(params.lookup)),
		...(params.addressPointHit !== undefined
			? {
					databases: () => ({
						addressPoints: {
							find: async () => params.addressPointHit ?? null,
						},
					}),
				}
			: {}),
		placeCountry: "none",
		workBudget: WORK_BUDGET_WORKER_DEFAULT,
		includeStandardized: true,
		...(params.postalStandard ? { postalStandard: params.postalStandard } : {}),
		learnedRanker: true,
		neuralSpanRetrieval: true,
		corruptionHeadRouting: false,
		learnedRankerArtifact: params.rankerArtifact,
		...(params.allowConfirmSuggestions != null ? { allowConfirmSuggestions: params.allowConfirmSuggestions } : {}),
		spanEmbedRetriever: {
			embedSpan: async () => new Float32Array([1, 0, 0, 0]),
			searchScope: async () =>
				spanHits.map((hit) => ({
					recordID: hit.recordID,
					id: hit.fullID,
					name: hit.name,
					countryCode: hit.country,
					parentID: hit.parentID,
					placetype: hit.placetype,
					lat: hit.lat,
					lon: hit.lon,
					population: hit.population,
					source: hit.sourceLineage,
					embedCosine: hit.score,
				})),
			loadScopeBlob: async () => null,
		},
		learnedRoutingTelemetry: nodeTelemetry,
	})

	const workerEngine = createEngineWorkerEngine({
		pipeline: async () => ({
			version: "13.1.0",
			locale: "en-us",
			parse: async () => cloneTree(),
		}),
		lookup: params.lookup,
		...(params.addressPointHit !== undefined
			? {
					addressPointLookup: {
						find: async () => params.addressPointHit ?? null,
					},
				}
			: {}),
		workBudget: WORK_BUDGET_WORKER_DEFAULT,
		learnedRankerArtifact: params.rankerArtifact,
		spanIndexLookup: {
			searchByText: async () => [...spanHits],
		},
		...(params.allowConfirmSuggestions != null ? { allowConfirmSuggestions: params.allowConfirmSuggestions } : {}),
		learnedRoutingTelemetry: workerTelemetry,
	})

	const workerResult = await workerEngine.geocode!(params.input, {
		inputMode: "auto",
		bias: [],
		parent: null,
		includeTree: false,
		includeStandardized: true,
		...(params.postalStandard ? { postalStandard: params.postalStandard } : {}),
	})

	return { nodeResult, workerResult, nodeTelemetry, workerTelemetry }
}

describe("Node-vs-Worker decision parity under WORK_BUDGET_WORKER_DEFAULT", () => {
	test("Case 1 — Latin typo emits FIX with identical canonical USPS output", async () => {
		const input = "15860 NE ONE MICROWSOFT WAY, REDMUND WA"

		const streetNode: AddressNode = {
			...node("street", "NE ONE MICROWSOFT WAY", 6, 27),
			children: [node("house_number", "15860", 0, 5)],
		}

		const tree: AddressTree = {
			raw: input,
			roots: [streetNode, node("locality", "REDMUND", 29, 36), node("region", "WA", 37, 39)],
		}

		const redmondRecord: AddressPointRecord = {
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
		}

		const { nodeResult, workerResult } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) => {
					const text = q.text.toLowerCase()

					if (text === "redmund") {
						return [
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
						]
					}

					if (text === "wa") {
						return [
							{
								id: 85_688_623,
								name: "Washington",
								placetype: "region",
								country: "US",
								lat: 47.4,
								lon: -120.5,
								score: 5,
								exactMatch: true,
							},
						]
					}

					return []
				},
			},
			addressPointHit: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				localityNorm: "redmond",
				postcode: "98052",
				matchedNumber: "15860",
				numberMatch: "written",
				matchedStreet: "northeast one microsoft way",
				streetMatch: "fuzzy-edit1",
				record: redmondRecord,
			},
			rankerArtifact: makeHighConfidenceFixArtifact(),
			postalStandard: "usps-pub28",
		})

		expect(nodeResult.standardized?.action).toBe("FIX")
		expect(workerResult.standardized?.action).toBe("FIX")
		expect(workerResult.standardized?.formatted).toBe(nodeResult.standardized?.formatted)
		expect(workerResult.standardized?.formatted).toContain("15860 NE ONE MICROSOFT WAY")
	})

	test("Case 2 — omitted thoroughfare emits CONFIRM with matching suggestions[]", async () => {
		const input = "123 Oak, Springfield"

		const streetNode: AddressNode = {
			...node("street", "Oak", 4, 7),
			children: [node("house_number", "123", 0, 3)],
		}

		const tree: AddressTree = {
			raw: input,
			roots: [streetNode, node("locality", "Springfield", 9, 20)],
		}

		const oakSuggestions: SpanIndexSearchHit[] = [
			{
				recordID: 1,
				fullID: "wof:101",
				name: "Oak St",
				country: "US",
				parentID: "wof:85971363",
				placetype: "street",
				lat: 37.211,
				lon: -93.291,
				population: null,
				sourceLineage: "whosonfirst",
				score: 0.93,
			},
			{
				recordID: 2,
				fullID: "wof:102",
				name: "Oak Ave",
				country: "US",
				parentID: "wof:85971363",
				placetype: "street",
				lat: 37.214,
				lon: -93.295,
				population: null,
				sourceLineage: "whosonfirst",
				score: 0.92,
			},
		]

		const { nodeResult, workerResult } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) =>
					q.text.toLowerCase() === "springfield"
						? [
								{
									id: 85_971_363,
									name: "Springfield",
									placetype: "locality",
									country: "US",
									lat: 37.21,
									lon: -93.29,
									score: 5,
									exactMatch: true,
								},
							]
						: [],
			},
			spanHits: oakSuggestions,
			rankerArtifact: makeHighConfidenceFixArtifact(),
		})

		expect(nodeResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.suggestions?.length ?? 0).toBeGreaterThan(0)

		expect(workerResult.standardized?.suggestions?.map((s) => s.formatted)).toEqual(
			nodeResult.standardized?.suggestions?.map((s) => s.formatted)
		)
	})

	test("Case 3 — omitted directional emits CONFIRM with matching suggestions[]", async () => {
		const input = "100 Pine St, Seattle, WA"

		const streetNode: AddressNode = {
			...node("street", "Pine St", 4, 11),
			children: [node("house_number", "100", 0, 3)],
		}

		const tree: AddressTree = {
			raw: input,
			roots: [streetNode, node("locality", "Seattle", 13, 20), node("region", "WA", 22, 24)],
		}

		const directionalHits: SpanIndexSearchHit[] = [
			{
				recordID: 10,
				fullID: "wof:201",
				name: "N Pine St",
				country: "US",
				parentID: "wof:101730401",
				placetype: "street",
				lat: 47.614,
				lon: -122.332,
				population: null,
				sourceLineage: "whosonfirst",
				score: 0.91,
			},
			{
				recordID: 11,
				fullID: "wof:202",
				name: "S Pine St",
				country: "US",
				parentID: "wof:101730401",
				placetype: "street",
				lat: 47.598,
				lon: -122.332,
				population: null,
				sourceLineage: "whosonfirst",
				score: 0.9,
			},
		]

		const { nodeResult, workerResult } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) => {
					const text = q.text.toLowerCase()

					if (text === "seattle") return UNIQUE_SEATTLE

					if (text === "wa") {
						return [
							{
								id: 85_688_623,
								name: "Washington",
								placetype: "region",
								country: "US",
								lat: 47.4,
								lon: -120.5,
								score: 5,
								exactMatch: true,
							},
						]
					}

					return []
				},
			},
			spanHits: directionalHits,
			rankerArtifact: makeHighConfidenceFixArtifact(),
		})

		expect(nodeResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.suggestions?.length ?? 0).toBeGreaterThan(0)

		expect(workerResult.standardized?.suggestions?.map((s) => s.formatted)).toEqual(
			nodeResult.standardized?.suggestions?.map((s) => s.formatted)
		)
	})

	test("Case 4 — ambiguous countryless postcode enrichment emits CONFIRM in both Node and Worker", async () => {
		const input = "100 Main St, Springfield"

		const streetNode: AddressNode = {
			...node("street", "Main St", 4, 11),
			children: [node("house_number", "100", 0, 3)],
		}

		const tree: AddressTree = {
			raw: input,
			roots: [streetNode, node("locality", "Springfield", 13, 24)],
		}

		const springfieldRecord: AddressPointRecord = {
			streetRaw: "Main St",
			number: "100",
			unit: null,
			postcode: "62704",
			locality: "Springfield",
			region: "IL",
			names: [{ level: "locality", form: "postal", value: "Springfield" }],
			adminCode: null,
			authority: "usgov-nad",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-SPR-100",
			sourceTextDisagreement: false,
		}

		const { nodeResult, workerResult } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) =>
					q.text.toLowerCase() === "springfield"
						? [
								{
									id: 85_940_195,
									name: "Springfield",
									placetype: "locality",
									country: "US",
									lat: 39.8,
									lon: -89.64,
									score: 5,
									population: 114_000,
									exactMatch: true,
								},
								{
									id: 101_736_999,
									name: "Springfield",
									placetype: "locality",
									country: "CA",
									lat: 44.65,
									lon: -64.86,
									score: 4.4,
									population: 18_000,
									exactMatch: true,
								},
							]
						: [],
			},
			addressPointHit: {
				lat: 39.801,
				lon: -89.641,
				source: "usgov-nad",
				release: "2026-12-21",
				localityNorm: "springfield",
				postcode: "62704",
				matchedNumber: "100",
				numberMatch: "written",
				matchedStreet: "main st",
				streetMatch: "written",
				record: springfieldRecord,
			},
			rankerArtifact: makeHighConfidenceFixArtifact(),
		})

		expect(nodeResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.suggestions?.[0]?.reason).toBe("ambiguous_postcode_enrichment")

		expect(workerResult.standardized?.suggestions?.[0]?.reason).toBe(nodeResult.standardized?.suggestions?.[0]?.reason)
	})

	test("Case 5 — hard negative (opposite directional override) refuses FIX in both Node and Worker", async () => {
		const input = "100 N Pine St, Seattle, WA"

		const streetNode: AddressNode = {
			...node("street", "N Pine St", 4, 13),
			children: [node("house_number", "100", 0, 3)],
		}

		const tree: AddressTree = {
			raw: input,
			roots: [streetNode, node("locality", "Seattle", 15, 22), node("region", "WA", 24, 26)],
		}

		const oppositeHit: SpanIndexSearchHit[] = [
			{
				recordID: 12,
				fullID: "wof:203",
				name: "S Pine St",
				country: "US",
				parentID: "wof:101730401",
				placetype: "street",
				lat: 47.598,
				lon: -122.332,
				population: null,
				sourceLineage: "whosonfirst",
				score: 0.99,
			},
		]

		const { nodeResult, workerResult, nodeTelemetry, workerTelemetry } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) => (q.text.toLowerCase() === "seattle" ? UNIQUE_SEATTLE : []),
			},
			spanHits: oppositeHit,
			rankerArtifact: makeHighConfidenceFixArtifact(),
		})

		expect(nodeResult.standardized?.action).not.toBe("FIX")
		expect(workerResult.standardized?.action).toBe(nodeResult.standardized?.action)
		expect(nodeTelemetry.hardInvariantBlocks).toBeGreaterThan(0)
		expect(workerTelemetry.hardInvariantBlocks).toBe(nodeTelemetry.hardInvariantBlocks)
	})

	test("Case 6 — admin-tier ranker veto downgrades deterministic FIX to CONFIRM in both Node and Worker", async () => {
		const input = "Redmund, WA"

		const tree: AddressTree = {
			raw: input,
			roots: [node("locality", "Redmund", 0, 7), node("region", "WA", 9, 11)],
		}

		const { nodeResult, workerResult, nodeTelemetry, workerTelemetry } = await runNodeVsWorkerParity({
			input,
			tree,
			lookup: {
				findPlace: async (q) => {
					const text = q.text.toLowerCase()

					if (text === "redmund") {
						return [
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
						]
					}

					if (text === "wa") {
						return [
							{
								id: 85_688_623,
								name: "Washington",
								placetype: "region",
								country: "US",
								lat: 47.4,
								lon: -120.5,
								score: 5,
								exactMatch: true,
							},
						]
					}

					return []
				},
			},
			rankerArtifact: makeAbstainVetoArtifact(),
			postalStandard: "usps-pub28",
		})

		expect(nodeResult.standardized?.action).toBe("CONFIRM")
		expect(workerResult.standardized?.action).toBe("CONFIRM")
		expect(nodeResult.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")).toBe(true)
		expect(workerResult.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")).toBe(true)
		expect(nodeTelemetry.rankerVetoed).toBe(true)
		expect(workerTelemetry.rankerVetoed).toBe(true)
	})

	test("Case 7 — mixed-script visitor cases (#4202) match between Node and Worker", async () => {
		const fixArtifact = makeHighConfidenceFixArtifact()

		// Case 7a: English venue in JP keeps Japanese geographic spans non-mutating.
		const jpInput = "Starbucks Coffee 渋谷"

		const jpTree: AddressTree = {
			raw: jpInput,
			roots: [node("venue", "Starbucks Coffee", 0, 16), node("locality", "渋谷", 17, 19)],
		}

		const jpParity = await runNodeVsWorkerParity({
			input: jpInput,
			tree: jpTree,
			lookup: {
				findPlace: async (q) =>
					q.text === "渋谷"
						? [
								{
									id: 102_030_923,
									name: "渋谷",
									placetype: "locality",
									country: "JP",
									lat: 35.66,
									lon: 139.7,
									score: 5,
									exactMatch: false,
									fuzzyMatch: true as const,
								},
							]
						: [],
			},
			spanHits: [
				{
					recordID: 30,
					fullID: "wof:102030923",
					name: "渋谷区",
					country: "JP",
					parentID: "wof:85672779",
					placetype: "locality",
					lat: 35.66,
					lon: 139.7,
					population: 243_000,
					sourceLineage: "whosonfirst",
					score: 0.96,
				},
			],
			rankerArtifact: fixArtifact,
		})

		expect(jpParity.nodeResult.standardized?.action).not.toBe("FIX")
		expect(jpParity.workerResult.standardized?.action).toBe(jpParity.nodeResult.standardized?.action)

		// Case 7b: English venue in TW keeps Han geographic spans non-mutating.
		const twInput = "HSR Hsinchu Station 竹北市"

		const twTree: AddressTree = {
			raw: twInput,
			roots: [node("venue", "HSR Hsinchu Station", 0, 19), node("locality", "竹北市", 20, 23)],
		}

		const twParity = await runNodeVsWorkerParity({
			input: twInput,
			tree: twTree,
			lookup: {
				findPlace: async (q) =>
					q.text === "竹北市"
						? [
								{
									id: 102_031_100,
									name: "竹北市",
									placetype: "locality",
									country: "TW",
									lat: 24.838,
									lon: 121.017,
									score: 5,
									exactMatch: false,
									fuzzyMatch: true as const,
								},
							]
						: [],
			},
			spanHits: [
				{
					recordID: 31,
					fullID: "wof:102031100",
					name: "竹北市",
					country: "TW",
					parentID: "wof:85670675",
					placetype: "locality",
					lat: 24.838,
					lon: 121.017,
					population: 205_000,
					sourceLineage: "whosonfirst",
					score: 0.95,
				},
			],
			rankerArtifact: fixArtifact,
		})

		expect(twParity.nodeResult.standardized?.action).not.toBe("FIX")
		expect(twParity.workerResult.standardized?.action).toBe(twParity.nodeResult.standardized?.action)

		// Case 7c: Chinese venue in US authorizes Latin FIX and preserves the venue.
		const cnInUSInput = "金龍酒家 15860 NE ONE MICROWSOFT WAY, REDMUND WA"

		const cnStreetNode: AddressNode = {
			...node("street", "NE ONE MICROWSOFT WAY", 11, 32),
			children: [node("house_number", "15860", 5, 10)],
		}

		const cnInUSTree: AddressTree = {
			raw: cnInUSInput,
			roots: [
				node("venue", "金龍酒家", 0, 4),
				cnStreetNode,
				node("locality", "REDMUND", 34, 41),
				node("region", "WA", 42, 44),
			],
		}

		const cnRedmondRecord: AddressPointRecord = {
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
		}

		const cnInUSParity = await runNodeVsWorkerParity({
			input: cnInUSInput,
			tree: cnInUSTree,
			lookup: {
				findPlace: async (q) => {
					const text = q.text.toLowerCase()

					if (text === "redmund") {
						return [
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
						]
					}

					if (text === "wa") {
						return [
							{
								id: 85_688_623,
								name: "Washington",
								placetype: "region",
								country: "US",
								lat: 47.4,
								lon: -120.5,
								score: 5,
								exactMatch: true,
							},
						]
					}

					return []
				},
			},
			addressPointHit: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				localityNorm: "redmond",
				postcode: "98052",
				matchedNumber: "15860",
				numberMatch: "written",
				matchedStreet: "northeast one microsoft way",
				streetMatch: "fuzzy-edit1",
				record: cnRedmondRecord,
			},
			rankerArtifact: fixArtifact,
			postalStandard: "usps-pub28",
		})

		expect(cnInUSParity.nodeResult.standardized?.action).toBe("FIX")
		expect(cnInUSParity.workerResult.standardized?.action).toBe("FIX")
		expect(cnInUSParity.workerResult.components.venue).toBe("金龍酒家")
		expect(cnInUSParity.workerResult.standardized?.formatted).toBe(cnInUSParity.nodeResult.standardized?.formatted)

		// Case 7d: US ja-Jpan katakana visitor refuses FIX and runs CONFIRM retrieval.
		const usKatakanaInput = "レッドモンド, US"

		const usKatakanaTree: AddressTree = {
			raw: usKatakanaInput,
			roots: [node("locality", "レッドモンド", 0, 6), node("country", "US", 8, 10)],
		}

		const usKatakanaParity = await runNodeVsWorkerParity({
			input: usKatakanaInput,
			tree: usKatakanaTree,
			lookup: {
				findPlace: async (q) =>
					q.text === "レッドモンド"
						? [
								{
									id: 101_729_803,
									name: "Redmond",
									placetype: "locality",
									country: "US",
									lat: 47.674,
									lon: -122.1215,
									score: 4.5,
									population: 73_256,
									exactMatch: false,
									fuzzyMatch: true as const,
								},
							]
						: [],
			},
			spanHits: [SAMPLE_HITS[0]!],
			rankerArtifact: fixArtifact,
		})

		expect(usKatakanaParity.nodeResult.standardized?.action).toBe("CONFIRM")
		expect(usKatakanaParity.workerResult.standardized?.action).toBe("CONFIRM")
		expect(usKatakanaParity.nodeTelemetry.spanEmbedCalls).toBe(1)
		expect(usKatakanaParity.workerTelemetry.spanEmbedCalls).toBe(1)
	})
})
