// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A Workbox plugin that refuses SPA HTML fallbacks answered with HTTP 200 for static
 *   asset requests (such as hashed `/assets/*.js` chunks deleted by a newer deploy).
 *
 *   Without this check, `not_found_handling = "single-page-application"` returns
 *   `index.html` with status 200 for missing chunks, and a `CacheFirst` route would
 *   store that HTML under the missing script's URL.
 */

import type { WorkboxPlugin } from "workbox-core/types.js"

const HTTP_NOT_FOUND = 404

function isHTMLResponse(response: Response): boolean {
	const contentType = response.headers.get("content-type")

	return typeof contentType === "string" && contentType.toLowerCase().includes("text/html")
}

/**
 * Rejects `text/html` responses on non-document asset routes, converting them to 404
 * and refusing to cache them.
 */
export function rejectHTMLFallbackPlugin(): WorkboxPlugin {
	return {
		fetchDidSucceed: async ({ response }) => {
			if (isHTMLResponse(response)) {
				return new Response(null, {
					status: HTTP_NOT_FOUND,
					statusText: "Asset missing (SPA HTML fallback rejected)",
				})
			}

			return response
		},
		cacheWillUpdate: async ({ response }) => (isHTMLResponse(response) ? null : response),
	}
}
