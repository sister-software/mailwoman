// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Publishes the build-time manifest of translated routes per locale.
 *
 * Also prunes untranslated English-fallback URLs from localized `sitemap.xml` files.
 */

import type { LoadContext, Plugin } from "@docusaurus/types"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory, isFileSync } from "@mailwoman/core/fs/readers/stat"
import { removePathIfPresent, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { formatLocaleDisplayNames, type LocaleDisplay } from "@mailwoman/core/locale/display"
import { relative, resolvePath } from "path-ts"

import { normalizeOrigin } from "../../src/shared/seo.ts"
import { localeSitemapIndexXML } from "./sitemap.ts"

/**
 * TSX routes whose copy lives in `i18n/<locale>/code.json` rather than localized Markdown files.
 */
const CODE_TRANSLATED_ROUTES = ["/", "/pricing", "/license/issued", "/training"] as const

/**
 * Root-only static assets copied by Docusaurus into every locale build.
 *
 * The postBuild hook deletes duplicate copies so multi-locale Pages deploys stay below the 1 GB limit.
 * Localized pages link to the single root copy via `pathname:///`.
 */
const ROOT_ONLY_STATIC_ENTRIES = [
	"sbom",
	"benchmarks",
	"maps",
	"mailwoman",
	"data",
	"openapi",
	".well-known",
	"CNAME",
	"_headers",
	"_redirects",
	"funding.json",
	"robots.txt",
] as const

/**
 * Global plugin data consumed by `SiteMetadata`, `DocItem/Content`,
 * `LocaleDropdownNavbarItem`, and `LocaleSuggestionBanner`.
 */
export interface I18nManifestGlobalData {
	defaultLocale: string
	locales: string[]
	translatedRoutesByLocale: Record<string, string[]>
	displayLocales: LocaleDisplay[]
}

function fileToRoute(relativeFile: string): string {
	const normalized = relativeFile.replaceAll("\\", "/").replace(/\.mdx?$/i, "")

	if (normalized === "index") return "/"

	if (normalized.endsWith("/index")) return `/${normalized.slice(0, -"/index".length)}`

	return `/${normalized}`
}

export async function collectTranslatedRoutes(siteDir: string, locale: string): Promise<string[]> {
	const routes = new Set<string>()
	const codePath = resolvePath(siteDir, "i18n", locale, "code.json")

	if (isFileSync(codePath)) {
		for (const route of CODE_TRANSLATED_ROUTES) {
			routes.add(route)
		}
	}

	const docsDir = resolvePath(siteDir, "i18n", locale, "docusaurus-plugin-content-docs", "current")

	if (await isDirectory(docsDir)) {
		for (const file of await sortedGlob(docsDir, "**/*.{md,mdx}")) {
			routes.add(fileToRoute(relative(docsDir, file)))
		}
	}

	const pagesDir = resolvePath(siteDir, "i18n", locale, "docusaurus-plugin-content-pages")

	if (await isDirectory(pagesDir)) {
		for (const file of await sortedGlob(pagesDir, "**/*.{md,mdx,tsx}")) {
			routes.add(fileToRoute(relative(pagesDir, file)))
		}
	}

	return [...routes].toSorted()
}

function filterSitemapXML(xml: string, siteURL: string, locale: string, translated: ReadonlySet<string>): string {
	const origin = normalizeOrigin(siteURL)
	const localePrefix = `${origin}/${locale}`

	return xml.replaceAll(/<url>[\s\S]*?<\/url>/g, (block) => {
		const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1]?.trim()

		if (!loc || !loc.startsWith(localePrefix)) return block

		const suffix = loc.slice(localePrefix.length).replace(/\/+$/, "") || "/"

		return translated.has(suffix) ? block : ""
	})
}

export default function i18nManifestPlugin(context: LoadContext): Plugin<I18nManifestGlobalData> {
	const { defaultLocale, locales, currentLocale } = context.i18n

	return {
		name: "mailwoman-i18n-manifest",

		async loadContent(): Promise<I18nManifestGlobalData> {
			const translatedRoutesByLocale: Record<string, string[]> = {}

			for (const locale of locales) {
				if (locale === defaultLocale) continue

				translatedRoutesByLocale[locale] = await collectTranslatedRoutes(context.siteDir, locale)
			}

			return {
				defaultLocale,
				locales: [...locales],
				translatedRoutesByLocale,
				displayLocales: formatLocaleDisplayNames(currentLocale, locales),
			}
		},

		contentLoaded({ content, actions }) {
			actions.setGlobalData(content)
		},

		async postBuild({ outDir }) {
			if (currentLocale === defaultLocale) {
				await writeLocalTextFile(
					localeSitemapIndexXML(context.siteConfig.url, defaultLocale, context.siteConfig.i18n.locales),
					resolvePath(outDir, "sitemap-index.xml")
				)

				return
			}

			for (const entry of ROOT_ONLY_STATIC_ENTRIES) {
				await removePathIfPresent(resolvePath(outDir, entry))
			}

			const sitemapPath = resolvePath(outDir, "sitemap.xml")

			if (!isFileSync(sitemapPath)) return

			const translated = new Set(await collectTranslatedRoutes(context.siteDir, currentLocale))
			const original = await readLocalTextFile(sitemapPath)
			const filtered = filterSitemapXML(original, context.siteConfig.url, currentLocale, translated)

			await writeLocalTextFile(filtered, sitemapPath)
		},
	}
}
