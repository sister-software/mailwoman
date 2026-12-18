// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Emits the `/addresses` directory and `/addresses/<cc>` country pages.
 *
 * Each route combines `@mailwoman/codex`, `@mailwoman/postcode`, and `docs/addresses/`.
 */

import type { LoadContext, Plugin } from "@docusaurus/types"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { resolvePath } from "path-ts"

import type { CountryGuidesBuildOutput } from "./types.ts"

function joinBaseURL(baseURL: string, ...segments: string[]): string {
	const prefix = baseURL.replace(/\/+$/, "")

	const tail = segments
		.map((part) => part.replaceAll(/^\/+|\/+$/g, ""))
		.filter((part) => part.length > 0)
		.join("/")

	return tail ? `${prefix}/${tail}` : `${prefix || ""}/`
}

/**
 * Node's native loader resolves workspace `#` imports without jiti loader drift.
 */
const { createRequire } = process.getBuiltinModule("node:module")

export default function countryGuidesPlugin(context: LoadContext): Plugin<CountryGuidesBuildOutput> {
	const locale = context.i18n.currentLocale

	return {
		name: "mailwoman-country-guides",

		getPathsToWatch() {
			return [resolvePath(context.siteDir, "addresses", "*.md").toString()]
		},

		async loadContent() {
			const nativeRequire = createRequire(resolvePath(context.siteDir, "package.json").toString())

			const { buildCountryGuides } = nativeRequire(
				"./plugins/country-guides/build-data.mts"
			) as typeof import("./build-data.mts")

			return buildCountryGuides(context.siteDir, locale)
		},

		async contentLoaded({ content, actions }) {
			const { createData, addRoute } = actions
			const summariesPath = await createData("country-guides-index.json", stringifyJSON(content.summaries))

			const postcodePatternsPath = await createData(
				"country-postcode-patterns.json",
				stringifyJSON(content.postcodePatterns)
			)

			addRoute({
				path: joinBaseURL(context.baseUrl, "addresses"),
				component: resolvePath(context.siteDir, "src/components/CountryGuides/CountryIndexPage.tsx").toString(),
				exact: true,
				modules: {
					countries: summariesPath,
				},
			})

			for (const country of content.countries) {
				const countryPath = await createData(`country-${country.slug}.json`, stringifyJSON(country))

				addRoute({
					path: joinBaseURL(context.baseUrl, "addresses", country.slug),
					component: resolvePath(context.siteDir, "src/components/CountryGuides/CountryDetailPage.tsx").toString(),
					exact: true,
					modules: {
						country: countryPath,
						postcodePatterns: postcodePatternsPath,
					},
				})
			}
		},
	}
}
