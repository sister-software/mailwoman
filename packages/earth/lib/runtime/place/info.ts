// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Memory-bounded client readers for place summaries (Wikipedia/Wikidata) and regional news highlights.
 *
 *   Responses are cached on disk by Earth's service worker (`mailwoman-place-summaries`)
 *   and at the edge by `places.mailwoman.post`.
 *   Main-thread memory holds only a tiny bounded LRU (16 summaries, 8 highlight lists)
 *   so long browsing sessions never accumulate heap.
 */

import {
	HIGHLIGHTS_ROUTE,
	type HighlightsRegion,
	type HighlightsResponse,
	PLACE_SUMMARY_ROUTE,
	type PlaceSummaryResponse,
} from "@mailwoman/resolver-wof-wasm/remote/place-info"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { setBoundedLRU } from "#runtime/bounded-lru"

const MAX_SUMMARY_MEMORY = 16
const MAX_HIGHLIGHTS_MEMORY = 8
const HIGHLIGHTS_TTL_MS = 15 * 60 * 1000
const HTTP_NO_CONTENT = 204
const HTTP_NOT_FOUND = 404

/**
 * Coarse bounding boxes mapping a viewport center to its regional public news feed.
 */
const REGION_BOUNDS: ReadonlyArray<{
	region: HighlightsRegion
	minLon: number
	maxLon: number
	minLat: number
	maxLat: number
}> = [
	{ region: "americas", minLon: -170, maxLon: -30, minLat: -90, maxLat: 90 },
	{ region: "europe", minLon: -25, maxLon: 45, minLat: 35, maxLat: 90 },
	{ region: "middle-east", minLon: 32, maxLon: 65, minLat: 12, maxLat: 36 },
	{ region: "africa", minLon: -20, maxLon: 52, minLat: -36, maxLat: 35 },
	{ region: "oceania", minLon: 110, maxLon: 180, minLat: -50, maxLat: -8 },
	{ region: "asia", minLon: 45, maxLon: 180, minLat: -8, maxLat: 90 },
]

const summaryMemory = new Map<string, PlaceSummaryResponse | null>()
const highlightsMemory = new Map<string, { value: HighlightsResponse; expiresAt: number }>()

/**
 * Maps a viewport center `[lon, lat]` to the closest regional news bucket.
 */
export function regionForCoordinates(lon: number, lat: number): HighlightsRegion {
	for (const box of REGION_BOUNDS) {
		if (latLonBoundsContain(box, lat, lon)) {
			return box.region
		}
	}

	return "world"
}

/**
 * Fetches a normalized place summary via `places.mailwoman.post/v1/place-summary`.
 *
 * Caches empty responses (`204` or `404`) so repeat views skip missing places.
 */
export async function fetchEarthPlaceSummary(
	placesAPIURL: URL,
	query: { qid?: string | null; title?: string | null },
	signal?: AbortSignal
): Promise<PlaceSummaryResponse | null> {
	const qid = query.qid?.trim() || null
	const title = query.title?.trim() || null

	if (!qid && !title) return null

	const key = qid ? `qid:${qid}` : `title:${title!.toLowerCase()}`

	if (summaryMemory.has(key)) return summaryMemory.get(key) ?? null

	const url = new URL(PLACE_SUMMARY_ROUTE, placesAPIURL)

	if (qid) {
		url.searchParams.set("qid", qid)
	}

	if (title) {
		url.searchParams.set("title", title)
	}

	try {
		const response = await fetch(url, { signal })

		if (response.status === HTTP_NO_CONTENT || response.status === HTTP_NOT_FOUND) {
			setBoundedLRU(summaryMemory, key, null, MAX_SUMMARY_MEMORY)

			return null
		}

		if (response.ok) {
			const summary = (await response.json()) as PlaceSummaryResponse

			setBoundedLRU(summaryMemory, key, summary, MAX_SUMMARY_MEMORY)

			return summary
		}
	} catch {
		return null
	}

	return null
}

/**
 * Fetches cached news highlights from `places.mailwoman.post/v1/highlights`.
 */
export async function fetchEarthHighlights(
	placesAPIURL: URL,
	query: { region: HighlightsRegion; placeName?: string | null },
	signal?: AbortSignal
): Promise<HighlightsResponse | null> {
	const place = query.placeName?.trim() || null
	const key = `${query.region}:${place?.toLowerCase() ?? ""}`
	const cached = highlightsMemory.get(key)

	if (cached && cached.expiresAt > Date.now()) return cached.value

	const url = new URL(HIGHLIGHTS_ROUTE, placesAPIURL)

	url.searchParams.set("region", query.region)

	if (place) {
		url.searchParams.set("q", place)
	}

	try {
		const response = await fetch(url, { signal })

		if (response.status === HTTP_NO_CONTENT || response.status === HTTP_NOT_FOUND) {
			return null
		}

		if (response.ok) {
			const feed = (await response.json()) as HighlightsResponse

			// A cached response from an earlier Worker may contain regional headlines for a place query.
			if (place && feed.scope !== "country") return null

			setBoundedLRU(
				highlightsMemory,
				key,
				{ value: feed, expiresAt: Date.now() + HIGHLIGHTS_TTL_MS },
				MAX_HIGHLIGHTS_MEMORY
			)

			return feed
		}
	} catch {
		return null
	}

	return null
}
