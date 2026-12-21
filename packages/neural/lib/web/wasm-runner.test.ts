// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { repoRootPath, workspacePath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { build } from "esbuild"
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
import { loadNeuralClassifierFromURLs } from "#web/loader"
import { WebNeuralWASMInstance, WebNeuralWASMRunner } from "#web/wasm-runner"

/**
 * Builds a small deterministic `MWN1` byte-stem model covering every layer type.
 *
 * Covers the byte-CNN stem, `country` and `route` channels, and hint embeddings.
 * Includes relative-position attention, layer-1 grammar routing, and layer-2 SMEAR.
 *
 * Enables locale FiLM, address-system, outcome, BIO classifier, and span heads.
 */
function buildSyntheticFullMWN1(): Uint8Array<ArrayBuffer> {
	const hidden = 16
	const numLayers = 2
	const numHeads = 2
	const intermediate = 32
	const maxSeqLen = 16
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [8, 8]
	const channelDims: [number, number, number, number, number, number, number] = [0, 0, 2, 0, 0, 0, 2]
	const relPosMaxDist = 4
	const numGrammar = 3
	const smearRank = 4
	const numAddrSys = 4
	const numLocales = 3
	const numOutcomes = 2
	const numOutcomeHints = 2
	const numLabels = 5
	const spanDim = 16
	const maxSpan = 3
	const spanTypes = 3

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
	const nextRand = mulberry32(1337)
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
			bytes: typedArrayBytes(arr),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, byteVocab, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 16)
	pushF32(MWN1TensorID.ByteProjBias, 0, hidden)

	for (const [c, dim] of [
		[2, 2],
		[6, 2],
	] as const) {
		pushI8(MWN1TensorID.ChannelProjWeight, c, hidden, dim)
		pushF32(MWN1TensorID.ChannelProjBias, c, hidden)
		pushF32(MWN1TensorID.ChannelCue, c, hidden)
	}

	pushF32(MWN1TensorID.InputLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.InputLnBias, 0, hidden, 0)
	pushU8(MWN1TensorID.LocaleHintEmbedding, 0, numAddrSys + 1, hidden)
	pushU8(MWN1TensorID.OutcomeHintEmbedding, 0, numOutcomeHints + 1, hidden)

	for (let l = 0; l < numLayers; l++) {
		pushF32(MWN1TensorID.BlockLn1Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn1Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockAttnInProjWeight, l, 3 * hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnInProjBias, l, 3 * hidden)
		pushU8(MWN1TensorID.BlockAttnRelPosBias, l, 2 * relPosMaxDist + 1, numHeads)
		pushI8(MWN1TensorID.BlockAttnOutProjWeight, l, hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnOutProjBias, l, hidden)
		pushF32(MWN1TensorID.BlockLn2Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn2Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockFf0Weight, l, intermediate, hidden)
		pushF32(MWN1TensorID.BlockFf0Bias, l, intermediate)
		pushI8(MWN1TensorID.BlockFf3Weight, l, hidden, intermediate)
		pushF32(MWN1TensorID.BlockFf3Bias, l, hidden)

		if (l >= 1) {
			pushI8(MWN1TensorID.SmearFilmWeight, l, 2 * hidden, numGrammar)
			pushF32(MWN1TensorID.SmearFilmBias, l, 2 * hidden)
			pushI8(MWN1TensorID.SmearLoraDown, l, numGrammar, hidden * smearRank)
			pushI8(MWN1TensorID.SmearLoraUp, l, numGrammar, smearRank * hidden)
		}
	}

	pushI8(MWN1TensorID.GrammarHeadWeight, 0, numGrammar, hidden)
	pushF32(MWN1TensorID.GrammarHeadBias, 0, numGrammar)
	pushU8(MWN1TensorID.GrammarHintPrior, 0, numGrammar + 1, numGrammar)

	const lut = Int32Array.of(0, 1, 2, 0, numGrammar)

	tensors.push({
		id: MWN1TensorID.SystemToGrammarFamily,
		index: 0,
		dtype: MWN1DType.I32,
		scale: 1,
		zeroPoint: 0,
		dims: [lut.length, 0, 0],
		bytes: typedArrayBytes(lut),
	})

	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	pushI8(MWN1TensorID.AddressSystemHeadWeight, 0, numAddrSys, hidden)
	pushF32(MWN1TensorID.AddressSystemHeadBias, 0, numAddrSys)
	pushI8(MWN1TensorID.OutcomeAttnQueryWeight, 0, 1, hidden)
	pushF32(MWN1TensorID.OutcomeAttnQueryBias, 0, 1)
	pushI8(MWN1TensorID.OutcomeHeadWeight, 0, numOutcomes, hidden)
	pushF32(MWN1TensorID.OutcomeHeadBias, 0, numOutcomes)
	pushI8(MWN1TensorID.LocaleHeadWeight, 0, numLocales, hidden)
	pushF32(MWN1TensorID.LocaleHeadBias, 0, numLocales)
	pushI8(MWN1TensorID.LocaleFilmWeight, 0, 2 * hidden, hidden)
	pushF32(MWN1TensorID.LocaleFilmBias, 0, 2 * hidden)
	pushI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	pushF32(MWN1TensorID.ClassifierBias, 0, numLabels)
	pushI8(MWN1TensorID.SpanStartProjWeight, 0, spanDim, hidden)
	pushF32(MWN1TensorID.SpanStartProjBias, 0, spanDim)
	pushI8(MWN1TensorID.SpanEndProjWeight, 0, spanDim, hidden)
	pushF32(MWN1TensorID.SpanEndProjBias, 0, spanDim)
	pushI8(MWN1TensorID.SpanTypeOutWeight, 0, spanTypes, spanDim)
	pushF32(MWN1TensorID.SpanTypeOutBias, 0, spanTypes)

	return packMWN1(config, tensors)
}

describe("WebNeuralWASMRunner", () => {
	test("simd128 and scalar binaries agree within 1e-5 across all 6 heads and channels", async () => {
		const modelBytes = buildSyntheticFullMWN1()
		const simdWasm = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const scalarWasm = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer.wasm"))

		expect(simdWasm.byteLength).toBeLessThan(200_000)
		expect(scalarWasm.byteLength).toBeLessThan(200_000)

		const simdRunner = await WebNeuralWASMRunner.fromBytes(modelBytes, { wasmBytes: simdWasm })
		const scalarRunner = await WebNeuralWASMRunner.fromBytes(modelBytes, { wasmBytes: scalarWasm })

		const units = segmentByteUnits("123 US-101 Main St, Portland")

		const country = {
			features: units.map((_, i) => [i === 0 ? 1 : 0, i === 1 ? 0.5 : 0]),
			confidence: units.map((_, i) => (i < 2 ? 1 : 0)),
		}

		const route = {
			features: units.map((_, i) => [i === 1 ? 1 : 0, 0]),
			confidence: units.map((_, i) => (i === 1 ? 1 : 0)),
		}

		const simdOut = await simdRunner.inferByteStem(units, 8, null, null, country, {
			route,
			localeHint: 1,
			outcomeHint: 0,
		})

		const scalarOut = await scalarRunner.inferByteStem(units, 8, null, null, country, {
			route,
			localeHint: 1,
			outcomeHint: 0,
		})

		expect(simdRunner.diagnostics?.backend).toBe("neural-wasm-simd")
		expect(simdRunner.diagnostics?.simd).toBe(true)
		expect(scalarRunner.diagnostics?.backend).toBe("neural-wasm-scalar")
		expect(scalarRunner.diagnostics?.simd).toBe(false)

		expect(simdRunner.inputNames).toEqual([
			"byte_ids",
			"attention_mask",
			"country_features",
			"country_confidence",
			"route_features",
			"route_confidence",
			"locale_hint",
			"outcome_hint",
		])

		const assertCloseFlat = (a: readonly number[], b: readonly number[]): void => {
			expect(a).toHaveLength(b.length)
			let maxDiff = 0

			for (let i = 0; i < a.length; i++) {
				maxDiff = Math.max(maxDiff, Math.abs(a[i]! - b[i]!))
			}

			expect(maxDiff).toBeLessThan(1e-5)
		}

		assertCloseFlat(simdOut.logits.flat(), scalarOut.logits.flat())
		assertCloseFlat(simdOut.localeLogits!, scalarOut.localeLogits!)
		assertCloseFlat(simdOut.addressSystemLogits!, scalarOut.addressSystemLogits!)
		assertCloseFlat(simdOut.outcomeLogits!, scalarOut.outcomeLogits!)
		assertCloseFlat(simdOut.grammarLogits!, scalarOut.grammarLogits!)
		assertCloseFlat(simdOut.spanScores!.flat(2), scalarOut.spanScores!.flat(2))
		expect(simdOut.logits).toHaveLength(units.length)
		expect(simdOut.numLabels).toBe(5)
		expect(simdOut.maxSpan).toBe(3)

		// A mask excluding span, address-system, and grammar heads keeps BIO, locale, and outcome logits bit-identical.
		const viterbiOut = await simdRunner.inferByteStem(
			units,
			8,
			null,
			null,
			country,
			{ route, localeHint: 1, outcomeHint: 0 },
			{
				includeSpanScores: false,
				includeAddressSystemLogits: false,
				includeOutcomeLogits: true,
				includeGrammarLogits: false,
			}
		)

		expect(viterbiOut.logits).toEqual(simdOut.logits)
		expect(viterbiOut.localeLogits).toEqual(simdOut.localeLogits)
		expect(viterbiOut.outcomeLogits).toEqual(simdOut.outcomeLogits)
		expect(viterbiOut.spanScores).toBeNull()
		expect(viterbiOut.maxSpan).toBeNull()
		expect(viterbiOut.addressSystemLogits).toBeNull()
		expect(viterbiOut.grammarLogits).toBeNull()

		await simdRunner.release()
		await scalarRunner.release()
		await expect(simdRunner.inferByteStem(units, 8)).rejects.toThrow(/released/u)
	})

	test("loadNeuralClassifierFromURLs selects WebNeuralWASMRunner when packedModelURL is supplied", async () => {
		const modelBytes = buildSyntheticFullMWN1()

		const card = {
			encoder: "byte-stem",
			byte_window: 8,
			max_length: 16,
			format: { dynamic_sequence_length: true },
			labels: ["O", "B-house_number", "I-house_number", "B-street", "I-street"],
			requires: { route: { required: true } },
		}

		const requested: string[] = []

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)
			requested.push(url)

			if (url.endsWith("model-card.json")) return new Response(stringifyJSON(card), { status: 200 })

			if (url.endsWith("model.mwn1")) return new Response(modelBytes, { status: 200 })

			return new Response(null, { status: 404 })
		}

		const loaded = await loadNeuralClassifierFromURLs({
			modelURL: "https://cdn.example/v12/model.onnx",
			packedModelURL: "https://cdn.example/v12/model.mwn1",
			modelCardURL: "https://cdn.example/v12/model-card.json",
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			gazetteerLexicon: "none",
			countryLexicon: "none",
			streetTypeLexicon: "none",
			localitySurfaceLexicon: "none",
			crfTransitionsURL: null,
			semiCRFTransitionsURL: null,
			fetchImpl,
		})

		expect(loaded.diagnostics?.backend).toBe("neural-wasm-simd")
		expect(requested.some((u) => u.endsWith("model.onnx"))).toBe(false)
		expect(requested.some((u) => u.endsWith("model.mwn1"))).toBe(true)

		await loaded.release()
	})

	test("workerd bundle of WebNeuralWASMRunner imports neural-infer-simd.wasm with zero onnxruntime or node builtins", async () => {
		const result = await build({
			stdin: {
				contents: 'export { WebNeuralWASMRunner } from "./packages/neural/out/web/wasm-runner.js"',
				resolveDir: repoRootPath().toString(),
				sourcefile: "workerd-probe.ts",
				loader: "ts",
			},
			bundle: true,
			format: "esm",
			platform: "neutral",
			conditions: ["workerd", "worker", "browser"],
			external: ["*.wasm"],
			write: false,
			logLevel: "silent",
		})

		const code = result.outputFiles[0]!.text
		expect(code).toContain("neural-infer-simd.wasm")
		expect(code).not.toContain("onnxruntime")
		expect(code).not.toContain("SIMD_HEX")
		expect(code).not.toContain("node:fs")
	})

	test("parser -> retriever -> parser multi-handle parity inside one shared WASM instance is bit-identical", async () => {
		const parserBytes = buildSyntheticFullMWN1()

		const retrieverBytes = buildSyntheticEncoderOnlyMWN1({
			seed: 9001,
			embeddingDim: 8,
			includeProjection: true,
			l2Norm: true,
		})

		const simdWasm = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		using sharedInstance = await WebNeuralWASMInstance.create({ wasmBytes: simdWasm })

		const parserRunner = await WebNeuralWASMRunner.fromBytes(parserBytes, { wasmInstance: sharedInstance })
		const retrieverRunner = await WebNeuralWASMRunner.fromBytes(retrieverBytes, { wasmInstance: sharedInstance })

		const parserUnits = segmentByteUnits("15860 NE One Microsoft Way, Redmond WA")

		const country = {
			features: parserUnits.map((_, i) => [i === 0 ? 1 : 0, i === 1 ? 0.5 : 0]),
			confidence: parserUnits.map((_, i) => (i < 2 ? 1 : 0)),
		}

		const route = {
			features: parserUnits.map((_, i) => [i === 1 ? 1 : 0, 0]),
			confidence: parserUnits.map((_, i) => (i === 1 ? 1 : 0)),
		}

		// 1. Parser inference #1 on handle A.
		const parserOut1 = await parserRunner.inferByteStem(parserUnits, 8, null, null, country, {
			route,
			localeHint: 1,
			outcomeHint: 0,
		})

		// 2. Retriever embedding inference on handle B inside the exact same WASM instance.
		expect(await retrieverRunner.outputWidth("logits")).toBeNull()
		expect(await retrieverRunner.outputWidth("embedding")).toBe(8)
		const queryUnits = segmentByteUnits("One Microsoft Redmond")
		const embedding = await retrieverRunner.embedByteStem(queryUnits, 8)

		expect(embedding).toBeInstanceOf(Float32Array)
		expect(embedding).toHaveLength(8)
		expect(Math.abs(Math.hypot(...embedding) - 1)).toBeLessThan(1e-5)
		await expect(retrieverRunner.inferByteStem(queryUnits, 8)).rejects.toThrow(/no BIO classifier head/u)

		// Handles are distinct and coexist inside one WASM linear memory.
		expect(parserRunner.diagnostics?.handle).toBeGreaterThan(0)
		expect(retrieverRunner.diagnostics?.handle).toBeGreaterThan(0)
		expect(parserRunner.diagnostics?.handle).not.toBe(retrieverRunner.diagnostics?.handle)

		// Legacy default-handle (handle 0) staging and release mustn't clobber allocated handles.
		const legacyStagePtr = sharedInstance.exports.mw_stage_weights(parserBytes.byteLength)
		new Uint8Array(sharedInstance.exports.memory.buffer, legacyStagePtr, parserBytes.byteLength).set(parserBytes)
		expect(sharedInstance.exports.mw_commit_weights()).toBe(0)
		sharedInstance.exports.mw_release()

		// 3. Parser inference #2 on handle A must match run #1 bit for bit.
		const parserOut2 = await parserRunner.inferByteStem(parserUnits, 8, null, null, country, {
			route,
			localeHint: 1,
			outcomeHint: 0,
		})

		expect(parserOut2.logits).toEqual(parserOut1.logits)
		expect(parserOut2.localeLogits).toEqual(parserOut1.localeLogits)
		expect(parserOut2.addressSystemLogits).toEqual(parserOut1.addressSystemLogits)
		expect(parserOut2.outcomeLogits).toEqual(parserOut1.outcomeLogits)
		expect(parserOut2.grammarLogits).toEqual(parserOut1.grammarLogits)
		expect(parserOut2.spanScores).toEqual(parserOut1.spanScores)

		// Drop the retriever handle and confirm the parser handle remains intact.
		await retrieverRunner.release()

		const parserOut3 = await parserRunner.inferByteStem(parserUnits, 8, null, null, country, {
			route,
			localeHint: 1,
			outcomeHint: 0,
		})

		expect(parserOut3.logits).toEqual(parserOut1.logits)

		await parserRunner.release()
	})

	test("supports mean-pool encoder-only MWN1, rejects truncated parser, and evaluates direct + bottleneck corruption heads", async () => {
		const simdWasm = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))

		// Mean-pool encoder-only model without projection tensors outputs hiddenSize-d embeddings.
		const meanOnlyBytes = buildSyntheticEncoderOnlyMWN1({
			seed: 777,
			embeddingDim: 0,
			includeProjection: false,
			l2Norm: false,
		})

		const meanRunner = await WebNeuralWASMRunner.fromBytes(meanOnlyBytes, { wasmBytes: simdWasm })
		expect(await meanRunner.outputWidth("embedding")).toBe(16)
		const meanEmb = await meanRunner.embedByteStem(segmentByteUnits("Main St"), 8)
		expect(meanEmb).toHaveLength(16)
		expect(Array.from(meanEmb).every((v) => Number.isFinite(v))).toBe(true)
		await meanRunner.release()

		// Truncated parser declaring numLabels > 0 without classifier tensors is rejected.
		const corruptParserBytes = buildSyntheticEncoderOnlyMWN1({
			seed: 778,
			embeddingDim: 0,
			includeProjection: false,
			l2Norm: false,
			declaredLabelsWithoutTensors: 5,
		})

		const badRunner = await WebNeuralWASMRunner.fromBytes(corruptParserBytes, { wasmBytes: simdWasm })
		await expect(badRunner.outputWidth("logits")).rejects.toThrow(/missing tensor id=62/u)

		// Direct and bottleneck CORRUPTION auxiliary heads preserve BIO logits bit for bit.
		const baseParser = buildSyntheticParserWithCorruptionMWN1({ seed: 888, corruptionClasses: 0, bottleneckDim: 0 })
		const directCorr = buildSyntheticParserWithCorruptionMWN1({ seed: 888, corruptionClasses: 12, bottleneckDim: 0 })
		const bnCorr = buildSyntheticParserWithCorruptionMWN1({ seed: 888, corruptionClasses: 12, bottleneckDim: 8 })

		const baseRunner = await WebNeuralWASMRunner.fromBytes(baseParser, { wasmBytes: simdWasm })
		const directRunner = await WebNeuralWASMRunner.fromBytes(directCorr, { wasmBytes: simdWasm })
		const bnRunner = await WebNeuralWASMRunner.fromBytes(bnCorr, { wasmBytes: simdWasm })

		const units = segmentByteUnits("1600 Pennsylvania Ave")
		const baseOut = await baseRunner.inferByteStem(units, 8)
		const directOut = await directRunner.inferByteStem(units, 8)
		const bnOut = await bnRunner.inferByteStem(units, 8)

		expect(await baseRunner.outputWidth("corruption_logits")).toBeNull()
		expect(await directRunner.outputWidth("corruption_logits")).toBe(12)
		expect(await bnRunner.outputWidth("corruption_logits")).toBe(12)

		expect(directOut.logits).toEqual(baseOut.logits)
		expect(bnOut.logits).toEqual(baseOut.logits)
		expect(baseOut.corruptionLogits).toBeUndefined()
		expect(directOut.corruptionLogits).toHaveLength(units.length)
		expect(directOut.corruptionLogits![0]).toHaveLength(12)
		expect(bnOut.corruptionLogits).toHaveLength(units.length)
		expect(bnOut.corruptionLogits![0]).toHaveLength(12)

		// The corruption head is omitted when includeCorruptionLogits is false while BIO logits stay identical.
		const skippedOut = await directRunner.inferByteStem(units, 8, null, null, null, undefined, {
			includeCorruptionLogits: false,
		})

		expect(skippedOut.logits).toEqual(baseOut.logits)
		expect(skippedOut.corruptionLogits).toBeUndefined()

		await baseRunner.release()
		await directRunner.release()
		await bnRunner.release()
	})
})

function buildSyntheticEncoderOnlyMWN1(opts: {
	seed: number
	embeddingDim: number
	includeProjection: boolean
	l2Norm: boolean
	declaredLabelsWithoutTensors?: number
}): Uint8Array<ArrayBuffer> {
	const hidden = 16
	const numLayers = 2
	const numHeads = 2
	const intermediate = 32
	const maxSeqLen = 16
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [8, 8]
	const relPosMaxDist = 4

	const config: MWN1Config = {
		flags:
			MWN1Flag.RelPosBias |
			(opts.declaredLabelsWithoutTensors ? 0 : MWN1Flag.EmbeddingHead) |
			(opts.l2Norm ? MWN1Flag.EmbeddingL2Norm : 0),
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
		numLabels: opts.declaredLabelsWithoutTensors ?? 0,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
		embeddingDim: opts.embeddingDim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(opts.seed)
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
			bytes: typedArrayBytes(arr),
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

	for (let l = 0; l < numLayers; l++) {
		pushF32(MWN1TensorID.BlockLn1Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn1Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockAttnInProjWeight, l, 3 * hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnInProjBias, l, 3 * hidden)
		pushU8(MWN1TensorID.BlockAttnRelPosBias, l, 2 * relPosMaxDist + 1, numHeads)
		pushI8(MWN1TensorID.BlockAttnOutProjWeight, l, hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnOutProjBias, l, hidden)
		pushF32(MWN1TensorID.BlockLn2Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn2Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockFf0Weight, l, intermediate, hidden)
		pushF32(MWN1TensorID.BlockFf0Bias, l, intermediate)
		pushI8(MWN1TensorID.BlockFf3Weight, l, hidden, intermediate)
		pushF32(MWN1TensorID.BlockFf3Bias, l, hidden)
	}

	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)

	if (opts.includeProjection && opts.embeddingDim > 0) {
		pushI8(MWN1TensorID.EmbeddingProjWeight, 0, opts.embeddingDim, hidden)
		pushF32(MWN1TensorID.EmbeddingProjBias, 0, opts.embeddingDim)
	}

	return packMWN1(config, tensors)
}

function buildSyntheticParserWithCorruptionMWN1(opts: {
	seed: number
	corruptionClasses: number
	bottleneckDim: number
}): Uint8Array<ArrayBuffer> {
	const hidden = 16
	const numLayers = 1
	const numHeads = 2
	const intermediate = 32
	const maxSeqLen = 16
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [8, 8]
	const relPosMaxDist = 4
	const numLabels = 5

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | (opts.corruptionClasses > 0 ? MWN1Flag.CorruptionHead : 0),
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
		numLabels,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
		numCorruptionClasses: opts.corruptionClasses,
		corruptionBottleneckDim: opts.bottleneckDim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(opts.seed)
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
			bytes: typedArrayBytes(arr),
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

	for (let l = 0; l < numLayers; l++) {
		pushF32(MWN1TensorID.BlockLn1Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn1Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockAttnInProjWeight, l, 3 * hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnInProjBias, l, 3 * hidden)
		pushU8(MWN1TensorID.BlockAttnRelPosBias, l, 2 * relPosMaxDist + 1, numHeads)
		pushI8(MWN1TensorID.BlockAttnOutProjWeight, l, hidden, hidden)
		pushF32(MWN1TensorID.BlockAttnOutProjBias, l, hidden)
		pushF32(MWN1TensorID.BlockLn2Weight, l, hidden, 1)
		pushF32(MWN1TensorID.BlockLn2Bias, l, hidden, 0)
		pushI8(MWN1TensorID.BlockFf0Weight, l, intermediate, hidden)
		pushF32(MWN1TensorID.BlockFf0Bias, l, intermediate)
		pushI8(MWN1TensorID.BlockFf3Weight, l, hidden, intermediate)
		pushF32(MWN1TensorID.BlockFf3Bias, l, hidden)
	}

	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	pushI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	pushF32(MWN1TensorID.ClassifierBias, 0, numLabels)

	if (opts.corruptionClasses > 0) {
		if (opts.bottleneckDim > 0) {
			pushI8(MWN1TensorID.CorruptionBottleneckWeight, 0, opts.bottleneckDim, hidden)
			pushF32(MWN1TensorID.CorruptionBottleneckBias, 0, opts.bottleneckDim)
			pushI8(MWN1TensorID.CorruptionHeadWeight, 0, opts.corruptionClasses, opts.bottleneckDim)
		} else {
			pushI8(MWN1TensorID.CorruptionHeadWeight, 0, opts.corruptionClasses, hidden)
		}

		pushF32(MWN1TensorID.CorruptionHeadBias, 0, opts.corruptionClasses)
	}

	return packMWN1(config, tensors)
}
