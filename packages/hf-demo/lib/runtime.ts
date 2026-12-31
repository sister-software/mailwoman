// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   React hook wiring the Hugging Face Static Space demo to {@link loadHFModelBundle}
 *   and {@link runClassifyStage}.
 */

import { parseStageLabelsFor, runClassifyStage, runTraceStage } from "@mailwoman/browser-runtime/classify"
import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import neuralWASMURL from "@mailwoman/neural/wasm/neural-infer-simd.wasm?url"
import type { PipelineLoadingState, PipelineRuntime } from "@mailwoman/react/pipeline/types"
import type { ViterbiTrellisTrace } from "@mailwoman/react/pipeline/viterbi/engine"
import { useCallback, useEffect, useMemo, useState } from "react"

import {
	HF_MODEL_SPECS,
	type LoadedHFModelBundle,
	loadHFModelBundle,
	LOAD_STEPS,
	type ModelFamily,
	type ModelSelection,
	presetCountryForInput,
} from "./hub-loader.ts"

interface ActiveModelInfo {
	family: ModelFamily
	repo: string
	version: string | null
	backend: string
}

interface HFParseRuntimeHandle {
	runtime: PipelineRuntime
	activeModel: ActiveModelInfo | null
	activeTrace: ViterbiTrellisTrace | null
}

interface LoadState {
	family: ModelFamily
	nonce: number
	ready: boolean
	loading: PipelineLoadingState | null
	errorMessage: string | null
}

/**
 * Initial address pre-filled and parsed on page load so visitors see a live result immediately.
 */
export const DEFAULT_ADDRESS = "350 5th Ave, New York, NY 10118"

const PARSE_STAGE_LABELS = parseStageLabelsFor(false)

const loadedBundles = new Map<ModelFamily, Promise<LoadedHFModelBundle>>()

function initialLoadingState(family: ModelFamily): PipelineLoadingState {
	const spec = HF_MODEL_SPECS[family]

	return {
		progress: `Preparing ${spec.repo} (${spec.sizeLabel})…`,
		stepLabels: [...LOAD_STEPS],
		stepIndex: 0,
		byteFraction: null,
	}
}

function chooseFamily(_text: string, selection: ModelSelection): ModelFamily {
	if (selection !== "auto") return selection

	return "global"
}

function defaultNeuralWASMURL(): string {
	const base = globalThis.location?.href

	return base ? new URL(neuralWASMURL, base).href : neuralWASMURL
}

function loadCachedBundle(
	family: ModelFamily,
	onProgress?: (state: PipelineLoadingState) => void
): Promise<LoadedHFModelBundle> {
	const existing = loadedBundles.get(family)

	if (existing) return existing

	const promise = loadHFModelBundle(family, { onProgress, wasmURL: defaultNeuralWASMURL() }).catch((error) => {
		loadedBundles.delete(family)
		throw error
	})

	loadedBundles.set(family, promise)

	return promise
}

export function useHFParseRuntime(selection: ModelSelection): HFParseRuntimeHandle {
	const preloadFamily: ModelFamily = "global"
	const [reloadNonce, setReloadNonce] = useState(0)

	const [loadState, setLoadState] = useState<LoadState>(() => ({
		family: preloadFamily,
		nonce: 0,
		ready: false,
		loading: initialLoadingState(preloadFamily),
		errorMessage: null,
	}))

	const [activeModel, setActiveModel] = useState<ActiveModelInfo | null>(null)
	const [activeTrace, setActiveTrace] = useState<ViterbiTrellisTrace | null>(null)

	useEffect(() => {
		let cancelled = false

		void loadCachedBundle(preloadFamily, (next) => {
			if (!cancelled) {
				setLoadState({
					family: preloadFamily,
					nonce: reloadNonce,
					ready: false,
					loading: next,
					errorMessage: null,
				})
			}
		})
			.then((bundle) => {
				if (cancelled) return

				const spec = HF_MODEL_SPECS[preloadFamily]

				setActiveModel({
					family: preloadFamily,
					repo: spec.repo,
					version: bundle.version,
					backend: bundle.loaded.diagnostics?.backend ?? "wasm",
				})

				setLoadState({
					family: preloadFamily,
					nonce: reloadNonce,
					ready: true,
					loading: null,
					errorMessage: null,
				})
			})
			.catch((error) => {
				if (cancelled) return

				setLoadState({
					family: preloadFamily,
					nonce: reloadNonce,
					ready: false,
					loading: null,
					errorMessage: error instanceof Error ? error.message : String(error),
				})
			})

		return () => {
			cancelled = true
		}
	}, [preloadFamily, reloadNonce])

	const retryLoad = useCallback(() => {
		loadedBundles.delete(preloadFamily)
		setReloadNonce((count) => count + 1)
	}, [preloadFamily])

	const runParse = useCallback(
		async (input: string, hooks: { onStage: (stage: number) => void }): Promise<ParseResult> => {
			const trimmed = input.trim()

			if (!trimmed) {
				throw new Error("Enter an address to parse.")
			}

			const family = chooseFamily(trimmed, selection)
			const bundle = await loadCachedBundle(family)
			const spec = HF_MODEL_SPECS[family]
			const presetCountry = presetCountryForInput(trimmed)

			const stage = await runClassifyStage(
				input,
				{
					classifier: bundle.loaded.classifier,
					fst: bundle.fst,
					streetMorphology: bundle.streetMorphology,
					anchorRegions: bundle.loaded.anchorRegions ?? null,
					selectPairIndex: (text, opts) => {
						const country = opts?.country ?? presetCountry

						return bundle.loaded.selectPairIndexForText(text, country ? { country } : undefined) ?? undefined
					},
				},
				{ onClassifierStart: () => hooks.onStage(1) }
			)

			setActiveModel({
				family,
				repo: spec.repo,
				version: bundle.version,
				backend: bundle.loaded.diagnostics?.backend ?? "wasm",
			})

			try {
				const trace = await runTraceStage(input, {
					classifier: bundle.loaded.classifier,
					fst: bundle.fst,
				})

				setActiveTrace(trace)
			} catch {
				setActiveTrace(null)
			}

			return {
				input,
				tree: stage.tree,
				nodes: stage.nodes,
				kindResult: stage.kindResult,
				timing: { shape: stage.timing.shape, classify: stage.timing.classify, resolve: null },
				resolved: null,
				candidates: [],
				fstActive: Boolean(bundle.fst),
				fstProvenance: bundle.fstProvenance,
			}
		},
		[selection]
	)

	const isCurrent = loadState.family === preloadFamily && loadState.nonce === reloadNonce
	const ready = isCurrent ? loadState.ready : false
	const loading = isCurrent ? loadState.loading : initialLoadingState(preloadFamily)
	const errorMessage = isCurrent ? loadState.errorMessage : null

	const runtime = useMemo<PipelineRuntime>(
		() => ({
			ready,
			runParse,
			parseStageLabels: PARSE_STAGE_LABELS,
			loading,
			errorMessage,
			retryLoad,
		}),
		[ready, runParse, loading, errorMessage, retryLoad]
	)

	return { runtime, activeModel, activeTrace }
}
