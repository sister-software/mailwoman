// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests what `packageHasBinaries` accepts and which half-materialized directories it refuses.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { packageHasBinaries, readRequiredChannels } from "#weights/channels"

async function weightsPackage(files: Record<string, string>, card?: Record<string, unknown>) {
	const directory = await temporaryDirectory("weights-channels-")

	for (const [name, content] of Object.entries(files)) {
		await writeLocalTextFile(content, resolvePath(directory.path, name))
	}

	if (card) {
		await writeLocalJSONFile(card, resolvePath(directory.path, "model-card.json"))
	}

	return directory.moveWith({ directory: directory.path })
}

describe("readRequiredChannels", () => {
	it("reads a card that declares span_mode postal", async () => {
		await using pkg = await weightsPackage({}, { requires: { anchor: { required: true, span_mode: "postal" } } })

		const channels = await readRequiredChannels(resolvePath(pkg.directory, "model-card.json"))

		expect(channels?.anchor?.span_mode).toBe("postal")
	})

	it("refuses a span mode the loader doesn't know", async () => {
		await using pkg = await weightsPackage({}, { requires: { anchor: { required: true, span_mode: "regex" } } })

		await expect(readRequiredChannels(resolvePath(pkg.directory, "model-card.json"))).rejects.toThrow(
			/"alnum-run", "shaped" or "postal"/
		)
	})

	it("reads the query-shape generation a card declares, and leaves it absent otherwise", async () => {
		await using postal = await weightsPackage({}, { requires: { query_shape: "postal" } })
		await using bare = await weightsPackage({}, { requires: { anchor: { required: false } } })

		expect((await readRequiredChannels(resolvePath(postal.directory, "model-card.json")))?.query_shape).toBe("postal")
		expect((await readRequiredChannels(resolvePath(bare.directory, "model-card.json")))?.query_shape).toBeUndefined()
	})

	it("refuses a query-shape generation it doesn't know", async () => {
		await using pkg = await weightsPackage({}, { requires: { query_shape: "v2" } })

		await expect(readRequiredChannels(resolvePath(pkg.directory, "model-card.json"))).rejects.toThrow(/"postal"/)
	})
})

describe("packageHasBinaries", () => {
	it("accepts a byte-stem package on model.onnx alone", async () => {
		await using pkg = await weightsPackage({ "model.onnx": "onnx" })

		await expect(packageHasBinaries(pkg.directory)).resolves.toBe(true)
	})

	it("accepts a char package whose card declares the vocabulary it ships", async () => {
		await using pkg = await weightsPackage(
			{ "model.onnx": "onnx", "char-vocab.json": "{}" },
			{ encoder: "char", char_vocab: "char-vocab.json", max_units: 64, max_unit_width: 4, char_ctx: 8 }
		)

		await expect(packageHasBinaries(pkg.directory)).resolves.toBe(true)
	})

	it("refuses a character vocabulary whose card does not declare a char encoder", async () => {
		// A half-materialized overlay has the model and vocabulary link,
		// but its card omits the encoder declaration.
		// A `false` return value loads it as a Latin model.
		// A bare kanji line then parses as one locality.
		await using pkg = await weightsPackage({ "model.onnx": "onnx", "char-vocab.json": "{}" })

		await expect(packageHasBinaries(pkg.directory)).rejects.toThrow(/char-vocab\.json is present/)
	})

	it("answers false for a char package missing its vocabulary or a directory missing model.onnx", async () => {
		await using missingVocab = await weightsPackage(
			{ "model.onnx": "onnx" },
			{ encoder: "char", char_vocab: "char-vocab.json", max_units: 64, max_unit_width: 4, char_ctx: 8 }
		)

		await expect(packageHasBinaries(missingVocab.directory)).resolves.toBe(false)

		await using empty = await weightsPackage({})

		await expect(packageHasBinaries(empty.directory)).resolves.toBe(false)
	})
})
