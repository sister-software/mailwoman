// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { segmentByteUnits } from "#input/byte-units"
import { isMWN1Bytes } from "#mwn1/format"
import { convertSafetensorsToMWN1 } from "#tools/mwn1/safetensors"
import { WebNeuralWASMRunner } from "#web/wasm-runner"

function buildSyntheticSafetensors(tensors: Record<string, { shape: number[]; data: Float32Array }>): Uint8Array {
	const headerObj: Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }> = {}
	let offset = 0
	const chunks: Uint8Array[] = []

	for (const [name, { shape, data }] of Object.entries(tensors)) {
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
		headerObj[name] = { dtype: "F32", shape, data_offsets: [offset, offset + bytes.byteLength] }
		offset += bytes.byteLength
		chunks.push(bytes)
	}

	const headerBytes = new TextEncoder().encode(stringifyJSON(headerObj))
	const out = new Uint8Array(8 + headerBytes.byteLength + offset)
	const dv = new DataView(out.buffer)

	dv.setBigUint64(0, BigInt(headerBytes.byteLength), true)
	out.set(headerBytes, 8)

	let cursor = 8 + headerBytes.byteLength

	for (const chunk of chunks) {
		out.set(chunk, cursor)
		cursor += chunk.byteLength
	}

	return out
}

describe("convertSafetensorsToMWN1", () => {
	test("converts a safetensors byte-stem checkpoint into runnable MWN1 weights", async () => {
		const hidden = 16
		const inter = 32
		const byteEmbed = 16
		const numLabels = 3

		const fill = (n: number, scale = 0.05): Float32Array => {
			const arr = new Float32Array(n)

			for (let i = 0; i < n; i++) {
				arr[i] = (((i * 17 + 3) % 19) - 9) * scale
			}

			return arr
		}

		const ones = (n: number): Float32Array => new Float32Array(n).fill(1)
		const zeros = (n: number): Float32Array => new Float32Array(n)

		const st = buildSyntheticSafetensors({
			"byte_stem.byte_embeddings.weight": { shape: [257, byteEmbed], data: fill(257 * byteEmbed) },
			"byte_stem.convs.0.weight": { shape: [16, byteEmbed, 1], data: fill(16 * byteEmbed) },
			"byte_stem.convs.0.bias": { shape: [16], data: zeros(16) },
			"byte_stem.proj.weight": { shape: [hidden, 16], data: fill(hidden * 16) },
			"byte_stem.proj.bias": { shape: [hidden], data: zeros(hidden) },
			"input_ln.weight": { shape: [hidden], data: ones(hidden) },
			"input_ln.bias": { shape: [hidden], data: zeros(hidden) },
			"blocks.0.ln1.weight": { shape: [hidden], data: ones(hidden) },
			"blocks.0.ln1.bias": { shape: [hidden], data: zeros(hidden) },
			"blocks.0.attn.in_proj_weight": { shape: [3 * hidden, hidden], data: fill(3 * hidden * hidden) },
			"blocks.0.attn.in_proj_bias": { shape: [3 * hidden], data: zeros(3 * hidden) },
			"blocks.0.attn.rel_pos_bias.weight": { shape: [9, 2], data: fill(18) },
			"blocks.0.attn.out_proj.weight": { shape: [hidden, hidden], data: fill(hidden * hidden) },
			"blocks.0.attn.out_proj.bias": { shape: [hidden], data: zeros(hidden) },
			"blocks.0.ln2.weight": { shape: [hidden], data: ones(hidden) },
			"blocks.0.ln2.bias": { shape: [hidden], data: zeros(hidden) },
			"blocks.0.ff.0.weight": { shape: [inter, hidden], data: fill(inter * hidden) },
			"blocks.0.ff.0.bias": { shape: [inter], data: zeros(inter) },
			"blocks.0.ff.3.weight": { shape: [hidden, inter], data: fill(hidden * inter) },
			"blocks.0.ff.3.bias": { shape: [hidden], data: zeros(hidden) },
			"final_ln.weight": { shape: [hidden], data: ones(hidden) },
			"final_ln.bias": { shape: [hidden], data: zeros(hidden) },
			"classifier.weight": { shape: [numLabels, hidden], data: fill(numLabels * hidden) },
			"classifier.bias": { shape: [numLabels], data: zeros(numLabels) },
		})

		const configJSON = stringifyJSON({
			hidden_size: hidden,
			num_hidden_layers: 1,
			num_attention_heads: 2,
			intermediate_size: inter,
			max_position_embeddings: 16,
			byte_window: 8,
			byte_kernel_sizes: [1],
			use_rel_pos_bias: true,
			rel_pos_max_dist: 4,
		})

		const mwn1 = convertSafetensorsToMWN1(configJSON, st)
		expect(isMWN1Bytes(mwn1)).toBe(true)

		const runner = await WebNeuralWASMRunner.fromBytes(mwn1)
		const units = segmentByteUnits("10 Main St")
		const out = await runner.inferByteStem(units, 8)

		expect(out.logits).toHaveLength(units.length)
		expect(out.numLabels).toBe(numLabels)
		expect(out.logits.every((row) => row.every((v) => Number.isFinite(v)))).toBe(true)

		await runner.release()
	})
})
