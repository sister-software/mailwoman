// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Wrapper around `@sister.software/docusaurus-theme`.
 *
 * The upstream theme unconditionally loads `@sister.software/fonts/apply.css`.
 * That entry declares `@font-face` rules for the full Sister Software font suite
 * (Go, Go Musubi, Archivo, M PLUS U, OpenMoji, and Fira Code).
 *
 * This site uses system UI fonts for sans and display text and keeps only Fira Code for monospace.
 * The wrapper swaps `apply.css` for `src/css/fira-code.css` on the same-site `sister.mailwoman.post` origin.
 */

import type { LoadContext, Plugin } from "@docusaurus/types"
import themeSisterSoftware from "@sister.software/docusaurus-theme"
import { resolvePath } from "path-ts"

/**
 * Node's native loader resolves package subpaths without jiti loader drift.
 */
const { createRequire } = process.getBuiltinModule("node:module")

export default function mailwomanThemePlugin(context: LoadContext, options: themeSisterSoftware.Options = {}): Plugin {
	const siteRequire = createRequire(resolvePath(context.siteDir, "package.json").toString())
	const upstreamFontsEntry = siteRequire.resolve("@sister.software/fonts/apply.css")
	const firaCodeFaces = resolvePath(context.siteDir, "src", "css", "fira-code.css").toString()
	const typographyStylesheet = resolvePath(context.siteDir, "src", "css", "typography.css").toString()
	const base = themeSisterSoftware(context, options)

	return {
		...base,

		getClientModules() {
			const modules = base.getClientModules?.() ?? []

			// Append typography and contrast overrides after the upstream tokens,
			// Infima bridge, and classic.css so they win in source order.
			// Preset `customCss` runs before theme client modules in Docusaurus.
			return [...modules.map((entry) => (entry === upstreamFontsEntry ? firaCodeFaces : entry)), typographyStylesheet]
		},
	}
}
