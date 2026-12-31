// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The release loader starts the FST, morphology, calibration and neural WASM fetches
 *   beside the classifier, starts the card and model fetches before the loader chunk
 *   resolves, and still advances the step labels in order.
 */

import type { LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, afterEach, describe, expect, test, vi } from "vitest"

const { classifierLoad, fstLoad, morphologyLoad } = vi.hoisted(() => ({
	classifierLoad: vi.fn(),
	fstLoad: vi.fn(),
	morphologyLoad: vi.fn(),
}))

vi.mock("@mailwoman/neural/web/loader", () => ({ loadNeuralClassifierFromURLs: classifierLoad }))

vi.mock("@mailwoman/resolver-wof-wasm/httpvfs/database", () => ({
	openRangeDatabase: async () => {
		throw new Error("Range 0-65535 of candidate.db returned HTTP 502")
	},
}))

vi.mock("#resources", async (importOriginal) => ({
	...(await importOriginal<typeof import("#resources")>()),
	loadFSTGazetteer: fstLoad,
	loadStreetMorphologyFST: morphologyLoad,
}))

// The root vitest config shares one module graph per worker, so the loader is re-evaluated against these mocks.
vi.resetModules()
afterAll(() => vi.resetModules())

const { loadReleaseAssets, openCandidateTableLookup, openCandidateTableLookupFromDatabase } =
	await import("#load-assets")

const { ArtifactLoadError } = await import("#artifact-ledger")

const WASM_URL = "https://earth.example/assets/neural-infer-simd.wasm"

function makeProgress(events: string[]) {
	return {
		signal: new AbortController().signal,
		setProgress: () => {},
		setStepLabels: (labels: string[]) => events.push(`labels:${labels.join("|")}`),
		setStepIndex: (index: number) => events.push(`step:${index}`),
		setBackend: () => {},
	}
}

afterEach(() => {
	vi.unstubAllGlobals()
	classifierLoad.mockReset()
	fstLoad.mockReset()
	morphologyLoad.mockReset()
})

describe("loadReleaseAssets", () => {
	test("the FST, morphology, calibration and wasm fetches start before the classifier resolves", async () => {
		const events: string[] = []
		const requested: string[] = []

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			requested.push(String(input))

			return new Response(null, { status: 404 })
		})

		let resolveClassifier: (value: unknown) => void = () => {}

		classifierLoad.mockImplementation(
			(opts: { wasmRunner?: { wasmBytes?: Promise<Uint8Array | null> } }) =>
				new Promise((resolve) => {
					events.push(`classifier:wasm=${opts.wasmRunner?.wasmBytes ? "early" : "none"}`)
					resolveClassifier = resolve
				})
		)

		fstLoad.mockImplementation(async () => {
			events.push("fst")

			return { matcher: { fst: true }, provenance: null }
		})

		morphologyLoad.mockImplementation(async () => {
			events.push("morphology")

			return { morphology: true }
		})

		const loading = loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: true, hasWOFDB: false } as Parameters<typeof loadReleaseAssets>[0],
			makeProgress(events),
			{ neuralWASMURL: WASM_URL }
		)

		await vi.waitFor(() => expect(events).toContain("classifier:wasm=early"))
		expect(events).toEqual(expect.arrayContaining(["fst", "morphology"]))
		expect(requested).toContain(WASM_URL)
		expect(requested.some((url) => url.endsWith("calibration.json"))).toBe(true)
		// The step index is the stage in progress, so the classifier step is current while the model loads.
		expect(events.filter((event) => event.startsWith("step:"))).toEqual(["step:0"])

		resolveClassifier({ classifier: {}, diagnostics: null })

		const assets = await loading

		// Two stages: the FST stage after the classifier, then 2, every stage done.
		expect(events.filter((event) => event.startsWith("step:"))).toEqual(["step:0", "step:1", "step:2"])
		expect(assets.fstMatcher).toEqual({ fst: true })
		expect(assets.streetMorphologyMatcher).toEqual({ morphology: true })
		expect(assets.calibrator).toBeNull()
	})

	test("a host's own wasm binary reaches the classifier, and the loader requests no wasm URL", async () => {
		const requested: string[] = []
		const binary = new Uint8Array([0, 97, 115, 109])

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			requested.push(String(input))

			return new Response(null, { status: 404 })
		})

		let handed: Uint8Array | null = null

		classifierLoad.mockImplementation(async (opts: { wasmRunner?: { wasmBytes?: Promise<Uint8Array | null> } }) => {
			handed = (await opts.wasmRunner?.wasmBytes) ?? null

			return { classifier: {}, diagnostics: null }
		})

		await loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: false, hasWOFDB: false } as Parameters<typeof loadReleaseAssets>[0],
			makeProgress([]),
			{ neuralWASMBinary: binary, neuralWASMURL: WASM_URL }
		)

		expect(handed).toBe(binary)
		expect(requested).not.toContain(WASM_URL)
	})

	test("a byte-stem release defaults to model.mwn1, binary lexicons, compact postcodes, and slim FST with zero model.onnx requests", async () => {
		const requested: string[] = []

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			requested.push(String(input))

			return new Response("{}", { status: 200 })
		})

		let requestedAtLoaderCall: string[] = []
		let loaderOpts: Record<string, unknown> | null = null

		classifierLoad.mockImplementation(async (opts: Record<string, unknown>) => {
			requestedAtLoaderCall = [...requested]
			loaderOpts = opts
			const fetchImpl = opts["fetchImpl"] as typeof fetch
			await fetchImpl(opts["modelCardURL"] as string)
			await fetchImpl(opts["packedModelURL"] as string)

			return { classifier: {}, diagnostics: null }
		})

		fstLoad.mockResolvedValue({ matcher: { fst: true }, provenance: null })
		morphologyLoad.mockResolvedValue({ morphology: true })

		await loadReleaseAssets(
			{
				version: "v12.2.0",
				label: "v12.2.0",
				description: "",
				modelSize: "21.9 MiB",
				tokenizerVocab: 0,
				steps: 80_000,
				encoder: "byte-stem",
				hasFST: true,
				hasWOFDB: false,
				hasCalibration: false,
				splitEmbeddings: false,
				postcodeAnchors: ["postcode-us.bin", "postcode-gb.bin"],
				postcodeAnchorsCompact: { "postcode-gb.bin": "postcode-gb-sectors.bin" },
				fstFile: "fst-global.bin",
				fstSlimFile: "fst-global-slim.bin",
			},
			makeProgress([])
		)

		expect(loaderOpts?.["tokenizerURL"]).toBeUndefined()
		expect(requested.some((url) => url.endsWith("tokenizer.model"))).toBe(false)
		expect(requested.some((url) => url.endsWith("model.onnx"))).toBe(false)
		expect(requestedAtLoaderCall.filter((url) => url.endsWith("model-card.json"))).toHaveLength(1)
		expect(requestedAtLoaderCall.filter((url) => url.endsWith("model.mwn1"))).toHaveLength(1)
		expect(requested.filter((url) => url.endsWith("model.mwn1"))).toHaveLength(1)
		expect(loaderOpts?.["preferBinaryLexicons"]).toBe(true)

		expect(loaderOpts?.["postcodeBinaryURLs"]).toEqual([
			"https://public.mailwoman.post/mailwoman/en-us/v12.2.0/postcode-us.bin",
			"https://public.mailwoman.post/mailwoman/en-us/v12.2.0/postcode-gb-sectors.bin",
		])

		expect(fstLoad).toHaveBeenCalledWith("en-us", "v12.2.0", expect.any(Function), {
			slim: true,
			fstFile: "fst-global.bin",
			fstSlimFile: "fst-global-slim.bin",
		})
	})

	test("verifyingFetch passes slim artifacts when absent from v12.2.0 artifacts and checks sha256 when listed", async () => {
		const mwnBytes = new Uint8Array([0x4d, 0x57, 0x4e, 0x31])
		const digestBuf = await globalThis.crypto.subtle.digest("SHA-256", mwnBytes)
		const sha256 = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("")

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			if (String(input).endsWith("model.mwn1")) {
				return new Response(mwnBytes.slice().buffer, { status: 200 })
			}

			return new Response("{}", { status: 200 })
		})

		classifierLoad.mockImplementation(async (opts: { modelURL: string; fetchImpl: typeof fetch }) => {
			const res = await opts.fetchImpl(opts.modelURL)
			expect(new Uint8Array(await res.arrayBuffer())).toEqual(mwnBytes)

			return { classifier: {}, diagnostics: null }
		})

		// Live v12.2.0 style: artifacts omits model.mwn1.
		await expect(
			loadReleaseAssets(
				{
					version: "v12.2.0",
					label: "v12.2.0",
					description: "",
					modelSize: "21.9 MiB",
					tokenizerVocab: 0,
					steps: 80_000,
					encoder: "byte-stem",
					hasFST: false,
					hasWOFDB: false,
					hasCalibration: false,
					artifacts: { "model.onnx": { bytes: 100, sha256: "0".repeat(64) } },
				},
				makeProgress([])
			)
		).resolves.toBeDefined()

		// Future release style: artifacts lists model.mwn1 with matching digest.
		await expect(
			loadReleaseAssets(
				{
					version: "v12.3.0",
					label: "v12.3.0",
					description: "",
					modelSize: "21.9 MiB",
					tokenizerVocab: 0,
					steps: 80_000,
					encoder: "byte-stem",
					hasFST: false,
					hasWOFDB: false,
					hasCalibration: false,
					artifacts: { "model.mwn1": { bytes: mwnBytes.byteLength, sha256 } },
				},
				makeProgress([])
			)
		).resolves.toBeDefined()

		// Mismatched digest rejects.
		await expect(
			loadReleaseAssets(
				{
					version: "v12.3.0",
					label: "v12.3.0",
					description: "",
					modelSize: "21.9 MiB",
					tokenizerVocab: 0,
					steps: 80_000,
					encoder: "byte-stem",
					hasFST: false,
					hasWOFDB: false,
					hasCalibration: false,
					artifacts: { "model.mwn1": { bytes: mwnBytes.byteLength, sha256: "f".repeat(64) } },
				},
				makeProgress([])
			)
		).rejects.toThrow(/model\.mwn1 failed its integrity check/)
	})

	test("a failed prefetched card rejects at the loader's read, not before it", async () => {
		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			if (String(input).endsWith("model-card.json")) throw new SyntaxError("card unreadable")

			return new Response(null, { status: 404 })
		})

		classifierLoad.mockImplementation(async (opts: { modelCardURL: string; fetchImpl: typeof fetch }) => {
			await opts.fetchImpl(opts.modelCardURL)

			return { classifier: {}, diagnostics: null }
		})

		await expect(
			loadReleaseAssets(
				{ version: "v1", label: "v1", hasFST: false, hasWOFDB: false } as Parameters<typeof loadReleaseAssets>[0],
				makeProgress([])
			)
		).rejects.toThrow("card unreadable")
	})

	test("the morphology matcher is dropped when the gazetteer FST fails, and the failure is not unhandled", async () => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))
		classifierLoad.mockResolvedValue({ classifier: {}, diagnostics: null })
		fstLoad.mockRejectedValue(new Error("FST fetch failed (404)"))
		morphologyLoad.mockResolvedValue({ morphology: true })

		const assets = await loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: true, hasWOFDB: false } as Parameters<typeof loadReleaseAssets>[0],
			makeProgress([])
		)

		expect(assets.fstMatcher).toBeNull()
		expect(assets.streetMorphologyMatcher).toBeNull()
	})

	test("a failed model fetch rejects with an error naming the file, and the ledger records it", async () => {
		const snapshots: LoadLedgerSnapshot[] = []

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			if (String(input).endsWith("model.mwn1")) throw new SyntaxError("body truncated")

			return new Response("{}", { status: 200 })
		})

		classifierLoad.mockImplementation(async (opts: { modelURL: string; fetchImpl: typeof fetch }) => {
			await opts.fetchImpl(opts.modelURL)

			return { classifier: {}, diagnostics: null }
		})

		const failure = await loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: false, hasWOFDB: false } as Parameters<typeof loadReleaseAssets>[0],
			{ ...makeProgress([]), setLedger: (snapshot) => snapshots.push(snapshot) }
		).catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(ArtifactLoadError)
		expect((failure as Error).message).toBe("Couldn't load model.mwn1 (weights): body truncated")

		const model = snapshots.at(-1)?.entries.find((entry) => entry.url.endsWith("model.mwn1"))

		expect(model).toMatchObject({ role: "weights", state: "failed", error: "body truncated" })
	})

	test("the bundle reads the host's gazetteer, and releasing the bundle leaves it open", async () => {
		const events: string[] = []
		const closed: string[] = []
		const hosted = { findPlace: async () => [], close: () => void closed.push("gazetteer") }

		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))

		classifierLoad.mockResolvedValue({
			classifier: {},
			diagnostics: null,
			release: async () => void closed.push("classifier"),
		})

		const assets = await loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: false, hasWOFDB: true } as Parameters<typeof loadReleaseAssets>[0],
			makeProgress(events),
			{ gazetteer: { open: async () => hosted } }
		)

		expect(assets.lookup).toBe(hosted)
		expect(assets.gazetteerError).toBeNull()
		expect(events.filter((event) => event.startsWith("step:"))).toEqual(["step:0", "step:1", "step:2"])

		await assets.release()

		expect(closed).toEqual(["classifier"])
	})

	test("a gazetteer that fails to open is reported as degraded, and the steps still finish", async () => {
		const events: string[] = []
		const snapshots: LoadLedgerSnapshot[] = []

		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }))
		classifierLoad.mockResolvedValue({ classifier: {}, diagnostics: null })

		const assets = await loadReleaseAssets(
			{ version: "v1", label: "v1", hasFST: false, hasWOFDB: true } as Parameters<typeof loadReleaseAssets>[0],
			{ ...makeProgress(events), setLedger: (snapshot) => snapshots.push(snapshot) },
			{ gazetteer: { open: () => openCandidateTableLookup("/sqlite") } }
		)

		expect(assets.lookup).toBeNull()
		expect(assets.gazetteerError).toBe("Range 0-65535 of candidate.db returned HTTP 502")

		// No FST stage: the classifier, then the gazetteer, then 2, every stage done.
		expect(events.filter((event) => event.startsWith("step:"))).toEqual(["step:0", "step:1", "step:2"])

		const gazetteer = snapshots.at(-1)?.entries.find((entry) => entry.role === "gazetteer")

		expect(gazetteer).toMatchObject({ state: "failed", error: "Range 0-65535 of candidate.db returned HTTP 502" })

		// A 404 from an optional artifact reads as missing rather than failed.
		expect(snapshots.at(-1)?.entries.find((entry) => entry.role === "calibration")?.state).toBe("missing")
	})

	test("openCandidateTableLookupFromDatabase wraps a shared RangeDatabase without owning close()", async () => {
		const queries: string[] = []
		const closeSpy = vi.fn()

		const sharedDatabase = {
			query: async <Row = Record<string, unknown>>(sql: string): Promise<Row[]> => {
				queries.push(sql)

				return []
			},
			bytesRead: async () => 0,
			close: closeSpy,
		}

		const lookup = await openCandidateTableLookupFromDatabase(sharedDatabase)

		await vi.waitFor(() => expect(queries.length).toBeGreaterThan(0))

		lookup.close?.()

		expect(closeSpy).not.toHaveBeenCalled()
	})

	test("skips a stale calibration table whose model_version disagrees with the loaded model card", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

		const staleTable = {
			model: "en-us",
			model_version: "5.3.0",
			method: "isotonic",
			bins: 2,
			table: [
				{ lo: 0, hi: 0.5, center: 0.25, calibrated: 0.2 },
				{ lo: 0.5, hi: 1, center: 0.75, calibrated: 0.8 },
			],
		}

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			if (String(input).endsWith("calibration.json")) {
				return new Response(stringifyJSON(staleTable), { status: 200 })
			}

			return new Response("{}", { status: 200 })
		})

		classifierLoad.mockResolvedValue({ classifier: {}, diagnostics: null, modelVersion: "13.1.0" })

		try {
			const assets = await loadReleaseAssets(
				{
					version: "v13.1.0",
					label: "v13.1.0",
					hasFST: false,
					hasWOFDB: false,
					hasCalibration: true,
				} as Parameters<typeof loadReleaseAssets>[0],
				makeProgress([])
			)

			expect(assets.modelVersion).toBe("13.1.0")
			expect(assets.calibrator).toBeNull()
			expect(assets.calibrationTable).toBeNull()
			expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("5.3.0"))
		} finally {
			warnSpy.mockRestore()
		}
	})

	test("accepts a calibration table whose model_version matches the loaded model card", async () => {
		const matchingTable = {
			model: "en-us",
			model_version: "14.0.0",
			method: "isotonic",
			bins: 2,
			table: [
				{ lo: 0, hi: 0.5, center: 0.25, calibrated: 0.2 },
				{ lo: 0.5, hi: 1, center: 0.75, calibrated: 0.8 },
			],
		}

		vi.stubGlobal("fetch", async (input: string | URL | Request) => {
			if (String(input).endsWith("calibration.json")) {
				return new Response(stringifyJSON(matchingTable), { status: 200 })
			}

			return new Response("{}", { status: 200 })
		})

		classifierLoad.mockResolvedValue({ classifier: {}, diagnostics: null, modelVersion: "14.0.0" })

		const assets = await loadReleaseAssets(
			{
				version: "v14.0.0",
				label: "v14.0.0",
				hasFST: false,
				hasWOFDB: false,
				hasCalibration: true,
			} as Parameters<typeof loadReleaseAssets>[0],
			makeProgress([])
		)

		expect(assets.modelVersion).toBe("14.0.0")
		expect(assets.calibrator).not.toBeNull()
		expect(assets.calibrationTable).toEqual(matchingTable)
	})
})
