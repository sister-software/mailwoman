// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unit tests for `resolveWeights` tokenizer handling on byte-stem and non-byte-stem cards.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { resolveWeights, weightsCachePackageDir } from "#weights"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("resolveWeights — byte-stem tokenizer handling", () => {
	it("resolves an explicit byte-stem model without tokenizer.model on disk", async () => {
		const dir = fixtures.use(await temporaryDirectory("weights-bytestem-explicit-")).path

		await writeLocalTextFile("fake-onnx", dir("model.onnx"))
		await writeLocalJSONFile({ encoder: "byte-stem", byte_window: 48, max_length: 128 }, dir("model-card.json"))

		const withoutTokenizer = await resolveWeights({
			modelPath: dir("model.onnx"),
			modelCardPath: dir("model-card.json"),
		})

		expect(withoutTokenizer.encoder).toEqual({ kind: "byte-stem", byteWindow: 48, maxLength: 128 })
		expect(withoutTokenizer.modelPath).toBe(dir("model.onnx").toString())

		const withMissingTokenizer = await resolveWeights({
			modelPath: dir("model.onnx"),
			tokenizerPath: dir("missing-tokenizer.model"),
			modelCardPath: dir("model-card.json"),
		})

		expect(withMissingTokenizer.encoder.kind).toBe("byte-stem")
		expect(withMissingTokenizer.modelPath).toBe(dir("model.onnx").toString())
	})

	it("resolves a byte-stem weights cache containing no tokenizer.model file", async () => {
		const cacheRoot = fixtures.use(await temporaryDirectory("weights-bytestem-cache-")).path
		const pkgDir = weightsCachePackageDir(cacheRoot, "en-us")

		await makeDirectories(pkgDir)
		await writeLocalTextFile("fake-onnx", pkgDir("model.onnx"))
		await writeLocalJSONFile({ encoder: "byte-stem", byte_window: 48, max_length: 128 }, pkgDir("model-card.json"))

		const resolved = await resolveWeights({ locale: "en-US", cacheRoot })

		expect(resolved.source).toBe("cache:@mailwoman/neural-weights-en-us")
		expect(resolved.encoder).toEqual({ kind: "byte-stem", byteWindow: 48, maxLength: 128 })
		expect(resolved.modelPath).toBe(pkgDir("model.onnx").toString())
	})

	it("still throws when a non-byte-stem card receives a non-existent explicit tokenizerPath", async () => {
		const dir = fixtures.use(await temporaryDirectory("weights-char-missing-tok-")).path

		await writeLocalTextFile("fake-onnx", dir("model.onnx"))
		await writeLocalTextFile("{}", dir("char-vocab.json"))

		await writeLocalJSONFile(
			{ encoder: "char", char_vocab: "char-vocab.json", max_units: 64, max_unit_width: 4, char_ctx: 2 },
			dir("model-card.json")
		)

		await expect(
			resolveWeights({
				modelPath: dir("model.onnx"),
				tokenizerPath: dir("no-such-tokenizer.model"),
				charVocabPath: dir("char-vocab.json"),
				modelCardPath: dir("model-card.json"),
			})
		).rejects.toThrow(/Explicit tokenizerPath does not exist/)
	})
})
