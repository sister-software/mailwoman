// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SystemCode } from "@mailwoman/codex"
import type { AddressTree, Calibrator } from "@mailwoman/core/decoder"
import type {
	AnchorRegionLookupLike,
	CaseNormalization,
	ChannelPins,
	CountryFSTLookup,
	PairIndexOwnCountry,
	PlacetypePairSelection,
	SoftChannelName,
	SpanProposerLexicon,
	StageSource,
	VenueHeadLexiconLike,
	VenueHeadPriorOpts,
	WordConsistencySetting,
} from "@mailwoman/core/pipeline"
import type { QueryShapeGeneration } from "@mailwoman/postcode/recognizer/rule-generation"
import { SYSTEM_CODES } from "@mailwoman/postcode/systems"
import type { PathBuilderLike } from "path-ts"
import { z } from "zod"

import type { AnchorLookup, AnchorSpanMode } from "#channels/anchor-inference"
import type { CountryLexicon } from "#channels/country-inference"
import type { GazetteerLexicon } from "#channels/gazetteer-inference"
import type { NeuralRunner } from "#classifier"
import type { SemiCRFTransitions } from "#decode/semi-markov"
import type { NeuralParseTrace } from "#decode/trace"
import type { ByteStemInterface } from "#input/byte-units"
import type { CharEncoderInterface, CharVocabulary } from "#input/char-encoder"
import type { MailwomanTokenizer } from "#input/tokenizer"
import type { AddressSystemTable } from "#labels/address-system"
import type { OutcomeTable } from "#outcome/table"
import type { PlacetypeCensusLike } from "#placetype/census"
import type { PlacetypePairPriorOpts } from "#placetype/pair-prior"
import type { FSTDel1SidecarLike, FSTMatcherLike, ImportanceLengthScaleMode } from "#prior/fst"
import type { QueryShapeLike } from "#prior/query-shape"
import type { StreetMorphologyPriorOpts } from "#prior/street-morphology"
import type { SpanProposalPriorOpts } from "#span/proposal-prior"
import type { UnfedChannelReport } from "#weights/channels"

/**
 * Configures a neural address classifier.
 *
 * Options cover the model runner, tokenizer or character encoder, decode grammar,
 * optional lexicons and priors.
 */
export interface NeuralAddressClassifierConfig {
	/**
	 * The SentencePiece tokenizer for a subword model.
	 * Set either this or `charEncoder`.
	 */
	tokenizer?: MailwomanTokenizer

	/**
	 * The character vocabulary and encoder interface for a character-input model.
	 * Its runner must implement `inferChars`.
	 */
	charEncoder?: { vocabulary: CharVocabulary; interface: CharEncoderInterface }

	/**
	 * The deterministic byte-stem unitizer configuration for a unified v9 byte-stem model.
	 * Its runner must implement `inferByteStem`.
	 */
	byteStem?: ByteStemInterface
	runner: NeuralRunner

	/**
	 * The label vocabulary in the order the model emits it, defaulting to the Stage
	 * 2 BIO labels, of which the Stage 1 labels are a prefix.
	 */
	labels?: readonly string[]

	/**
	 * The decoding strategy, defaulting to `viterbi`
	 * (or `semi-crf` for a `byteStem` model with a loaded `semiCRFGrammar`).
	 */
	decode?: "viterbi" | "argmax" | "semi-crf"

	/**
	 * Learned CRF transition scores as a `labels.length` × `labels.length` matrix,
	 * added to the structural BIO mask.
	 */
	transitions?: number[][]

	/**
	 * Learned start-of-sequence transition scores per label, replacing the structural BIO start mask.
	 */
	startTransitions?: number[]

	/**
	 * Learned end-of-sequence transition scores per label, replacing the structural BIO end mask.
	 */
	endTransitions?: number[]

	/**
	 * The semi-Markov segment-transition grammar from `semi-crf-transitions.json`,
	 * set by `loadFromWeights` when the bundle includes the file.
	 */
	semiCRFGrammar?: SemiCRFTransitions

	/**
	 * Path to the per-locale FST gazetteer (`fst-<locale>.bin`) in the resolved weights package.
	 * The runtime pipeline loads it into `ParseOpts.fst`.
	 */
	fstPath?: PathBuilderLike

	/**
	 * The path to the street-morphology FST (`fst-street-morphology.bin`) beside the resolved weights.
	 */
	streetMorphologyPath?: string

	/**
	 * The paths of the PFX1 postcode-prefix indexes beside the resolved weights.
	 *
	 * The parse priors loader reads them for the anchor-region prior.
	 */
	postcodePrefixPaths?: readonly string[]

	/**
	 * The path to the loaded `model.onnx`, reported through `resolvedWeights`
	 * because weight resolution tries several locations.
	 */
	modelPath?: string

	/**
	 * The resolution step that produced `modelPath`: `explicit`, `cache:<package>`,
	 * `package:<package>`, or `overlay:<locale>`.
	 */
	weightsSource?: string

	/**
	 * The required channels `loadFromWeights` couldn't feed, empty when every required channel is fed.
	 */
	unfedChannels?: readonly UnfedChannelReport[]

	/**
	 * The postcode-anchor lookup for a model trained with the `anchor_features`
	 * and `anchor_confidence` inputs.
	 */
	postcodeAnchorLookup?: AnchorLookup | null

	/**
	 * The substrings the anchor channel looks up, read from the model card's
	 * `requires.anchor.span_mode` and defaulting to `alnum-run`.
	 */
	postcodeAnchorSpanMode?: AnchorSpanMode

	/**
	 * The generation of the query-shape rules, read from the model card's
	 * `requires.query_shape` and defaulting to `legacy`.
	 */
	queryShapeGeneration?: QueryShapeGeneration

	/**
	 * The gazetteer lexicon for a model trained with the `gazetteer_features` and
	 * `gazetteer_confidence` inputs, marking candidate tags such as country, region and PO box.
	 */
	gazetteerLexicon?: GazetteerLexicon | null

	/**
	 * Country-surface lexicon for a model trained with the `country_features`
	 * and `country_confidence` inputs.
	 *
	 * `suppressGazetteerNearPostcode` leaves this lexicon unchanged.
	 */
	countryLexicon?: CountryLexicon

	/**
	 * The street-type evidence lexicon for a model trained with the `street_type_*` inputs,
	 * withheld when `ParseOpts.inputMode` is `formatted`.
	 */
	streetTypeLexicon?: GazetteerLexicon

	/**
	 * The locality-surface evidence lexicon for a model trained with the `locality_surface_*`
	 * inputs, withheld when `ParseOpts.inputMode` is `formatted`.
	 */
	localitySurfaceLexicon?: GazetteerLexicon

	/**
	 * The file each fed channel's lexicon or lookup was read from, keyed by channel name.
	 *
	 * The loader records these so a diagnostic can state which lexicon bytes a parse was fed.
	 * A directly constructed classifier leaves them unset.
	 */
	lexiconPaths?: Partial<Record<SoftChannelName, string>>

	/**
	 * Whether to zero the gazetteer channel on pieces next to a postcode-anchor hit,
	 * needing both `gazetteerLexicon` and `postcodeAnchorLookup` and set only for a
	 * model trained with the matching `data.gazetteer_choreography`.
	 *
	 * @defaultValue `"off"`; loaders resolve it with {@link declaredClassifierConfig}.
	 */
	suppressGazetteerNearPostcode?: Toggle

	/**
	 * The default address-system conventions mode.
	 *
	 * See {@link AddressSystemConventions}.
	 *
	 * @defaultValue `"off"`
	 */
	addressSystemConventions?: AddressSystemConventions

	/**
	 * The model's address-system ids, from its card's `address_systems` field.
	 *
	 * A graph with a `locale_hint` input requires it, because the "no hint" id is a property of the model.
	 */
	addressSystems?: AddressSystemTable

	/**
	 * The model's outcome classes, from its card's `outcomes` block.
	 *
	 * A graph with an `outcome_hint` input reads `ParseOpts.outcomeHint` through it,
	 * and a graph with an `outcome_logits` output reports the head's distribution on the tree.
	 */
	outcomes?: OutcomeTable

	/**
	 * Whether the graph reads the code-unit channel (#2845), from its `code_unit_features` input.
	 *
	 * The channel is computed from the raw surface, so no lexicon backs it.
	 */
	codeUnits?: boolean

	/**
	 * Whether to merge adjacent same-tag spans separated only by short punctuation.
	 *
	 * The model splits these spans because the corpus label format cannot mark punctuation inside a span.
	 *
	 * @defaultValue `"off"`; loaders resolve it with {@link declaredClassifierConfig}.
	 */
	bridgePunctuationGaps?: Toggle

	/**
	 * The span proposer.
	 *
	 * `"auto"` (the default) builds one from the codex lexicon, `"none"` disables it,
	 * and a config object replaces it.
	 *
	 * Its proposals add emission priors and annotation and quoted spans block punctuation-bridge merges.
	 */
	spanProposer?: StageSource<SpanProposerConfig>

	/**
	 * The default placetype-pair prior options, overridden per parse by `ParseOpts.placetypePair`
	 * and set by `loadFromWeights` only when the weights include a `pair-index-<cc>.bin`.
	 */
	placetypePair?: PlacetypePairPriorOpts

	/**
	 * Default placetype census.
	 *
	 * It never changes decoding and is probed only while tracing with the placetype-pair prior active.
	 */
	placetypeCensus?: PlacetypeCensusLike

	/**
	 * Whether `inputMode: "formatted"` withholds the `street_type` and `locality_surface`
	 * lexicons and requires street context before painting `locality_surface`.
	 *
	 * Defaults to `true` for v8 SentencePiece/char models and `false` for v9 `byteStem` models.
	 */
	inputModeSuppression?: boolean

	/**
	 * The default for the repair that gives every piece of a whitespace-delimited word one
	 * tag by a confidence-weighted vote, defaulting to `WORD_CONSISTENCY_SHIP_DEFAULT`
	 * and never running on the character path.
	 */
	enforceWordConsistency?: WordConsistencySetting
}

/**
 * Which address-system conventions a parse enforces.
 *
 * - `"off"` applies no conventions.
 * - `"auto"` detects the system from the model's locale head at a probability of 0.8 or higher.
 * - A `SystemCode` pins the system.
 */
export type AddressSystemConventions = "off" | "auto" | SystemCode

/**
 * The span proposer for one parse.
 *
 * - `"inherit"` uses the config's `spanProposer`.
 * - `"auto"` uses the default codex proposer, even when the config disabled it.
 * - `"none"` disables the proposer.
 * - A config object replaces the config's proposer.
 */
export type SpanProposerSelection = "inherit" | StageSource<SpanProposerConfig>

/**
 * The placetype census for one parse.
 *
 * - `"inherit"` uses the config's `placetypeCensus`.
 * - `"off"` disables the census.
 * - A census replaces the config's.
 */
export type PlacetypeCensusSelection = "inherit" | "off" | PlacetypeCensusLike

/**
 * Configures the span proposer.
 * See `NeuralAddressClassifierConfig.spanProposer`.
 */
export interface SpanProposerConfig extends SpanProposalPriorOpts {
	/**
	 * The designator vocabulary for `proposeSpans`, built with `buildCodexSpanLexicon`.
	 */
	lexicon: SpanProposerLexicon
}

/**
 * The result of `parseWithLogits`: the tree plus the raw per-piece logits and piece offsets.
 */
export interface ParseWithLogitsResult {
	tree: AddressTree
	logits: number[][]
	pieces: Array<{ start: number; end: number }>
}

/**
 * Per-call options for `parse()`, each overriding the classifier's configured default for that call.
 */
export interface ParseOpts {
	/**
	 * When true, a span whose closest other tag scores within `INTERPRETATION_MARGIN` of its own
	 * stores that tag in its node's `interpretations`, for the resolver's outcome ordering to read.
	 *
	 * Off by default, because the JSON and XML serializers emit each interpretation as a role.
	 */
	runnerUpInterpretations?: boolean

	/**
	 * A precomputed query shape whose known-format hits add emission biases toward the matching BIO label.
	 */
	queryShape?: QueryShapeLike

	/**
	 * The maximum query-shape bias in log-odds, defaulting to 1 and scaled per hit by its confidence.
	 */
	queryShapeBiasScale?: number

	/**
	 * The input register, defaulting to `fragmented`, where `formatted` withholds the street-type
	 * and locality-surface lexicons because those channels help fragments and hurt full-address parses.
	 */
	inputMode?: "fragmented" | "formatted"

	/**
	 * Per-channel feed pins for a diagnostic parse.
	 *
	 * A channel pinned `off` is fed zeros in place of its built features,
	 * the state the training curriculum paints on a share of rows.
	 * The trace records the pins beside the channels as fed.
	 */
	channels?: ChannelPins

	/**
	 * The FST gazetteer matcher whose matches add emission biases.
	 */
	fst?: FSTMatcherLike | null

	/**
	 * The bias magnitude for FST gazetteer matches, defaulting to 1.
	 *
	 * @internal
	 */
	fstBiasScale?: number

	/**
	 * The match-length scaling mode for the FST importance bias, defaulting to `suppression`.
	 *
	 * @internal
	 */
	fstImportanceLengthScaleMode?: ImportanceLengthScaleMode

	/**
	 * The multiplier on the positive FST bias when a matched place name sits in a street
	 * position, defaulted to 0.25 by the FST prior and 0 by the runtime pipeline.
	 *
	 * @internal
	 */
	fstStreetContextPositiveScale?: number

	/**
	 * The admin ancestry of an anchored postcode, for the anchor-region prior.
	 *
	 * The prior raises an FST region match to the full bias when a postcode the anchor
	 * channel fired on asserts that region and the written name is the region's own name.
	 * It runs only with `fst` and the classifier's postcode anchor lookup.
	 */
	anchorRegions?: AnchorRegionLookupLike

	/**
	 * Whether the FST street-context check runs, defaulting to true so `false` keeps
	 * the street-morphology prior without the check.
	 *
	 * @internal
	 */
	fstStreetContextRequirement?: boolean

	/**
	 * Street-morphology FST matcher.
	 *
	 * Its prior biases matched street-type affixes toward `street_prefix`
	 * or `street_suffix`, and adjacent name tokens toward `street`.
	 */
	fstStreetMorphology?: FSTMatcherLike

	/**
	 * Overrides for the street-morphology prior's bias magnitudes.
	 */
	fstStreetMorphologyOpts?: StreetMorphologyPriorOpts

	/**
	 * Enables attenuated decode-time 1-delete fuzzy FST lookup on exact FST misses
	 * (for non-numeric tokens of at least 5 code points) and punctuation-aware leading
	 * 1-char street prefixes (`c/`, `c.`, `r.`, `v.`).
	 *
	 * Off by default until promoted by a release verdict.
	 *
	 * @defaultValue `false`
	 */
	fuzzyFSTPrior?: boolean

	/**
	 * Optional 1-delete fuzzy token sidecar paired with `fst` when `fuzzyFSTPrior` is true.
	 *
	 * When omitted, the prior reads `fst.del1Sidecar` if attached.
	 */
	fstDel1Sidecar?: FSTDel1SidecarLike | null

	/**
	 * Venue-head lookups for the session's locale.
	 *
	 * Their prior biases a venue head word and the words of its phrase toward `venue`.
	 * Absent, the prior doesn't run.
	 */
	venueHead?: VenueHeadLexiconLike

	/**
	 * Overrides for the venue-head prior's bias magnitudes and extension.
	 */
	venueHeadOpts?: VenueHeadPriorOpts

	/**
	 * Whether to snap or add postcode spans matching a known shape after decoding,
	 * also run whenever the detected address system declares a postcode shape.
	 */
	postcodeRepair?: boolean

	/**
	 * A per-parse override of the config's `enforceWordConsistency`, where an options object
	 * sets the vote thresholds, `{}` runs the unthresholded vote and `"off"` skips it.
	 */
	enforceWordConsistency?: WordConsistencySetting

	/**
	 * Whether to snap or add secondary-unit spans such as "Apt 4B", "Ste 12"
	 * or "#104" after decoding, defaulting to false.
	 */
	unitRepair?: boolean

	/**
	 * How to treat letter case before inference, defaulting to `"title-case"`,
	 * which title-cases all-caps ASCII input since the model trains on mixed-case text.
	 * Mixed-case input is left unchanged.
	 */
	caseNormalization?: CaseNormalization

	/**
	 * A calibrator that maps each decoded span's confidence to a calibrated probability
	 * of correctness, omitted to keep the raw softmax confidence.
	 */
	calibrate?: Calibrator

	/**
	 * Punctuation-gap bridging for this parse.
	 *
	 * The default `"inherit"` uses the config's `bridgePunctuationGaps`.
	 */
	bridgePunctuationGaps?: ToggleSelection

	/**
	 * The span proposer for this parse.
	 *
	 * The default `"inherit"` uses the config's.
	 * See {@link SpanProposerSelection}.
	 */
	spanProposer?: SpanProposerSelection

	/**
	 * The address-system conventions to enforce for this parse.
	 *
	 * The default `"inherit"` uses the config's.
	 * See {@link AddressSystemConventions}.
	 */
	addressSystemConventions?: "inherit" | AddressSystemConventions

	/**
	 * The ISO 3166-1 alpha-2 country the caller expects the address to be in,
	 * such as the country a user is searching from.
	 *
	 * A model trained with a locale hint reads it as evidence it can overrule.
	 * Other models ignore it.
	 */
	localeHint?: string

	/**
	 * The outcome kind the caller wants returned, such as
	 * `natural.mountain` (`docs/engineering/reference/outcome-kinds.mdx`).
	 *
	 * A model trained with the outcome hint reads it as evidence it can overrule.
	 * An id the card doesn't list reads as its parent, and as no hint when the parent is absent too.
	 * Other models ignore it.
	 */
	outcomeHint?: string

	/**
	 * Receives a function that builds the trace of the decode behind the tree `parse` returns.
	 * `parse` calls the receiver once, before it resolves.
	 *
	 * The trace is the one `traceParse` returns for the same text and options, without a second decode.
	 * The receiver calls the function inside the call it was handed to, and catches what
	 * the function throws, so a trace that can't be built leaves the parse as it is.
	 * Only `parse` reads this option.
	 */
	onTrace?: (buildTrace: () => NeuralParseTrace) => void

	/**
	 * Decodes the 20 best label paths and takes the first that opens at most one span
	 * of each singleton tag (street, house number, locality, postcode, venue, region),
	 * falling back to the best path when all repeat one.
	 *
	 * Off by default.
	 * It applies under Viterbi decoding only, and the trace records the rank it took as `cardinalityFilter`.
	 */
	cardinalityFilter?: boolean

	/**
	 * Per-parse selection of the placetype-pair prior.
	 *
	 * The default `"inherit"` uses the config's `placetypePair`, `"off"` disables the prior,
	 * and an options object replaces the config's.
	 *
	 * The prior biases a place name toward the tag the pair index recorded beside another input name.
	 */
	placetypePair?: PlacetypePairSelection<PlacetypePairPriorOpts>

	/**
	 * Whether the placetype-pair prior leaves separator pieces, those without a letter or digit, unbiased.
	 *
	 * Off by default.
	 */
	pairPriorWordPieces?: boolean

	/**
	 * Whether a segment child's pair bias leaves out the same-field postcode its probe key stripped.
	 *
	 * Off by default.
	 */
	pairPriorChildPostcodeStrip?: boolean

	/**
	 * Applies the placetype-pair index only when the parse's country is the index's country.
	 *
	 * The parse's country is `declaredCountry` when the caller states one, else the locale
	 * head's confident verdict, the country the decoded tree resolves containment for.
	 * A parse with neither takes no pair bias.
	 * Absent, the index applies to every parse.
	 */
	pairIndexOwnCountry?: PairIndexOwnCountry

	/**
	 * Returns the gazetteer FST shipped for a country, or `null` when none ships.
	 *
	 * When set, a parse whose locale head confidently reads a country with an FST
	 * takes that country's FST in place of `fst`.
	 * A parse whose head reads no country confidently, or reads one without an FST, keeps `fst`.
	 * Absent, every parse takes `fst`.
	 */
	fstForCountry?: CountryFSTLookup

	/**
	 * The placetype census for this parse.
	 *
	 * The default `"inherit"` uses the config's.
	 * This changes only what `traceParse` records.
	 */
	placetypeCensus?: PlacetypeCensusSelection
}

/**
 * Schema for {@link AddressSystemConventions}.
 */
export const AddressSystemConventionsSchema = z.union([
	z.enum(["off", "auto"]),
	z.enum(SYSTEM_CODES as [SystemCode, ...SystemCode[]]),
])

/**
 * Reads an address-system conventions mode from a command-line or card string.
 *
 * @throws When the value isn't `"off"`, `"auto"` or a known system code.
 */
export function parseAddressSystemConventions(value: string): AddressSystemConventions {
	const result = AddressSystemConventionsSchema.safeParse(value)

	if (!result.success) {
		throw new Error(
			`unknown address-system conventions mode "${value}": expected "off", "auto" or one of ${SYSTEM_CODES.join(", ")}`
		)
	}

	return result.data
}

/**
 * How a loader sets a behavior that the model card declares.
 *
 * - `"declared"` (the default) follows the card, and a card that doesn't declare the behavior leaves it off.
 * - `"on"` and `"off"` replace the card's declaration, a deliberate departure from how the model trained.
 */
export const ModelCardToggleSchema = z.enum(["declared", "on", "off"])

export type ModelCardToggle = z.infer<typeof ModelCardToggleSchema>

/**
 * How a loader sets the address-system conventions: `"declared"` (the default) follows
 * the card, and any {@link AddressSystemConventions} mode replaces it.
 */
export const ConventionsSettingSchema = z.union([z.literal("declared"), AddressSystemConventionsSchema])

export type ConventionsSetting = z.infer<typeof ConventionsSettingSchema>

/**
 * The model-card `requires` fields that the loaders resolve through this module.
 */
export interface DeclaredModelBehavior {
	suppress_gazetteer_near_postcode?: boolean
	input_mode_suppression?: boolean
	bridge?: { required: boolean }
	conventions?: { required: boolean; mode?: string }
	anchor?: { span_mode?: AnchorSpanMode }
	query_shape?: QueryShapeGeneration
}

/**
 * The `format` block of a `model-card.json`.
 */
export interface ModelCardFormat {
	dynamicSequenceLength: boolean
}

/**
 * The `decoder.mode` values a `model-card.json` may declare.
 */
export type ModelCardDecoderMode = "semi-crf" | "viterbi"

/**
 * The `decoder` block of a `model-card.json`.
 */
export interface ModelCardDecoder {
	mode: ModelCardDecoderMode
}

/**
 * Parses a model card's optional `format` block (`format.dynamic_sequence_length`).
 *
 * @throws When the field is present but malformed.
 */
export function parseModelCardFormat(value: unknown, source: string): ModelCardFormat | null {
	if (value == null) return null

	if (typeof value !== "object" || Array.isArray(value)) {
		throw new TypeError(`model-card.json at ${source} has a malformed \`format\` field — expected an object.`)
	}

	const obj = value as Record<string, unknown>
	const dynamic = obj.dynamic_sequence_length

	if (dynamic != null && typeof dynamic !== "boolean") {
		throw new TypeError(
			`model-card.json at ${source} has a malformed \`format.dynamic_sequence_length\` — expected a boolean.`
		)
	}

	return { dynamicSequenceLength: dynamic === true }
}

/**
 * Parses a model card's optional `decoder` block (`decoder.mode`).
 *
 * @throws When the field is present but malformed.
 */
export function parseModelCardDecoder(value: unknown, source: string): ModelCardDecoder | null {
	if (value == null) return null

	if (typeof value !== "object" || Array.isArray(value)) {
		throw new TypeError(`model-card.json at ${source} has a malformed \`decoder\` field — expected an object.`)
	}

	const mode = (value as Record<string, unknown>).mode

	if (mode == null) return null

	if (mode !== "semi-crf" && mode !== "viterbi") {
		throw new Error(`model-card.json at ${source} has a malformed \`decoder.mode\` — expected "semi-crf" or "viterbi".`)
	}

	return { mode }
}

/**
 * A resolved on/off behavior of a classifier.
 */
export const ToggleSchema = z.enum(["on", "off"])

export type Toggle = z.infer<typeof ToggleSchema>

/**
 * The value of a classifier {@link Toggle} its config leaves unset.
 */
export const DEFAULT_TOGGLE: Toggle = "off"

/**
 * A per-parse override: `"inherit"` (the default) uses the config's value.
 */
export type ToggleSelection = "inherit" | Toggle

function toggleFor(setting: ModelCardToggle, declared: boolean | undefined): Toggle {
	if (setting !== "declared") return setting

	return declared ? "on" : "off"
}

/**
 * Whether a loader zeroes the gazetteer channel next to postcode-anchor hits.
 *
 * Inference must match training, so the model card's `requires.suppress_gazetteer_near_postcode` decides.
 * A model whose card doesn't declare it was trained without the choreography, so it is off.
 */
function gazetteerSuppressionFor(setting: ModelCardToggle, declared: DeclaredModelBehavior | null | undefined): Toggle {
	return toggleFor(setting, declared?.suppress_gazetteer_near_postcode)
}

/**
 * Whether a loader merges same-tag spans split by short punctuation.
 *
 * The model card's `requires.bridge` decides, and a card that doesn't declare it leaves bridging off.
 */
function punctuationBridgingFor(setting: ModelCardToggle, declared: DeclaredModelBehavior | null | undefined): Toggle {
	return toggleFor(setting, declared?.bridge?.required)
}

/**
 * The address-system conventions mode a loader configures.
 *
 * A card that requires conventions supplies its `mode`, defaulting to `"auto"`.
 * A card that doesn't require them leaves conventions `"off"`.
 *
 * @throws When the card declares a mode that's not a known conventions mode.
 */
function addressSystemConventionsFor(
	setting: ConventionsSetting,
	declared: DeclaredModelBehavior | null | undefined
): AddressSystemConventions {
	if (setting !== "declared") return setting

	const conventions = declared?.conventions

	if (!conventions?.required) return "off"

	return parseAddressSystemConventions(conventions.mode ?? "auto")
}

/**
 * The loader settings that may replace a behavior the model card declares.
 *
 * Each defaults to `"declared"`, which follows the card.
 */
export interface DeclaredBehaviorSettings {
	suppressGazetteerNearPostcode?: ModelCardToggle
	bridgePunctuationGaps?: ModelCardToggle
	addressSystemConventions?: ConventionsSetting
}

/**
 * The classifier config fields that a model card's `requires` block decides.
 */
export type DeclaredClassifierConfig = Pick<
	NeuralAddressClassifierConfig,
	| "suppressGazetteerNearPostcode"
	| "inputModeSuppression"
	| "bridgePunctuationGaps"
	| "addressSystemConventions"
	| "postcodeAnchorSpanMode"
	| "queryShapeGeneration"
>

/**
 * Returns the classifier config fields that a model card's `requires` block decides.
 *
 * Every loader (Node, scorer, browser) spreads this result into its classifier config,
 * so a card field read here reaches all three.
 *
 * @throws When the card declares a mode that's not a known conventions mode.
 */
export function declaredClassifierConfig(
	declared: DeclaredModelBehavior | null | undefined,
	settings: DeclaredBehaviorSettings = {}
): DeclaredClassifierConfig {
	const spanMode = declared?.anchor?.span_mode
	const queryShape = declared?.query_shape

	return {
		suppressGazetteerNearPostcode: gazetteerSuppressionFor(
			settings.suppressGazetteerNearPostcode ?? "declared",
			declared
		),
		...(typeof declared?.input_mode_suppression === "boolean"
			? { inputModeSuppression: declared.input_mode_suppression }
			: {}),
		bridgePunctuationGaps: punctuationBridgingFor(settings.bridgePunctuationGaps ?? "declared", declared),
		addressSystemConventions: addressSystemConventionsFor(settings.addressSystemConventions ?? "declared", declared),
		...(spanMode ? { postcodeAnchorSpanMode: spanMode } : {}),
		...(queryShape ? { queryShapeGeneration: queryShape } : {}),
	}
}
