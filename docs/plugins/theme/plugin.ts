// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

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
