// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-side parse runtime for the Hugging Face Static Space demo.
 *
 *   Loads `model.mwn1` and supporting artifacts directly from `huggingface.co/sister-software/mailwoman-en-us`
 *   so the Space makes no requests to Mailwoman's R2 bucket or tile workers.
 */

import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import neuralWASMURL from "@mailwoman/neural/wasm/neural-infer-simd.wasm?url"
import { loadNeuralClassifierFromURLs, type LoadResult } from "@mailwoman/neural/web/loader"
import type { Preset } from "@mailwoman/react/common/PresetChips"
import type { VersionPickerProps } from "@mailwoman/react/map/geocoder/VersionPicker"
import type { PipelineLoadingState, PipelineRuntime } from "@mailwoman/react/pipeline/types"
import { parseStageLabelsFor, runClassifyStage } from "mailwoman/browser-runtime/classify"
import { useCallback, useEffect, useMemo, useState } from "react"

type ModelFamily = "en-us"

export type ModelSelection = "auto" | ModelFamily

interface ActiveModelInfo {
	family: ModelFamily
	repo: string
	version: string
	backend: string
}

interface HFParseRuntimeHandle {
	runtime: PipelineRuntime
	activeModel: ActiveModelInfo | null
}

interface LoadState {
	family: ModelFamily
	nonce: number
	ready: boolean
	loading: PipelineLoadingState | null
	errorMessage: string | null
}

const HF_MODEL_SPECS: Record<ModelFamily, { baseURL: string; repo: string; version: string; sizeLabel: string }> = {
	"en-us": {
		baseURL: "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main",
		repo: "sister-software/mailwoman-en-us",
		version: "v12.2.0",
		sizeLabel: "~22 MiB",
	},
}

/**
 * Model choices exposed in the Space's picker: unified global byte-stem covering Latin,
 * Cyrillic, Arabic, Indic, and CJK scripts.
 */
export const HF_MODEL_VERSIONS: VersionPickerProps["versions"] = [
	{ version: "auto", label: "Auto (Global v12.2.0 byte-stem)" },
	{ version: "en-us", label: "Global v12.2.0 (byte-stem)" },
]

/**
 * Initial address pre-filled and parsed on page load so visitors see a live result immediately.
 */
export const DEFAULT_ADDRESS = "350 5th Ave, New York, NY 10118"

/**
 * Example addresses spanning Latin-script and CJK locales for one-click parsing in the Space.
 */
export const DEMO_PRESETS: ReadonlyArray<Preset> = [
	{ label: "New York (US)", value: "350 5th Ave, New York, NY 10118", country: "us" },
	{ label: "Messy lowercase (US)", value: "1600 pennsylvania ave nw washington dc 20500", country: "us" },
	{ label: "Paris (FR)", value: "181 Rue du Chevaleret, 75013 Paris, France", country: "fr" },
	{ label: "Berlin (DE)", value: "Straußstraße 27, 12623 Berlin", country: "de" },
	{ label: "London (GB)", value: "55 Old Oak Common Lane, East Acton, London W3 7BA", country: "gb" },
	{ label: "Bengaluru (IN)", value: "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038", country: "in" },
	{ label: "Tokyo (JP)", value: "東京都千代田区丸の内1丁目9-1", country: "jp" },
	{ label: "Seoul (KR)", value: "서울특별시 중구 세종대로 110", country: "kr" },
	{ label: "Taipei (TW)", value: "台北市信義區市府路1號", country: "tw" },
]

const LOAD_STEPS = ["Fetch MWN1 model from Hugging Face", "Initialize Rust WASM kernel"]

const PARSE_STAGE_LABELS = parseStageLabelsFor(false)

const loadedModels = new Map<ModelFamily, Promise<LoadResult>>()

function initialLoadingState(family: ModelFamily): PipelineLoadingState {
	const spec = HF_MODEL_SPECS[family]

	return {
		progress: `Preparing ${spec.repo} ${spec.version} (${spec.sizeLabel})…`,
		stepLabels: LOAD_STEPS,
		stepIndex: 0,
		byteFraction: null,
	}
}

function chooseFamily(_text: string, selection: ModelSelection): ModelFamily {
	if (selection !== "auto") return selection

	return "en-us"
}

function trackingFetch(onModelBytes: (loaded: number, total: number | null) => void): typeof fetch {
	return async (resource, init) => {
		const response = await fetch(resource, init)
		const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url

		if (!url.endsWith(".mwn1") || !response.ok || !response.body) {
			return response
		}

		const contentLength = Number(response.headers.get("content-length") ?? 0) || null
		const reader = response.body.getReader()
		const chunks: Uint8Array[] = []
		let loaded = 0

		for (;;) {
			const { done, value } = await reader.read()

			if (done) break
			chunks.push(value)
			loaded += value.byteLength
			onModelBytes(loaded, contentLength)
		}

		const merged = new Uint8Array(loaded)
		let offset = 0

		for (const chunk of chunks) {
			merged.set(chunk, offset)
			offset += chunk.byteLength
		}

		return new Response(merged, { status: response.status, statusText: response.statusText, headers: response.headers })
	}
}

function loadClassifierFamily(
	family: ModelFamily,
	onProgress?: (state: PipelineLoadingState) => void
): Promise<LoadResult> {
	const existing = loadedModels.get(family)

	if (existing) return existing

	const spec = HF_MODEL_SPECS[family]
	const label = `${spec.repo} ${spec.version} (${spec.sizeLabel})`

	onProgress?.({
		progress: `Downloading ${label} from Hugging Face…`,
		stepLabels: LOAD_STEPS,
		stepIndex: 0,
		byteFraction: 0,
	})

	const fetchImpl = trackingFetch((loaded, total) => {
		if (!onProgress) return

		const fraction = total ? loaded / total : null
		const complete = total != null && loaded >= total

		onProgress({
			progress: complete
				? `Initializing Rust WASM kernel for ${spec.repo} ${spec.version}…`
				: total
					? `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} / ${(total / 1_048_576).toFixed(1)} MiB`
					: `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} MiB`,
			stepLabels: LOAD_STEPS,
			stepIndex: complete ? 1 : 0,
			byteFraction: fraction,
		})
	})

	const wasmURL = new URL(neuralWASMURL, globalThis.location.href).href

	const promise = loadNeuralClassifierFromURLs({
		modelURL: `${spec.baseURL}/model.mwn1`,
		modelCardURL: `${spec.baseURL}/model-card.json`,
		postcodeBinaryURLs: [`${spec.baseURL}/postcode-us.bin`],
		postcodePrefixURLs: [`${spec.baseURL}/postcode-prefix-us.bin`],
		pairIndexURLs: [`${spec.baseURL}/pair-index-us.bin`],
		preferBinaryLexicons: true,
		wasmRunner: { wasmURL },
		fetchImpl,
	}).catch((error) => {
		loadedModels.delete(family)
		throw error
	})

	loadedModels.set(family, promise)

	return promise
}

export function useHFParseRuntime(selection: ModelSelection): HFParseRuntimeHandle {
	const preloadFamily: ModelFamily = "en-us"
	const [reloadNonce, setReloadNonce] = useState(0)

	const [loadState, setLoadState] = useState<LoadState>(() => ({
		family: preloadFamily,
		nonce: 0,
		ready: false,
		loading: initialLoadingState(preloadFamily),
		errorMessage: null,
	}))

	const [activeModel, setActiveModel] = useState<ActiveModelInfo | null>(null)

	useEffect(() => {
		let cancelled = false

		void loadClassifierFamily(preloadFamily, (next) => {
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
			.then((loaded) => {
				if (cancelled) return

				const spec = HF_MODEL_SPECS[preloadFamily]

				setActiveModel({
					family: preloadFamily,
					repo: spec.repo,
					version: spec.version,
					backend: loaded.diagnostics?.backend ?? "wasm",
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
		loadedModels.delete(preloadFamily)
		setReloadNonce((count) => count + 1)
	}, [preloadFamily])

	const runParse = useCallback(
		async (input: string, hooks: { onStage: (stage: number) => void }): Promise<ParseResult> => {
			const trimmed = input.trim()

			if (!trimmed) {
				throw new Error("Enter an address to parse.")
			}

			const family = chooseFamily(trimmed, selection)
			const loaded = await loadClassifierFamily(family)
			const spec = HF_MODEL_SPECS[family]

			const stage = await runClassifyStage(
				input,
				{
					classifier: loaded.classifier,
					anchorRegions: loaded.anchorRegions ?? null,
					selectPairIndex: (text, opts) => loaded.selectPairIndexForText(text, opts) ?? undefined,
				},
				{ onClassifierStart: () => hooks.onStage(1) }
			)

			setActiveModel({
				family,
				repo: spec.repo,
				version: spec.version,
				backend: loaded.diagnostics?.backend ?? "wasm",
			})

			return {
				input,
				tree: stage.tree,
				nodes: stage.nodes,
				kindResult: stage.kindResult,
				timing: { shape: stage.timing.shape, classify: stage.timing.classify, resolve: null },
				resolved: null,
				candidates: [],
				fstActive: false,
				fstProvenance: null,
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

	return { runtime, activeModel }
}
