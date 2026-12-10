// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The autocomplete route's interface: the Worker answers `GET /v1/autocomplete`.
 *
 * It reads `.anct`, `candidate.db`, schema v2 street tables, address layers, and landmarks.
 *
 * A browser reads it through {@linkcode RemoteAutocompleteLookup}.
 */

import type { UnifiedAutocompleteKind } from "@mailwoman/resolver/autocomplete"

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
	 * Optional display label with disambiguating parent and country context.
	 */
	label?: string
	/**
	 * Concise parent hierarchy / disambiguation subtitle (for example `"New York, United States"`).
	 */
	subtitle?: string
	/**
	 * High-level entity kind for UI badges and target handling.
	 */
	kind?: UnifiedAutocompleteKind
	placetype: string
	country?: string
	lat: number
	lon: number
	/**
	 * Optional prominence score used to blend places with landmarks and streets.
	 */
	rank?: number
	/**
	 * Matched exonym or native-script alias when distinct from the primary display name.
	 */
	matchedAlias?: string
	/**
	 * Dataset or layer source identifier that produced the suggestion.
	 */
	source?: string
	/**
	 * Whether selecting this suggestion resolves directly (`"select"`) or refines the query (`"refine"`).
	 */
	action?: "select" | "refine"
}

/**
 * Query options for {@linkcode RemoteAutocompleteLookup.suggest} and Worker RPC `autocomplete`.
 */
export interface AutocompleteQueryOptions {
	limit?: number
	/**
	 * Optional viewport center bias (`{ lat, lon }`).
	 */
	near?: { lat: number; lon: number }
	/**
	 * Optional map zoom level governing viewport distance-decay tightness.
	 */
	zoom?: number
	/**
	 * Optional ISO 3166-1 alpha-2 country bias.
	 */
	country?: string
	/**
	 * Optional `#3515` retrieval source order (`registers-first`, `osm-first`, `osm-first-strict`).
	 */
	sourceOrder?: string
	/**
	 * Optional abort signal cancelling superseded in-flight HTTP requests.
	 */
	signal?: AbortSignal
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

	async suggest(query: string, limitOrOptions?: number | AutocompleteQueryOptions): Promise<AutocompleteSuggestion[]> {
		const trimmed = query.trim()

		if (!trimmed) return []

		const options: AutocompleteQueryOptions =
			typeof limitOrOptions === "number" ? { limit: limitOrOptions } : (limitOrOptions ?? {})

		const url = new URL(this.#routeURL)

		url.searchParams.set("q", trimmed)

		if (typeof options.limit === "number") {
			url.searchParams.set("limit", String(options.limit))
		}

		if (options.near && Number.isFinite(options.near.lat) && Number.isFinite(options.near.lon)) {
			url.searchParams.set("near", `${options.near.lat.toFixed(4)},${options.near.lon.toFixed(4)}`)
		}

		if (typeof options.zoom === "number" && Number.isFinite(options.zoom)) {
			url.searchParams.set("zoom", String(Math.round(options.zoom)))
		}

		if (options.country?.trim()) {
			url.searchParams.set("country", options.country.trim().toUpperCase())
		}

		if (options.sourceOrder?.trim()) {
			url.searchParams.set("sourceOrder", options.sourceOrder.trim())
		}

		const response = await fetch(url, options.signal ? { signal: options.signal } : undefined)

		if (!response.ok) throw new Error(`The autocomplete route answered ${response.status}`)

		const { suggestions } = (await response.json()) as AutocompleteRouteResponse

		return suggestions
	}
}
