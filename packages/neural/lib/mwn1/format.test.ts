// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	isMWN1Bytes,
	MWN1_HEADER_AND_CONFIG_BYTES,
	MWN1_TENSOR_ENTRY_BYTES,
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	quantizePerTensor,
	typedArrayBytes,
	type MWN1Config,
} from "#mwn1/format"

describe("MWN1 binary format", () => {
	test("packs header, directory, and 16-byte-aligned tensor payloads", () => {
		const config: MWN1Config = {
			flags: MWN1Flag.RelPosBias | MWN1Flag.SpanScorer,
			hiddenSize: 16,
			numLayers: 1,
			numHeads: 2,
			intermediateSize: 32,
			maxSeqLen: 16,
			byteVocabSize: 257,
			byteEmbedDim: 16,
			byteWindow: 8,
			bytePadID: 256,
			byteConvKernels: [1, 3],
			byteConvOutChannels: [8, 8],
			channelDims: [0, 0, 0, 0, 0, 0, 0],
			countryAmbiguousScale: 0.5,
			relPosMaxDist: 4,
			grammarLayer: 0,
			smearStartLayer: 1,
			numGrammarFamilies: 0,
			smearRank: 0,
			numAddressSystems: 0,
			numLocales: 0,
			numOutcomes: 0,
			numOutcomeHints: 0,
			numLabels: 3,
			spanDim: 8,
			maxSpan: 2,
			spanTypes: 2,
			layerNormEps: 1e-5,
		}

		const t0 = new Uint8Array([1, 2, 3, 4, 5])
		const t1 = Float32Array.of(0.5, -1.25)

		const bytes = packMWN1(config, [
			{
				id: MWN1TensorID.ByteEmbeddingsWeight,
				index: 0,
				dtype: MWN1DType.U8,
				scale: 0.01,
				zeroPoint: 120,
				dims: [5, 1, 0],
				bytes: t0,
			},
			{
				id: MWN1TensorID.ClassifierBias,
				index: 0,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [2, 0, 0],
				bytes: typedArrayBytes(t1),
			},
		])

		expect(isMWN1Bytes(bytes)).toBe(true)
		expect(isMWN1Bytes(new Uint8Array([0, 1, 2, 3]))).toBe(false)
		expect(bytes.byteLength % 16).toBe(0)

		const dv = new DataView(bytes.buffer)
		const headerBytes = dv.getUint32(12, true)
		expect(headerBytes).toBe(MWN1_HEADER_AND_CONFIG_BYTES + 2 * MWN1_TENSOR_ENTRY_BYTES)
		expect(headerBytes % 16).toBe(0)

		const off0 = Number(dv.getBigUint64(MWN1_HEADER_AND_CONFIG_BYTES + 32, true))
		const off1 = Number(dv.getBigUint64(MWN1_HEADER_AND_CONFIG_BYTES + MWN1_TENSOR_ENTRY_BYTES + 32, true))
		expect(off0 % 16).toBe(0)
		expect(off1 % 16).toBe(0)
		expect(off1 - off0).toBe(16)
		expect(Array.from(bytes.subarray(off0, off0 + 5))).toEqual([1, 2, 3, 4, 5])
		expect(dv.getFloat32(off1, true)).toBeCloseTo(0.5)
		expect(dv.getFloat32(off1 + 4, true)).toBeCloseTo(-1.25)
	})

	test("quantizePerTensor matches symmetric int8, asymmetric uint8, and zero-tensor rules", () => {
		const sym = quantizePerTensor(Float32Array.of(1.27, -0.635, 0.005, 0), "int8-symmetric")
		expect(sym.zeroPoint).toBe(0)
		expect(sym.scale).toBeCloseTo(2.54 / 254, 7)
		expect(sym.values[0]).toBe(127)
		expect(sym.values[3]).toBe(0)

		const asym = quantizePerTensor(Float32Array.of(-1, 3, 0.5), "uint8-asymmetric")
		expect(asym.scale).toBeCloseTo(4 / 255, 7)
		expect(asym.zeroPoint).toBe(64)
		expect(asym.values[0]).toBe(0)
		expect(asym.values[1]).toBe(255)

		const zero = quantizePerTensor(Float32Array.of(0, 0), "int8-symmetric")
		expect(zero.scale).toBe(1)
		expect(zero.zeroPoint).toBe(0)
	})
})
