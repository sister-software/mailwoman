// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The parse trace: the priors, the decode output and the repairs that one parse records.
 */

import type { SystemCode } from "@mailwoman/codex"
import type { DecoderToken } from "@mailwoman/core/decoder"
import type { ChannelPins, InputMode } from "@mailwoman/core/pipeline"
import type { OutcomeProbability } from "@mailwoman/sdk/wire/geocode"

import type { SoftFeatureChannel } from "#channels/soft-features"
import type { CachedViterbiDecodeState } from "#decode/constrained"
import type { DecodeExplanation } from "#decode/explanation"
import type { TokenizedPiece } from "#input/byte-units"
import type { PlacetypeCensusObservation } from "#placetype/pair-prior"

/**
 * Every prior kind the decode path records, in the order it records them; `"placetypeCensus"`
 * only observes and adds no emission bias, so its record always has `applied: false`.
 */
export const TRACE_PRIOR_KINDS = [
	"queryShape",
	"fst",
	"anchorRegion",
	"streetMorphology",
	"spanProposer",
	"venueHead",
	"placetypePair",
	"placetypeCensus",
	"conventionsMask",
] as const

/**
 * One prior kind from {@linkcode TRACE_PRIOR_KINDS}.
 */
export type TracePriorKind = (typeof TRACE_PRIOR_KINDS)[number]

/**
 * One prior's effect on a decode.
 * The trace has one record for every kind.
 */
export interface TracePrior {
	kind: TracePriorKind

	/**
	 * Whether this prior changed any emission.
	 * A configured prior that found no match reports `false`.
	 */
	applied: boolean

	/**
	 * The probe path that produced the `placetypePair` bias — comma-delimited segments, the adjacent
	 * pair in comma-free text, or the opt-in sliding window — null unless the record applied.
	 */
	probePath: "segment" | "anchored" | "window" | null

	/**
	 * The census entry for each parent name the pair probe looked up, non-null on the
	 * `placetypeCensus` record only when a census is loaded.
	 */
	census: PlacetypeCensusObservation[] | null

	/**
	 * The number of distinct parent names probed against the census, the denominator for
	 * {@link TracePrior.census}; an empty `census` with a positive count means the census held none of them.
	 */
	censusProbedParents: number | null
}

/**
 * The post-decode repair passes, in application order.
 */
export type TraceRepairPass =
	| "wordConsistency"
	| "postcodeRepair"
	| "unitRepair"
	| "jpMunicipality"
	| "krSubregion"
	| "spanBridge"

/**
 * One repair pass that changed labels, with per-piece label arrays index-aligned
 * with `pieces`; passes that changed no label are omitted.
 */
export interface TraceRepair {
	pass: TraceRepairPass
	before: string[]
	after: string[]
}

/**
 * What one decode of the classifier returns to the parse method that ran it.
 */
export interface DecodeOutput {
	tokens: DecoderToken[]
	logits: number[][]
	pieces: TokenizedPiece[]

	localeCountry: { country: string; confidence: number } | null
	/**
	 * The outcome head's distribution, or `null` when the graph has no head.
	 */
	outcomeDistribution: readonly OutcomeProbability[] | null
	/**
	 * Post-parse ranker hints emitted by v14 models: orthogonal continuous physical-morphology
	 * profile (`environmentProfile`), calibrated `rankConfidence`, and `ambiguityEntropy`.
	 *
	 * Hints never mutate parsed spans or hard-exclude candidates.
	 */
	rankerHints?: RankerHints | null
	/**
	 * Lightweight read-only Viterbi objective snapshot captured when requested by `onViterbiDecodeState`.
	 */
	viterbiDecodeState?: CachedViterbiDecodeState
	/**
	 * True when the input exceeded the model's `maxLength` or a token's UTF-8 bytes exceeded `byteWindow`.
	 */
	truncated?: boolean
	/**
	 * The intermediates that a trace needs, present only when the decode ran with `trace` set.
	 */
	trace?: {
		anchor: SoftFeatureChannel | null
		gazetteer: SoftFeatureChannel | null
		country: SoftFeatureChannel | null
		streetType: SoftFeatureChannel | null
		localitySurface: SoftFeatureChannel | null
		inputMode: InputMode
		channelPins: ChannelPins
		localeLogits: number[] | null
		spanScores: number[][][] | null
		environmentPreds?: number[] | null
		detectedSystem: SystemCode | null
		systemSource: "off" | "auto" | "pinned"
		priors: TracePrior[]
		emissions: number[][]
		path: number[]
		margins: number[]
		explanation: DecodeExplanation | null
		repairs: TraceRepair[]
		cardinalityFilter: { rank: number; fellBack: boolean } | null
	}
}

/**
 * Post-parse ranker hints emitted by v14 models beside `outcomeDistribution` and `interpretations`.
 *
 * `environmentProfile` holds the 8 continuous within-country physical/morphology channels strictly
 * orthogonal to the 6-class `outcome_head` (`[settlement_density_q, built_up_q, urban_core_p,
 * suburban_p, rural_p, uninhabited_p, local_addr_density_q, log_pop_q]`).
 * Hints never mutate parsed spans or hard-exclude candidates.
 */
export interface RankerHints {
	readonly environmentProfile: readonly number[] | null
	/**
	 * Calibrated `[0, 1]` structural parse confidence derived from emission margins and outcome entropy.
	 */
	readonly rankConfidence: number
	/**
	 * Normalized `[0, 1]` ambiguity entropy across outcome readings and token margins.
	 */
	readonly ambiguityEntropy: number
}

/**
 * Minimum probability considered non-zero when summing Shannon entropy terms.
 */
const ENTROPY_PROBABILITY_EPSILON = 1e-12

/**
 * Computes post-parse {@link RankerHints} from margins, outcomes, and `environmentProfile`.
 */
export function computeRankerHints(
	margins: readonly number[],
	outcomeDistribution: readonly OutcomeProbability[] | null,
	environmentProfile: readonly number[] | null = null
): RankerHints {
	// Convert token top-1 vs top-2 logit margins to per-token certainty via sigmoid(margin).
	let marginCertainty = 1

	if (margins.length) {
		let sum = 0

		for (const m of margins) {
			sum += 1 / (1 + Math.exp(-m))
		}

		marginCertainty = sum / margins.length
	}

	// Compute normalized Shannon entropy over outcomeDistribution when available.
	let outcomeEntropy = 0

	if (outcomeDistribution && outcomeDistribution.length > 1) {
		let h = 0

		for (const item of outcomeDistribution) {
			if (item.probability > ENTROPY_PROBABILITY_EPSILON) {
				h -= item.probability * Math.log(item.probability)
			}
		}

		outcomeEntropy = Math.min(1, Math.max(0, h / Math.log(outcomeDistribution.length)))
	}

	const ambiguityEntropy = Math.min(1, Math.max(0, 0.5 * (1 - marginCertainty) + 0.5 * outcomeEntropy))
	const rankConfidence = Math.min(1, Math.max(0, 1 - ambiguityEntropy))

	return {
		environmentProfile,
		rankConfidence,
		ambiguityEntropy,
	}
}

/**
 * The full trace of one `traceParse` call, from tokenizer pieces through emissions, decoding and repairs.
 */
export interface NeuralParseTrace {
	/**
	 * Post-parse ranker hints attached when available.
	 */
	rankerHints?: RankerHints | null
	/**
	 * The text the model saw, after case normalization.
	 */
	text: string

	caseNormalized: boolean
	pieces: TokenizedPiece[]

	/**
	 * The country the parse's tree resolved containment for: the caller's locale hint,
	 * or the locale classifier's confident country, or null.
	 *
	 * `buildAddressTree(text, tokens, { country })` reproduces the parse's tree.
	 */
	containmentCountry: string | null

	/**
	 * The postcode-anchor channel as fed to the model, null when the channel was not fed.
	 */
	anchor: SoftFeatureChannel | null

	/**
	 * The gazetteer channel as fed to the model after suppression, null when the channel was not fed.
	 */
	gazetteer: SoftFeatureChannel | null

	/**
	 * The country-lexicon channel as fed to the model, null when the channel was not fed.
	 */
	country: SoftFeatureChannel | null

	/**
	 * The street-type evidence channel as fed to the model.
	 *
	 * It is null when no lexicon is configured, on the character path, and in `formatted`
	 * input mode, because that register withholds the channel.
	 */
	streetType: SoftFeatureChannel | null

	/**
	 * The locality-surface evidence channel as fed to the model.
	 *
	 * It is null when no lexicon is configured, on the character path,
	 * in `formatted` input mode, and when the street-type lexicon matched no piece,
	 * because the runtime builds this channel only in street context.
	 */
	localitySurface: SoftFeatureChannel | null

	/**
	 * The input register the decode ran under.
	 *
	 * The register decides whether the two evidence channels were fed.
	 */
	inputMode: InputMode

	/**
	 * The channel pins the caller set for this parse, empty when every channel was fed as built.
	 *
	 * A channel pinned `off` appears in its channel field as zeros, so a reader can
	 * tell a pinned silence from one the lexicons produced.
	 */
	channelPins: ChannelPins

	/**
	 * The raw model emissions before any prior, indexed as `logits[token][label]`.
	 */
	logits: number[][]

	/**
	 * The locale head's output, index-aligned with {@link NeuralParseTrace.localeCountries}.
	 *
	 * It is null for models without a locale head.
	 */
	localeLogits: number[] | null

	/**
	 * The semi-Markov head's per-span type scores, indexed as `spanScores[token][length - 1][type]`.
	 *
	 * It is null when the model exports none.
	 * The type order comes from the bundle's `semi-crf-transitions.json`.
	 */
	spanScores: number[][][] | null

	/**
	 * The country code for each {@link NeuralParseTrace.localeLogits} index.
	 *
	 * It is non-null if and only if `localeLogits` is non-null, so consumers never hardcode the order.
	 */
	localeCountries: string[] | null

	/**
	 * The address system whose conventions applied, or null when conventions were off
	 * or no system was detected.
	 */
	detectedSystem: SystemCode | null

	/**
	 * How {@link NeuralParseTrace.detectedSystem} was chosen: conventions off,
	 * locale-head detection, or a pinned system.
	 */
	systemSource: "off" | "auto" | "pinned"
	priors: TracePrior[]

	/**
	 * The matrix the decoder ran on, after priors and masks.
	 * It equals `logits` when no prior applied.
	 */
	emissions: number[][]

	/**
	 * The label vocabulary, index-aligned with the inner dimension of `logits` and `emissions`.
	 *
	 * That dimension may be narrower than this list when an earlier-stage model
	 * emits only a prefix of the labels.
	 */
	labels: string[]

	/**
	 * The decoder's label index per piece, captured before any repair pass.
	 *
	 * Repair changes appear in `repairs`, and the final labels are on `tokens`.
	 */
	path: number[]

	/**
	 * Per piece, the decoded label's lead in `emissions` over the best other label
	 * of the same row, index-aligned with `path`.
	 *
	 * A small or negative margin marks a decision one perturbation away from flipping,
	 * where a per-token softmax can still read as confident.
	 */
	margins: number[]
	decode: "viterbi" | "argmax" | "semi-crf"

	/**
	 * The decoded path explained by the objective the decoder summed: per span,
	 * the best reading that labels the span differently and the margin to it split by term,
	 * and per applied prior, what it added and which spans it changed.
	 *
	 * It explains `path`, before repairs, and is null for empty input.
	 */
	explanation: DecodeExplanation | null
	repairs: TraceRepair[]

	/**
	 * The cardinality filter's choice when the parse ran with `cardinalityFilter`:
	 * the rank of the path it took among the 20 best, and whether every path repeated
	 * a singleton tag so the best path was kept.
	 * Absent when the filter was off.
	 */
	cardinalityFilter?: { rank: number; fellBack: boolean }

	/**
	 * True when the encoder truncated input at `maxLength` or `byteWindow`.
	 */
	truncated?: boolean

	/**
	 * The final tokens, matching those `parse()` builds its tree from.
	 */
	tokens: DecoderToken[]
}

/**
 * Builds a trace record for a prior with no probe path or census observations.
 */
export function untracedPrior(kind: TracePriorKind, applied: boolean): TracePrior {
	return { kind, applied, probePath: null, census: null, censusProbedParents: null }
}
