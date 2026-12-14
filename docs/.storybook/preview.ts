// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Global Storybook preview config.
 *
 * Loads Fira Code, Mailwoman tokens, the Infima bridge, and the site typography layer.
 * Docs components then resolve `var(--ifm-…)` and `var(--ss-…)` to the same values as on the site.
 *
 * The backgrounds toggle sets `data-theme` on the root because dark tokens key off that attribute.
 */

import type { Preview } from "@storybook/react-vite"

import "@sister.software/fonts/FiraCode/faces.css"
import "@mailwoman/react/tokens.css"
import "@sister.software/docusaurus-theme/css/infima/index.css"
import "../src/css/typography.css"

const preview: Preview = {
	parameters: {
		controls: {
			matchers: {
				color: /(background|color)$/i,
				date: /Date$/i,
			},
		},
		backgrounds: {
			default: "light",
			values: [
				{ name: "light", value: "#f6f7fb" },
				{ name: "dark", value: "#131423" },
			],
		},
	},
	decorators: [
		(Story, context) => {
			const background = context.globals["backgrounds"] as { value?: string } | undefined

			document.documentElement.dataset["theme"] = background?.value === "#131423" ? "dark" : "light"

			return Story()
		},
	],
}

export default preview
