// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Hugging Face Hub artifact planning and client-side model loading for the Static Space demo.
 *
 *   Discovers `model.mwn1`, `model-card.json`, compact postcode anchors, postcode prefixes,
 *   pair indexes, and optional slim decoder FST from `releases.json` on the Hub repository.
 *   The Space executes locally via Mailwoman's Rust `wasm32-simd128` kernel without calling R2 or Workers.
 */

import {
	postcodeCompactAnchorsOf,
	fstFilesOf,
	normalizeReleasesManifest,
	postcodeAnchorFilesOf,
	postcodePrefixFilesOf,
	type ReleaseInfo,
	type WireReleasesManifest,
} from "@mailwoman/browser-runtime/manifest"
import type { FSTMatcherLike } from "@mailwoman/browser-runtime/types"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"
import { loadNeuralClassifierFromURLs, type LoadFromURLsOptions, type LoadResult } from "@mailwoman/neural/web/loader"
import type { Preset } from "@mailwoman/react/common/PresetChips"
import type { VersionPickerProps } from "@mailwoman/react/map/geocoder/VersionPicker"
import type { PipelineLoadingState } from "@mailwoman/react/pipeline/types"

export type ModelFamily = "global" | "en-us"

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
	slimFSTURL: string | null
	streetMorphologyFSTURL: string
}

export interface BuildHFModelLoadPlanOptions {
	/**
	 * Release descriptor parsed from `releases.json`, driving postcode anchors, prefixes,
	 * pair indexes, and FST filenames without hardcoded country lists.
	 */
	release?: ReleaseInfo | null
	/**
	 * Optional list of lowercase ISO 3166-1 alpha-2 country codes for pair indexes
	 * when not already listed under `release.artifacts`.
	 */
	pairIndexCountries?: readonly string[]
	/**
	 * When true (the default), substitutes compact postcode siblings listed in
	 * `release.postcodeAnchorsCompact` (or discovered from `release.artifacts`).
	 *
	 * @defaultValue `true`
	 */
	preferCompactPostcodes?: boolean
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
	/**
	 * Optional pre-fetched `ReleaseInfo` to bypass fetching `${base}/releases.json`.
	 */
	release?: ReleaseInfo | null
	preferCompactPostcodes?: boolean
}

const GLOBAL_HUB_SPEC: HFModelSpec = {
	baseURL: "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main",
	repo: "sister-software/mailwoman-en-us",
	sizeLabel: "~22 MiB",
}

/**
 * Published Hugging Face Hub repositories available in the Static Space demo.
 *
 * `"global"` is the neutral alias beside the historical `"en-us"` identifier.
 */
export const HF_MODEL_SPECS: Readonly<Record<ModelFamily, HFModelSpec>> = {
	global: GLOBAL_HUB_SPEC,
	"en-us": GLOBAL_HUB_SPEC,
}

const PAIR_INDEX_FILENAME = /^pair-index-[a-z]{2}\.bin$/u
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
		{ version: "global", label: `Global${suffix} (byte-stem)` },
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

function pairIndexFilesFromRelease(
	release: ReleaseInfo | null | undefined,
	explicitCountries?: readonly string[]
): readonly string[] {
	if (explicitCountries?.length) {
		return explicitCountries.map((cc) => `pair-index-${cc.trim().toLowerCase()}.bin`)
	}

	if (!release?.artifacts) return []

	return Object.keys(release.artifacts)
		.filter((name) => PAIR_INDEX_FILENAME.test(name))
		.toSorted()
}

/**
 * Builds the complete set of Hugging Face Hub resolve URLs for one model family
 * from its `releases.json` {@link ReleaseInfo}.
 */
export function buildHFModelLoadPlan(family: ModelFamily, options: BuildHFModelLoadPlanOptions = {}): HFModelLoadPlan {
	const spec = HF_MODEL_SPECS[family]
	const base = spec.baseURL
	const release = options.release ?? null
	const preferCompact = options.preferCompactPostcodes ?? true
	const compactMap = postcodeCompactAnchorsOf(release)

	const postcodeAnchors = postcodeAnchorFilesOf(release).map((file) =>
		preferCompact ? (compactMap[file] ?? file) : file
	)

	const postcodePrefixes = postcodePrefixFilesOf(release)
	const pairIndexFiles = pairIndexFilesFromRelease(release, options.pairIndexCountries)
	const fstFiles = fstFilesOf(release)
	const selectedFST = fstFiles.slim ?? fstFiles.full

	return {
		family,
		spec,
		modelURL: `${base}/model.mwn1`,
		modelCardURL: `${base}/model-card.json`,
		postcodeBinaryURLs: postcodeAnchors.map((file) => `${base}/${file}`),
		postcodePrefixURLs: postcodePrefixes.map((file) => `${base}/${file}`),
		pairIndexURLs: pairIndexFiles.map((file) => `${base}/${file}`),
		slimFSTURL: selectedFST ? `${base}/${selectedFST}` : null,
		streetMorphologyFSTURL: `${base}/${STREET_MORPHOLOGY_FST_FILE}`,
	}
}

async function fetchHubDefaultRelease(baseURL: string, fetchImpl: typeof fetch): Promise<ReleaseInfo | null> {
	try {
		const res = await fetchImpl(`${baseURL}/releases.json`)

		if (!res.ok) return null

		const manifest = normalizeReleasesManifest((await res.json()) as WireReleasesManifest)

		return manifest.releases.find((entry) => entry.version === manifest.defaultVersion) ?? manifest.releases[0] ?? null
	} catch {
		return null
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
	const spec = HF_MODEL_SPECS[family]
	const baseFetch = options.fetchImpl ?? globalThis.fetch

	const release =
		options.release !== undefined ? options.release : await fetchHubDefaultRelease(spec.baseURL, baseFetch)

	const plan = buildHFModelLoadPlan(family, {
		release,
		preferCompactPostcodes: options.preferCompactPostcodes,
	})

	const label = `${plan.spec.repo} (${plan.spec.sizeLabel})`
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
		plan.slimFSTURL ? loadOptionalFST(plan.slimFSTURL, baseFetch) : Promise.resolve(null),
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
