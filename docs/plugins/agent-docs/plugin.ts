// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LoadContext, Plugin } from "@docusaurus/types"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import signalwirePlugin from "@signalwire/docusaurus-plugin-llms-txt"
import { resolvePath } from "path-ts"

import { stripLocalePrefix } from "../../src/shared/locale-path.ts"
import { normalizeOrigin, siteURL } from "../../src/shared/seo.ts"
import { collectTranslatedRoutes } from "../i18n-manifest/plugin.ts"
import { absoluteMarkdownIndexLinks } from "./index-links.ts"
import rehypeAgentContent from "./rehype.ts"

/**
 * These routes are not standalone source material for agents.
 */
const EXCLUDED_ROUTES = [
	"/404",
	"/404.html",
	"/demo",
	"/demo/**",
	"/debug",
	"/debug/**",
	"/trace",
	"/trace/**",
	"/license/issued",
	"/docs",
	"/docs/**",
	"/solutions",
	"/solutions/**",
	"/research/archive",
	"/research/tags",
	"/research/tags/**",
	"/research/page/**",
	"/tags",
	"/tags/**",
] as const

export default function agentDocsPlugin(context: LoadContext): Plugin<void> {
	return {
		name: "mailwoman-agent-docs",
		async postBuild(args) {
			const { currentLocale, defaultLocale } = context.i18n
			const localePrefix = currentLocale === defaultLocale ? "" : `/${currentLocale}`
			const excludeRoutes: string[] = EXCLUDED_ROUTES.map((route) => `${localePrefix}${route}`)

			if (currentLocale !== defaultLocale) {
				const translated = new Set(await collectTranslatedRoutes(context.siteDir, currentLocale))

				for (const route of args.routesPaths) {
					if (!translated.has(stripLocalePrefix(route, currentLocale, defaultLocale))) {
						excludeRoutes.push(route)
					}
				}
			}

			const plugin = signalwirePlugin(context, {
				onRouteError: "throw",
				// SignalWire logs intentional route exclusions as warnings.
				// Conversion errors still throw.
				logLevel: 0,
				content: {
					enableMarkdownFiles: true,
					enableLlmsFullTxt: true,
					includeBlog: true,
					includeDocs: true,
					includePages: true,
					excludeRoutes,
					beforeDefaultRehypePlugins: [rehypeAgentContent],
					// Pages such as pricing can contain multiple articles (one for each tier).
					contentSelectors: [".theme-doc-markdown", ".main-wrapper", "main", "article"],
					routeRules: [{ route: "/research/**", contentSelectors: ["article", "main"] }],
				},
				optionalLinks: [
					{
						title: "Mailwoman OpenAPI specification",
						url: siteURL("/openapi/mailwoman.json", context.siteConfig.url),
						description: "HTTP API endpoints, parameters, and response schemas.",
					},
				],
			})

			if (!plugin.postBuild) throw new Error("SignalWire's agent documentation plugin has no postBuild hook")

			await plugin.postBuild(args)

			// Keep the locale prefix in index links without changing the rendered pages' own links.
			const indexPath = resolvePath(args.outDir, "llms.txt")
			const fullPath = resolvePath(args.outDir, "llms-full.txt")
			const index = await readLocalTextFile(indexPath)
			const full = await readLocalTextFile(fullPath)
			const absoluteIndex = absoluteMarkdownIndexLinks(index, normalizeOrigin(context.siteConfig.url), localePrefix)

			if (!full.startsWith(index)) throw new Error("SignalWire's full Markdown bundle does not start with its index")

			await writeLocalTextFile(absoluteIndex, indexPath)
			await writeLocalTextFile(absoluteIndex + full.slice(index.length), fullPath)
		},
	}
}
