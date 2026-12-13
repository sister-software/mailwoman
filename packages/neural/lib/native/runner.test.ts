// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, test } from "vitest"

import { segmentByteUnits } from "#input/byte-units"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "#mwn1/format"
import { NativeNeuralRunner } from "#native/runner"
import { WebNeuralWASMRunner } from "#web/wasm-runner"

/**
 * Builds a deterministic `MWN1` byte-stem model with `hidden = 64` so AVX-512 (32-wide),
 * AVX2 (16-wide), NEON (16-wide), and WASM SIMD (16-wide) inner loops all execute.
 */
function buildSyntheticNativeTestMWN1(): Uint8Array<ArrayBuffer> {
	const hidden = 64
	const numLayers = 2
	const numHeads = 4
	const intermediate = 128
	const maxSeqLen = 24
	const byteVocab = 257
	const byteEmbed = 32
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const channelDims: [number, number, number, number, number, number, number] = [2, 0, 2, 0, 0, 0, 2]
	const relPosMaxDist = 4
	const numGrammar = 3
	const smearRank = 4
	const numAddrSys = 5
	const numLocales = 3
	const numOutcomes = 2
	const numOutcomeHints = 2
	const numLabels = 7
	const spanDim = 32
	const maxSpan = 3
	const spanTypes = 4

	const config: MWN1Config = {
		flags:
			MWN1Flag.RelPosBias |
			MWN1Flag.GrammarSmear |
			MWN1Flag.LocaleHead |
			MWN1Flag.AddressSystemHead |
			MWN1Flag.OutcomeHead |
			MWN1Flag.OutcomeAttnPool |
			MWN1Flag.LocaleHint |
			MWN1Flag.OutcomeHint |
			MWN1Flag.SpanScorer,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen,
		byteVocabSize: byteVocab,
		byteEmbedDim: byteEmbed,
		byteWindow,
		bytePadID: 256,
		byteConvKernels: convKernels,
		byteConvOutChannels: convOut,
		channelDims,
		countryAmbiguousScale: 0.5,
		relPosMaxDist,
		grammarLayer: 1,
		smearStartLayer: 1,
		numGrammarFamilies: numGrammar,
		smearRank,
		numAddressSystems: numAddrSys,
		numLocales,
		numOutcomes,
		numOutcomeHints,
		numLabels,
		spanDim,
		maxSpan,
		spanTypes,
		layerNormEps: 1e-5,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(4242)
	const nextInt = (span: number): number => Math.floor(nextRand() * span)

	const addI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0): void => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = (nextInt(81) - 40) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.008, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const addU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number): void => {
		const len = d0 * d1
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = 90 + nextInt(76)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const addF32 = (id: MWN1TensorIDValue, index: number, len: number, constant?: number): void => {
		const arr = new Float32Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = constant ?? (nextInt(25) - 12) * 0.01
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

	addU8(MWN1TensorID.ByteEmbeddingsWeight, 0, byteVocab, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		addI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		addF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	addI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
	addF32(MWN1TensorID.ByteProjBias, 0, hidden)

	for (const c of [0, 2, 6]) {
		addI8(MWN1TensorID.ChannelProjWeight, c, hidden, 2)
		addF32(MWN1TensorID.ChannelProjBias, c, hidden)
		addF32(MWN1TensorID.ChannelCue, c, hidden)
	}

	addF32(MWN1TensorID.InputLnWeight, 0, hidden, 1)
	addF32(MWN1TensorID.InputLnBias, 0, hidden, 0)
	addU8(MWN1TensorID.LocaleHintEmbedding, 0, numAddrSys + 1, hidden)
	addU8(MWN1TensorID.OutcomeHintEmbedding, 0, numOutcomeHints + 1, hidden)

	for (let l = 0; l < numLayers; l++) {
		addF32(MWN1TensorID.BlockLn1Weight, l, hidden, 1)
		addF32(MWN1TensorID.BlockLn1Bias, l, hidden, 0)
		addI8(MWN1TensorID.BlockAttnInProjWeight, l, 3 * hidden, hidden)
		addF32(MWN1TensorID.BlockAttnInProjBias, l, 3 * hidden)
		addU8(MWN1TensorID.BlockAttnRelPosBias, l, 2 * relPosMaxDist + 1, numHeads)
		addI8(MWN1TensorID.BlockAttnOutProjWeight, l, hidden, hidden)
		addF32(MWN1TensorID.BlockAttnOutProjBias, l, hidden)
		addF32(MWN1TensorID.BlockLn2Weight, l, hidden, 1)
		addF32(MWN1TensorID.BlockLn2Bias, l, hidden, 0)
		addI8(MWN1TensorID.BlockFf0Weight, l, intermediate, hidden)
		addF32(MWN1TensorID.BlockFf0Bias, l, intermediate)
		addI8(MWN1TensorID.BlockFf3Weight, l, hidden, intermediate)
		addF32(MWN1TensorID.BlockFf3Bias, l, hidden)

		if (l >= 1) {
			addI8(MWN1TensorID.SmearFilmWeight, l, 2 * hidden, numGrammar)
			addF32(MWN1TensorID.SmearFilmBias, l, 2 * hidden)
			addI8(MWN1TensorID.SmearLoraDown, l, numGrammar, hidden * smearRank)
			addI8(MWN1TensorID.SmearLoraUp, l, numGrammar, smearRank * hidden)
		}
	}

	addI8(MWN1TensorID.GrammarHeadWeight, 0, numGrammar, hidden)
	addF32(MWN1TensorID.GrammarHeadBias, 0, numGrammar)
	addU8(MWN1TensorID.GrammarHintPrior, 0, numGrammar + 1, numGrammar)

	const lut = new Int32Array([0, 1, 2, 0, 1, 3])

	tensors.push({
		id: MWN1TensorID.SystemToGrammarFamily,
		index: 0,
		dtype: MWN1DType.I32,
		scale: 1,
		zeroPoint: 0,
		dims: [lut.length, 0, 0],
		bytes: typedArrayBytes(lut),
	})

	addF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	addF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	addI8(MWN1TensorID.LocaleHeadWeight, 0, numLocales, hidden)
	addF32(MWN1TensorID.LocaleHeadBias, 0, numLocales)
	addI8(MWN1TensorID.LocaleFilmWeight, 0, 2 * hidden, hidden)
	addF32(MWN1TensorID.LocaleFilmBias, 0, 2 * hidden)
	addI8(MWN1TensorID.AddressSystemHeadWeight, 0, numAddrSys, hidden)
	addF32(MWN1TensorID.AddressSystemHeadBias, 0, numAddrSys)
	addI8(MWN1TensorID.OutcomeAttnQueryWeight, 0, 1, hidden)
	addF32(MWN1TensorID.OutcomeAttnQueryBias, 0, 1)
	addI8(MWN1TensorID.OutcomeHeadWeight, 0, numOutcomes, hidden)
	addF32(MWN1TensorID.OutcomeHeadBias, 0, numOutcomes)
	addI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	addF32(MWN1TensorID.ClassifierBias, 0, numLabels)
	addI8(MWN1TensorID.SpanStartProjWeight, 0, spanDim, hidden)
	addF32(MWN1TensorID.SpanStartProjBias, 0, spanDim)
	addI8(MWN1TensorID.SpanEndProjWeight, 0, spanDim, hidden)
	addF32(MWN1TensorID.SpanEndProjBias, 0, spanDim)
	addI8(MWN1TensorID.SpanTypeOutWeight, 0, spanTypes, spanDim)
	addF32(MWN1TensorID.SpanTypeOutBias, 0, spanTypes)

	return packMWN1(config, tensors)
}

function maxAbsDiff2D(a: number[][], b: number[][]): number {
	let maxDiff = 0

	for (let i = 0; i < a.length; i++) {
		for (let j = 0; j < a[i]!.length; j++) {
			const diff = Math.abs(a[i]![j]! - b[i]![j]!)

			if (diff > maxDiff) {
				maxDiff = diff
			}
		}
	}

	return maxDiff
}

describe("NativeNeuralRunner", () => {
	test("matches WebNeuralWASMRunner across all heads, channels, hints, and output masks", async () => {
		const mwn1 = buildSyntheticNativeTestMWN1()
		const nativeRunner = await NativeNeuralRunner.fromBytes(mwn1, { warmup: true })
		const wasmRunner = await WebNeuralWASMRunner.fromBytes(mwn1)

		expect(nativeRunner.diagnostics?.backend).toMatch(/^native-/)
		expect(nativeRunner.diagnostics?.convertedFromONNX).toBe(false)
		expect(await nativeRunner.outputWidth("logits")).toBe(7)
		expect(await nativeRunner.outputWidth("address_system_logits")).toBe(5)
		expect(await nativeRunner.outputWidth("outcome_logits")).toBe(2)
		expect(await nativeRunner.outputWidth("grammar_logits")).toBe(3)
		expect(await nativeRunner.outputWidth("span_scores")).toBe(4)
		expect(await nativeRunner.outputWidth("unknown_head")).toBeNull()
		expect(await nativeRunner.inputNames()).toContain("anchor_features")
		expect(await nativeRunner.inputNames()).toContain("route_features")

		const units = segmentByteUnits("350 5th Ave, New York, NY 10118, USA")

		const anchor = {
			features: units.map((_, i) => (i === units.length - 2 ? [1, 0.5] : [0, 0])),
			confidence: units.map((_, i) => (i === units.length - 2 ? 1 : 0)),
		}

		const country = {
			features: units.map((_, i) => (i === units.length - 1 ? [1, 0.25] : [0, 0])),
			confidence: units.map((_, i) => (i === units.length - 1 ? 1 : 0)),
		}

		const route = {
			features: units.map((_, i) => (i === 1 ? [0.8, 0.2] : [0, 0])),
			confidence: units.map((_, i) => (i === 1 ? 0.9 : 0)),
		}

		const fullNative = await nativeRunner.inferByteStem(units, 8, anchor, null, country, {
			route,
			localeHint: 2,
			outcomeHint: 1,
		})

		const fullWASM = await wasmRunner.inferByteStem(units, 8, anchor, null, country, {
			route,
			localeHint: 2,
			outcomeHint: 1,
		})

		expect(maxAbsDiff2D(fullNative.logits, fullWASM.logits)).toBeLessThan(1e-4)
		expect(fullNative.localeLogits).toHaveLength(3)
		expect(fullNative.addressSystemLogits).toHaveLength(5)
		expect(fullNative.outcomeLogits).toHaveLength(2)
		expect(fullNative.grammarLogits).toHaveLength(3)
		expect(fullNative.spanScores).toHaveLength(units.length)

		const viterbiNative = await nativeRunner.inferByteStem(
			units,
			8,
			anchor,
			null,
			country,
			{ route, localeHint: 2, outcomeHint: 1 },
			{
				includeSpanScores: false,
				includeAddressSystemLogits: false,
				includeOutcomeLogits: false,
				includeGrammarLogits: false,
			}
		)

		expect(viterbiNative.spanScores).toBeNull()
		expect(viterbiNative.addressSystemLogits).toBeNull()
		expect(viterbiNative.outcomeLogits).toBeNull()
		expect(viterbiNative.grammarLogits).toBeNull()
		expect(maxAbsDiff2D(viterbiNative.logits, fullNative.logits)).toBe(0)

		await nativeRunner.release()
		await wasmRunner.release()
	})

	test("isolates pooled scratchpads across 16 concurrent Promise.all calls", async () => {
		const mwn1 = buildSyntheticNativeTestMWN1()
		const runner = await NativeNeuralRunner.fromBytes(mwn1, { warmup: true })

		const queries = [
			"10 Main St",
			"350 5th Ave New York NY 10118",
			"221B Baker St London NW1 6XE",
			"12 Rue de Rivoli 75004 Paris",
		].map((q) => segmentByteUnits(q))

		const sequential = []

		for (const units of queries) {
			sequential.push(await runner.inferByteStem(units, 8))
		}

		const batch = await Promise.all(
			Array.from({ length: 16 }, (_, idx) => runner.inferByteStem(queries[idx % queries.length]!, 8))
		)

		for (let i = 0; i < batch.length; i++) {
			expect(maxAbsDiff2D(batch[i]!.logits, sequential[i % queries.length]!.logits)).toBe(0)
		}

		await runner.release()
	})

	test("falls back to WebNeuralWASMRunner when no native addon binary is available", async () => {
		const mwn1 = buildSyntheticNativeTestMWN1()

		const fallbackRunner = await NativeNeuralRunner.fromBytes(mwn1, {
			warmup: true,
			loadAddon: async () => null,
		})

		expect(fallbackRunner.diagnostics?.backend).toMatch(/^neural-wasm-/)
		expect(await fallbackRunner.outputWidth("logits")).toBe(7)

		const units = segmentByteUnits("10 Main St")
		const out = await fallbackRunner.inferByteStem(units, 8)

		expect(out.logits).toHaveLength(units.length)
		expect(out.logits.every((row) => row.every((v) => Number.isFinite(v)))).toBe(true)

		await fallbackRunner.release()
	})

	test("rejects malformed MWN1 bytes with an error instead of aborting Node", async () => {
		const runner = await NativeNeuralRunner.fromBytes(new Uint8Array([0x4d, 0x57, 0x4e, 0x31, 0, 0, 0, 0]))

		await expect(runner.inputNames()).rejects.toThrow(/MWN1/)
	})
})
