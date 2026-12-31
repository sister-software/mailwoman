// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Wire shapes and route paths shared between `packages/gazetteer-worker` (`places.mailwoman.post`)
 *   and browser clients (`packages/earth`) for cached place summaries and regional news highlights.
 */

/**
 * HTTP route path for Wikidata and Wikipedia place summaries on the gazetteer Worker.
 */
export const PLACE_SUMMARY_ROUTE = "/v1/place-summary"

/**
 * HTTP route path for world and regional news highlights on the gazetteer Worker.
 */
export const HIGHLIGHTS_ROUTE = "/v1/highlights"

export type HighlightsRegion = "world" | "europe" | "americas" | "asia" | "africa" | "middle-east" | "oceania"

export interface PlaceSummaryFacts {
	population: number | null
	areaKm2: number | null
	elevationM: number | null
	website: string | null
}

export interface PlaceSummaryResponse {
	qid: string | null
	title: string
	description: string | null
	extract: string | null
	thumbnailURL: string | null
	wikipediaURL: string | null
	facts: PlaceSummaryFacts
	attribution: string
	license: string
}

export interface NewsHighlight {
	title: string
	source: string
	url: string
	publishedAt: string | null
}

export interface HighlightsResponse {
	scope: "country" | "region" | "world"
	regionLabel: string
	items: NewsHighlight[]
	fetchedAt: string
}
