// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The browser loader must resolve evidence-lexicon filenames from the model card's
 *   `requires.<channel>.lexicon` declarations exactly as the Node resolver does.
 *
 *   The sibling defaults are a legacy fallback for bundles that predate the declarations.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

import { parseGazetteerLexicon, serializeGazetteerLexiconBinary } from "#channels/gazetteer-inference"

const { sessionCreateMock } = vi.hoisted(() => ({ sessionCreateMock: vi.fn() }))

vi.mock("onnxruntime-web/wasm", () => {
	class Tensor {
		readonly type: string
		readonly data: BigInt64Array | Float32Array
		readonly dims: readonly number[]

		constructor(type: string, data: BigInt64Array | Float32Array, dims: readonly number[]) {
			this.type = type
			this.data = data
			this.dims = dims
		}
	}

	return { Tensor, InferenceSession: { create: sessionCreateMock }, env: { wasm: {} } }
})

vi.mock("#input/tokenizer", async (importOriginal) => ({
	...(await importOriginal<typeof import("#input/tokenizer")>()),
	MailwomanTokenizer: { loadFromBase64: vi.fn(async () => ({ tokenizerStub: true })) },
}))

vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {},
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { loadNeuralClassifierFromURLs } = await import("#web/loader")

const BASE = "https://cdn.example/mailwoman/v9.1.0"

/**
 * Fetch stub that records every requested URL.
 *
 * The assertion surface is which names were derived rather than what loaded.
 */
function makeRecordingFetch(card: object | null, requested: string[]): typeof fetch {
	return async (input) => {
		const url = String(input)
		requested.push(url)

		if (url.endsWith("model-card.json")) {
			if (!card) return new Response(null, { status: 404, statusText: "Not Found" })

			return new Response(stringifyJSON(card), { headers: { "content-type": "application/json" } })
		}

		// Every other JSON asset 404s: the loader fetches lexicons tolerantly.
		if (url.endsWith(".json")) {
			return new Response(null, { status: 404, statusText: "Not Found" })
		}

		return new Response(new Uint8Array([1, 2, 3]))
	}
}

function installMockSession(): void {
	sessionCreateMock.mockReset()

	sessionCreateMock.mockResolvedValue({
		inputNames: ["input_ids", "attention_mask"],
		run: vi.fn(() => Promise.resolve({ logits: { data: new Float32Array(128 * 3), dims: [1, 128, 3] } })),
	})
}

async function loadWithCard(card: object | null): Promise<string[]> {
	const requested: string[] = []

	await loadNeuralClassifierFromURLs({
		postcodeBinaryURLs: [],
		pairIndexURLs: [],
		modelURL: `${BASE}/model.onnx`,
		tokenizerURL: `${BASE}/tokenizer.model`,
		modelCardURL: `${BASE}/model-card.json`,
		fetchImpl: makeRecordingFetch(card, requested),
	})

	return requested
}

describe("card-declared lexicon generations", () => {
	beforeEach(() => {
		installMockSession()
	})

	test("a card naming locality-surface v7 resolves v7, never the legacy v6 sibling", async () => {
		const requested = await loadWithCard({
			labels: ["O", "B-locality", "I-locality"],
			requires: {
				locality_surface: { required: true, lexicon: "locality-surface-lexicon-v7.json" },
				street_type: { required: true, lexicon: "street-type-lexicon-v3.json" },
			},
		})

		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v7.json`)
		expect(requested).not.toContain(`${BASE}/locality-surface-lexicon-v6.json`)
		expect(requested).toContain(`${BASE}/street-type-lexicon-v3.json`)
	})

	test("a card naming street-type v4 resolves v4 rather than the legacy v3 sibling", async () => {
		const requested = await loadWithCard({
			labels: ["O", "B-street", "I-street"],
			requires: {
				locality_surface: { required: true, lexicon: "locality-surface-lexicon-v7.json" },
				street_type: { required: true, lexicon: "street-type-lexicon-v4.json" },
			},
		})

		expect(requested).toContain(`${BASE}/street-type-lexicon-v4.json`)
		expect(requested).not.toContain(`${BASE}/street-type-lexicon-v3.json`)
	})

	test("a card without lexicon declarations falls back to the legacy sibling names", async () => {
		const requested = await loadWithCard({ labels: ["O", "B-locality", "I-locality"] })

		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v6.json`)
	})

	test("a 404 card keeps the legacy sibling names (pre-card bundles)", async () => {
		const requested = await loadWithCard(null)

		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v6.json`)
	})

	test("an explicit caller URL always wins over the card", async () => {
		const requested: string[] = []

		await loadNeuralClassifierFromURLs({
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			modelURL: `${BASE}/model.onnx`,
			tokenizerURL: `${BASE}/tokenizer.model`,
			modelCardURL: `${BASE}/model-card.json`,
			localitySurfaceLexicon: { url: "https://elsewhere.example/custom-lexicon.json" },
			fetchImpl: makeRecordingFetch(
				{ requires: { locality_surface: { lexicon: "locality-surface-lexicon-v7.json" } } },
				requested
			),
		})

		expect(requested).toContain("https://elsewhere.example/custom-lexicon.json")
		expect(requested).not.toContain(`${BASE}/locality-surface-lexicon-v7.json`)
	})

	test("prefers a declared binary_lexicon and skips the JSON fetch when GLX1 loads", async () => {
		const requested: string[] = []

		const glxBytes = serializeGazetteerLexiconBinary(
			parseGazetteerLexicon({
				feature_dim: 2,
				slots: ["locality", "locality_homograph"],
				bits: { locality: 1, locality_homograph: 2 },
				max_ngram: 1,
				rules: { digit_guard: true },
				entries: { paris: 3 },
				code_entries: {},
			})
		)

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)
			requested.push(url)

			if (url.endsWith("model-card.json")) {
				return new Response(
					stringifyJSON({
						labels: ["O", "B-locality", "I-locality"],
						requires: {
							locality_surface: {
								required: true,
								lexicon: "locality-surface-lexicon-v7.json",
								binary_lexicon: "locality-surface-lexicon-v7.bin",
							},
						},
					}),
					{ headers: { "content-type": "application/json" } }
				)
			}

			if (url.endsWith("locality-surface-lexicon-v7.bin")) {
				return new Response(glxBytes.slice().buffer, { status: 200 })
			}

			if (url.endsWith(".json")) {
				return new Response(null, { status: 404 })
			}

			return new Response(new Uint8Array([1, 2, 3]))
		}

		await loadNeuralClassifierFromURLs({
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			modelURL: `${BASE}/model.onnx`,
			tokenizerURL: `${BASE}/tokenizer.model`,
			modelCardURL: `${BASE}/model-card.json`,
			fetchImpl,
		})

		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v7.bin`)
		expect(requested).not.toContain(`${BASE}/locality-surface-lexicon-v7.json`)
	})

	test("falls back to JSON when preferBinaryLexicons is true and the sibling .bin 404s", async () => {
		const requested: string[] = []

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)
			requested.push(url)

			if (url.endsWith("model-card.json")) {
				return new Response(
					stringifyJSON({
						labels: ["O", "B-locality", "I-locality"],
						requires: {
							locality_surface: { required: true, lexicon: "locality-surface-lexicon-v7.json" },
						},
					}),
					{ headers: { "content-type": "application/json" } }
				)
			}

			if (url.endsWith(".bin") || url.endsWith(".json")) {
				return new Response(null, { status: 404 })
			}

			return new Response(new Uint8Array([1, 2, 3]))
		}

		await loadNeuralClassifierFromURLs({
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			modelURL: `${BASE}/model.onnx`,
			tokenizerURL: `${BASE}/tokenizer.model`,
			modelCardURL: `${BASE}/model-card.json`,
			preferBinaryLexicons: true,
			fetchImpl,
		})

		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v7.bin`)
		expect(requested).toContain(`${BASE}/locality-surface-lexicon-v7.json`)
	})
})
