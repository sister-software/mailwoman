// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A loader-built classifier (real `NeuralAddressClassifier` in byte-stem mode with only
 *   `WebNeuralWASMRunner` mocked) must thread a country-matched index's emission matrix
 *   and its transition-beta adjustments into the shared decode.
 *
 *   It must remain byte-stable when no index matches the evaluation data.
 *
 *   For "Shoreditch London" (2 byte-stem units: "Shoreditch", "London"): unit 0 scores
 *   B-street=10 and B-dependent_locality=0, and unit 1 scores B-locality=10.
 *   Without the prior, B-street+B-locality = 20 beats B-dependent_locality+B-locality = 10.
 *
 *   With δ=6 and β=5, B-dependent_locality+B-locality = 6 + 5 + 10 = 21 > 20,
 *   so flipping requires both the emission bonus and the transition bonus to reach Viterbi.
 */

import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

import { STAGE2_BIO_LABELS } from "#labels"
import { serializePairIndex, type PairIndexHeaderInput } from "#pair"

const { runnerFromBytesMock } = vi.hoisted(() => ({ runnerFromBytesMock: vi.fn() }))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

// Shared-graph guard: the root vitest config runs `isolate: false`, so reset
// modules on the way in and out, or a cached `./loader.ts` evaluates without this
// file's runner mock and the next file inherits it.
vi.resetModules()
afterAll(() => vi.resetModules())

// Import after the runner mock.
// The classifier and byte-stem segmenter run real so the parse exercises the shared decode.
const { loadNeuralClassifierFromURLs } = await import("#web/loader")

const L = STAGE2_BIO_LABELS.length
const MODEL_URL = "https://cdn.example/mailwoman/v12/model.mwn1"
const GB_INDEX = "https://cdn.example/mailwoman/v12/pair-index-gb.bin"

function col(label: string): number {
	const idx = STAGE2_BIO_LABELS.indexOf(label as (typeof STAGE2_BIO_LABELS)[number])

	if (idx === -1) throw new Error(`fixture label ${label} missing from STAGE2_BIO_LABELS`)

	return idx
}

/**
 * Canned per-unit logits for "Shoreditch London": unit 0 prefers B-street (10 vs 0),
 * unit 1 prefers B-locality (10).
 */
function fusedLatticeRunner(): void {
	const unit0 = new Array<number>(L).fill(0)
	unit0[col("B-street")] = 10
	const unit1 = new Array<number>(L).fill(0)
	unit1[col("B-locality")] = 10

	runnerFromBytesMock.mockReset()

	runnerFromBytesMock.mockResolvedValue({
		inputNames: ["byte_ids", "attention_mask"],
		diagnostics: null,
		inferByteStem: vi.fn(async (units: readonly unknown[]) => ({
			logits: units.length === 1 ? [unit0] : [unit0, unit1],
			numLabels: L,
		})),
		release: vi.fn(async () => {}),
	})
}

/**
 * Real PIX1 bytes at δ=6, β=5.
 */
function gbIndexBytes(): Uint8Array {
	const header: PairIndexHeaderInput = {
		country: "gb",
		delta: 6,
		foldVersion: 1,
		sourceMD5s: [],
		buildDate: "2026-07-24",
		transitionBeta: 5,
	}

	return serializePairIndex(header, [
		{ child: "shoreditch", parent: "london", tag: "dependent_locality", parentTag: "locality" },
	])
}

function makeFetch(): typeof fetch {
	return async (input) => {
		const url = String(input)

		if (url === GB_INDEX) return new Response(gbIndexBytes().slice().buffer)

		return new Response(new Uint8Array([1, 2, 3]))
	}
}

function baseOpts(pairIndexURLs: readonly string[], country?: string) {
	return {
		modelURL: MODEL_URL,
		gazetteerLexicon: "none" as const,
		countryLexicon: "none" as const,
		streetTypeLexicon: "none" as const,
		localitySurfaceLexicon: "none" as const,
		pairIndexURLs,
		postcodeBinaryURLs: [],
		...(country ? { country } : {}),
		fetchImpl: makeFetch(),
	}
}

beforeEach(() => {
	fusedLatticeRunner()
})

describe("loader-built classifier — pair prior in the shared decode (#1278)", () => {
	test("CONFIG DEFAULT (country pin): emission + transition BOTH reach viterbi — the lattice flips to dependent_locality", async () => {
		const { classifier, pairIndexes } = await loadNeuralClassifierFromURLs(baseOpts([GB_INDEX], "en-gb"))

		expect(pairIndexes).toHaveLength(1)
		expect(pairIndexes[0]!.resolver).not.toBeNull()

		const json = await classifier.parseJSON("Shoreditch London", { spanProposer: "none" })

		expect(json.dependent_locality).toBe("Shoreditch")
		expect(json.locality).toBe("London")
	})

	test("PER-PARSE selection reaches decode: a selected resolver fed as ParseOpts.placetypePair flips the SAME lattice", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const result = await loadNeuralClassifierFromURLs(baseOpts([GB_INDEX]))
		warn.mockRestore()

		expect(result.pairIndexes).toHaveLength(1)
		expect(result.pairIndexes[0]!.resolver).not.toBeNull()

		// "Shoreditch London" has no postcode, so the call site pins the posture with `{ country }`.
		const placetypePair = result.selectPairIndexForText("Shoreditch London", { country: "en-gb" })
		expect(placetypePair).not.toBeNull()

		const json = await result.classifier.parseJSON("Shoreditch London", {
			spanProposer: "none",
			placetypePair: placetypePair ?? "inherit",
		})

		expect(json.dependent_locality).toBe("Shoreditch")
		expect(json.locality).toBe("London")
	})

	test("BYTE-STABILITY: a LIVE-but-unselected index (no posture, detection yields no match) decodes identically to no index at all", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const loaded = await loadNeuralClassifierFromURLs(baseOpts([GB_INDEX]))
		warn.mockRestore()

		fusedLatticeRunner()
		const priorFree = await loadNeuralClassifierFromURLs(baseOpts([]))

		expect(loaded.pairIndexes).toHaveLength(1)
		expect(loaded.pairIndexes[0]!.resolver).not.toBeNull()
		expect(priorFree.pairIndexes).toEqual([])

		const placetypePair = loaded.selectPairIndexForText("Shoreditch London")
		expect(placetypePair).toBeNull()

		const loadedJSON = await loaded.classifier.parseJSON("Shoreditch London", {
			spanProposer: "none",
			placetypePair: placetypePair ?? "inherit",
		})

		const priorFreeJSON = await priorFree.classifier.parseJSON("Shoreditch London", { spanProposer: "none" })

		expect(loadedJSON).toEqual(priorFreeJSON)
		expect(loadedJSON.street).toBe("Shoreditch")
		expect(loadedJSON.locality).toBe("London")
	})
})
