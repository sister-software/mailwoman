// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Country-reference annotator powered by `@mailwoman/registry/iso3166/reference` (Wikidata CC0-1.0).
 */

import { lookupCountryReference } from "@mailwoman/registry/iso3166/reference"

import type { AnnotationSet, Annotator } from "#index"

const REGIONAL_INDICATOR_BASE = 0x1_f1_e6
const A_UPPER = "A".charCodeAt(0)

function regionalIndicatorFlag(alpha2: string): string {
	const code = alpha2.toUpperCase()

	if (!/^[A-Z]{2}$/u.test(code)) return ""

	return String.fromCodePoint(...[...code].map((c) => REGIONAL_INDICATOR_BASE + c.charCodeAt(0) - A_UPPER))
}

/**
 * Fills `iso3166`, `flag`, `callingCode`, and `currency` from a resolved ISO 3166-1 alpha-2 code.
 *
 * Abstains on anything that isn't two ASCII letters.
 */
export const countryReferenceAnnotator: Annotator = ({ countryCode }): Partial<AnnotationSet> => {
	if (!countryCode || !/^[A-Za-z]{2}$/u.test(countryCode)) return {}

	const alpha2 = countryCode.toUpperCase()
	const ref = lookupCountryReference(alpha2)
	const flag = regionalIndicatorFlag(alpha2)

	return {
		iso3166: { alpha2, alpha3: null, numeric: null },
		flag: flag || null,
		callingCode: ref?.callingCode ?? null,
		currency: ref?.currency
			? { isoCode: ref.currency.isoCode, name: ref.currency.name ?? null, symbol: ref.currency.symbol ?? null }
			: null,
	}
}
