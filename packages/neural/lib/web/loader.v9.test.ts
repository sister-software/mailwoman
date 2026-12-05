// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

const { runnerFromBytesMock } = vi.hoisted(() => ({ runnerFromBytesMock: vi.fn() }))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

let capturedConfig: Record<string, unknown> | null = null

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

const BASE = "https://cdn.example/mailwoman/v12"

beforeEach(() => {
	capturedConfig = null
	runnerFromBytesMock.mockReset()
})

describe("web/loader v9 capabilities and codeUnits warmup fix", () => {
	test("initializes WASM runner before checking runner.inputNames for code_unit_features and loads CRF/semi-CRF transitions", async () => {
		let inputNames: readonly string[] | null = null

		const inferByteStemMock = vi.fn(async (units: readonly unknown[], _byteWindow: number) => {
			inputNames = ["byte_ids", "attention_mask", "code_unit_features", "code_unit_confidence"]

			return { logits: units.map(() => [0, 0, 0]), numLabels: 3 }
		})

		runnerFromBytesMock.mockResolvedValue({
			get inputNames() {
				return inputNames
			},
			diagnostics: null,
			inferByteStem: inferByteStemMock,
			release: vi.fn(async () => {}),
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
			modelURL: `${BASE}/model.mwn1`,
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
		expect(inferByteStemMock).toHaveBeenCalledTimes(1)
		expect(inferByteStemMock.mock.calls[0]?.[1]).toBe(32)
	})

	test("enables routeDesignators when model card or MWN1 header declares route_features", async () => {
		const inferByteStemMock = vi.fn(async (units: readonly unknown[]) => ({
			logits: units.map(() => [0, 0, 0]),
			numLabels: 3,
		}))

		runnerFromBytesMock.mockResolvedValue({
			inputNames: [
				"byte_ids",
				"attention_mask",
				"code_unit_features",
				"code_unit_confidence",
				"route_features",
				"route_confidence",
			],
			diagnostics: null,
			inferByteStem: inferByteStemMock,
			release: vi.fn(async () => {}),
		})

		const card = {
			version: "12.2.0",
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

		const loaded = await loadNeuralClassifierFromURLs({
			modelURL: `${BASE}/model.mwn1`,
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
		expect(loaded.modelVersion).toBe("12.2.0")
	})
})
