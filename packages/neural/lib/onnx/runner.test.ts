// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A split release's encoder plus its embedding rows reproduces the unsplit graph in the Node runner.
 *
 *   The fixture's `model.onnx` is a frozen 64 x 8 int8-shaped graph. `trainer-export split-embeddings` writes the
 *   other three files from it, and `packages/trainer/crates/trainer-export/tests/export.rs` checks that by bytes.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { describe, expect, test } from "vitest"

import { openEmbeddingTable } from "#embedding/file"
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
})
