// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests the character path through the runtime: the card's `encoder` block, weights resolution without a
 *   tokenizer, the char feed packer and a classifier that encodes per code point, feeds
 *   `inferChars`, and skips the SentencePiece word-consistency repair that folds a whitespace-free
 *   Japanese address into one municipality span.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { NeuralAddressClassifier, type NeuralRunner } from "#classifier"
import { DEFAULT_BYTE_WINDOW, DEFAULT_MAX_BYTE_UNITS } from "#input/byte-units"
import { scriptFamilyBase } from "#input/char-encoder"
import { packCharFeed } from "#onnx-runner"
import { resolveWeights, weightsCachePackageDir } from "#weights"
import { readEncoderFromModelCard } from "#weights/channels"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const LABELS = [
	"O",
	"B-prefecture",
	"I-prefecture",
	"B-municipality",
	"I-municipality",
	"B-house_number",
	"I-house_number",
]

const VOCAB = { "<pad>": 0, "<unk>": 1, "1": 2, "9": 3, 京: 4, 代: 5, 区: 6, 千: 7, 田: 8, 東: 9, 都: 10 }
const INTERFACE = { maxUnits: 16, maxUnitWidth: 5, ctxChars: 2 }

async function charPackage(cardExtra: Record<string, unknown> = {}): Promise<PathBuilder> {
	const dir = fixtures.use(await temporaryDirectory("char-pkg-")).path

	await writeLocalTextFile("not-a-real-graph", dir("model.onnx"))
	await writeLocalTextFile(stringifyJSON(VOCAB), dir("char-vocab.json"))

	await writeLocalTextFile(
		stringifyJSON({
			encoder: "char",
			char_vocab: "char-vocab.json",
			max_units: INTERFACE.maxUnits,
			max_unit_width: INTERFACE.maxUnitWidth,
			char_ctx: INTERFACE.ctxChars,
			labels: LABELS,
			...cardExtra,
		}),
		dir("model-card.json")
	)

	return dir
}

describe("readEncoderFromModelCard", () => {
	it("reads a char card's vocabulary sibling and interface, and defaults an absent block to byte-stem", async () => {
		const dir = await charPackage()

		await expect(readEncoderFromModelCard(dir("model-card.json"))).resolves.toEqual({
			kind: "char",
			charVocab: "char-vocab.json",
			maxUnits: 16,
			maxUnitWidth: 5,
			ctxChars: 2,
		})

		await expect(readEncoderFromModelCard(null)).resolves.toEqual({
			kind: "byte-stem",
			byteWindow: DEFAULT_BYTE_WINDOW,
			maxLength: DEFAULT_MAX_BYTE_UNITS,
		})
	})

	it("refuses a char card missing part of the interface rather than guessing a window", async () => {
		const dir = await charPackage({ char_ctx: null })

		await expect(readEncoderFromModelCard(dir("model-card.json"))).rejects.toThrow(/char_ctx/)
	})
})

describe("resolveWeights on a char package", () => {
	it("resolves an explicit model + charVocabPath without a tokenizer and reports the vocabulary as the second binary", async () => {
		const dir = await charPackage()

		const resolved = await resolveWeights({
			modelPath: dir("model.onnx"),
			charVocabPath: dir("char-vocab.json"),
			modelCardPath: dir("model-card.json"),
		})

		expect(resolved.encoder.kind).toBe("char")
		expect(resolved.charVocabPath).toBe(dir("char-vocab.json").toString())
		expect(resolved.artifacts.map((a) => a.name)).toContain("char-vocab.json")
		expect(resolved.artifacts.map((a) => a.name)).not.toContain("tokenizer.model")
	})

	it("refuses a char card given only a tokenizerPath", async () => {
		const dir = await charPackage()

		await writeLocalTextFile("", dir("tokenizer.model"))

		await expect(
			resolveWeights({
				modelPath: dir("model.onnx"),
				tokenizerPath: dir("tokenizer.model"),
				modelCardPath: dir("model-card.json"),
			})
		).rejects.toThrow(/charVocabPath/)
	})

	it("reads an inherited graph's encoder from the base card when the overlay's card declares none", async () => {
		const cacheRoot = fixtures.use(await temporaryDirectory("char-overlay-cache-")).path
		const base = await charPackage()
		const baseDir = weightsCachePackageDir(cacheRoot, "cjk")
		const overlayDir = weightsCachePackageDir(cacheRoot, "ja-jp")

		for (const name of ["model.onnx", "char-vocab.json", "model-card.json"]) {
			await writeLocalTextFile(await readLocalTextFile(base(name)), baseDir(name))
		}

		await writeLocalTextFile(stringifyJSON({ name: "@mailwoman/neural-weights-cjk" }), baseDir("package.json"))

		await writeLocalTextFile(
			stringifyJSON({
				name: "@mailwoman/neural-weights-ja-jp",
				mailwoman: { baseWeights: "@mailwoman/neural-weights-cjk" },
			}),
			overlayDir("package.json")
		)

		await writeLocalTextFile(stringifyJSON({ locale: "ja-JP" }), overlayDir("model-card.json"))
		await writeLocalTextFile("fst", overlayDir("fst-ja-jp.bin"))

		const resolved = await resolveWeights({ locale: "ja-jp", cacheRoot })

		expect(resolved.source).toBe("cache:@mailwoman/neural-weights-ja-jp+base")
		expect(resolved.encoder.kind).toBe("char")
		expect(resolved.charVocabPath).toBe(baseDir("char-vocab.json").toString())
		expect(resolved.fstPath).toBe(overlayDir("fst-ja-jp.bin").toString())
	})
})

describe("packCharFeed", () => {
	it("packs (S, W) ids into int64 tensors and counts the real units", () => {
		const packed = packCharFeed(
			[
				[1, 2, 3],
				[4, 5, 6],
				[0, 0, 0],
			],
			[1, 1, 0]
		)

		expect(packed.charIDs.dims).toEqual([1, 3, 3])
		expect(Array.from(packed.charIDs.data)).toEqual([1n, 2n, 3n, 4n, 5n, 6n, 0n, 0n, 0n])
		expect(packed.attentionMask.dims).toEqual([1, 3])
		expect(packed.seqLen).toBe(2)
	})
})

describe("NeuralAddressClassifier on the char path", () => {
	const RAW = "東京都千代田区9"

	// Per-unit labels a char graph would emit: prefecture 東京都, municipality 千代田区, house number 9.
	const PER_UNIT = [
		"B-prefecture",
		"I-prefecture",
		"I-prefecture",
		"B-municipality",
		"I-municipality",
		"I-municipality",
		"I-municipality",
		"B-house_number",
	]

	function charRunner(seen: { charIDs: number[][][] }): NeuralRunner {
		return {
			async infer() {
				throw new Error("the char path must not call infer")
			},
			async inferChars(charIDs) {
				seen.charIDs.push(charIDs.map((row) => [...row]))
				const units = charIDs.filter((row) => row.some((id) => id !== 0)).length

				return {
					logits: Array.from({ length: units }, (_, i) => LABELS.map((label) => (label === PER_UNIT[i] ? 8 : 0))),
					numLabels: LABELS.length,
					localeLogits: null,
					addressSystemLogits: null,
					spanScores: null,
					maxSpan: null,
				}
			},
		}
	}

	it("encodes per code point, feeds inferChars, and keeps the per-unit spans the graph emitted", async () => {
		const seen = { charIDs: [] as number[][][] }

		const classifier = new NeuralAddressClassifier({
			charEncoder: { vocabulary: new Map(Object.entries(VOCAB)), interface: INTERFACE },
			runner: charRunner(seen),
			labels: LABELS,
		})

		expect(classifier.encoder).toBe("char")

		const tree = await classifier.parse(RAW)

		const walk = (node: { tag: string; value: string; children: unknown[] }): Array<[string, string]> => [
			[node.tag, node.value],
			...(node.children as Array<{ tag: string; value: string; children: unknown[] }>).flatMap(walk),
		]

		expect(seen.charIDs).toHaveLength(1)
		expect(seen.charIDs[0]).toHaveLength(INTERFACE.maxUnits)

		expect(tree.roots.flatMap(walk)).toEqual([
			["prefecture", "東京都"],
			["municipality", "千代田区"],
			["house_number", "9"],
		])
	})

	it("refuses a charEncoder beside a runner without inferChars", () => {
		expect(
			() =>
				new NeuralAddressClassifier({
					charEncoder: { vocabulary: new Map(Object.entries(VOCAB)), interface: INTERFACE },
					runner: {
						async infer() {
							return {
								logits: [],
								numLabels: 0,
								localeLogits: null,
								addressSystemLogits: null,
								spanScores: null,
								maxSpan: null,
							}
						},
					},
					labels: LABELS,
				})
		).toThrow(/inferChars/)
	})
})

describe("script-family fallback", () => {
	it("resolves ja-JP to the cjk base from the overlay rung when no ja-jp package holds binaries", async () => {
		const root = fixtures.use(await temporaryDirectory("overlay-root-")).path
		const cjk = root("cjk")

		await writeLocalTextFile("not-a-real-graph", cjk("model.onnx"))
		await writeLocalTextFile(stringifyJSON(VOCAB), cjk("char-vocab.json"))

		await writeLocalTextFile(
			stringifyJSON({
				encoder: "char",
				char_vocab: "char-vocab.json",
				max_units: 96,
				max_unit_width: 7,
				char_ctx: 3,
				labels: LABELS,
			}),
			cjk("model-card.json")
		)

		// The family-base step re-enters the ladder for `cjk`, where the installed
		// package sits ahead of the overlay.
		// An empty installed-package root keeps this machine's workspace package out of the lookup.
		const noPackages = fixtures.use(await temporaryDirectory("installed-packages-")).path
		const resolved = await resolveWeights({ locale: "ja-JP", overlayRoot: root, installedPackageRoot: noPackages })

		expect(resolved.encoder.kind).toBe("char")
		expect(resolved.modelPath).toBe(cjk("model.onnx").toString())
		expect(resolved.source).toContain("script-family base for ja-jp")
	})

	it("answers from an installed package that holds binaries ahead of the overlay, and from the overlay otherwise", async () => {
		const card = stringifyJSON({ encoder: "byte-stem", labels: LABELS, version: "0.0.0-rung-precedence" })
		const overlayRoot = fixtures.use(await temporaryDirectory("overlay-precedence-")).path
		const overlay = overlayRoot("en-us")

		await writeLocalTextFile("not-a-real-graph", overlay("model.onnx"))
		await writeLocalTextFile(card, overlay("model-card.json"))

		const installedRoot = fixtures.use(await temporaryDirectory("installed-packages-")).path
		const installed = weightsCachePackageDir(installedRoot, "en-us")

		await writeLocalTextFile(stringifyJSON({ name: "@mailwoman/neural-weights-en-us" }), installed("package.json"))
		await writeLocalTextFile("not-a-real-graph", installed("model.onnx"))
		await writeLocalTextFile(card, installed("model-card.json"))

		const fromPackage = await resolveWeights({ locale: "en-US", overlayRoot, installedPackageRoot: installedRoot })

		expect(fromPackage.modelPath).toBe(installed("model.onnx").toString())
		expect(fromPackage.source).toContain("package")

		const noPackages = fixtures.use(await temporaryDirectory("installed-packages-")).path
		const fromOverlay = await resolveWeights({ locale: "en-US", overlayRoot, installedPackageRoot: noPackages })

		expect(fromOverlay.modelPath).toBe(overlay("model.onnx").toString())
		expect(fromOverlay.source).toContain("overlay")
	})

	it("has no family base for a Latin locale", () => {
		expect(scriptFamilyBase("en-US")).toBeNull()
		expect(scriptFamilyBase("zh-CN")).toBe("cjk")
	})
})
