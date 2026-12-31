// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The browser loader executes byte-stem `MWN1` models via `WebNeuralWASMRunner`
 *   and refuses `char` and `sentencepiece` ONNX cards with an explicit error.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { loadNeuralClassifierFromURLs } from "#web/loader"

const BASE = "https://cdn.example/mailwoman/legacy"

describe("loadNeuralClassifierFromURLs encoder rejection", () => {
	test("refuses a char-encoder card cleanly", async () => {
		const card = {
			encoder: "char",
			char_vocab: "char-vocab.json",
			max_units: 96,
			max_unit_width: 7,
			char_ctx: 3,
			labels: ["O", "B-prefecture", "I-prefecture"],
		}

		await expect(
			loadNeuralClassifierFromURLs({
				postcodeBinaryURLs: [],
				pairIndexURLs: [],
				modelURL: `${BASE}/model.mwn1`,
				modelCardURL: `${BASE}/model-card.json`,
				fetchImpl: async (input) => {
					const url = String(input)

					if (url.endsWith("model-card.json")) {
						return new Response(stringifyJSON(card), { headers: { "content-type": "application/json" } })
					}

					return new Response(new Uint8Array([1, 2, 3]))
				},
			})
		).rejects.toThrow(/byte-stem MWN1/)
	})

	test("refuses an unknown encoder card cleanly", async () => {
		const card = {
			encoder: "sentencepiece",
			labels: ["O", "B-locality"],
		}

		await expect(
			loadNeuralClassifierFromURLs({
				postcodeBinaryURLs: [],
				pairIndexURLs: [],
				modelURL: `${BASE}/model.mwn1`,
				modelCardURL: `${BASE}/model-card.json`,
				fetchImpl: async (input) => {
					const url = String(input)

					if (url.endsWith("model-card.json")) {
						return new Response(stringifyJSON(card), { headers: { "content-type": "application/json" } })
					}

					return new Response(new Uint8Array([1, 2, 3]))
				},
			})
		).rejects.toThrow(/unknown `encoder`/)
	})
})
