// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Wire types for `GET /v1/autocomplete` shared across Workers, Node, browser runtimes,
 * and `@mailwoman/maplibre-geocoder`.
 */

/**
 * Entity classification values for unified worldwide autocomplete suggestions.
 */
const UNIFIED_AUTOCOMPLETE_KINDS = [
	"place",
	"street",
	"intersection",
	"address",
	"postcode",
	"landmark",
	"poi",
] as const

/**
 * High-level entity classification for unified worldwide autocomplete suggestions.
 */
export type UnifiedAutocompleteKind = (typeof UNIFIED_AUTOCOMPLETE_KINDS)[number]

/**
 * One prefix suggestion returned by `GET /v1/autocomplete`.
 */
export interface AutocompleteSuggestion {
	id: number
	/**
	 * Text inserted into the input field when picked.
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
