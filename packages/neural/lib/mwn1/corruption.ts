// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Frozen-backbone `CORRUPTION` head schema, `MWN1` reader, and byte-preserving head attachment.
 *
 * Separates valid attributes (`clean`, `valid_non_latin`, `valid_exonym`, `valid_abbreviation`)
 * from actual error classes so valid cross-script names are never flagged as corrupt.
 * Attaches a trained head to an existing `model.mwn1` without mutating any parser weight byte.
 *
 * Browser-safe: imports no `node:` modules.
 */

import {
	MWN1_HEADER_AND_CONFIG_BYTES,
	MWN1_MAGIC,
	MWN1_MAX_BYTE_CONVS,
	MWN1_NUM_CHANNELS,
	MWN1_TENSOR_ENTRY_BYTES,
	MWN1_VERSION,
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	quantizePerTensor,
	typedArrayBytes,
	type MWN1Config,
	type MWN1DTypeValue,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "#mwn1/format"

/**
 * The 12 explicit token-level `CORRUPTION` head classes.
 *
 * Indices 0–3 identify valid attributes.
 * Indices 4–11 identify concrete error classes.
 *
 * @public
 */
export const CorruptionClass = {
	Clean: "clean",
	ValidNonLatin: "valid_non_latin",
	ValidExonym: "valid_exonym",
	ValidAbbreviation: "valid_abbreviation",
	TypoEdit1: "typo_edit1",
	Transposition: "transposition",
	PhoneticOrOrthographic: "phonetic_or_orthographic",
	OmittedSuffix: "omitted_suffix",
	OmittedDirectional: "omitted_directional",
	WrongPostcode: "wrong_postcode",
	AdjacentSuburb: "adjacent_suburb",
	MalformedOrAmbiguous: "malformed_or_ambiguous",
} as const

/**
 * Union of the 12 `CORRUPTION` head class labels.
 *
 * @public
 */
export type CorruptionClass = (typeof CorruptionClass)[keyof typeof CorruptionClass]

/**
 * Ordered list of all 12 `CORRUPTION` head labels matching output logit indices `0..11`.
 *
 * @public
 */
export const CORRUPTION_CLASS_NAMES = [
	CorruptionClass.Clean,
	CorruptionClass.ValidNonLatin,
	CorruptionClass.ValidExonym,
	CorruptionClass.ValidAbbreviation,
	CorruptionClass.TypoEdit1,
	CorruptionClass.Transposition,
	CorruptionClass.PhoneticOrOrthographic,
	CorruptionClass.OmittedSuffix,
	CorruptionClass.OmittedDirectional,
	CorruptionClass.WrongPostcode,
	CorruptionClass.AdjacentSuburb,
	CorruptionClass.MalformedOrAmbiguous,
] as const satisfies readonly CorruptionClass[]

/**
 * Ordered list of the four valid non-error attribute classes (indices `0..3`).
 *
 * @public
 */
export const CORRUPTION_VALID_ATTRIBUTE_CLASS_NAMES = [
	CorruptionClass.Clean,
	CorruptionClass.ValidNonLatin,
	CorruptionClass.ValidExonym,
	CorruptionClass.ValidAbbreviation,
] as const satisfies readonly CorruptionClass[]

/**
 * Ordered list of the eight concrete corruption error classes (indices `4..11`).
 *
 * @public
 */
export const CORRUPTION_ERROR_CLASS_NAMES = [
	CorruptionClass.TypoEdit1,
	CorruptionClass.Transposition,
	CorruptionClass.PhoneticOrOrthographic,
	CorruptionClass.OmittedSuffix,
	CorruptionClass.OmittedDirectional,
	CorruptionClass.WrongPostcode,
	CorruptionClass.AdjacentSuburb,
	CorruptionClass.MalformedOrAmbiguous,
] as const satisfies readonly CorruptionClass[]

/**
 * Valid non-error attribute classes.
 * A token in these classes is never treated as corrupt.
 *
 * @public
 */
export const VALID_ATTRIBUTE_CORRUPTION_CLASSES: ReadonlySet<CorruptionClass> = new Set(
	CORRUPTION_VALID_ATTRIBUTE_CLASS_NAMES
)

/**
 * Concrete corruption error classes (indices 4–11).
 *
 * @public
 */
export const ERROR_CORRUPTION_CLASSES: ReadonlySet<CorruptionClass> = new Set(CORRUPTION_ERROR_CLASS_NAMES)

/**
 * Lookup map from {@linkcode CorruptionClass} name to its logit index `0..11`.
 *
 * @public
 */
export const CORRUPTION_CLASS_INDEX: Readonly<Record<CorruptionClass, number>> = {
	clean: 0,
	valid_non_latin: 1,
	valid_exonym: 2,
	valid_abbreviation: 3,
	typo_edit1: 4,
	transposition: 5,
	phonetic_or_orthographic: 6,
	omitted_suffix: 7,
	omitted_directional: 8,
	wrong_postcode: 9,
	adjacent_suburb: 10,
	malformed_or_ambiguous: 11,
}

/**
 * Returns `true` only for actual corruption error classes and `false` for valid attributes
 * (`clean`, `valid_non_latin`, `valid_exonym`, `valid_abbreviation`).
 *
 * @public
 */
export function isCorruptionErrorClass(label: string): boolean {
	return ERROR_CORRUPTION_CLASSES.has(label as CorruptionClass)
}

/**
 * Returns `true` only for valid non-error attribute classes
 * (`clean`, `valid_non_latin`, `valid_exonym`, `valid_abbreviation`).
 *
 * @public
 */
export function isCorruptionValidAttributeClass(label: string): boolean {
	return VALID_ATTRIBUTE_CORRUPTION_CLASSES.has(label as CorruptionClass)
}

/**
 * Parsed `MWN1` container header and zero-copy raw tensor payload views.
 *
 * @public
 */
export interface ParsedMWN1Container {
	readonly config: MWN1Config
	readonly headerBytes: number
	readonly tensors: readonly MWN1TensorPayload[]
}

/**
 * Parses an `MWN1` container into its config and raw tensor payload views without copying weights.
 *
 * @public
 */
export function readMWN1(bytes: Uint8Array): ParsedMWN1Container {
	if (bytes.byteLength < MWN1_HEADER_AND_CONFIG_BYTES) {
		throw new Error(
			`MWN1 buffer is ${bytes.byteLength} bytes; header requires at least ${MWN1_HEADER_AND_CONFIG_BYTES}`
		)
	}

	if (
		bytes[0] !== MWN1_MAGIC.charCodeAt(0) ||
		bytes[1] !== MWN1_MAGIC.charCodeAt(1) ||
		bytes[2] !== MWN1_MAGIC.charCodeAt(2) ||
		bytes[3] !== MWN1_MAGIC.charCodeAt(3)
	) {
		throw new Error("invalid MWN1 magic header")
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const version = view.getUint32(4, true)

	if (version !== MWN1_VERSION) {
		throw new Error(`unsupported MWN1 version ${version}; expected ${MWN1_VERSION}`)
	}

	const flags = view.getUint32(8, true)
	const headerBytes = view.getUint32(12, true)

	if (headerBytes < MWN1_HEADER_AND_CONFIG_BYTES || headerBytes > bytes.byteLength || headerBytes % 16 !== 0) {
		throw new Error(`invalid MWN1 headerBytes ${headerBytes}`)
	}

	const u32 = (wordIndex: number) => view.getUint32(16 + wordIndex * 4, true)
	const f32 = (wordIndex: number) => view.getFloat32(16 + wordIndex * 4, true)

	const numByteConvs = u32(9)

	if (numByteConvs < 1 || numByteConvs > MWN1_MAX_BYTE_CONVS) {
		throw new Error(`numByteConvs ${numByteConvs} outside 1..${MWN1_MAX_BYTE_CONVS}`)
	}

	const byteConvKernels: number[] = []
	const byteConvOutChannels: number[] = []

	for (let i = 0; i < numByteConvs; i++) {
		byteConvKernels.push(u32(10 + i))
		byteConvOutChannels.push(u32(18 + i))
	}

	const channelDims: number[] = []

	for (let i = 0; i < MWN1_NUM_CHANNELS; i++) {
		channelDims.push(u32(26 + i))
	}

	const tensorCount = u32(48)
	const dirEnd = MWN1_HEADER_AND_CONFIG_BYTES + tensorCount * MWN1_TENSOR_ENTRY_BYTES

	if (dirEnd > headerBytes) {
		throw new Error(`tensor directory (${dirEnd} bytes) exceeds headerBytes (${headerBytes})`)
	}

	const config: MWN1Config = {
		flags,
		hiddenSize: u32(0),
		numLayers: u32(1),
		numHeads: u32(2),
		intermediateSize: u32(3),
		maxSeqLen: u32(4),
		byteVocabSize: u32(5),
		byteEmbedDim: u32(6),
		byteWindow: u32(7),
		bytePadID: u32(8),
		byteConvKernels,
		byteConvOutChannels,
		channelDims: channelDims as [number, number, number, number, number, number, number],
		countryAmbiguousScale: f32(33),
		relPosMaxDist: u32(34),
		grammarLayer: u32(35),
		smearStartLayer: u32(36),
		numGrammarFamilies: u32(37),
		smearRank: u32(38),
		numAddressSystems: u32(39),
		numLocales: u32(40),
		numOutcomes: u32(41),
		numOutcomeHints: u32(42),
		numLabels: u32(43),
		spanDim: u32(44),
		maxSpan: u32(45),
		spanTypes: u32(46),
		layerNormEps: f32(47),
		embeddingDim: u32(49),
		numCorruptionClasses: u32(50),
		corruptionBottleneckDim: u32(51),
	}

	const tensors: MWN1TensorPayload[] = []

	for (let i = 0; i < tensorCount; i++) {
		const base = MWN1_HEADER_AND_CONFIG_BYTES + i * MWN1_TENSOR_ENTRY_BYTES
		const id = view.getUint32(base + 0, true) as MWN1TensorIDValue
		const index = view.getUint32(base + 4, true)
		const dtype = view.getUint32(base + 8, true) as MWN1DTypeValue
		const scale = view.getFloat32(base + 12, true)
		const zeroPoint = view.getInt32(base + 16, true)
		const dim0 = view.getUint32(base + 20, true)
		const dim1 = view.getUint32(base + 24, true)
		const dim2 = view.getUint32(base + 28, true)
		const offset = Number(view.getBigUint64(base + 32, true))
		const byteLen = Number(view.getBigUint64(base + 40, true))

		if (offset < headerBytes || offset + byteLen > bytes.byteLength) {
			throw new Error(`tensor id=${id} index=${index} range ${offset}..${offset + byteLen} out of bounds`)
		}

		tensors.push({
			id,
			index,
			dtype,
			scale,
			zeroPoint,
			dims: [dim0, dim1, dim2],
			bytes: bytes.subarray(offset, offset + byteLen),
		})
	}

	return { config, headerBytes, tensors }
}

/**
 * Trained float32 weights for a direct or 2-layer GELU bottleneck frozen-backbone `CORRUPTION` head.
 *
 * @public
 */
export interface CorruptionHeadWeights {
	readonly numClasses: number
	readonly bottleneckDim: number
	/**
	 * Row-major `[bottleneckDim, hiddenSize]` float32 weights when `bottleneckDim > 0`.
	 */
	readonly bottleneckWeight?: Float32Array
	/**
	 * Length `bottleneckDim` float32 bias when `bottleneckDim > 0`.
	 */
	readonly bottleneckBias?: Float32Array
	/**
	 * Row-major `[numClasses, bottleneckDim > 0 ? bottleneckDim : hiddenSize]` float32 weights.
	 */
	readonly headWeight: Float32Array
	/**
	 * Length `numClasses` float32 bias.
	 */
	readonly headBias: Float32Array
	/**
	 * When `true`, replaces an existing `CORRUPTION` head on the base container instead of throwing.
	 */
	readonly replaceExisting?: boolean
}

/**
 * Packed `MWN1` buffer and exact byte-delta breakdown after attaching a frozen-backbone `CORRUPTION` head.
 *
 * @public
 */
export interface AttachedCorruptionHeadResult {
	readonly bytes: Uint8Array<ArrayBuffer>
	readonly baseBytes: number
	readonly packedBytes: number
	readonly byteDelta: number
	readonly weightBytes: number
	readonly biasBytes: number
	readonly directoryBytes: number
	readonly alignmentPaddingBytes: number
	readonly numClasses: number
	readonly bottleneckDim: number
}

const CORRUPTION_TENSOR_IDS: ReadonlySet<number> = new Set([
	MWN1TensorID.CorruptionBottleneckWeight,
	MWN1TensorID.CorruptionBottleneckBias,
	MWN1TensorID.CorruptionHeadWeight,
	MWN1TensorID.CorruptionHeadBias,
])

/**
 * Attaches a trained frozen-backbone `CORRUPTION` head onto an existing `model.mwn1`.
 *
 * Preserves every existing parser tensor payload byte-for-byte.
 *
 * @public
 */
export function attachCorruptionHeadToMWN1(
	baseMWN1Bytes: Uint8Array,
	head: CorruptionHeadWeights
): AttachedCorruptionHeadResult {
	const parsed = readMWN1(baseMWN1Bytes)
	const hidden = parsed.config.hiddenSize

	if (!Number.isInteger(head.numClasses) || head.numClasses < 1) {
		throw new RangeError(`numClasses must be a positive integer; received ${head.numClasses}`)
	}

	if (!Number.isInteger(head.bottleneckDim) || head.bottleneckDim < 0) {
		throw new RangeError(`bottleneckDim must be a non-negative integer; received ${head.bottleneckDim}`)
	}

	const hasExisting = (parsed.config.flags & MWN1Flag.CorruptionHead) !== 0

	if (hasExisting && !head.replaceExisting) {
		throw new Error("base MWN1 already carries CORRUPTION_HEAD; pass replaceExisting: true to overwrite")
	}

	const preservedTensors = hasExisting
		? parsed.tensors.filter((tensor) => !CORRUPTION_TENSOR_IDS.has(tensor.id))
		: [...parsed.tensors]

	const addedTensors: MWN1TensorPayload[] = []
	let weightBytes: number
	let biasBytes: number

	if (head.bottleneckDim > 0) {
		const bDim = head.bottleneckDim
		const expectedBW = bDim * hidden

		if (!head.bottleneckWeight || head.bottleneckWeight.length !== expectedBW) {
			throw new RangeError(
				`bottleneckWeight length ${head.bottleneckWeight?.length ?? 0} != ${expectedBW} (${bDim} x ${hidden})`
			)
		}

		if (!head.bottleneckBias || head.bottleneckBias.length !== bDim) {
			throw new RangeError(`bottleneckBias length ${head.bottleneckBias?.length ?? 0} != ${bDim}`)
		}

		const expectedHW = head.numClasses * bDim

		if (head.headWeight.length !== expectedHW) {
			throw new RangeError(
				`headWeight length ${head.headWeight.length} != ${expectedHW} (${head.numClasses} x ${bDim})`
			)
		}

		if (head.headBias.length !== head.numClasses) {
			throw new RangeError(`headBias length ${head.headBias.length} != ${head.numClasses}`)
		}

		const bq = quantizePerTensor(head.bottleneckWeight, "int8-symmetric")
		const hq = quantizePerTensor(head.headWeight, "int8-symmetric")
		const bBiasBytes = typedArrayBytes(head.bottleneckBias)
		const hBiasBytes = typedArrayBytes(head.headBias)

		addedTensors.push(
			{
				id: MWN1TensorID.CorruptionBottleneckWeight,
				index: 0,
				dtype: MWN1DType.I8,
				scale: bq.scale,
				zeroPoint: bq.zeroPoint,
				dims: [bDim, hidden, 0],
				bytes: bq.values,
			},
			{
				id: MWN1TensorID.CorruptionBottleneckBias,
				index: 0,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [bDim, 0, 0],
				bytes: bBiasBytes,
			},
			{
				id: MWN1TensorID.CorruptionHeadWeight,
				index: 0,
				dtype: MWN1DType.I8,
				scale: hq.scale,
				zeroPoint: hq.zeroPoint,
				dims: [head.numClasses, bDim, 0],
				bytes: hq.values,
			},
			{
				id: MWN1TensorID.CorruptionHeadBias,
				index: 0,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [head.numClasses, 0, 0],
				bytes: hBiasBytes,
			}
		)

		weightBytes = bq.values.byteLength + hq.values.byteLength
		biasBytes = bBiasBytes.byteLength + hBiasBytes.byteLength
	} else {
		const expectedHW = head.numClasses * hidden

		if (head.headWeight.length !== expectedHW) {
			throw new RangeError(
				`headWeight length ${head.headWeight.length} != ${expectedHW} (${head.numClasses} x ${hidden})`
			)
		}

		if (head.headBias.length !== head.numClasses) {
			throw new RangeError(`headBias length ${head.headBias.length} != ${head.numClasses}`)
		}

		const hq = quantizePerTensor(head.headWeight, "int8-symmetric")
		const hBiasBytes = typedArrayBytes(head.headBias)

		addedTensors.push(
			{
				id: MWN1TensorID.CorruptionHeadWeight,
				index: 0,
				dtype: MWN1DType.I8,
				scale: hq.scale,
				zeroPoint: hq.zeroPoint,
				dims: [head.numClasses, hidden, 0],
				bytes: hq.values,
			},
			{
				id: MWN1TensorID.CorruptionHeadBias,
				index: 0,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [head.numClasses, 0, 0],
				bytes: hBiasBytes,
			}
		)

		weightBytes = hq.values.byteLength
		biasBytes = hBiasBytes.byteLength
	}

	const nextConfig: MWN1Config = {
		...parsed.config,
		flags: (parsed.config.flags | MWN1Flag.CorruptionHead) >>> 0,
		numCorruptionClasses: head.numClasses,
		corruptionBottleneckDim: head.bottleneckDim,
	}

	const packed = packMWN1(nextConfig, [...preservedTensors, ...addedTensors])
	const directoryBytes = addedTensors.length * MWN1_TENSOR_ENTRY_BYTES
	const byteDelta = packed.byteLength - baseMWN1Bytes.byteLength
	const alignmentPaddingBytes = byteDelta - (directoryBytes + weightBytes + biasBytes)

	return {
		bytes: packed,
		baseBytes: baseMWN1Bytes.byteLength,
		packedBytes: packed.byteLength,
		byteDelta,
		weightBytes,
		biasBytes,
		directoryBytes,
		alignmentPaddingBytes,
		numClasses: head.numClasses,
		bottleneckDim: head.bottleneckDim,
	}
}

/**
 * Builds an in-memory copy of `baseMWN1Bytes` carrying an exact `hiddenSize x hiddenSize` identity
 * `CORRUPTION` head (`W = I`, `b = 0`) so `WebNeuralWASMRunner` reads exact frozen post-`locale_film`
 * token hidden states `[seqLen, hiddenSize]` through the production `neural-infer` kernel.
 *
 * @public
 */
export function attachIdentityHiddenProbe(baseMWN1Bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	const parsed = readMWN1(baseMWN1Bytes)
	const hidden = parsed.config.hiddenSize
	const identity = new Float32Array(hidden * hidden)

	for (let i = 0; i < hidden; i++) {
		identity[i * hidden + i] = 1
	}

	const bias = new Float32Array(hidden)

	return attachCorruptionHeadToMWN1(baseMWN1Bytes, {
		numClasses: hidden,
		bottleneckDim: 0,
		headWeight: identity,
		headBias: bias,
		replaceExisting: true,
	}).bytes
}
