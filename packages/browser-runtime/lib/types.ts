// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The structural interfaces the browser runtime composes over: each `…Like` mirrors
 *   a package type by shape so a host bundle can name the classifier, the FST matcher
 *   and the parse trace while those packages stay dynamic imports on the load path.
 */

import type { LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import type { ChannelPins, QueryShapeLite } from "@mailwoman/core/pipeline"
import type { SoftFeatureChannel } from "@mailwoman/neural/channels/soft-features"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import type { RankerHints } from "@mailwoman/neural/decode/trace"
import type { CaseShape, TokenizedPiece, UnitBoundary } from "@mailwoman/neural/input/byte-units"

export interface FSTMatcherLike {
	walk(tokens: string[]): { stateID: number; accepted: boolean; depth: number } | null
	walkFrom(
		prev: { stateID: number; accepted: boolean; depth: number },
		token: string
	): { stateID: number; accepted: boolean; depth: number } | null
	accepting(stateID: number): Array<{
		wofID: number
		placetype: string
		/**
		 * The population-anchored likelihood the decoder bias reads.
		 */
		referential: number
		/**
		 * Wikipedia importance, present only when the artifact is v5+ and the place has an article.
		 *
		 * It is displayed but never ranked on.
		 * `undefined` is absence rather than 0.
		 */
		encyclopedic?: number
	}>
	readonly stateCount: number
	readonly placeCount: number
}

export interface MailwomanClassifierLike {
	parse: (
		text: string,
		opts?: {
			queryShape?: QueryShapeLite
			fst?: FSTMatcherLike
			onViterbiDecodeState?: (state: CachedViterbiDecodeState) => void
		}
	) => Promise<unknown>
	/**
	 * Optional decode-path introspection.
	 *
	 * Bundles built before the `traceParse` hook lack it, so feature-detect before calling.
	 */
	traceParse?: (text: string, opts?: { addressSystemConventions?: "auto" }) => Promise<ParseTraceLike>
}

export interface TraceTokenLike {
	piece: string
	start: number
	end: number
	label: string
	confidence: number
	leftBoundary?: UnitBoundary
	rightBoundary?: UnitBoundary
	caseShape?: CaseShape
}

export interface TraceRepairLike {
	pass: string
	before: string[]
	after: string[]
}

/**
 * Structural mirror of `@mailwoman/neural`'s `NeuralParseTrace`.
 */
export interface ParseTraceLike {
	/**
	 * Post-parse ranker hints emitted by v14 models, when present.
	 */
	rankerHints?: RankerHints | null
	text: string
	caseNormalized: boolean
	pieces: TokenizedPiece[]
	anchor: SoftFeatureChannel | null
	gazetteer: SoftFeatureChannel | null
	/**
	 * The country, street-type and locality-surface channels as fed.
	 *
	 * A bundle built before the trace recorded them leaves them out, so a reader feature-detects.
	 */
	country?: SoftFeatureChannel | null
	streetType?: SoftFeatureChannel | null
	localitySurface?: SoftFeatureChannel | null
	/**
	 * The channel pins the caller set for this parse, empty when every channel was fed as built.
	 */
	channelPins?: ChannelPins
	/**
	 * The semi-Markov head's per-span type scores, indexed as `spanScores[token][length - 1][type]`,
	 * or null when the model exports none.
	 */
	spanScores?: number[][][] | null
	logits: number[][]
	localeLogits: number[] | null
	/**
	 * The locale-head axis, a country code per `localeLogits` index.
	 * Never hardcode the order.
	 */
	localeCountries: string[] | null
	detectedSystem: string | null
	systemSource: "off" | "auto" | "pinned"
	priors: Array<{ kind: string; applied: boolean }>
	emissions: number[][]
	labels: string[]
	path: number[]
	/**
	 * Per piece, the decoded label's lead in `emissions` over the best other label of the row.
	 *
	 * A small or negative margin marks a decision one perturbation away from flipping.
	 * A bundle built before the trace recorded margins leaves the field out.
	 */
	margins?: number[]
	decode: "viterbi" | "argmax" | "semi-crf"
	repairs: TraceRepairLike[]
	tokens: TraceTokenLike[]
}

/**
 * How a release loader reports progress to its host while assets arrive;
 * `@mailwoman/react`'s `AssetsLoadContext` satisfies it structurally.
 */
export interface AssetLoadProgress {
	/**
	 * Aborts when this load is superseded or the host goes away.
	 * The loader stops handing back a lookup once it fires.
	 */
	signal: AbortSignal
	setProgress: (progress: string) => void
	setStepLabels: (labels: string[]) => void
	setStepIndex: (index: number) => void
	setBackend: (backend: string) => void
	/**
	 * Bytes received over bytes expected for the artifact downloading now, in [0, 1].
	 *
	 * It is `null` when none is in flight.
	 * It is optional so a host that predates it still satisfies this interface.
	 *
	 * The step index cannot report the model because the runtime fetches it before entering the first step.
	 */
	setByteFraction?: (fraction: number | null) => void
	/**
	 * Receives the load ledger after each change: one entry per artifact,
	 * with its bytes, source, state and error.
	 *
	 * It is optional so a host that predates it still satisfies this interface.
	 */
	setLedger?: (snapshot: LoadLedgerSnapshot) => void
}
