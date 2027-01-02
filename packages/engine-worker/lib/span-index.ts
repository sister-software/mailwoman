// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy span-index RPC retriever for `mailwoman-engine`.
 *
 * Adapts `env.GAZETTEER.searchSpanIndexByText` (and legacy vector `searchSpanIndex`) to
 * {@link LearnedSpanRetriever} so `finalizeLearned` runs `span-embed-v1.mwn1` and per-country
 * `RBQ1` + `RBM1` search inside `mailwoman-gazetteer` only on non-exact fallback misses.
 *
 * Deterministic exact matches execute zero embedder and zero RPC calls.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { isODbLPlaceID, isODbLSyntheticPlaceID } from "@mailwoman/core/resolver"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type {
	SpanIndexSearchHit,
	SpanIndexSearchQuery,
	SpanIndexTextSearchQuery,
} from "@mailwoman/gazetteer-worker/span-index"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import {
	type LearnedSpanRetrievalCandidate,
	type LearnedSpanRetriever,
	violatesHardComponentInvariants,
} from "mailwoman/geocode/correction/learned-routing"
import { buildQuerySpanForRetrieval } from "mailwoman/geocode/correction/learned-routing/ranker-input"
import { resolvedCountryOf } from "mailwoman/geocode/tree-reads"

const COUNTRY_CODE_RE = /^[A-Z]{2}$/u
const EMPTY_QUERY_VECTOR = new Float32Array(0)

/**
 * Per-country span-index RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineSpanIndexLookup {
	search?(query: SpanIndexSearchQuery): Promise<SpanIndexSearchHit[]>
	searchByText?(query: SpanIndexTextSearchQuery): Promise<SpanIndexSearchHit[]>
}

/**
 * Options for {@link createWorkerSpanRetriever}.
 */
export interface WorkerSpanRetrieverOptions {
	readonly result: GeocodeResult
	readonly resolved: AddressTree
	readonly spanIndexLookup: EngineSpanIndexLookup
	readonly embedSpan?: (text: string) => Promise<Float32Array>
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

function reportAdmissibleHits(options: WorkerSpanRetrieverOptions, hits: readonly SpanIndexSearchHit[]): void {
	if (!options.onSpanRetrievalHits) return

	const querySubject = {
		houseNumber: options.result.house_number ?? options.result.components.house_number ?? null,
		unit: options.result.unit ?? options.result.components.unit ?? null,
		street: options.result.street ?? options.result.components.street ?? null,
	}

	const admissible = hits.filter((hit) => {
		if (options.excludeOSMSources === true && (isODbLPlaceID(hit.fullID) || isODbLSyntheticPlaceID(hit.recordID))) {
			return false
		}

		return !violatesHardComponentInvariants(querySubject, { street: hit.name }).violated
	})

	options.onSpanRetrievalHits(admissible)
}

/**
 * Builds a {@link LearnedSpanRetriever} over `mailwoman-gazetteer` span-index RPCs.
 *
 * Returns `null` when ISO country scope, query span, or RPC surface is absent.
 * A `null` return skips retrieval before learned routing allocates work.
 */
export function createWorkerSpanRetriever(options: WorkerSpanRetrieverOptions): LearnedSpanRetriever | null {
	const useRemoteEmbed = options.embedSpan == null && options.spanIndexLookup.searchByText != null
	const useLocalEmbed = options.embedSpan != null && options.spanIndexLookup.search != null

	if (!useRemoteEmbed && !useLocalEmbed) {
		return null
	}

	const rawCountry = options.result.countryCode ?? options.defaultCountry ?? resolvedCountryOf(options.resolved)
	const country = rawCountry?.trim().toUpperCase() ?? ""

	if (!COUNTRY_CODE_RE.test(country)) {
		return null
	}

	const initialSpanText = buildQuerySpanForRetrieval(options.result)

	if (!initialSpanText) {
		return null
	}

	if (useRemoteEmbed) {
		let pendingSpanText = initialSpanText
		const searchByText = options.spanIndexLookup.searchByText!

		return {
			embedSpan: async (text) => {
				pendingSpanText = text

				return EMPTY_QUERY_VECTOR
			},
			searchScope: async (_scopeKey, _queryVector, topK) => {
				const hits = await searchByText({
					country,
					spanText: pendingSpanText,
					topK,
					budget: { maxRangeFetches: options.budget.remainingRangeFetches() },
				})

				reportAdmissibleHits(options, hits)

				return hits.map(spanHitToRetrievalCandidate)
			},
			loadScopeBlob: async () => null,
		}
	}

	const embedSpan = options.embedSpan!
	const search = options.spanIndexLookup.search!

	return {
		embedSpan: (text) => embedSpan(text),
		searchScope: async (_scopeKey, queryVector, topK) => {
			const hits = await search({
				country,
				queryVector,
				topK,
				budget: { maxRangeFetches: options.budget.remainingRangeFetches() },
			})

			reportAdmissibleHits(options, hits)

			return hits.map(spanHitToRetrievalCandidate)
		},
		loadScopeBlob: async () => null,
	}
}
