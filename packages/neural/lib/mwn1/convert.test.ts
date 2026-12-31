// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { convertONNXToMWN1, isQuantizedByteStemONNX } from "#mwn1/convert"
import { isMWN1Bytes, MWN1Flag } from "#mwn1/format"

const WIRE_VARINT = 0
const WIRE_BYTES = 2

const ONNX_FLOAT = 1
const ONNX_UINT8 = 2
const ONNX_INT8 = 3

function encodeVarint(value: number | bigint): number[] {
	let v = typeof value === "bigint" ? value : BigInt(value)
	const out: number[] = []

	while (true) {
		const byte = Number(v & 0x7fn)
		v >>= 7n

		if (v === 0n) {
			out.push(byte)

			break
		}

		out.push(byte | 0x80)
	}

	return out
}

function fieldVarint(fieldNum: number, value: number | bigint): Uint8Array {
	return Uint8Array.from([...encodeVarint((fieldNum << 3) | WIRE_VARINT), ...encodeVarint(value)])
}

function fieldBytes(fieldNum: number, payload: Uint8Array): Uint8Array {
	const header = [...encodeVarint((fieldNum << 3) | WIRE_BYTES), ...encodeVarint(payload.byteLength)]
	const out = new Uint8Array(header.length + payload.byteLength)

	out.set(header, 0)
	out.set(payload, header.length)

	return out
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	let total = 0

	for (const p of parts) {
		total += p.byteLength
	}

	const out = new Uint8Array(total)
	let offset = 0

	for (const p of parts) {
		out.set(p, offset)
		offset += p.byteLength
	}

	return out
}

const utf8 = new TextEncoder()

function encodeTensorProto(name: string, dataType: number, dims: readonly number[], raw: Uint8Array): Uint8Array {
	const parts: Uint8Array[] = []

	for (const d of dims) {
		parts.push(fieldVarint(1, d))
	}

	parts.push(fieldVarint(2, dataType))
	parts.push(fieldBytes(8, utf8.encode(name)))
	parts.push(fieldBytes(9, raw))

	return concatBytes(parts)
}

function encodeF32Tensor(name: string, dims: readonly number[], values: Float32Array): Uint8Array {
	return encodeTensorProto(name, ONNX_FLOAT, dims, new Uint8Array(values.buffer, values.byteOffset, values.byteLength))
}

function encodeScalarF32(name: string, val: number): Uint8Array {
	return encodeF32Tensor(name, [], Float32Array.of(val))
}

function encodeU8Tensor(name: string, dims: readonly number[], fill = 128): Uint8Array {
	const len = dims.reduce((a, b) => a * b, 1)

	return encodeTensorProto(name, ONNX_UINT8, dims, new Uint8Array(len).fill(fill))
}

function encodeI8Tensor(name: string, dims: readonly number[], fill = 1): Uint8Array {
	const len = dims.reduce((a, b) => a * b, 1)

	return encodeTensorProto(name, ONNX_INT8, dims, new Uint8Array(len).fill(fill))
}

function encodeValueInfoInput(name: string, dims: readonly (number | string)[]): Uint8Array {
	const dimMsgs = dims.map((d) =>
		fieldBytes(1, typeof d === "number" ? fieldVarint(1, d) : fieldBytes(2, utf8.encode(d)))
	)

	const shapeMsg = concatBytes(dimMsgs)
	const tensorTypeMsg = concatBytes([fieldVarint(1, 7), fieldBytes(2, shapeMsg)])
	const typeMsg = fieldBytes(1, tensorTypeMsg)

	return concatBytes([fieldBytes(1, utf8.encode(name)), fieldBytes(2, typeMsg)])
}

function buildMinimalQuantizedByteStemONNX(opts: {
	byteIDsDims?: readonly (number | string)[] | null
	includeV14CaseBoundary?: boolean
	includeEnvironmentHead?: boolean
}): Uint8Array {
	const hidden = 8
	const inter = 16
	const byteEmbed = 8
	const numLabels = 3

	const initFields: Uint8Array[] = []

	const pushInit = (tensorMsg: Uint8Array): void => {
		initFields.push(fieldBytes(5, tensorMsg))
	}

	const pushU8Table = (base: string, rows: number, cols: number): void => {
		pushInit(encodeU8Tensor(`${base}_quantized`, [rows, cols]))
		pushInit(encodeScalarF32(`${base}_scale`, 0.01))
		pushInit(encodeU8Tensor(`${base}_zero_point`, [], 128))
	}

	const pushI8Linear = (base: string, inDim: number, outDim: number): void => {
		pushInit(encodeI8Tensor(`${base}_quantized`, [inDim, outDim]))
		pushInit(encodeScalarF32(`${base}_scale`, 0.01))
		pushInit(encodeI8Tensor(`${base}_zero_point`, [], 0))
	}

	const pushF32Bias = (name: string, len: number, fill = 0): void => {
		pushInit(encodeF32Tensor(name, [len], new Float32Array(len).fill(fill)))
	}

	pushU8Table("byte_stem.byte_embeddings.weight", 257, byteEmbed)
	pushInit(encodeI8Tensor("byte_stem.convs.0.weight_quantized", [8, byteEmbed, 1]))
	pushInit(encodeScalarF32("byte_stem.convs.0.weight_scale", 0.01))
	pushInit(encodeI8Tensor("byte_stem.convs.0.weight_zero_point", [], 0))
	pushF32Bias("byte_stem.convs.0.bias", 8)
	pushI8Linear("byte_stem.proj.weight", 8, hidden)
	pushF32Bias("byte_stem.proj.bias", hidden)

	if (opts.includeV14CaseBoundary) {
		pushU8Table("byte_stem.case_embeddings.weight", 6, hidden)
		pushU8Table("byte_stem.boundary_embeddings.weight", 17, hidden)
	}

	pushF32Bias("input_ln.weight", hidden, 1)
	pushF32Bias("input_ln.bias", hidden, 0)

	pushF32Bias("blocks.0.ln1.weight", hidden, 1)
	pushF32Bias("blocks.0.ln1.bias", hidden, 0)
	pushI8Linear("blocks.0.attn.in_proj_weight", hidden, 3 * hidden)
	pushF32Bias("blocks.0.attn.in_proj_bias", 3 * hidden)
	pushI8Linear("blocks.0.attn.out_proj.weight", hidden, hidden)
	pushF32Bias("blocks.0.attn.out_proj.bias", hidden)
	pushF32Bias("blocks.0.ln2.weight", hidden, 1)
	pushF32Bias("blocks.0.ln2.bias", hidden, 0)
	pushI8Linear("blocks.0.ff.0.weight", hidden, inter)
	pushF32Bias("blocks.0.ff.0.bias", inter)
	pushI8Linear("blocks.0.ff.3.weight", inter, hidden)
	pushF32Bias("blocks.0.ff.3.bias", hidden)

	pushF32Bias("final_ln.weight", hidden, 1)
	pushF32Bias("final_ln.bias", hidden, 0)

	if (opts.includeEnvironmentHead) {
		pushI8Linear("environment_head.weight", hidden, 8)
		pushF32Bias("environment_head.bias", 8)
	}

	pushI8Linear("classifier.weight", hidden, numLabels)
	pushF32Bias("classifier.bias", numLabels)

	const inputFields: Uint8Array[] = []

	if (opts.byteIDsDims !== null) {
		inputFields.push(fieldBytes(11, encodeValueInfoInput("attention_mask", ["batch", "sequence"])))
		inputFields.push(fieldBytes(11, encodeValueInfoInput("byte_ids", opts.byteIDsDims ?? ["batch", "sequence", 48])))
	}

	const graphMsg = concatBytes([...initFields, ...inputFields])

	return fieldBytes(7, graphMsg)
}

function readMWN1HeaderFields(mwn1: Uint8Array): { flags: number; maxSeqLen: number; byteWindow: number } {
	const dv = new DataView(mwn1.buffer, mwn1.byteOffset, mwn1.byteLength)

	return {
		flags: dv.getUint32(8, true),
		maxSeqLen: dv.getUint32(16 + 4 * 4, true),
		byteWindow: dv.getUint32(16 + 7 * 4, true),
	}
}

describe("convertONNXToMWN1", () => {
	test("infers byteWindow = 48 from graph.input byte_ids shape when opts.byteWindow is omitted", () => {
		const onnxBytes = buildMinimalQuantizedByteStemONNX({
			byteIDsDims: ["batch", "sequence", 48],
			includeV14CaseBoundary: true,
			includeEnvironmentHead: true,
		})

		expect(isQuantizedByteStemONNX(onnxBytes)).toBe(true)

		const packed = convertONNXToMWN1(onnxBytes, { maxSeqLen: 64 })
		expect(isMWN1Bytes(packed)).toBe(true)

		const header = readMWN1HeaderFields(packed)
		expect(header.byteWindow).toBe(48)
		expect(header.maxSeqLen).toBe(64)
		expect((header.flags & MWN1Flag.CaseEmbeddings) !== 0).toBe(true)
		expect((header.flags & MWN1Flag.BoundaryEmbeddings) !== 0).toBe(true)
		expect((header.flags & MWN1Flag.EnvironmentHead) !== 0).toBe(true)
	})

	test("respects explicit opts.byteWindow over graph.input and falls back to 32 when dynamic or absent", () => {
		const onnx48 = buildMinimalQuantizedByteStemONNX({ byteIDsDims: [1, "sequence", 48] })
		expect(isQuantizedByteStemONNX(onnx48)).toBe(true)
		expect(readMWN1HeaderFields(convertONNXToMWN1(onnx48, { byteWindow: 64 })).byteWindow).toBe(64)

		const onnxDynamic = buildMinimalQuantizedByteStemONNX({ byteIDsDims: ["batch", "sequence", "window"] })
		expect(readMWN1HeaderFields(convertONNXToMWN1(onnxDynamic)).byteWindow).toBe(32)

		const onnxNoInputs = buildMinimalQuantizedByteStemONNX({ byteIDsDims: null })
		expect(readMWN1HeaderFields(convertONNXToMWN1(onnxNoInputs)).byteWindow).toBe(32)
	})
})
