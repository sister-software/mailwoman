// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ArtifactRole, type LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import type { CalibrationTable } from "@mailwoman/core/decoder/calibration"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"
import { describe, expect, test, vi } from "vitest"

import { ArtifactLoadError } from "#artifact-ledger"
import type { runClassifyStage } from "#classify"
import { FamilyBundles } from "#family-bundles"
import type { loadReleaseAssets, ReleaseAssets } from "#load-assets"
import type { ReleaseInfo } from "#manifest"
import { ParserWorkerClient } from "#parser-worker/client"
import type { ParserWorkerInstance, ParserWorkerPort } from "#parser-worker/protocol"
import { attachParserWorkerHost } from "#parser-worker/worker"

/**
 * In-memory paired worker channel that runs message delivery on microtasks like a real Worker.
 */
function createWorkerPair(): {
	worker: ParserWorkerInstance & { terminated: boolean }
	hostPort: ParserWorkerPort
} {
	const clientListeners = new Set<(event: MessageEvent) => void>()
	const errorListeners = new Set<(event: ErrorEvent) => void>()
	const hostListeners = new Set<(event: MessageEvent) => void>()

	const worker: ParserWorkerInstance & { terminated: boolean } = {
		terminated: false,
		postMessage(message: unknown) {
			const cloned = structuredClone(message)

			queueMicrotask(() => {
				for (const listener of hostListeners) {
					listener({ data: cloned } as MessageEvent)
				}
			})
		},
		addEventListener(
			type: "message" | "error",
			listener: ((event: MessageEvent) => void) | ((event: ErrorEvent) => void)
		) {
			if (type === "message") {
				clientListeners.add(listener as (event: MessageEvent) => void)
			} else {
				errorListeners.add(listener as (event: ErrorEvent) => void)
			}
		},
		removeEventListener(
			type: "message" | "error",
			listener: ((event: MessageEvent) => void) | ((event: ErrorEvent) => void)
		) {
			if (type === "message") {
				clientListeners.delete(listener as (event: MessageEvent) => void)
			} else {
				errorListeners.delete(listener as (event: ErrorEvent) => void)
			}
		},
		terminate() {
			worker.terminated = true
			clientListeners.clear()
			errorListeners.clear()
			hostListeners.clear()
		},
	}

	const hostPort: ParserWorkerPort = {
		postMessage(message: unknown) {
			const cloned = structuredClone(message)

			queueMicrotask(() => {
				for (const listener of clientListeners) {
					listener({ data: cloned } as MessageEvent)
				}
			})
		},
		addEventListener(_type: "message", listener: (event: MessageEvent) => void) {
			hostListeners.add(listener)
		},
		removeEventListener(_type: "message", listener: (event: MessageEvent) => void) {
			hostListeners.delete(listener)
		},
	}

	return { worker, hostPort }
}

const SAMPLE_RELEASE: ReleaseInfo = {
	version: "v12.2.0",
	label: "v12.2.0",
	description: "Global byte-stem model",
	modelSize: "24 MB",
	tokenizerVocab: 0,
	steps: 50_000,
	hasFST: true,
	hasWOFDB: true,
	encoder: "byte-stem",
}

const SAMPLE_CALIBRATION: CalibrationTable = {
	model: "test",
	model_version: "v12.2.0",
	method: "isotonic",
	bins: 2,
	table: [
		{ lo: 0, hi: 0.5, center: 0.25, calibrated: 0.2 },
		{ lo: 0.5, hi: 1, center: 0.75, calibrated: 0.8 },
	],
}

describe("ParserWorkerClient and attachParserWorkerHost", () => {
	test("forwards progress, loads without gazetteer, classifies, traces, autocompletes, and falls back to postcodes", async () => {
		const { worker, hostPort } = createWorkerPair()
		const releaseSpy = vi.fn(async () => {})

		const traceSpy = vi.fn(async (input: string) => ({
			text: input,
			caseNormalized: false,
			pieces: [],
			anchor: null,
			gazetteer: null,
			logits: [],
			localeLogits: null,
			localeCountries: null,
			detectedSystem: null,
			systemSource: "off" as const,
			priors: [],
			emissions: [],
			labels: [],
			path: [],
			decode: "viterbi" as const,
			repairs: [],
			tokens: [],
		}))

		const ledgerSnapshot: LoadLedgerSnapshot = {
			entries: [],
			waitingForNetwork: 0,
		}

		const loadReleaseAssetsMock = vi.fn<typeof loadReleaseAssets>(async (release, progress) => {
			// The worker never opens the byte-range gazetteer.
			expect(release.hasWOFDB).toBe(false)

			progress.setProgress("Loading v12.2.0 model…")
			progress.setStepLabels(["Loading classifier", "Loading FST gazetteer"])
			progress.setStepIndex(0)
			progress.setByteFraction?.(0.5)
			progress.setBackend("wasm (24 MB int8)")
			progress.setByteFraction?.(null)
			progress.setStepIndex(1)
			progress.setLedger?.(ledgerSnapshot)

			const anchorMap = new Map([["90210", { lat: 34.0901, lon: -118.4065 }]])

			return {
				classifier: {
					parse: async (text: string) => ({ raw: text, roots: [] }),
					traceParse: traceSpy,
				},
				anchorLookup: anchorMap,
				fstMatcher: {
					walk: () => null,
					walkFrom: () => null,
					accepting: () => [],
					stateCount: 1,
					placeCount: 1,
				},
				fstProvenance: null,
				streetMorphologyMatcher: null,
				anchorRegions: null,
				lookup: null,
				gazetteerError: null,
				modelBytes: 24 * 1024 * 1024,
				calibrator: null,
				calibrationTable: SAMPLE_CALIBRATION,
				selectPairIndex: null,
				release: releaseSpy,
			} satisfies ReleaseAssets
		})

		const runClassifyStageMock = vi.fn<typeof runClassifyStage>(async (input, _deps, hooks) => {
			hooks?.onClassifierStart?.()

			return {
				tree: { raw: input, roots: [] },
				nodes: [],
				kindResult: { kind: "structured_address" as const, confidence: 0.9, alternatives: [] },
				knownFormats: [],
				timing: { shape: 1.2, classify: 8.4 },
			}
		})

		const autocompleteFSTMock = vi.fn(async (_matcher, query: string, limit: number) =>
			[{ value: `${query}land`, placetype: "locality" }].slice(0, limit)
		)

		const detach = attachParserWorkerHost(hostPort, {
			loadReleaseAssets: loadReleaseAssetsMock,
			runClassifyStage: runClassifyStageMock,
			autocompleteFST: autocompleteFSTMock,
		})

		using client = new ParserWorkerClient(worker)

		const events: string[] = []
		const byteFractions: Array<number | null> = []
		let receivedLedger: LoadLedgerSnapshot | null = null

		const loaded = await client.loadRelease(
			SAMPLE_RELEASE,
			{
				signal: new AbortController().signal,
				setProgress: (value) => events.push(`progress:${value}`),
				setStepLabels: (labels) => events.push(`labels:${labels.join(",")}`),
				setStepIndex: (index) => events.push(`step:${index}`),
				setBackend: (backend) => events.push(`backend:${backend}`),
				setByteFraction: (fraction) => byteFractions.push(fraction),
				setLedger: (snapshot) => {
					receivedLedger = snapshot
				},
			},
			{ neuralWASMURL: "/assets/neural-infer-simd.wasm" }
		)

		expect(loaded).toEqual({
			modelBytes: 24 * 1024 * 1024,
			backend: "wasm (24 MB int8)",
			fstActive: true,
			fstProvenance: null,
			supportsTrace: true,
			hasAnchorLookup: true,
			calibrationTable: SAMPLE_CALIBRATION,
		})

		expect(events).toContain("progress:Loading v12.2.0 model…")
		expect(events).toContain("labels:Loading classifier,Loading FST gazetteer")
		expect(events).toContain("backend:wasm (24 MB int8)")
		expect(byteFractions).toEqual([0.5, null])
		expect(receivedLedger).toEqual(ledgerSnapshot)

		let classifierStarted = false

		const classified = await client.classify("1600 Pennsylvania Ave NW, Washington, DC 20500", {
			onClassifierStart: () => {
				classifierStarted = true
			},
		})

		expect(classifierStarted).toBe(true)
		expect(classified.fstActive).toBe(true)
		expect(classified.timing).toEqual({ shape: 1.2, classify: 8.4 })

		const traced = await client.trace("90210")

		expect(traced?.text).toBe("90210")
		expect(traceSpy).toHaveBeenCalledWith("90210", { addressSystemConventions: "auto" })

		const suggestions = await client.autocomplete("Port", 6)

		expect(suggestions).toEqual([{ value: "Portland", placetype: "locality" }])

		const centroid = await client.postcodeFallback(["90210"])

		expect(centroid).toEqual({ key: "90210", lat: 34.0901, lon: -118.4065 })

		await client.release()
		expect(releaseSpy).toHaveBeenCalledTimes(1)

		detach()
	})

	test("reconstructs ArtifactLoadError across the worker boundary", async () => {
		const { worker, hostPort } = createWorkerPair()

		const failingLoad: typeof loadReleaseAssets = async () => {
			throw new ArtifactLoadError(
				{
					url: "https://public.mailwoman.post/mailwoman/en-us/v12.2.0/model.mwn1",
					role: ArtifactRole.Weights,
					received: 0,
					total: null,
					source: null,
					state: "failed",
					error: "digest mismatch",
				},
				new Error("digest mismatch")
			)
		}

		const detach = attachParserWorkerHost(hostPort, {
			loadReleaseAssets: failingLoad,
		})

		using client = new ParserWorkerClient(worker)

		const caught = await client
			.loadRelease(SAMPLE_RELEASE, {
				signal: new AbortController().signal,
				setProgress: () => {},
				setStepLabels: () => {},
				setStepIndex: () => {},
				setBackend: () => {},
			})
			.catch((error: unknown) => error)

		expect(caught).toBeInstanceOf(ArtifactLoadError)
		expect((caught as ArtifactLoadError).artifact?.role).toBe(ArtifactRole.Weights)

		detach()
	})

	test("disposes the worker synchronously via Symbol.dispose", () => {
		const { worker } = createWorkerPair()

		{
			using _client = new ParserWorkerClient(worker)
			expect(worker.terminated).toBe(false)
		}

		expect(worker.terminated).toBe(true)
	})

	test("reports the executed secondary family bundle's fstActive and fstProvenance on classify", async () => {
		const { worker, hostPort } = createWorkerPair()

		const spRelease: ReleaseInfo = {
			...SAMPLE_RELEASE,
			encoder: undefined,
		}

		const primaryFSTProvenance: FSTProvenance = {
			builtAt: "2026-12-01",
			stateCount: 100,
			placeCount: 50,
			importanceMatches: 25,
		}

		const secondaryFSTProvenance: FSTProvenance = {
			builtAt: "2026-12-02",
			stateCount: 42,
			placeCount: 19,
			importanceMatches: 7,
		}

		const secondaryBundle: ReleaseAssets = {
			classifier: { parse: async (text: string) => ({ raw: text, roots: [] }) },
			anchorLookup: null,
			fstMatcher: null,
			fstProvenance: secondaryFSTProvenance,
			streetMorphologyMatcher: null,
			anchorRegions: null,
			lookup: null,
			gazetteerError: null,
			modelBytes: 1024,
			calibrator: null,
			calibrationTable: null,
			selectPairIndex: null,
			release: async () => {},
		}

		const loadReleaseAssetsMock = vi.fn<typeof loadReleaseAssets>(async () => ({
			classifier: { parse: async (text: string) => ({ raw: text, roots: [] }) },
			anchorLookup: null,
			fstMatcher: {
				walk: () => null,
				walkFrom: () => null,
				accepting: () => [],
				stateCount: 1,
				placeCount: 1,
			},
			fstProvenance: primaryFSTProvenance,
			streetMorphologyMatcher: null,
			anchorRegions: null,
			lookup: null,
			gazetteerError: null,
			modelBytes: 2048,
			calibrator: null,
			calibrationTable: null,
			selectPairIndex: null,
			release: async () => {},
		}))

		const runClassifyStageMock = vi.fn<typeof runClassifyStage>(async (input) => ({
			tree: { raw: input, roots: [] },
			nodes: [],
			kindResult: { kind: "structured_address" as const, confidence: 0.9, alternatives: [] },
			knownFormats: [],
			timing: { shape: 1, classify: 2 },
		}))

		const familyBundles = new FamilyBundles<ReleaseAssets>({
			fetchManifest: async (family) => ({
				locale: family,
				defaultVersion: SAMPLE_RELEASE.version,
				releases: [spRelease],
			}),
			load: async () => secondaryBundle,
			dispose: async () => {},
		})

		const detach = attachParserWorkerHost(hostPort, {
			loadReleaseAssets: loadReleaseAssetsMock,
			runClassifyStage: runClassifyStageMock,
			familyBundlesFactory: () => familyBundles,
		})

		using client = new ParserWorkerClient(worker)

		await client.loadRelease(spRelease, {
			signal: new AbortController().signal,
			setProgress: () => {},
			setStepLabels: () => {},
			setStepIndex: () => {},
			setBackend: () => {},
		})

		const classified = await client.classify("東京都千代田区")

		expect(classified.fstActive).toBe(false)
		expect(classified.fstProvenance).toEqual(secondaryFSTProvenance)

		detach()
	})
})
