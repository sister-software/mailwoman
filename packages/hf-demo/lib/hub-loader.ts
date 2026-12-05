// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Hugging Face Hub artifact planning and client-side model loading for the Static Space demo.
 *
 *   Fetches `model.mwn1`, `model-card.json`, non-US postcode anchors, slim GB sector postcodes,
 *   pair indexes, and optional slim decoder FST from `huggingface.co/sister-software/mailwoman-en-us`.
 *   The Space executes locally via Mailwoman's Rust `wasm32-simd128` kernel without calling R2 or Workers.
 */

import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"
import { loadNeuralClassifierFromURLs, type LoadFromURLsOptions, type LoadResult } from "@mailwoman/neural/web/loader"
import type { Preset } from "@mailwoman/react/common/PresetChips"
import type { VersionPickerProps } from "@mailwoman/react/map/geocoder/VersionPicker"
import type { PipelineLoadingState } from "@mailwoman/react/pipeline/types"
import type { FSTMatcherLike } from "mailwoman/browser-runtime/types"

export type ModelFamily = "en-us"

export type ModelSelection = "auto" | ModelFamily

export interface HFModelSpec {
	baseURL: string
	repo: string
	sizeLabel: string
}

export interface HFModelLoadPlan {
	family: ModelFamily
	spec: HFModelSpec
	modelURL: string
	modelCardURL: string
	postcodeBinaryURLs: readonly string[]
	postcodePrefixURLs: readonly string[]
	pairIndexURLs: readonly string[]
	slimFSTURL: string
	streetMorphologyFSTURL: string
}

export interface LoadedHFModelBundle {
	loaded: LoadResult
	version: string | null
	fst: FSTMatcherLike | null
	fstProvenance: FSTProvenance | null
	streetMorphology: FSTMatcherLike | null
}

export interface LoadHFModelBundleOptions {
	onProgress?: (state: PipelineLoadingState) => void
	fetchImpl?: typeof fetch
	loadClassifier?: (opts: LoadFromURLsOptions) => Promise<LoadResult>
	wasmURL?: string
}

/**
 * Published Hugging Face Hub repositories available in the Static Space demo.
 */
export const HF_MODEL_SPECS: Readonly<Record<ModelFamily, HFModelSpec>> = {
	"en-us": {
		baseURL: "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main",
		repo: "sister-software/mailwoman-en-us",
		sizeLabel: "~22 MiB",
	},
}

/**
 * Postcode anchor binaries loaded beside `model.mwn1`.
 *
 * Uses the slim sector-aggregated `postcode-gb-sectors.bin` (~129 KiB) instead of the full
 * 20 MiB `postcode-gb.bin` unit table so the browser keeps its download budget compact.
 */
const POSTCODE_ANCHOR_FILES = [
	"postcode-us.bin",
	"postcode-fr.bin",
	"postcode-de.bin",
	"postcode-es.bin",
	"postcode-it.bin",
	"postcode-gb-sectors.bin",
] as const

const POSTCODE_PREFIX_FILES = ["postcode-prefix-us.bin", "postcode-prefix-gb-esw.bin"] as const

const PAIR_INDEX_FILES = [
	"pair-index-us.bin",
	"pair-index-fr.bin",
	"pair-index-gb.bin",
	"pair-index-de.bin",
	"pair-index-es.bin",
	"pair-index-it.bin",
	"pair-index-in.bin",
	"pair-index-nz.bin",
] as const

const SLIM_FST_FILE = "fst-en-US-slim.bin"
const STREET_MORPHOLOGY_FST_FILE = "fst-street-morphology.bin"

/**
 * Staged loading step labels displayed while downloading `model.mwn1` and initializing WASM.
 */
export const LOAD_STEPS: readonly string[] = ["Fetch MWN1 model from Hugging Face", "Initialize Rust WASM kernel"]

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

/**
 * Formats a version string read from `model-card.json` with a leading `v`,
 * or returns `null` when the card declares no version.
 */
export function formatModelVersion(rawVersion: string | null | undefined): string | null {
	const trimmed = rawVersion?.trim()

	if (!trimmed) return null

	return trimmed.startsWith("v") ? trimmed : `v${trimmed}`
}

/**
 * Builds the model picker entries using the version read from `model-card.json` once loaded.
 */
export function buildModelVersions(version: string | null): VersionPickerProps["versions"] {
	const suffix = version ? ` ${version}` : ""

	return [
		{ version: "auto", label: `Auto (Global${suffix} byte-stem)` },
		{ version: "en-us", label: `Global${suffix} (byte-stem)` },
	]
}

/**
 * Returns the preset ISO country code when `input` matches one of {@link DEMO_PRESETS} verbatim,
 * or `undefined` when the visitor edited the address so structural detection decides.
 */
export function presetCountryForInput(input: string): string | undefined {
	const trimmed = input.trim()

	return DEMO_PRESETS.find((preset) => preset.value.trim() === trimmed)?.country
}

/**
 * Builds the complete set of Hugging Face Hub resolve URLs for one model family.
 */
export function buildHFModelLoadPlan(family: ModelFamily): HFModelLoadPlan {
	const spec = HF_MODEL_SPECS[family]
	const base = spec.baseURL

	return {
		family,
		spec,
		modelURL: `${base}/model.mwn1`,
		modelCardURL: `${base}/model-card.json`,
		postcodeBinaryURLs: POSTCODE_ANCHOR_FILES.map((file) => `${base}/${file}`),
		postcodePrefixURLs: POSTCODE_PREFIX_FILES.map((file) => `${base}/${file}`),
		pairIndexURLs: PAIR_INDEX_FILES.map((file) => `${base}/${file}`),
		slimFSTURL: `${base}/${SLIM_FST_FILE}`,
		streetMorphologyFSTURL: `${base}/${STREET_MORPHOLOGY_FST_FILE}`,
	}
}

/**
 * Wraps `baseFetch` to stream download byte progress for the packed `.mwn1` model binary.
 */
function trackingFetch(
	baseFetch: typeof fetch,
	onModelBytes: (loaded: number, total: number | null) => void
): typeof fetch {
	return async (resource, init) => {
		const response = await baseFetch(resource, init)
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

/**
 * Fetches and deserializes an optional browser FST binary, returning `null` when unavailable.
 */
async function loadOptionalFST(
	url: string,
	fetchImpl: typeof fetch
): Promise<{ matcher: FSTMatcherLike; provenance: FSTProvenance | null } | null> {
	let response: Response

	try {
		response = await fetchImpl(url)
	} catch {
		return null
	}

	if (!response.ok) return null

	try {
		const binary = await response.arrayBuffer()
		const fstModule = await import("@mailwoman/resolver-wof-sqlite/fst/deserialize-web")
		const matcher = fstModule.deserializeFSTWeb(binary) as FSTMatcherLike
		let provenance: FSTProvenance | null = null

		try {
			provenance = (fstModule.readFSTProvenanceWeb(binary) as FSTProvenance | null | undefined) ?? null
		} catch {
			// Legacy binaries without a provenance trailer still produce a valid matcher.
		}

		return { matcher, provenance }
	} catch {
		return null
	}
}

/**
 * Loads the packed MWN1 classifier and supporting artifacts from Hugging Face Hub.
 */
export async function loadHFModelBundle(
	family: ModelFamily,
	options: LoadHFModelBundleOptions = {}
): Promise<LoadedHFModelBundle> {
	const plan = buildHFModelLoadPlan(family)
	const label = `${plan.spec.repo} (${plan.spec.sizeLabel})`
	const baseFetch = options.fetchImpl ?? globalThis.fetch
	const loadClassifier = options.loadClassifier ?? loadNeuralClassifierFromURLs
	const onProgress = options.onProgress

	onProgress?.({
		progress: `Downloading ${label} from Hugging Face…`,
		stepLabels: [...LOAD_STEPS],
		stepIndex: 0,
		byteFraction: 0,
	})

	const fetchImpl = trackingFetch(baseFetch, (loaded, total) => {
		if (!onProgress) return

		const fraction = total ? loaded / total : null
		const complete = total != null && loaded >= total

		onProgress({
			progress: complete
				? `Initializing Rust WASM kernel for ${plan.spec.repo}…`
				: total
					? `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} / ${(total / 1_048_576).toFixed(1)} MiB`
					: `Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} MiB`,
			stepLabels: [...LOAD_STEPS],
			stepIndex: complete ? 1 : 0,
			byteFraction: fraction,
		})
	})

	const [loaded, slimFST, streetMorphologyFST] = await Promise.all([
		loadClassifier({
			modelURL: plan.modelURL,
			modelCardURL: plan.modelCardURL,
			postcodeBinaryURLs: plan.postcodeBinaryURLs,
			postcodePrefixURLs: plan.postcodePrefixURLs,
			pairIndexURLs: plan.pairIndexURLs,
			preferBinaryLexicons: true,
			...(options.wasmURL ? { wasmRunner: { wasmURL: options.wasmURL } } : {}),
			fetchImpl,
		}),
		loadOptionalFST(plan.slimFSTURL, baseFetch),
		loadOptionalFST(plan.streetMorphologyFSTURL, baseFetch),
	])

	const fst = slimFST?.matcher ?? null
	const streetMorphology = fst ? (streetMorphologyFST?.matcher ?? null) : null

	return {
		loaded,
		version: formatModelVersion(loaded.modelVersion),
		fst,
		fstProvenance: slimFST?.provenance ?? null,
		streetMorphology,
	}
}
