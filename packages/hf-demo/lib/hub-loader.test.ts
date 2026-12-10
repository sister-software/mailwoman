// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LoadFromURLsOptions, LoadResult } from "@mailwoman/neural/web/loader"
import type { PipelineLoadingState } from "@mailwoman/react/pipeline/types"
import { FSTMatcher } from "@mailwoman/resolver-wof-sqlite/fst/matcher"
import { serializeFST } from "@mailwoman/resolver-wof-sqlite/fst/serialize"
import { describe, expect, it, vi } from "vitest"

import {
	buildHFModelLoadPlan,
	buildModelVersions,
	DEMO_PRESETS,
	formatModelVersion,
	loadHFModelBundle,
	presetCountryForInput,
} from "#hub-loader"

const BASE = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"

function makeStubLoadResult(overrides: Partial<LoadResult> = {}): LoadResult {
	return {
		classifier: {} as LoadResult["classifier"],
		diagnostics: {
			backend: "neural-wasm-simd",
			modelBytes: 22_838_176,
			simd: true,
			scratchBytes: 1_048_576,
			linearMemoryBytes: 26_542_080,
		},
		labels: ["O"],
		modelVersion: "12.2.0",
		pairIndexes: [],
		selectPairIndexForText: () => null,
		release: async () => {},
		...overrides,
	}
}

function makeTinyFSTBinary(): Uint8Array {
	const matcher = new FSTMatcher([
		{ edges: new Map([["paris", 1]]), places: [] },
		{
			edges: new Map(),
			places: [
				{
					wofID: 101_751_119,
					placetype: "locality",
					name: "Paris",
					parentChain: [],
					referential: 0.95,
					encyclopedic: null,
					lat: 48.8566,
					lon: 2.3522,
					crossCountryBranches: null,
				},
			],
		},
	])

	return new Uint8Array(serializeFST(matcher, undefined, { slim: true }))
}

describe("formatModelVersion and buildModelVersions", () => {
	it("prefixes bare semver strings from model-card.json and leaves prefixed ones intact", () => {
		expect(formatModelVersion("12.2.0")).toBe("v12.2.0")
		expect(formatModelVersion("v12.3.0")).toBe("v12.3.0")
		expect(formatModelVersion("  13.0.0  ")).toBe("v13.0.0")
		expect(formatModelVersion("")).toBeNull()
		expect(formatModelVersion(null)).toBeNull()
		expect(formatModelVersion(undefined)).toBeNull()
	})

	it("renders dynamic picker labels without hardcoding a version before model-card.json loads", () => {
		expect(buildModelVersions(null)).toEqual([
			{ version: "auto", label: "Auto (Global byte-stem)" },
			{ version: "global", label: "Global (byte-stem)" },
		])

		expect(buildModelVersions("v12.2.0")).toEqual([
			{ version: "auto", label: "Auto (Global v12.2.0 byte-stem)" },
			{ version: "global", label: "Global v12.2.0 (byte-stem)" },
		])
	})
})

const SAMPLE_RELEASE = {
	version: "v12.4.0",
	label: "v12.4.0",
	description: "Global byte-stem release",
	modelSize: "22 MiB",
	tokenizerVocab: 0,
	steps: 80_000,
	hasFST: true,
	hasWOFDB: false,
	fstFile: "fst-global.bin",
	fstSlimFile: "fst-global-slim.bin",
	postcodeAnchors: ["postcode-us.bin", "postcode-fr.bin", "postcode-de.bin", "postcode-gb.bin"],
	postcodeAnchorsCompact: { "postcode-gb.bin": "postcode-gb-sectors.bin" },
	postcodePrefixes: ["postcode-prefix-us.bin", "postcode-prefix-gb-esw.bin"],
	artifacts: {
		"pair-index-gb.bin": { bytes: 100, sha256: "a".repeat(64) },
		"pair-index-in.bin": { bytes: 100, sha256: "b".repeat(64) },
		"pair-index-us.bin": { bytes: 100, sha256: "c".repeat(64) },
	},
}

describe("buildHFModelLoadPlan", () => {
	it("derives compact postcode anchors, prefixes, pair indexes, and FST URLs from ReleaseInfo", () => {
		const plan = buildHFModelLoadPlan("global", { release: SAMPLE_RELEASE })

		expect(plan.modelURL).toBe(`${BASE}/model.mwn1`)
		expect(plan.modelCardURL).toBe(`${BASE}/model-card.json`)
		expect(plan.slimFSTURL).toBe(`${BASE}/fst-global-slim.bin`)
		expect(plan.streetMorphologyFSTURL).toBe(`${BASE}/fst-street-morphology.bin`)

		expect(plan.postcodeBinaryURLs).toEqual([
			`${BASE}/postcode-us.bin`,
			`${BASE}/postcode-fr.bin`,
			`${BASE}/postcode-de.bin`,
			`${BASE}/postcode-gb-sectors.bin`,
		])

		expect(plan.postcodePrefixURLs).toEqual([`${BASE}/postcode-prefix-us.bin`, `${BASE}/postcode-prefix-gb-esw.bin`])

		expect(plan.pairIndexURLs).toEqual([
			`${BASE}/pair-index-gb.bin`,
			`${BASE}/pair-index-in.bin`,
			`${BASE}/pair-index-us.bin`,
		])

		expect(plan.postcodeBinaryURLs).not.toContain(`${BASE}/postcode-gb.bin`)

		// Full postcode anchor filenames stay active when `preferCompactPostcodes` is false.
		const fullPlan = buildHFModelLoadPlan("en-us", { release: SAMPLE_RELEASE, preferCompactPostcodes: false })

		expect(fullPlan.postcodeBinaryURLs).toContain(`${BASE}/postcode-gb.bin`)
	})

	it("returns empty auxiliary lists when no releases.json metadata is provided", () => {
		const plan = buildHFModelLoadPlan("global")

		expect(plan.postcodeBinaryURLs).toEqual([])
		expect(plan.postcodePrefixURLs).toEqual([])
		expect(plan.pairIndexURLs).toEqual([])
		expect(plan.slimFSTURL).toBeNull()
	})
})

describe("presetCountryForInput", () => {
	it("returns each preset's country when unchanged and undefined after editing", () => {
		for (const preset of DEMO_PRESETS) {
			expect(presetCountryForInput(preset.value)).toBe(preset.country)
			expect(presetCountryForInput(`  ${preset.value}  `)).toBe(preset.country)
		}

		expect(presetCountryForInput("10 Downing Street, London")).toBeUndefined()
	})
})

describe("loadHFModelBundle", () => {
	it("loads asset lists from releases.json, tracks MWN1 bytes, and degrades cleanly when FST is 404", async () => {
		const progressUpdates: PipelineLoadingState[] = []
		let capturedOpts: LoadFromURLsOptions | null = null

		const fetchImpl: typeof fetch = vi.fn(async (resource) => {
			const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url

			if (url.endsWith("/releases.json")) {
				return Response.json({
					locale: "global",
					defaultVersion: "v12.4.0",
					releases: [SAMPLE_RELEASE],
				})
			}

			if (url.endsWith("/model.mwn1")) {
				const payload = new Uint8Array(1024 * 512)

				return new Response(payload, {
					status: 200,
					headers: { "content-length": String(payload.byteLength) },
				})
			}

			return new Response(null, { status: 404 })
		})

		const loadClassifier = vi.fn(async (opts: LoadFromURLsOptions) => {
			capturedOpts = opts
			await opts.fetchImpl!(opts.modelURL)

			return makeStubLoadResult({ modelVersion: "12.4.0" })
		})

		const bundle = await loadHFModelBundle("global", {
			onProgress: (state) => progressUpdates.push(state),
			fetchImpl,
			loadClassifier,
			wasmURL: "https://example.test/assets/neural-infer-simd.wasm",
		})

		expect(bundle.version).toBe("v12.4.0")
		expect(bundle.fst).toBeNull()
		expect(bundle.streetMorphology).toBeNull()
		expect(bundle.fstProvenance).toBeNull()

		expect(capturedOpts).not.toBeNull()
		expect(capturedOpts!.modelURL).toBe(`${BASE}/model.mwn1`)
		expect(capturedOpts!.preferBinaryLexicons).toBe(true)
		expect(capturedOpts!.wasmRunner?.wasmURL).toBe("https://example.test/assets/neural-infer-simd.wasm")
		expect(capturedOpts!.postcodeBinaryURLs).toContain(`${BASE}/postcode-fr.bin`)
		expect(capturedOpts!.postcodeBinaryURLs).toContain(`${BASE}/postcode-gb-sectors.bin`)
		expect(capturedOpts!.pairIndexURLs).toContain(`${BASE}/pair-index-in.bin`)

		expect(progressUpdates.length).toBeGreaterThanOrEqual(2)
		expect(progressUpdates[0]?.stepIndex).toBe(0)
		expect(progressUpdates.at(-1)?.stepIndex).toBe(1)
		expect(progressUpdates.at(-1)?.byteFraction).toBe(1)
	})

	it("deserializes the optional slim FST declared in releases.json and street-morphology FST when present on Hub", async () => {
		const fstBytes = makeTinyFSTBinary()

		const fetchImpl: typeof fetch = vi.fn(async (resource) => {
			const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url

			if (url.endsWith("/releases.json")) {
				return Response.json({
					locale: "global",
					defaultVersion: "v12.4.0",
					releases: [SAMPLE_RELEASE],
				})
			}

			if (url.endsWith("/fst-global-slim.bin") || url.endsWith("/fst-street-morphology.bin")) {
				return new Response(fstBytes.slice(), { status: 200 })
			}

			return new Response(null, { status: 404 })
		})

		const loadClassifier = vi.fn(async () => makeStubLoadResult({ modelVersion: "12.2.0" }))

		const bundle = await loadHFModelBundle("global", {
			fetchImpl,
			loadClassifier,
			wasmURL: "https://example.test/assets/neural-infer-simd.wasm",
		})

		expect(bundle.version).toBe("v12.2.0")
		expect(bundle.fst).not.toBeNull()
		expect(bundle.streetMorphology).not.toBeNull()
		expect(bundle.fst?.walk(["paris"])?.accepted).toBe(true)
	})
})
