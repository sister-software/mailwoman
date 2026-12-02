// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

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

let capturedConfig: Record<string, unknown> | null = null

vi.mock("#input/tokenizer", async (importOriginal) => ({
	...(await importOriginal<typeof import("#input/tokenizer")>()),
	MailwomanTokenizer: { loadFromBase64: vi.fn(async () => ({ tokenizerStub: true })) },
}))

vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {
		queryShapeGeneration = "legacy"
		constructor(cfg: Record<string, unknown>) {
			capturedConfig = cfg
		}
	},
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { loadNeuralClassifierFromURLs } = await import("#web/loader")

const BASE = "https://cdn.example/mailwoman/v9"

beforeEach(() => {
	capturedConfig = null
	sessionCreateMock.mockReset()
})

describe("web/loader v9 capabilities and codeUnits warmup fix", () => {
	test("initializes session before checking runner.inputNames for code_unit_features and loads CRF/semi-CRF transitions", async () => {
		const runMock = vi.fn(async (feeds: Record<string, { dims: readonly number[] }>) => {
			const seq = feeds.byte_ids?.dims[1] ?? feeds.input_ids?.dims[1] ?? 1

			return { logits: { data: new Float32Array(seq * 3), dims: [1, seq, 3] } }
		})

		sessionCreateMock.mockResolvedValue({
			inputNames: ["byte_ids", "attention_mask", "code_unit_features", "code_unit_confidence"],
			run: runMock,
		})

		const card = {
			encoder: "byte-stem",
			byte_window: 32,
			format: { dynamic_sequence_length: true },
			decoder: { mode: "semi-crf" },
			requires: { input_mode_suppression: false },
			labels: ["O", "B-locality", "I-locality"],
		}

		const semiCRF = {
			segment_types: ["O", "locality"],
			max_span: 4,
			transitions: [
				[0, 0],
				[0, 0],
			],
			start_transitions: [0, 0],
			end_transitions: [0, 0],
		}

		const crf = {
			transitions: [
				[0, 0, 0],
				[0, 0, 0],
				[0, 0, 0],
			],
			start_transitions: [0, 0, 0],
			end_transitions: [0, 0, 0],
		}

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)

			if (url.endsWith("model-card.json")) return new Response(stringifyJSON(card), { status: 200 })

			if (url.endsWith("semi-crf-transitions.json")) return new Response(stringifyJSON(semiCRF), { status: 200 })

			if (url.endsWith("crf-transitions.json")) return new Response(stringifyJSON(crf), { status: 200 })

			if (url.endsWith(".json")) return new Response(null, { status: 404 })

			return new Response(new Uint8Array([1, 2, 3]))
		}

		await loadNeuralClassifierFromURLs({
			modelURL: `${BASE}/model.onnx`,
			modelCardURL: `${BASE}/model-card.json`,
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			gazetteerLexicon: "none",
			countryLexicon: "none",
			streetTypeLexicon: "none",
			localitySurfaceLexicon: "none",
			fetchImpl,
		})

		expect(capturedConfig).not.toBeNull()
		expect(capturedConfig!.codeUnits).toBe(true)
		expect(capturedConfig!.routeDesignators).toBeUndefined()
		expect(capturedConfig!.decode).toBe("semi-crf")
		expect(capturedConfig!.inputModeSuppression).toBe(false)
		expect(capturedConfig!.byteStem).toEqual({ byteWindow: 32, maxLength: 128 })
		expect(capturedConfig!.semiCRFGrammar).toBeDefined()
		expect(capturedConfig!.transitions).toEqual(crf.transitions)
		// Dynamic sequence length: warmup fed [1, 1, 32] without padding to 128.
		expect(runMock).toHaveBeenCalledTimes(1)
		const warmupFeeds = runMock.mock.calls[0]![0]!
		expect(warmupFeeds.byte_ids!.dims).toEqual([1, 1, 32])
	})

	test("enables routeDesignators when model card or ONNX graph declares route_features", async () => {
		const runMock = vi.fn(async (feeds: Record<string, { dims: readonly number[] }>) => {
			const seq = feeds.byte_ids?.dims[1] ?? 1

			return { logits: { data: new Float32Array(seq * 3), dims: [1, seq, 3] } }
		})

		sessionCreateMock.mockResolvedValue({
			inputNames: [
				"byte_ids",
				"attention_mask",
				"code_unit_features",
				"code_unit_confidence",
				"route_features",
				"route_confidence",
			],
			run: runMock,
		})

		const card = {
			encoder: "byte-stem",
			byte_window: 32,
			format: { dynamic_sequence_length: true },
			requires: { input_mode_suppression: false, route: { required: true } },
			labels: ["O", "B-locality", "I-locality"],
		}

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)

			if (url.endsWith("model-card.json")) return new Response(stringifyJSON(card), { status: 200 })

			if (url.endsWith(".json")) return new Response(null, { status: 404 })

			return new Response(new Uint8Array([1, 2, 3]))
		}

		await loadNeuralClassifierFromURLs({
			modelURL: `${BASE}/model.onnx`,
			modelCardURL: `${BASE}/model-card.json`,
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
			gazetteerLexicon: "none",
			countryLexicon: "none",
			streetTypeLexicon: "none",
			localitySurfaceLexicon: "none",
			fetchImpl,
		})

		expect(capturedConfig).not.toBeNull()
		expect(capturedConfig!.codeUnits).toBe(true)
		expect(capturedConfig!.routeDesignators).toBe(true)
	})
})
