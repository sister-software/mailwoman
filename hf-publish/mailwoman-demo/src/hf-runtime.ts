// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-side parse runtime for the Hugging Face Static Space demo.
 *
 *   Loads ONNX artifacts directly from `huggingface.co/sister-software/{mailwoman-en-us,mailwoman-cjk}`
 *   so the Space makes no requests to Mailwoman's R2 bucket or tile workers.
 */

import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import { loadNeuralClassifierFromURLs, type LoadResult } from "@mailwoman/neural/web/loader"
import type { Preset } from "@mailwoman/react/common/PresetChips"
import type { VersionPickerProps } from "@mailwoman/react/map/geocoder/VersionPicker"
import type { PipelineLoadingState, PipelineRuntime } from "@mailwoman/react/pipeline/types"
import { type ClassifyStageDeps, parseStageLabelsFor, runClassifyStage } from "mailwoman/browser-runtime/classify"
import { useCallback, useEffect, useMemo, useState } from "react"

type ModelFamily = "en-us" | "cjk"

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
		version: "v12.0.0",
		sizeLabel: "~22 MiB",
	},
	cjk: {
		baseURL: "https://huggingface.co/sister-software/mailwoman-cjk/resolve/main",
		repo: "sister-software/mailwoman-cjk",
		version: "v0.0.3",
		sizeLabel: "~30 MiB",
	},
}

/**
 * Model choices exposed in the Space's picker: automatic script routing or either published Hub repo.
 */
export const HF_MODEL_VERSIONS: VersionPickerProps["versions"] = [
	{ version: "auto", label: "Auto (Global v12.0.0 + CJK v0.0.3)" },
	{ version: "en-us", label: "Global v12.0.0 (byte-stem)" },
	{ version: "cjk", label: "CJK v0.0.3 (char)" },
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

const CJK_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

const LOAD_STEPS = ["Fetch ONNX model from Hugging Face", "Initialize ONNX Runtime Web"]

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

function chooseFamily(text: string, selection: ModelSelection): ModelFamily {
	if (selection !== "auto") return selection

	return CJK_SCRIPT_PATTERN.test(text) ? "cjk" : "en-us"
}

function trackingFetch(onModelBytes: (loaded: number, total: number | null) => void): typeof fetch {
	return async (resource, init) => {
		const response = await fetch(resource, init)
		const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url

		if (!url.endsWith(".onnx") || !response.ok || !response.body) {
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
				? `Initializing ONNX Runtime Web for ${spec.repo} ${spec.version}…`
				: total
					? `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} / ${(total / 1_048_576).toFixed(1)} MiB`
					: `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} MiB`,
			stepLabels: LOAD_STEPS,
			stepIndex: complete ? 1 : 0,
			byteFraction: fraction,
		})
	})

	// Resolve against index.html so Vite's assets/ output directory doesn't shift the ort/ path.
	const wasmPathsRoot = new URL("./ort/", globalThis.location.href).href

	const promise = (
		family === "cjk"
			? loadNeuralClassifierFromURLs({
					modelURL: `${spec.baseURL}/model.onnx`,
					charVocabURL: `${spec.baseURL}/char-vocab.json`,
					modelCardURL: `${spec.baseURL}/model-card.json`,
					postcodeBinaryURLs: [],
					pairIndexURLs: [],
					runner: { wasmPathsRoot },
					fetchImpl,
				})
			: loadNeuralClassifierFromURLs({
					modelURL: `${spec.baseURL}/model.onnx`,
					modelCardURL: `${spec.baseURL}/model-card.json`,
					postcodeBinaryURLs: [`${spec.baseURL}/postcode-us.bin`],
					postcodePrefixURLs: [`${spec.baseURL}/postcode-prefix-us.bin`],
					pairIndexURLs: [`${spec.baseURL}/pair-index-us.bin`],
					runner: { wasmPathsRoot },
					fetchImpl,
				})
	).catch((error) => {
		loadedModels.delete(family)
		throw error
	})

	loadedModels.set(family, promise)

	return promise
}

export function useHFParseRuntime(selection: ModelSelection): HFParseRuntimeHandle {
	const preloadFamily: ModelFamily = selection === "cjk" ? "cjk" : "en-us"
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
				trimmed,
				{
					classifier: loaded.classifier as unknown as ClassifyStageDeps["classifier"],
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
				input: trimmed,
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
