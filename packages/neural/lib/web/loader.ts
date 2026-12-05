// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { startEarly } from "@mailwoman/core/async/promises"
import type { AnchorRegionLookupLike, StageSource } from "@mailwoman/core/pipeline"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { isPresent } from "@mailwoman/core/values/objects"
import { PostcodeBinaryLookup } from "@mailwoman/postcode/binary-resolver"
import { PostcodePrefixIndexLookup } from "@mailwoman/postcode/prefix"
import type { QueryShape } from "@mailwoman/postcode/recognizer/query-shape"

import { type AnchorLookup, BinaryAnchorLookup } from "#channels/anchor-inference"
import { type CountryLexicon, parseCountryLexicon } from "#channels/country-inference"
import {
	binaryLexiconPathFor,
	type GazetteerLexicon,
	isGazetteerLexiconBinary,
	parseGazetteerLexicon,
	parseGazetteerLexiconBinary,
} from "#channels/gazetteer-inference"
import { NeuralAddressClassifier } from "#classifier"
import {
	type ConventionsSetting,
	type DeclaredClassifierConfig,
	declaredClassifierConfig,
	type DeclaredModelBehavior,
	type ModelCardToggle,
	parseModelCardDecoder,
	parseModelCardFormat,
} from "#classifier/options"
import { parseSemiCRFTransitions, type SemiCRFTransitions } from "#decode/semi-markov"
import { type CRFTransitions, parseCRFTransitions } from "#decode/viterbi"
import { EmbeddingTable, httpEmbeddingRangeReader } from "#embedding/rows"
import { segmentByteUnits } from "#input/byte-units"
import { type EncoderDescriptor, encoderDescriptorFromCard, parseCharVocabulary } from "#input/char-encoder"
import { MailwomanTokenizer } from "#input/tokenizer"
import { parseAddressSystemTable } from "#labels/address-system"
import { createAnchorRegionLookup } from "#labels/postcode/anchor/regions"
import { isMWN1Bytes } from "#mwn1/format"
import { inferRequiredChannelsFromInputs } from "#onnx/feeds"
import { parseOutcomeTable } from "#outcome/table"
import type { PairIndexLookup } from "#pair/index/resolver"
import type { PlacetypePairPriorOpts } from "#placetype/pair-prior"
import { fetchBytes, WebONNXRunner, type WebONNXRunnerDiagnostics, type WebONNXRunnerOpts } from "#web/onnx-runner"
import { loadPairIndexes, resolvePairIndexCountry, resolvePairIndexForText } from "#web/pair-index"
import {
	WebNeuralWASMRunner,
	type WebNeuralWASMRunnerDiagnostics,
	type WebNeuralWASMRunnerOpts,
} from "#web/wasm-runner"

const HTTP_NOT_FOUND = 404

/**
 * A pair index that loaded successfully, with the country from its header.
 */
export interface LoadedPairIndex {
	/**
	 * The URL the binary was fetched from.
	 */
	url: string

	/**
	 * The header's ISO country code.
	 * Per-parse selection compares it with the detected country.
	 */
	country: string

	/**
	 * The resolver passed to the classifier.
	 */
	resolver: PairIndexLookup
}

/**
 * The classifier that {@link loadNeuralClassifierFromURLs} built, with its loaded assets.
 */
export interface LoadResult {
	classifier: NeuralAddressClassifier
	diagnostics: WebONNXRunnerDiagnostics | WebNeuralWASMRunnerDiagnostics | null

	/**
	 * Frees the model's native memory in the wasm heap or on the GPU.
	 * Garbage collection cannot reclaim this memory.
	 *
	 * A host that loads a new bundle during a page's lifetime must release the old one,
	 * or each load leaks a model.
	 */
	release: () => Promise<void>

	/**
	 * The labels from the model card, or `null` when the classifier uses its built-in labels.
	 */
	labels: readonly string[] | null

	/**
	 * The anchor lookup merged from the loaded postcode binaries, for consumers that reuse its centroids.
	 */
	postcodeAnchorLookup?: AnchorLookup

	/**
	 * Every pair index that fetched and parsed.
	 *
	 * It is empty when `pairIndexURLs` was empty or every fetch failed.
	 */
	pairIndexes: readonly LoadedPairIndex[]

	/**
	 * The anchor-region lookup over the postcode-prefix indexes that fetched and parsed.
	 *
	 * It is absent when `postcodePrefixURLs` was empty or every fetch failed, and the host
	 * then runs the pipeline without the anchor-region prior.
	 */
	anchorRegions?: AnchorRegionLookupLike

	/**
	 * Returns a `placetypePair` option for the loaded index whose country matches the
	 * country detected from `text`, or `null` when none matches.
	 *
	 * A locale or country code in `opts.country` skips detection for that call.
	 * A precomputed `opts.queryShape` avoids recomputing the query shape.
	 */
	selectPairIndexForText: (
		text: string,
		opts?: { country?: string; queryShape?: QueryShape }
	) => PlacetypePairPriorOpts | null
}

/**
 * Options for {@link loadNeuralClassifierFromURLs}.
 *
 * An undefined lexicon URL defaults to a file beside `modelURL`, and `null` disables that lexicon.
 */
export interface LoadFromURLsOptions {
	/**
	 * The URL of the ONNX model file (or a packed `.mwn1` file).
	 */
	modelURL: string

	/**
	 * Optional URL of a packed `MWN1` model (`model.mwn1`).
	 *
	 * When provided, the loader fetches this binary and instantiates {@link WebNeuralWASMRunner}
	 * instead of `onnxruntime-web`.
	 */
	packedModelURL?: string

	/**
	 * Options forwarded to {@link WebNeuralWASMRunner} when a packed `MWN1` weight asset is loaded.
	 */
	wasmRunner?: WebNeuralWASMRunnerOpts

	/**
	 * The embedding row files of a split release.
	 * A split release's `modelURL` names `encoder.onnx`.
	 *
	 * The loader fetches `hotURL` whole and reads each other row from `rowsURL` by HTTP range on first use.
	 */
	embeddings?: { hotURL: string; rowsURL: string }

	/**
	 * The URL of the SentencePiece tokenizer model.
	 *
	 * It is required unless the model card declares a character encoder.
	 */
	tokenizerURL?: string

	/**
	 * The URL of the character vocabulary.
	 *
	 * By default, the loader uses the card's `char_vocab` file beside `modelURL`.
	 */
	charVocabURL?: string

	/**
	 * The URL of `model-card.json`.
	 *
	 * Its `labels` and encoder declaration configure the classifier.
	 *
	 * Without this file, the classifier uses its built-in labels.
	 * Those labels may differ from a bundle trained with another label set.
	 */
	modelCardURL?: string

	/**
	 * Runner options include the fixed sequence length and wasm path.
	 */
	runner?: WebONNXRunnerOpts

	/**
	 * URLs of PCB1 postcode binaries.
	 *
	 * The loader merges them into the anchor lookup required by anchor-trained models.
	 *
	 * A binary that fails to load is skipped with a warning.
	 * Pass `[]` to load none.
	 */
	postcodeBinaryURLs: readonly string[]

	/**
	 * URLs of PIX1 pair indexes.
	 *
	 * The loader reads each index so {@link LoadResult.selectPairIndexForText} can pick one per parse.
	 *
	 * An index that fails to fetch or parse is skipped with a warning.
	 * Pass `[]` to load none.
	 */
	pairIndexURLs: readonly string[]

	/**
	 * URLs of PFX1 postcode-prefix indexes, such as `postcode-prefix-us.bin`.
	 *
	 * The loader builds {@link LoadResult.anchorRegions} from them for the anchor-region prior.
	 *
	 * An index that fails to fetch or parse is skipped with a warning.
	 * Omit or pass `[]` to load none.
	 */
	postcodePrefixURLs?: readonly string[]

	/**
	 * A locale or country code.
	 *
	 * Its matching pair index becomes the classifier's default `placetypePair` prior.
	 *
	 * When omitted, the prior comes only from per-parse selection.
	 */
	country?: string

	/**
	 * The URL of the gazetteer lexicon.
	 *
	 * `"auto"` (the default) uses `anchor-lexicon-v1.json` beside `modelURL`,
	 * `"none"` skips the fetch and `{ url }` names the file.
	 * A failed fetch doesn't throw.
	 *
	 * A model trained with this channel then runs on zero-filled features.
	 * The loader logs an error.
	 */
	gazetteerLexicon?: LexiconSource

	/**
	 * The URL of the country-surface lexicon.
	 *
	 * `"auto"` (the default) uses `country-surface-lexicon-v1.json` beside `modelURL`,
	 * `"none"` skips the fetch and `{ url }` names the file.
	 * A failed fetch doesn't throw.
	 *
	 * A model trained with this channel then runs without it.
	 * The loader logs an error.
	 */
	countryLexicon?: LexiconSource

	/**
	 * The URL of the street-type evidence lexicon.
	 *
	 * `"auto"` (the default) uses the card's declared file beside `modelURL`,
	 * `"none"` skips the fetch and `{ url }` names the file.
	 * A failed fetch doesn't throw.
	 *
	 * A model trained with this channel then runs without it.
	 * The loader logs an error.
	 */
	streetTypeLexicon?: LexiconSource

	/**
	 * The URL of the locality-surface evidence lexicon.
	 *
	 * Its defaults and failure behavior match {@link streetTypeLexicon}.
	 */
	localitySurfaceLexicon?: LexiconSource

	/**
	 * When true, probes each lexicon's sibling `.bin` (`GLX1`) URL before falling back to `.json`.
	 *
	 * Lexicon URLs that already end in `.bin`, or channels whose model card declares
	 * `requires.<channel>.binary_lexicon`, always load the binary form first regardless of this flag.
	 *
	 * @defaultValue `false`
	 */
	preferBinaryLexicons?: boolean

	/**
	 * Whether to zero the gazetteer channel next to postcode-anchor hits.
	 *
	 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
	 */
	suppressGazetteerNearPostcode?: ModelCardToggle

	/**
	 * The address-system conventions mode.
	 *
	 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
	 */
	addressSystemConventions?: ConventionsSetting

	/**
	 * Whether to merge same-tag spans split by punctuation, as in `P.O. Box`.
	 *
	 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
	 */
	bridgePunctuationGaps?: ModelCardToggle

	/**
	 * Optional URL of `crf-transitions.json`.
	 *
	 * Undefined probes the sibling file beside `modelURL`; `null` skips the fetch.
	 */
	crfTransitionsURL?: string | null

	/**
	 * Optional URL of `semi-crf-transitions.json`.
	 *
	 * Undefined probes the sibling file beside `modelURL`; `null` skips the fetch.
	 */
	semiCRFTransitionsURL?: string | null

	/**
	 * The fetch implementation.
	 *
	 * @defaultValue `globalThis.fetch`
	 */
	fetchImpl?: typeof fetch
}

/**
 * Where the loader fetches an evidence lexicon from.
 *
 * - `"auto"` uses the default file beside `modelURL`.
 * - `"none"` skips the fetch.
 * - `{ url }` names the file.
 */
export type LexiconSource = StageSource<{ url: string }>

function lexiconURLFor(source: LexiconSource | undefined, defaultURL: () => string): string | null {
	const resolved = source ?? "auto"

	if (resolved === "none") return null

	return resolved === "auto" ? defaultURL() : resolved.url
}

async function loadPostcodeAnchorLookup(
	urls: readonly string[],
	fetchImpl: typeof fetch
): Promise<AnchorLookup | null> {
	const settled = await Promise.all(
		urls.map(async (url): Promise<PostcodeBinaryLookup | null> => {
			try {
				return new PostcodeBinaryLookup(await fetchBytes(url, fetchImpl))
			} catch (error) {
				console.warn(
					`[@mailwoman/neural/web/loader] optional postcode anchor binary skipped: ${url} — ` +
						`${error instanceof Error ? error.message : String(error)}. ` +
						"The postcode anchor is a soft ranking channel; the classifier loads without it (degraded ranking only)."
				)

				return null
			}
		})
	)

	const resolvers = settled.filter(isPresent)

	// The lookup answers from the binaries in the order the URLs list them, as the merged Map did.
	return resolvers.length ? new BinaryAnchorLookup(resolvers) : null
}

/**
 * Fetches and parses each PFX1 postcode-prefix index, skipping one that fails with a warning.
 */
async function fetchPostcodePrefixIndexes(
	urls: readonly string[],
	fetchImpl: typeof fetch
): Promise<PostcodePrefixIndexLookup[]> {
	const settled = await Promise.all(
		urls.map(async (url): Promise<PostcodePrefixIndexLookup | null> => {
			try {
				return new PostcodePrefixIndexLookup(await fetchBytes(url, fetchImpl))
			} catch (error) {
				console.warn(
					`[@mailwoman/neural/web/loader] optional postcode-prefix index skipped: ${url} — ` +
						`${error instanceof Error ? error.message : String(error)}. ` +
						"The anchor-region prior is a soft decode channel; the classifier loads without it."
				)

				return null
			}
		})
	)

	return settled.filter((index): index is PostcodePrefixIndexLookup => index !== null)
}

/**
 * Returns the URL of `anchor-lexicon-v1.json` beside the model file.
 */
export function defaultGazetteerLexiconURL(modelURL: string): string {
	return siblingURL(modelURL, "anchor-lexicon-v1.json")
}

function siblingURL(modelURL: string, basename: string): string {
	return modelURL.slice(0, modelURL.lastIndexOf("/") + 1) + basename
}

/**
 * Returns the URL of `country-surface-lexicon-v1.json` beside the model file.
 */
export function defaultCountryLexiconURL(modelURL: string): string {
	return siblingURL(modelURL, "country-surface-lexicon-v1.json")
}

function defaultStreetTypeLexiconURL(modelURL: string, declaredName: string | null): string {
	return siblingURL(modelURL, declaredName ?? "street-type-lexicon-v3.json")
}

function defaultLocalitySurfaceLexiconURL(modelURL: string, declaredName: string | null): string {
	return siblingURL(modelURL, declaredName ?? "locality-surface-lexicon-v6.json")
}

function declaredLexiconName(card: Record<string, unknown> | null, channel: string): string | null {
	const requires = card?.requires as Record<string, { lexicon?: unknown }> | undefined
	const name = requires?.[channel]?.lexicon

	return typeof name === "string" && name ? name : null
}

function resolveOptionalPackedURL(
	opts: LoadFromURLsOptions,
	modelCard: Record<string, unknown> | null,
	isByteStem: boolean,
	explicitPackedURL: string | null
): string | null {
	if (!isByteStem || explicitPackedURL) return null
	const declared = modelCard?.packed_model

	return typeof declared === "string" && declared.length ? siblingURL(opts.modelURL, declared) : null
}

function selectPackedBytes(
	isByteStem: boolean,
	explicitPackedURL: string | null,
	modelBytes: Uint8Array,
	optionalPackedBytes: Uint8Array | null
): Uint8Array | null {
	if (optionalPackedBytes && isMWN1Bytes(optionalPackedBytes)) return optionalPackedBytes

	if (isByteStem && (explicitPackedURL != null || isMWN1Bytes(modelBytes))) return modelBytes

	return null
}

function createWebModelRunner(
	opts: LoadFromURLsOptions,
	fetchImpl: typeof fetch,
	modelBytes: Uint8Array,
	packedBytes: Uint8Array | null,
	embeddings: EmbeddingTable | null,
	dynamicSequenceLength: boolean,
	maxSequenceLength: number | null
): Promise<WebONNXRunner | WebNeuralWASMRunner> {
	if (packedBytes) {
		const wasmRunnerOpts: WebNeuralWASMRunnerOpts = {
			...(dynamicSequenceLength && opts.wasmRunner?.fixedSeqLen === undefined ? { fixedSeqLen: null } : {}),
			...(maxSequenceLength != null ? { maxSequenceLength } : {}),
			fetchImpl,
			...opts.wasmRunner,
		}

		return WebNeuralWASMRunner.fromBytes(packedBytes, wasmRunnerOpts)
	}

	const runnerOpts: WebONNXRunnerOpts = {
		...(dynamicSequenceLength && opts.runner?.fixedSeqLen === undefined ? { fixedSeqLen: null } : {}),
		...(maxSequenceLength != null ? { maxSequenceLength } : {}),
		...opts.runner,
		...(embeddings ? { embeddings } : {}),
	}

	return WebONNXRunner.fromBytes(modelBytes, runnerOpts)
}

function declaredBinaryLexiconName(card: Record<string, unknown> | null, channel: string): string | null {
	const requires = card?.requires as Record<string, { binary_lexicon?: unknown }> | undefined
	const name = requires?.[channel]?.binary_lexicon

	return typeof name === "string" && name ? name : null
}

function binaryLexiconURLFor(
	source: LexiconSource | undefined,
	url: string | null,
	modelURL: string,
	card: Record<string, unknown> | null,
	channel: string,
	preferBinaryLexicons: boolean
): string | null {
	if (!url || url.toLowerCase().endsWith(".bin")) return null

	if (source && source !== "auto") {
		return preferBinaryLexicons ? binaryLexiconPathFor(url) : null
	}

	const declaredBinary = declaredBinaryLexiconName(card, channel)

	if (declaredBinary) return siblingURL(modelURL, declaredBinary)

	return preferBinaryLexicons ? binaryLexiconPathFor(url) : null
}

/**
 * Fetches a model and its assets over HTTP and builds a browser-safe {@link NeuralAddressClassifier}.
 *
 * Optional assets that fail to load are skipped.
 * The loader logs an error when the model declares an input channel that no loaded asset feeds.
 */
export async function loadNeuralClassifierFromURLs(opts: LoadFromURLsOptions): Promise<LoadResult> {
	const fetchImpl = opts.fetchImpl ?? globalThis.fetch

	if (!fetchImpl) {
		throw new Error("no fetch implementation available — pass fetchImpl in non-fetch environments")
	}

	const explicitPackedURL = opts.packedModelURL ?? (opts.modelURL.endsWith(".mwn1") ? opts.modelURL : null)

	// The model, embedding and tokenizer URLs are known before the card is read.
	// Their fetches start beside it.
	// The card is still awaited first, so its error is the one a caller sees when both fail.
	const modelBytesLoad = startEarly(fetchBytes(explicitPackedURL ?? opts.modelURL, fetchImpl))

	const embeddingsLoad = startEarly(
		opts.embeddings ? loadEmbeddingTable(opts.embeddings, fetchImpl) : Promise.resolve(null)
	)

	const tokenizerBytesLoad = opts.tokenizerURL ? startEarly(fetchBytes(opts.tokenizerURL, fetchImpl)) : null

	const modelCard = opts.modelCardURL ? await fetchModelCardJSON(opts.modelCardURL, fetchImpl) : null
	const labels = modelCard ? labelsFromModelCard(modelCard, opts.modelCardURL!) : null
	const encoder = encoderDescriptorFromCard(modelCard, opts.modelCardURL ?? "(no card)")
	const format = modelCard ? parseModelCardFormat(modelCard.format, opts.modelCardURL!) : null
	const decoder = modelCard ? parseModelCardDecoder(modelCard.decoder, opts.modelCardURL!) : null

	if (encoder.kind === "char") {
		return loadCharClassifierFromURLs(opts, modelCard, encoder, labels, fetchImpl, modelBytesLoad)
	}

	const isByteStem = encoder.kind === "byte-stem"

	if (!isByteStem && !opts.tokenizerURL) {
		throw new Error(
			"loadNeuralClassifierFromURLs: the card declares no char or byte-stem encoder, so tokenizerURL is required"
		)
	}

	const gazetteerLexiconURL = lexiconURLFor(opts.gazetteerLexicon, () => defaultGazetteerLexiconURL(opts.modelURL))
	const countryLexiconURL = lexiconURLFor(opts.countryLexicon, () => defaultCountryLexiconURL(opts.modelURL))

	const streetTypeLexiconURL = lexiconURLFor(opts.streetTypeLexicon, () =>
		defaultStreetTypeLexiconURL(opts.modelURL, declaredLexiconName(modelCard, "street_type"))
	)

	const localitySurfaceLexiconURL = lexiconURLFor(opts.localitySurfaceLexicon, () =>
		defaultLocalitySurfaceLexiconURL(opts.modelURL, declaredLexiconName(modelCard, "locality_surface"))
	)

	const crfTransitionsURL =
		opts.crfTransitionsURL === undefined ? siblingURL(opts.modelURL, "crf-transitions.json") : opts.crfTransitionsURL

	const semiCRFTransitionsURL =
		opts.semiCRFTransitionsURL === undefined
			? siblingURL(opts.modelURL, "semi-crf-transitions.json")
			: opts.semiCRFTransitionsURL

	// The postcode binaries and pair indexes are independent of the model group.
	// Their fetches start beside it.
	// Both loaders skip a failed file and resolve, so the model group's await meets no unhandled rejection.
	const postcodeAnchorLookupLoad = opts.postcodeBinaryURLs.length
		? loadPostcodeAnchorLookup(opts.postcodeBinaryURLs, fetchImpl)
		: Promise.resolve<AnchorLookup | null>(null)

	const pairIndexesLoad = opts.pairIndexURLs.length
		? loadPairIndexes(opts.pairIndexURLs, fetchImpl)
		: Promise.resolve<LoadedPairIndex[]>([])

	const postcodePrefixURLs = opts.postcodePrefixURLs ?? []

	const postcodePrefixIndexesLoad = postcodePrefixURLs.length
		? fetchPostcodePrefixIndexes(postcodePrefixURLs, fetchImpl)
		: Promise.resolve<PostcodePrefixIndexLookup[]>([])

	const cardPackedModel = resolveOptionalPackedURL(opts, modelCard, isByteStem, explicitPackedURL)

	const optionalPackedBytesLoad = cardPackedModel
		? fetchBytes(cardPackedModel, fetchImpl).catch(() => null)
		: Promise.resolve<Uint8Array | null>(null)

	const preferBinaryLexicons = opts.preferBinaryLexicons === true

	const gazetteerBinaryURL = binaryLexiconURLFor(
		opts.gazetteerLexicon,
		gazetteerLexiconURL,
		opts.modelURL,
		modelCard,
		"gazetteer",
		preferBinaryLexicons
	)

	const countryBinaryURL = binaryLexiconURLFor(
		opts.countryLexicon,
		countryLexiconURL,
		opts.modelURL,
		modelCard,
		"country",
		preferBinaryLexicons
	)

	const streetTypeBinaryURL = binaryLexiconURLFor(
		opts.streetTypeLexicon,
		streetTypeLexiconURL,
		opts.modelURL,
		modelCard,
		"street_type",
		preferBinaryLexicons
	)

	const localitySurfaceBinaryURL = binaryLexiconURLFor(
		opts.localitySurfaceLexicon,
		localitySurfaceLexiconURL,
		opts.modelURL,
		modelCard,
		"locality_surface",
		preferBinaryLexicons
	)

	const [
		modelBytes,
		optionalPackedBytes,
		embeddings,
		tokenizerBytes,
		gazetteerLexicon,
		countryLexicon,
		streetTypeLexicon,
		localitySurfaceLexicon,
		crfTransitions,
		semiCRFGrammar,
	] = await Promise.all([
		modelBytesLoad,
		optionalPackedBytesLoad,
		embeddingsLoad,
		isByteStem ? Promise.resolve(null) : (tokenizerBytesLoad ?? fetchBytes(opts.tokenizerURL!, fetchImpl)),
		gazetteerLexiconURL
			? fetchGazetteerLexicon(gazetteerLexiconURL, fetchImpl, gazetteerBinaryURL)
			: Promise.resolve(null),
		countryLexiconURL ? fetchCountryLexicon(countryLexiconURL, fetchImpl, countryBinaryURL) : Promise.resolve(null),

		streetTypeLexiconURL
			? fetchGazetteerLexicon(streetTypeLexiconURL, fetchImpl, streetTypeBinaryURL)
			: Promise.resolve(null),
		localitySurfaceLexiconURL
			? fetchGazetteerLexicon(localitySurfaceLexiconURL, fetchImpl, localitySurfaceBinaryURL)
			: Promise.resolve(null),
		crfTransitionsURL
			? fetchOptionalTolerantJSON<CRFTransitions | null>(crfTransitionsURL, fetchImpl, parseCRFTransitions)
			: Promise.resolve(null),
		semiCRFTransitionsURL
			? fetchOptionalTolerantJSON<SemiCRFTransitions>(semiCRFTransitionsURL, fetchImpl, parseSemiCRFTransitions)
			: Promise.resolve(null),
	])

	const dynamicSequenceLength = format?.dynamicSequenceLength === true || isByteStem
	const packedBytes = selectPackedBytes(isByteStem, explicitPackedURL, modelBytes, optionalPackedBytes)

	const [tokenizer, runner, postcodeAnchorLookup, pairIndexes, postcodePrefixIndexes] = await Promise.all([
		tokenizerBytes ? MailwomanTokenizer.loadFromBase64(toBase64(tokenizerBytes)) : Promise.resolve(undefined),
		createWebModelRunner(
			opts,
			fetchImpl,
			modelBytes,
			packedBytes,
			embeddings,
			dynamicSequenceLength,
			isByteStem ? encoder.maxLength : null
		),
		postcodeAnchorLookupLoad,
		pairIndexesLoad,
		postcodePrefixIndexesLoad,
	])

	const anchorRegions = postcodePrefixIndexes.length ? createAnchorRegionLookup(postcodePrefixIndexes) : null

	let configPairIndex: PairIndexLookup | null = null

	if (opts.country && pairIndexes.length) {
		const pinnedCountry = resolvePairIndexCountry(opts.country)
		const pinned = pairIndexes.find((index) => index.country === pinnedCountry)

		if (pinned) {
			configPairIndex = pinned.resolver
		} else {
			console.warn(
				`[@mailwoman/neural/web/loader] country "${pinnedCountry}" was requested as the placetype-pair default posture, but no ` +
					`loaded index matches it — loaded header countries: ${pairIndexes.map((index) => `"${index.country}"`).join(", ")}. ` +
					"No config default is set; per-parse selection (selectPairIndexForText) still works for the countries that DID load."
			)
		}
	}

	const addressSystems = modelCard ? parseAddressSystemTable(modelCard.address_systems, opts.modelCardURL!) : null
	const outcomes = modelCard ? parseOutcomeTable(modelCard.outcomes, opts.modelCardURL!) : null

	// Initialize the ONNX session before inspecting `runner.inputNames` so declared graph
	// inputs such as `code_unit_features` are visible when constructing the classifier.
	await (isByteStem ? runner.inferByteStem(segmentByteUnits("a"), encoder.byteWindow) : runner.infer([0]))

	const declaredRequires = (modelCard?.requires ?? null) as {
		code_unit?: { required?: boolean }
		route?: { required?: boolean }
	} | null

	const hasCodeUnits =
		declaredRequires?.code_unit?.required === true || runner.inputNames?.includes("code_unit_features") === true

	const hasRouteDesignators =
		declaredRequires?.route?.required === true || runner.inputNames?.includes("route_features") === true

	const classifier = new NeuralAddressClassifier({
		...(tokenizer ? { tokenizer } : {}),
		...(isByteStem ? { byteStem: { byteWindow: encoder.byteWindow, maxLength: encoder.maxLength } } : {}),
		runner,
		...(labels ? { labels } : {}),
		...(addressSystems ? { addressSystems } : {}),
		...(outcomes ? { outcomes } : {}),
		...(hasCodeUnits ? { codeUnits: true } : {}),
		...(hasRouteDesignators ? { routeDesignators: true } : {}),
		...(crfTransitions
			? {
					transitions: crfTransitions.transitions,
					startTransitions: crfTransitions.startTransitions,
					endTransitions: crfTransitions.endTransitions,
				}
			: {}),
		...(semiCRFGrammar ? { semiCRFGrammar } : {}),
		...(decoder ? { decode: decoder.mode } : isByteStem && semiCRFGrammar ? { decode: "semi-crf" as const } : {}),
		...(postcodeAnchorLookup ? { postcodeAnchorLookup } : {}),
		...(gazetteerLexicon ? { gazetteerLexicon } : {}),
		...(countryLexicon ? { countryLexicon } : {}),
		...(streetTypeLexicon ? { streetTypeLexicon } : {}),
		...(localitySurfaceLexicon ? { localitySurfaceLexicon } : {}),
		...(configPairIndex ? { placetypePair: { index: configPairIndex } } : {}),
		...declaredBehavior(opts, modelCard),
	})

	warnOnUnfedTrainedChannels(runner, {
		gazetteerLexicon,
		gazetteerLexiconURL,
		countryLexicon,
		countryLexiconURL,
		streetTypeLexicon,
		streetTypeLexiconURL,
		localitySurfaceLexicon,
		localitySurfaceLexiconURL,
		postcodeAnchorLookup,
	})

	return {
		classifier,
		diagnostics: runner.diagnostics,
		labels,
		pairIndexes,
		selectPairIndexForText: (text, selectOpts) =>
			resolvePairIndexForText(pairIndexes, text, { generation: classifier.queryShapeGeneration, ...selectOpts }),
		...(anchorRegions ? { anchorRegions } : {}),

		release: () => runner.release(),
	}
}

function warnOnUnfedTrainedChannels(
	runner: { readonly inputNames: readonly string[] | null },
	fed: {
		gazetteerLexicon: GazetteerLexicon | null
		gazetteerLexiconURL: string | null
		countryLexicon: CountryLexicon | null
		countryLexiconURL: string | null
		streetTypeLexicon: GazetteerLexicon | null
		streetTypeLexiconURL: string | null
		localitySurfaceLexicon: GazetteerLexicon | null
		localitySurfaceLexiconURL: string | null
		postcodeAnchorLookup: AnchorLookup | null
	}
): void {
	const inputNames = runner.inputNames

	if (!inputNames) return

	const declared = inferRequiredChannelsFromInputs(inputNames)

	const unfedLexiconMessage = (
		trainedAs: string,
		input: string,
		noun: string,
		fileName: string,
		url: string | null,
		urlOption: string,
		degrade: string
	): string =>
		`[@mailwoman/neural/web/loader] This model is ${trainedAs} (its ONNX declares \`${input}\`) ` +
		`but no ${noun} was loaded` +
		(url
			? ` — \`${fileName}\` could not be fetched from ${url}. ` +
				`Upload the lexicon next to model.onnx, or pass \`${urlOption}\` explicitly.`
			: ` — \`${urlOption}\` was explicitly disabled (null). `) +
		` Running with zero-filled ${degrade}`

	const unfedEvidenceMessage = (input: string, fileName: string, url: string | null): string =>
		`[@mailwoman/neural/web/loader] This model is evidence-bundle-trained (its ONNX declares \`${input}\`) ` +
		"but no evidence lexicon was loaded" +
		(url
			? ` — \`${fileName}\` could not be fetched from ${url}. Upload the lexicon next to model.onnx.`
			: " — the URL was explicitly disabled (null).") +
		" Fragmented-register parses run with this channel off (the trained absence identity — degraded fragment lift, structurally valid)."

	const channels: Array<{ required: boolean | undefined; fed: boolean; message: string }> = [
		{
			required: declared.country?.required,
			fed: !!fed.countryLexicon,
			message: unfedLexiconMessage(
				"country-channel-trained",
				"country_features",
				"country lexicon",
				"country-surface-lexicon-v1.json",
				fed.countryLexiconURL,
				"countryLexiconURL",
				"country clues: country tagging will be degraded (train/inference mismatch)."
			),
		},
		{
			required: declared.gazetteer?.required,
			fed: !!fed.gazetteerLexicon,
			message: unfedLexiconMessage(
				"gazetteer-anchor-trained",
				"gazetteer_features",
				"gazetteer lexicon",
				"anchor-lexicon-v1.json",
				fed.gazetteerLexiconURL,
				"gazetteerLexiconURL",
				"gazetteer clues: parses will be degraded (train/inference mismatch)."
			),
		},
		{
			required: declared.street_type?.required,
			fed: !!fed.streetTypeLexicon,
			message: unfedEvidenceMessage(
				"street_type_features",
				declared.street_type?.lexicon ?? "street-type-lexicon-v3.json",
				fed.streetTypeLexiconURL
			),
		},
		{
			required: declared.locality_surface?.required,
			fed: !!fed.localitySurfaceLexicon,
			message: unfedEvidenceMessage(
				"locality_surface_features",
				declared.locality_surface?.lexicon ?? "locality-surface-lexicon-v6.json",
				fed.localitySurfaceLexiconURL
			),
		},
		{
			required: declared.anchor?.required,
			fed: !!fed.postcodeAnchorLookup,
			message:
				"[@mailwoman/neural/web/loader] This model is postcode-anchor-trained (its ONNX declares `anchor_features`) " +
				"but `postcodeBinaryURLs` is empty (postcode-<cc>.bin). " +
				"Running with zero-filled anchor features: the anchor-off identity, degraded vs the ship config.",
		},
	]

	for (const channel of channels) {
		if (channel.required && !channel.fed) {
			console.error(channel.message)
		}
	}
}

async function fetchTolerantJSON<T>(
	url: string,
	fetchImpl: typeof fetch,
	parse: (raw: unknown) => T
): Promise<T | null> {
	let res: Response

	try {
		res = await fetchImpl(url)
	} catch {
		return null
	}

	if (!res.ok) return null

	return parse(await res.json())
}

async function fetchOptionalTolerantJSON<T>(
	url: string,
	fetchImpl: typeof fetch,
	parse: (raw: unknown) => T
): Promise<T | null> {
	let res: Response

	try {
		res = await fetchImpl(url)
	} catch {
		return null
	}

	if (!res.ok) return null

	try {
		return parse(await res.json())
	} catch {
		return null
	}
}

async function fetchBinaryGazetteerLexicon(url: string, fetchImpl: typeof fetch): Promise<GazetteerLexicon | null> {
	let res: Response

	try {
		res = await fetchImpl(url)
	} catch {
		return null
	}

	if (!res.ok) return null

	try {
		const bytes = new Uint8Array(await res.arrayBuffer())

		if (!isGazetteerLexiconBinary(bytes)) return null

		return parseGazetteerLexiconBinary(bytes)
	} catch {
		return null
	}
}

async function fetchGazetteerLexicon(
	url: string,
	fetchImpl: typeof fetch,
	binaryURL: string | null = null
): Promise<GazetteerLexicon | null> {
	if (url.toLowerCase().endsWith(".bin")) {
		return fetchBinaryGazetteerLexicon(url, fetchImpl)
	}

	if (binaryURL) {
		const binary = await fetchBinaryGazetteerLexicon(binaryURL, fetchImpl)

		if (binary) return binary
	}

	return fetchTolerantJSON(url, fetchImpl, (raw) =>
		parseGazetteerLexicon(raw as Parameters<typeof parseGazetteerLexicon>[0])
	)
}

async function fetchCountryLexicon(
	url: string,
	fetchImpl: typeof fetch,
	binaryURL: string | null = null
): Promise<CountryLexicon | null> {
	if (url.toLowerCase().endsWith(".bin")) {
		return fetchBinaryGazetteerLexicon(url, fetchImpl)
	}

	if (binaryURL) {
		const binary = await fetchBinaryGazetteerLexicon(binaryURL, fetchImpl)

		if (binary) return binary
	}

	return fetchTolerantJSON(url, fetchImpl, (raw) =>
		parseCountryLexicon(raw as Parameters<typeof parseCountryLexicon>[0])
	)
}

async function fetchModelCardJSON(url: string, fetchImpl: typeof fetch): Promise<Record<string, unknown> | null> {
	const res = await fetchImpl(url)

	if (!res.ok) {
		if (res.status === HTTP_NOT_FOUND) return null
		throw new Error(`fetch ${url} failed: ${res.status} ${res.statusText}`)
	}

	return (await res.json()) as Record<string, unknown>
}

function labelsFromModelCard(card: Record<string, unknown>, url: string): readonly string[] | null {
	const labels = card.labels

	if (!labels) return null

	if (!Array.isArray(labels) || !labels.length || !labels.every((l) => typeof l === "string")) {
		throw new Error(
			`model-card at ${url} has a malformed \`labels\` field — ` +
				`expected a non-empty array of strings, got ${stringifyJSON(labels)}.`
		)
	}

	return Object.freeze(labels.slice())
}

async function loadEmbeddingTable(
	urls: NonNullable<LoadFromURLsOptions["embeddings"]>,
	fetchImpl: typeof fetch
): Promise<EmbeddingTable> {
	return EmbeddingTable.fromBytes(
		await fetchBytes(urls.hotURL, fetchImpl),
		httpEmbeddingRangeReader(urls.rowsURL, fetchImpl)
	)
}

function toBase64(bytes: Uint8Array): string {
	const chunkSize = 0x80_00
	let binary = ""

	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, i + chunkSize)
		binary += String.fromCharCode(...chunk)
	}

	if (typeof btoa === "function") return btoa(binary)

	return Buffer.from(binary, "binary").toString("base64")
}

/**
 * The model-card-declared behaviors both browser load paths configure,
 * resolved by the function the Node loader and the scorer call.
 */
function declaredBehavior(
	opts: LoadFromURLsOptions,
	modelCard: Record<string, unknown> | null
): DeclaredClassifierConfig {
	return declaredClassifierConfig((modelCard?.requires ?? null) as DeclaredModelBehavior | null, opts)
}

async function loadCharClassifierFromURLs(
	opts: LoadFromURLsOptions,
	modelCard: Record<string, unknown> | null,
	encoder: Extract<EncoderDescriptor, { kind: "char" }>,
	labels: readonly string[] | null,
	fetchImpl: typeof fetch,
	modelBytesLoad: Promise<Uint8Array>
): Promise<LoadResult> {
	const charVocabURL = opts.charVocabURL ?? new URL(encoder.charVocab, opts.modelURL).toString()

	const [modelBytes, vocabularyJSON] = await Promise.all([
		modelBytesLoad,
		fetchImpl(charVocabURL).then(async (response) => {
			if (!response.ok) {
				throw new Error(`failed to fetch char vocabulary ${charVocabURL}: HTTP ${response.status}`)
			}

			return response.json() as Promise<unknown>
		}),
	])

	const runner = await WebONNXRunner.fromBytes(modelBytes, opts.runner)

	const classifier = new NeuralAddressClassifier({
		charEncoder: {
			vocabulary: parseCharVocabulary(vocabularyJSON, charVocabURL),
			interface: { maxUnits: encoder.maxUnits, maxUnitWidth: encoder.maxUnitWidth, ctxChars: encoder.ctxChars },
		},
		runner,
		...(labels ? { labels } : {}),
		...declaredBehavior(opts, modelCard),
	})

	return {
		classifier,
		diagnostics: runner.diagnostics,
		labels,
		pairIndexes: [],

		selectPairIndexForText: () => null,

		release: () => runner.release(),
	}
}
