// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { hexOf, sha256Bytes } from "@mailwoman/core/crypto/digest"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { resolvePackagePathFrom } from "@mailwoman/core/module/resolve-from"
import { repoRootPath, workspacePath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import {
	buildRaBitQIndex,
	computeRaBitQSidecarSHA256,
	createRaBitQRotation,
	encodeRaBitQMetadataSidecar,
	type RaBitQMetadataRecord,
} from "@mailwoman/neural/rabitq"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { build } from "esbuild"
import type { CountryRBQ1DirectoryManifest } from "mailwoman/geocode/correction/learned-routing/scoped-index"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { describe, expect, test } from "vitest"

const DIM = 8
const ROTATION_SEED = "mailwoman-workerd-e2e-v1"
const SOURCE_SNAPSHOT_HASH = "a".repeat(64)

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes)
			controller.close()
		},
	}).pipeThrough(new CompressionStream("gzip"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

function buildSyntheticSpanEmbedMWN1(): Uint8Array<ArrayBuffer> {
	const hidden = 16
	const numLayers = 1
	const numHeads = 2
	const intermediate = 32
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [8, 8]
	const relPosMaxDist = 4

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.EmbeddingHead | MWN1Flag.EmbeddingL2Norm,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: byteVocab,
		byteEmbedDim: byteEmbed,
		byteWindow,
		bytePadID: 256,
		byteConvKernels: convKernels,
		byteConvOutChannels: convOut,
		channelDims: [0, 0, 0, 0, 0, 0, 0],
		countryAmbiguousScale: 0.5,
		relPosMaxDist,
		grammarLayer: 0,
		smearStartLayer: numLayers,
		numGrammarFamilies: 0,
		smearRank: 0,
		numAddressSystems: 0,
		numLocales: 0,
		numOutcomes: 0,
		numOutcomeHints: 0,
		numLabels: 0,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
		embeddingDim: DIM,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(99)
	const nextByte = (): number => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0): void => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 61) - 30) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number): void => {
		const len = d0 * d1
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = 96 + (nextByte() % 64)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null): void => {
		const arr = new Float32Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = fillValue ?? ((nextByte() % 21) - 10) * 0.01
		}

		tensors.push({
			id,
			index,
			dtype: MWN1DType.F32,
			scale: 1,
			zeroPoint: 0,
			dims: [len, 0, 0],
			bytes: new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, byteVocab, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 16)
	pushF32(MWN1TensorID.ByteProjBias, 0, hidden)
	pushF32(MWN1TensorID.InputLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.InputLnBias, 0, hidden, 0)
	pushF32(MWN1TensorID.BlockLn1Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn1Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockAttnInProjWeight, 0, 3 * hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnInProjBias, 0, 3 * hidden)
	pushU8(MWN1TensorID.BlockAttnRelPosBias, 0, 2 * relPosMaxDist + 1, numHeads)
	pushI8(MWN1TensorID.BlockAttnOutProjWeight, 0, hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnOutProjBias, 0, hidden)
	pushF32(MWN1TensorID.BlockLn2Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn2Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockFf0Weight, 0, intermediate, hidden)
	pushF32(MWN1TensorID.BlockFf0Bias, 0, intermediate)
	pushI8(MWN1TensorID.BlockFf3Weight, 0, hidden, intermediate)
	pushF32(MWN1TensorID.BlockFf3Bias, 0, hidden)
	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, DIM, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, DIM)

	return packMWN1(config, tensors)
}

function makeRankerArtifact(): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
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
		allowedScripts: ["Latin"],
		provenance: {
			trainedAt: "2026-12-26T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 10,
			trainRowCount: 30,
			calibrationQueryCount: 5,
			retrieverVersion: "span-embed-v1",
			quantizationMode: "rbq1-8bit",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.01,
			calibrationBrier: 0.01,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
	}
}

async function bundleWorkerdModule(contents: string, sourcefile: string): Promise<string> {
	const result = await build({
		stdin: {
			contents,
			resolveDir: repoRootPath().toString(),
			sourcefile,
			loader: "ts",
		},
		bundle: true,
		format: "esm",
		platform: "browser",
		conditions: ["workerd", "worker", "browser"],
		external: ["cloudflare:workers", "node:*"],
		plugins: [
			{
				name: "wasm-external",
				setup(pluginBuild) {
					pluginBuild.onResolve({ filter: /\.wasm$/ }, (args) => {
						const base = args.path.split("/").pop()!

						return { path: `./${base}`, external: true }
					})
				},
			},
		],
		write: false,
		logLevel: "silent",
	})

	if (result.errors.length || !result.outputFiles.length) {
		throw new Error(`esbuild failed for ${sourcefile}: ${result.errors.map((err) => err.text).join("; ")}`)
	}

	return result.outputFiles[0]!.text
}

describe("engine-worker and gazetteer-worker two-worker Miniflare workerd integration", () => {
	test("runs Option B end-to-end in workerd with zero exact-path RPCs, isolate caching, and HTTP 200 fault degradation", async () => {
		const [neuralWasmBytes, recognizerWasmBytes, mtfWasmBytes, h3WasmBytes] = await Promise.all([
			readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm")),
			readLocalBuffer(workspacePath("recognizer", "wasm", "recognizer.wasm")),
			readLocalBuffer(workspacePath("mtf", "wasm", "mtf.wasm")),
			readLocalBuffer(resolvePackagePathFrom(import.meta.url, "@sister.software/h3", "wasm", "h3.wasm")),
		])

		const mwn1Bytes = buildSyntheticSpanEmbedMWN1()
		const modelSHA256 = hexOf(await sha256Bytes(mwn1Bytes))
		const rankerArtifact = makeRankerArtifact()
		const rankerBytes = new TextEncoder().encode(stringifyJSON(rankerArtifact))

		const refRunner = await WebNeuralWASMRunner.fromBytes(mwn1Bytes, { wasmBytes: new Uint8Array(neuralWasmBytes) })
		let redmondVec: Float32Array
		let bellevueVec: Float32Array

		try {
			redmondVec = await refRunner.embedByteStem(segmentByteUnits("Redmund"), 8)
			bellevueVec = await refRunner.embedByteStem(segmentByteUnits("Bellevue"), 8)
		} finally {
			await refRunner.release()
		}

		const records: RaBitQMetadataRecord[] = [
			{
				ordinal: 0,
				fullID: "wof:101729803",
				name: "Redmond",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.674,
				lon: -122.1215,
				population: 73_256,
				sourceLineage: "whosonfirst",
			},
			{
				ordinal: 1,
				fullID: "wof:101730401",
				name: "Bellevue",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.6101,
				lon: -122.2015,
				population: 151_854,
				sourceLineage: "whosonfirst",
			},
		]

		const rotation = await createRaBitQRotation(DIM, ROTATION_SEED)

		const rbqBlob = buildRaBitQIndex({
			recordIDs: [0, 1],
			vectors: [redmondVec, bellevueVec],
			rotation,
			bitDepth: 8,
			encoderVersion: "span-embed-v1",
			normalizerVersion: "byte-units-v1",
			sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
		})

		const rbmSidecar = encodeRaBitQMetadataSidecar({
			records,
			sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
		})

		const manifest: CountryRBQ1DirectoryManifest = {
			schemaVersion: 2,
			identityMode: "dense-ordinal-v1",
			createdAt: "2026-12-26T00:00:00.000Z",
			encoderVersion: "span-embed-v1",
			encoderSHA256: modelSHA256,
			normalizerVersion: "byte-units-v1",
			bitDepth: 8,
			dim: DIM,
			maxRecordsPerCountry: 100,
			totalCountries: 1,
			totalRecords: 2,
			maxBlobBytes: rbqBlob.byteLength,
			maxSidecarBytes: rbmSidecar.byteLength,
			zeroODbLVerified: true,
			entries: {
				US: {
					country: "US",
					file: "us.rbq1",
					sidecarFile: "us.meta.rbm1",
					sidecarByteLength: rbmSidecar.byteLength,
					sidecarSHA256: await computeRaBitQSidecarSHA256(rbmSidecar),
					recordCount: 2,
					blobByteLength: rbqBlob.byteLength,
					blobSHA256: hexOf(await sha256Bytes(rbqBlob)),
					bitDepth: 8,
					dim: DIM,
					encoderVersion: "span-embed-v1",
					normalizerVersion: "byte-units-v1",
					rotationSeed: ROTATION_SEED,
					rotationSeedHash: rotation.seedHash,
					sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
				},
			},
		}

		const gazetteerWorkerSource = `
import { WorkerEntrypoint } from "cloudflare:workers"
import { readCorrectionRankerFromR2 } from "./packages/gazetteer-worker/lib/correction-ranker.ts"
import {
	createR2SpanIndexCache,
	R2SpanIndexReader,
	readR2SpanIndexCacheStats,
} from "./packages/gazetteer-worker/lib/span-index.ts"

const cache = createR2SpanIndexCache(4)
let failTransient = false
let rankerRpcCalls = 0
let spanTextRpcCalls = 0

export default class TestGazetteerWorker extends WorkerEntrypoint {
	async setTransientFailure(enabled: boolean) {
		failTransient = enabled
	}

	async findPlace(query: { text: string }) {
		const text = query.text.trim().toLowerCase()
		if (text === "seattle") {
			return [
				{
					id: 101730401,
					name: "Seattle",
					placetype: "locality",
					country: "US",
					lat: 47.6062,
					lon: -122.3321,
					score: 5,
					population: 737015,
					exactMatch: true,
				},
			]
		}
		if (text === "redmund") {
			return [
				{
					id: 101729803,
					name: "Redmond",
					placetype: "locality",
					country: "US",
					lat: 47.674,
					lon: -122.1215,
					score: 4.86,
					population: 73256,
					exactMatch: false,
					fuzzyMatch: true,
				},
			]
		}
		if (text === "wa") {
			return [
				{
					id: 85688623,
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
	}

	async searchSpanIndexByText(query: { country: string; spanText: string; topK: number }) {
		spanTextRpcCalls += 1
		if (failTransient) {
			throw new Error("Simulated transient R2/RPC span-index outage")
		}
		const reader = new R2SpanIndexReader(this.env.PUBLIC_BUCKET, { cache })
		return reader.searchByText(query)
	}

	async readCorrectionRanker(query?: Record<string, string>) {
		rankerRpcCalls += 1
		if (failTransient) {
			throw new Error("Simulated transient R2/RPC ranker outage")
		}
		return readCorrectionRankerFromR2(this.env.PUBLIC_BUCKET, query)
	}

	async diagnostics() {
		return {
			rankerRpcCalls,
			spanTextRpcCalls,
			spanStats: readR2SpanIndexCacheStats(cache),
		}
	}
}
`

		const engineWorkerSource = `
import { createMailwomanAPI } from "@mailwoman/api/app"
import { createEngineWorkerEngine } from "./packages/engine-worker/lib/engine.ts"
import { createCorrectionRankerLoader, engineCorrectionRankerCache } from "./packages/engine-worker/lib/services.ts"

function node(tag: string, value: string, start: number, end: number) {
	return { tag, value, start, end, confidence: 0.95, children: [] }
}

const pipeline = {
	version: "13.1.0",
	locale: "en-us",
	async parse(input: string) {
		if (input === "Seattle") {
			return { raw: input, roots: [node("locality", "Seattle", 0, 7)] }
		}
		return {
			raw: input,
			roots: [node("locality", "Redmund", 0, 7), node("region", "WA", 9, 11)],
		}
	},
}

export default {
	async fetch(request: Request, env: any) {
		const url = new URL(request.url)
		if (url.pathname === "/__diag") {
			return Response.json(await env.GAZETTEER.diagnostics())
		}
		if (url.pathname === "/__fault") {
			await env.GAZETTEER.setTransientFailure(url.searchParams.get("on") === "1")
			return Response.json({ ok: true })
		}

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup: { findPlace: (query) => env.GAZETTEER.findPlace(query) },
			spanIndexLookup: {
				searchByText: (query) => env.GAZETTEER.searchSpanIndexByText(query),
			},
			loadLearnedRankerArtifact: createCorrectionRankerLoader(
				{ read: (query) => env.GAZETTEER.readCorrectionRanker(query) },
				{ cache: engineCorrectionRankerCache(), fallbackVersion: "v13.1.0" }
			),
			modelVersion: "v13.1.0",
		})

		return createMailwomanAPI(engine).fetch(request)
	},
}
`

		const [gazScript, engScript] = await Promise.all([
			bundleWorkerdModule(gazetteerWorkerSource, "test-gazetteer-worker.ts"),
			bundleWorkerdModule(engineWorkerSource, "test-engine-worker.ts"),
		])

		const mf = new Miniflare(
			convertV4MiniflareOptions({
				workers: [
					{
						name: "engine",
						compatibilityDate: "2026-10-24",
						compatibilityFlags: ["nodejs_compat"],
						modules: [
							{ type: "ESModule", path: "engine.mjs", contents: engScript },
							...(engScript.includes("neural-infer-simd.wasm")
								? [{ type: "CompiledWasm" as const, path: "neural-infer-simd.wasm", contents: neuralWasmBytes }]
								: []),
							...(engScript.includes("recognizer.wasm")
								? [{ type: "CompiledWasm" as const, path: "recognizer.wasm", contents: recognizerWasmBytes }]
								: []),
							...(engScript.includes("mtf.wasm")
								? [{ type: "CompiledWasm" as const, path: "mtf.wasm", contents: mtfWasmBytes }]
								: []),
							...(engScript.includes("h3.wasm")
								? [{ type: "CompiledWasm" as const, path: "h3.wasm", contents: h3WasmBytes }]
								: []),
						],
						serviceBindings: { GAZETTEER: "gazetteer" },
					},
					{
						name: "gazetteer",
						compatibilityDate: "2026-10-24",
						modules: [
							{ type: "ESModule", path: "gazetteer.mjs", contents: gazScript },
							{ type: "CompiledWasm", path: "neural-infer-simd.wasm", contents: neuralWasmBytes },
							...(gazScript.includes("recognizer.wasm")
								? [{ type: "CompiledWasm" as const, path: "recognizer.wasm", contents: recognizerWasmBytes }]
								: []),
						],
						r2Buckets: { PUBLIC_BUCKET: "test-public-bucket" },
					},
				],
			})
		)

		try {
			const bucket = await mf.getR2Bucket("PUBLIC_BUCKET", "gazetteer")

			await bucket.put("mailwoman/span-embed/v1/span-embed-v1.mwn1", await gzipBytes(mwn1Bytes))
			await bucket.put("mailwoman/span-embed/v1/by-country-v2/manifest.json", stringifyJSON(manifest))
			await bucket.put("mailwoman/span-embed/v1/by-country-v2/us.rbq1", await gzipBytes(rbqBlob))
			await bucket.put("mailwoman/span-embed/v1/by-country-v2/us.meta.rbm1", await gzipBytes(rbmSidecar))
			await bucket.put("mailwoman/en-us/v13.1.0/correction-ranker.json", await gzipBytes(rankerBytes))

			// 1. Exact deterministic match executes 0 ranker RPCs, 0 span-index RPCs, and 0 embedder loads.
			const exactRes = await mf.dispatchFetch("http://engine.local/geocode", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: stringifyJSON({ address: "Seattle", include_standardized: true }),
			})

			expect(exactRes.status).toBe(200)
			const exactBody = (await exactRes.json()) as { locality: string; lat: number }

			expect(exactBody).toMatchObject({ locality: "Seattle", lat: 47.6062 })

			const diagAfterExact = (await (await mf.dispatchFetch("http://engine.local/__diag")).json()) as {
				rankerRpcCalls: number
				spanTextRpcCalls: number
				spanStats: { embedderLoaded: boolean; embedderCalls: number; embedderR2Reads: number }
			}

			expect(diagAfterExact.rankerRpcCalls).toBe(0)
			expect(diagAfterExact.spanTextRpcCalls).toBe(0)
			expect(diagAfterExact.spanStats.embedderLoaded).toBe(false)
			expect(diagAfterExact.spanStats.embedderCalls).toBe(0)
			expect(diagAfterExact.spanStats.embedderR2Reads).toBe(0)

			// 2. Transient RPC/R2 failure returns HTTP 200 with deterministic output.
			await mf.dispatchFetch("http://engine.local/__fault?on=1")

			const faultRes = await mf.dispatchFetch("http://engine.local/geocode", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: stringifyJSON({ address: "Redmund, WA", include_standardized: true }),
			})

			expect(faultRes.status).toBe(200)
			const faultBody = (await faultRes.json()) as { lat: number; lon: number }

			expect(faultBody.lat).toBeCloseTo(47.674, 3)

			// 3. The fault clears, and the next miss loads MWN1 and the ranker.
			await mf.dispatchFetch("http://engine.local/__fault?on=0")

			const coldFallbackRes = await mf.dispatchFetch("http://engine.local/geocode", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: stringifyJSON({ address: "Redmund, WA", include_standardized: true }),
			})

			expect(coldFallbackRes.status).toBe(200)
			const coldFallbackBody = (await coldFallbackRes.json()) as { standardized?: { action: string } }

			expect(coldFallbackBody.standardized?.action).toBe("FIX")

			const diagAfterCold = (await (await mf.dispatchFetch("http://engine.local/__diag")).json()) as {
				rankerRpcCalls: number
				spanTextRpcCalls: number
				spanStats: {
					embedderLoaded: boolean
					embedderCalls: number
					embedderR2Reads: number
					embedderLinearMemoryBytes: number
				}
			}

			expect(diagAfterCold.rankerRpcCalls).toBe(2) // 1 failed + 1 recovered
			expect(diagAfterCold.spanStats.embedderLoaded).toBe(true)
			expect(diagAfterCold.spanStats.embedderR2Reads).toBe(1)
			expect(diagAfterCold.spanStats.embedderCalls).toBe(1)
			expect(diagAfterCold.spanStats.embedderLinearMemoryBytes).toBeGreaterThan(0)

			// 4. Subsequent fallback miss reuses both isolate caches with zero repeat loads.
			const warmFallbackRes = await mf.dispatchFetch("http://engine.local/geocode", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: stringifyJSON({ address: "Redmund, WA", include_standardized: true }),
			})

			expect(warmFallbackRes.status).toBe(200)

			const diagAfterWarm = (await (await mf.dispatchFetch("http://engine.local/__diag")).json()) as {
				rankerRpcCalls: number
				spanTextRpcCalls: number
				spanStats: { embedderR2Reads: number; embedderCalls: number }
			}

			expect(diagAfterWarm.rankerRpcCalls).toBe(2)
			expect(diagAfterWarm.spanStats.embedderR2Reads).toBe(1)
			expect(diagAfterWarm.spanStats.embedderCalls).toBe(2)
		} finally {
			await mf.dispose()
		}
	}, 30_000)
})
