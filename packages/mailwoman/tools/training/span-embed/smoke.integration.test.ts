// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * End-to-end local CPU smoke test for `span-embed` (zero GPU spend).
 *
 * Trains `trainer train-embed --device cpu` for 2 steps on 16 synthetic pairs, packs `MWN1`,
 * builds a version-bound `RBQ1` index, queries top-K, and verifies parser -> retriever -> parser parity.
 */

import { mulberry32 } from "@mailwoman/core/math/random"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import { openRaBitQIndex } from "@mailwoman/neural/rabitq/codec"
import { convertSafetensorsToMWN1 } from "@mailwoman/neural/tools/mwn1/safetensors"
import { WebNeuralWASMInstance, WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import { readLocalBuffer, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath, workspacePath } from "@mailwoman/platform-node/paths"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { buildSpanEmbedRaBitQIndex } from "#tools/training/span-embed/rabitq-index"

const HAS_LOCAL_LIBTORCH = await pathExists(repoRootPath(".cache", "libtorch"))

function buildSyntheticParserMWN1(seed = 2026): Uint8Array<ArrayBuffer> {
	const hidden = 32
	const numLayers = 1
	const numHeads = 2
	const intermediate = 64
	const byteEmbed = 16
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4
	const numLabels = 5

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: 257,
		byteEmbedDim: byteEmbed,
		byteWindow: 16,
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
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(seed)
	const nextByte = () => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0) => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number) => {
		const arr = new Uint8Array(d0 * d1)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = 100 + (nextByte() % 56)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null) => {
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

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, 257, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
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
	pushI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	pushF32(MWN1TensorID.ClassifierBias, 0, numLabels)

	return packMWN1(config, tensors)
}

async function resolveOpenSourceTrainerBinary(): Promise<string> {
	const debugBin = repoRootPath("target", "debug", "trainer")

	if (await pathExists(debugBin)) {
		try {
			const res = await runFile(debugBin.toString(), ["authorize"], { cwd: repoRootPath().toString() })

			if (res.stdout.includes("AGPL-3.0-only")) {
				return debugBin.toString()
			}
		} catch {
			// A prior `--features commercial` test build refuses without a grant.
			// Rebuild the open-source binary below.
		}
	}

	await runFile("cargo", ["build", "--locked", "-p", "trainer-cli"], { cwd: repoRootPath().toString() })

	return debugBin.toString()
}

function buildSyntheticEmbedMWN1(seed = 4079): Uint8Array<ArrayBuffer> {
	const hidden = 32
	const numLayers = 1
	const numHeads = 2
	const intermediate = 64
	const byteEmbed = 16
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4
	const embeddingDim = 16

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.EmbeddingHead | MWN1Flag.EmbeddingL2Norm,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: 257,
		byteEmbedDim: byteEmbed,
		byteWindow: 16,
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
		numLabels: 0,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
		embeddingDim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(seed)
	const nextByte = () => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0) => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number) => {
		const arr = new Uint8Array(d0 * d1)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = 100 + (nextByte() % 56)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null) => {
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

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, 257, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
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
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, embeddingDim, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, embeddingDim)

	return packMWN1(config, tensors)
}

describe("span-embed CPU end-to-end smoke pipeline (zero GPU spend)", () => {
	test("MWN1 embed -> RBQ1 top-K -> parser->retriever->parser parity in shared WASM instance", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const parserMWN1 = buildSyntheticParserMWN1(2026)
		const spanEmbedMWN1 = buildSyntheticEmbedMWN1(4079)

		using instance = await WebNeuralWASMInstance.create({ wasmBytes })
		const parserRunner = await WebNeuralWASMRunner.fromBytes(parserMWN1, { wasmInstance: instance })
		const embedRunner = await WebNeuralWASMRunner.fromBytes(spanEmbedMWN1, { wasmInstance: instance })

		try {
			const probeUnits = segmentByteUnits("15860 NE One Microwsoft Way Redmund WA")
			const parserBefore = await parserRunner.inferByteStem(probeUnits, 16)

			const candidates = [
				{ recordID: 2000, text: "Kurfürstendamm Berlin" },
				{ recordID: 2001, text: "Redmond WA" },
				{ recordID: 2002, text: "Tokyo Japan" },
				{ recordID: 2003, text: "Rue de Rivoli Paris" },
			]

			const built = await buildSpanEmbedRaBitQIndex({
				mwn1Bytes: spanEmbedMWN1,
				candidates,
				bitDepth: 2,
				compareBitDepths: [1, 2],
				k: 3,
				wasmInstance: instance,
			})

			const queryVec = await embedRunner.embedByteStem(segmentByteUnits("Kurfürstendamm Berlin"), 16)
			const index = openRaBitQIndex(built.blob, built.expectedBinding, built.rotation)
			const topK = index.search(queryVec, 3)

			expect(topK).toHaveLength(3)
			expect(topK[0]!.recordID).toBe(0)
			expect(built.sidecar.getByOrdinal(topK[0]!.recordID)?.fullID).toBe("wof:2000")

			const parserAfter = await parserRunner.inferByteStem(probeUnits, 16)

			expect(parserAfter.logits).toHaveLength(parserBefore.logits.length)

			for (let t = 0; t < parserBefore.logits.length; t++) {
				expect(Array.from(parserAfter.logits[t]!)).toEqual(Array.from(parserBefore.logits[t]!))
			}
		} finally {
			await Promise.all([parserRunner.release(), embedRunner.release()])
		}
	})

	test.runIf(HAS_LOCAL_LIBTORCH)(
		"trainer train-embed --device cpu -> pack MWN1 -> neural-infer -> RBQ1 top-K -> parser->retriever->parser parity",
		async () => {
			const trainerBin = await resolveOpenSourceTrainerBinary()

			await using scratch = await temporaryDirectory("span-embed-smoke-")
			const pairsPath = scratch.path("pairs.jsonl").toString()
			const manifestPath = scratch.path("MANIFEST.json").toString()
			const configPath = scratch.path("config.json").toString()
			const outDir = scratch.path("run").toString()

			const rawPairs: ReadonlyArray<[string, string, string[]]> = [
				["Ku'damm Berlin", "Kurfürstendamm Berlin", ["Karl-Marx-Allee Berlin", "Friedrichstraße Berlin"]],
				["Redmund WA", "Redmond WA", ["Bellevue WA", "Kirkland WA"]],
				["15860 NE One Microwsoft", "15860 NE One Microsoft Way", ["15860 NE Oak Ave", "15860 SW Main St"]],
				["Москва", "Moscow", ["Minsk", "Kazan"]],
				["東京都", "Tokyo", ["Osaka", "Kyoto"]],
				["서울특별시", "Seoul", ["Busan", "Incheon"]],
				["München", "Munich", ["Münster", "Mainz"]],
				["القاهرة", "Cairo", ["Alexandria", "Giza"]],
				["Oak St 98052", "Oak Street 98052", ["Oak Ave 98052", "Elm St 98052"]],
				["5th Ave 10001", "5th Avenue 10001", ["6th Ave 10001", "4th Ave 10001"]],
				["Rue Rivoli Paris", "Rue de Rivoli Paris", ["Rue de Rennes Paris", "Rue de Rome Paris"]],
				["Bygdøy Allé", "Bygdøy allé Oslo", ["Storgata Oslo", "Akersveien Oslo"]],
				["Genève", "Geneva", ["Lausanne", "Zurich"]],
				["Köln", "Cologne", ["Bonn", "Düsseldorf"]],
				["Wien", "Vienna", ["Graz", "Linz"]],
				["Praha", "Prague", ["Brno", "Plzeň"]],
			]

			await writeLocalTextFile(
				`${rawPairs
					.map(([query, positive, negatives], idx) =>
						stringifyJSON({
							pairID: `smoke:${idx}`,
							groupID: `smoke-grp:${idx}`,
							query,
							positive,
							negatives,
							source: "synthetic-smoke",
							license: "CC0-1.0",
							country: "ZZ",
							script: "Latin",
						})
					)
					.join("\n")}\n`,
				pairsPath
			)

			await writeLocalJSONFile({ lineage: "zero-odbl", pairCount: rawPairs.length }, manifestPath)

			await writeLocalJSONFile(
				{
					model: {
						hidden_size: 32,
						num_hidden_layers: 1,
						num_attention_heads: 2,
						intermediate_size: 64,
						max_position_embeddings: 32,
						hidden_dropout_prob: 0,
						byte_embed_dim: 16,
						byte_kernel_sizes: [1, 3],
						byte_window: 16,
						use_rel_pos_bias: true,
						rel_pos_max_dist: 8,
						embedding_dim: 16,
						embedding_l2_norm: true,
						matryoshka_dims: [8, 16],
					},
					data: {
						pairs_path: pairsPath,
						manifest_path: manifestPath,
						max_seq_len: 24,
						max_hard_negatives: 2,
					},
					train: {
						output_dir: outDir,
						max_steps: 2,
						batch_size: 8,
						learning_rate: 1e-3,
						warmup_steps: 1,
						weight_decay: 0,
						temperature: 0.05,
						max_grad_norm: 1,
						seed: 42,
						save_every_steps: 2,
						log_every_steps: 1,
						bf16: false,
					},
				},
				configPath
			)

			await runFile(trainerBin, ["train-embed", configPath, "--device", "cpu", "--threads", "2"], {
				cwd: repoRootPath().toString(),
			})

			const finalDir = resolvePath(outDir, "final")
			const configText = await readLocalTextFile(resolvePath(finalDir, "config.json"))
			const stBytes = new Uint8Array(await readLocalBuffer(resolvePath(finalDir, "model.safetensors")))
			const spanEmbedMWN1 = convertSafetensorsToMWN1(configText, stBytes)
			const parsedEmbed = readMWN1(spanEmbedMWN1)

			expect(parsedEmbed.config.numLabels).toBe(0)
			expect(parsedEmbed.config.embeddingDim).toBe(16)
			expect(parsedEmbed.config.flags & MWN1Flag.EmbeddingHead).toBe(MWN1Flag.EmbeddingHead)
			expect(parsedEmbed.config.flags & MWN1Flag.EmbeddingL2Norm).toBe(MWN1Flag.EmbeddingL2Norm)

			const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
			const parserMWN1 = buildSyntheticParserMWN1(2026)

			using instance = await WebNeuralWASMInstance.create({ wasmBytes })
			const parserRunner = await WebNeuralWASMRunner.fromBytes(parserMWN1, { wasmInstance: instance })
			const embedRunner = await WebNeuralWASMRunner.fromBytes(spanEmbedMWN1, { wasmInstance: instance })

			try {
				const probeUnits = segmentByteUnits("15860 NE One Microwsoft Way Redmund WA")
				const parserBefore = await parserRunner.inferByteStem(probeUnits, 16)
				const candidates = rawPairs.map(([, positive], idx) => ({ recordID: 1000 + idx, text: positive }))

				const built = await buildSpanEmbedRaBitQIndex({
					mwn1Bytes: spanEmbedMWN1,
					candidates,
					bitDepth: 2,
					compareBitDepths: [1, 2, 4],
					k: 4,
					wasmInstance: instance,
				})

				const queryVec = await embedRunner.embedByteStem(segmentByteUnits("Kurfürstendamm Berlin"), 16)
				const index = openRaBitQIndex(built.blob, built.expectedBinding, built.rotation)
				const topK = index.search(queryVec, 4)

				expect(topK).toHaveLength(4)
				expect(topK[0]!.recordID).toBe(0)
				expect(built.sidecar.getByOrdinal(topK[0]!.recordID)?.fullID).toBe("wof:1000")

				const parserAfter = await parserRunner.inferByteStem(probeUnits, 16)

				expect(parserAfter.logits).toHaveLength(parserBefore.logits.length)

				for (let t = 0; t < parserBefore.logits.length; t++) {
					expect(Array.from(parserAfter.logits[t]!)).toEqual(Array.from(parserBefore.logits[t]!))
				}
			} finally {
				await Promise.all([parserRunner.release(), embedRunner.release()])
			}
		},
		120_000
	)
})
