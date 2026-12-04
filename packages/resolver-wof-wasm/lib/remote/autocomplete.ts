// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The autocomplete route's interface: the Worker answers `GET /v1/autocomplete?q=&limit=`
 *   over `candidate.db` prefix range probes.
 *
 *   A browser reads it through {@linkcode RemoteAutocompleteLookup}.
 */

/**
 * HTTP route path for prefix autocomplete on the gazetteer Worker.
 */
export const AUTOCOMPLETE_ROUTE = "/v1/autocomplete"

/**
 * Default suggestion count when `limit` is omitted.
 */
export const AUTOCOMPLETE_DEFAULT_LIMIT = 8

/**
 * Maximum suggestion count accepted by the autocomplete route.
 */
export const AUTOCOMPLETE_MAX_LIMIT = 10

/**
 * One prefix suggestion returned by `GET /v1/autocomplete`.
 */
export interface AutocompleteSuggestion {
	id: number
	/**
	 * The text inserted when the suggestion is picked.
	 */
	value: string
	/**
	 * Optional display label with disambiguating country context.
	 */
	label?: string
	placetype: string
	country?: string
	lat: number
	lon: number
}

/**
 * One answer from `GET /v1/autocomplete`.
 */
export interface AutocompleteRouteResponse {
	query: string
	suggestions: AutocompleteSuggestion[]
	attribution: string
	license: string
}

/**
 * Reads prefix suggestions from the gazetteer Worker without downloading FST binaries.
 *
 * A failed request throws, because an empty list would look like no matching place.
 */
export class RemoteAutocompleteLookup {
	readonly #routeURL: URL

	constructor(baseURL: URL) {
		this.#routeURL = new URL(AUTOCOMPLETE_ROUTE, baseURL)
	}

	async suggest(query: string, limit?: number): Promise<AutocompleteSuggestion[]> {
		const trimmed = query.trim()

		if (!trimmed) return []

		const url = new URL(this.#routeURL)

		url.searchParams.set("q", trimmed)

		if (typeof limit === "number") {
			url.searchParams.set("limit", String(limit))
		}

		const response = await fetch(url)

		if (!response.ok) throw new Error(`The autocomplete route answered ${response.status}`)

		const { suggestions } = (await response.json()) as AutocompleteRouteResponse

		return suggestions
	}
}
