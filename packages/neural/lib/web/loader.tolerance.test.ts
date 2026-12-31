// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Regression test for the 2026-07 demo outage: an optional postcode-anchor binary
 *   that 404s must not block the whole classifier load.
 *
 *   `postcode-de.bin` returned 404 from production R2 for every shipped version.
 *   `postcode-us/fr` returned 200.
 *
 *   The loader fetched postcode binaries with a throwing `Promise.all(...fetchBytes)`.
 *   One 404 rejected the whole `Promise.all`, so `loadNeuralClassifierFromURLs` rejected
 *   and the demo's `runtime.ready` never fired.
 *
 *   The input stayed disabled even though the model, tokenizer and other postcode binaries were available.
 *
 *   The postcode anchor is a soft ranking channel rather than a required model input.
 *   This suite pins the fix: one 404 is skipped (with a loud warn) and the classifier
 *   still loads with the survivors' anchors. all 404 collapses to the anchor-off
 *   identity (undefined lookup) and still loads.
 *
 *   Strategy: mock `WebNeuralWASMRunner` so no real model file is needed, plus a stub
 *   `NeuralAddressClassifier`, while keeping `PostcodeBinaryLookup` and `serializePostcodeBinary`
 *   real so the postcode-load-and-merge path under test runs for real.
 */

import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

const { runnerFromBytesMock } = vi.hoisted(() => ({ runnerFromBytesMock: vi.fn() }))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

/**
 * The config the (stubbed) `NeuralAddressClassifier` was constructed with — the assertion surface.
 */
let capturedConfig: { postcodeAnchorLookup?: Map<string, unknown> } | null = null

// Capture-only stub: we only care that the classifier is constructed and what postcode lookup it received.
vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {
		constructor(cfg: { postcodeAnchorLookup?: Map<string, unknown> }) {
			capturedConfig = cfg
		}
	},
}))

// vi.resetModules() before these imports: the root vitest config runs `isolate: false`
// (one shared module graph per worker), so `./loader.ts` and its dependencies may already
// be cached — evaluated without this file's mocks by an earlier file.
// The afterAll reset runs again on the way out so the next file in this fork
// never inherits our mocked modules from the cache.
vi.resetModules()
afterAll(() => vi.resetModules())

// Import after the mock declarations + reset.
// `binary-resolver.ts` isn't mocked, so the binaries we build here decode through the real reader.
const { serializePostcodeBinary } = await import("@mailwoman/postcode/binary-resolver")
const { loadNeuralClassifierFromURLs } = await import("#web/loader")

/**
 * A mocked WASM runner with a plain graph (no soft-channel inputs → no unfed-channel warnings).
 */
function installMockRunner(): void {
	runnerFromBytesMock.mockReset()

	runnerFromBytesMock.mockResolvedValue({
		inputNames: ["byte_ids", "attention_mask"],
		diagnostics: null,
		inferByteStem: vi.fn(async () => ({ logits: [[0, 0, 0]], numLabels: 3 })),
		release: vi.fn(async () => {}),
	})
}

const US_BIN = "https://cdn.example/mailwoman/v12/postcode-us.bin"
const DE_BIN = "https://cdn.example/mailwoman/v12/postcode-de.bin"
const MODEL_URL = "https://cdn.example/mailwoman/v12/model.mwn1"

/**
 * A fake `fetch` whose per-URL status is decided by `statusFor`. 200 responses
 * contain real bytes: a decodable single-record postcode binary for the `.bin` URLs,
 * dummy bytes for the model (the runner is mocked, so the content is irrelevant).
 */
function makeFetch(statusFor: (url: string) => number): typeof fetch {
	return async (input) => {
		const url = String(input)
		const status = statusFor(url)

		if (status !== 200) {
			return new Response(null, { status, statusText: status === 404 ? "Not Found" : "Server Error" })
		}

		if (url.includes("postcode-us")) {
			return new Response(
				serializePostcodeBinary([{ postcode: "10001", country: "US", lat: 40.7478, lon: -73.985 }]).slice().buffer
			)
		}

		if (url.includes("postcode-de")) {
			return new Response(
				serializePostcodeBinary([{ postcode: "10115", country: "DE", lat: 52.53, lon: 13.38 }]).slice().buffer
			)
		}

		return new Response(new Uint8Array([1, 2, 3]))
	}
}

function baseOpts(fetchImpl: typeof fetch, postcodeBinaryURLs: readonly string[]) {
	return {
		modelURL: MODEL_URL,
		// Skip the sibling-lexicon fetches — irrelevant to the postcode-tolerance path under test.
		gazetteerLexicon: "none" as const,
		countryLexicon: "none" as const,
		streetTypeLexicon: "none" as const,
		localitySurfaceLexicon: "none" as const,
		postcodeBinaryURLs,
		pairIndexURLs: [],
		fetchImpl,
	}
}

beforeEach(() => {
	installMockRunner()
	capturedConfig = null
})

describe("loadNeuralClassifierFromURLs — optional postcode-anchor binary tolerance (demo outage #fix)", () => {
	test("ONE 404 postcode binary is skipped with a warn; the classifier STILL loads with the survivor's anchors", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		// postcode-de.bin 404s (the live incident); postcode-us.bin + model + tokenizer are 200.
		const fetchImpl = makeFetch((url) => (url.includes("postcode-de") ? 404 : 200))

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [US_BIN, DE_BIN]))

		// ready fires: the load resolved and constructed a classifier.
		expect(result.classifier).toBeDefined()

		// The 200 binary's anchors are present.
		// The 404 one is absent.
		const lookup = capturedConfig?.postcodeAnchorLookup
		expect(lookup?.size).toBe(1)
		expect(lookup!.has("10001")).toBe(true) // US survived
		expect(lookup!.has("10115")).toBe(false) // DE was skipped

		// The skip was loud and included the URL and status.
		const warned = warn.mock.calls.map((c) => String(c[0])).join("\n")
		expect(warned).toContain(DE_BIN)
		expect(warned).toContain("404")

		warn.mockRestore()
	})

	test("ALL postcode binaries 404 → classifier loads with an UNDEFINED postcode lookup (anchor-off identity)", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const fetchImpl = makeFetch((url) => (url.includes("postcode") ? 404 : 200))

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [US_BIN, DE_BIN]))

		// Still loads — identical to the no-postcodes-configured path.
		expect(result.classifier).toBeDefined()
		expect(capturedConfig?.postcodeAnchorLookup).toBeUndefined()

		// Both skips were warned.
		const warned = warn.mock.calls.map((c) => String(c[0])).join("\n")
		expect(warned).toContain(US_BIN)
		expect(warned).toContain(DE_BIN)

		warn.mockRestore()
	})

	test("both binaries 200 → both postcodes' anchors merge in (the happy path is unregressed)", async () => {
		const fetchImpl = makeFetch(() => 200)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [US_BIN, DE_BIN]))

		expect(result.classifier).toBeDefined()
		const lookup = capturedConfig?.postcodeAnchorLookup
		expect(lookup?.size).toBe(2)
		expect(lookup!.has("10001")).toBe(true)
		expect(lookup!.has("10115")).toBe(true)
	})
})
