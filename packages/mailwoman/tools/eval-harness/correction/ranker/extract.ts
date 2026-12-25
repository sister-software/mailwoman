// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared ranker work-item extraction helper used by the worker thread and unit tests.
 *
 * Passes `run.resolvedTree` into {@link runLearnedCorrectionRouting}.
 * Passes `run.resolvedTree` into {@link extractCandidateListExample}.
 */

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"

import {
	runLearnedCorrectionRouting,
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import type { WOFAliasVerificationIndex } from "#tools/eval-harness/correction/ranker/alias-index"
import { type CandidateListExample, extractCandidateListExample } from "#tools/eval-harness/correction/ranker/features"
import type { CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

/**
 * One case dispatched to a ranker extraction worker.
 */
export interface RankerExtractWorkItem {
	evalCase: CorrectionEvalCase
	truth: HeadroomCaseTruth
	aliasVerificationIndex?: WOFAliasVerificationIndex | null
}

/**
 * Minimal geocode run shape returned by a warm session for offline ranker extraction.
 */
export interface RankerExtractGeocodeRun {
	readonly result: GeocodeResult
	readonly tree: AddressTree
	readonly resolvedTree: AddressTree
}

/**
 * Minimal geocode session interface consumed by {@link extractRankerWorkItem}.
 */
export interface RankerExtractSession {
	geocode(
		input: string,
		options?: {
			includeStandardized?: boolean
			excludeOSMSources?: boolean
			allowOSMStandardization?: boolean
			learnedRanker?: boolean
			neuralSpanRetrieval?: boolean
			corruptionHeadRouting?: boolean
			onViterbiDecodeState?: (state: CachedViterbiDecodeState) => void
			defaultCountry?: string
		}
	): Promise<RankerExtractGeocodeRun>
}

/**
 * Options controlling optional neural span retrieval during offline candidate extraction.
 */
export interface ExtractRankerWorkItemOptions {
	readonly useNeuralSpanRetrieval: boolean
	readonly spanEmbedRetriever?: LearnedSpanRetriever | null
	readonly retrievalTopK?: number | null
}

/**
 * Runs one warm-session geocode pass and extracts a zero-ODbL {@link CandidateListExample}
 * from `run.resolvedTree` rather than the unresolved parse tree `run.tree`.
 */
export async function extractRankerWorkItem(
	session: RankerExtractSession,
	work: RankerExtractWorkItem,
	options: ExtractRankerWorkItemOptions
): Promise<CandidateListExample> {
	let cachedViterbiDecodeState: CachedViterbiDecodeState | null = null

	const run = await session.geocode(work.evalCase.input, {
		includeStandardized: false,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: false,
		neuralSpanRetrieval: false,
		corruptionHeadRouting: false,
		onViterbiDecodeState: (state) => {
			cachedViterbiDecodeState = state
		},
		...(work.truth.defaultCountry ? { defaultCountry: work.truth.defaultCountry } : {}),
	})

	let retrievedCandidates: readonly LearnedSpanRetrievalCandidate[] = []

	if (options.useNeuralSpanRetrieval && options.spanEmbedRetriever != null) {
		const routed = await runLearnedCorrectionRouting(run.result, run.resolvedTree, {
			learnedRanker: false,
			neuralSpanRetrieval: true,
			corruptionHeadRouting: false,
			excludeOSMSources: true,
			spanEmbedRetriever: options.spanEmbedRetriever,
			...(options.retrievalTopK != null ? { topK: options.retrievalTopK } : {}),
		})

		retrievedCandidates = routed.retrievedCandidates
	}

	// Share resolved tree population, match-flag, and disputed-coordinate signals with live serving.
	return extractCandidateListExample(work.evalCase, run.result, work.truth, retrievedCandidates, {
		tree: run.resolvedTree,
		cachedViterbiDecodeState,
		aliasVerificationIndex: work.aliasVerificationIndex ?? null,
		excludeOSMSources: true,
	})
}
