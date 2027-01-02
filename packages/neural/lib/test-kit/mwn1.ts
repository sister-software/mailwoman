// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Synthetic MWN1 model builders for browser-, Worker-, and Node-safe unit and integration tests.
 */

import { mulberry32 } from "@mailwoman/core/math/random"

import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "#mwn1/format"

/**
 * Dimensions and PRNG parameters for {@link buildSyntheticSpanEmbedMWN1}.
 */
export interface SyntheticSpanEmbedMWN1Options {
	/**
	 * Output embedding dimension.
	 */
	readonly embeddingDim: number
	/**
	 * Deterministic mulberry32 seed.
	 *
	 * @defaultValue `42`
	 */
	readonly seed?: number
	/**
	 * Transformer hidden size.
	 *
	 * @defaultValue `16`
	 */
	readonly hiddenSize?: number
	/**
	 * Feed-forward intermediate width.
	 *
	 * @defaultValue `2 * hiddenSize`
	 */
	readonly intermediateSize?: number
	/**
	 * Input byte window length.
	 *
	 * @defaultValue `8`
	 */
	readonly byteWindow?: number
	/**
	 * Output channel count for each convolution kernel `[1, 3]`.
	 *
	 * @defaultValue `[hiddenSize / 2, hiddenSize / 2]`
	 */
	readonly convOutChannels?: readonly [number, number]
	/**
	 * Half-width of the symmetric signed int8 weight range (`[-half, half]`).
	 *
	 * @defaultValue `30`
	 */
	readonly i8HalfRange?: number
	/**
	 * Offset added to uniform `[0, 255]` bytes modulo `u8Mod` for byte embeddings.
	 *
	 * @defaultValue `96`
	 */
	readonly u8Offset?: number
	/**
	 * Span width of unsigned byte embeddings.
	 *
	 * @defaultValue `64`
	 */
	readonly u8Span?: number
}

/**
 * Packs a minimal valid single-layer span-embedding MWN1 model with deterministic pseudo-random weights.
 */
export function buildSyntheticSpanEmbedMWN1(options: SyntheticSpanEmbedMWN1Options): Uint8Array<ArrayBuffer> {
	const hidden = options.hiddenSize ?? 16
	const numLayers = 1
	const numHeads = 2
	const intermediate = options.intermediateSize ?? hidden * 2
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = options.byteWindow ?? 8
	const convKernels = [1, 3]
	const convOut: readonly [number, number] = options.convOutChannels ?? [hidden / 2, hidden / 2]
	const convTotal = convOut[0] + convOut[1]
	const relPosMaxDist = 4
	const i8HalfRange = options.i8HalfRange ?? 30
	const u8Offset = options.u8Offset ?? 96
	const u8Span = options.u8Span ?? 64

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
		byteConvOutChannels: [...convOut],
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
		embeddingDim: options.embeddingDim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(options.seed ?? 42)
	const nextByte = (): number => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0): void => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % (i8HalfRange * 2 + 1)) - i8HalfRange) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number): void => {
		const len = d0 * d1
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = u8Offset + (nextByte() % u8Span)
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

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, convTotal)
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
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, options.embeddingDim, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, options.embeddingDim)

	return packMWN1(config, tensors)
}
