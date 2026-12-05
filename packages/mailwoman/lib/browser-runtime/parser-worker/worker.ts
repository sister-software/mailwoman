// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Dedicated browser Parser Web Worker.
 *
 *   Hosts `loadReleaseAssets` (without the byte-range gazetteer), `WebNeuralWASMRunner`,
 *   byte-stem segmentation, slim FST matchers, postcode and pair indexes, on-demand
 *   `FamilyBundles`, `verifyingFetch` SHA-256 verification, `runClassifyStage`, `traceParse`,
 *   FST prefix autocomplete, and postcode centroid fallbacks off the browser main thread.
 */

import { ArtifactLoadError } from "#browser-runtime/artifact-ledger"
import { runClassifyStage } from "#browser-runtime/classify"
import { FamilyBundles, silentAssetProgress } from "#browser-runtime/family-bundles"
import { loadReleaseAssets, type ReleaseAssets } from "#browser-runtime/load-assets"
import type { ReleaseInfo } from "#browser-runtime/manifest"
import type {
	ParserWorkerClassifyResult,
	ParserWorkerLoadResult,
	ParserWorkerPort,
	ParserWorkerProgressEvent,
	ParserWorkerRequest,
	ParserWorkerResponse,
	ParserWorkerSuggestion,
} from "#browser-runtime/parser-worker/protocol"
import { postcodeCentroidFor } from "#browser-runtime/postcode-fallback"
import type { AssetLoadProgress, FSTMatcherLike } from "#browser-runtime/types"

/**
 * Injectable runtime hooks for testing the worker host in Node without real network or WASM files.
 */
export interface ParserWorkerHostDependencies {
	loadReleaseAssets?: typeof loadReleaseAssets
	runClassifyStage?: typeof runClassifyStage
	autocompleteFST?: (matcher: FSTMatcherLike, query: string, limit: number) => Promise<ParserWorkerSuggestion[]>
	familyBundlesFactory?: (neuralWASMURL: string | undefined) => FamilyBundles<ReleaseAssets>
}

async function defaultAutocompleteFST(
	matcher: FSTMatcherLike,
	query: string,
	limit: number
): Promise<ParserWorkerSuggestion[]> {
	const { autocomplete } = await import("@mailwoman/resolver-wof-sqlite/fst/autocomplete")

	const res = autocomplete(matcher as Parameters<typeof autocomplete>[0], query, {
		maxSuggestions: limit,
		dedupeByName: true,
	})

	return res.suggestions.map((suggestion) => ({ value: suggestion.name, placetype: suggestion.placetype }))
}

function serializeWorkerError(error: unknown): { message: string; failedArtifact: ArtifactLoadError["artifact"] } {
	if (error instanceof ArtifactLoadError) {
		return { message: error.message, failedArtifact: error.artifact }
	}

	return {
		message: error instanceof Error ? error.message : String(error),
		failedArtifact: null,
	}
}

/**
 * Attaches the Parser Web Worker RPC handler to `port` and returns a detach callback.
 */
export function attachParserWorkerHost(port: ParserWorkerPort, deps: ParserWorkerHostDependencies = {}): () => void {
	const loadAssetsImpl = deps.loadReleaseAssets ?? loadReleaseAssets
	const classifyImpl = deps.runClassifyStage ?? runClassifyStage
	const autocompleteImpl = deps.autocompleteFST ?? defaultAutocompleteFST

	let activeRelease: ReleaseInfo | null = null
	let activeAssets: ReleaseAssets | null = null
	let familyBundles: FamilyBundles<ReleaseAssets> | null = null
	let activeLoadController: AbortController | null = null
	let activeLoadID: number | null = null

	const post = (message: ParserWorkerResponse): void => {
		port.postMessage(message)
	}

	const releaseLoaded = async (): Promise<void> => {
		const prevAssets = activeAssets
		const prevFamilies = familyBundles

		activeRelease = null
		activeAssets = null
		familyBundles = null

		await Promise.all([prevFamilies?.dispose(), prevAssets?.release()])
	}

	const handleLoadRelease = async (
		id: number,
		release: ReleaseInfo,
		options?: { neuralWASMURL?: string; locale?: string; includeFST?: boolean; includeCalibration?: boolean }
	): Promise<ParserWorkerLoadResult> => {
		activeLoadController?.abort()

		const controller = new AbortController()

		activeLoadController = controller
		activeLoadID = id

		await releaseLoaded()

		let backend = "unknown"

		const emit = (event: ParserWorkerProgressEvent): void => {
			if (!controller.signal.aborted) {
				post({ type: "progress", id, event })
			}
		}

		const progress: AssetLoadProgress = {
			signal: controller.signal,
			setProgress: (value) => emit({ kind: "progress", value }),
			setStepLabels: (value) => emit({ kind: "stepLabels", value }),
			setStepIndex: (value) => emit({ kind: "stepIndex", value }),
			setBackend: (value) => {
				backend = value
				emit({ kind: "backend", value })
			},
			setByteFraction: (value) => emit({ kind: "byteFraction", value }),
			setLedger: (value) => emit({ kind: "ledger", value }),
		}

		// The byte-range gazetteer stays in the main-thread multiplexed SQLite worker,
		// so the parser worker never opens `candidate.db`.
		const effectiveRelease: ReleaseInfo = {
			...release,
			hasWOFDB: false,
			...(options?.includeFST === false ? { hasFST: false } : {}),
			...(options?.includeCalibration === false ? { hasCalibration: false } : {}),
		}

		const assets = await loadAssetsImpl(effectiveRelease, progress, {
			neuralWASMURL: options?.neuralWASMURL,
			locale: options?.locale,
		})

		if (controller.signal.aborted || activeLoadID !== id) {
			await assets.release()

			throw new Error("Release load aborted")
		}

		activeRelease = release
		activeAssets = assets

		familyBundles = deps.familyBundlesFactory
			? deps.familyBundlesFactory(options?.neuralWASMURL)
			: new FamilyBundles<ReleaseAssets>({
					load: (family, familyRelease) =>
						loadAssetsImpl({ ...familyRelease, hasWOFDB: false }, silentAssetProgress(), {
							neuralWASMURL: options?.neuralWASMURL,
							locale: family,
						}),
					dispose: (bundle) => bundle.release(),
				})

		return {
			modelBytes: assets.modelBytes ?? null,
			backend,
			fstActive: assets.fstMatcher != null,
			fstProvenance: assets.fstProvenance,
			supportsTrace: assets.classifier.traceParse != null,
			hasAnchorLookup: assets.anchorLookup != null,
			calibrationTable: assets.calibrationTable ?? null,
		}
	}

	const selectReaderForInput = async (
		input: string
	): Promise<{
		reader: ReleaseAssets
		queryShape?: Awaited<ReturnType<(typeof import("@mailwoman/postcode/recognizer/query-shape"))["computeQueryShape"]>>
	}> => {
		if (!activeAssets) throw new Error("Classifier not ready")

		const [{ computeQueryShape }, { queryShapeGenerationOf }] = await Promise.all([
			import("@mailwoman/postcode/recognizer/query-shape"),
			import("@mailwoman/postcode/recognizer/rule-generation"),
		])

		const baseGeneration = queryShapeGenerationOf(activeAssets.classifier)
		const queryShape = computeQueryShape(input, baseGeneration)
		const isByteStem = activeRelease?.encoder === "byte-stem"

		const reader = isByteStem
			? activeAssets
			: ((await familyBundles?.forInput(input, { generation: baseGeneration, queryShape }).catch(() => null)) ??
				activeAssets)

		// Reuse the already-computed QueryShape whenever the chosen classifier uses the same rule generation.
		const readerQueryShape =
			reader === activeAssets || queryShapeGenerationOf(reader.classifier) === baseGeneration ? queryShape : undefined

		return { reader, queryShape: readerQueryShape }
	}

	const handleClassify = async (id: number, input: string): Promise<ParserWorkerClassifyResult> => {
		const baseAssets = activeAssets

		if (!baseAssets) throw new Error("Classifier not ready")

		const { reader, queryShape } = await selectReaderForInput(input)

		const stage = await classifyImpl(
			input,
			{
				classifier: reader.classifier,
				fst: reader.fstMatcher,
				streetMorphology: reader.streetMorphologyMatcher,
				selectPairIndex: reader.selectPairIndex,
				anchorRegions: reader.anchorRegions,
			},
			{
				onClassifierStart: () => post({ type: "stage", id, stage: 1 }),
				...(queryShape ? { queryShape } : {}),
			}
		)

		return {
			...stage,
			fstActive: baseAssets.fstMatcher != null,
			fstProvenance: baseAssets.fstProvenance,
		}
	}

	const handleTrace = async (input: string) => {
		if (!activeAssets) return null

		const { reader } = await selectReaderForInput(input)

		if (!reader.classifier.traceParse) return null

		try {
			return await reader.classifier.traceParse(input, { addressSystemConventions: "auto" })
		} catch {
			return null
		}
	}

	const handleAutocomplete = async (query: string, limit: number): Promise<ParserWorkerSuggestion[]> => {
		const fst = activeAssets?.fstMatcher

		if (!fst) return []

		try {
			return await autocompleteImpl(fst, query, limit)
		} catch {
			return []
		}
	}

	const handlePostcodeFallback = (keys: readonly string[]) => {
		if (!activeAssets?.anchorLookup) return null

		return postcodeCentroidFor(activeAssets.anchorLookup, keys)
	}

	const onMessage = (event: MessageEvent): void => {
		const request = event.data as ParserWorkerRequest | null

		if (!request || typeof request !== "object" || typeof request.type !== "string") return

		if (request.type === "abort") {
			if (activeLoadID === request.id) {
				activeLoadController?.abort()
			}

			return
		}

		const { id } = request

		const run = async (): Promise<unknown> => {
			switch (request.type) {
				case "loadRelease":
					return handleLoadRelease(id, request.release, request.options)
				case "classify":
					return handleClassify(id, request.input)
				case "trace":
					return handleTrace(request.input)
				case "autocomplete":
					return handleAutocomplete(request.query, request.limit)
				case "postcodeFallback":
					return handlePostcodeFallback(request.keys)
				case "release":
					activeLoadController?.abort()
					activeLoadID = null
					await releaseLoaded()

					return null
			}
		}

		void run().then(
			(value) => post({ type: "result", id, value }),
			(error: unknown) => post({ type: "error", id, error: serializeWorkerError(error) })
		)
	}

	port.addEventListener("message", onMessage)

	return () => {
		port.removeEventListener("message", onMessage)
		activeLoadController?.abort()
		void releaseLoaded()
	}
}

function isParserWorkerScope(value: unknown): value is ParserWorkerPort {
	if (typeof value !== "object" || value == null) return false

	const candidate = value as Record<string, unknown>

	return (
		typeof candidate.WorkerGlobalScope === "function" &&
		value instanceof (candidate.WorkerGlobalScope as new () => unknown) &&
		typeof candidate.postMessage === "function" &&
		typeof candidate.addEventListener === "function" &&
		typeof candidate.removeEventListener === "function"
	)
}

const scope: unknown = globalThis

// Bind only inside a browser Web Worker scope so importing `attachParserWorkerHost` in Node stays side-effect free.
if (isParserWorkerScope(scope)) {
	attachParserWorkerHost(scope)
}
