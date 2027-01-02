// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Country flag emoji helper derived from ISO 3166-1 alpha-2 Regional Indicator Symbols.
 *
 * Calling code, currency, and dependency status live in `@mailwoman/registry/iso3166/reference`
 * (Wikidata CC0-1.0), and `countryReferenceAnnotator` lives in `@mailwoman/annotations/country-reference`.
 */

import { isAlpha2CodeShape } from "#country/country"

const REGIONAL_INDICATOR_BASE = 0x1_f1_e6
const A_UPPER = "A".charCodeAt(0)

/**
 * The flag emoji for an ISO 3166-1 alpha-2 country code, formed from the two
 * Regional Indicator Symbols (`US` → 🇺🇸).
 *
 * @returns `""` for anything that's not two ASCII letters.
 */
export function countryFlag(alpha2: string): string {
	const code = alpha2.toUpperCase()

	if (!isAlpha2CodeShape(code)) return ""

	return String.fromCodePoint(...[...code].map((c) => REGIONAL_INDICATOR_BASE + c.charCodeAt(0) - A_UPPER))
}
