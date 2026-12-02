// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Free public RSS/Atom world and regional news highlights for `GET /v1/highlights`.
 *
 *   Each entry exposes headline, publisher, publish timestamp, and outbound link
 *   to the publisher without scraping full article bodies.
 *   Responses are designed to sit behind Cloudflare's edge cache (`caches.default`) with a 20-minute TTL.
 */

import type {
	HighlightsRegion,
	HighlightsResponse,
	NewsHighlight,
} from "@mailwoman/resolver-wof-wasm/remote/place-info"

const FEED_USER_AGENT = "MailwomanEarth/1.0 (https://earth.mailwoman.post)"

interface FeedSpec {
	source: string
	url: string
}

const REGION_LABELS: Readonly<Record<HighlightsRegion, string>> = {
	world: "World",
	europe: "Europe",
	americas: "Americas",
	asia: "Asia-Pacific",
	africa: "Africa",
	"middle-east": "Middle East",
	oceania: "Oceania",
}

const REGION_FEEDS: Readonly<Record<HighlightsRegion, readonly FeedSpec[]>> = {
	world: [
		{ source: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
		{ source: "NPR", url: "https://feeds.npr.org/1004/rss.xml" },
		{ source: "DW", url: "https://rss.dw.com/xml/rss-en-world" },
	],
	europe: [
		{ source: "BBC Europe", url: "https://feeds.bbci.co.uk/news/world/europe/rss.xml" },
		{ source: "DW Europe", url: "https://rss.dw.com/xml/rss-en-eu" },
	],
	americas: [
		{ source: "BBC US & Canada", url: "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml" },
		{ source: "BBC Latin America", url: "https://feeds.bbci.co.uk/news/world/latin_america/rss.xml" },
	],
	asia: [
		{ source: "BBC Asia", url: "https://feeds.bbci.co.uk/news/world/asia/rss.xml" },
		{ source: "DW Asia", url: "https://rss.dw.com/xml/rss-en-asia" },
	],
	africa: [
		{ source: "BBC Africa", url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml" },
		{ source: "DW Africa", url: "https://rss.dw.com/xml/rss-en-africa" },
	],
	"middle-east": [{ source: "BBC Middle East", url: "https://feeds.bbci.co.uk/news/world/middle_east/rss.xml" }],
	oceania: [{ source: "BBC Australia", url: "https://feeds.bbci.co.uk/news/world/australia/rss.xml" }],
}

const MAX_HIGHLIGHTS = 5
const MAX_TITLE_LENGTH = 140
const MAX_QUERY_LENGTH = 80

/**
 * Shortest place name used for headline keyword filtering to avoid spurious matches on 1–2 letter codes.
 */
const MIN_TOPIC_LENGTH = 3

/**
 * Validates the `region` query parameter, defaulting to `"world"`.
 */
export function parseHighlightsRegion(raw: string | null): HighlightsRegion {
	const value = raw?.trim().toLowerCase() ?? ""

	return Object.hasOwn(REGION_FEEDS, value) ? (value as HighlightsRegion) : "world"
}

function decodeXMLEntities(text: string): string {
	return text
		.replaceAll(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, "$1")
		.replaceAll(/<[^>]+>/gu, " ")
		.replaceAll("&amp;", "&")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&#39;", "'")
		.replaceAll(/&#(\d+);/gu, (_, code: string) => {
			const n = Number(code)

			return Number.isSafeInteger(n) && n > 0 && n <= 0x10_ff_ff ? String.fromCodePoint(n) : ""
		})
		.replaceAll(/&#x([0-9a-f]+);/giu, (_, hex: string) => {
			const n = Number.parseInt(hex, 16)

			return Number.isSafeInteger(n) && n > 0 && n <= 0x10_ff_ff ? String.fromCodePoint(n) : ""
		})
		.replaceAll(/\s+/gu, " ")
		.trim()
}

function readTag(block: string, tag: string): string | null {
	const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "iu").exec(block)

	return match?.[1] ? decodeXMLEntities(match[1]) : null
}

function readFeedLink(block: string): string | null {
	const textLink = readTag(block, "link")

	if (textLink) return textLink

	const hrefMatch = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/iu.exec(block)

	return hrefMatch?.[1] ? decodeXMLEntities(hrefMatch[1]) : null
}

function normalizeHTTPURL(raw: string | null): string | null {
	if (!raw) return null

	try {
		const parsed = new URL(raw)

		return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null
	} catch {
		return null
	}
}

function normalizeTimestamp(raw: string | null): string | null {
	if (!raw) return null

	const parsed = Date.parse(raw)

	return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}

/**
 * Extracts normalized headline items from an RSS 2.0 or Atom XML document.
 */
function parseFeedXML(xml: string, source: string, topic: string | null): NewsHighlight[] {
	const blocks = xml.matchAll(/<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/giu)
	const items: NewsHighlight[] = []

	for (const match of blocks) {
		if (items.length >= 10) break

		const block = match[1] ?? ""
		const rawTitle = readTag(block, "title")
		const url = normalizeHTTPURL(readFeedLink(block))

		if (!rawTitle || !url || (topic && !` ${normalizeHeadline(rawTitle)} `.includes(topic))) continue

		const title =
			rawTitle.length > MAX_TITLE_LENGTH ? `${rawTitle.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : rawTitle

		const publishedAt = normalizeTimestamp(
			readTag(block, "pubDate") ?? readTag(block, "updated") ?? readTag(block, "published")
		)

		items.push({ title, source, url, publishedAt })
	}

	return items
}

function dedupeByTitle(items: readonly NewsHighlight[]): NewsHighlight[] {
	const seen = new Set<string>()
	const unique: NewsHighlight[] = []

	for (const item of items) {
		const key = normalizeHeadline(item.title)

		if (!key || seen.has(key)) continue

		seen.add(key)
		unique.push(item)
	}

	return unique
}

function normalizeHeadline(text: string): string {
	return text
		.normalize("NFD")
		.toLowerCase()
		.replaceAll(/[\p{M}ʻ]/gu, "")
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
}

/**
 * Fetches curated RSS headlines and filters them by place name when supplied.
 */
export async function fetchHighlights(
	query: { region: HighlightsRegion; placeName?: string | null },
	fetchFn: typeof fetch = fetch
): Promise<HighlightsResponse> {
	const placeName = query.placeName?.trim() || null

	const scope = {
		scope: placeName ? ("country" as const) : query.region === "world" ? ("world" as const) : ("region" as const),
		regionLabel: placeName?.slice(0, MAX_QUERY_LENGTH) ?? REGION_LABELS[query.region],
	}

	const normalized = placeName && placeName.length <= MAX_QUERY_LENGTH ? normalizeHeadline(placeName) : ""

	if (placeName && normalized.length < MIN_TOPIC_LENGTH) {
		return { ...scope, items: [], fetchedAt: new Date().toISOString() }
	}

	const topic = normalized ? ` ${normalized} ` : null
	const feeds = query.region === "world" ? REGION_FEEDS.world : [...REGION_FEEDS[query.region], REGION_FEEDS.world[0]!]

	const settled = await Promise.allSettled(
		feeds.map(async (feed) => {
			const response = await fetchFn(feed.url, {
				headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": FEED_USER_AGENT },
			})

			if (!response.ok) return []

			return parseFeedXML(await response.text(), feed.source, topic)
		})
	)

	const collected = dedupeByTitle(
		settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []))
	).toSorted((a, b) => {
		const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0
		const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0

		return bTime - aTime
	})

	return { ...scope, items: collected.slice(0, MAX_HIGHLIGHTS), fetchedAt: new Date().toISOString() }
}
