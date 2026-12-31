// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Convenience recognizer wrapper for the `route` family.
 *
 *   Kept separate from `#route` so importing `@mailwoman/recognizer/route` retains the
 *   family's compiled artifact and readers without pulling the WASM engine into bundles.
 */

import { createRecognizer } from "#index"
import { route } from "#route.generated"
import { type RouteSpan, type RouteSpansOptions, routeSpans } from "#route/readers"

let cachedRouteRecognizer: ReturnType<typeof createRecognizer<[typeof route]>> | null = null

/**
 * Recognizes non-overlapping route designator spans in `text`.
 *
 * Instantiates the `route`-family recognizer lazily on the first call.
 */
export function findRouteSpans(text: string, options: RouteSpansOptions = {}): RouteSpan[] {
	if (!text) return []

	cachedRouteRecognizer ??= createRecognizer([route])

	const result = cachedRouteRecognizer.recognize(text)

	return routeSpans(text, result.recognitions, options)
}
