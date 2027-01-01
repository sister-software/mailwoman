// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import type { PathBuilderLike } from "path-ts"

import type { AnchorLookup } from "#channels/anchor-inference"
import { parseCountryLexicon } from "#channels/country-inference"
import { parseGazetteerLexicon, parseGazetteerLexiconBinary } from "#channels/gazetteer-inference"
import type { GazetteerLexicon } from "#channels/gazetteer-inference"
import { NeuralAddressClassifier } from "#classifier"
import { type ConventionsSetting, declaredClassifierConfig, type ModelCardToggle } from "#classifier/options"
import { ScriptRoutedClassifier } from "#classifier/script-router"
import { parseSemiCRFTransitions, type SemiCRFTransitions } from "#decode/semi-markov"
import { parseCharVocabulary } from "#input/char-encoder"
import { assertAddressSystemWidth } from "#labels/address-system"
import { NativeNeuralRunner, readByteStemModelBytes } from "#native-runner"
import { DEFAULT_INTRA_OP_THREADS, ONNXRunner } from "#onnx-runner"
import { peekPairIndexHeader, PairIndexLookup } from "#pair/index/resolver"
import type { PlacetypePairPriorOpts } from "#placetype/pair-prior"
import type { ResolvedWeights, ResolveWeightsOpts } from "#weights"
import type { RequiredChannels, UnfedChannel, UnfedChannelReport } from "#weights/channels"
import { DEFAULT_WEIGHTS_LOCALE } from "#weights/families"

/**
 * Loads the classifier for the caller's locale and routes inputs in another script,
 * such as CJK, to that weights family's classifier, loaded on first use.
 *
 * If that family's weights package isn't installed, a warning is logged once
 * and those inputs stay on the primary classifier.
 */
export async function loadScriptRoutedClassifier(
	opts: Parameters<typeof loadClassifierFromWeights>[0] = {}
): Promise<ScriptRoutedClassifier<NeuralAddressClassifier>> {
	const primary = await loadClassifierFromWeights(opts)

	return new ScriptRoutedClassifier({
		primary,
		loadFamily: (family) =>
			loadClassifierFromWeights({ ...opts, locale: family, modelPath: undefined, tokenizerPath: undefined }),
		onFamilyUnavailable: (family, error) => {
			console.warn(
				`[neural] the ${family} weights family is not installed ` +
					// oxlint-disable-next-line mailwoman/prefer-spliterator -- An Error message rather than a data file.
					`(${error instanceof Error ? error.message.split("\n")[0] : String(error)}); ` +
					`inputs in that script run on the ${opts.locale ?? DEFAULT_WEIGHTS_LOCALE} model. Install @mailwoman/neural-weights-${family}.`
			)
		},
	})
}

/**
 * Merges overlay-owned `requires` fields onto the inherited base graph card's `requires`.
 *
 * Locale-pinned `conventions.mode` and `anchor.span_mode` stay with the overlay card.
 * Graph-owned channel declarations remain governed by the base card.
 */
export function mergeOverlayRequiredChannels(
	base: RequiredChannels | null,
	overlay: RequiredChannels | null
): RequiredChannels | null {
	if (!base) return overlay

	if (!overlay) return base

	return {
		...base,
		...(overlay.conventions ? { conventions: overlay.conventions } : {}),
		...(overlay.anchor?.span_mode
			? { anchor: { ...(base.anchor ?? overlay.anchor), span_mode: overlay.anchor.span_mode } }
			: {}),
	}
}

/**
 * Resolves a weights package and builds a {@link NeuralAddressClassifier} from its model,
 * byte-stem or character encoder, CRF transitions and optional channel artifacts.
 *
 * The loader warns about a missing or unreadable channel artifact and skips it.
 * The loader also ignores a pair index for a country that differs from the locale's country.
 */
export async function loadClassifierFromWeights(
	opts: ResolveWeightsOpts & {
		postcodeAnchorLookup?: AnchorLookup
		executionProviders?: string[]
		intraOpNumThreads?: number

		placetypeCensusPath?: PathBuilderLike

		/**
		 * Whether to zero the gazetteer channel next to postcode-anchor hits.
		 *
		 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
		 */
		suppressGazetteerNearPostcode?: ModelCardToggle

		/**
		 * Whether to merge same-tag spans split by punctuation.
		 *
		 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
		 */
		bridgePunctuationGaps?: ModelCardToggle

		/**
		 * The address-system conventions mode.
		 *
		 * The default `"declared"` follows the model card (see {@link declaredClassifierConfig}).
		 */
		addressSystemConventions?: ConventionsSetting
	} = {}
): Promise<NeuralAddressClassifier> {
	/* oxlint-disable typescript/no-restricted-imports -- webpackIgnore keeps these out of the bundle */
	const [
		{ $public },
		{ resolveWeights, loadPlacetypeCensus },
		{
			readLabelsFromModelCard,
			readAddressSystemsFromModelCard,
			readOutcomesFromModelCard,
			readFormatFromModelCard,
			readDecoderFromModelCard,
			readCRFTransitions,
			readRequiredChannels,
			loadAnchorLookup,
			unfedAnchorDetail,
			unfedChannelWarner,
		},
		{ readModelArtifactIdentity },
	] = await Promise.all([
		import(/* webpackIgnore: true */ "#env"),
		import(/* webpackIgnore: true */ "#weights"),
		import(/* webpackIgnore: true */ "#weights/channels"),
		import(/* webpackIgnore: true */ "#weights/identity"),
	])

	/* oxlint-enable typescript/no-restricted-imports */
	const resolved: ResolvedWeights = await resolveWeights(opts)

	// Graph-owned card metadata lives on the base card when an overlay inherits the base graph.
	// The base card takes precedence so a v9 candidate governs every overlay package.
	const graphCardPath = resolved.baseModelCardPath ?? resolved.modelCardPath ?? null
	const fallbackCardPath = resolved.baseModelCardPath ? (resolved.modelCardPath ?? null) : null

	const labels = (await readLabelsFromModelCard(graphCardPath)) ?? (await readLabelsFromModelCard(fallbackCardPath))

	const crf = await readCRFTransitions(resolved.crfTransitionsPath ?? null)
	const semiCRFGrammar = await loadOptionalSemiCRFGrammar(resolved.semiCRFTransitionsPath)

	const [{ charEncoder, byteStem, runner, decoder }, modelIdentity] = await Promise.all([
		loadModelRuntime(
			resolved,
			opts,
			$public.MAILWOMAN_INTRA_OP_THREADS,
			readFormatFromModelCard,
			readDecoderFromModelCard
		),
		readModelArtifactIdentity(resolved.modelPath, graphCardPath ?? fallbackCardPath),
	])

	const [graphDeclared, overlayDeclared] = await Promise.all([
		readRequiredChannels(graphCardPath),
		fallbackCardPath ? readRequiredChannels(fallbackCardPath) : Promise.resolve(null),
	])

	const declared = mergeOverlayRequiredChannels(graphDeclared, overlayDeclared)

	let postcodeAnchorLookup = opts.postcodeAnchorLookup

	const weightsPackage = String(resolved.packageDir ?? resolved.source)
	const warnUnfed = unfedChannelWarner(`${opts.locale ?? DEFAULT_WEIGHTS_LOCALE.toLowerCase()} (${weightsPackage})`)
	const unfedChannels: UnfedChannelReport[] = []

	const warnUnfedChannel = (channel: UnfedChannel, detail: string) => {
		unfedChannels.push({ channel, weightsPackage, detail })
		warnUnfed(channel, detail)
	}

	if (!postcodeAnchorLookup && resolved.anchorLookupPath) {
		try {
			postcodeAnchorLookup = await loadAnchorLookup(resolved.anchorLookupPath)
		} catch (error) {
			warnUnfedChannel("anchor", `failed to parse ${resolved.anchorLookupPath.path}: ${(error as Error).message}`)
		}
	}

	const anchorDetail =
		declared?.anchor?.required && !(postcodeAnchorLookup && postcodeAnchorLookup.size)
			? await unfedAnchorDetail(resolved.packageDir ?? null)
			: null

	if (anchorDetail) {
		warnUnfedChannel("anchor", anchorDetail)
	}

	const lexiconChannels: Array<{
		channel: "gazetteer" | "country" | "street_type" | "locality_surface"
		path: string | undefined
		parse: typeof parseGazetteerLexicon
		artifactName?: string
	}> = [
		{
			channel: "gazetteer",
			path: resolved.gazetteerLexiconPath,
			parse: parseGazetteerLexicon,
			artifactName: "anchor-lexicon-v1.json",
		},
		{
			channel: "country",
			path: resolved.countryLexiconPath,
			parse: parseCountryLexicon,
			artifactName: "country-surface-lexicon-v1.json",
		},
		{ channel: "street_type", path: resolved.streetTypeLexiconPath, parse: parseGazetteerLexicon },
		{ channel: "locality_surface", path: resolved.localitySurfaceLexiconPath, parse: parseGazetteerLexicon },
	]

	const lexicons: Partial<Record<(typeof lexiconChannels)[number]["channel"], GazetteerLexicon>> = {}
	// The file behind each channel that loaded, so a trace can state which lexicon bytes were fed.
	const lexiconPaths: Partial<Record<(typeof lexiconChannels)[number]["channel"] | "anchor", string>> = {}

	if (postcodeAnchorLookup && resolved.anchorLookupPath) {
		lexiconPaths.anchor = resolved.anchorLookupPath.path
	}

	for (const { channel, path, parse, artifactName } of lexiconChannels) {
		if (path) {
			try {
				lexicons[channel] = path.toLowerCase().endsWith(".bin")
					? parseGazetteerLexiconBinary(new Uint8Array(await readLocalBuffer(path)))
					: parse(await readLocalJSONFile(path))

				lexiconPaths[channel] = path
			} catch (error) {
				warnUnfedChannel(channel, `failed to parse ${path}: ${(error as Error).message}`)
			}
		}

		if (artifactName && declared?.[channel]?.required && !lexicons[channel] && opts.tier !== "pocket") {
			warnUnfedChannel(
				channel,
				path ? `lexicon at ${path} could not be parsed` : `no ${artifactName} found in the weights package`
			)
		}
	}

	const gazetteerLexicon = lexicons.gazetteer
	const countryLexicon = lexicons.country
	const streetTypeLexicon = lexicons.street_type
	const localitySurfaceLexicon = lexicons.locality_surface

	let placetypePair: PlacetypePairPriorOpts | null = null

	if (resolved.pairIndexPath) {
		try {
			const pairIndexBytes = new Uint8Array(await readLocalBuffer(resolved.pairIndexPath))
			const peekedHeader = peekPairIndexHeader(pairIndexBytes)
			const localeCountry = (opts.locale ?? DEFAULT_WEIGHTS_LOCALE).toLowerCase().split("-")[1] ?? ""

			if (peekedHeader.country === localeCountry) {
				placetypePair = {
					index: new PairIndexLookup(pairIndexBytes),
					...(!$public.MAILWOMAN_PAIR_PARENT_DELTA ? {} : { parentDelta: $public.MAILWOMAN_PAIR_PARENT_DELTA }),
				}
			} else {
				console.warn(
					`[mailwoman/neural] loadFromWeights: pair-index country "${peekedHeader.country}" ` +
						`(${resolved.pairIndexPath}) does not match the resolved locale's country "${localeCountry}" — ` +
						`skipping the placetype-pair prior default.`
				)
			}
		} catch (error) {
			console.error(
				`[mailwoman/neural] loadFromWeights: failed to parse ${resolved.pairIndexPath}: ${(error as Error).message}`
			)
		}
	}

	const placetypeCensus = await loadPlacetypeCensus(
		(opts.locale ?? DEFAULT_WEIGHTS_LOCALE).toLowerCase().split("-")[1] ?? "",
		opts.placetypeCensusPath
	)

	const declaredConfig = declaredClassifierConfig(declared, opts)

	const addressSystems =
		(await readAddressSystemsFromModelCard(graphCardPath)) ?? (await readAddressSystemsFromModelCard(fallbackCardPath))

	const outcomes =
		(await readOutcomesFromModelCard(graphCardPath)) ?? (await readOutcomesFromModelCard(fallbackCardPath))

	if (addressSystems) {
		assertAddressSystemWidth(
			addressSystems,
			await runner.outputWidth("address_system_logits"),
			String(graphCardPath ?? fallbackCardPath)
		)
	}

	return new NeuralAddressClassifier({
		...(charEncoder ? { charEncoder } : {}),
		...(byteStem ? { byteStem } : {}),
		runner,
		...(labels ? { labels } : {}),
		...(addressSystems ? { addressSystems } : {}),
		...(outcomes ? { outcomes } : {}),
		...(declared?.code_unit?.required ? { codeUnits: true } : {}),
		...(declared?.route?.required ? { routeDesignators: true } : {}),
		...(decoder ? { decode: decoder.mode } : byteStem && semiCRFGrammar ? { decode: "semi-crf" as const } : {}),
		transitions: crf?.transitions,
		startTransitions: crf?.startTransitions,
		endTransitions: crf?.endTransitions,
		...(semiCRFGrammar ? { semiCRFGrammar } : {}),
		...(postcodeAnchorLookup ? { postcodeAnchorLookup } : {}),
		...(gazetteerLexicon ? { gazetteerLexicon } : {}),
		...(streetTypeLexicon ? { streetTypeLexicon } : {}),
		...(localitySurfaceLexicon ? { localitySurfaceLexicon } : {}),
		...(countryLexicon ? { countryLexicon } : {}),
		lexiconPaths,
		...(placetypePair ? { placetypePair } : {}),
		...(placetypeCensus ? { placetypeCensus } : {}),
		...(resolved.fstPath ? { fstPath: resolved.fstPath } : {}),
		...(resolved.streetMorphologyPath ? { streetMorphologyPath: resolved.streetMorphologyPath } : {}),
		...(resolved.postcodePrefixPaths ? { postcodePrefixPaths: resolved.postcodePrefixPaths } : {}),
		modelPath: resolved.modelPath,
		weightsSource: resolved.source,
		modelIdentity,
		unfedChannels,
		...declaredConfig,
	})
}

async function loadOptionalSemiCRFGrammar(
	semiCRFTransitionsPath: PathBuilderLike | null | undefined
): Promise<SemiCRFTransitions | null> {
	if (!semiCRFTransitionsPath) return null

	try {
		return parseSemiCRFTransitions(await readLocalJSONFile(semiCRFTransitionsPath))
	} catch (error) {
		console.error(
			`[mailwoman/neural] loadFromWeights: failed to parse ${semiCRFTransitionsPath} — ` +
				`the #727 phase-4c k-best rerank is unavailable (spanGrammar undefined): ${(error as Error).message}`
		)

		return null
	}
}

async function createByteStemOrONNXRunner(
	modelPath: PathBuilderLike,
	maxSequenceLength: number,
	opts: { executionProviders?: string[]; intraOpNumThreads?: number },
	envThreads: number | undefined
): Promise<NativeNeuralRunner | ONNXRunner> {
	const wantsNonCPU = (opts.executionProviders ?? []).some((provider) => provider !== "cpu")

	if (!wantsNonCPU) {
		const { bytes, nativeCompatible } = await readByteStemModelBytes(modelPath)

		if (nativeCompatible) {
			return NativeNeuralRunner.fromBytes(bytes, {
				fixedSeqLen: null,
				maxSequenceLength,
			})
		}

		return ONNXRunner.fromBytes(bytes, {
			executionProviders: opts.executionProviders,
			fixedSeqLen: null,
			maxSequenceLength,
			intraOpNumThreads: opts.intraOpNumThreads ?? envThreads ?? DEFAULT_INTRA_OP_THREADS,
		})
	}

	return ONNXRunner.create(modelPath, {
		executionProviders: opts.executionProviders,
		fixedSeqLen: null,
		maxSequenceLength,
		intraOpNumThreads: opts.intraOpNumThreads ?? envThreads ?? DEFAULT_INTRA_OP_THREADS,
	})
}

async function loadModelRuntime(
	resolved: ResolvedWeights,
	opts: { executionProviders?: string[]; intraOpNumThreads?: number },
	envThreads: number | undefined,
	readFormat: (path: PathBuilderLike | null) => Promise<{ dynamicSequenceLength: boolean } | null>,
	readDecoder: (path: PathBuilderLike | null) => Promise<{ mode: "semi-crf" | "viterbi" } | null>
) {
	const charEncoder =
		resolved.encoder.kind === "char"
			? {
					vocabulary: parseCharVocabulary(await readLocalJSONFile(resolved.charVocabPath!), resolved.charVocabPath!),
					interface: {
						maxUnits: resolved.encoder.maxUnits,
						maxUnitWidth: resolved.encoder.maxUnitWidth,
						ctxChars: resolved.encoder.ctxChars,
					},
				}
			: null

	const byteStem =
		resolved.encoder.kind === "byte-stem"
			? { byteWindow: resolved.encoder.byteWindow, maxLength: resolved.encoder.maxLength }
			: null

	const graphCardPath = resolved.baseModelCardPath ?? resolved.modelCardPath ?? null
	const fallbackCardPath = resolved.baseModelCardPath ? (resolved.modelCardPath ?? null) : null

	const format = (await readFormat(graphCardPath)) ?? (await readFormat(fallbackCardPath))
	const decoder = (await readDecoder(graphCardPath)) ?? (await readDecoder(fallbackCardPath))

	const dynamicSequenceLength = format?.dynamicSequenceLength === true || byteStem !== null

	const runner = byteStem
		? await createByteStemOrONNXRunner(resolved.modelPath, byteStem.maxLength, opts, envThreads)
		: await ONNXRunner.create(resolved.modelPath, {
				executionProviders: opts.executionProviders,
				...(dynamicSequenceLength ? { fixedSeqLen: null } : {}),
				intraOpNumThreads: opts.intraOpNumThreads ?? envThreads ?? DEFAULT_INTRA_OP_THREADS,
			})

	return { charEncoder, byteStem, runner, decoder }
}
