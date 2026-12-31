// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The per-release asset loader: the classifier, the calibration table,
 *   the FST gazetteer and street-morphology matchers, the pair indexes and the
 *   byte-range gazetteer lookup for one published release.
 *
 *   It reports staged progress through {@link AssetLoadProgress}.
 *   The host owns the terminal ready/error state and reveals the returned bundle atomically.
 *
 *   The neural loader and range-reader imports stay dynamic so a host that never
 *   loads a release never pays for them.
 */

import { ArtifactRole } from "@mailwoman/core/asset/load-ledger"
import type { CalibrationTable, Calibrator } from "@mailwoman/core/decoder/calibration"
import { createCalibrator } from "@mailwoman/core/decoder/calibration"
import type { AnchorRegionLookupLike } from "@mailwoman/core/pipeline"
import type { FSTProvenance } from "@mailwoman/core/pipeline/client-result"
import type { CompiledNeuralWASMModule } from "@mailwoman/neural/wasm/abi"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"

import { ArtifactLoadError, followNetworkWaits, LoadLedger, ledgerFetch } from "#artifact-ledger"
import type { SelectPairIndex } from "#classify"
import { DEFAULT_LOCALE } from "#classify"
import { prefetchingFetch } from "#fetch"
import { artifactLookup, verifyingFetch } from "#integrity"
import {
	postcodeCompactAnchorsOf,
	fetchPairIndexManifest,
	fstFilesOf,
	postcodeAnchorFilesOf,
	postcodeCentroidFilesOf,
	postcodePrefixFilesOf,
	type ReleaseInfo,
} from "#manifest"
import { loadPostcodeCentroids, mergePostcodeCentroids, type PostcodeCentroidLookup } from "#postcode-fallback"
import {
	adminGazetteerURL,
	assetURL,
	charClassifierLoadURLs,
	isCharClassifierLoadURLs,
	loadFSTGazetteer,
	loadStreetMorphologyFST,
	neuralClassifierLoadURLs,
	PAIR_INDEX_VERSION,
} from "#resources"
import type { AssetLoadProgress, FSTMatcherLike, MailwomanClassifierLike } from "#types"

/**
 * What one release loads to, with every field a host may read.
 */
export interface ReleaseAssets {
	classifier: MailwomanClassifierLike
	/**
	 * The centroid per postcode key the postcode-only dead-end fallback reads.
	 *
	 * It holds the classifier's postcode anchors (the release's `postcodeAnchors`, US ZIP Codes today) and
	 * the fallback-only binaries the release lists under `postcodeCentroids`, such as Japanese postcodes.
	 */
	anchorLookup: PostcodeCentroidLookup | null
	fstMatcher: FSTMatcherLike | null
	fstProvenance: FSTProvenance | null
	/**
	 * The street-morphology matcher, the signal source for the street-context check.
	 *
	 * Loaded with the FST gazetteer because the check needs both
	 * (core's `streetContextRequirementFor` only fires when the two stages are present).
	 * `null` when the release ships no `fst-street-morphology.bin`, in
	 * which case the demo parses with the check off.
	 */
	streetMorphologyMatcher: FSTMatcherLike | null
	/**
	 * The anchor-region lookup over the release's postcode-prefix indexes, `null`
	 * when the release lists none or every fetch failed.
	 * The anchor-region prior is then off.
	 */
	anchorRegions: AnchorRegionLookupLike | null
	/**
	 * The byte-range gazetteer lookup, `null` when the release ships no gazetteer,
	 * when the host asked for none, or when the load failed.
	 */
	lookup: MailwomanLookupLike | null
	/**
	 * Why the gazetteer failed to open, or `null` when it opened or wasn't requested.
	 *
	 * A failure leaves `lookup` null and the parse runs without resolution,
	 * so a host shows it as a degraded state.
	 */
	gazetteerError: string | null
	/**
	 * The model file's size in bytes as the classifier reports it, or absent
	 * when the classifier reports none.
	 *
	 * The ONNX session's working memory comes on top of it and isn't counted here.
	 */
	modelBytes?: number | null
	/**
	 * The loaded model card's declared version string, when available.
	 */
	modelVersion?: string | null
	/**
	 * Give this bundle's native memory back.
	 *
	 * The ONNX session's weights and arenas live in the wasm heap outside the JavaScript heap
	 * and are not reclaimed by dropping this object.
	 *
	 * A host that loads a second bundle over a page's life (a version switch,
	 * a backend-force toggle, compare mode) must call this on the one it is replacing.
	 *
	 * The gazetteer in `lookup` belongs to the host that opened it, and stays open.
	 */
	release: () => Promise<void>
	calibrator: Calibrator | null
	/**
	 * Raw calibration lookup table when the release ships one, serializable across worker boundaries.
	 */
	calibrationTable?: CalibrationTable | null
	/**
	 * Per-parse placetype-pair prior selection.
	 *
	 * Runs locale-check over the input text and returns the loaded index whose header
	 * country matches, or `undefined` for a byte-stable no-prior result.
	 * Both demo parse paths thread this into `runClassifyStage` so a GB/NZ input
	 * gets its dependent_locality-resurrecting prior.
	 *
	 * `null` when no pair index was staged or loaded for this release.
	 */
	selectPairIndex: SelectPairIndex | null
}

export interface LoadReleaseAssetsOptions {
	/**
	 * The host's byte-range gazetteer lookup, read through `open` during the gazetteer step.
	 *
	 * Omit it and `lookup` is `null` without a gazetteer step.
	 *
	 * The host owns the lookup `open` resolves to.
	 * The bundle never closes it, so a host that reloads the classifier answers
	 * `open` with the gazetteer it already has.
	 *
	 * An `open` that throws leaves `lookup` null and sets `gazetteerError`.
	 */
	gazetteer?: { open: () => Promise<MailwomanLookupLike | null> }

	/**
	 * The URL of the `neural-infer-simd.wasm` binary the host's bundle serves.
	 *
	 * Given it, the loader downloads the binary beside the model and hands it to `WebNeuralWASMRunner`.
	 * Without it, `WebNeuralWASMRunner` uses its embedded WASM bytes or `neuralWASMModule`.
	 */
	neuralWASMURL?: string

	/**
	 * Raw `neural-infer-simd.wasm` bytes for a host that has them without a fetch.
	 *
	 * Given this, the loader hands them to `WebNeuralWASMRunner` and requests no `neuralWASMURL`.
	 */
	neuralWASMBinary?: Uint8Array

	/**
	 * The bucket directory the release lives under, `en-us` by default.
	 *
	 * A weights family such as `cjk` publishes its releases under its own directory.
	 */
	locale?: string

	/**
	 * When true (the default), loads `model.mwn1` via the Rust WASM kernel (`WebNeuralWASMRunner`).
	 *
	 * @defaultValue `true`
	 */
	preferPackedModel?: boolean

	/**
	 * Precompiled `neural-infer` WebAssembly module for `WebNeuralWASMRunner` on `workerd`.
	 */
	neuralWASMModule?: CompiledNeuralWASMModule

	/**
	 * When true (the default), probes sibling `.bin` (`GLX1`) lexicons before `.json`
	 * so large lexicons load zero-copy.
	 *
	 * @defaultValue `true`
	 */
	preferBinaryLexicons?: boolean

	/**
	 * When true (the default), substitutes compact postcode siblings listed in `releases.json`
	 * (`postcodeAnchorsCompact`) for full unit-grade postcode tables.
	 *
	 * @defaultValue `true`
	 */
	preferCompactPostcodes?: boolean

	/**
	 * When true (the default), prefers the slim decoder FST declared in `releases.json`
	 * before falling back to the full decoder FST.
	 *
	 * @defaultValue `true`
	 */
	preferSlimFST?: boolean
}

/**
 * Resolve an optional asset load to its value, or to `null` when it throws.
 *
 * Every optional fetch starts at the top of {@link loadReleaseAssets} and is awaited later.
 * Its failure settles at once, so an earlier stage's await never sees an unhandled rejection.
 */
function settleOptional<T>(load: Promise<T>): Promise<T | null> {
	return load.catch(() => null)
}

/**
 * Wraps an already-open `candidate.db` handle in a place lookup without taking ownership
 * of `database.close()`, and starts pulling the pages its first query reads.
 */
export async function openCandidateTableLookupFromDatabase(database: RangeDatabase): Promise<MailwomanLookupLike> {
	const { WOFCandidateTableLookup } = await import("@mailwoman/resolver-wof-wasm/httpvfs/resolver")
	const wofLookup = new WOFCandidateTableLookup(database, { ownsDatabase: false })

	// Fire-and-forget: pull the schema, code-table and upper B-tree pages through the VFS now
	// so the first interactive query starts warm.
	// The worker serializes queries, so a user query issued mid-warm-up queues
	// behind pages it was going to need anyway.
	void wofLookup.warmUp().catch(() => {})

	return wofLookup
}

/**
 * Opens the byte-range gazetteer lookup, and starts pulling the pages its first query reads.
 *
 * It resolves `null` when `signal` aborted while the database opened, and throws when the open fails.
 * A host that shares one `candidate.db` handle across consumers should open the database
 * itself and call {@link openCandidateTableLookupFromDatabase}.
 */
export async function openCandidateTableLookup(
	sqliteRuntimeBaseURL: string,
	signal?: AbortSignal
): Promise<MailwomanLookupLike | null> {
	const [{ openRangeDatabase }, { WOFCandidateTableLookup }] = await Promise.all([
		import("@mailwoman/resolver-wof-wasm/httpvfs/database"),
		import("@mailwoman/resolver-wof-wasm/httpvfs/resolver"),
	])

	const database = await openRangeDatabase(adminGazetteerURL(), sqliteRuntimeBaseURL)

	if (signal?.aborted) {
		database.close?.()

		return null
	}

	const wofLookup = new WOFCandidateTableLookup(database)

	// Fire-and-forget: pull the schema, code-table and upper B-tree pages through the VFS now
	// so the first interactive query starts warm.
	// The worker serializes queries, so a user query issued mid-warm-up queues
	// behind pages it was going to need anyway.
	void wofLookup.warmUp().catch(() => {})

	return wofLookup
}

/**
 * Load the classifier, calibration, FST and gazetteer bundle for one release,
 * reporting staged progress through `progress`.
 *
 * The host owns the terminal ready/error state and reveals the returned bundle atomically.
 *
 * @param release The selected release descriptor (drives which optional assets are fetched).
 * @param progress The host's progress and abort surface.
 * @param options Which optional assets the host wants beyond the release's own.
 */
export async function loadReleaseAssets(
	release: ReleaseInfo,
	progress: AssetLoadProgress,
	options: LoadReleaseAssetsOptions = {}
): Promise<ReleaseAssets> {
	const gazetteer = release.hasWOFDB ? options.gazetteer : null
	const locale = options.locale ?? DEFAULT_LOCALE

	progress.setProgress(`Loading ${release.version} model (~${release.modelSize ?? "?"})…`)

	const steps: string[] = ["Loading classifier"]

	if (release.hasFST) {
		steps.push("Loading FST gazetteer")
	}

	if (gazetteer) {
		steps.push("Loading WOF database")
	}

	progress.setStepLabels(steps)

	// The step index is the stage in progress: it moves to the next stage when one finishes,
	// and reaches `steps.length` once every stage is done.
	let step = 0

	progress.setStepIndex(step)

	const advanceStep = (): void => progress.setStepIndex(++step)

	const ledger = new LoadLedger((snapshot) => progress.setLedger?.(snapshot))
	const stopFollowingNetworkWaits = followNetworkWaits(ledger)

	// The model is the only artifact whose transfer a visitor waits on, tens of megabytes against
	// kilobytes for every lexicon beside it, so it is the only one whose bytes reach the bar.
	// Each smaller asset would move the bar backwards if the loader reported it when loading began.
	// The ledger records every artifact's bytes.
	const reportBytes = progress.setByteFraction

	const recordedFetch = ledgerFetch(ledger, {
		onBytes: reportBytes
			? (url, received, total) => {
					if (url.endsWith(".onnx") || url.endsWith(".mwn1")) {
						reportBytes(total ? Math.min(1, received / total) : null)
					}
				}
			: undefined,
	})

	// Every download from the release directory is checked against the manifest's byte length and digest.
	// Each attempt, the reload included, goes through the ledger.
	// A release published before the manifest recorded them is fetched unchecked.
	const expectedFor = artifactLookup(release.artifacts, (file) => assetURL(locale, release.version, file))
	const releaseFetch = verifyingFetch(recordedFetch, expectedFor)

	try {
		return await loadStages()
	} finally {
		stopFollowingNetworkWaits()
	}

	async function loadStages(): Promise<ReleaseAssets> {
		// Every fetch below starts now, beside the model, rather than when the stage before it finishes.
		// The stages are still awaited in order, so the step labels advance in order.
		const neuralWASMURL = options.neuralWASMURL
		const preferPackedModel = options.preferPackedModel ?? true
		const preferBinaryLexicons = options.preferBinaryLexicons ?? true
		const preferCompactPostcodes = options.preferCompactPostcodes ?? true
		const preferSlimFST = options.preferSlimFST ?? true

		const fetchWASMBinary = (url: string): Promise<Uint8Array | null> =>
			settleOptional(recordedFetch(url).then(async (res) => (res.ok ? new Uint8Array(await res.arrayBuffer()) : null)))

		// A host's own precompiled module or binary wins, and the loader then requests no URL.
		let wasmBinary: Promise<Uint8Array | null> | null = null

		if (!options.neuralWASMModule) {
			if (options.neuralWASMBinary) {
				wasmBinary = Promise.resolve(options.neuralWASMBinary)
			} else if (neuralWASMURL) {
				wasmBinary = fetchWASMBinary(neuralWASMURL)
			}
		}

		// A release without a table leaves `calibrator` null and the host shows raw softmax scores.
		// An entry that declares no table skips the request, so the page logs no 404 for it.
		const calibrationLoad =
			release.hasCalibration === false
				? Promise.resolve<CalibrationTable | null>(null)
				: settleOptional(
						releaseFetch(assetURL(locale, release.version, "calibration.json")).then(async (res) => {
							if (!res.ok) return null

							return (await res.json()) as CalibrationTable
						})
					)

		// The street-context check needs both matchers, so the morphology matcher is kept only beside the FST.
		// A release that predates the morphology artifact answers null, and the parse runs with the check off.
		const fstFiles = fstFilesOf(release)

		const fstLoad = release.hasFST
			? settleOptional(
					loadFSTGazetteer(locale, release.version, releaseFetch, {
						slim: preferSlimFST,
						...(fstFiles.full ? { fstFile: fstFiles.full } : {}),
						...(fstFiles.slim ? { fstSlimFile: fstFiles.slim } : {}),
					})
				)
			: null

		const streetMorphologyLoad = release.hasFST
			? settleOptional(loadStreetMorphologyFST(locale, release.version, releaseFetch))
			: null

		// The pair-index generation's manifest lists the countries whose binaries the bucket holds.
		// It is a small fetch that starts here and is awaited only where the URL set is built.
		const pairIndexManifestLoad = settleOptional(fetchPairIndexManifest(PAIR_INDEX_VERSION, recordedFetch))

		// The fallback-only postcode binaries are small and independent of the model, so they load beside it.
		// After a failed fetch, the fallback reads the classifier's anchors and no other binary.
		const postcodeCentroidLoad = settleOptional(
			loadPostcodeCentroids(
				postcodeCentroidFilesOf(release).map((file) => assetURL(locale, release.version, file)),
				releaseFetch
			)
		)

		const pairIndexManifest = await pairIndexManifestLoad

		// A character-encoder release reads code points through its vocabulary and ships none of
		// the Latin family's retrieval artifacts, so its URL set is the three files of the graph.
		const classifierURLs =
			release.encoder === "char"
				? charClassifierLoadURLs(locale, release.version)
				: neuralClassifierLoadURLs(locale, release.version, {
						postcodeAnchors: postcodeAnchorFilesOf(release),
						postcodeAnchorsCompact: postcodeCompactAnchorsOf(release),
						pairIndexCountries: pairIndexManifest?.countries ?? [],
						postcodePrefixes: postcodePrefixFilesOf(release),
						splitEmbeddings: release.splitEmbeddings,
						encoder: release.encoder,
						preferPackedModel,
						preferCompactPostcodes,
					})

		// The card, model, embedding and vocabulary URLs are known now.
		// Their fetches start before the loader chunk arrives.
		// The loader reads each through `modelFetch` and reports a failure with its own message.
		const prefetchURLs = isCharClassifierLoadURLs(classifierURLs)
			? [classifierURLs.modelCardURL, classifierURLs.modelURL, classifierURLs.charVocabURL]
			: [
					classifierURLs.modelCardURL,
					classifierURLs.packedModelURL ?? classifierURLs.modelURL,
					...(classifierURLs.embeddings ? [classifierURLs.embeddings.hotURL] : []),
				]

		const modelFetch = prefetchingFetch(releaseFetch, prefetchURLs)

		// Dynamic so the neural loader chunk loads only when a release does.
		// The result is narrowed to the structural classifier interface this module exposes,
		// so the neural package's own classifier type never enters a host bundle.
		const { loadNeuralClassifierFromURLs } = await import("@mailwoman/neural/web/loader")

		// A failed classifier load reports the first artifact the ledger recorded as failed,
		// so the page can show which file to retry rather than a bare `TypeError`.
		const wasmRunnerOpts = {
			...(options.neuralWASMModule ? { wasmModule: options.neuralWASMModule } : {}),
			...(wasmBinary ? { wasmBytes: wasmBinary } : {}),
		}

		const loadClassifier = async (): Promise<unknown> => {
			try {
				return await loadNeuralClassifierFromURLs({
					...classifierURLs,
					...(Object.keys(wasmRunnerOpts).length ? { wasmRunner: wasmRunnerOpts } : {}),
					preferBinaryLexicons,
					fetchImpl: modelFetch,
				})
			} catch (error) {
				throw new ArtifactLoadError(ledger.failures()[0] ?? null, error)
			}
		}

		const {
			classifier,
			diagnostics,
			modelVersion,
			postcodeAnchorLookup,
			selectPairIndexForText,
			anchorRegions,
			// `release` is the ReleaseInfo parameter in this scope. The classifier's disposer needs its own name.
			release: releaseClassifier,
		} = (await loadClassifier()) as {
			classifier: MailwomanClassifierLike
			diagnostics?: { backend: string; modelBytes: number } | null
			modelVersion?: string | null
			postcodeAnchorLookup?: PostcodeCentroidLookup | null
			selectPairIndexForText?: SelectPairIndex | null
			anchorRegions?: AnchorRegionLookupLike | null
			release?: () => Promise<void>
		}

		progress.setBackend(
			diagnostics ? `${diagnostics.backend} (${(diagnostics.modelBytes / 1024 / 1024).toFixed(0)} MB int8)` : "unknown"
		)

		// The model is in, so the byte channel goes quiet rather than holding its last value at 100%.
		progress.setByteFraction?.(null)
		advanceStep()

		// The calibration table is the model's own held-out reliability, so it must match the loaded version.
		const rawCalibrationTable = await calibrationLoad
		let calibrationTable: CalibrationTable | null = null
		let calibrator: Calibrator | null = null

		if (rawCalibrationTable != null) {
			const expectedModelVersion = modelVersion ?? release.version

			try {
				calibrator = createCalibrator(rawCalibrationTable, { expectedModelVersion })
				calibrationTable = rawCalibrationTable
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error)

				// oxlint-disable-next-line eslint/no-console -- warn operators when skipping a version-mismatched calibration table
				console.warn(`Skipping incompatible calibration table for ${expectedModelVersion}: ${reason}`)
			}
		}

		const fstResult = fstLoad ? await fstLoad : null
		const fstMatcher: FSTMatcherLike | null = fstResult?.matcher ?? null
		const fstProvenance: FSTProvenance | null = fstResult?.provenance ?? null
		const streetMorphology = streetMorphologyLoad ? await streetMorphologyLoad : null
		const streetMorphologyMatcher: FSTMatcherLike | null = fstMatcher ? streetMorphology : null

		if (release.hasFST) {
			advanceStep()
		}

		let lookup: MailwomanLookupLike | null = null
		let gazetteerError: string | null = null

		if (gazetteer) {
			const gazetteerURL = adminGazetteerURL()

			// The database is read by range requests from a worker, outside `recordedFetch`,
			// so its entry records the open as a whole.
			ledger.start(gazetteerURL, ArtifactRole.Gazetteer)

			try {
				lookup = await gazetteer.open()
				ledger.settle(gazetteerURL, { state: "done", source: "unknown", error: null })
			} catch (error) {
				// The parse still runs without the gazetteer, so the failure is reported rather than thrown.
				gazetteerError = error instanceof Error ? error.message : String(error)
				ledger.settle(gazetteerURL, { state: "failed", source: null, error: gazetteerError })
			}

			advanceStep()
		}

		return {
			classifier,
			anchorLookup: mergePostcodeCentroids(postcodeAnchorLookup ?? null, await postcodeCentroidLoad),
			fstMatcher,
			fstProvenance,
			streetMorphologyMatcher,
			anchorRegions: anchorRegions ?? null,
			lookup,
			gazetteerError,
			modelBytes: diagnostics?.modelBytes ?? null,
			...(modelVersion != null ? { modelVersion } : {}),
			calibrator,
			calibrationTable,
			selectPairIndex: selectPairIndexForText ?? null,
			release: async () => {
				await releaseClassifier?.()
			},
		}
	}
}
