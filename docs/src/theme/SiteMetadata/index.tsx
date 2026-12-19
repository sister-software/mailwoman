// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Hybrid-fallback SEO metadata wrapper.
 *
 * Docusaurus emits self-canonical URLs and full `hreflang` sets on English fallbacks.
 * Untranslated routes emit `noindex, follow` and point `canonical` to English.
 *
 * Alternate `hreflang` links appear only for `en`, `x-default`, and live locales.
 */

import Head from "@docusaurus/Head"
import { useLocation } from "@docusaurus/router"
import { PageMetadata, useThemeConfig } from "@docusaurus/theme-common"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { usePluginData } from "@docusaurus/useGlobalData"
import type { I18nManifestGlobalData } from "@site/plugins/i18n-manifest/plugin.ts"
import { buildLocalePathname, stripLocalePrefix } from "@site/src/shared/locale-path.ts"
import type { ReactNode } from "react"

const OG_LOCALE_OVERRIDES: Readonly<Record<string, string>> = {
	"zh-Hans": "zh_CN",
	"zh-Hant": "zh_TW",
}

function localizedURL(origin: string, locale: string, defaultLocale: string, canonicalPath: string): string {
	return `${origin}${buildLocalePathname(locale, defaultLocale, canonicalPath)}`
}

export default function SiteMetadata(): ReactNode {
	const {
		siteConfig: { url, title },
		i18n: { currentLocale, defaultLocale, locales, localeConfigs },
	} = useDocusaurusContext()

	const { image: defaultImage, metadata } = useThemeConfig()

	const { pathname } = useLocation()

	const manifest = usePluginData("mailwoman-i18n-manifest") as I18nManifestGlobalData | undefined
	const origin = url.replace(/\/+$/, "")
	const canonicalPath = stripLocalePrefix(pathname, currentLocale, defaultLocale)
	const translatedMap = manifest?.translatedRoutesByLocale ?? {}

	const isTranslated = currentLocale === defaultLocale || (translatedMap[currentLocale] ?? []).includes(canonicalPath)

	const htmlLang = localeConfigs[currentLocale]?.htmlLang ?? currentLocale
	const ogLocale = OG_LOCALE_OVERRIDES[htmlLang] ?? htmlLang.replaceAll("-", "_")
	const dir = localeConfigs[currentLocale]?.direction ?? "ltr"

	const canonicalHref = isTranslated
		? localizedURL(origin, currentLocale, defaultLocale, canonicalPath)
		: localizedURL(origin, defaultLocale, defaultLocale, canonicalPath)

	const availableLocales = locales.filter(
		(locale) => locale === defaultLocale || (translatedMap[locale] ?? []).includes(canonicalPath)
	)

	return (
		<>
			{defaultImage ? <PageMetadata image={defaultImage} /> : null}
			<Head>
				<html lang={htmlLang} dir={dir} />
				<meta name="twitter:card" content="summary_large_image" />
				<meta property="og:type" content="website" />
				<meta property="og:url" content={canonicalHref} />
				<meta property="og:locale" content={ogLocale} />
				<meta property="og:site_name" content={title} />
				<link rel="canonical" href={canonicalHref} />
				{!isTranslated ? <meta name="robots" content="noindex, follow" /> : null}
				{availableLocales.map((locale) => {
					const hrefLang = localeConfigs[locale]?.htmlLang ?? locale

					return (
						<link
							key={locale}
							rel="alternate"
							hrefLang={hrefLang}
							href={localizedURL(origin, locale, defaultLocale, canonicalPath)}
						/>
					)
				})}
				<link
					rel="alternate"
					hrefLang="x-default"
					href={localizedURL(origin, defaultLocale, defaultLocale, canonicalPath)}
				/>
			</Head>
			<Head>
				{metadata.map((metadatum, index) => (
					<meta key={index} {...metadatum} />
				))}
			</Head>
		</>
	)
}
