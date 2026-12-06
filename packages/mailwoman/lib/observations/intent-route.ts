// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opt-in query-intent route bridging `@mailwoman/recognizer/intent` with
 *   `@mailwoman/poi-taxonomy` and the opt-in semantic observation route.
 *
 *   The default parse and geocode pipeline skips this route.
 *   Callers and evaluation harnesses opt in explicitly by constructing it
 *   through {@link createQueryIntentRoute}.
 */

import {
	type IntentActivityLookup,
	type IntentCategoryLookup,
	type IntentCategoryMatch,
	type QueryIntentResult,
	recognizeQueryIntent,
} from "@mailwoman/recognizer/intent"

import type { SemanticObservationRoute, SemanticRouteIdentity } from "#observations/semantic-route"
import { poiTaxonomyLookup } from "#poi/intent"

/**
 * Options for {@link createQueryIntentRoute}.
 *
 * @public
 */
export interface QueryIntentRouteOptions {
	/**
	 * Enables `@mailwoman/poi-taxonomy` category and brand matching on recognized subjects.
	 * Defaults to `true`.
	 */
	readonly includeTaxonomy?: boolean
	/**
	 * Optional semantic observation route supplying activity-to-category resolution.
	 *
	 * Omitted by default so activity lexicon routing remains strictly opt-in.
	 */
	readonly semanticRoute?: SemanticObservationRoute | null
}

/**
 * Opt-in recognizer route that classifies spatial conjunctions, venue qualifiers,
 * activity queries, and feasibility queries without changing default geocoder routing.
 *
 * @public
 */
export interface QueryIntentRoute {
	readonly recognize: (text: string, locale?: string) => QueryIntentResult
	readonly semanticRouteIdentity: SemanticRouteIdentity | null
}

function buildTaxonomyCategoryLookup(): IntentCategoryLookup {
	return (phrase, locale) =>
		poiTaxonomyLookup(phrase, locale).map((hit): IntentCategoryMatch => ({
			categoryID: hit.categoryID,
			matchedPhrase: hit.matchedPhrase,
			kind: hit.kind,
			confidence: hit.confidence,
		}))
}

function buildSemanticActivityLookup(route: SemanticObservationRoute): IntentActivityLookup {
	return (phrase, locale) => {
		const hits = route.lookup(phrase, locale)

		if (!hits.length) return []

		const first = hits[0]!

		return [
			{
				activityID: first.matchedPhrase,
				matchedPhrase: first.matchedPhrase,
				categoryIDs: [...new Set(hits.map((hit) => hit.categoryID))],
				confidence: first.confidence,
			},
		]
	}
}

/**
 * Builds an opt-in query-intent route backed by `@mailwoman/recognizer/intent`,
 * optional POI taxonomy lookup, and an optional {@link SemanticObservationRoute}.
 *
 * @public
 */
export function createQueryIntentRoute(options: QueryIntentRouteOptions = {}): QueryIntentRoute {
	const includeTaxonomy = options.includeTaxonomy ?? true
	const categoryLookup = includeTaxonomy ? buildTaxonomyCategoryLookup() : undefined
	const activityLookup = options.semanticRoute ? buildSemanticActivityLookup(options.semanticRoute) : undefined

	return {
		recognize: (text, locale) =>
			recognizeQueryIntent(text, {
				...(locale ? { locale } : {}),
				...(categoryLookup ? { categoryLookup } : {}),
				...(activityLookup ? { activityLookup } : {}),
			}),
		semanticRouteIdentity: options.semanticRoute ? options.semanticRoute.identity : null,
	}
}
