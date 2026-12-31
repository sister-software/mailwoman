// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Loads the default global release the way Earth does, without its gazetteer:
 *   the gazetteer Worker answers place lookups, so this isolate holds the classifier,
 *   the FST prior, the street-morphology matcher, the pair indexes and the anchor regions.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import { GLOBAL_RELEASE_LOCALE, runClassifyStage, type SelectPairIndex } from "@mailwoman/browser-runtime/classify"
import { artifactLookup, verifyingFetch } from "@mailwoman/browser-runtime/integrity"
import {
	fetchPairIndexManifest,
	fetchReleasesManifest,
	fstFilesOf,
	postcodeAnchorFilesOf,
	postcodeCompactAnchorsOf,
	postcodePrefixFilesOf,
} from "@mailwoman/browser-runtime/manifest"
import {
	assetBaseURL,
	assetURL,
	charClassifierLoadURLs,
	loadFSTGazetteer,
	loadStreetMorphologyFST,
	neuralClassifierLoadURLs,
	PAIR_INDEX_VERSION,
} from "@mailwoman/browser-runtime/resources"
import type { FSTMatcherLike, MailwomanClassifierLike } from "@mailwoman/browser-runtime/types"
import type { AnchorRegionLookupLike } from "@mailwoman/core/pipeline"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

import { bundledNeuralWASMModule, installBundledWasm } from "#bundled-wasm"
import type { ReleasePipeline } from "#engine"

/**
 * Options for {@link loadDefaultReleasePipeline}.
 */
export interface LoadDefaultReleasePipelineOptions {
	/**
	 * Fallback fetch implementation used for URLs outside the bound `publicBucket` (or when unbound).
	 */
	readonly fetchImpl?: typeof fetch
}

/**
 * Builds a scoped `fetch` function that serves URLs matching the active asset base URL
 * directly from `publicBucket` without mutating `globalThis.fetch`.
 */
function createPublicBucketFetch(
	publicBucket: Pick<R2Bucket, "get"> | undefined,
	baseFetch: typeof fetch
): typeof fetch {
	if (!publicBucket) return baseFetch

	const base = assetBaseURL()

	return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url

		if (url.startsWith(base)) {
			const relativeKey = url.slice(base.length).replace(/^\/+/u, "")
			const object = await publicBucket.get(`mailwoman/${relativeKey}`)

			if (!object) return new Response("Not Found", { status: 404 })

			const headers = new Headers()

			if (object.httpMetadata?.contentType) {
				headers.set("content-type", object.httpMetadata.contentType)
			}

			if (object.httpMetadata?.contentEncoding) {
				headers.set("content-encoding", object.httpMetadata.contentEncoding)
			}

			return new Response(await object.arrayBuffer(), { status: 200, headers })
		}

		return baseFetch(input, init)
	}
}

function settleOptional<T>(load: Promise<T>): Promise<T | null> {
	return load.catch(() => null)
}

/**
 * Loads the releases manifest's default release and returns its parse stack.
 *
 * Requests the packed `model.mwn1` weights, zero-copy `GLX1` binary lexicons, compact unit-grade
 * postcodes, and the slim v7 decoder FST through an explicit `fetchImpl` so the isolate stays
 * inside Cloudflare Workers' 128 MiB memory budget without mutating `globalThis.fetch`.
 *
 * @throws When the manifest is missing or lists no default release.
 */
export async function loadDefaultReleasePipeline(
	publicBucket?: Pick<R2Bucket, "get">,
	options: LoadDefaultReleasePipelineOptions = {}
): Promise<ReleasePipeline> {
	await installBundledWasm()

	const baseFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
	const bucketFetch = createPublicBucketFetch(publicBucket, baseFetch)
	const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE, bucketFetch)
	const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

	if (!manifest || !release) throw new Error("The global releases manifest lists no default release")

	const locale = manifest.locale
	const expectedFor = artifactLookup(release.artifacts, (file) => assetURL(locale, release.version, file))
	const releaseFetch = verifyingFetch(bucketFetch, expectedFor)
	const fstFiles = fstFilesOf(release)

	const fstLoad = release.hasFST
		? settleOptional(
				loadFSTGazetteer(locale, release.version, releaseFetch, {
					slim: true,
					...(fstFiles.full ? { fstFile: fstFiles.full } : {}),
					...(fstFiles.slim ? { fstSlimFile: fstFiles.slim } : {}),
				})
			)
		: null

	const streetMorphologyLoad = release.hasFST
		? settleOptional(loadStreetMorphologyFST(locale, release.version, releaseFetch))
		: null

	const pairIndexManifest = await settleOptional(fetchPairIndexManifest(PAIR_INDEX_VERSION, bucketFetch))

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
					preferPackedModel: true,
					preferCompactPostcodes: true,
				})

	const neuralWASMModule = bundledNeuralWASMModule()

	const { classifier, selectPairIndexForText, anchorRegions } = (await loadNeuralClassifierFromURLs({
		...classifierURLs,
		...(neuralWASMModule ? { wasmRunner: { wasmModule: neuralWASMModule } } : {}),
		preferBinaryLexicons: true,
		fetchImpl: releaseFetch,
	})) as {
		classifier: MailwomanClassifierLike
		selectPairIndexForText?: SelectPairIndex | null
		anchorRegions?: AnchorRegionLookupLike | null
	}

	const fstResult = fstLoad ? await fstLoad : null
	const fstMatcher: FSTMatcherLike | null = fstResult?.matcher ?? null
	const streetMorphology = streetMorphologyLoad ? await streetMorphologyLoad : null
	const streetMorphologyMatcher: FSTMatcherLike | null = fstMatcher ? streetMorphology : null
	const rankerArtifact = release.artifacts?.["correction-ranker.json"] ?? null

	return {
		version: release.version,
		locale,
		...(rankerArtifact ? { rankerIntegrity: rankerArtifact } : {}),
		parse: async (input, opts) => {
			const { tree } = await runClassifyStage(
				input,
				{
					classifier,
					fst: fstMatcher,
					streetMorphology: streetMorphologyMatcher,
					selectPairIndex: selectPairIndexForText ?? null,
					anchorRegions: anchorRegions ?? null,
				},
				opts?.onViterbiDecodeState ? { onViterbiDecodeState: opts.onViterbiDecodeState } : undefined
			)

			return tree
		},
	}
}
