// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { describe, expect, test } from "vitest"

import { segmentByteUnits } from "#input/byte-units"
import {
	attachCorruptionHeadToMWN1,
	attachIdentityHiddenProbe,
	CORRUPTION_CLASS_NAMES,
	CORRUPTION_ERROR_CLASS_NAMES,
	CORRUPTION_VALID_ATTRIBUTE_CLASS_NAMES,
	CorruptionClass,
	isCorruptionErrorClass,
	isCorruptionValidAttributeClass,
	readMWN1,
} from "#mwn1/corruption"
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
import { WebNeuralWASMRunner } from "#web/wasm-runner"

function buildSyntheticParserMWN1(opts: { hiddenSize: number; seed: number }): Uint8Array<ArrayBuffer> {
	const hidden = opts.hiddenSize
	const numLayers = 1
	const numHeads = 4
	const intermediate = hidden * 2
	const maxSeqLen = 16
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4
	const numLabels = 5
	const numLocales = 3

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.LocaleHead,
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
		numLocales,
		numOutcomes: 0,
		numOutcomeHints: 0,
		numLabels,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(opts.seed)
	const nextByte = (): number => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0): void => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number): void => {
		const len = d0 * d1
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = 100 + (nextByte() % 56)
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

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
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
	pushI8(MWN1TensorID.LocaleHeadWeight, 0, numLocales, hidden)
	pushF32(MWN1TensorID.LocaleHeadBias, 0, numLocales)
	pushI8(MWN1TensorID.LocaleFilmWeight, 0, 2 * hidden, hidden)
	pushF32(MWN1TensorID.LocaleFilmBias, 0, 2 * hidden)
	pushI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	pushF32(MWN1TensorID.ClassifierBias, 0, numLabels)

	return packMWN1(config, tensors)
}

function makeWeights(len: number, seed: number): Float32Array {
	const rand = mulberry32(seed)
	const out = new Float32Array(len)

	for (let i = 0; i < len; i++) {
		out[i] = (rand() - 0.5) * 0.4
	}

	return out
}

describe("frozen-backbone CORRUPTION head attachment and byte deltas", () => {
	test("defines 12 explicit classes separating valid attributes from actual errors", () => {
		expect(CORRUPTION_CLASS_NAMES).toEqual([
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
		])

		expect(CORRUPTION_CLASS_NAMES).toHaveLength(12)

		expect(CORRUPTION_VALID_ATTRIBUTE_CLASS_NAMES).toEqual([
			"clean",
			"valid_non_latin",
			"valid_exonym",
			"valid_abbreviation",
		])

		expect(CORRUPTION_ERROR_CLASS_NAMES).toHaveLength(8)

		expect(isCorruptionErrorClass(CorruptionClass.Clean)).toBe(false)
		expect(isCorruptionErrorClass(CorruptionClass.ValidNonLatin)).toBe(false)
		expect(isCorruptionErrorClass(CorruptionClass.ValidExonym)).toBe(false)
		expect(isCorruptionErrorClass(CorruptionClass.ValidAbbreviation)).toBe(false)
		expect(isCorruptionValidAttributeClass(CorruptionClass.Clean)).toBe(true)
		expect(isCorruptionValidAttributeClass(CorruptionClass.ValidNonLatin)).toBe(true)
		expect(isCorruptionValidAttributeClass(CorruptionClass.TypoEdit1)).toBe(false)
		expect(isCorruptionErrorClass("UNKNOWN_CLASS")).toBe(false)

		expect(isCorruptionErrorClass(CorruptionClass.TypoEdit1)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.Transposition)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.PhoneticOrOrthographic)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.OmittedSuffix)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.OmittedDirectional)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.WrongPostcode)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.AdjacentSuburb)).toBe(true)
		expect(isCorruptionErrorClass(CorruptionClass.MalformedOrAmbiguous)).toBe(true)
	})

	test("measures exact packed MWN1 byte delta on hidden_size=512 for 512x12 direct vs 512x64 bottleneck", () => {
		const base512 = buildSyntheticParserMWN1({ hiddenSize: 512, seed: 101 })
		const baseParsed = readMWN1(base512)

		const direct = attachCorruptionHeadToMWN1(base512, {
			numClasses: 12,
			bottleneckDim: 0,
			headWeight: makeWeights(512 * 12, 201),
			headBias: makeWeights(12, 202),
		})

		// Direct 512 x 12: 6,144 int8 weight bytes + 48 float32 bias bytes + 96 directory bytes = 6,288 bytes.
		expect(direct.weightBytes).toBe(6144)
		expect(direct.biasBytes).toBe(48)
		expect(direct.directoryBytes).toBe(96)
		expect(direct.alignmentPaddingBytes).toBe(0)
		expect(direct.byteDelta).toBe(6288)
		expect(direct.packedBytes - base512.byteLength).toBe(6288)

		const bottleneck = attachCorruptionHeadToMWN1(base512, {
			numClasses: 12,
			bottleneckDim: 64,
			bottleneckWeight: makeWeights(512 * 64, 301),
			bottleneckBias: makeWeights(64, 302),
			headWeight: makeWeights(64 * 12, 303),
			headBias: makeWeights(12, 304),
		})

		// Bottleneck 512 x 64 -> 64 x 12: 33,536 int8 weight bytes + 304 bias bytes + 192 directory bytes = 34,032 bytes.
		expect(bottleneck.weightBytes).toBe(32_768 + 768)
		expect(bottleneck.biasBytes).toBe(256 + 48)
		expect(bottleneck.directoryBytes).toBe(192)
		expect(bottleneck.alignmentPaddingBytes).toBe(0)
		expect(bottleneck.byteDelta).toBe(34_032)
		expect(bottleneck.packedBytes - base512.byteLength).toBe(34_032)

		// Every original parser tensor payload must remain bit-for-bit identical in both outputs.
		for (const candidate of [direct.bytes, bottleneck.bytes]) {
			const parsed = readMWN1(candidate)

			for (const orig of baseParsed.tensors) {
				const copy = parsed.tensors.find((t) => t.id === orig.id && t.index === orig.index)

				expect(copy).toBeDefined()
				expect(copy!.dtype).toBe(orig.dtype)
				expect(copy!.scale).toBe(orig.scale)
				expect(copy!.zeroPoint).toBe(orig.zeroPoint)
				expect(copy!.dims).toEqual(orig.dims)
				expect(Buffer.from(copy!.bytes).equals(Buffer.from(orig.bytes))).toBe(true)
			}
		}
	})

	test("preserves bit-for-bit identical parser logits after attaching direct and bottleneck heads in WASM", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const base = buildSyntheticParserMWN1({ hiddenSize: 64, seed: 404 })

		const direct = attachCorruptionHeadToMWN1(base, {
			numClasses: 12,
			bottleneckDim: 0,
			headWeight: makeWeights(64 * 12, 405),
			headBias: makeWeights(12, 406),
		})

		const bottleneck = attachCorruptionHeadToMWN1(base, {
			numClasses: 12,
			bottleneckDim: 16,
			bottleneckWeight: makeWeights(64 * 16, 407),
			bottleneckBias: makeWeights(16, 408),
			headWeight: makeWeights(16 * 12, 409),
			headBias: makeWeights(12, 410),
		})

		const units = segmentByteUnits("15860 NE One Microwsoft Way, Redmund WA")
		const baseRunner = await WebNeuralWASMRunner.fromBytes(base, { wasmBytes })
		const directRunner = await WebNeuralWASMRunner.fromBytes(direct.bytes, { wasmBytes })
		const bottleneckRunner = await WebNeuralWASMRunner.fromBytes(bottleneck.bytes, { wasmBytes })

		try {
			const baseOut = await baseRunner.inferByteStem(units, 8)
			const directOut = await directRunner.inferByteStem(units, 8)
			const bottleneckOut = await bottleneckRunner.inferByteStem(units, 8)

			expect(baseOut.corruptionLogits).toBeUndefined()
			expect(directOut.corruptionLogits).toHaveLength(units.length)
			expect(directOut.corruptionLogits![0]).toHaveLength(12)
			expect(bottleneckOut.corruptionLogits).toHaveLength(units.length)
			expect(bottleneckOut.corruptionLogits![0]).toHaveLength(12)

			// Parser BIO and locale logits must be bit-for-bit identical before and after head attachment.
			for (let t = 0; t < units.length; t++) {
				expect(Array.from(directOut.logits[t]!)).toEqual(Array.from(baseOut.logits[t]!))
				expect(Array.from(bottleneckOut.logits[t]!)).toEqual(Array.from(baseOut.logits[t]!))
			}

			expect(Array.from(directOut.localeLogits!)).toEqual(Array.from(baseOut.localeLogits!))
			expect(Array.from(bottleneckOut.localeLogits!)).toEqual(Array.from(baseOut.localeLogits!))
		} finally {
			await Promise.all([baseRunner.release(), directRunner.release(), bottleneckRunner.release()])
		}
	})

	test("attachIdentityHiddenProbe exposes exact frozen hidden states through WASM", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const base = buildSyntheticParserMWN1({ hiddenSize: 32, seed: 505 })
		const probe = attachIdentityHiddenProbe(base)
		const units = segmentByteUnits("123 Main St")

		const baseRunner = await WebNeuralWASMRunner.fromBytes(base, { wasmBytes })
		const probeRunner = await WebNeuralWASMRunner.fromBytes(probe, { wasmBytes })

		try {
			const baseOut = await baseRunner.inferByteStem(units, 8)
			const probeOut = await probeRunner.inferByteStem(units, 8)

			expect(probeOut.corruptionLogits).toHaveLength(units.length)
			expect(probeOut.corruptionLogits![0]).toHaveLength(32)

			for (let t = 0; t < units.length; t++) {
				expect(Array.from(probeOut.logits[t]!)).toEqual(Array.from(baseOut.logits[t]!))
				const normSq = probeOut.corruptionLogits![t]!.reduce((acc, v) => acc + v * v, 0)
				expect(normSq).toBeGreaterThan(0)
			}
		} finally {
			await Promise.all([baseRunner.release(), probeRunner.release()])
		}
	})
})
