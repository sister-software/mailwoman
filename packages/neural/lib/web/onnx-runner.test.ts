// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { describe, expect, test } from "vitest"

import { NeuralAddressClassifier } from "#classifier"
import { segmentByteUnits } from "#input/byte-units"
import { MailwomanTokenizer } from "#input/tokenizer"
import { WebONNXRunner } from "#web/onnx-runner"
import { resolveWeights } from "#weights"
import { readEncoderFromModelCard, readLabelsFromModelCard } from "#weights/channels"

import { installORTWasmBinary } from "../../test/ort-wasm-binary.ts"

async function resolvePresentWeights(): Promise<{
	modelPath: string
	tokenizerPath: string
	modelCardPath?: string | null
} | null> {
	try {
		const r = await resolveWeights({})

		if (!(await pathExists(r.modelPath)) || !(await pathExists(r.tokenizerPath))) return null

		return r
	} catch {
		return null
	}
}

const weights = await resolvePresentWeights()
const haveWeights = weights !== null

await installORTWasmBinary()

describe.skipIf(!haveWeights)("WebONNXRunner", () => {
	test("loads a real model and produces logits of the expected shape", async () => {
		const modelBytes = new Uint8Array(await readLocalBuffer(weights!.modelPath))
		const encoder = await readEncoderFromModelCard(weights!.modelCardPath ?? null)
		const runner = await WebONNXRunner.fromBytes(modelBytes)
		let expectedLength: number
		let result: Awaited<ReturnType<WebONNXRunner["infer"]>>

		if (encoder.kind === "byte-stem") {
			const units = segmentByteUnits("123 Main St, Springfield, IL 62704")
			expectedLength = units.length
			result = await runner.inferByteStem(units, encoder.byteWindow)
		} else {
			const tokenIDs = [1, 2, 3, 4, 5]
			expectedLength = tokenIDs.length
			result = await runner.infer(tokenIDs)
		}

		expect(result.numLabels).toBeGreaterThan(0)
		expect(result.logits).toHaveLength(expectedLength)
		expect(result.logits[0]?.length).toBe(result.numLabels)

		for (const row of result.logits) {
			for (const v of row) {
				expect(Number.isFinite(v)).toBe(true)
			}
		}
	})

	test("Classifier.parse works with a WebONNXRunner injected", async () => {
		const modelBytes = new Uint8Array(await readLocalBuffer(weights!.modelPath))
		const encoder = await readEncoderFromModelCard(weights!.modelCardPath ?? null)
		const runner = await WebONNXRunner.fromBytes(modelBytes)
		const labels = await readLabelsFromModelCard(weights!.modelCardPath ?? null)

		const classifier =
			encoder.kind === "byte-stem"
				? new NeuralAddressClassifier({
						byteStem: { byteWindow: encoder.byteWindow, maxLength: encoder.maxLength },
						runner,
						...(labels ? { labels } : {}),
					})
				: new NeuralAddressClassifier({
						tokenizer: await MailwomanTokenizer.loadFromFile(weights!.tokenizerPath),
						runner,
						...(labels ? { labels } : {}),
					})

		const tree = await classifier.parse("123 Main St, Springfield, IL 62704")
		expect(tree.raw).toBe("123 Main St, Springfield, IL 62704")
		expect(tree.roots.length).toBeGreaterThan(0)

		const allTags = collectTags(tree.roots)
		expect(allTags.size).toBeGreaterThan(0)
	})
})

function collectTags(nodes: Array<{ tag: string; children?: unknown[] }>): Set<string> {
	const out = new Set<string>()
	const stack = [...nodes]

	while (stack.length) {
		const n = stack.pop()!
		out.add(n.tag)

		if (Array.isArray(n.children)) {
			for (const c of n.children) {
				stack.push(c as { tag: string; children?: unknown[] })
			}
		}
	}

	return out
}
