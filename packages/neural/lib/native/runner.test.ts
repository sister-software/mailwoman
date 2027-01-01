// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, test } from "vitest"

import { ANCHOR_FEATURE_DIM, anchorFeatureVector, LEGACY_ANCHOR_FEATURE_DIM } from "#channels/anchor-inference"
import { NeuralAddressClassifier } from "#classifier"
import { CASE_SHAPE_ID, packBoundaryID, segmentByteUnits } from "#input/byte-units"
import { convertONNXToMWN1 } from "#mwn1/convert"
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
import type { NativeNeuralAddon } from "#native/addon"
import { NativeNeuralRunner } from "#native/runner"
import { ONNXRunner } from "#onnx/runner"
import { NeuralWASMOutputMask } from "#wasm/abi"
import { WebNeuralWASMRunner } from "#web/wasm-runner"

/**
 * Builds a deterministic `MWN1` byte-stem model with `hidden = 64` so AVX-512 (32-wide),
 * AVX2 (16-wide), NEON (16-wide), and WASM SIMD (16-wide) inner loops all execute.
 */
function buildSyntheticNativeTestMWN1(opts?: {
	anchorDim?: number
	flags?: number
	byteWindow?: number
}): Uint8Array<ArrayBuffer> {
	const hidden = 64
	const numLayers = 2
	const numHeads = 4
	const intermediate = 128
	const maxSeqLen = 24
	const byteVocab = 257
	const byteEmbed = 32
	const byteWindow = opts?.byteWindow ?? 8
	const anchorDim = opts?.anchorDim ?? 2
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const channelDims: [number, number, number, number, number, number, number] = [anchorDim, 0, 2, 0, 0, 0, 2]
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
			opts?.flags ??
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
		addI8(MWN1TensorID.ChannelProjWeight, c, hidden, channelDims[c]!)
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

	test("falls back to ABI v4 WASM when a pre-rebuild native addon lacks v14 metadata fields", async () => {
		const fixturePath = resolvePackagePath("@mailwoman/neural", "test", "fixtures", "v14-bytestem", "model.onnx")
		const onnxBytes = new Uint8Array(await readLocalBuffer(fixturePath))
		const mwn1Bytes = convertONNXToMWN1(onnxBytes, { maxSeqLen: 16 })

		let releasedHandle: number | null = null

		const legacyAddon: NativeNeuralAddon = {
			createEngine() {
				return {
					handle: 99,
					backend: "native-legacy",
					flags: MWN1Flag.CaseEmbeddings | MWN1Flag.BoundaryEmbeddings | MWN1Flag.EnvironmentHead,
					hiddenSize: 16,
					numLayers: 3,
					maxSeqLen: 16,
					byteWindow: 48,
					numLabels: 5,
					numLocales: 3,
					numAddressSystems: 4,
					numOutcomes: 2,
					numGrammarFamilies: 3,
					maxSpan: 3,
					spanTypes: 3,
					channelDims: [0, 0, 2, 0, 0, 0, 2],
					scratchBytes: 1024,
				}
			},
			releaseEngine(handle: number): boolean {
				releasedHandle = handle

				return true
			},
			inferSync() {
				throw new Error("legacy addon must not execute v14 inference")
			},
			async inferAsync() {
				throw new Error("legacy addon must not execute v14 inference")
			},
		}

		const runner = await NativeNeuralRunner.fromBytes(mwn1Bytes, {
			warmup: true,
			loadAddon: async () => legacyAddon,
		})

		try {
			expect(releasedHandle).toBe(99)
			expect(runner.diagnostics?.backend).toMatch(/^neural-wasm-/)
			expect(await runner.outputWidth("environment_preds")).toBe(8)

			const units = segmentByteUnits("123 Main St\nPortland")
			const out = await runner.inferByteStem(units, 48)
			expect(out.environmentPreds).toHaveLength(8)
		} finally {
			await runner.release()
		}
	})

	test("passes caseIDs/boundaryIDs and decodes environmentPreds on an ABI v4 native addon", async () => {
		const fixturePath = resolvePackagePath("@mailwoman/neural", "test", "fixtures", "v14-bytestem", "model.onnx")
		const onnxBytes = new Uint8Array(await readLocalBuffer(fixturePath))
		const mwn1Bytes = convertONNXToMWN1(onnxBytes, { maxSeqLen: 16 })

		const calls: Array<{
			argCount: number
			outputMask: number
			caseIDs?: Uint8Array
			boundaryIDs?: Uint8Array
		}> = []

		const v4Addon: NativeNeuralAddon = {
			createEngine() {
				return {
					handle: 7,
					backend: "native-avx2",
					flags: MWN1Flag.CaseEmbeddings | MWN1Flag.BoundaryEmbeddings | MWN1Flag.EnvironmentHead,
					hiddenSize: 16,
					numLayers: 3,
					maxSeqLen: 16,
					byteWindow: 48,
					numLabels: 5,
					numLocales: 0,
					numAddressSystems: 0,
					numOutcomes: 0,
					numGrammarFamilies: 0,
					maxSpan: 0,
					spanTypes: 0,
					environmentDim: 8,
					hasCaseEmbeddings: true,
					hasBoundaryEmbeddings: true,
					channelDims: [0, 0, 0, 0, 0, 0, 0],
					scratchBytes: 2048,
				}
			},
			releaseEngine(): boolean {
				return true
			},
			inferSync() {
				throw new Error("unexpected inferSync")
			},
			async inferAsync(...args) {
				const seqLen = args[3]
				const outputMask = args[7]
				const caseIDs = args[8]
				const boundaryIDs = args[9]

				calls.push({
					argCount: args.length,
					outputMask,
					...(caseIDs ? { caseIDs: caseIDs.slice() } : {}),
					...(boundaryIDs ? { boundaryIDs: boundaryIDs.slice() } : {}),
				})

				const logits = new Float32Array(seqLen * 5)

				const environmentPreds =
					(outputMask & NeuralWASMOutputMask.Environment) !== 0
						? Float32Array.of(0.5, 0.4, 0.7, 0.1, 0.1, 0.1, 0.3, 0.6)
						: null

				return { logits, environmentPreds }
			},
		}

		const runner = await NativeNeuralRunner.fromBytes(mwn1Bytes, {
			warmup: true,
			loadAddon: async () => v4Addon,
		})

		try {
			expect(runner.diagnostics?.backend).toBe("native-avx2")
			expect(await runner.outputWidth("environment_preds")).toBe(8)

			const units = segmentByteUnits("123 MAIN\nst")
			const full = await runner.inferByteStem(units, 48)
			expect(full.environmentPreds).toHaveLength(8)
			expect(full.environmentPreds![2]).toBeCloseTo(0.7, 5)

			expect(calls).toHaveLength(1)
			expect(calls[0]!.argCount).toBe(10)
			expect(calls[0]!.outputMask & NeuralWASMOutputMask.Environment).toBe(NeuralWASMOutputMask.Environment)
			expect(Array.from(calls[0]!.caseIDs!)).toEqual(units.map((u) => CASE_SHAPE_ID[u.caseShape]))

			expect(Array.from(calls[0]!.boundaryIDs!)).toEqual(
				units.map((u) => packBoundaryID(u.leftBoundary, u.rightBoundary))
			)

			const skipped = await runner.inferByteStem(units, 48, null, null, null, undefined, {
				includeEnvironmentPreds: false,
			})

			expect(skipped.environmentPreds).toBeUndefined()
			expect(calls[1]!.outputMask & NeuralWASMOutputMask.Environment).toBe(0)
		} finally {
			await runner.release()
		}
	})

	test("executes quantized v14 byte-stem ONNX natively and matches WebNeuralWASMRunner and ONNXRunner", async () => {
		const fixturePath = resolvePackagePath("@mailwoman/neural", "test", "fixtures", "v14-bytestem", "model.onnx")
		const onnxBytes = new Uint8Array(await readLocalBuffer(fixturePath))
		const mwn1Bytes = convertONNXToMWN1(onnxBytes, { maxSeqLen: 16 })

		const nativeRunner = await NativeNeuralRunner.fromBytes(onnxBytes, {
			fixedSeqLen: null,
			maxSequenceLength: 16,
			warmup: true,
		})

		const wasmRunner = await WebNeuralWASMRunner.fromBytes(mwn1Bytes, {
			fixedSeqLen: null,
			maxSequenceLength: 16,
		})

		const onnxRunner = await ONNXRunner.fromBytes(onnxBytes, { fixedSeqLen: null, maxSequenceLength: 16 })

		try {
			expect(nativeRunner.diagnostics?.backend).toMatch(/^native-/)
			expect(nativeRunner.diagnostics?.convertedFromONNX).toBe(true)
			expect(await nativeRunner.outputWidth("environment_preds")).toBe(8)

			const inputs = await nativeRunner.inputNames()
			expect(inputs).toContain("case_ids")
			expect(inputs).toContain("boundary_ids")

			const assertClose = (a: readonly number[], b: readonly number[], tol = 1e-5): void => {
				expect(a).toHaveLength(b.length)
				let maxDiff = 0

				for (let i = 0; i < a.length; i++) {
					maxDiff = Math.max(maxDiff, Math.abs(a[i]! - b[i]!))
				}

				expect(maxDiff).toBeLessThan(tol)
			}

			const cases = [
				"123 US-101 Main St\nPortland",
				"123 us-101 main st\nportland",
				"123 US-101 Main St Portland",
			] as const

			const nativeOutputs = []

			for (const text of cases) {
				const units = segmentByteUnits(text)

				const country = {
					features: units.map((_, i) => [i === 0 ? 1 : 0, i === 1 ? 0.5 : 0]),
					confidence: units.map((_, i) => (i < 2 ? 1 : 0)),
				}

				const route = {
					features: units.map((_, i) => [i === 1 ? 1 : 0, 0]),
					confidence: units.map((_, i) => (i === 1 ? 1 : 0)),
				}

				const [nativeOut, wasmOut, ortOut] = await Promise.all([
					nativeRunner.inferByteStem(units, 48, null, null, country, { route, localeHint: 1, outcomeHint: 0 }),
					wasmRunner.inferByteStem(units, 48, null, null, country, { route, localeHint: 1, outcomeHint: 0 }),
					onnxRunner.inferByteStem(units, 48, null, null, country, { route, localeHint: 1, outcomeHint: 0 }),
				])

				// Native and WASM kernels both accumulate `i16 * i8` in exact `i32` on every CPU.
				assertClose(nativeOut.logits.flat(), wasmOut.logits.flat())
				assertClose(nativeOut.environmentPreds!, wasmOut.environmentPreds!)
				assertClose(nativeOut.localeLogits!, wasmOut.localeLogits!)
				assertClose(nativeOut.addressSystemLogits!, wasmOut.addressSystemLogits!)
				assertClose(nativeOut.outcomeLogits!, wasmOut.outcomeLogits!)
				assertClose(nativeOut.grammarLogits!, wasmOut.grammarLogits!)
				assertClose(nativeOut.spanScores!.flat(2), wasmOut.spanScores!.flat(2))

				// ONNX Runtime on non-VNNI AVX2 saturates pairwise `i16` sums via `VPMADDUBSW` on synthetic weights.
				const ortLogitTol = 0.3
				const ortProbTol = 0.1

				assertClose(nativeOut.logits.flat(), ortOut.logits.flat(), ortLogitTol)
				assertClose(nativeOut.environmentPreds!, ortOut.environmentPreds!, ortProbTol)
				assertClose(nativeOut.localeLogits!, ortOut.localeLogits!, ortLogitTol)
				assertClose(nativeOut.addressSystemLogits!, ortOut.addressSystemLogits!, ortLogitTol)
				assertClose(nativeOut.outcomeLogits!, ortOut.outcomeLogits!, ortLogitTol)
				assertClose(nativeOut.grammarLogits!, ortOut.grammarLogits!, ortLogitTol)
				assertClose(nativeOut.spanScores!.flat(2), ortOut.spanScores!.flat(2), ortLogitTol)

				expect(nativeOut.environmentPreds).toHaveLength(8)
				const regimeSum = nativeOut.environmentPreds!.slice(2, 6).reduce((acc, v) => acc + v, 0)
				expect(Math.abs(regimeSum - 1)).toBeLessThan(1e-5)

				nativeOutputs.push(nativeOut)
			}

			// Case-shape and boundary embeddings must change logits and environment predictions.
			expect(nativeOutputs[0]!.logits).not.toEqual(nativeOutputs[1]!.logits)
			expect(nativeOutputs[0]!.environmentPreds).not.toEqual(nativeOutputs[1]!.environmentPreds)
			expect(nativeOutputs[0]!.logits).not.toEqual(nativeOutputs[2]!.logits)
			expect(nativeOutputs[0]!.environmentPreds).not.toEqual(nativeOutputs[2]!.environmentPreds)

			const units = segmentByteUnits(cases[0])
			const withEnv = await nativeRunner.inferByteStem(units, 48)

			const skippedEnv = await nativeRunner.inferByteStem(units, 48, null, null, null, undefined, {
				includeEnvironmentPreds: false,
			})

			expect(skippedEnv.environmentPreds).toBeUndefined()
			expect(withEnv.environmentPreds).toHaveLength(8)
			expect(skippedEnv.logits).toEqual(withEnv.logits)
		} finally {
			await nativeRunner.release()
			await wasmRunner.release()
		}
	})

	test("supports 11-dim legacy and 36-dim Sphere2Vec anchor widths and throws on mismatch across NativeNeuralRunner and WebNeuralWASMRunner", async () => {
		const mwn11 = buildSyntheticNativeTestMWN1({ anchorDim: LEGACY_ANCHOR_FEATURE_DIM })
		const mwn36 = buildSyntheticNativeTestMWN1({ anchorDim: ANCHOR_FEATURE_DIM })

		const native11 = await NativeNeuralRunner.fromBytes(mwn11, { warmup: true })
		const wasm11 = await WebNeuralWASMRunner.fromBytes(mwn11)
		const native36 = await NativeNeuralRunner.fromBytes(mwn36, { warmup: true })
		const wasm36 = await WebNeuralWASMRunner.fromBytes(mwn36)

		try {
			expect(await native11.inputWidth("anchor_features")).toBe(11)
			expect(await wasm11.inputWidth("anchor_features")).toBe(11)
			expect(await native36.inputWidth("anchor_features")).toBe(36)
			expect(await wasm36.inputWidth("anchor_features")).toBe(36)

			const units = segmentByteUnits("Washington DC 20500")
			const vec11 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, LEGACY_ANCHOR_FEATURE_DIM)
			const vec36 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, ANCHOR_FEATURE_DIM)
			const zero11 = new Array<number>(11).fill(0)
			const zero36 = new Array<number>(36).fill(0)

			const anchor11 = {
				features: units.map((_, i) => (i === 2 ? vec11 : zero11)),
				confidence: units.map((_, i) => (i === 2 ? 1 : 0)),
			}

			const anchor36 = {
				features: units.map((_, i) => (i === 2 ? vec36 : zero36)),
				confidence: units.map((_, i) => (i === 2 ? 1 : 0)),
			}

			// 11-dim model accepts 11-dim legacy features on both runners with parity.
			const outNative11 = await native11.inferByteStem(units, 8, anchor11)
			const outWASM11 = await wasm11.inferByteStem(units, 8, anchor11)
			expect(maxAbsDiff2D(outNative11.logits, outWASM11.logits)).toBeLessThan(1e-4)

			// 36-dim model accepts 36-dim Sphere2Vec features on both runners with parity.
			const outNative36 = await native36.inferByteStem(units, 8, anchor36)
			const outWASM36 = await wasm36.inferByteStem(units, 8, anchor36)
			expect(maxAbsDiff2D(outNative36.logits, outWASM36.logits)).toBeLessThan(1e-4)

			// Mismatched feature width throws explicitly instead of silently truncating.
			await expect(native11.inferByteStem(units, 8, anchor36)).rejects.toThrow(/supplied 36, model expects 11/)
			await expect(wasm11.inferByteStem(units, 8, anchor36)).rejects.toThrow(/supplied 36, model expects 11/)
			await expect(native36.inferByteStem(units, 8, anchor11)).rejects.toThrow(/supplied 11, model expects 36/)
			await expect(wasm36.inferByteStem(units, 8, anchor11)).rejects.toThrow(/supplied 11, model expects 36/)

			// End-to-end classifier automatically queries runner.inputWidth("anchor_features")
			// so an 11-dim model receives 11-dim anchor features without error.
			const labels = ["O", "B-locality", "I-locality", "B-region", "I-region", "B-postcode", "I-postcode"]
			const anchorLookup = new Map([["20500", { posterior: { US: 1 }, lat: 38.8977, lon: -77.0365 }]])

			const cls11 = new NeuralAddressClassifier({
				byteStem: { byteWindow: 8, maxLength: 24 },
				runner: native11,
				labels,
				postcodeAnchorLookup: anchorLookup,
				postcodeAnchorSpanMode: "postal",
			})

			const trace11 = await cls11.traceParse("Washington DC 20500")
			const anchorRow11 = trace11.anchor?.features[2]
			expect(anchorRow11).toHaveLength(11)
			expect(anchorRow11?.[9]).toBeCloseTo(38.8977 / 90, 6)
			expect(anchorRow11?.[10]).toBeCloseTo(-77.0365 / 180, 6)

			const cls36 = new NeuralAddressClassifier({
				byteStem: { byteWindow: 8, maxLength: 24 },
				runner: native36,
				labels,
				postcodeAnchorLookup: anchorLookup,
				postcodeAnchorSpanMode: "postal",
			})

			const trace36 = await cls36.traceParse("Washington DC 20500")
			expect(trace36.anchor?.features[2]).toHaveLength(36)
		} finally {
			await native11.release()
			await wasm11.release()
			await native36.release()
			await wasm36.release()
		}
	})
})
