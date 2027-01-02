// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Converts a dynamically quantized byte-stem `model.onnx` into the flat,
 *   16-byte-aligned `MWN1` container.
 */

import { DEFAULT_BYTE_WINDOW } from "#input/byte-units"
import {
	MWN1_CHANNEL_NAMES,
	MWN1_MAX_BYTE_CONVS,
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "#mwn1/format"

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_BYTES = 2
const WIRE_FIXED32 = 5

const MODEL_FIELD_GRAPH = 7
const GRAPH_FIELD_INITIALIZER = 5
const GRAPH_FIELD_INPUT = 11

const VALUE_INFO_FIELD_NAME = 1
const VALUE_INFO_FIELD_TYPE = 2
const TYPE_FIELD_TENSOR_TYPE = 1
const TENSOR_TYPE_FIELD_SHAPE = 2
const TENSOR_SHAPE_FIELD_DIM = 1
const DIMENSION_FIELD_DIM_VALUE = 1

const TENSOR_FIELD_DIMS = 1
const TENSOR_FIELD_DATA_TYPE = 2
const TENSOR_FIELD_FLOAT_DATA = 4
const TENSOR_FIELD_INT32_DATA = 5
const TENSOR_FIELD_INT64_DATA = 7
const TENSOR_FIELD_NAME = 8
const TENSOR_FIELD_RAW_DATA = 9

const ONNX_FLOAT = 1
const ONNX_UINT8 = 2
const ONNX_INT8 = 3
const ONNX_INT64 = 7

const I8_SIGN_BIT = 128
const SPAN_PAD_RANK = 6
const DEFAULT_MAX_SPAN = 8
const DEFAULT_NUM_HEADS = 8
const DEFAULT_MAX_SEQ_LEN = 128
const BYTE_PAD_ID = 256
const DEFAULT_GRAMMAR_LAYER = 2

interface ProtoField {
	fieldNum: number
	wireType: number
	val?: bigint
	slice?: Uint8Array
}

function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
	let val = 0n
	let shift = 0n

	while (true) {
		const b = buf[pos++]!

		val |= BigInt(b & 0x7f) << shift

		if ((b & 0x80) === 0) break
		shift += 7n
	}

	return [val, pos]
}

function parseProtoFields(buf: Uint8Array, start = 0, end = buf.byteLength): ProtoField[] {
	const fields: ProtoField[] = []
	let pos = start

	while (pos < end) {
		const [tag, afterTag] = readVarint(buf, pos)
		const fieldNum = Number(tag >> 3n)
		const wireType = Number(tag & 7n)

		pos = afterTag

		if (wireType === WIRE_VARINT) {
			const [val, next] = readVarint(buf, pos)

			fields.push({ fieldNum, wireType, val })
			pos = next
		} else if (wireType === WIRE_FIXED64) {
			fields.push({ fieldNum, wireType, slice: buf.subarray(pos, pos + 8) })
			pos += 8
		} else if (wireType === WIRE_BYTES) {
			const [len, s] = readVarint(buf, pos)
			const n = Number(len)

			fields.push({ fieldNum, wireType, slice: buf.subarray(s, s + n) })
			pos = s + n
		} else if (wireType === WIRE_FIXED32) {
			fields.push({ fieldNum, wireType, slice: buf.subarray(pos, pos + 4) })
			pos += 4
		} else {
			throw new Error(`unsupported protobuf wire type ${wireType} at offset ${pos}`)
		}
	}

	return fields
}

interface ONNXTensor {
	name: string
	dims: number[]
	dataType: number
	raw: Uint8Array
}

const utf8Decoder = new TextDecoder()
const QUANTIZED_BYTE_STEM_MARKER = new TextEncoder().encode("byte_stem.byte_embeddings.weight_quantized")

function containsMarker(haystack: Uint8Array, needle: Uint8Array): boolean {
	const needleLen = needle.byteLength
	const limit = haystack.byteLength - needleLen

	if (limit < 0) return false

	const first = needle[0]!
	let pos = 0

	while (pos <= limit) {
		const idx = haystack.indexOf(first, pos)

		if (idx === -1 || idx > limit) return false

		let matched = true

		for (let j = 1; j < needleLen; j++) {
			if (haystack[idx + j] !== needle[j]) {
				matched = false

				break
			}
		}

		if (matched) return true

		pos = idx + 1
	}

	return false
}

/**
 * Returns `true` when `onnxBytes` holds a quantized pre-v14 or v14 byte-stem graph for `MWN1`.
 *
 * Returns `false` for fp32 checkpoints so callers execute them through `ONNXRunner`.
 */
export function isQuantizedByteStemONNX(onnxBytes: Uint8Array): boolean {
	return containsMarker(onnxBytes, QUANTIZED_BYTE_STEM_MARKER)
}

function decodePackedVarints(slice: Uint8Array): bigint[] {
	const out: bigint[] = []
	let p = 0

	while (p < slice.byteLength) {
		const [v, np] = readVarint(slice, p)

		out.push(v)
		p = np
	}

	return out
}

function decodeONNXTensor(buf: Uint8Array): ONNXTensor {
	const dims: number[] = []
	let dataType = 0
	let name = ""
	let raw: Uint8Array | null = null
	const floatVals: number[] = []
	const int32Vals: number[] = []
	const int64Vals: bigint[] = []

	for (const f of parseProtoFields(buf)) {
		if (f.fieldNum === TENSOR_FIELD_DIMS && f.wireType === WIRE_VARINT) {
			dims.push(Number(f.val!))
		} else if (f.fieldNum === TENSOR_FIELD_DIMS && f.wireType === WIRE_BYTES && f.slice) {
			for (const v of decodePackedVarints(f.slice)) {
				dims.push(Number(v))
			}
		} else if (f.fieldNum === TENSOR_FIELD_DATA_TYPE) {
			dataType = Number(f.val!)
		} else if (f.fieldNum === TENSOR_FIELD_NAME && f.slice) {
			name = utf8Decoder.decode(f.slice)
		} else if (f.fieldNum === TENSOR_FIELD_RAW_DATA && f.slice) {
			raw = f.slice
		} else if (f.fieldNum === TENSOR_FIELD_FLOAT_DATA && f.slice) {
			const dv = new DataView(f.slice.buffer, f.slice.byteOffset, f.slice.byteLength)

			for (let i = 0; i < f.slice.byteLength; i += 4) {
				floatVals.push(dv.getFloat32(i, true))
			}
		} else if (f.fieldNum === TENSOR_FIELD_INT32_DATA) {
			if (f.wireType === WIRE_VARINT) {
				int32Vals.push(Number(f.val!))
			} else if (f.slice) {
				for (const v of decodePackedVarints(f.slice)) {
					int32Vals.push(Number(v))
				}
			}
		} else if (f.fieldNum === TENSOR_FIELD_INT64_DATA) {
			if (f.wireType === WIRE_VARINT) {
				int64Vals.push(f.val!)
			} else if (f.slice) {
				for (const v of decodePackedVarints(f.slice)) {
					int64Vals.push(v)
				}
			}
		}
	}

	if (!raw) {
		if (dataType === ONNX_FLOAT && floatVals.length) {
			raw = typedArrayBytes(Float32Array.from(floatVals))
		} else if ((dataType === ONNX_UINT8 || dataType === ONNX_INT8) && int32Vals.length) {
			raw = Uint8Array.from(int32Vals.map((v) => v & 0xff))
		} else if (dataType === ONNX_INT64 && int64Vals.length) {
			raw = new Uint8Array(BigInt64Array.from(int64Vals).buffer)
		} else {
			raw = new Uint8Array(0)
		}
	}

	return { name, dims, dataType, raw }
}

function readScalarF32(tensor: ONNXTensor): number {
	const dv = new DataView(tensor.raw.buffer, tensor.raw.byteOffset, tensor.raw.byteLength)

	return dv.getFloat32(0, true)
}

function readScalarU8(tensor: ONNXTensor): number {
	return tensor.raw[0] ?? 0
}

function readScalarI8(tensor: ONNXTensor): number {
	const v = tensor.raw[0] ?? 0

	return v >= I8_SIGN_BIT ? v - 256 : v
}

function readF32Array(tensor: ONNXTensor): Float32Array {
	const count = tensor.raw.byteLength / 4
	const out = new Float32Array(count)
	const dv = new DataView(tensor.raw.buffer, tensor.raw.byteOffset, tensor.raw.byteLength)

	for (let i = 0; i < count; i++) {
		out[i] = dv.getFloat32(i * 4, true)
	}

	return out
}

function readI64AsI32Array(tensor: ONNXTensor): Int32Array {
	const count = tensor.raw.byteLength / 8
	const out = new Int32Array(count)
	const dv = new DataView(tensor.raw.buffer, tensor.raw.byteOffset, tensor.raw.byteLength)

	for (let i = 0; i < count; i++) {
		out[i] = Number(dv.getBigInt64(i * 8, true))
	}

	return out
}

function transposeBytes2D(src: Uint8Array, rows: number, cols: number): Uint8Array {
	const out = new Uint8Array(rows * cols)

	for (let r = 0; r < rows; r++) {
		const rowBase = r * cols

		for (let c = 0; c < cols; c++) {
			out[c * rows + r] = src[rowBase + c]!
		}
	}

	return out
}

function permuteConvWeights(src: Uint8Array, outCh: number, inCh: number, k: number): Uint8Array {
	const out = new Uint8Array(outCh * k * inCh)

	for (let o = 0; o < outCh; o++) {
		for (let c = 0; c < inCh; c++) {
			for (let j = 0; j < k; j++) {
				out[(o * k + j) * inCh + c] = src[(o * inCh + c) * k + j]!
			}
		}
	}

	return out
}

function extractByteWindowFromInput(valueInfoBuf: Uint8Array): number | null {
	let name = ""
	let typeSlice: Uint8Array | null = null

	for (const f of parseProtoFields(valueInfoBuf)) {
		if (f.fieldNum === VALUE_INFO_FIELD_NAME && f.wireType === WIRE_BYTES && f.slice) {
			name = utf8Decoder.decode(f.slice)
		} else if (f.fieldNum === VALUE_INFO_FIELD_TYPE && f.wireType === WIRE_BYTES && f.slice) {
			typeSlice = f.slice
		}
	}

	if (name !== "byte_ids" || !typeSlice) return null

	const tensorType = parseProtoFields(typeSlice).find(
		(f) => f.fieldNum === TYPE_FIELD_TENSOR_TYPE && f.wireType === WIRE_BYTES && f.slice
	)

	if (!tensorType?.slice) return null

	const shape = parseProtoFields(tensorType.slice).find(
		(f) => f.fieldNum === TENSOR_TYPE_FIELD_SHAPE && f.wireType === WIRE_BYTES && f.slice
	)

	if (!shape?.slice) return null

	const dims = parseProtoFields(shape.slice).filter(
		(f) => f.fieldNum === TENSOR_SHAPE_FIELD_DIM && f.wireType === WIRE_BYTES && f.slice
	)

	const windowDim = dims[2]

	if (!windowDim?.slice) return null

	const dimValue = parseProtoFields(windowDim.slice).find(
		(f) => f.fieldNum === DIMENSION_FIELD_DIM_VALUE && f.wireType === WIRE_VARINT && f.val != null
	)

	if (dimValue?.val == null) return null

	const parsed = Number(dimValue.val)

	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * Options for {@link convertONNXToMWN1}.
 */
export interface ConvertONNXOptions {
	/**
	 * Maximum sequence length the packed model header declares (default: 128).
	 */
	maxSeqLen?: number
	/**
	 * Byte window width per unit.
	 *
	 * Inferred from the ONNX graph's `byte_ids` input shape when omitted.
	 * Falls back to 32 if absent or dynamic.
	 */
	byteWindow?: number
	/**
	 * Layer-2 grammar layer index, 1-indexed (default: 2).
	 */
	grammarLayer?: number
}

function inferONNXConfig(
	initMap: Map<string, ONNXTensor>,
	opts: ConvertONNXOptions,
	inferredByteWindow: number | null
): MWN1Config {
	const get = (name: string): ONNXTensor => {
		const t = initMap.get(name)

		if (!t) throw new Error(`missing ONNX initializer ${name}`)

		return t
	}

	const [byteVocabSize, byteEmbedDim] = get("byte_stem.byte_embeddings.weight_quantized").dims

	if (!byteVocabSize || !byteEmbedDim) {
		throw new Error("byte_stem.byte_embeddings.weight_quantized missing or malformed")
	}

	const byteConvKernels: number[] = []
	const byteConvOutChannels: number[] = []

	for (let i = 0; i < MWN1_MAX_BYTE_CONVS; i++) {
		const w = initMap.get(`byte_stem.convs.${i}.weight_quantized`)

		if (!w) break
		const [outCh, inCh, k] = w.dims

		if (!outCh || inCh !== byteEmbedDim || !k) {
			throw new Error(`byte_stem.convs.${i}.weight_quantized has unexpected dims [${w.dims.join(", ")}]`)
		}

		byteConvOutChannels.push(outCh)
		byteConvKernels.push(k)
	}

	const hiddenSize = get("input_ln.weight").dims[0]!
	let numLayers = 0

	while (initMap.has(`blocks.${numLayers}.ln1.weight`)) {
		numLayers++
	}

	if (numLayers === 0) throw new Error("ONNX graph has no transformer blocks")

	const intermediateSize = get("blocks.0.ff.0.bias").dims[0]!
	const hasRelPos = initMap.has("blocks.0.attn.rel_pos_bias.weight_quantized")
	let numHeads = DEFAULT_NUM_HEADS
	let relPosMaxDist = 0

	if (hasRelPos) {
		const rp = get("blocks.0.attn.rel_pos_bias.weight_quantized")

		relPosMaxDist = Math.floor((rp.dims[0]! - 1) / 2)
		numHeads = rp.dims[1]!
	}

	const channelDims = MWN1_CHANNEL_NAMES.map((prefix) => {
		const t =
			initMap.get(`${prefix}_projection.weight.T_quantized`) ?? initMap.get(`${prefix}_projection.weight_quantized`)

		return t ? t.dims[0]! : 0
	}) as [number, number, number, number, number, number, number]

	let countryAmbiguousScale = 1

	if (initMap.has("country_feature_scale")) {
		const scales = readF32Array(get("country_feature_scale"))

		if (scales.length >= 2) {
			countryAmbiguousScale = scales[1]!
		}
	}

	const hasGrammarSmear = initMap.has("grammar_head.bias")
	let smearStartLayer = numLayers
	let numGrammarFamilies = 0
	let smearRank = 0

	if (hasGrammarSmear) {
		numGrammarFamilies = get("grammar_head.bias").dims[0]!

		for (let l = 0; l < numLayers; l++) {
			const down = initMap.get(`smear.${l}.lora_down_quantized`)

			if (down) {
				smearStartLayer = l
				smearRank = down.dims[1]! / hiddenSize

				break
			}
		}
	}

	const hasLocaleHint = initMap.has("locale_hint_embedding.weight_quantized")
	const hasOutcomeHint = initMap.has("outcome_hint_embedding.weight_quantized")
	const hasAddressSystem = initMap.has("address_system_head.bias")
	const hasLocaleHead = initMap.has("locale_head.bias")
	const hasOutcomeHead = initMap.has("outcome_head.bias")
	const hasOutcomeAttnPool = initMap.has("outcome_attn_query.bias")
	const hasSpanScorer = initMap.has("span_scorer.start_proj.bias")
	const hasCaseEmbeddings = initMap.has("byte_stem.case_embeddings.weight_quantized")
	const hasBoundaryEmbeddings = initMap.has("byte_stem.boundary_embeddings.weight_quantized")
	const hasEnvironmentHead = initMap.has("environment_head.bias")

	let maxSpan = 0

	if (hasSpanScorer) {
		for (const t of initMap.values()) {
			if (t.dataType === ONNX_INT64 && t.dims.length === 1 && t.dims[0] === SPAN_PAD_RANK) {
				const arr = readI64AsI32Array(t)

				if (arr[0] === 0 && arr[1] === 0 && arr[2] === 0 && arr[3] === 0 && arr[5] === 0 && arr[4]! > 0) {
					maxSpan = arr[4]! + 1

					break
				}
			}
		}

		if (maxSpan === 0) {
			maxSpan = DEFAULT_MAX_SPAN
		}
	}

	const flags =
		(hasRelPos ? MWN1Flag.RelPosBias : 0) |
		(hasGrammarSmear ? MWN1Flag.GrammarSmear : 0) |
		(hasLocaleHead ? MWN1Flag.LocaleHead : 0) |
		(hasAddressSystem ? MWN1Flag.AddressSystemHead : 0) |
		(hasOutcomeHead ? MWN1Flag.OutcomeHead : 0) |
		(hasOutcomeAttnPool ? MWN1Flag.OutcomeAttnPool : 0) |
		(hasLocaleHint ? MWN1Flag.LocaleHint : 0) |
		(hasOutcomeHint ? MWN1Flag.OutcomeHint : 0) |
		(hasSpanScorer ? MWN1Flag.SpanScorer : 0) |
		(hasCaseEmbeddings ? MWN1Flag.CaseEmbeddings : 0) |
		(hasBoundaryEmbeddings ? MWN1Flag.BoundaryEmbeddings : 0) |
		(hasEnvironmentHead ? MWN1Flag.EnvironmentHead : 0)

	return {
		flags,
		hiddenSize,
		numLayers,
		numHeads,
		intermediateSize,
		maxSeqLen: opts.maxSeqLen ?? DEFAULT_MAX_SEQ_LEN,
		byteVocabSize,
		byteEmbedDim,
		byteWindow: opts.byteWindow ?? inferredByteWindow ?? DEFAULT_BYTE_WINDOW,
		bytePadID: BYTE_PAD_ID,
		byteConvKernels,
		byteConvOutChannels,
		channelDims,
		countryAmbiguousScale,
		relPosMaxDist,
		grammarLayer: hasGrammarSmear ? (opts.grammarLayer ?? DEFAULT_GRAMMAR_LAYER) : 0,
		smearStartLayer,
		numGrammarFamilies,
		smearRank,
		numAddressSystems: hasAddressSystem
			? get("address_system_head.bias").dims[0]!
			: hasLocaleHint
				? get("locale_hint_embedding.weight_quantized").dims[0]! - 1
				: 0,
		numLocales: hasLocaleHead ? get("locale_head.bias").dims[0]! : 0,
		numOutcomes: hasOutcomeHead ? get("outcome_head.bias").dims[0]! : 0,
		numOutcomeHints: hasOutcomeHint ? get("outcome_hint_embedding.weight_quantized").dims[0]! - 1 : 0,
		numLabels: get("classifier.bias").dims[0]!,
		spanDim: hasSpanScorer ? get("span_scorer.start_proj.bias").dims[0]! : 0,
		maxSpan,
		spanTypes: hasSpanScorer ? get("span_scorer.type_out.bias").dims[0]! : 0,
		layerNormEps: 1e-5,
	}
}

interface ONNXCollector {
	pushF32(id: MWN1TensorIDValue, index: number, name: string): void
	pushLinearI8(id: MWN1TensorIDValue, index: number, baseName: string): void
	pushTableU8(id: MWN1TensorIDValue, index: number, baseName: string): void
	pushRaw(entry: MWN1TensorPayload): void
	get(name: string): ONNXTensor
}

function appendONNXBlocks(config: MWN1Config, initMap: Map<string, ONNXTensor>, out: ONNXCollector): void {
	const hasRelPos = (config.flags & MWN1Flag.RelPosBias) !== 0
	const hasGrammarSmear = (config.flags & MWN1Flag.GrammarSmear) !== 0

	for (let l = 0; l < config.numLayers; l++) {
		out.pushF32(MWN1TensorID.BlockLn1Weight, l, `blocks.${l}.ln1.weight`)
		out.pushF32(MWN1TensorID.BlockLn1Bias, l, `blocks.${l}.ln1.bias`)
		out.pushLinearI8(MWN1TensorID.BlockAttnInProjWeight, l, `blocks.${l}.attn.in_proj_weight`)
		out.pushF32(MWN1TensorID.BlockAttnInProjBias, l, `blocks.${l}.attn.in_proj_bias`)

		if (hasRelPos) {
			out.pushTableU8(MWN1TensorID.BlockAttnRelPosBias, l, `blocks.${l}.attn.rel_pos_bias.weight`)
		}

		out.pushLinearI8(MWN1TensorID.BlockAttnOutProjWeight, l, `blocks.${l}.attn.out_proj.weight`)
		out.pushF32(MWN1TensorID.BlockAttnOutProjBias, l, `blocks.${l}.attn.out_proj.bias`)
		out.pushF32(MWN1TensorID.BlockLn2Weight, l, `blocks.${l}.ln2.weight`)
		out.pushF32(MWN1TensorID.BlockLn2Bias, l, `blocks.${l}.ln2.bias`)
		out.pushLinearI8(MWN1TensorID.BlockFf0Weight, l, `blocks.${l}.ff.0.weight`)
		out.pushF32(MWN1TensorID.BlockFf0Bias, l, `blocks.${l}.ff.0.bias`)
		out.pushLinearI8(MWN1TensorID.BlockFf3Weight, l, `blocks.${l}.ff.3.weight`)
		out.pushF32(MWN1TensorID.BlockFf3Bias, l, `blocks.${l}.ff.3.bias`)

		if (hasGrammarSmear && l >= config.smearStartLayer) {
			out.pushLinearI8(MWN1TensorID.SmearFilmWeight, l, `smear.${l}.film.weight`)
			out.pushF32(MWN1TensorID.SmearFilmBias, l, `smear.${l}.film.bias`)

			const downQ = out.get(`smear.${l}.lora_down_quantized`)

			out.pushRaw({
				id: MWN1TensorID.SmearLoraDown,
				index: l,
				dtype: MWN1DType.I8,
				scale: readScalarF32(out.get(`smear.${l}.lora_down_scale`)),
				zeroPoint: readScalarI8(out.get(`smear.${l}.lora_down_zero_point`)),
				dims: [downQ.dims[0]!, downQ.dims[1]!, 0],
				bytes: downQ.raw.slice(),
			})

			const upQ = out.get(`smear.${l}.lora_up_quantized`)

			out.pushRaw({
				id: MWN1TensorID.SmearLoraUp,
				index: l,
				dtype: MWN1DType.I8,
				scale: readScalarF32(out.get(`smear.${l}.lora_up_scale`)),
				zeroPoint: readScalarI8(out.get(`smear.${l}.lora_up_zero_point`)),
				dims: [upQ.dims[0]!, upQ.dims[1]!, 0],
				bytes: upQ.raw.slice(),
			})
		}
	}

	if (hasGrammarSmear) {
		out.pushLinearI8(MWN1TensorID.GrammarHeadWeight, 0, "grammar_head.weight")
		out.pushF32(MWN1TensorID.GrammarHeadBias, 0, "grammar_head.bias")
		out.pushTableU8(MWN1TensorID.GrammarHintPrior, 0, "grammar_hint_prior.weight")

		if (initMap.has("system_to_grammar_family")) {
			const lut = readI64AsI32Array(out.get("system_to_grammar_family"))

			out.pushRaw({
				id: MWN1TensorID.SystemToGrammarFamily,
				index: 0,
				dtype: MWN1DType.I32,
				scale: 1,
				zeroPoint: 0,
				dims: [lut.length, 0, 0],
				bytes: typedArrayBytes(lut),
			})
		}
	}
}

function appendONNXHeads(config: MWN1Config, out: ONNXCollector): void {
	out.pushF32(MWN1TensorID.FinalLnWeight, 0, "final_ln.weight")
	out.pushF32(MWN1TensorID.FinalLnBias, 0, "final_ln.bias")

	if ((config.flags & MWN1Flag.AddressSystemHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.AddressSystemHeadWeight, 0, "address_system_head.weight")
		out.pushF32(MWN1TensorID.AddressSystemHeadBias, 0, "address_system_head.bias")
	}

	if ((config.flags & MWN1Flag.OutcomeAttnPool) !== 0) {
		out.pushLinearI8(MWN1TensorID.OutcomeAttnQueryWeight, 0, "outcome_attn_query.weight")
		out.pushF32(MWN1TensorID.OutcomeAttnQueryBias, 0, "outcome_attn_query.bias")
	}

	if ((config.flags & MWN1Flag.OutcomeHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.OutcomeHeadWeight, 0, "outcome_head.weight")
		out.pushF32(MWN1TensorID.OutcomeHeadBias, 0, "outcome_head.bias")
	}

	if ((config.flags & MWN1Flag.EnvironmentHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.EnvironmentHeadWeight, 0, "environment_head.weight")
		out.pushF32(MWN1TensorID.EnvironmentHeadBias, 0, "environment_head.bias")
	}

	if ((config.flags & MWN1Flag.LocaleHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.LocaleHeadWeight, 0, "locale_head.weight")
		out.pushF32(MWN1TensorID.LocaleHeadBias, 0, "locale_head.bias")
		out.pushLinearI8(MWN1TensorID.LocaleFilmWeight, 0, "locale_film.weight")
		out.pushF32(MWN1TensorID.LocaleFilmBias, 0, "locale_film.bias")
	}

	out.pushLinearI8(MWN1TensorID.ClassifierWeight, 0, "classifier.weight")
	out.pushF32(MWN1TensorID.ClassifierBias, 0, "classifier.bias")

	if ((config.flags & MWN1Flag.SpanScorer) !== 0) {
		out.pushLinearI8(MWN1TensorID.SpanStartProjWeight, 0, "span_scorer.start_proj.weight")
		out.pushF32(MWN1TensorID.SpanStartProjBias, 0, "span_scorer.start_proj.bias")
		out.pushLinearI8(MWN1TensorID.SpanEndProjWeight, 0, "span_scorer.end_proj.weight")
		out.pushF32(MWN1TensorID.SpanEndProjBias, 0, "span_scorer.end_proj.bias")
		out.pushLinearI8(MWN1TensorID.SpanTypeOutWeight, 0, "span_scorer.type_out.weight")
		out.pushF32(MWN1TensorID.SpanTypeOutBias, 0, "span_scorer.type_out.bias")
	}
}

/**
 * Converts a dynamically quantized `v9.3`/`v12.2.0`/`v14` byte-stem `model.onnx` into `MWN1` bytes.
 */
export function convertONNXToMWN1(onnxBytes: Uint8Array, opts: ConvertONNXOptions = {}): Uint8Array<ArrayBuffer> {
	const graphField = parseProtoFields(onnxBytes).find((f) => f.fieldNum === MODEL_FIELD_GRAPH && f.slice)

	if (!graphField?.slice) throw new Error("ONNX model contains no graph")

	const initMap = new Map<string, ONNXTensor>()
	let inferredByteWindow: number | null = null

	for (const f of parseProtoFields(graphField.slice)) {
		if (f.fieldNum === GRAPH_FIELD_INITIALIZER && f.slice) {
			const tensor = decodeONNXTensor(f.slice)

			initMap.set(tensor.name, tensor)
		} else if (f.fieldNum === GRAPH_FIELD_INPUT && f.wireType === WIRE_BYTES && f.slice && inferredByteWindow == null) {
			inferredByteWindow = extractByteWindowFromInput(f.slice)
		}
	}

	const config = inferONNXConfig(initMap, opts, inferredByteWindow)
	const tensors: MWN1TensorPayload[] = []

	const get = (name: string): ONNXTensor => {
		const t = initMap.get(name)

		if (!t) throw new Error(`missing ONNX initializer ${name}`)

		return t
	}

	const out: ONNXCollector = {
		get,
		pushF32(id, index, name) {
			const arr = readF32Array(get(name))

			tensors.push({
				id,
				index,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [arr.length, 0, 0],
				bytes: typedArrayBytes(arr),
			})
		},
		pushLinearI8(id, index, baseName) {
			const cand = initMap.has(`${baseName}_quantized`) ? baseName : `${baseName}.T`
			const weight = get(`${cand}_quantized`)
			const [inDim, outDim] = weight.dims

			if (inDim == null || outDim == null) {
				throw new Error(`initializer ${cand}_quantized has unexpected dims [${weight.dims.join(", ")}]`)
			}

			tensors.push({
				id,
				index,
				dtype: MWN1DType.I8,
				scale: readScalarF32(get(`${cand}_scale`)),
				zeroPoint: readScalarI8(get(`${cand}_zero_point`)),
				dims: [outDim, inDim, 0],
				bytes: transposeBytes2D(weight.raw, inDim, outDim),
			})
		},
		pushTableU8(id, index, baseName) {
			const weight = get(`${baseName}_quantized`)

			tensors.push({
				id,
				index,
				dtype: MWN1DType.U8,
				scale: readScalarF32(get(`${baseName}_scale`)),
				zeroPoint: readScalarU8(get(`${baseName}_zero_point`)),
				dims: [weight.dims[0] ?? 0, weight.dims[1] ?? 0, 0],
				bytes: weight.raw.slice(),
			})
		},
		pushRaw(entry) {
			tensors.push(entry)
		},
	}

	out.pushTableU8(MWN1TensorID.ByteEmbeddingsWeight, 0, "byte_stem.byte_embeddings.weight")

	for (let i = 0; i < config.byteConvKernels.length; i++) {
		const q = get(`byte_stem.convs.${i}.weight_quantized`)
		const [outCh, inCh, k] = q.dims

		out.pushRaw({
			id: MWN1TensorID.ByteConvWeight,
			index: i,
			dtype: MWN1DType.I8,
			scale: readScalarF32(get(`byte_stem.convs.${i}.weight_scale`)),
			zeroPoint: readScalarI8(get(`byte_stem.convs.${i}.weight_zero_point`)),
			dims: [outCh!, k!, inCh!],
			bytes: permuteConvWeights(q.raw, outCh!, inCh!, k!),
		})

		out.pushF32(MWN1TensorID.ByteConvBias, i, `byte_stem.convs.${i}.bias`)
	}

	out.pushLinearI8(MWN1TensorID.ByteProjWeight, 0, "byte_stem.proj.weight")
	out.pushF32(MWN1TensorID.ByteProjBias, 0, "byte_stem.proj.bias")

	if ((config.flags & MWN1Flag.CaseEmbeddings) !== 0) {
		out.pushTableU8(MWN1TensorID.CaseEmbeddingsWeight, 0, "byte_stem.case_embeddings.weight")
	}

	if ((config.flags & MWN1Flag.BoundaryEmbeddings) !== 0) {
		out.pushTableU8(MWN1TensorID.BoundaryEmbeddingsWeight, 0, "byte_stem.boundary_embeddings.weight")
	}

	for (let c = 0; c < MWN1_CHANNEL_NAMES.length; c++) {
		if (!config.channelDims[c]) continue
		const prefix = MWN1_CHANNEL_NAMES[c]!

		out.pushLinearI8(MWN1TensorID.ChannelProjWeight, c, `${prefix}_projection.weight`)
		out.pushF32(MWN1TensorID.ChannelProjBias, c, `${prefix}_projection.bias`)
		out.pushF32(MWN1TensorID.ChannelCue, c, `${prefix}_token_embedding`)
	}

	out.pushF32(MWN1TensorID.InputLnWeight, 0, "input_ln.weight")
	out.pushF32(MWN1TensorID.InputLnBias, 0, "input_ln.bias")

	if ((config.flags & MWN1Flag.LocaleHint) !== 0) {
		out.pushTableU8(MWN1TensorID.LocaleHintEmbedding, 0, "locale_hint_embedding.weight")
	}

	if ((config.flags & MWN1Flag.OutcomeHint) !== 0) {
		out.pushTableU8(MWN1TensorID.OutcomeHintEmbedding, 0, "outcome_hint_embedding.weight")
	}

	appendONNXBlocks(config, initMap, out)
	appendONNXHeads(config, out)

	return packMWN1(config, tensors)
}
