// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy opt-in span-index RPC retriever for `mailwoman-engine`.
 *
 * Adapts `env.GAZETTEER.searchSpanIndex` to {@link LearnedSpanRetriever} so `finalizeLearned` runs
 * per-country `RBQ1` + `RBM1` search in `mailwoman-gazetteer` only on opted-in fallback misses.
 * Default requests and deterministic exact matches execute zero embedder and zero RPC calls.
 */

import type { AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { isODbLPlaceID, isODbLSyntheticPlaceID } from "@mailwoman/core/resolver"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type { SpanIndexSearchHit, SpanIndexSearchQuery } from "@mailwoman/gazetteer-worker/span-index"
import {
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
	violatesHardComponentInvariants,
} from "mailwoman/geocode/correction/learned-routing"
import { buildQuerySpanForRetrieval } from "mailwoman/geocode/correction/learned-routing/ranker-input"
import { resolvedCountryOf } from "mailwoman/geocode/tree-reads"

const COUNTRY_CODE_RE = /^[A-Z]{2}$/u

/**
 * Per-country span-index RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineSpanIndexLookup {
	search(query: SpanIndexSearchQuery): Promise<SpanIndexSearchHit[]>
}

/**
 * Options for {@link createWorkerSpanRetriever}.
 */
export interface WorkerSpanRetrieverOptions {
	readonly result: GeocodeResult
	readonly resolved: AddressTree
	readonly spanIndexLookup: EngineSpanIndexLookup
	readonly embedSpan: (text: string) => Promise<Float32Array>
	readonly defaultCountry?: string | null
	readonly excludeOSMSources?: boolean
	readonly budget: WorkBudgetTracker
	readonly onSpanRetrievalHits?: (hits: readonly SpanIndexSearchHit[]) => void
}

function spanHitToRetrievalCandidate(hit: SpanIndexSearchHit): LearnedSpanRetrievalCandidate {
	return {
		recordID: hit.recordID,
		id: hit.fullID,
		name: hit.name,
		countryCode: hit.country,
		parentID: hit.parentID,
		placetype: hit.placetype,
		lat: hit.lat,
		lon: hit.lon,
		population: hit.population,
		source: hit.sourceLineage,
		embedCosine: hit.score,
	}
}

/**
 * Builds a {@link LearnedSpanRetriever} backed by `mailwoman-gazetteer`'s `searchSpanIndex` RPC
 * for one request, or `null` when the request lacks a valid ISO country scope or query span.
 *
 * A `null` return skips `embedSpan` and `searchSpanIndex` before learned routing allocates work.
 */
export function createWorkerSpanRetriever(options: WorkerSpanRetrieverOptions): LearnedSpanRetriever | null {
	const rawCountry = options.result.countryCode ?? options.defaultCountry ?? resolvedCountryOf(options.resolved)
	const country = rawCountry?.trim().toUpperCase() ?? ""

	if (!COUNTRY_CODE_RE.test(country)) {
		return null
	}

	const spanText = buildQuerySpanForRetrieval(options.result)

	if (!spanText) {
		return null
	}

	return {
		embedSpan: (text) => options.embedSpan(text),
		searchScope: async (_scopeKey, queryVector, topK) => {
			const hits = await options.spanIndexLookup.search({
				country,
				queryVector,
				topK,
				budget: { maxRangeFetches: options.budget.remainingRangeFetches() },
			})

			if (options.onSpanRetrievalHits) {
				const querySubject = {
					houseNumber: options.result.house_number ?? options.result.components.house_number ?? null,
					unit: options.result.unit ?? options.result.components.unit ?? null,
					street: options.result.street ?? options.result.components.street ?? null,
				}

				const admissible = hits.filter((hit) => {
					if (
						options.excludeOSMSources === true &&
						(isODbLPlaceID(hit.fullID) || isODbLSyntheticPlaceID(hit.recordID))
					) {
						return false
					}

					return !violatesHardComponentInvariants(querySubject, { street: hit.name }).violated
				})

				options.onSpanRetrievalHits(admissible)
			}

			return hits.map(spanHitToRetrievalCandidate)
		},
		loadScopeBlob: async () => null,
	}
}
