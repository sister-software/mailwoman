// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, test } from "vitest"

import { segmentByteUnits } from "#input/byte-units"
import { readMWN1 } from "#mwn1/corruption"
import { MWN1Flag, MWN1TensorID } from "#mwn1/format"
import { convertSafetensorsToMWN1 } from "#tools/mwn1/safetensors"
import { WebNeuralWASMInstance, WebNeuralWASMRunner } from "#web/wasm-runner"

function encodeSafetensors(tensors: ReadonlyArray<{ name: string; shape: number[]; data: Float32Array }>): Uint8Array {
	const headerObj: Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }> = {}
	let offset = 0

	for (const t of tensors) {
		const len = t.data.byteLength

		headerObj[t.name] = { dtype: "F32", shape: t.shape, data_offsets: [offset, offset + len] }
		offset += len
	}

	const headerBytes = new TextEncoder().encode(stringifyJSON(headerObj))
	const total = 8 + headerBytes.byteLength + offset
	const out = new Uint8Array(total)
	const dv = new DataView(out.buffer)

	dv.setBigUint64(0, BigInt(headerBytes.byteLength), true)
	out.set(headerBytes, 8)

	let cursor = 8 + headerBytes.byteLength

	for (const t of tensors) {
		const raw = new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength)

		out.set(raw, cursor)
		cursor += raw.byteLength
	}

	return out
}

function buildSyntheticSafetensorsModel(opts: {
	hidden: number
	numLayers: number
	numHeads: number
	intermediate: number
	byteEmbed: number
	byteKernels: number[]
	relPosMaxDist: number
	numLabels: number
	embeddingDim: number
	v14?: boolean
	seed: number
}): { configText: string; stBytes: Uint8Array } {
	const rand = mulberry32(opts.seed)

	const fill = (len: number, scale = 0.2): Float32Array => {
		const arr = new Float32Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = (rand() - 0.5) * scale
		}

		return arr
	}

	const ones = (len: number): Float32Array => new Float32Array(len).fill(1)
	const zeros = (len: number): Float32Array => new Float32Array(len)

	const perKernel = Math.max(1, Math.floor(opts.hidden / opts.byteKernels.length))
	const stemWidth = perKernel * opts.byteKernels.length

	const tensors: Array<{ name: string; shape: number[]; data: Float32Array }> = [
		{ name: "byte_stem.byte_embeddings.weight", shape: [257, opts.byteEmbed], data: fill(257 * opts.byteEmbed) },
	]

	for (let i = 0; i < opts.byteKernels.length; i++) {
		const k = opts.byteKernels[i]!

		tensors.push(
			{
				name: `byte_stem.convs.${i}.weight`,
				shape: [perKernel, opts.byteEmbed, k],
				data: fill(perKernel * opts.byteEmbed * k),
			},
			{ name: `byte_stem.convs.${i}.bias`, shape: [perKernel], data: zeros(perKernel) }
		)
	}

	tensors.push(
		{ name: "byte_stem.proj.weight", shape: [opts.hidden, stemWidth], data: fill(opts.hidden * stemWidth) },
		{ name: "byte_stem.proj.bias", shape: [opts.hidden], data: zeros(opts.hidden) },
		{ name: "input_ln.weight", shape: [opts.hidden], data: ones(opts.hidden) },
		{ name: "input_ln.bias", shape: [opts.hidden], data: zeros(opts.hidden) }
	)

	for (let l = 0; l < opts.numLayers; l++) {
		tensors.push(
			{ name: `blocks.${l}.ln1.weight`, shape: [opts.hidden], data: ones(opts.hidden) },
			{ name: `blocks.${l}.ln1.bias`, shape: [opts.hidden], data: zeros(opts.hidden) },
			{
				name: `blocks.${l}.attn.in_proj_weight`,
				shape: [3 * opts.hidden, opts.hidden],
				data: fill(3 * opts.hidden * opts.hidden),
			},
			{ name: `blocks.${l}.attn.in_proj_bias`, shape: [3 * opts.hidden], data: zeros(3 * opts.hidden) },
			{
				name: `blocks.${l}.attn.rel_pos_bias.weight`,
				shape: [2 * opts.relPosMaxDist + 1, opts.numHeads],
				data: fill((2 * opts.relPosMaxDist + 1) * opts.numHeads, 0.05),
			},
			{
				name: `blocks.${l}.attn.out_proj.weight`,
				shape: [opts.hidden, opts.hidden],
				data: fill(opts.hidden * opts.hidden),
			},
			{ name: `blocks.${l}.attn.out_proj.bias`, shape: [opts.hidden], data: zeros(opts.hidden) },
			{ name: `blocks.${l}.ln2.weight`, shape: [opts.hidden], data: ones(opts.hidden) },
			{ name: `blocks.${l}.ln2.bias`, shape: [opts.hidden], data: zeros(opts.hidden) },
			{
				name: `blocks.${l}.ff.0.weight`,
				shape: [opts.intermediate, opts.hidden],
				data: fill(opts.intermediate * opts.hidden),
			},
			{ name: `blocks.${l}.ff.0.bias`, shape: [opts.intermediate], data: zeros(opts.intermediate) },
			{
				name: `blocks.${l}.ff.3.weight`,
				shape: [opts.hidden, opts.intermediate],
				data: fill(opts.hidden * opts.intermediate),
			},
			{ name: `blocks.${l}.ff.3.bias`, shape: [opts.hidden], data: zeros(opts.hidden) }
		)
	}

	tensors.push(
		{ name: "final_ln.weight", shape: [opts.hidden], data: ones(opts.hidden) },
		{ name: "final_ln.bias", shape: [opts.hidden], data: zeros(opts.hidden) }
	)

	if (opts.numLabels > 0) {
		tensors.push(
			{ name: "classifier.weight", shape: [opts.numLabels, opts.hidden], data: fill(opts.numLabels * opts.hidden) },
			{ name: "classifier.bias", shape: [opts.numLabels], data: zeros(opts.numLabels) }
		)
	}

	if (opts.embeddingDim > 0) {
		tensors.push(
			{
				name: "embedding_proj.weight",
				shape: [opts.embeddingDim, opts.hidden],
				data: fill(opts.embeddingDim * opts.hidden),
			},
			{ name: "embedding_proj.bias", shape: [opts.embeddingDim], data: zeros(opts.embeddingDim) }
		)
	}

	if (opts.v14) {
		tensors.push(
			{ name: "byte_stem.case_embeddings.weight", shape: [6, opts.byteEmbed], data: fill(6 * opts.byteEmbed) },
			{
				name: "byte_stem.boundary_embeddings.weight",
				shape: [17, opts.byteEmbed],
				data: fill(17 * opts.byteEmbed),
			},
			{ name: "environment_head.weight", shape: [8, opts.hidden], data: fill(8 * opts.hidden) },
			{ name: "environment_head.bias", shape: [8], data: zeros(8) }
		)
	}

	const configText = stringifyJSON({
		hidden_size: opts.hidden,
		num_hidden_layers: opts.numLayers,
		num_attention_heads: opts.numHeads,
		intermediate_size: opts.intermediate,
		max_position_embeddings: 32,
		...(opts.v14 ? {} : { byte_window: 16 }),
		byte_kernel_sizes: opts.byteKernels,
		use_rel_pos_bias: true,
		rel_pos_max_dist: opts.relPosMaxDist,
		num_labels: opts.numLabels,
		use_embedding_head: opts.embeddingDim > 0,
		embedding_dim: opts.embeddingDim,
		embedding_l2_norm: opts.embeddingDim > 0,
		...(opts.v14 ? { use_case_boundary_markers: true, use_environment_head: true } : {}),
	})

	return { configText, stBytes: encodeSafetensors(tensors) }
}

describe("convertSafetensorsToMWN1 for encoder-only span-embed", () => {
	test("packs encoder-only span-embed (num_labels=0) and verifies parser -> retriever -> parser parity in shared WASM instance", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))

		const parserSt = buildSyntheticSafetensorsModel({
			hidden: 32,
			numLayers: 1,
			numHeads: 2,
			intermediate: 64,
			byteEmbed: 16,
			byteKernels: [1, 3],
			relPosMaxDist: 4,
			numLabels: 7,
			embeddingDim: 0,
			seed: 11,
		})

		const embedSt = buildSyntheticSafetensorsModel({
			hidden: 32,
			numLayers: 2,
			numHeads: 2,
			intermediate: 64,
			byteEmbed: 16,
			byteKernels: [1, 3],
			relPosMaxDist: 4,
			numLabels: 0,
			embeddingDim: 16,
			seed: 22,
		})

		const parserMWN1 = convertSafetensorsToMWN1(parserSt.configText, parserSt.stBytes)
		const embedMWN1 = convertSafetensorsToMWN1(embedSt.configText, embedSt.stBytes)

		const parsedEmbed = readMWN1(embedMWN1)

		expect(parsedEmbed.config.numLabels).toBe(0)
		expect(parsedEmbed.config.embeddingDim).toBe(16)
		expect(parsedEmbed.config.flags & MWN1Flag.EmbeddingHead).toBe(MWN1Flag.EmbeddingHead)
		expect(parsedEmbed.config.flags & MWN1Flag.EmbeddingL2Norm).toBe(MWN1Flag.EmbeddingL2Norm)
		expect(parsedEmbed.tensors.some((t) => t.id === MWN1TensorID.ClassifierWeight)).toBe(false)
		expect(parsedEmbed.tensors.some((t) => t.id === MWN1TensorID.EmbeddingProjWeight)).toBe(true)

		using instance = await WebNeuralWASMInstance.create({ wasmBytes })
		const parserRunner = await WebNeuralWASMRunner.fromBytes(parserMWN1, { wasmInstance: instance })
		const embedRunner = await WebNeuralWASMRunner.fromBytes(embedMWN1, { wasmInstance: instance })

		try {
			const units = segmentByteUnits("Ku'damm Berlin 10719")
			const before = await parserRunner.inferByteStem(units, 16)
			const embedding = await embedRunner.embedByteStem(units, 16)
			const after = await parserRunner.inferByteStem(units, 16)

			expect(embedding).toHaveLength(16)
			const norm = Math.hypot(...embedding)
			expect(norm).toBeCloseTo(1, 5)

			// Parser -> retriever -> parser parity must hold bit-for-bit on the shared WASM instance.
			expect(after.logits).toHaveLength(before.logits.length)

			for (let t = 0; t < before.logits.length; t++) {
				expect(Array.from(after.logits[t]!)).toEqual(Array.from(before.logits[t]!))
			}
		} finally {
			await Promise.all([parserRunner.release(), embedRunner.release()])
		}
	})

	test("packs v14 case/boundary embeddings, environment head, and aligned config defaults", () => {
		const v14St = buildSyntheticSafetensorsModel({
			hidden: 32,
			numLayers: 1,
			numHeads: 2,
			intermediate: 64,
			byteEmbed: 16,
			byteKernels: [1, 3],
			relPosMaxDist: 4,
			numLabels: 7,
			embeddingDim: 0,
			v14: true,
			seed: 33,
		})

		const mwn1 = convertSafetensorsToMWN1(v14St.configText, v14St.stBytes)
		const parsed = readMWN1(mwn1)

		expect(parsed.config.byteWindow).toBe(48)
		expect(parsed.config.countryAmbiguousScale).toBe(1)
		expect(parsed.config.flags & MWN1Flag.CaseEmbeddings).toBe(MWN1Flag.CaseEmbeddings)
		expect(parsed.config.flags & MWN1Flag.BoundaryEmbeddings).toBe(MWN1Flag.BoundaryEmbeddings)
		expect(parsed.config.flags & MWN1Flag.EnvironmentHead).toBe(MWN1Flag.EnvironmentHead)
		expect(parsed.tensors.some((t) => t.id === MWN1TensorID.CaseEmbeddingsWeight)).toBe(true)
		expect(parsed.tensors.some((t) => t.id === MWN1TensorID.BoundaryEmbeddingsWeight)).toBe(true)
		expect(parsed.tensors.some((t) => t.id === MWN1TensorID.EnvironmentHeadWeight)).toBe(true)
		expect(parsed.tensors.some((t) => t.id === MWN1TensorID.EnvironmentHeadBias)).toBe(true)
	})
})
