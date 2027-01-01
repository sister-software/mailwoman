// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A split release's encoder plus its embedding rows reproduces the unsplit graph in the Node runner.
 *
 *   The fixture's `model.onnx` is a frozen 64 x 8 int8-shaped graph. `trainer-export split-embeddings` writes the
 *   other three files from it, and `packages/trainer/crates/trainer-export/tests/export.rs` checks that by bytes.
 */

import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, test } from "vitest"

import { ANCHOR_FEATURE_DIM, anchorFeatureVector, LEGACY_ANCHOR_FEATURE_DIM } from "#channels/anchor-inference"
import { openEmbeddingTable } from "#embedding/file"
import { segmentByteUnits } from "#input/byte-units"
import { packSoftChannelFeeds } from "#onnx/feeds"
import { ONNXRunner } from "#onnx/runner"

const fixture = (name: string) => resolvePackagePath("@mailwoman/neural", "test", "fixtures", "split-embeddings", name)

describe("ONNXRunner over a split release", () => {
	const tokenIDs = [5, 41, 0, 63, 6, 6, 17]

	test("matches the unsplit graph with the hot subset and range reads", async () => {
		const unsplit = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("model.onnx"))), {
			fixedSeqLen: 16,
		})

		const embeddings = await openEmbeddingTable(fixture("embeddings.rows"), fixture("embeddings-hot.bin"))
		const residentBefore = embeddings.residentRows

		const split = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("encoder.onnx"))), {
			fixedSeqLen: 16,
			embeddings,
		})

		const expected = await unsplit.infer(tokenIDs)
		const actual = await split.infer(tokenIDs)

		expect(actual.logits).toEqual(expected.logits)
		expect(embeddings.rangeReads).toBeGreaterThan(0)
		expect(embeddings.residentRows).toBeGreaterThan(residentBefore)
	})

	test("matches the unsplit graph from the full row file alone", async () => {
		const unsplit = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("model.onnx"))), {
			fixedSeqLen: 16,
		})

		const embeddings = await openEmbeddingTable(fixture("embeddings.rows"))

		const split = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("encoder.onnx"))), {
			fixedSeqLen: 16,
			embeddings,
		})

		expect((await split.infer(tokenIDs)).logits).toEqual((await unsplit.infer(tokenIDs)).logits)
		expect(embeddings.rangeReads).toBe(0)
	})

	test("refuses a split graph without an embedding table", async () => {
		const split = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("encoder.onnx"))), {
			fixedSeqLen: 16,
		})

		await expect(split.infer(tokenIDs)).rejects.toThrow(/inputs_embeds/)
	})

	test("produces identical logits when optional heads are excluded via runOpts", async () => {
		const unsplit = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(fixture("model.onnx"))), {
			fixedSeqLen: 16,
		})

		const full = await unsplit.infer(tokenIDs)

		const masked = await unsplit.infer(tokenIDs, null, null, null, undefined, {
			includeSpanScores: false,
			includeAddressSystemLogits: false,
			includeOutcomeLogits: false,
			includeGrammarLogits: false,
		})

		expect(masked.logits).toEqual(full.logits)
		expect(masked.spanScores).toBeNull()
		expect(masked.addressSystemLogits).toBeNull()
	})

	test("packSoftChannelFeeds enforces declared anchor_features width and throws on mismatch", () => {
		const vec11 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, LEGACY_ANCHOR_FEATURE_DIM)
		const vec36 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, ANCHOR_FEATURE_DIM)

		const ok11 = packSoftChannelFeeds(
			["anchor_features", "anchor_confidence"],
			null,
			1,
			{ features: [vec11], confidence: [1] },
			null,
			null,
			undefined,
			{ anchor_features: 11 }
		)

		expect(ok11[0]![1].dims).toEqual([1, 1, 11])

		expect(() =>
			packSoftChannelFeeds(
				["anchor_features", "anchor_confidence"],
				null,
				1,
				{ features: [vec36], confidence: [1] },
				null,
				null,
				undefined,
				{ anchor_features: 11 }
			)
		).toThrow(/anchor_features.*supplied 36, model expects 11/)
	})

	test("shipped ONNXRunner reports inputWidth for anchor_features, accepts matching anchor width, and throws on mismatch", async () => {
		const modelPath = resolvePackagePath("@mailwoman/neural-weights-en-us", "model.onnx")
		const cardPath = resolvePackagePath("@mailwoman/neural-weights-en-us", "model-card.json")

		if (!(await pathExists(modelPath))) return

		const card = await readLocalJSONFile<{ byte_window?: number }>(cardPath)
		const byteWindow = card.byte_window ?? 32

		const runner = await ONNXRunner.fromBytes(new Uint8Array(await readLocalBuffer(modelPath)), {
			fixedSeqLen: null,
			maxSequenceLength: 128,
		})

		const anchorDim = await runner.inputWidth("anchor_features")

		expect([LEGACY_ANCHOR_FEATURE_DIM, ANCHOR_FEATURE_DIM]).toContain(anchorDim)

		const wrongDim = anchorDim === ANCHOR_FEATURE_DIM ? LEGACY_ANCHOR_FEATURE_DIM : ANCHOR_FEATURE_DIM
		const units = segmentByteUnits("Washington DC 20500")
		const goodVec = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, anchorDim!)
		const wrongVec = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, wrongDim)
		const goodZero = new Array<number>(anchorDim!).fill(0)
		const wrongZero = new Array<number>(wrongDim).fill(0)

		const out = await runner.inferByteStem(units, byteWindow, {
			features: units.map((_, i) => (i === 2 ? goodVec : goodZero)),
			confidence: units.map((_, i) => (i === 2 ? 1 : 0)),
		})

		expect(out.logits).toHaveLength(units.length)

		await expect(
			runner.inferByteStem(units, byteWindow, {
				features: units.map((_, i) => (i === 2 ? wrongVec : wrongZero)),
				confidence: units.map((_, i) => (i === 2 ? 1 : 0)),
			})
		).rejects.toThrow(new RegExp(`anchor_features.*supplied ${wrongDim}, model expects ${anchorDim}`))
	}, 30_000)
})
