// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Local artifact discovery under `$MAILWOMAN_DATA_ROOT/models/` for Node sessions.
 *
 * Skips all probes when `autoDiscoverCorrectionArtifacts`, `learnedRanker`,
 * and `neuralSpanRetrieval` are all `false`.
 * Missing or partial artifacts are skipped without throwing or warning.
 *
 * The `span-embed-v1.mwn1` WASM runner stays unloaded until a fallback miss calls it.
 */

import { ConsoleLogger } from "@mailwoman/logger"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { isDirectory, isFile, pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import {
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import type { LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import {
	DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
	DEFAULT_MAX_COUNTRY_SIDECAR_BYTES,
	DEFAULT_MAX_LOADED_COUNTRIES,
	ScopedRBQ1IndexMap,
	type CountryRBQ1DirectoryManifest,
} from "#geocode/correction/learned-routing/scoped-index"

/**
 * Candidate filenames probed under `$MAILWOMAN_DATA_ROOT/models/` for the GBDT ranker in preference order.
 */
export const CORRECTION_RANKER_CANDIDATE_FILENAMES = [
	"correction-ranker-v6.json",
	"correction-ranker-v5.json",
	"correction-ranker.json",
] as const

/**
 * Filename of the packed byte-stem span encoder under `$MAILWOMAN_DATA_ROOT/models/`.
 */
export const SPAN_EMBED_MODEL_FILENAME = "span-embed-v1.mwn1"

/**
 * Directory name for per-country `RBQ1` + `RBM1` v2 files under `$MAILWOMAN_DATA_ROOT/models/`.
 */
export const SPAN_EMBED_BY_COUNTRY_DIRNAME = "span-embed-v1-by-country-v2"

/**
 * Paths discovered under `<dataRoot>/models/` for opt-in learned correction components.
 */
export interface DiscoveredCorrectionArtifacts {
	readonly rankerPath: PathBuilder | null
	readonly spanEmbedModelPath: PathBuilder | null
	readonly byCountryIndexDir: PathBuilder | null
}

/**
 * Lazily initialized local `span-embed-v1.mwn1` + `by-country-v2` retriever handle.
 */
export interface LazyDiscoveredSpanRetriever {
	readonly retriever: LearnedSpanRetriever
	readonly isLoaded: () => boolean
	readonly release: () => Promise<void>
}

/**
 * Probes `<dataRoot>/models/` for optional correction ranker, `span-embed-v1.mwn1`,
 * and `span-embed-v1-by-country-v2/manifest.json` artifacts.
 *
 * Returns `null` for any missing or incomplete entry without throwing.
 */
export async function discoverCorrectionArtifacts(
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<DiscoveredCorrectionArtifacts> {
	const modelsDir = PathBuilder.from(dataRoot.toString())("models")

	if (!(await isDirectory(modelsDir))) {
		return {
			rankerPath: null,
			spanEmbedModelPath: null,
			byCountryIndexDir: null,
		}
	}

	let rankerPath: PathBuilder | null = null

	for (const filename of CORRECTION_RANKER_CANDIDATE_FILENAMES) {
		const candidate = modelsDir(filename)

		if (await isFile(candidate)) {
			rankerPath = candidate

			break
		}
	}

	const modelCandidate = modelsDir(SPAN_EMBED_MODEL_FILENAME)
	const spanEmbedModelPath = (await isFile(modelCandidate)) ? modelCandidate : null

	const dirCandidate = modelsDir(SPAN_EMBED_BY_COUNTRY_DIRNAME)

	const byCountryIndexDir =
		(await isDirectory(dirCandidate)) && (await isFile(dirCandidate("manifest.json"))) ? dirCandidate : null

	return {
		rankerPath,
		spanEmbedModelPath,
		byCountryIndexDir,
	}
}

/**
 * Creates a {@link LearnedSpanRetriever} that defers loading `span-embed-v1.mwn1` until first fallback.
 *
 * Deterministic exact matches never call `embedSpan` or `loadScopeBlob`, so exact-path overhead stays zero.
 */
export function createLazyDiscoveredSpanRetriever(opts: {
	readonly modelPath: PathBuilderLike
	readonly byCountryDir: PathBuilderLike
	readonly maxLoadedCountries?: number
}): LazyDiscoveredSpanRetriever {
	const modelPath = PathBuilder.from(opts.modelPath.toString())
	const dir = PathBuilder.from(opts.byCountryDir.toString())
	const maxLoadedCountries = opts.maxLoadedCountries ?? DEFAULT_MAX_LOADED_COUNTRIES

	let loaded: { readonly map: ScopedRBQ1IndexMap; readonly release: () => Promise<void> } | null = null
	let loading: Promise<{ readonly map: ScopedRBQ1IndexMap; readonly release: () => Promise<void> }> | null = null

	const ensureLoaded = async () => {
		if (loaded != null) return loaded

		if (loading != null) return loading

		loading = (async () => {
			const [mwn1Buffer, manifest] = await Promise.all([
				readLocalBuffer(modelPath),
				readLocalJSONFile<CountryRBQ1DirectoryManifest>(dir("manifest.json")),
			])

			const mwn1Bytes = new Uint8Array(mwn1Buffer)
			const parsed = readMWN1(mwn1Bytes)
			const byteWindow = parsed.config.byteWindow
			const runner = await WebNeuralWASMRunner.fromBytes(mwn1Bytes)

			const map = new ScopedRBQ1IndexMap({
				manifest,
				embedSpan: (text) => runner.embedByteStem(segmentByteUnits(text), byteWindow),
				loadCountryBlob: async (_country, entry) => {
					const blobPath = dir(entry.file)

					if (!(await pathExists(blobPath))) return null

					return new Uint8Array(await readLocalBuffer(blobPath))
				},
				loadCountrySidecar: async (_country, entry) => {
					if (!entry.sidecarFile) return null

					const sidecarPath = dir(entry.sidecarFile)

					if (!(await pathExists(sidecarPath))) return null

					return new Uint8Array(await readLocalBuffer(sidecarPath))
				},
				maxBlobBytes: DEFAULT_MAX_COUNTRY_RBQ1_BYTES,
				maxSidecarBytes: DEFAULT_MAX_COUNTRY_SIDECAR_BYTES,
				maxLoadedCountries,
			})

			loaded = { map, release: () => runner.release() }

			return loaded
		})()

		try {
			return await loading
		} finally {
			loading = null
		}
	}

	const retriever: LearnedSpanRetriever = {
		indexVersion: `discovered:${modelPath.toString()}:${dir.toString()}`,
		embedSpan: async (text) => (await ensureLoaded()).map.embedSpan(text),
		loadScopeBlob: async (scopeKey) => (await ensureLoaded()).map.loadScopeBlob(scopeKey),
	}

	return {
		retriever,
		isLoaded: () => loaded != null,
		release: async () => {
			if (loaded != null) {
				const toRelease = loaded

				loaded = null
				await toRelease.release()
			}
		},
	}
}

/**
 * Resolves explicit or auto-discovered correction artifacts for a Node session.
 *
 * Skips all probes when `autoDiscoverCorrectionArtifacts`, `learnedRanker`,
 * and `neuralSpanRetrieval` are `false`.
 * Missing directories or partial files degrade to `null` handles without throwing or warning.
 */
export async function resolveSessionCorrectionArtifacts(options: {
	readonly dataRoot: PathBuilderLike
	readonly autoDiscoverCorrectionArtifacts: boolean
	readonly learnedRanker: boolean
	readonly neuralSpanRetrieval: boolean
	readonly learnedRankerArtifact?: LearnedCandidateRankerArtifact | null
	readonly learnedRankerArtifactPath?: string
	readonly spanEmbedRetriever?: LearnedSpanRetriever | null
}): Promise<{
	readonly learnedRankerArtifact: LearnedCandidateRankerArtifact | null
	readonly spanEmbedRetriever: LearnedSpanRetriever | null
	readonly discovered: DiscoveredCorrectionArtifacts | null
	readonly release: () => Promise<void>
}> {
	let learnedRankerArtifact: LearnedCandidateRankerArtifact | null = options.learnedRankerArtifact ?? null

	if (!learnedRankerArtifact && options.learnedRankerArtifactPath) {
		const rawArtifact = await readLocalJSONFile<unknown>(options.learnedRankerArtifactPath)

		learnedRankerArtifact = validateLearnedRankerArtifact(rawArtifact)
	}

	let spanEmbedRetriever: LearnedSpanRetriever | null = options.spanEmbedRetriever ?? null

	const needRankerDiscovery =
		learnedRankerArtifact == null &&
		!options.learnedRankerArtifactPath &&
		(options.autoDiscoverCorrectionArtifacts || options.learnedRanker)

	const needRetrieverDiscovery =
		spanEmbedRetriever == null && (options.autoDiscoverCorrectionArtifacts || options.neuralSpanRetrieval)

	if (!needRankerDiscovery && !needRetrieverDiscovery) {
		return {
			learnedRankerArtifact,
			spanEmbedRetriever,
			discovered: null,
			release: async () => {},
		}
	}

	const discovered = await discoverCorrectionArtifacts(options.dataRoot)

	if (needRankerDiscovery && discovered.rankerPath != null) {
		try {
			const rawArtifact = await readLocalJSONFile<unknown>(discovered.rankerPath)

			learnedRankerArtifact = validateLearnedRankerArtifact(rawArtifact)
		} catch (error) {
			ConsoleLogger.prefix("geocode").warn(
				{ err: error },
				`Skipping invalid auto-discovered correction ranker at ${discovered.rankerPath.toString()}`
			)
		}
	}

	let lazyRetriever: LazyDiscoveredSpanRetriever | null = null

	if (needRetrieverDiscovery && discovered.spanEmbedModelPath != null && discovered.byCountryIndexDir != null) {
		lazyRetriever = createLazyDiscoveredSpanRetriever({
			modelPath: discovered.spanEmbedModelPath,
			byCountryDir: discovered.byCountryIndexDir,
		})

		spanEmbedRetriever = lazyRetriever.retriever
	}

	return {
		learnedRankerArtifact,
		spanEmbedRetriever,
		discovered,
		release: async () => {
			await lazyRetriever?.release()
		},
	}
}
