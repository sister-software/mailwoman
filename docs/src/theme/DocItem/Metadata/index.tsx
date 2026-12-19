// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Head from "@docusaurus/Head"
import { useDoc } from "@docusaurus/plugin-content-docs/client"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { stringifyJSON } from "@mailwoman/core/values/json"
import OriginalMetadata from "@theme-original/DocItem/Metadata"
import type { ReactNode } from "react"

export default function DocItemMetadata(): ReactNode {
	const { metadata } = useDoc()

	const {
		siteConfig: { url },
		i18n: { currentLocale, defaultLocale, localeConfigs },
	} = useDocusaurusContext()

	const isTranslated = currentLocale === defaultLocale || metadata.source.startsWith(`@site/i18n/${currentLocale}/`)
	const canonicalURL = new URL(metadata.permalink, url).href

	const structuredData = stringifyJSON({
		"@context": "https://schema.org",
		"@type": "TechArticle",
		"@id": `${canonicalURL}#article`,
		url: canonicalURL,
		mainEntityOfPage: canonicalURL,
		headline: metadata.title,
		description: metadata.description,
		inLanguage: localeConfigs[currentLocale]?.htmlLang ?? currentLocale,
		publisher: { "@id": "https://sister.software/#organization" },
		isPartOf: { "@id": "https://mailwoman.post/#website" },
		about: { "@id": "https://mailwoman.post/#software" },
	}).replaceAll("<", "\\u003c")

	return (
		<>
			<OriginalMetadata />
			{isTranslated ? (
				<Head>
					<script type="application/ld+json">{structuredData}</script>
				</Head>
			) : null}
		</>
	)
}
