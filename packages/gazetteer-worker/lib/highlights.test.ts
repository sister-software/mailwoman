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
		expect(parseHighlightsRegion("constructor")).toBe("world")
		expect(parseHighlightsRegion(null)).toBe("world")
	})

	test("returns an empty place feed when regional headlines do not mention the place", async () => {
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

		const andorra = await fetchHighlights({ region: "europe", placeName: "Andorra" }, fakeFetch)

		expect(andorra.scope).toBe("country")
		expect(andorra.regionLabel).toBe("Andorra")
		expect(andorra.items).toEqual([])
	})

	test("finds a single Hawaiʻi headline beyond the general news limit", async () => {
		const regionalTitles = [
			"Mass trial begins in El Salvador",
			"Jensen Huang speaks to the U.S. Congress",
			"Hawaiian brand opens a new store in London",
			...Array.from({ length: 10 }, (_, index) => `Regional headline ${index}`),
		]

		const titles = [...regionalTitles, "Ferry service resumes in Hawaiʻi"]

		const items = titles
			.map((title, index) => `<item><title>${title}</title><link>https://example.org/news/${index}</link></item>`)
			.join("")

		const fakeFetch: typeof fetch = async () => new Response(`<rss><channel>${items}</channel></rss>`)

		const result = await fetchHighlights({ region: "americas", placeName: "Hawaii" }, fakeFetch)

		expect(result.scope).toBe("country")
		expect(result.regionLabel).toBe("Hawaii")
		expect(result.items.map((item) => item.title)).toEqual(["Ferry service resumes in Hawaiʻi"])
	})

	test("strips embedded HTML markup via HTMLRewriter and decodes XML entities in a single pass", async () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[<script>alert(1)</script><b>Nordic</b> &amp;lt;ferry&amp;gt; &#39;opens&#39;]]></title>
    <link>https://example.org/news/html-sanitized</link>
  </item>
</channel></rss>`

		const fakeFetch: typeof fetch = async () => new Response(xml, { status: 200 })

		const result = await fetchHighlights({ region: "world" }, fakeFetch)

		expect(result.items).toHaveLength(1)
		expect(result.items[0]?.title).toBe("Nordic &lt;ferry&gt; 'opens'")
	})
})
