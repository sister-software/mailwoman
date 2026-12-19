// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { normalizeOrigin } from "../../src/shared/seo.ts"

/**
 * The deployment merges the English sitemap and one sitemap per configured locale.
 */
export function localeSitemapIndexXML(siteURL: string, defaultLocale: string, locales: readonly string[]): string {
	const origin = normalizeOrigin(siteURL)

	const entries = locales.map((locale) => {
		const prefix = locale === defaultLocale ? "" : `/${encodeURIComponent(locale)}`

		return `  <sitemap><loc>${origin}${prefix}/sitemap.xml</loc></sitemap>`
	})

	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...entries,
		"</sitemapindex>",
		"",
	].join("\n")
}
