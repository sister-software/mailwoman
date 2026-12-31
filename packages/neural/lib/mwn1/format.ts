// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Flat, 16-byte-aligned binary weight container (`MWN1`) shared by the pack converter,
 *   synthetic test model builders, and `@mailwoman/neural/web/wasm-runner`.
 *
 *   Mirrors `packages/neural/crates/neural-infer/src/format.rs` byte for byte.
 *   Browser-safe: imports no `node:` modules.
 */

/**
 * Four-byte magic prefix identifying a Mailwoman neural weight container (`MWN1`).
 */
export const MWN1_MAGIC = "MWN1"

/**
 * Container binary format version implemented by both TypeScript and `neural-infer`.
 */
export const MWN1_VERSION = 1

/**
 * Byte length of the fixed 16-byte-aligned header plus model config block.
 */
export const MWN1_HEADER_AND_CONFIG_BYTES = 224

/**
 * Byte length of one 16-byte-aligned tensor directory entry.
 */
export const MWN1_TENSOR_ENTRY_BYTES = 48

/**
 * Maximum parallel byte-stem convolutions representable in the fixed header.
 */
export const MWN1_MAX_BYTE_CONVS = 8

/**
 * Number of soft-feed channels in `mtf_channels::encoder::CHANNEL_NAMES` order.
 */
export const MWN1_NUM_CHANNELS = 7

/**
 * Ordered soft-feed channel names matching `mtf_channels::encoder::CHANNEL_NAMES`.
 */
export const MWN1_CHANNEL_NAMES = [
	"anchor",
	"gazetteer",
	"country",
	"street_type",
	"locality_surface",
	"code_unit",
	"route",
] as const

/**
 * Feature bitflags stored in the `MWN1` header `flags` word.
 */
export const MWN1Flag = {
	RelPosBias: 1 << 0,
	GrammarSmear: 1 << 1,
	LocaleHead: 1 << 2,
	AddressSystemHead: 1 << 3,
	OutcomeHead: 1 << 4,
	OutcomeAttnPool: 1 << 5,
	LocaleHint: 1 << 6,
	OutcomeHint: 1 << 7,
	SpanScorer: 1 << 8,
	EmbeddingHead: 1 << 9,
	EmbeddingL2Norm: 1 << 10,
	CorruptionHead: 1 << 11,
	CaseEmbeddings: 1 << 12,
	BoundaryEmbeddings: 1 << 13,
	EnvironmentHead: 1 << 14,
} as const

/**
 * Element storage types stored in `MWN1` tensor directory entries.
 */
export const MWN1DType = {
	F32: 0,
	I8: 1,
	U8: 2,
	I32: 3,
} as const

export type MWN1DTypeValue = (typeof MWN1DType)[keyof typeof MWN1DType]

/**
 * Stable numeric tensor identifiers stored in the `MWN1` tensor directory.
 */
export const MWN1TensorID = {
	ByteEmbeddingsWeight: 1,
	ByteConvWeight: 2,
	ByteConvBias: 3,
	ByteProjWeight: 4,
	ByteProjBias: 5,
	ChannelProjWeight: 6,
	ChannelProjBias: 7,
	ChannelCue: 8,
	InputLnWeight: 9,
	InputLnBias: 10,
	LocaleHintEmbedding: 11,
	OutcomeHintEmbedding: 12,
	CaseEmbeddingsWeight: 13,
	BoundaryEmbeddingsWeight: 14,

	BlockLn1Weight: 20,
	BlockLn1Bias: 21,
	BlockAttnInProjWeight: 22,
	BlockAttnInProjBias: 23,
	BlockAttnRelPosBias: 24,
	BlockAttnOutProjWeight: 25,
	BlockAttnOutProjBias: 26,
	BlockLn2Weight: 27,
	BlockLn2Bias: 28,
	BlockFf0Weight: 29,
	BlockFf0Bias: 30,
	BlockFf3Weight: 31,
	BlockFf3Bias: 32,

	GrammarHeadWeight: 40,
	GrammarHeadBias: 41,
	GrammarHintPrior: 42,
	SystemToGrammarFamily: 43,
	SmearFilmWeight: 44,
	SmearFilmBias: 45,
	SmearLoraDown: 46,
	SmearLoraUp: 47,

	FinalLnWeight: 50,
	FinalLnBias: 51,
	AddressSystemHeadWeight: 52,
	AddressSystemHeadBias: 53,
	OutcomeAttnQueryWeight: 54,
	OutcomeAttnQueryBias: 55,
	OutcomeHeadWeight: 56,
	OutcomeHeadBias: 57,
	LocaleHeadWeight: 58,
	LocaleHeadBias: 59,
	LocaleFilmWeight: 60,
	LocaleFilmBias: 61,
	ClassifierWeight: 62,
	ClassifierBias: 63,
	SpanStartProjWeight: 64,
	SpanStartProjBias: 65,
	SpanEndProjWeight: 66,
	SpanEndProjBias: 67,
	SpanTypeOutWeight: 68,
	SpanTypeOutBias: 69,
	EmbeddingProjWeight: 70,
	EmbeddingProjBias: 71,
	CorruptionBottleneckWeight: 72,
	CorruptionBottleneckBias: 73,
	CorruptionHeadWeight: 74,
	CorruptionHeadBias: 75,
	EnvironmentHeadWeight: 76,
	EnvironmentHeadBias: 77,
} as const

export type MWN1TensorIDValue = (typeof MWN1TensorID)[keyof typeof MWN1TensorID]

/**
 * Model dimensions stored in an `MWN1` header.
 */
export interface MWN1Config {
	flags: number
	hiddenSize: number
	numLayers: number
	numHeads: number
	intermediateSize: number
	maxSeqLen: number
	byteVocabSize: number
	byteEmbedDim: number
	byteWindow: number
	bytePadID: number
	byteConvKernels: readonly number[]
	byteConvOutChannels: readonly number[]
	channelDims: readonly [number, number, number, number, number, number, number]
	countryAmbiguousScale: number
	relPosMaxDist: number
	grammarLayer: number
	smearStartLayer: number
	numGrammarFamilies: number
	smearRank: number
	numAddressSystems: number
	numLocales: number
	numOutcomes: number
	numOutcomeHints: number
	numLabels: number
	spanDim: number
	maxSpan: number
	spanTypes: number
	layerNormEps: number
	embeddingDim?: number
	numCorruptionClasses?: number
	corruptionBottleneckDim?: number
}

/**
 * One tensor entry to pack into an `MWN1` container.
 */
export interface MWN1TensorPayload {
	id: MWN1TensorIDValue
	index: number
	dtype: MWN1DTypeValue
	scale: number
	zeroPoint: number
	dims: readonly [number, number, number]
	bytes: Uint8Array
}

function align16(n: number): number {
	return (n + 15) & ~15
}

/**
 * Packs a model config and its validated tensor payloads into one 16-byte-aligned `MWN1` binary.
 */
export function packMWN1(config: MWN1Config, tensors: readonly MWN1TensorPayload[]): Uint8Array<ArrayBuffer> {
	if (!config.byteConvKernels.length || config.byteConvKernels.length > MWN1_MAX_BYTE_CONVS) {
		throw new RangeError(`byteConvKernels length ${config.byteConvKernels.length} outside 1..${MWN1_MAX_BYTE_CONVS}`)
	}

	if (config.byteConvKernels.length !== config.byteConvOutChannels.length) {
		throw new RangeError("byteConvKernels and byteConvOutChannels must have equal length")
	}

	const headerBytes = align16(MWN1_HEADER_AND_CONFIG_BYTES + tensors.length * MWN1_TENSOR_ENTRY_BYTES)
	let cursor = headerBytes
	const offsets: number[] = []

	for (const tensor of tensors) {
		offsets.push(cursor)
		cursor = align16(cursor + tensor.bytes.byteLength)
	}

	const out = new Uint8Array(new ArrayBuffer(cursor))
	const view = new DataView(out.buffer)

	// Magic + header fields.
	out[0] = MWN1_MAGIC.charCodeAt(0)
	out[1] = MWN1_MAGIC.charCodeAt(1)
	out[2] = MWN1_MAGIC.charCodeAt(2)
	out[3] = MWN1_MAGIC.charCodeAt(3)
	view.setUint32(4, MWN1_VERSION, true)
	view.setUint32(8, config.flags >>> 0, true)
	view.setUint32(12, headerBytes, true)

	const setU32 = (wordIndex: number, value: number): void => {
		view.setUint32(16 + wordIndex * 4, value >>> 0, true)
	}

	const setF32 = (wordIndex: number, value: number): void => {
		view.setFloat32(16 + wordIndex * 4, value, true)
	}

	setU32(0, config.hiddenSize)
	setU32(1, config.numLayers)
	setU32(2, config.numHeads)
	setU32(3, config.intermediateSize)
	setU32(4, config.maxSeqLen)
	setU32(5, config.byteVocabSize)
	setU32(6, config.byteEmbedDim)
	setU32(7, config.byteWindow)
	setU32(8, config.bytePadID)
	setU32(9, config.byteConvKernels.length)

	for (let i = 0; i < MWN1_MAX_BYTE_CONVS; i++) {
		setU32(10 + i, config.byteConvKernels[i] ?? 0)
		setU32(18 + i, config.byteConvOutChannels[i] ?? 0)
	}

	for (let i = 0; i < MWN1_NUM_CHANNELS; i++) {
		setU32(26 + i, config.channelDims[i] ?? 0)
	}

	setF32(33, config.countryAmbiguousScale)
	setU32(34, config.relPosMaxDist)
	setU32(35, config.grammarLayer)
	setU32(36, config.smearStartLayer)
	setU32(37, config.numGrammarFamilies)
	setU32(38, config.smearRank)
	setU32(39, config.numAddressSystems)
	setU32(40, config.numLocales)
	setU32(41, config.numOutcomes)
	setU32(42, config.numOutcomeHints)
	setU32(43, config.numLabels)
	setU32(44, config.spanDim)
	setU32(45, config.maxSpan)
	setU32(46, config.spanTypes)
	setF32(47, config.layerNormEps)
	setU32(48, tensors.length)
	setU32(49, config.embeddingDim ?? 0)
	setU32(50, config.numCorruptionClasses ?? 0)
	setU32(51, config.corruptionBottleneckDim ?? 0)

	for (let i = 0; i < tensors.length; i++) {
		const tensor = tensors[i]!
		const offset = offsets[i]!
		const base = MWN1_HEADER_AND_CONFIG_BYTES + i * MWN1_TENSOR_ENTRY_BYTES

		view.setUint32(base + 0, tensor.id, true)
		view.setUint32(base + 4, tensor.index, true)
		view.setUint32(base + 8, tensor.dtype, true)
		view.setFloat32(base + 12, tensor.scale, true)
		view.setInt32(base + 16, tensor.zeroPoint, true)
		view.setUint32(base + 20, tensor.dims[0], true)
		view.setUint32(base + 24, tensor.dims[1], true)
		view.setUint32(base + 28, tensor.dims[2], true)
		view.setBigUint64(base + 32, BigInt(offset), true)
		view.setBigUint64(base + 40, BigInt(tensor.bytes.byteLength), true)

		out.set(tensor.bytes, offset)
	}

	return out
}

/**
 * Byte length of the `MWN1` magic header prefix.
 */
const MAGIC_BYTE_LEN = MWN1_MAGIC.length

/**
 * Smallest normal positive IEEE 754 float32, matching `f32::MIN_POSITIVE`.
 */
const F32_MIN_POSITIVE = 2 ** -126

/**
 * Returns `true` when `bytes` starts with the `MWN1` magic header.
 */
export function isMWN1Bytes(bytes: Uint8Array): boolean {
	return (
		bytes.byteLength >= MAGIC_BYTE_LEN &&
		bytes[0] === MWN1_MAGIC.charCodeAt(0) &&
		bytes[1] === MWN1_MAGIC.charCodeAt(1) &&
		bytes[2] === MWN1_MAGIC.charCodeAt(2) &&
		bytes[3] === MWN1_MAGIC.charCodeAt(3)
	)
}

/**
 * Quantizes a float32 array using ONNX Runtime's symmetric int8 (`[-127, 127]`, `zp = 0`)
 * or asymmetric uint8 (`[0, 255]`) per-tensor scheme, matching `trainer-export/src/quantize.rs`.
 */
export function quantizePerTensor(
	data: Float32Array,
	scheme: "int8-symmetric" | "uint8-asymmetric"
): { values: Uint8Array; scale: number; zeroPoint: number } {
	let rmin = Number.POSITIVE_INFINITY
	let rmax = Number.NEGATIVE_INFINITY

	for (const v of data) {
		if (v < rmin) {
			rmin = v
		}

		if (v > rmax) {
			rmax = v
		}
	}

	if (!data.length) {
		return { values: new Uint8Array(0), scale: 1, zeroPoint: 0 }
	}

	rmin = Math.min(rmin, 0)
	rmax = Math.max(rmax, 0)

	const symmetric = scheme === "int8-symmetric"

	if (symmetric) {
		const absmax = Math.max(Math.abs(rmin), Math.abs(rmax))
		rmin = -absmax
		rmax = absmax
	}

	const qmin = symmetric ? -127 : 0
	const qmax = symmetric ? 127 : 255
	const dr = Math.fround(rmax - rmin)
	const scale64 = dr / (qmax - qmin)

	let scale = 1
	let zeroPoint = 0

	if (scale64 >= F32_MIN_POSITIVE) {
		scale = Math.fround(scale64)
		zeroPoint = symmetric ? 0 : roundTiesEven(qmin - rmin / scale64)
	}

	const values = new Uint8Array(data.length)
	const low = symmetric ? -128 : 0
	const high = symmetric ? 127 : 255

	for (let i = 0; i < data.length; i++) {
		const raw = roundTiesEven(Math.fround(data[i]! / scale)) + zeroPoint
		const clamped = Math.max(low, Math.min(high, raw))

		values[i] = symmetric ? clamped & 0xff : clamped
	}

	return { values, scale, zeroPoint }
}

function roundTiesEven(x: number): number {
	const fl = Math.floor(x)
	const diff = x - fl

	if (diff > 0.5) return fl + 1

	if (diff < 0.5) return fl

	return fl % 2 === 0 ? fl : fl + 1
}

/**
 * Helper converting a `Float32Array` or `Int32Array` to a little-endian `Uint8Array` view.
 */
export function typedArrayBytes(arr: Float32Array | Int32Array | Int8Array | Uint8Array): Uint8Array {
	return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
}

/**
 * Metadata fields needed to derive graph input names and output widths from a loaded `MWN1` header.
 */
export interface MWN1HeaderSummary {
	readonly flags: number
	readonly numLabels: number
	readonly numLocales: number
	readonly numAddressSystems: number
	readonly numOutcomes: number
	readonly numGrammarFamilies: number
	readonly spanTypes: number
	readonly embeddingDim?: number
	readonly numCorruptionClasses?: number
	readonly environmentDim?: number
	readonly channelDims: readonly number[]
}

/**
 * Derives the declared graph input names from an `MWN1` header's flags and channel widths.
 */
export function buildMWN1InputNames(flags: number, channelDims: readonly number[]): readonly string[] {
	const names: string[] = ["byte_ids", "attention_mask"]

	if ((flags & MWN1Flag.CaseEmbeddings) !== 0) {
		names.push("case_ids")
	}

	if ((flags & MWN1Flag.BoundaryEmbeddings) !== 0) {
		names.push("boundary_ids")
	}

	for (let i = 0; i < MWN1_CHANNEL_NAMES.length; i++) {
		if ((channelDims[i] ?? 0) > 0) {
			const prefix = MWN1_CHANNEL_NAMES[i]!
			names.push(`${prefix}_features`, `${prefix}_confidence`)
		}
	}

	if ((flags & MWN1Flag.LocaleHint) !== 0) {
		names.push("locale_hint")
	}

	if ((flags & MWN1Flag.OutcomeHint) !== 0) {
		names.push("outcome_hint")
	}

	return Object.freeze(names)
}

/**
 * Returns the trailing dimension of an output tensor for a loaded `MWN1` header,
 * or `null` when that head isn't present.
 */
export function mwn1OutputWidth(summary: MWN1HeaderSummary, name: string): number | null {
	switch (name) {
		case "logits":
			return summary.numLabels > 0 ? summary.numLabels : null
		case "locale_logits":
			return (summary.flags & MWN1Flag.LocaleHead) !== 0 && summary.numLocales > 0 ? summary.numLocales : null
		case "address_system_logits":
			return (summary.flags & MWN1Flag.AddressSystemHead) !== 0 && summary.numAddressSystems > 0
				? summary.numAddressSystems
				: null
		case "outcome_logits":
			return (summary.flags & MWN1Flag.OutcomeHead) !== 0 && summary.numOutcomes > 0 ? summary.numOutcomes : null
		case "grammar_logits":
			return (summary.flags & MWN1Flag.GrammarSmear) !== 0 && summary.numGrammarFamilies > 0
				? summary.numGrammarFamilies
				: null
		case "span_scores":
			return (summary.flags & MWN1Flag.SpanScorer) !== 0 && summary.spanTypes > 0 ? summary.spanTypes : null
		case "embedding":
			return (summary.embeddingDim ?? 0) > 0 ? summary.embeddingDim! : null
		case "corruption_logits":
			return (summary.flags & MWN1Flag.CorruptionHead) !== 0 && (summary.numCorruptionClasses ?? 0) > 0
				? summary.numCorruptionClasses!
				: null
		case "environment_preds":
			return (summary.flags & MWN1Flag.EnvironmentHead) !== 0 && (summary.environmentDim ?? 0) > 0
				? summary.environmentDim!
				: null
		default:
			return null
	}
}

/**
 * Returns the trailing dimension of a declared input tensor for a loaded `MWN1` header,
 * or `null` when the model doesn't declare that input.
 */
export function mwn1InputWidth(channelDims: readonly number[], byteWindow: number, name: string): number | null {
	if (name === "byte_ids") {
		return byteWindow > 0 ? byteWindow : null
	}

	if (!name.endsWith("_features")) return null

	const prefix = name.slice(0, -"_features".length)
	const idx = (MWN1_CHANNEL_NAMES as readonly string[]).indexOf(prefix)

	if (idx === -1) return null

	const dim = channelDims[idx] ?? 0

	return dim > 0 ? dim : null
}
