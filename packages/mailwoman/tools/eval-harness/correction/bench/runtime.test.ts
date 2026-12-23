// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { workspacePath } from "@mailwoman/core/paths"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { describe, expect, it } from "vitest"

import {
	buildSyntheticBenchIndex,
	runCorrectionRuntimeBenchmark,
	RUNTIME_BENCH_WARM_P95_BUDGET_MS,
	RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES,
} from "#tools/eval-harness/correction/bench/runtime"

function buildSyntheticSpanEmbedMWN1(dim = 16, seed = 4079): Uint8Array<ArrayBuffer> {
	const hidden = 32
	const numLayers = 1
	const numHeads = 2
	const intermediate = 64
	const byteEmbed = 16
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.EmbeddingHead | MWN1Flag.EmbeddingL2Norm,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: 257,
		byteEmbedDim: byteEmbed,
		byteWindow: 16,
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
		embeddingDim: dim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(seed)
	const nextByte = () => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0) => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number) => {
		const arr = new Uint8Array(d0 * d1)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = 100 + (nextByte() % 56)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null) => {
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
			bytes: typedArrayBytes(arr),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, 257, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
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
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, dim, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, dim)

	return packMWN1(config, tensors)
}

function makeBenchRankerArtifact(): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: { base: 0, lr: 1, trees: [{ f: 0, thr: 0.5, lo: { leaf: 1.5 }, hi: { leaf: -1.5 } }] },
		calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
		fixThreshold: 0.9,
		confirmThreshold: 0.5,
		provenance: {
			trainedAt: "2026-12-22T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 10,
			trainRowCount: 20,
			calibrationQueryCount: 10,
			retrieverVersion: "span-embed-bench-v1",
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

describe("correction/runtime-bench side-by-side Node, WASM, and workerd benchmark", () => {
	it("benchmarks Node, WASM, and live Miniflare workerd isolates within < 15 ms p95 and < 128 MiB memory budgets", async () => {
		const wasmBytes = new Uint8Array(await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm")))
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(16, 4079)
		const index = await buildSyntheticBenchIndex({ dim: 16, recordCount: 256, bitDepth: 8 })

		const report = await runCorrectionRuntimeBenchmark({
			fixture: {
				rankerArtifact: makeBenchRankerArtifact(),
				queryContext: { text: "Redmund", countryScope: "US", script: "Latin", postcode: "98052" },
				candidates: [
					{
						id: "wof:101729803",
						name: "Redmond",
						placetype: "locality",
						countryCode: "US",
						baseScore: 5.2,
						embedCosine: 0.94,
					},
					{
						id: "wof:101729805",
						name: "Redondo",
						placetype: "locality",
						countryCode: "US",
						baseScore: 3.1,
						embedCosine: 0.61,
					},
				],
				indexBlob: index.indexBlob,
				expectedBinding: index.expectedBinding,
				rotation: index.rotation,
				rotationSeed: index.rotationSeed,
				queryVector: index.queryVector,
				queryText: "15860 NE One Microwsoft Way Redmund WA",
				mwn1Bytes,
				wasmBytes,
			},
			warmIterations: 15,
			warmupIterations: 3,
		})

		expect(report.benchmarkScope).toBe("in_memory_kernel")
		expect(report.measuresRemoteColdFetch).toBe(false)
		expect(report.measuresEndToEndGeocode).toBe(false)
		expect(report.indexRecordCount).toBe(256)
		expect(report.indexBitDepth).toBe(8)
		expect(report.workerdBundleBytes).toBeGreaterThan(0)
		expect(report.budgets.warmP95Ms).toBe(RUNTIME_BENCH_WARM_P95_BUDGET_MS)
		expect(report.budgets.workerdMemoryBytes).toBe(RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES)

		for (const target of [report.node, report.wasm, report.workerd]) {
			expect(target.benchmarkScope).toBe("in_memory_kernel")
			expect(target.measuresRemoteColdFetch).toBe(false)
			expect(target.measuresEndToEndGeocode).toBe(false)
			expect(target.iterations).toBe(15)
			expect(target.coldMs).toBeGreaterThanOrEqual(0)
			expect(target.warmP50Ms).toBeGreaterThanOrEqual(0)
			expect(target.warmP95Ms).toBeLessThan(RUNTIME_BENCH_WARM_P95_BUDGET_MS)
			expect(target.memoryBytes).toBeLessThan(RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES)
			expect(target.passed).toBe(true)
		}

		expect(report.allPassed).toBe(true)
	}, 30_000)
})
