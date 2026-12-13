// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test, vi } from "vitest"

import { NeuralAddressClassifier } from "#classifier"
import { segmentByteUnits } from "#input/byte-units"
import { NativeNeuralRunner } from "#native/runner"
import { ONNXRunner } from "#onnx-runner"

import { MODEL_LOAD_TEST_TIMEOUT_MS, testModelAssets } from "../../test/model-assets.ts"

const assets = await testModelAssets()

vi.setConfig({ testTimeout: MODEL_LOAD_TEST_TIMEOUT_MS })

const SAMPLE_ADDRESSES = [
	"350 5th Ave, New York, NY 10118",
	"221B Baker St, London NW1 6XE, UK",
	"12 Rue de Rivoli, 75004 Paris, France",
	"Unter den Linden 77, 10117 Berlin",
	"1600 Amphitheatre Parkway, Mountain View, CA 94043",
	"東京都渋谷区道玄坂1-2-3",
]

function argmax(row: readonly number[]): number {
	let bestIdx = 0
	let bestVal = row[0] ?? Number.NEGATIVE_INFINITY

	for (let i = 1; i < row.length; i++) {
		if (row[i]! > bestVal) {
			bestVal = row[i]!
			bestIdx = i
		}
	}

	return bestIdx
}

describe.skipIf(!assets)("NativeNeuralRunner parity on packaged byte-stem weights", () => {
	test("matches ONNXRunner BIO argmax and tight logit tolerance on v9.4.0 model.onnx", async () => {
		const nativeRunner = await NativeNeuralRunner.create(assets!.modelPath, {
			fixedSeqLen: null,
			maxSequenceLength: 128,
			warmup: true,
		})

		const onnxRunner = await ONNXRunner.create(assets!.modelPath, {
			fixedSeqLen: null,
			maxSequenceLength: 128,
			warmup: true,
		})

		expect(nativeRunner.diagnostics?.backend).toMatch(/^native-/)

		expect(await nativeRunner.outputWidth("address_system_logits")).toBe(
			await onnxRunner.outputWidth("address_system_logits")
		)

		let totalTokens = 0
		let matchingTokens = 0
		let maxLogitDiff = 0

		for (const address of SAMPLE_ADDRESSES) {
			const units = segmentByteUnits(address)

			const [natOut, ortOut] = await Promise.all([
				nativeRunner.inferByteStem(units, 32),
				onnxRunner.inferByteStem(units, 32),
			])

			expect(natOut.logits).toHaveLength(ortOut.logits.length)

			for (let t = 0; t < ortOut.logits.length; t++) {
				totalTokens++

				if (argmax(natOut.logits[t]!) === argmax(ortOut.logits[t]!)) {
					matchingTokens++
				}

				for (let l = 0; l < ortOut.logits[t]!.length; l++) {
					const diff = Math.abs(natOut.logits[t]![l]! - ortOut.logits[t]![l]!)

					if (diff > maxLogitDiff) {
						maxLogitDiff = diff
					}
				}
			}
		}

		expect(matchingTokens).toBe(totalTokens)
		expect(maxLogitDiff).toBeLessThan(0.15)

		await nativeRunner.release()
	})

	test("loadClassifierFromWeights parses packaged addresses using NativeNeuralRunner by default", async () => {
		const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-us" })
		const parsed = await Promise.all(SAMPLE_ADDRESSES.map((addr) => classifier.parseJSON(addr)))

		expect(parsed).toHaveLength(SAMPLE_ADDRESSES.length)
		expect(parsed[0]!["locality"]).toBe("New York")
		expect(parsed[0]!["postcode"]).toBe("10118")
	})
})
