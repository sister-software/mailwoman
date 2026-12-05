// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The model is fetched beside the model card, and the postcode binaries
 *   and pair indexes beside the model group.
 *
 *   The loader forwards a caller's early WASM download promise to `WebNeuralWASMRunner`.
 */

import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

const { runnerFromBytesMock } = vi.hoisted(() => ({
	runnerFromBytesMock: vi.fn(),
}))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {},
}))

// The root vitest config shares one module graph per worker, so the loader is re-evaluated against these mocks.
vi.resetModules()
afterAll(() => vi.resetModules())

const { loadNeuralClassifierFromURLs } = await import("#web/loader")

const MODEL_URL = "https://cdn.example/mailwoman/v12/model.mwn1"
const CARD_URL = "https://cdn.example/mailwoman/v12/model-card.json"
const POSTCODE_URL = "https://cdn.example/mailwoman/v12/postcode-us.bin"
const PAIR_INDEX_URL = "https://cdn.example/pair-index/pair-index-gb.bin"

beforeEach(() => {
	runnerFromBytesMock.mockReset()

	runnerFromBytesMock.mockResolvedValue({
		inputNames: ["byte_ids", "attention_mask"],
		diagnostics: { backend: "neural-wasm-simd", modelBytes: 3, simd: true, scratchBytes: 0, linearMemoryBytes: 0 },
		inferByteStem: vi.fn(async () => ({ logits: [[0, 0, 0]], numLabels: 3 })),
		release: vi.fn(async () => {}),
	})
})

function baseOpts(fetchImpl: typeof fetch) {
	return {
		modelURL: MODEL_URL,
		gazetteerLexicon: "none" as const,
		countryLexicon: "none" as const,
		streetTypeLexicon: "none" as const,
		localitySurfaceLexicon: "none" as const,
		postcodeBinaryURLs: [POSTCODE_URL],
		pairIndexURLs: [PAIR_INDEX_URL],
		fetchImpl,
	}
}

describe("loadNeuralClassifierFromURLs request order", () => {
	test("the postcode and pair-index fetches start while the model download is still in flight", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const requested: string[] = []
		let releaseModel: () => void = () => {}

		const modelHeld = new Promise<void>((resolve) => {
			releaseModel = resolve
		})

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)
			requested.push(url)

			if (url === MODEL_URL) {
				await modelHeld
			}

			// The postcode and pair-index bytes fail to decode, so both optional channels are skipped with a warning.
			return new Response(new Uint8Array([1, 2, 3]))
		}

		const loading = loadNeuralClassifierFromURLs(baseOpts(fetchImpl))

		await vi.waitFor(() => expect(requested).toEqual(expect.arrayContaining([POSTCODE_URL, PAIR_INDEX_URL])))
		expect(requested).toContain(MODEL_URL)

		releaseModel()

		await expect(loading).resolves.toMatchObject({ pairIndexes: [] })

		warn.mockRestore()
	})

	test("the model fetch starts before the model card resolves", async () => {
		const requested: string[] = []
		let releaseCard: () => void = () => {}

		const cardHeld = new Promise<void>((resolve) => {
			releaseCard = resolve
		})

		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)
			requested.push(url)

			if (url === CARD_URL) {
				await cardHeld

				return new Response('{"encoder":"byte-stem"}', { status: 200 })
			}

			return new Response(new Uint8Array([1, 2, 3]))
		}

		const loading = loadNeuralClassifierFromURLs({
			...baseOpts(fetchImpl),
			modelCardURL: CARD_URL,
			postcodeBinaryURLs: [],
			pairIndexURLs: [],
		})

		await vi.waitFor(() => expect(requested).toEqual(expect.arrayContaining([MODEL_URL])))
		expect(requested).toContain(CARD_URL)

		releaseCard()

		await expect(loading).resolves.toMatchObject({ pairIndexes: [] })
	})

	test("a failed card rejects with its own message while the model fetch it overlapped also fails", async () => {
		const fetchImpl: typeof fetch = async (input) => {
			const url = String(input)

			if (url === CARD_URL) return new Response(null, { status: 500, statusText: "Server Error" })

			throw new TypeError("network down")
		}

		await expect(
			loadNeuralClassifierFromURLs({
				...baseOpts(fetchImpl),
				modelCardURL: CARD_URL,
				postcodeBinaryURLs: [],
				pairIndexURLs: [],
			})
		).rejects.toThrow(`fetch ${CARD_URL} failed: 500 Server Error`)
	})

	test("the loader forwards an early wasm download promise to WebNeuralWASMRunner", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const wasmBytes = Promise.resolve(new Uint8Array([0, 97, 115, 109]))

		await loadNeuralClassifierFromURLs({
			...baseOpts(async () => new Response(new Uint8Array([1, 2, 3]))),
			wasmRunner: { wasmBytes },
		})

		expect(runnerFromBytesMock).toHaveBeenCalledTimes(1)
		expect(runnerFromBytesMock.mock.calls[0]?.[1]).toMatchObject({ wasmBytes })

		warn.mockRestore()
	})
})
