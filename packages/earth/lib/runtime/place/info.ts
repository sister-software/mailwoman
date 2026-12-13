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
	type NewsHighlight,
	PLACE_SUMMARY_ROUTE,
	type PlaceSummaryResponse,
} from "@mailwoman/resolver-wof-wasm/remote/place-info"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"

const MAX_SUMMARY_MEMORY = 16
const MAX_HIGHLIGHTS_MEMORY = 8
const HIGHLIGHTS_TTL_MS = 15 * 60 * 1000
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

function setBounded<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
	if (cache.has(key)) {
		cache.delete(key)
	} else if (cache.size >= limit) {
		const oldest = cache.keys().next().value

		if (oldest !== undefined) {
			cache.delete(oldest)
		}
	}

	cache.set(key, value)
}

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
 * Direct CORS fallback to Wikipedia REST summary when the Worker route isn't yet deployed.
 */
async function fetchWikipediaSummaryFallback(
	query: { qid: string | null; title: string | null },
	signal?: AbortSignal
): Promise<PlaceSummaryResponse | null> {
	let wikiTitle = query.title

	if (!wikiTitle && query.qid) {
		const wdURL =
			`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(query.qid)}` +
			"&props=labels|descriptions|sitelinks&languages=en&sitefilter=enwiki&format=json&origin=*"

		const wdRes = await fetch(wdURL, { signal })

		if (wdRes.ok) {
			const data = (await wdRes.json()) as {
				entities?: Record<string, { sitelinks?: { enwiki?: { title?: string } }; labels?: { en?: { value?: string } } }>
			}

			const entity = data.entities?.[query.qid]

			wikiTitle = entity?.sitelinks?.enwiki?.title ?? entity?.labels?.en?.value ?? null
		}
	}

	if (!wikiTitle) return null

	const wpURL = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle.replaceAll(" ", "_"))}`
	const wpRes = await fetch(wpURL, { signal })

	if (!wpRes.ok) return null

	const payload = (await wpRes.json()) as {
		title?: string
		description?: string
		extract?: string
		wikibase_item?: string
		thumbnail?: { source?: string }
		content_urls?: { desktop?: { page?: string } }
	}

	if (!payload.title) return null

	return {
		qid: query.qid ?? payload.wikibase_item ?? null,
		title: payload.title,
		description: payload.description ?? null,
		extract: payload.extract ? payload.extract.slice(0, 420) : null,
		thumbnailURL: payload.thumbnail?.source ?? null,
		wikipediaURL: payload.content_urls?.desktop?.page ?? null,
		facts: { population: null, areaKm2: null, elevationM: null, website: null },
		attribution: "Wikipedia contributors",
		license: "CC BY-SA 4.0",
	}
}

/**
 * Fetches a normalized Wikipedia/Wikidata place summary via `places.mailwoman.post/v1/place-summary`,
 * falling back to Wikimedia's CORS API if the Worker returns 404.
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

		if (response.ok) {
			const summary = (await response.json()) as PlaceSummaryResponse

			setBounded(summaryMemory, key, summary, MAX_SUMMARY_MEMORY)

			return summary
		}

		if (response.status === HTTP_NOT_FOUND) {
			const fallback = await fetchWikipediaSummaryFallback({ qid, title }, signal)

			setBounded(summaryMemory, key, fallback, MAX_SUMMARY_MEMORY)

			return fallback
		}
	} catch {
		if (signal?.aborted) return null

		try {
			const fallback = await fetchWikipediaSummaryFallback({ qid, title }, signal)

			setBounded(summaryMemory, key, fallback, MAX_SUMMARY_MEMORY)

			return fallback
		} catch {
			return null
		}
	}

	return null
}

/**
 * Direct CORS fallback to Wikinews recent published headlines when `/v1/highlights` is unavailable.
 */
async function fetchWikinewsFallback(signal?: AbortSignal): Promise<HighlightsResponse | null> {
	const url =
		"https://en.wikinews.org/w/api.php?action=query&list=categorymembers&cmtitle=Category:Published" +
		"&cmsort=timestamp&cmdir=desc&cmnamespace=0&cmlimit=5&format=json&origin=*"

	const response = await fetch(url, { signal })

	if (!response.ok) return null

	const payload = (await response.json()) as {
		query?: { categorymembers?: Array<{ title?: string; timestamp?: string }> }
	}

	const items: NewsHighlight[] = (payload.query?.categorymembers ?? [])
		.filter((member): member is { title: string; timestamp?: string } => Boolean(member.title))
		.map((member) => ({
			title: member.title,
			source: "Wikinews",
			url: `https://en.wikinews.org/wiki/${encodeURIComponent(member.title.replaceAll(" ", "_"))}`,
			publishedAt: member.timestamp ?? null,
		}))

	if (!items.length) return null

	return {
		scope: "world",
		regionLabel: "World",
		items,
		fetchedAt: new Date().toISOString(),
	}
}

/**
 * Fetches cached news highlights from the places API.
 * Only world requests may fall back to Wikinews.
 */
export async function fetchEarthHighlights(
	placesAPIURL: URL,
	query: { region: HighlightsRegion; placeName?: string | null },
	signal?: AbortSignal
): Promise<HighlightsResponse | null> {
	const place = query.placeName?.trim() || null
	const allowWorldFallback = !place && query.region === "world"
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

		if (response.ok) {
			const feed = (await response.json()) as HighlightsResponse

			// A cached response from an earlier Worker may contain regional headlines for a place query.
			if (place && feed.scope !== "country") return null

			setBounded(
				highlightsMemory,
				key,
				{ value: feed, expiresAt: Date.now() + HIGHLIGHTS_TTL_MS },
				MAX_HIGHLIGHTS_MEMORY
			)

			return feed
		}

		if (allowWorldFallback && response.status === HTTP_NOT_FOUND) {
			const fallback = await fetchWikinewsFallback(signal)

			if (fallback) {
				setBounded(
					highlightsMemory,
					key,
					{ value: fallback, expiresAt: Date.now() + HIGHLIGHTS_TTL_MS },
					MAX_HIGHLIGHTS_MEMORY
				)
			}

			return fallback
		}
	} catch {
		if (signal?.aborted || !allowWorldFallback) return null

		try {
			const fallback = await fetchWikinewsFallback(signal)

			if (fallback) {
				setBounded(
					highlightsMemory,
					key,
					{ value: fallback, expiresAt: Date.now() + HIGHLIGHTS_TTL_MS },
					MAX_HIGHLIGHTS_MEMORY
				)
			}

			return fallback
		} catch {
			return null
		}
	}

	return null
}
