// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Postcode prefix normalization and register scope formatting for Mailwoman-free
 * register triage and real-filing typo mining.
 */

import { isFrenchOverseasTerritory } from "@mailwoman/codex/fr"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"

/**
 * UPU and ISO country postcode prefixes allowed before numeric postcodes,
 * ordered longest-first within each country.
 */
const COUNTRY_UPU_POSTCODE_PREFIXES: Readonly<Record<string, readonly string[]>> = {
	AT: ["AT", "A"],
	BE: ["BE", "B"],
	CH: ["CH"],
	CZ: ["CZ"],
	DE: ["DE", "D"],
	DK: ["DK"],
	ES: ["ES", "E"],
	FI: ["FIN", "FI"],
	FR: ["FR", "F"],
	IT: ["IT", "I"],
	LI: ["FL", "LI"],
	LU: ["LU", "L"],
	LV: ["LV"],
	NL: ["NL"],
	NO: ["NO", "N"],
	PL: ["PL"],
	PT: ["PT", "P"],
	SE: ["SE", "S"],
	SI: ["SI"],
}

/**
 * Per-country scope formatters aligning stripped postcodes to the exact `key_postcode.scope`
 * representation stored by each installed national address register.
 */
const REGISTER_POSTCODE_SCOPE_FORMATTERS: Readonly<Record<string, (value: string) => string>> = {
	BR: (value) => (/^\d{8}$/u.test(value) ? `${value.slice(0, 5)}-${value.slice(5)}` : value),
	LV: (value) => (/^\d{4}$/u.test(value) ? `LV-${value}` : value),
	PL: (value) => (/^\d{5}$/u.test(value) ? `${value.slice(0, 2)}-${value.slice(2)}` : value),
	PT: (value) => (/^\d{7}$/u.test(value) ? `${value.slice(0, 4)}-${value.slice(4)}` : value),
}

const MAX_POSTCODE_PREFIX_STRIP_PASSES = 3

/**
 * Resolves the installed address-register country code for an ISO-2 country or French overseas territory.
 */
export function resolveAddressRegisterCountry(country: string): string {
	const upper = country.trim().toUpperCase()

	if (!upper.length) return "ZZ"

	if (isFrenchOverseasTerritory(upper)) return "FR"

	return upper
}

/**
 * Strips one or more leading UPU or ISO country prefixes (`FI-FI-62200`, `L-L-8301`,
 * `FL-9490`, `B3001`, `N7014`, `LV3007`) from a numeric-leading postcode.
 */
export function stripCountryPostcodePrefix(country: string, postcode: string): string {
	const registerCountry = resolveAddressRegisterCountry(country)
	const compact = postcode.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (!compact.length) return ""

	const knownPrefixes = COUNTRY_UPU_POSTCODE_PREFIXES[registerCountry]
	const prefixes = knownPrefixes ?? [registerCountry]
	const allowUnhyphenated = knownPrefixes != null

	let candidate = compact
	let strippedAny = false

	for (let pass = 0; pass < MAX_POSTCODE_PREFIX_STRIP_PASSES; pass++) {
		let matched = false

		for (const prefix of prefixes) {
			if (candidate.startsWith(`${prefix}-`)) {
				candidate = candidate.slice(prefix.length + 1)
				matched = true
				strippedAny = true

				break
			}

			if (allowUnhyphenated && candidate.startsWith(prefix) && /^\d/u.test(candidate.slice(prefix.length))) {
				candidate = candidate.slice(prefix.length)
				matched = true
				strippedAny = true

				break
			}
		}

		if (!matched) break
	}

	return strippedAny && /^\d/u.test(candidate) ? candidate : compact
}

/**
 * Reports whether `text` contains a doubled country postcode prefix
 * (such as `L-L-8301`, `FI-FI-62200`, or `CH-CH-2001`) for `country`.
 */
export function hasDoubledCountryPostcodePrefix(country: string, text: string): boolean {
	const registerCountry = resolveAddressRegisterCountry(country)
	const prefixes = COUNTRY_UPU_POSTCODE_PREFIXES[registerCountry] ?? [registerCountry]
	const alternation = prefixes.join("|")
	const doubledRe = new RegExp(`(?:^|[\\s,;(/])(?:${alternation})-(?:${alternation})-\\d`, "iu")

	return doubledRe.test(text)
}

/**
 * Normalizes a written or register postcode into its compact alphanumeric core
 * after stripping hyphenated, doubled, and unhyphenated UPU country prefixes.
 */
export function postcodeComparisonCore(country: string, postcode: string): string {
	const registerCountry = resolveAddressRegisterCountry(country)
	const stripped = stripCountryPostcodePrefix(registerCountry, postcode)

	if (!stripped.length) return ""

	const keyed = addressPostcodeKey(registerCountry, stripped) ?? stripped

	return keyed.replaceAll(/[^A-Z0-9]/gu, "")
}

/**
 * Normalizes a postcode to the exact `key_postcode.scope` key used by `country`'s installed register.
 *
 * Strips hyphenated, doubled, and unhyphenated UPU prefixes (`FI-FI-62200`, `FL-9490`,
 * `L-L-8301`, `B3001`, `N7014`, `LV3007`) and restores country-specific register formatting
 * (`LV-3007` in Latvia, `44-100` in Poland, `4050-127` in Portugal, `20071-003` in Brazil).
 */
export function normalizeAddressRegisterPostcodeScope(country: string, postcode: string): string {
	const registerCountry = resolveAddressRegisterCountry(country)
	const stripped = stripCountryPostcodePrefix(registerCountry, postcode)

	if (!stripped.length) return ""

	const keyed = addressPostcodeKey(registerCountry, stripped) || foldKeyText(stripped).replaceAll(" ", "")
	const formatter = REGISTER_POSTCODE_SCOPE_FORMATTERS[registerCountry]

	return formatter != null ? formatter(keyed) : keyed
}
