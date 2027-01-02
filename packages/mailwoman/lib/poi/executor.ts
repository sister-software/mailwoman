// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	POIIntent,
	POIQueryResult,
	POIResult,
	POISearchMetadata,
	POISearchScopeDescriptor,
} from "@mailwoman/core/pipeline"
import type { WOFAncestor } from "@mailwoman/core/resolver"
import { classifyNegativeOutcome, NegativeOutcomeKind } from "@mailwoman/evidence"
import type { POISearchHit, POISearchPage, POISearchQuery } from "@mailwoman/resolver-wof-sqlite/poi"

import { resolvePOISearchScope } from "#poi/scope"

/**
 * The `POILookup` methods the executor calls, implemented by test stubs
 * because the class's private fields prevent structural matching.
 */
export interface POIExecutorLookup {
	search(query: POISearchQuery): POISearchHit[]
	/**
	 * Paginated search returning total-count and truncation metadata alongside hits.
	 */
	searchDetailed?(query: POISearchQuery): POISearchPage
	/**
	 * Artifact release tag read from `layer_manifest` (for example `"2026-10-26"`), when present.
	 */
	readonly release?: string | null
	/**
	 * Layer manifest `source` identifier recorded on the answering POI database, when present.
	 */
	readonly source?: string | null
	/**
	 * Layer manifest SPDX or `LicenseRef-` expression recorded on the answering POI database.
	 */
	readonly license?: string | null
}

function uniformPOIField<T extends string>(values: ReadonlyArray<T | null | undefined>): T | null {
	if (!values.length) return null

	const first = values[0] ?? null

	if (first == null) return null

	return values.every((value) => (value ?? null) === first) ? first : null
}

/**
 * Merges one or more {@link POIExecutorLookup} instances, stamping per-hit `source`/`license`
 * from the owning lookup when absent and reporting uniform `release`/`source`/`license`.
 */
export function mergePOILookups(lookups: readonly POIExecutorLookup[]): POIExecutorLookup {
	return {
		search: (query) =>
			lookups.flatMap((lookup) =>
				lookup.search(query).map((hit) => ({
					...hit,
					source: hit.source ?? lookup.source ?? null,
					license: hit.license ?? lookup.license ?? null,
				}))
			),
		release: uniformPOIField(lookups.map((lookup) => lookup.release)),
		source: uniformPOIField(lookups.map((lookup) => lookup.source)),
		license: uniformPOIField(lookups.map((lookup) => lookup.license)),
	}
}

/**
 * Query and retrieval context passed to {@link POICompatibilityScorer} after `poi.db` retrieval.
 */
export interface POICompatibilityContext {
	readonly intent: POIIntent
	readonly scope: POISearchScopeDescriptor
	/**
	 * Zero-based position returned by `poi.db` before compatibility re-ordering.
	 */
	readonly retrievalRank: number
}

/**
 * Optional post-retrieval compatibility scorer for POI candidates.
 *
 * Higher finite numbers rank earlier while ties preserve `poi.db` retrieval order.
 * A return value of `null`, `undefined`, or a non-finite value scores as neutral `0`.
 * No retrieved candidate is ever excluded.
 */
export type POICompatibilityScorer = (
	candidate: POIResult,
	context: POICompatibilityContext
) => number | null | undefined

/**
 * Dependencies for {@link createPOIExecutor}.
 */
export interface POIExecutorOpts {
	/**
	 * The poi.db search, or `undefined` for the executor to return intents without searching.
	 */
	lookup: POIExecutorLookup | null

	/**
	 * Whether a category requires a locally built layer, injected so this module avoids the taxonomy lexicon.
	 */
	requiresBuildLocal: (categoryID: string) => boolean

	/**
	 * Maps a canonical category ID to the Overture leaf IDs stored in poi.db,
	 * re-tagging each hit with its canonical ID.
	 * The default maps each ID to itself.
	 */
	resolveOvertureCategories?: (categoryID: string) => string[]

	/**
	 * Looks up a result's WOF ancestry, deepest first.
	 *
	 * The lookup must be synchronous.
	 * A result's `ancestry` is `null` when it is missing or returns no entries.
	 */
	reverseGeocode?: (latitude: number, longitude: number) => ReadonlyArray<WOFAncestor> | null

	/**
	 * Optional post-retrieval compatibility scorer applied after `poi.db` returns hits.
	 *
	 * Keeps upstream activity-lexicon and geographic-model expansion unranked
	 * while allowing soft re-ordering by empirical affordance or physical compatibility.
	 */
	compatibilityScorer?: POICompatibilityScorer | null
}

/**
 * Builds the function that `createPOIIntentStage` calls to search for a matched POI subject,
 * abstaining with `requires_build_local_layer` for a build-local category with no lookup
 * or rows and `anchor_required` for a category or brand search with no center.
 */
export function createPOIExecutor(opts: POIExecutorOpts): (intent: POIIntent) => POIQueryResult {
	const { lookup, requiresBuildLocal, reverseGeocode, compatibilityScorer } = opts

	const resolveOvertureCategories = opts.resolveOvertureCategories ?? ((categoryID: string) => [categoryID])

	const toResult = (hit: POISearchHit): POIResult => decorateAncestry(toPOIResult(hit), reverseGeocode)

	return (intent: POIIntent): POIQueryResult => {
		const { subject } = intent

		const paging: Partial<POISearchQuery> = {
			limit: intent.limit,
			...(typeof intent.offset === "number" ? { offset: intent.offset } : {}),
			...(typeof intent.anchor?.radiusM === "number" ? { radiusM: intent.anchor.radiusM } : {}),
		}

		const runQuery = (
			query: POISearchQuery,
			scopeDescriptor: POISearchScopeDescriptor
		): { hits: POISearchHit[]; search?: POISearchMetadata } => {
			if (lookup?.searchDetailed) {
				const page = lookup.searchDetailed(query)

				return {
					hits: page.hits,
					search: {
						scope: page.scope,
						totalMatched: page.totalMatched,
						returned: page.hits.length,
						offset: page.offset,
						limit: page.limit,
						truncated: page.truncated,
						scopeDescriptor: { ...scopeDescriptor, mode: page.scope },
					},
				}
			}

			return { hits: lookup!.search(query) }
		}

		const buildLocalCategory = subject.kind === "category" && subject.categoryIDs.every(requiresBuildLocal)

		if (buildLocalCategory && !lookup) {
			return { type: "abstain", reason: "requires_build_local_layer", negativeOutcome: NegativeOutcomeKind.Refusal }
		}

		if (!lookup) {
			return { type: "intent", intent, results: null }
		}

		const resolvedScope = resolvePOISearchScope(intent)

		if (subject.kind === "name") {
			const { hits, search } = runQuery(
				{
					name: subject.text,
					center: resolvedScope.center,
					...paging,
				},
				resolvedScope
			)

			const negativeOutcome = !hits.length ? classifyNegativeOutcome({ hasSearchScope: true }) : undefined

			return {
				type: "intent",
				intent,
				results: orderPOIResultsByCompatibility(hits.map(toResult), intent, resolvedScope, compatibilityScorer),
				...(search ? { search } : {}),
				...(negativeOutcome ? { negativeOutcome } : {}),
			}
		}

		if (!resolvedScope.center) {
			return { type: "abstain", reason: "anchor_required", negativeOutcome: NegativeOutcomeKind.Refusal }
		}

		if (subject.kind === "brand") {
			const query: POISearchQuery = subject.wikidata
				? {
						brandWikidata: subject.wikidata,
						center: resolvedScope.center,
						...(resolvedScope.bbox ? { bbox: resolvedScope.bbox } : {}),
						...(resolvedScope.country ? { country: resolvedScope.country } : {}),
						...paging,
					}
				: { name: subject.name, center: resolvedScope.center, ...paging }

			const { hits, search } = runQuery(query, resolvedScope)
			const negativeOutcome = !hits.length ? classifyNegativeOutcome({ hasSearchScope: true }) : undefined

			return {
				type: "intent",
				intent,
				results: orderPOIResultsByCompatibility(hits.map(toResult), intent, resolvedScope, compatibilityScorer),
				...(search ? { search } : {}),
				...(negativeOutcome ? { negativeOutcome } : {}),
			}
		}

		const canonicalByLeaf = resolveCanonicalByLeaf(subject.categoryIDs, resolveOvertureCategories)

		const { hits, search } = runQuery(
			{
				categoryIDs: [...canonicalByLeaf.keys()],
				center: resolvedScope.center,
				...(resolvedScope.bbox ? { bbox: resolvedScope.bbox } : {}),
				...(resolvedScope.country ? { country: resolvedScope.country } : {}),
				...paging,
			},
			resolvedScope
		)

		if (buildLocalCategory && !hits.length) {
			return { type: "abstain", reason: "requires_build_local_layer", negativeOutcome: NegativeOutcomeKind.Refusal }
		}

		const negativeOutcome = !hits.length ? classifyNegativeOutcome({ hasSearchScope: true }) : undefined

		const mappedResults = hits.map((hit) => {
			const canonical = hit.categoryID ? canonicalByLeaf.get(hit.categoryID) : null

			return canonical ? { ...toResult(hit), categoryID: canonical } : toResult(hit)
		})

		return {
			type: "intent",
			intent,
			...(search ? { search } : {}),
			...(negativeOutcome ? { negativeOutcome } : {}),

			results: orderPOIResultsByCompatibility(mappedResults, intent, resolvedScope, compatibilityScorer),
		}
	}
}

function orderPOIResultsByCompatibility(
	results: POIResult[],
	intent: POIIntent,
	scope: POISearchScopeDescriptor,
	compatibilityScorer: POIExecutorOpts["compatibilityScorer"]
): POIResult[] {
	if (!compatibilityScorer || results.length <= 1) return results

	const scored = results.map((result, retrievalRank) => {
		const raw = compatibilityScorer(result, { intent, scope, retrievalRank })
		const score = typeof raw === "number" && Number.isFinite(raw) ? raw : 0

		return { result, retrievalRank, score }
	})

	const firstScore = scored[0]!.score

	if (scored.every((entry) => entry.score === firstScore)) {
		return results
	}

	return scored
		.toSorted((left, right) => right.score - left.score || left.retrievalRank - right.retrievalRank)
		.map((entry) => entry.result)
}

function resolveCanonicalByLeaf(
	categoryIDs: ReadonlyArray<string>,
	resolveOvertureCategories: (categoryID: string) => string[]
): Map<string, string> {
	const canonicalByLeaf = new Map<string, string>()

	for (const canonical of categoryIDs) {
		for (const leaf of resolveOvertureCategories(canonical)) {
			if (!canonicalByLeaf.has(leaf)) {
				canonicalByLeaf.set(leaf, canonical)
			}
		}
	}

	return canonicalByLeaf
}

function decorateAncestry(result: POIResult, reverseGeocode: POIExecutorOpts["reverseGeocode"]): POIResult {
	if (!reverseGeocode) return result
	const ancestry = reverseGeocode(result.latitude, result.longitude)

	return ancestry && ancestry.length ? { ...result, ancestry } : result
}

function toPOIResult(hit: POISearchHit): POIResult {
	return {
		name: hit.name,
		categoryID: hit.categoryID,
		brandWikidata: hit.brandWikidata,
		latitude: hit.latitude,
		longitude: hit.longitude,
		country: hit.country,
		confidence: hit.confidence,
		gersID: hit.gersID,
		ancestry: null,
		distanceM: hit.distanceM,
		...(typeof hit.street === "string" || hit.street === null ? { street: hit.street } : {}),
	}
}
