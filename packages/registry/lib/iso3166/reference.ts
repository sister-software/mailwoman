// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Per-country calling codes (E.164), ISO 4217 currencies, and dependency status
 * derived from Wikidata (`CC0-1.0`) and committed as a JSON fixture.
 */

import rawReference from "../artifacts/iso3166-1/reference.fixture.json" with { type: "json" }

/**
 * ISO 4217 currency reference entry for a country or territory.
 */
export interface CountryCurrencyReference {
	readonly isoCode: string
	readonly name?: string
	readonly symbol?: string
}

/**
 * Static country reference record keyed by uppercase ISO 3166-1 alpha-2 code.
 */
export interface CountryReferenceEntry {
	readonly callingCode?: number
	readonly currency?: CountryCurrencyReference
	/**
	 * `true` when the entity is a dependency or territory rather than a sovereign state.
	 */
	readonly dependency?: true
}

/**
 * Map of uppercase ISO 3166-1 alpha-2 codes to Wikidata-derived reference metadata.
 */
export const ISO3166_1_REFERENCE: Readonly<Record<string, CountryReferenceEntry>> = rawReference as Readonly<
	Record<string, CountryReferenceEntry>
>

/**
 * Looks up reference metadata for an ISO 3166-1 alpha-2 code (case-insensitive).
 */
export function lookupCountryReference(alpha2: string): CountryReferenceEntry | undefined {
	if (!/^[A-Za-z]{2}$/u.test(alpha2)) return undefined

	return ISO3166_1_REFERENCE[alpha2.toUpperCase()]
}
