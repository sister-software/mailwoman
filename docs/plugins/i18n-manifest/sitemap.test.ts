// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { localeSitemapIndexXML } from "./sitemap.ts"

describe("localeSitemapIndexXML", () => {
	it("includes the unprefixed default and each configured locale exactly once", () => {
		const xml = localeSitemapIndexXML("https://mailwoman.post/", "en", ["en", "de", "zh-Hant", "pt-BR"])

		expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')

		expect([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])).toEqual([
			"https://mailwoman.post/sitemap.xml",
			"https://mailwoman.post/de/sitemap.xml",
			"https://mailwoman.post/zh-Hant/sitemap.xml",
			"https://mailwoman.post/pt-BR/sitemap.xml",
		])
	})
})
