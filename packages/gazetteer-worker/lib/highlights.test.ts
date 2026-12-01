// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { fetchHighlights, parseHighlightsRegion } from "#highlights"

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[Faroe Islands &amp; Nordic ferry route opens]]></title>
    <link>https://example.org/news/faroe-1</link>
    <pubDate>Tue, 01 Dec 2026 12:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Faroe Islands fishery quota agreement signed</title>
    <link>https://example.org/news/faroe-2</link>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Unsafe javascript link ignored</title>
    <link>javascript:alert(1)</link>
  </item>
</channel></rss>`

const SAMPLE_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>European rail upgrade reaches border</title>
    <link href="https://example.org/news/rail" />
    <updated>2026-12-01T14:00:00Z</updated>
  </entry>
</feed>`

describe("highlights feed parser", () => {
	test("parses RSS 2.0 and Atom items, decodes entities, and drops non-HTTP links", async () => {
		const fakeFetch: typeof fetch = async (input) => {
			const url = String(input)

			if (url.includes("europe")) {
				return new Response(SAMPLE_RSS, { status: 200 })
			}

			return new Response(SAMPLE_ATOM, { status: 200 })
		}

		const result = await fetchHighlights({ region: "europe" }, fakeFetch)

		expect(result.items).toHaveLength(3)

		expect(result.items[0]).toEqual({
			title: "European rail upgrade reaches border",
			source: "DW Europe",
			url: "https://example.org/news/rail",
			publishedAt: "2026-12-01T14:00:00.000Z",
		})

		expect(result.items[1]).toEqual({
			title: "Faroe Islands & Nordic ferry route opens",
			source: "BBC Europe",
			url: "https://example.org/news/faroe-1",
			publishedAt: "2026-12-01T12:00:00.000Z",
		})
	})

	test("normalizes region query parameters", () => {
		expect(parseHighlightsRegion("EUROPE")).toBe("europe")
		expect(parseHighlightsRegion("unknown")).toBe("world")
		expect(parseHighlightsRegion(null)).toBe("world")
	})

	test("filters to country headlines when at least two match and falls back to regional feed otherwise", async () => {
		const fakeFetch: typeof fetch = async (input) => {
			const url = String(input)

			if (url.includes("europe")) {
				return new Response(SAMPLE_RSS, { status: 200 })
			}

			return new Response(SAMPLE_ATOM, { status: 200 })
		}

		const countryScoped = await fetchHighlights({ region: "europe", placeName: "Faroe Islands" }, fakeFetch)

		expect(countryScoped.scope).toBe("country")
		expect(countryScoped.regionLabel).toBe("Faroe Islands")
		expect(countryScoped.items).toHaveLength(2)

		const regionalFallback = await fetchHighlights({ region: "europe", placeName: "Andorra" }, fakeFetch)

		expect(regionalFallback.scope).toBe("region")
		expect(regionalFallback.regionLabel).toBe("Europe")
		expect(regionalFallback.items.length).toBeGreaterThanOrEqual(2)
	})
})
