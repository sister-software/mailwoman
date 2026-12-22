// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Defines `NeuralAddressClassifier`, which combines the tokenizer, the ONNX runner and the core decoder.
 */

import { conventionsForSystem } from "@mailwoman/codex"
import type { ComponentTag } from "@mailwoman/codex/component"
import {
	buildAddressTree,
	decodeAsJSON,
	decodeAsTuples,
	decodeAsXML,
	type AddressTree,
	type DecoderToken,
	type SerializeJSONOpts,
	type SerializeTuplesOpts,
	type UnknownSpan,
} from "@mailwoman/core/decoder"
import {
	DEFAULT_CASE_NORMALIZATION,
	type InputMode,
	proposeSpans,
	type ProposedSpan,
	type SoftChannelName,
	WORD_CONSISTENCY_SHIP_DEFAULT,
	type WordConsistencySetting,
} from "@mailwoman/core/pipeline"
import { normalizeInputCase } from "@mailwoman/normalize/case"
import type { PathBuilderLike } from "path-ts"

import { anchoredRegionIDs } from "#channels/anchor-inference"
import { applyChannelPins, buildEvidenceChannels, buildSoftFeatures, type SoftFeatures } from "#channels/soft-features"
import type {
	AddressSystemConventions,
	NeuralAddressClassifierConfig,
	ParseOpts,
	ParseWithLogitsResult,
	SpanProposerConfig,
} from "#classifier/options"
import { DEFAULT_TOGGLE } from "#classifier/options"
import { containmentCountry, parsePairPrior } from "#classifier/parse-country"
import { addTransitionMatrices, applyPostDecodeRepairs } from "#classifier/repairs"
import type { ScriptRoutedClassifier } from "#classifier/script-router"
import { countedPieces, decodeViterbi } from "#decode/cardinality-filter"
import type { CachedViterbiDecodeState } from "#decode/constrained"
import { explainDecode, type DecodeObjective, type EmissionPriorTerm } from "#decode/explanation"
import { decodeSemiMarkov, type SemiCRFTransitions } from "#decode/semi-markov"
import { TRACE_PRIOR_KINDS, untracedPrior } from "#decode/trace"
import type { DecodeOutput, NeuralParseTrace, TracePrior, TraceRepair, TraceRepairPass } from "#decode/trace"
import {
	argmaxWithConfidence,
	buildBIOEndMask,
	buildBIOStartMask,
	buildBIOTransitionMask,
	emissionRunnerUp,
	pathMargins,
	softmax,
	type ViterbiInput,
} from "#decode/viterbi"
import { enforceWordConsistency } from "#decode/word-consistency"
import { segmentByteUnits, type ByteUnit } from "#input/byte-units"
import { encodeCharUnits } from "#input/char-encoder"
import type { TokenizedPiece } from "#input/tokenizer"
import { LOCALE_COUNTRIES, STAGE2_BIO_LABELS } from "#labels"
import { confidentLocaleCountry, localeHintID, resolveSystemVerdict } from "#labels/address-system"
import type { InferByteStemFunction, InferCharsFunction, InferFunction, InferRunOpts } from "#onnx/feeds"
import { outcomeDistribution as headDistribution, outcomeHintID } from "#outcome/table"
import type { PlacetypeCensusLike } from "#placetype/census"
import { buildPlacetypePairPriors, type PlacetypePairProbeTrace } from "#placetype/pair-prior"
import { buildFSTEmissionPriors, isStreetAffix } from "#prior/fst"
import { addEmissionMatrix, buildEmissionPriors } from "#prior/query-shape"
import { buildStreetMorphologyEmissionPriors } from "#prior/street-morphology"
import { buildVenueHeadEmissionPriors } from "#prior/venue-head"
import { buildSpanProposalPriors } from "#span/proposal-prior"
import { buildCodexSpanLexicon } from "#span/proposer-lexicon"
import type { UnfedChannelReport } from "#weights/channels"

export type {
	AddressSystemConventions,
	NeuralAddressClassifierConfig,
	ParseOpts,
	ParseWithLogitsResult,
	PlacetypeCensusSelection,
	SpanProposerConfig,
	SpanProposerSelection,
} from "#classifier/options"

export {
	type RoutableClassifier,
	carriesFamilySegment,
	routeFamilyForText,
	routeFamilyWithLeadingRun,
	routeFamilyWithPostcode,
	ScriptRoutedClassifier,
	scriptFamilyForText,
	type ScriptRoutedClassifierOpts,
} from "#classifier/script-router"

export {
	carriesFamilySegmentFor,
	FAMILIES,
	FAMILY_SCRIPTS,
	FAMILY_VOCABULARY_ARTIFACT,
	familyByID,
	FamilyEncoder,
	familyFallbackFor,
	familyForLocale,
	familyForScript,
	leadsWithFamilyScriptFor,
	RouteSource,
	type RoutingDecision,
	type WeightsFamily,
} from "#weights/families"

/**
 * The inference interface the classifier needs from a runner, satisfied structurally by
 * both the Node `ONNXRunner` and the browser/Worker `WebNeuralWASMRunner`.
 */
export interface NeuralRunner {
	infer: InferFunction
	/**
	 * Runs a character-input graph, omitted by a SentencePiece runner and required
	 * by the constructor when the config has a `charEncoder`.
	 */
	inferChars?: InferCharsFunction
	/**
	 * Runs a unified v9 byte-stem graph (`byte_ids`), required by the constructor
	 * when the config has `byteStem`.
	 */
	inferByteStem?: InferByteStemFunction
}

/**
 * The tree for a decode, built under its {@linkcode containmentCountry}.
 */
function treeWithLocaleCountry(
	text: string,
	tokens: DecoderToken[],
	calibrate: { calibrate: NonNullable<ParseOpts["calibrate"]> } | null,
	localeCountry: { country: string; confidence: number } | null,
	localeHint: string | null | undefined,
	outcomeDistribution: DecodeOutput["outcomeDistribution"],
	runnerUpInterpretations: boolean
): AddressTree {
	const tree = buildAddressTree(text, tokens, {
		...calibrate,
		country: containmentCountry(localeCountry, localeHint),
		...(runnerUpInterpretations ? { runnerUpInterpretations } : {}),
	})

	// A model without the outcome head leaves the field off.
	// A reader takes the absent field as `null`.
	return Object.assign(tree, localeCountry ? { localeCountry } : {}, outcomeDistribution ? { outcomeDistribution } : {})
}

/**
 * Parses address text into an `AddressTree` with a neural token classifier.
 *
 * `parseJSON`, `parseTuples` and `parseXML` serialize that tree.
 */
export class NeuralAddressClassifier {
	private readonly labels: readonly string[]
	private readonly decodeMode: "viterbi" | "argmax" | "semi-crf"
	private readonly transitions: number[][]

	#defaultProposerCfg: SpanProposerConfig | undefined
	private readonly startTransitions: number[]
	private readonly endTransitions: number[]
	private readonly cfg: NeuralAddressClassifierConfig

	get config(): Readonly<NeuralAddressClassifierConfig> {
		return this.cfg
	}

	/**
	 * The encoder that feeds the graph: `byte-stem` (v9 unified), `char` (CJK char-path),
	 * or `sentencepiece` (v8 Latin subword path).
	 */
	get encoder(): "sentencepiece" | "char" | "byte-stem" {
		if (this.cfg.byteStem) return "byte-stem"

		return this.cfg.charEncoder ? "char" : "sentencepiece"
	}

	constructor(cfg: NeuralAddressClassifierConfig) {
		if (!cfg.tokenizer && !cfg.charEncoder && !cfg.byteStem) {
			throw new Error(
				"NeuralAddressClassifier needs a tokenizer (SentencePiece graph), a charEncoder (char graph), or a byteStem (byte-stem graph)"
			)
		}

		if (cfg.charEncoder && !cfg.runner.inferChars) {
			throw new Error("NeuralAddressClassifier: a charEncoder needs a runner with inferChars (a char_ids graph)")
		}

		if (cfg.byteStem && !cfg.runner.inferByteStem) {
			throw new Error("NeuralAddressClassifier: a byteStem needs a runner with inferByteStem (a byte_ids graph)")
		}

		this.cfg = cfg
		this.labels = cfg.labels ?? STAGE2_BIO_LABELS
		this.decodeMode = cfg.decode ?? (cfg.byteStem && cfg.semiCRFGrammar ? "semi-crf" : "viterbi")
		const structural = buildBIOTransitionMask(this.labels)
		const startMask = buildBIOStartMask(this.labels)

		this.transitions = cfg.transitions ? addTransitionMatrices(structural, cfg.transitions) : structural

		this.startTransitions = cfg.startTransitions
			? cfg.startTransitions.map((score, idx) => score + startMask[idx]!)
			: startMask

		this.endTransitions = cfg.endTransitions ?? buildBIOEndMask(this.labels)
	}

	/**
	 * The semi-Markov segment-transition grammar from `semi-crf-transitions.json`,
	 * `null` when the bundle has no span grammar.
	 */
	get spanGrammar(): SemiCRFTransitions | null {
		return this.cfg.semiCRFGrammar ?? null
	}

	/**
	 * The path to the per-locale FST gazetteer (`fst-<locale>.bin`) or `null` when the
	 * weights package has none, loaded by the runtime pipeline as the default `opts.fst`.
	 */
	get fstPath(): PathBuilderLike | null {
		return this.cfg.fstPath ?? null
	}

	/**
	 * The path to the street-morphology FST (`fst-street-morphology.bin`), or `null`
	 * when the weights package and its base have none.
	 */
	get streetMorphologyPath(): string | null {
		return this.cfg.streetMorphologyPath ?? null
	}

	/**
	 * The PFX1 postcode-prefix indexes the weights package ships, for the anchor-region prior.
	 *
	 * Only the paths are stored, as for {@link NeuralAddressClassifier.fstPath}.
	 */
	get postcodePrefixPaths(): readonly string[] {
		return this.cfg.postcodePrefixPaths ?? []
	}

	/**
	 * The loaded `model.onnx` path and the weights source that supplied it, `null`
	 * when the instance was constructed directly instead of through {@link loadFromWeights}.
	 */
	get resolvedWeights(): { modelPath: string; source: string } | null {
		return this.cfg.modelPath && this.cfg.weightsSource
			? { modelPath: this.cfg.modelPath, source: this.cfg.weightsSource }
			: null
	}

	/**
	 * Identity of the loaded model artifact, or `null` when constructed without identity metadata.
	 */
	get modelIdentity(): NeuralAddressClassifierConfig["modelIdentity"] | null {
		return this.cfg.modelIdentity ?? null
	}

	/**
	 * The file each fed channel's lexicon or lookup was read from, keyed by channel name.
	 *
	 * Empty for a directly constructed instance, because its lexicons arrived as objects.
	 */
	get lexiconPaths(): Readonly<Partial<Record<SoftChannelName, string>>> {
		return this.cfg.lexiconPaths ?? {}
	}

	/**
	 * The required channels `loadFromWeights` couldn't feed, so parses run with them off.
	 *
	 * Empty when every required channel is fed or the instance was constructed directly.
	 * An evaluator that mustn't grade a degraded configuration refuses a non-empty list.
	 */
	get unfedChannels(): readonly UnfedChannelReport[] {
		return this.cfg.unfedChannels ?? []
	}

	/**
	 * Returns the default span proposer config.
	 *
	 * It uses the codex lexicon and the prior builder's default scales.
	 */
	private defaultProposer(): SpanProposerConfig {
		this.#defaultProposerCfg ??= { lexicon: buildCodexSpanLexicon() }

		return this.#defaultProposerCfg
	}

	/**
	 * Resolves the span proposer for one parse, or `null` when it is disabled.
	 */
	private spanProposerFor(opts: ParseOpts | undefined): SpanProposerConfig | null {
		const selection = opts?.spanProposer ?? "inherit"
		const source = selection === "inherit" ? (this.cfg.spanProposer ?? "auto") : selection

		if (source === "none") return null

		return source === "auto" ? this.defaultProposer() : source
	}

	/**
	 * Resolves the address-system conventions for one parse.
	 */
	private conventionsFor(opts: ParseOpts | undefined): AddressSystemConventions {
		const selection = opts?.addressSystemConventions ?? "inherit"

		return selection === "inherit" ? (this.cfg.addressSystemConventions ?? "off") : selection
	}

	/**
	 * Loads a classifier from a weights package through `#classifier/loader`, Node-only
	 * because a browser bundle resolves the loader to a module that throws.
	 */
	static async loadFromWeights(
		...args: Parameters<typeof import("#classifier/loader").loadClassifierFromWeights>
	): Promise<NeuralAddressClassifier> {
		const { loadClassifierFromWeights } = await import(/* webpackIgnore: true */ "#classifier/loader")

		return loadClassifierFromWeights(...args)
	}

	/**
	 * Loads a {@link ScriptRoutedClassifier} whose primary classifier uses the caller's locale,
	 * routing another family's script to a lazily loaded classifier.
	 * This method works only in Node.
	 */
	static async loadRoutedFromWeights(
		...args: Parameters<typeof import("#classifier/loader").loadScriptRoutedClassifier>
	): Promise<ScriptRoutedClassifier<NeuralAddressClassifier>> {
		const { loadScriptRoutedClassifier } = await import(/* webpackIgnore: true */ "#classifier/loader")

		return loadScriptRoutedClassifier(...args)
	}

	async parse(text: string, opts?: ParseOpts): Promise<AddressTree> {
		if (!text) {
			opts?.onTrace?.(() => this.#emptyTrace(text, opts))

			return { raw: text, roots: [] }
		}

		// The model trained on mixed case, so this converts all-caps ASCII input to title case.
		// The conversion preserves length and keeps offsets valid.
		const modelText =
			(opts?.caseNormalization ?? DEFAULT_CASE_NORMALIZATION) === "title-case" ? normalizeInputCase(text) : text

		const decoded = await this.#decode(modelText, opts, opts?.onTrace != null)
		const { tokens, localeCountry, outcomeDistribution } = decoded

		if (decoded.viterbiDecodeState != null) {
			opts?.onViterbiDecodeState?.(decoded.viterbiDecodeState)
		}

		// The trace is of the decode that builds the returned tree, so the two can't disagree.
		// The receiver builds it, so a failure to build one is the receiver's to catch
		// and the tree still returns.
		opts?.onTrace?.(() => this.#traceOf(text, modelText, decoded, opts))

		return treeWithLocaleCountry(
			modelText,
			tokens,
			opts?.calibrate ? { calibrate: opts.calibrate } : null,
			localeCountry,
			opts?.localeHint,
			outcomeDistribution,
			opts?.runnerUpInterpretations === true
		)
	}

	/**
	 * Parses text and also returns the per-piece logits and piece offsets, the tree from the
	 * same decode path as `parse` and the logits the raw model output before priors and repairs.
	 */
	async parseWithLogits(text: string, opts?: ParseOpts): Promise<ParseWithLogitsResult> {
		if (!text) {
			return { tree: { raw: text, roots: [] }, logits: [], pieces: [] }
		}

		const modelText =
			(opts?.caseNormalization ?? DEFAULT_CASE_NORMALIZATION) === "title-case" ? normalizeInputCase(text) : text

		const { tokens, logits, pieces, localeCountry, outcomeDistribution } = await this.#decode(modelText, opts)

		return {
			tree: treeWithLocaleCountry(
				modelText,
				tokens,
				opts?.calibrate ? { calibrate: opts.calibrate } : null,
				localeCountry,
				opts?.localeHint,
				outcomeDistribution,
				opts?.runnerUpInterpretations === true
			),
			logits,
			pieces: pieces.map((p) => ({ start: p.start, end: p.end })),
		}
	}

	/**
	 * Parses text and returns the serializable decode trace instead of a tree.
	 *
	 * `buildAddressTree(trace.text, trace.tokens, { country: trace.containmentCountry })`
	 * reproduces the tree returned by `parse`.
	 * The trace omits `opts.calibrate`.
	 */
	async traceParse(text: string, opts?: ParseOpts): Promise<NeuralParseTrace> {
		if (!text) return this.#emptyTrace(text, opts)

		const modelText =
			(opts?.caseNormalization ?? DEFAULT_CASE_NORMALIZATION) === "title-case" ? normalizeInputCase(text) : text

		return this.#traceOf(text, modelText, await this.#decode(modelText, opts, true), opts)
	}

	/**
	 * The trace of an empty input.
	 *
	 * It still reports the resolved conventions mode and a record for every prior kind.
	 */
	#emptyTrace(text: string, opts: ParseOpts | undefined): NeuralParseTrace {
		return {
			text,
			caseNormalized: false,
			pieces: [],
			containmentCountry: null,
			anchor: null,
			gazetteer: null,
			country: null,
			streetType: null,
			localitySurface: null,
			inputMode: opts?.inputMode ?? "fragmented",
			channelPins: opts?.channels ?? {},
			logits: [],
			localeLogits: null,
			spanScores: null,
			localeCountries: null,
			detectedSystem: null,
			systemSource: resolveSystemVerdict(this.conventionsFor(opts), null).systemSource,
			priors: TRACE_PRIOR_KINDS.map((kind) => untracedPrior(kind, false)),
			emissions: [],
			labels: [...this.labels] as string[],
			path: [],
			margins: [],
			decode: this.decodeMode,
			explanation: null,
			repairs: [],
			tokens: [],
		}
	}

	/**
	 * The serializable trace of one traced decode of `modelText`, the case-normalized form of `text`.
	 */
	#traceOf(text: string, modelText: string, decoded: DecodeOutput, opts: ParseOpts | undefined): NeuralParseTrace {
		const { tokens, logits, pieces, localeCountry, trace } = decoded
		const labels = [...this.labels] as string[]

		if (!trace) throw new Error("traceParse: #decode returned no trace despite trace=true (invariant)")

		return {
			text: modelText,
			caseNormalized: modelText !== text,
			pieces: pieces.map((p) => ({ piece: p.piece, id: p.id, start: p.start, end: p.end })),
			containmentCountry: containmentCountry(localeCountry, opts?.localeHint),
			anchor: trace.anchor,
			gazetteer: trace.gazetteer,
			country: trace.country,
			streetType: trace.streetType,
			localitySurface: trace.localitySurface,
			inputMode: trace.inputMode,
			channelPins: trace.channelPins,
			logits,
			localeLogits: trace.localeLogits,
			// The country order travels with the logits so consumers do not hardcode it.
			localeCountries: trace.localeLogits ? [...LOCALE_COUNTRIES] : null,
			spanScores: trace.spanScores,
			detectedSystem: trace.detectedSystem,
			systemSource: trace.systemSource,
			priors: trace.priors,
			emissions: trace.emissions,
			labels,
			path: trace.path,
			margins: trace.margins,
			decode: this.decodeMode,
			explanation: trace.explanation,
			repairs: trace.repairs,
			...(trace.cardinalityFilter ? { cardinalityFilter: trace.cardinalityFilter } : {}),
			tokens: tokens.map((t) => ({ ...t })),
		}
	}

	/**
	 * Runs the shared decode path used by every parse method.
	 *
	 * The path encodes input, computes soft features and inference, applies priors,
	 * runs Viterbi or argmax and applies repairs.
	 */
	// oxlint-disable-next-line complexity -- Complexity is 104. The previous split implementation drifted from this method.
	async #decode(text: string, opts?: ParseOpts, trace = false): Promise<DecodeOutput> {
		const encoded = this.encode(text)
		// The pieces are truncated after inference to match the runner's sequence length.
		let pieces = encoded.pieces
		// Formatted input withholds the street-type and locality-surface channels for v8 models.
		// When inputModeSuppression is disabled (v9 byte-stem or requires.input_mode_suppression === false),
		// both lexicons stay active in formatted mode and localitySurface paints unconditionally.
		const inputMode: InputMode = opts?.inputMode ?? "fragmented"
		const inputModeSuppression = this.cfg.inputModeSuppression ?? !this.cfg.byteStem
		const evidenceOn = !inputModeSuppression || inputMode === "fragmented"

		// The character path takes no soft-feature channels.
		// The byte-stem path feeds all 6.
		const built: SoftFeatures = encoded.charIDs
			? { anchor: null, gazetteer: null, country: null, streetType: null, localitySurface: null }
			: buildSoftFeatures(text, pieces, {
					postcodeAnchorLookup: this.cfg.postcodeAnchorLookup,
					postcodeAnchorSpanMode: this.cfg.postcodeAnchorSpanMode,
					gazetteerLexicon: this.cfg.gazetteerLexicon,
					countryLexicon: this.cfg.countryLexicon,
					suppressGazetteerNearPostcode: this.cfg.suppressGazetteerNearPostcode ?? DEFAULT_TOGGLE,
					streetTypeLexicon: evidenceOn ? this.cfg.streetTypeLexicon : undefined,
					localitySurfaceLexicon: evidenceOn ? this.cfg.localitySurfaceLexicon : undefined,
					gateLocalityOnStreetContext: inputModeSuppression,
				})

		// A diagnostic pin zeros a built channel at feed time, and the trace records the fed state.
		const soft = applyChannelPins(built, opts?.channels)

		const evidenceArg = buildEvidenceChannels(text, pieces, soft, {
			codeUnits: this.cfg.codeUnits,
			routeDesignators: this.cfg.routeDesignators,
			localeHint: this.cfg.addressSystems
				? localeHintID(this.cfg.addressSystems, opts?.localeHint ?? null, text)
				: undefined,
			outcomeHint: this.cfg.outcomes ? outcomeHintID(this.cfg.outcomes, opts?.outcomeHint) : undefined,
		})

		const wantSpanScores = trace || (this.decodeMode === "semi-crf" && Boolean(this.cfg.semiCRFGrammar))

		const runOpts: InferRunOpts = {
			includeSpanScores: wantSpanScores,
			includeAddressSystemLogits: false,
			includeOutcomeLogits: Boolean(this.cfg.outcomes),
			includeGrammarLogits: false,
		}

		const { logits, localeLogits, spanScores, outcomeLogits } = encoded.charIDs
			? await this.cfg.runner.inferChars!(encoded.charIDs, encoded.attentionMask!)
			: encoded.byteUnits
				? await this.cfg.runner.inferByteStem!(
						encoded.byteUnits,
						this.cfg.byteStem!.byteWindow,
						soft.anchor,
						soft.gazetteer,
						soft.country,
						evidenceArg,
						runOpts
					)
				: await this.cfg.runner.infer(encoded.ids, soft.anchor, soft.gazetteer, soft.country, evidenceArg, runOpts)

		this.assertEmissionWidth(logits)

		// The runner truncates input to its fixed sequence length, so pieces past its
		// row count are dropped here and never reach the model.
		if (pieces.length > logits.length) {
			pieces = pieces.slice(0, logits.length)
		}

		// These lists are null when not tracing so a plain parse allocates no trace arrays.
		const tracePriors: TracePrior[] | null = trace ? [] : null
		const traceRepairs: TraceRepair[] | null = trace ? [] : null
		// The emission priors in the order they're added, kept only when tracing for the decode explanation.
		const traceEmissionPriors: DecodeObjective["emissionPriors"][number][] | null = trace ? [] : null

		const recordRepair = (pass: TraceRepairPass, before: string[], after: string[]): void => {
			if (!traceRepairs) return

			if (before.length === after.length && before.every((label, i) => label === after[i])) return
			traceRepairs.push({ pass, before, after })
		}

		// A prior counts as applied only when at least one cell is nonzero.
		const matrixHasBias = (m: readonly (readonly number[])[]): boolean => m.some((row) => row.some((v) => v !== 0))

		const { detectedSystem, systemSource } = resolveSystemVerdict(this.conventionsFor(opts), localeLogits)
		const conventions = conventionsForSystem(detectedSystem)

		const useSemiCRF = this.decodeMode === "semi-crf" && Boolean(spanScores) && Boolean(this.cfg.semiCRFGrammar)

		let emissions = logits
		let spanProposals: ProposedSpan[] = []
		let labelIndices: number[]
		let decodedPath: number[] | null
		let explanation: DecodeObjective extends never ? never : ReturnType<typeof explainDecode> | null = null
		let cardinality: { rank: number; fellBack: boolean } | null = null
		let viterbiDecodeState: CachedViterbiDecodeState | undefined

		if (useSemiCRF) {
			if (tracePriors) {
				for (const kind of TRACE_PRIOR_KINDS) {
					tracePriors.push(untracedPrior(kind, false))
				}
			}

			labelIndices = decodeSemiMarkov(spanScores!, pieces.length, this.cfg.semiCRFGrammar!, this.labels).path
			decodedPath = trace ? [...labelIndices] : null
		} else {
			const queryShapePrior = opts?.queryShape
				? buildEmissionPriors(opts.queryShape, pieces, this.labels, {
						biasScale: opts.queryShapeBiasScale ?? 1,
						inputText: text,
					})
				: null

			// Each emission prior is added in this order, and a traced parse also keeps
			// the matrix for the decode explanation.
			const addPrior = (term: EmissionPriorTerm, matrix: number[][]): void => {
				emissions = addEmissionMatrix(emissions, matrix)
				traceEmissionPriors?.push({ term, matrix })
			}

			if (queryShapePrior) {
				addPrior("queryShape", queryShapePrior)
			}

			tracePriors?.push(untracedPrior("queryShape", Boolean(queryShapePrior && matrixHasBias(queryShapePrior))))

			// The anchor-region prior reads the postcodes the anchor channel fired on,
			// so it is off on the character path.
			// That path feeds no channel.
			const anchorRegionIDs =
				opts?.fst && opts.anchorRegions && this.cfg.postcodeAnchorLookup && !encoded.charIDs
					? anchoredRegionIDs(text, this.cfg.postcodeAnchorLookup, this.cfg.postcodeAnchorSpanMode, opts.anchorRegions)
					: null

			const anchorRegionHits = new Set<number>()
			const parseFST = opts?.fst ?? null

			const fstPrior =
				parseFST && opts
					? buildFSTEmissionPriors(parseFST, pieces, this.labels, {
							biasScale: opts.fstBiasScale ?? 1,
							...(anchorRegionIDs?.size ? { anchorRegionIDs, anchorRegionHits } : {}),
							...(opts.fstImportanceLengthScaleMode
								? { importanceLengthScaleMode: opts.fstImportanceLengthScaleMode }
								: {}),
							...(opts.fuzzyFSTPrior ? { fuzzyFSTPrior: true } : {}),
							...(opts.fstDel1Sidecar ? { del1Sidecar: opts.fstDel1Sidecar } : {}),
							// The street-context check reuses the street-morphology FST when one is loaded.
							...(opts.fstStreetMorphology && opts.fstStreetContextRequirement !== false
								? {
										streetContext: {
											fst: opts.fstStreetMorphology,
											...(opts.fstStreetContextPositiveScale
												? { positiveScale: opts.fstStreetContextPositiveScale }
												: {}),
										},
									}
								: {}),
						})
					: null

			if (fstPrior) {
				addPrior("fst", fstPrior)
			}

			tracePriors?.push(untracedPrior("fst", Boolean(fstPrior && matrixHasBias(fstPrior))))
			tracePriors?.push(untracedPrior("anchorRegion", anchorRegionHits.size > 0))

			const morphologyPrior = opts?.fstStreetMorphology
				? buildStreetMorphologyEmissionPriors(opts.fstStreetMorphology, pieces, this.labels, {
						...opts.fstStreetMorphologyOpts,
						...(opts.fuzzyFSTPrior ? { fuzzyFSTPrior: true } : {}),
					})
				: null

			if (morphologyPrior) {
				addPrior("streetMorphology", morphologyPrior)
			}

			tracePriors?.push(untracedPrior("streetMorphology", Boolean(morphologyPrior && matrixHasBias(morphologyPrior))))

			// The span proposer adds phrase priors and is on by default.
			const proposerCfg = this.spanProposerFor(opts)
			spanProposals = proposerCfg ? proposeSpans(text, proposerCfg.lexicon) : []

			if (proposerCfg && spanProposals.length) {
				addPrior("spanProposer", buildSpanProposalPriors(spanProposals, pieces, this.labels, proposerCfg))
			}

			tracePriors?.push(untracedPrior("spanProposer", spanProposals.length > 0))

			const morphologyFST = opts?.fstStreetMorphology

			const venueHeadPrior = opts?.venueHead
				? buildVenueHeadEmissionPriors(opts.venueHead, pieces, this.labels, {
						...(morphologyFST ? { isStreetAffix: (word: string) => isStreetAffix(morphologyFST, word) } : {}),
						...opts.venueHeadOpts,
					})
				: null

			if (venueHeadPrior) {
				addPrior("venueHead", venueHeadPrior)
			}

			tracePriors?.push(untracedPrior("venueHead", Boolean(venueHeadPrior && matrixHasBias(venueHeadPrior))))

			// The placetype-pair prior stays off unless options or config enable it.
			// It runs before the conventions mask, so the mask still removes any
			// forbidden tag that the prior favors.
			const placetypePairOpt = parsePairPrior(this.cfg.placetypePair, opts)

			// This record, allocated only when tracing, receives the probe path that fired.
			const pairProbeTrace: PlacetypePairProbeTrace | undefined = trace ? {} : undefined
			// The census is probed only when tracing.
			// Its observations enter the trace without changing a logit.
			const censusSelection = opts?.placetypeCensus ?? "inherit"

			const placetypeCensusOpt: PlacetypeCensusLike | undefined =
				censusSelection === "inherit"
					? this.cfg.placetypeCensus
					: censusSelection === "off"
						? undefined
						: censusSelection

			const censusForProbe: PlacetypeCensusLike | undefined =
				trace && placetypeCensusOpt ? placetypeCensusOpt : undefined

			const placetypePairResult = placetypePairOpt
				? buildPlacetypePairPriors(
						{
							...placetypePairOpt,
							...(opts?.pairPriorWordPieces ? { wordPiecesOnly: true } : {}),
							...(opts?.pairPriorChildPostcodeStrip ? { childKeyPiecesOnly: true } : {}),
							inputText: text,
							postcodeSpanMode: this.cfg.postcodeAnchorSpanMode,
							probeTrace: pairProbeTrace ?? placetypePairOpt.probeTrace,
							...(censusForProbe ? { census: censusForProbe } : {}),
						},
						pieces,
						this.labels
					)
				: null

			const placetypePairPrior = placetypePairResult?.matrix

			if (placetypePairPrior) {
				addPrior("placetypePair", placetypePairPrior)
			}

			// Transition adjustments are converted from label names to label indices,
			// dropping labels missing from the vocabulary.
			const pairTransitionAdjustments = placetypePairResult?.transitionAdjustments.length
				? placetypePairResult.transitionAdjustments.flatMap((adj) => {
						const toLabel = this.labels.indexOf(adj.toLabel)

						return toLabel !== -1 ? [{ timestep: adj.pieceIndex, toLabel, bonus: adj.bonus }] : []
					})
				: null

			const placetypePairApplied = Boolean(placetypePairPrior && matrixHasBias(placetypePairPrior))

			tracePriors?.push({
				kind: "placetypePair",
				applied: placetypePairApplied,
				probePath: (placetypePairApplied && pairProbeTrace?.firedPath) || null,
				census: null,
				censusProbedParents: null,
			})

			// The census adds no bias, so `applied` is always false and the observations
			// appear only when a census is configured.
			tracePriors?.push({
				kind: "placetypeCensus",
				applied: false,
				probePath: null,
				census: !pairProbeTrace?.censusProbedParents ? null : (pairProbeTrace.censusObservations ?? []),
				censusProbedParents: pairProbeTrace?.censusProbedParents ?? null,
			})

			// Forbidden tags get an emission of -1e9 (log 0), and the mask copies the matrix
			// because `emissions` may alias `logits`.
			let conventionsMaskApplied = false
			let maskedLabels: Set<number> | null = null

			if (conventions?.forbiddenTags?.length) {
				const forbidden = new Set<number>()

				for (const tag of conventions.forbiddenTags) {
					const b = this.labels.indexOf(`B-${tag}`)
					const i = this.labels.indexOf(`I-${tag}`)

					if (b !== -1) {
						forbidden.add(b)
					}

					if (i !== -1) {
						forbidden.add(i)
					}
				}

				if (forbidden.size) {
					conventionsMaskApplied = true
					maskedLabels = forbidden
					emissions = emissions.map((row) => row.map((v, idx) => (forbidden.has(idx) ? -1e9 : v)))
				}
			}

			tracePriors?.push(untracedPrior("conventionsMask", conventionsMaskApplied))

			const effectiveDecodeMode: "viterbi" | "argmax" = this.decodeMode === "argmax" ? "argmax" : "viterbi"

			const viterbiInput: ViterbiInput | null =
				effectiveDecodeMode === "viterbi"
					? {
							emissions,
							transitions: this.transitions,
							startTransitions: this.startTransitions,
							endTransitions: this.endTransitions,
							...(pairTransitionAdjustments ? { transitionAdjustments: pairTransitionAdjustments } : {}),
						}
					: null

			const { result: viterbiResult, cardinality: viterbiCard } = viterbiInput
				? decodeViterbi(viterbiInput, this.labels, opts?.cardinalityFilter ? countedPieces(text, pieces) : null)
				: { result: null, cardinality: null }

			cardinality = viterbiCard

			if (opts?.onViterbiDecodeState != null && viterbiInput != null && viterbiResult != null) {
				viterbiDecodeState = {
					viterbiInput,
					labels: this.labels,
					unconstrainedScore: viterbiResult.score,
					tokens: pieces.map((piece) => piece.piece),
				}
			}

			labelIndices = viterbiResult ? viterbiResult.path : emissions.map((row) => argmaxWithConfidence(row).idx)

			// The trace records the decoder's path before the word-consistency repair changes it.
			decodedPath = trace ? [...labelIndices] : null

			// The explanation reads the quantities this decode summed, and only a traced parse computes it.
			explanation =
				traceEmissionPriors && decodedPath
					? explainDecode({
							objective: {
								decode: effectiveDecodeMode,
								logits,
								emissionPriors: traceEmissionPriors,
								maskedLabels,
								transitions: this.transitions,
								startTransitions: this.startTransitions,
								endTransitions: this.endTransitions,
								transitionAdjustments: pairTransitionAdjustments,
							},
							emissions,
							path: decodedPath,
							viterbiScore: viterbiResult?.score ?? null,
							labels: this.labels,
							pieces,
							text,
						})
					: null
		}

		// The word-consistency repair gives all pieces of one whitespace-delimited word the
		// same tag, chosen by a confidence-weighted vote over the emissions.
		let healedConfidence: Map<number, number> | null = null

		// The default matches the shipped pipeline so a bare classifier decodes as production does,
		// but the character path, byte-stem encoder, and semi-CRF decoder skip word-consistency
		// repair because their units omit SentencePiece's `▁` word-boundary sentinel.
		const wordConsistency: WordConsistencySetting =
			this.cfg.charEncoder || this.cfg.byteStem || useSemiCRF
				? "off"
				: (opts?.enforceWordConsistency ?? this.cfg.enforceWordConsistency ?? WORD_CONSISTENCY_SHIP_DEFAULT)

		if (wordConsistency !== "off") {
			const beforeLabels = traceRepairs ? labelIndices.map((i) => (this.labels[i] ?? "O") as string) : []
			const wc = enforceWordConsistency(pieces, emissions, this.labels, labelIndices, wordConsistency)
			labelIndices = wc.labelIndices
			healedConfidence = wc.healedConfidence

			if (traceRepairs) {
				recordRepair(
					"wordConsistency",
					beforeLabels,
					labelIndices.map((i) => (this.labels[i] ?? "O") as string)
				)
			}
		}

		const tokens = applyPostDecodeRepairs({
			text,
			pieces,
			tokens: pieces.map((p, i) => {
				const idx = labelIndices[i]!
				const probs = softmax(logits[i]!)
				const label = (this.labels[idx] ?? "O") as DecoderToken["label"]
				const runnerUp = emissionRunnerUp(emissions[i]!, idx, this.labels)

				return {
					piece: p.piece,
					start: p.start,
					end: p.end,
					label,
					// Repaired words take the vote's mean probability and other pieces keep their softmax probability.
					confidence: healedConfidence?.get(i) ?? probs[idx]!,
					...(runnerUp ? { runnerUp } : {}),
				}
			}),
			opts,
			localeLogits,
			hasPostcodePattern: Boolean(conventions?.postcodePattern),
			postcodeAnchorSpanMode: this.cfg.postcodeAnchorSpanMode,
			isCharPath: Boolean(this.cfg.charEncoder),
			useSemiCRF,
			defaultBridgePunctuationGaps: this.cfg.bridgePunctuationGaps,
			spanProposals,
			traceRepairs,
		})

		return {
			tokens,
			logits,
			pieces,
			localeCountry: confidentLocaleCountry(localeLogits),
			outcomeDistribution:
				outcomeLogits && this.cfg.outcomes ? headDistribution(this.cfg.outcomes, outcomeLogits) : null,
			...(viterbiDecodeState != null ? { viterbiDecodeState } : {}),
			...(trace
				? {
						trace: {
							anchor: soft.anchor,
							gazetteer: soft.gazetteer,
							country: soft.country,
							streetType: soft.streetType,
							localitySurface: soft.localitySurface,
							inputMode,
							channelPins: opts?.channels ?? {},
							localeLogits,
							spanScores,
							detectedSystem,
							systemSource,
							priors: tracePriors!,
							emissions,
							path: decodedPath!,
							// The margin reads the decoder's own path against the emissions it decoded.
							margins: pathMargins(emissions, decodedPath!),
							explanation,
							repairs: traceRepairs!,
							cardinalityFilter: cardinality ? { rank: cardinality.rank, fellBack: cardinality.fellBack } : null,
						},
					}
				: {}),
		}
	}

	async parseJSON(text: string, opts?: ParseOpts): Promise<Partial<Record<ComponentTag, string>>>
	async parseJSON(
		text: string,
		opts: ParseOpts & SerializeJSONOpts
	): Promise<Partial<Record<ComponentTag, string>> & { unknown?: UnknownSpan[] }>
	async parseJSON(
		text: string,
		opts: ParseOpts & SerializeJSONOpts = {}
	): Promise<Partial<Record<ComponentTag, string>> & { unknown?: UnknownSpan[] }> {
		return decodeAsJSON(await this.parse(text, opts), opts)
	}

	async parseTuples(text: string, opts?: ParseOpts): Promise<Array<[ComponentTag, string]>>
	async parseTuples(
		text: string,
		opts: ParseOpts & SerializeTuplesOpts
	): Promise<Array<[ComponentTag | "unknown", string]>>
	async parseTuples(
		text: string,
		opts: ParseOpts & SerializeTuplesOpts = {}
	): Promise<Array<[ComponentTag | "unknown", string]>> {
		return decodeAsTuples(await this.parse(text, opts), opts)
	}

	async parseXML(text: string, opts?: ParseOpts & { xml?: Parameters<typeof decodeAsXML>[1] }): Promise<string> {
		return decodeAsXML(await this.parse(text, opts), opts?.xml)
	}

	/**
	 * Encodes text into the units read by the model.
	 *
	 * The SentencePiece path returns pieces with vocabulary IDs.
	 * The character path returns one piece per code point plus the `(S, W)` character IDs read by the graph.
	 *
	 * The byte-stem path returns deterministically segmented Unicode units with UTF-8 bytes.
	 */
	private encode(text: string): {
		pieces: TokenizedPiece[]
		ids: number[]
		charIDs?: number[][]
		attentionMask?: number[]
		byteUnits?: readonly ByteUnit[]
	} {
		if (this.cfg.byteStem) {
			const byteUnits = segmentByteUnits(text).slice(0, this.cfg.byteStem.maxLength)

			return {
				pieces: byteUnits.map((unit) => ({ piece: unit.text, id: 0, start: unit.start, end: unit.end })),
				ids: [],
				byteUnits,
			}
		}

		if (this.cfg.charEncoder) {
			const encoding = encodeCharUnits(text, this.cfg.charEncoder.vocabulary, this.cfg.charEncoder.interface)

			return {
				pieces: encoding.units.map((unit) => ({ piece: unit.text, id: 0, start: unit.start, end: unit.end })),
				ids: [],
				charIDs: encoding.charIDs,
				attentionMask: encoding.attentionMask,
			}
		}

		return this.cfg.tokenizer!.encode(text)
	}

	/**
	 * Throws when the model emits more logits per token than there are labels,
	 * since Viterbi would otherwise index past the transition matrix.
	 *
	 * Fewer logits than labels is allowed because each label set extends the previous stage's set as a prefix.
	 */
	private assertEmissionWidth(logits: readonly number[][]): void {
		if (!logits.length) return
		const width = logits[0]!.length

		if (width > this.labels.length) {
			throw new Error(
				`Label/emission mismatch: model emits ${width} logits per token but the classifier was ` +
					`configured with only ${this.labels.length} labels. Did you load a Stage 3 bundle without ` +
					`passing its model-card labels? See loadFromWeights / loadNeuralClassifierFromURLs.`
			)
		}
	}
}
