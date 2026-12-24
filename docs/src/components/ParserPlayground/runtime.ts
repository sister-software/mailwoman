// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * On-demand browser WASM neural parser loader for the inline playground.
 *
 * Dynamic imports keep initial page loads at zero extra bytes and zero network calls.
 * Once loaded, the packed classifier stays cached across pages for the session.
 */

import type { ReleaseAssets } from "@mailwoman/browser-runtime/load-assets"
import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"
import type { ViterbiTrellisTrace } from "@mailwoman/react/pipeline/viterbi/engine"

import type { PlaygroundChip } from "./presets.ts"

export interface LiveParseOutput {
	chips: PlaygroundChip[]
	nodes: ParsedComponent[]
	kind: string
	elapsedMs: number
	version: string
	backend: string
}

export interface LoadProgressCallbacks {
	onMessage: (message: string) => void
	onFraction: (fraction: number | null) => void
}

interface LoadedEngine {
	assets: ReleaseAssets
	version: string
	backend: string
}

let enginePromise: Promise<LoadedEngine> | null = null
let cachedEngine: LoadedEngine | null = null
const engineLoadedListeners = new Set<() => void>()

/**
 * Returns whether the browser WASM parser is already warm in memory.
 */
export function isEngineLoaded(): boolean {
	return cachedEngine != null
}

/**
 * Subscribes to be notified as soon as the browser WASM model finishes loading.
 */
export function onEngineLoaded(listener: () => void): () => void {
	engineLoadedListeners.add(listener)

	return () => {
		engineLoadedListeners.delete(listener)
	}
}

/**
 * Loads the published global packed neural parser (`model.mwn1` + Rust WASM SIMD kernel)
 * without opening any gazetteer database.
 */
export async function ensureLiveParser(callbacks: LoadProgressCallbacks): Promise<LoadedEngine> {
	if (cachedEngine) {
		return cachedEngine
	}

	if (enginePromise) {
		return enginePromise
	}

	const pending = (async (): Promise<LoadedEngine> => {
		callbacks.onMessage("Loading release manifest…")

		const [{ fetchReleasesManifest }, { loadReleaseAssets }, { GLOBAL_RELEASE_LOCALE }] = await Promise.all([
			import("@mailwoman/browser-runtime/manifest"),
			import("@mailwoman/browser-runtime/load-assets"),
			import("@mailwoman/browser-runtime/classify"),
		])

		const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE)

		if (!manifest) {
			throw new Error("Could not fetch the published Mailwoman browser release manifest.")
		}

		const release = manifest.releases.find((entry) => entry.version === manifest.defaultVersion) ?? manifest.releases[0]

		if (!release) {
			throw new Error("The browser release manifest lists no compatible model release.")
		}

		let backendName = "wasm-simd"
		const controller = new AbortController()

		const assets = await loadReleaseAssets(
			release,
			{
				signal: controller.signal,
				setProgress: (message) => callbacks.onMessage(message),
				setStepLabels: () => {},
				setStepIndex: () => {},
				setBackend: (name) => {
					backendName = name
				},
				setByteFraction: (fraction) => callbacks.onFraction(fraction),
			},
			{
				locale: manifest.locale,
				preferPackedModel: true,
				preferSlimFST: true,
				preferCompactPostcodes: true,
				preferBinaryLexicons: true,
			}
		)

		const loaded: LoadedEngine = {
			assets,
			version: release.version,
			backend: backendName,
		}

		cachedEngine = loaded

		for (const listener of engineLoadedListeners) {
			listener()
		}

		return loaded
	})()

	enginePromise = pending.catch((error: unknown) => {
		enginePromise = null
		throw error
	})

	return enginePromise
}

/**
 * Runs the loaded neural parser inside the browser tab with zero server requests.
 */
export async function parseInBrowser(input: string, callbacks: LoadProgressCallbacks): Promise<LiveParseOutput> {
	const engine = await ensureLiveParser(callbacks)
	const { runClassifyStage } = await import("@mailwoman/browser-runtime/classify")

	const stage = await runClassifyStage(input, {
		classifier: engine.assets.classifier,
		fst: engine.assets.fstMatcher,
		streetMorphology: engine.assets.streetMorphologyMatcher,
		anchorRegions: engine.assets.anchorRegions,
		selectPairIndex: engine.assets.selectPairIndex,
	})

	const kind = stage.kindResult?.kind ?? "structured_address"
	const nodes: ParsedComponent[] = kind === "non_address" ? [] : stage.nodes

	const chips: PlaygroundChip[] =
		kind === "non_address"
			? []
			: stage.nodes.map((node) => ({
					tag: node.tag,
					value: String(node.value ?? ""),
					confidence: node.confidence ?? undefined,
				}))

	return {
		chips,
		nodes,
		kind,
		elapsedMs: stage.timing.shape + stage.timing.classify,
		version: engine.version,
		backend: engine.backend,
	}
}

/**
 * Runs a full trace parse inside the browser tab so the Viterbi trellis can inspect live scores.
 */
export async function traceInBrowser(
	input: string,
	callbacks: LoadProgressCallbacks = { onMessage: () => {}, onFraction: () => {} }
): Promise<ViterbiTrellisTrace | null> {
	const engine = await ensureLiveParser(callbacks)
	const { runTraceStage } = await import("@mailwoman/browser-runtime/classify")

	return runTraceStage(input, {
		classifier: engine.assets.classifier,
		fst: engine.assets.fstMatcher,
	})
}
