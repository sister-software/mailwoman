// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The browser loader must hand the classifier the anchor span mode the model card declares,
 *   as the Node loader and the scorer do, or a GB unit written with a space gets no anchor signal.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { serializePostcodeBinary } from "@mailwoman/postcode/binary-resolver"
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

import { shapedKeyerObligationViolation } from "#channels/anchor-inference"
import type { NeuralAddressClassifierConfig } from "#classifier/options"

const { runnerFromBytesMock, constructed } = vi.hoisted(() => ({
	runnerFromBytesMock: vi.fn(),
	constructed: [] as unknown[],
}))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {
		constructor(config: unknown) {
			constructed.push(config)
		}
	},
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { loadNeuralClassifierFromURLs } = await import("#web/loader")

const BASE = "https://cdn.example/mailwoman/v11.2.0"
const POSTCODE_URL = `${BASE}/postcode-gb.bin`

// A GB unit key.
// Only a `shaped` or `postal` scan produces it from "SW1A 1AA".
const GB_UNIT_BINARY = new Uint8Array(
	serializePostcodeBinary([{ postcode: "SW1A1AA", country: "GB", lat: 51.501, lon: -0.142 }])
)

function fetchServing(card: object): typeof fetch {
	return async (input) => {
		const url = String(input)

		if (url.endsWith("model-card.json")) {
			return new Response(stringifyJSON(card), { headers: { "content-type": "application/json" } })
		}

		if (url === POSTCODE_URL) return new Response(GB_UNIT_BINARY)

		if (url.endsWith(".json")) return new Response(null, { status: 404, statusText: "Not Found" })

		return new Response(new Uint8Array([1, 2, 3]))
	}
}

async function configForCard(card: object): Promise<NeuralAddressClassifierConfig> {
	constructed.length = 0

	await loadNeuralClassifierFromURLs({
		postcodeBinaryURLs: [POSTCODE_URL],
		pairIndexURLs: [],
		modelURL: `${BASE}/model.mwn1`,
		modelCardURL: `${BASE}/model-card.json`,
		fetchImpl: fetchServing(card),
	})

	expect(constructed).toHaveLength(1)

	return constructed[0] as NeuralAddressClassifierConfig
}

describe("card-declared anchor span mode", () => {
	beforeEach(() => {
		runnerFromBytesMock.mockReset()

		runnerFromBytesMock.mockResolvedValue({
			inputNames: ["byte_ids", "attention_mask", "anchor_features", "anchor_confidence"],
			diagnostics: null,
			inferByteStem: vi.fn(async () => ({ logits: [[0, 0, 0]], numLabels: 3 })),
			release: vi.fn(async () => {}),
		})
	})

	test("a card declaring postal reaches the classifier as postal, so a GB unit lookup raises no warning", async () => {
		const config = await configForCard({
			labels: ["O", "B-postcode", "I-postcode"],
			requires: { anchor: { required: true, span_mode: "postal" } },
		})

		expect(config.postcodeAnchorSpanMode).toBe("postal")
		expect(config.postcodeAnchorLookup).toBeTruthy()

		expect(
			shapedKeyerObligationViolation(config.postcodeAnchorLookup ?? null, config.postcodeAnchorSpanMode ?? null, null)
		).toBeNull()
	})

	test("the same lookup under a card without a span mode raises the warning", async () => {
		const config = await configForCard({
			labels: ["O", "B-postcode", "I-postcode"],
			requires: { anchor: { required: true } },
		})

		expect(config.postcodeAnchorSpanMode).toBeUndefined()

		expect(
			shapedKeyerObligationViolation(config.postcodeAnchorLookup ?? null, config.postcodeAnchorSpanMode ?? null, null)
		).toMatch(/GB unit keys/)
	})
})
