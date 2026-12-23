// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Writes the search index into the built site: one record per heading-scoped section and per
 *   reference-table row of every built page, in a gzip-compressed SQLite file the browser opens whole.
 */

import type { LoadContext, Plugin } from "@docusaurus/types"
import { ByteFormatter } from "@mailwoman/core/fs/formatters"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { resolvePath } from "path-ts"

import { SEARCH_INDEX_FILENAME } from "../../src/search/constants.ts"
import type { ExtractedSearchRecord } from "./extract.mts"

/**
 * Docusaurus loads this file through jiti.
 * That loader cannot resolve `node:sqlite` or parse `using`.
 *
 * The extractor and the writer load through the runtime's own module loader instead.
 * `process.getBuiltinModule` keeps jiti from rewriting the lookup of `node:module`.
 */
const { createRequire } = process.getBuiltinModule("node:module")

function stripBaseURL(route: string, baseURL: string): string {
	const prefix = baseURL.endsWith("/") ? baseURL.slice(0, -1) : baseURL

	if (!prefix) return route

	if (route === prefix || route === `${prefix}/`) return "/"

	return route.startsWith(`${prefix}/`) ? route.slice(prefix.length) : route
}

export default function searchIndexPlugin(context: LoadContext): Plugin {
	return {
		name: "search-index",

		async postBuild({ outDir, routesPaths }) {
			const nativeRequire = createRequire(resolvePath(context.siteDir, "package.json").toString())

			const { extractRecords, isIndexedRoute } = nativeRequire(
				"./plugins/search-index/extract.mts"
			) as typeof import("./extract.mts")

			const { writeSearchIndex } = nativeRequire(
				"./plugins/search-index/write-index.mts"
			) as typeof import("./write-index.mts")

			const records: ExtractedSearchRecord[] = []
			let pages = 0

			for (const route of routesPaths) {
				const relativeRoute = stripBaseURL(route, context.baseUrl)

				if (!isIndexedRoute(relativeRoute)) continue

				// With `trailingSlash: false`, Docusaurus emits `index.html` for the root and `<route>.html` for other routes.
				const file = resolvePath(
					outDir,
					relativeRoute === "/" ? "index.html" : `${relativeRoute.replace(/^\//, "")}.html`
				)

				records.push(...extractRecords(await readLocalTextFile(file), route))

				pages++
			}

			const report = await writeSearchIndex(records, resolvePath(outDir, SEARCH_INDEX_FILENAME), {
				commit: String(context.siteConfig.customFields?.buildCommit ?? ""),
				builtAt: new Date().toISOString(),
				locale: context.i18n.currentLocale,
			})

			console.log(
				`search-index (${context.i18n.currentLocale}): ${records.length} records from ${pages} pages, ${ByteFormatter.formatIEC(report.bytes)} raw, ${ByteFormatter.formatIEC(report.gzipBytes)} gzip`
			)
		},
	}
}
