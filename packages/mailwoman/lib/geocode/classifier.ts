// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The classifier interface the geocode cascade consumes and the two helpers
 *   every geocode entry runs first.
 *
 *   One helper selects the classifier that reads this input.
 *   A script-routed classifier handles the character-path family for a kanji or Hangul line.
 *
 *   The other helper normalizes the input, including the postal-mark decision
 *   that must follow the classifier's encoder.
 *   These helpers live together so the three geocode entries agree.
 */

import type { ModelArtifactIdentity } from "@mailwoman/core/geocode/shape-exposure"
import type { CaseNormalization, ClassifierOpts, InputMode } from "@mailwoman/core/pipeline"
import type { NeuralParseTrace } from "@mailwoman/neural"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { normalize } from "@mailwoman/normalize"
import type { QueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * The minimal classifier surface the cascade needs (a `NeuralAddressClassifier` satisfies it).
 */
export interface GeocodeClassifier {
	/**
	 * Which encoder feeds the model.
	 *
	 * Absent reads as `sentencepiece`.
	 * The character path keeps the postal mark 〒 the normalizer otherwise strips:
	 * the CJK model was trained with it and misreads the prefecture boundary without it.
	 */
	encoder?: "sentencepiece" | "char" | "byte-stem"
	/**
	 * Identity of the served model artifact, when known, used to verify compatibility
	 * with model-bound runtime diagnostics such as shape-exposure indexes.
	 */
	modelIdentity?: ModelArtifactIdentity | null
	/**
	 * The classifier this text will run on, when the implementation routes by script
	 * (`ScriptRoutedClassifier`): a kanji or Hangul line answers the character-path family.
	 * Its `encoder` determines the postal-mark normalization.
	 * Absent = this classifier reads every input.
	 */
	forInput?(text: string): Promise<GeocodeClassifier>
	parse(
		text: string,
		opts?: {
			postcodeRepair?: boolean
			caseNormalization?: CaseNormalization
			queryShape?: QueryShape
			inputMode?: InputMode
			enforceWordConsistency?: ClassifierOpts["enforceWordConsistency"]
			outcomeHint?: ClassifierOpts["outcomeHint"]
			runnerUpInterpretations?: ClassifierOpts["runnerUpInterpretations"]
			/**
			 * The gazetteer FST prior.
			 *
			 * The classifier reads this from `opts` only, with no config fallback, unlike `placetypePair`.
			 * A path that cannot express the field never constructs the prior at all.
			 * Absent leaves the decode unchanged from before this option.
			 */
			fst?: ClassifierOpts["fst"]
			fstStreetMorphology?: ClassifierOpts["fstStreetMorphology"]
			fstStreetMorphologyOpts?: ClassifierOpts["fstStreetMorphologyOpts"]
			fstStreetContextPositiveScale?: number
			anchorRegions?: ClassifierOpts["anchorRegions"]
			/**
			 * Venue-head lookups for the venue-head prior.
			 */
			venueHead?: ClassifierOpts["venueHead"]
			venueHeadOpts?: ClassifierOpts["venueHeadOpts"]
			/**
			 * Receives a function that builds the trace of the decode behind the returned tree.
			 *
			 * A classifier that can't trace never calls it, and the geocode then has no decode record.
			 */
			onTrace?: (buildTrace: () => NeuralParseTrace) => void
			/**
			 * Receives a lightweight read-only handle to the parse's cached Viterbi objective
			 * and unconstrained score for opt-in constrained candidate rescoring.
			 */
			onViterbiDecodeState?: (state: CachedViterbiDecodeState) => void
		}
	): Promise<AddressTree>
}

/**
 * The classifier that will read `input`: the routed one when the deps' classifier
 * routes by script, else itself.
 *
 * Every geocode entry resolves this first, so the postal-mark normalization
 * and the parse follow the same model.
 */
export async function classifierForInput(classifier: GeocodeClassifier, input: string): Promise<GeocodeClassifier> {
	return classifier.forInput ? classifier.forInput(input) : classifier
}

/**
 * Reports whether the classifier's encoder keeps the Japanese postal mark 〒.
 *
 * The character and byte-stem encoders were trained with 〒 and misread the prefecture boundary without it.
 * SentencePiece strips it because it becomes a byte-fallback out-of-vocabulary token.
 */
export function keepsPostalMark(classifier: Pick<GeocodeClassifier, "encoder"> | undefined): boolean {
	return classifier?.encoder === "char" || classifier?.encoder === "byte-stem"
}

/**
 * The normalizer call every parse pipeline and geocode entry shares, so they agree on
 * locale-unknown street abbreviation expansion and the postal mark.
 */
export function normalizeGeocodeInput(
	input: string,
	classifier: Pick<GeocodeClassifier, "encoder"> | undefined
): ReturnType<typeof normalize> {
	return normalize(input, {
		expandAbbreviations: true,
		locale: "und",
		postalMark: keepsPostalMark(classifier) ? "keep" : "strip",
	})
}

/**
 * Attaches optional trace and cached-Viterbi callbacks onto classifier parse options.
 */
export function attachClassifierDecodeCallbacks<T extends NonNullable<Parameters<GeocodeClassifier["parse"]>[1]>>(
	opts: T,
	callbacks: {
		readonly onTrace?: ((buildTrace: () => NeuralParseTrace) => void) | undefined
		readonly onViterbiDecodeState?: ((state: CachedViterbiDecodeState) => void) | undefined
	}
): T {
	if (!callbacks.onTrace && !callbacks.onViterbiDecodeState) return opts

	return {
		...opts,
		...(callbacks.onTrace ? { onTrace: callbacks.onTrace } : {}),
		...(callbacks.onViterbiDecodeState ? { onViterbiDecodeState: callbacks.onViterbiDecodeState } : {}),
	}
}
