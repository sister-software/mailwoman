// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { useDoc } from "@docusaurus/plugin-content-docs/client"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { StructuredData } from "@site/src/components/StructuredData/StructuredData.tsx"
import { buildTechArticleSchema, SCHEMA_REFS, siteURL } from "@site/src/shared/seo.ts"
import OriginalMetadata from "@theme-original/DocItem/Metadata"
import type { ReactNode } from "react"

export default function DocItemMetadata(): ReactNode {
	const { metadata } = useDoc()

	const {
		siteConfig: { url },
		i18n: { currentLocale, defaultLocale, localeConfigs },
	} = useDocusaurusContext()

	const isTranslated = currentLocale === defaultLocale || metadata.source.startsWith(`@site/i18n/${currentLocale}/`)
	const canonicalURL = siteURL(metadata.permalink, url)

	const structuredData = buildTechArticleSchema({
		id: `${canonicalURL}#article`,
		url: canonicalURL,
		mainEntityOfPage: canonicalURL,
		headline: metadata.title,
		description: metadata.description,
		inLanguage: localeConfigs[currentLocale]?.htmlLang ?? currentLocale,
		isPartOf: SCHEMA_REFS.website,
	})

	return (
		<>
			<OriginalMetadata />
			{isTranslated ? <StructuredData data={structuredData} /> : null}
		</>
	)
}
