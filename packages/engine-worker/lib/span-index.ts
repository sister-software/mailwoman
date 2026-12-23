// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy opt-in span-index RPC client for `mailwoman-engine`.
 *
 * Delegates per-country `RBQ1` + `RBM1` vector search to `env.GAZETTEER.searchSpanIndex`
 * only on non-exact fallback misses when `neuralSpanRetrieval: true` is explicitly opted in.
 * Default requests and deterministic exact matches execute zero embedder and zero RPC calls.
 */

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { isODbLPlaceID, isODbLSyntheticPlaceID } from "@mailwoman/core/resolver"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type { SpanIndexSearchHit, SpanIndexSearchQuery } from "@mailwoman/gazetteer-worker/span-index"
import {
	isExactDeterministicMatch,
	violatesHardComponentInvariants,
} from "mailwoman/geocode/correction/learned-routing"
import { buildQuerySpanForRetrieval } from "mailwoman/geocode/correction/learned-routing/ranker-input"
import { resolvedCountryOf } from "mailwoman/geocode/tree-reads"

const DEFAULT_WORKER_SPAN_TOP_K = 8
const COUNTRY_CODE_RE = /^[A-Z]{2}$/u

/**
 * Per-country span-index RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineSpanIndexLookup {
	search(query: SpanIndexSearchQuery): Promise<SpanIndexSearchHit[]>
}

/**
 * Options for {@link applyWorkerSpanIndexFallback}.
 */
export interface WorkerSpanFallbackOptions {
	readonly neuralSpanRetrieval: boolean
	readonly spanIndexLookup?: EngineSpanIndexLookup
	readonly embedSpan?: (text: string) => Promise<Float32Array>
	readonly topK?: number
	readonly defaultCountry?: string | null
	readonly excludeOSMSources?: boolean
	readonly budget: WorkBudgetTracker
	readonly onSpanRetrievalHits?: (hits: readonly SpanIndexSearchHit[]) => void
}

/**
 * Runs lazy span-index RPC retrieval against `mailwoman-gazetteer` on opt-in fallback misses.
 *
 * Returns `[]` with zero embedder and zero RPC calls when `neuralSpanRetrieval` is `false`.
 * Also returns `[]` on exact deterministic matches, missing country scope, or spent fallback budgets.
 */
export async function applyWorkerSpanIndexFallback(
	result: GeocodeResult,
	resolved: AddressTree,
	options: WorkerSpanFallbackOptions
): Promise<SpanIndexSearchHit[]> {
	if (!options.neuralSpanRetrieval || !options.spanIndexLookup || !options.embedSpan) {
		return []
	}

	// Deterministic exact matches short-circuit with zero embedding and zero gazetteer-worker RPC calls.
	if (isExactDeterministicMatch(result, resolved)) {
		return []
	}

	const rawCountry = result.countryCode ?? options.defaultCountry ?? resolvedCountryOf(resolved)
	const country = rawCountry?.trim().toUpperCase() ?? ""

	if (!COUNTRY_CODE_RE.test(country)) {
		return []
	}

	const spanText = buildQuerySpanForRetrieval(result)

	if (!spanText) {
		return []
	}

	if (!options.budget.allowFallbackPass()) {
		return []
	}

	const topK = options.topK ?? DEFAULT_WORKER_SPAN_TOP_K
	let hits: SpanIndexSearchHit[]

	try {
		const queryVector = await options.embedSpan(spanText)

		hits = await options.spanIndexLookup.search({
			country,
			queryVector,
			topK,
			budget: { maxRangeFetches: options.budget.remainingRangeFetches() },
		})
	} catch {
		// Transient embedder or gazetteer-worker RPC errors degrade to the deterministic result.
		return []
	}

	const querySubject = {
		houseNumber: result.house_number ?? result.components.house_number ?? null,
		unit: result.unit ?? result.components.unit ?? null,
		street: result.street ?? result.components.street ?? null,
	}

	const admissible: SpanIndexSearchHit[] = []

	for (const hit of hits) {
		if (options.excludeOSMSources === true && (isODbLPlaceID(hit.fullID) || isODbLSyntheticPlaceID(hit.recordID))) {
			continue
		}

		const invariant = violatesHardComponentInvariants(querySubject, { street: hit.name })

		if (invariant.violated) {
			continue
		}

		admissible.push(hit)
	}

	options.onSpanRetrievalHits?.(admissible)

	return admissible
}
