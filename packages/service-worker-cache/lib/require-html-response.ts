// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A Workbox plugin for `NetworkOnly` navigation routes paired with `PrecacheFallbackPlugin`.
 *
 *   Workbox's `NetworkOnly` strategy treats HTTP 5xx and non-HTML responses as
 *   successful network answers instead of invoking `handlerDidError`.
 *   This plugin throws on non-OK or non-HTML navigation responses so `PrecacheFallbackPlugin`
 *   serves the matching precached `index.html` instead of rendering an upstream error page.
 */

import type { WorkboxPlugin } from "workbox-core/types.js"

/**
 * Rejects non-OK or non-HTML navigation responses so Workbox falls back to precached `index.html`.
 */
export function requireHTMLResponsePlugin(): WorkboxPlugin {
	return {
		fetchDidSucceed: async ({ response }) => {
			const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""

			if (!response.ok || !contentType.includes("text/html")) {
				throw new Error(`Unexpected navigation response: HTTP ${response.status} (${contentType || "no content-type"})`)
			}

			return response
		},
	}
}
