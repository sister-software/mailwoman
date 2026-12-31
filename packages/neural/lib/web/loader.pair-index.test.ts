// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterAll, beforeEach, describe, expect, test, vi } from "vitest"

import type { PairIndexHeaderInput } from "#pair"

const { runnerFromBytesMock } = vi.hoisted(() => ({ runnerFromBytesMock: vi.fn() }))

vi.mock("#web/wasm-runner", async (importOriginal) => ({
	...(await importOriginal<typeof import("#web/wasm-runner")>()),
	WebNeuralWASMRunner: { fromBytes: runnerFromBytesMock },
}))

let capturedConfig: {
	placetypePair?: {
		index: {
			probe(c: string, p: string): { tag: string; parentTag: string } | undefined
			delta?: number
			transitionBeta?: number
			parentDelta?: number
		}
	}
} | null = null

vi.mock("#classifier", async (importOriginal) => ({
	...(await importOriginal<typeof import("#classifier")>()),
	NeuralAddressClassifier: class {
		constructor(cfg: NonNullable<typeof capturedConfig>) {
			capturedConfig = cfg
		}
	},
}))

vi.resetModules()
afterAll(() => vi.resetModules())

const { PairIndexLookup, serializePairIndex } = await import("#pair")
const { loadNeuralClassifierFromURLs } = await import("#web/loader")
const { detectPairIndexCountry, resolvePairIndexCountry } = await import("#web/pair-index")

function installMockRunner(): void {
	runnerFromBytesMock.mockReset()

	runnerFromBytesMock.mockResolvedValue({
		inputNames: ["byte_ids", "attention_mask"],
		diagnostics: null,
		inferByteStem: vi.fn(async () => ({ logits: [[0, 0, 0]], numLabels: 3 })),
		release: vi.fn(async () => {}),
	})
}

const MODEL_URL = "https://cdn.example/mailwoman/v12/model.mwn1"
const GB_INDEX = "https://cdn.example/mailwoman/v12/pair-index-gb.bin"
const IN_INDEX = "https://cdn.example/mailwoman/v12/pair-index-in.bin"
const NZ_INDEX = "https://cdn.example/mailwoman/v12/pair-index-nz.bin"

function pairHeader(country: string, transitionBeta?: number): PairIndexHeaderInput {
	return {
		country,
		delta: 5,
		foldVersion: 1,
		sourceMD5s: [],
		buildDate: "2026-07-24",
		...(transitionBeta ? { transitionBeta } : {}),
	}
}

function gbIndexBytes(): Uint8Array {
	return serializePairIndex(pairHeader("gb", 5), [
		{ child: "shoreditch", parent: "london", tag: "dependent_locality", parentTag: "locality" },
	])
}

function nzIndexBytes(): Uint8Array {
	return serializePairIndex(pairHeader("nz"), [
		{ child: "mangawhai", parent: "mangawhai", tag: "dependent_locality", parentTag: "locality" },
	])
}

function inIndexBytes(): Uint8Array {
	return serializePairIndex(pairHeader("in"), [
		{ child: "indiranagar", parent: "bengaluru", tag: "dependent_locality", parentTag: "locality" },
	])
}

function makeFetch(respond: (url: string) => Uint8Array | number): typeof fetch {
	return async (input) => {
		const url = String(input)
		const response = respond(url)

		if (typeof response === "number") {
			return new Response(null, { status: response, statusText: response === 404 ? "Not Found" : "Server Error" })
		}

		return new Response(response.slice().buffer)
	}
}

function baseOpts(fetchImpl: typeof fetch, pairIndexURLs: readonly string[], country?: string) {
	return {
		modelURL: MODEL_URL,
		gazetteerLexicon: "none" as const,
		countryLexicon: "none" as const,
		streetTypeLexicon: "none" as const,
		localitySurfaceLexicon: "none" as const,
		pairIndexURLs,
		postcodeBinaryURLs: [],
		...(country ? { country } : {}),
		fetchImpl,
	}
}

const dummyBytes = new Uint8Array([1, 2, 3])

beforeEach(() => {
	installMockRunner()
	capturedConfig = null
})

describe("resolvePairIndexCountry", () => {
	test("mirrors the node localeCountry derivation, widened to accept a bare country code", () => {
		expect(resolvePairIndexCountry(null)).toBe("us")
		expect(resolvePairIndexCountry("en-gb")).toBe("gb")
		expect(resolvePairIndexCountry("EN-GB")).toBe("gb")
		expect(resolvePairIndexCountry("gb")).toBe("gb")
		expect(resolvePairIndexCountry("fr-fr")).toBe("fr")
		expect(resolvePairIndexCountry("en-IN")).toBe("in")
	})
})

describe("detectPairIndexCountry", () => {
	test("routes Latin six-digit Indian PIN addresses to in while CJK-script addresses stay away from in", () => {
		expect(detectPairIndexCountry("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")).toBe("in")
		expect(detectPairIndexCountry("89/1, Bellary Rd, Byatarayanapura, Bengaluru, Karnataka 560092")).toBe("in")
		expect(detectPairIndexCountry("北京市朝阳区建国门外大街1号 100004")).toBe("jp")
	})
})

describe("LoadNeuralClassifierFromURLs — placetype-pair index", () => {
	test("a 404 pair index is skipped with a warn; the classifier STILL loads, prior off", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const fetchImpl = makeFetch((url) => (url.includes("pair-index") ? 404 : dummyBytes))

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX], "en-gb"))

		expect(result.classifier).toBeDefined()
		expect(capturedConfig?.placetypePair).toBeUndefined()
		expect(result.pairIndexes).toEqual([])

		const warned = warn.mock.calls.map((c) => String(c[0])).join("\n")
		expect(warned).toContain(GB_INDEX)
		expect(warned).toContain("404")

		warn.mockRestore()
	})

	test("a PRESENT-but-corrupt pair index (bad magic) degrades to a skip, not a brick", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const fetchImpl = makeFetch(() => dummyBytes)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX], "en-gb"))

		expect(result.classifier).toBeDefined()
		expect(capturedConfig?.placetypePair).toBeUndefined()
		expect(result.pairIndexes).toEqual([])
		expect(warn.mock.calls.map((c) => String(c[0])).join("\n")).toContain(GB_INDEX)

		warn.mockRestore()
	})

	test("LOAD-ALL: a gb index with NO country posture loads LIVE, but sets no config default (per-parse mode)", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const fetchImpl = makeFetch((url) => (url.includes("pair-index-gb") ? gbIndexBytes() : dummyBytes))

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX]))

		expect(result.classifier).toBeDefined()

		expect(capturedConfig?.placetypePair).toBeUndefined()

		const [gb] = result.pairIndexes
		expect(result.pairIndexes).toHaveLength(1)
		expect(gb!.url).toBe(GB_INDEX)
		expect(gb!.country).toBe("gb")
		expect(gb!.resolver).toBeInstanceOf(PairIndexLookup)
		expect(gb!.resolver.probe("shoreditch", "london")?.tag).toBe("dependent_locality")

		expect(warn).not.toHaveBeenCalled()

		warn.mockRestore()
	})

	test("CONFIG DEFAULT: a gb index under country 'en-gb' becomes the classifier's placetypePair posture pin", async () => {
		const fetchImpl = makeFetch((url) => (url.includes("pair-index-gb") ? gbIndexBytes() : dummyBytes))

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX], "en-gb"))

		const wired = capturedConfig?.placetypePair?.index
		expect(wired).toBeInstanceOf(PairIndexLookup)

		expect(capturedConfig?.placetypePair).toEqual({ index: wired })
		expect(wired!.probe("shoreditch", "london")?.tag).toBe("dependent_locality")
		expect(wired!.delta).toBe(5)
		expect(wired!.transitionBeta).toBe(5)

		expect(result.pairIndexes).toEqual([{ url: GB_INDEX, country: "gb", resolver: wired }])
	})

	test("A bare country code ('gb') pins the posture too — the browser-side widening", async () => {
		const fetchImpl = makeFetch((url) => (url.includes("pair-index-gb") ? gbIndexBytes() : dummyBytes))

		await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX], "gb"))

		expect(capturedConfig?.placetypePair?.index).toBeInstanceOf(PairIndexLookup)
	})

	test("CONFIG DEFAULT requested but neither matching index → warn nor default; the other indexes still load LIVE", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		const fetchImpl = makeFetch((url) =>
			url.includes("pair-index-gb") ? gbIndexBytes() : url.includes("pair-index-nz") ? nzIndexBytes() : dummyBytes
		)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX, NZ_INDEX], "fr-fr"))

		expect(capturedConfig?.placetypePair).toBeUndefined()

		expect(result.pairIndexes.map((i) => i.country)).toEqual(["gb", "nz"])
		expect(result.pairIndexes.every((i) => i.resolver instanceof PairIndexLookup)).toBe(true)

		const warned = warn.mock.calls.map((c) => String(c[0])).join("\n")
		expect(warned).toContain('"fr"')
		expect(warned).toContain('"gb"')

		warn.mockRestore()
	})

	test("Multi-locale LOAD-ALL: gb + nz both load LIVE; a 'en-gb' pin makes gb the config default, nz stays available", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		const fetchImpl = makeFetch((url) =>
			url.includes("pair-index-gb") ? gbIndexBytes() : url.includes("pair-index-nz") ? nzIndexBytes() : dummyBytes
		)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX, NZ_INDEX], "en-gb"))

		const wired = capturedConfig?.placetypePair?.index
		expect(wired).toBeInstanceOf(PairIndexLookup)

		const [gb, nz] = result.pairIndexes
		expect(gb).toEqual({ url: GB_INDEX, country: "gb", resolver: wired })
		expect(nz!.country).toBe("nz")
		expect(nz!.resolver).toBeInstanceOf(PairIndexLookup)
		expect(nz!.resolver.probe("mangawhai", "mangawhai")?.tag).toBe("dependent_locality")

		expect(warn).not.toHaveBeenCalled()

		warn.mockRestore()
	})

	test("selectPairIndexForText is bound on the LoadResult and picks among the loaded indexes", async () => {
		const fetchImpl = makeFetch((url) =>
			url.includes("pair-index-gb")
				? gbIndexBytes()
				: url.includes("pair-index-in")
					? inIndexBytes()
					: url.includes("pair-index-nz")
						? nzIndexBytes()
						: dummyBytes
		)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, [GB_INDEX, IN_INDEX, NZ_INDEX]))
		const gbResolver = result.pairIndexes.find((i) => i.country === "gb")!.resolver
		const inResolver = result.pairIndexes.find((i) => i.country === "in")!.resolver

		expect(result.selectPairIndexForText("10 Downing Street, London SW1A 2AA")).toEqual({ index: gbResolver })

		expect(result.selectPairIndexForText("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")).toEqual({
			index: inResolver,
		})

		expect(result.selectPairIndexForText("350 5th Ave, New York, NY 10118")).toBeNull()

		expect(result.selectPairIndexForText("Shoreditch London", { country: "en-gb" })).toEqual({ index: gbResolver })
	})

	test("Neither pairIndexURLs at all → empty exposure nor placetypePair config; selectPairIndexForText yields null", async () => {
		const fetchImpl = makeFetch(() => dummyBytes)

		const result = await loadNeuralClassifierFromURLs(baseOpts(fetchImpl, []))

		expect(result.classifier).toBeDefined()
		expect(result.pairIndexes).toEqual([])
		expect(capturedConfig?.placetypePair).toBeUndefined()
		expect(result.selectPairIndexForText("10 Downing Street, London SW1A 2AA")).toBeNull()
	})
})
