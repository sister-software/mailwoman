// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The countries the BAN rooftop build has an extract for, and the street locale each folds under.
 *
 *   The locale comes from `streetLocaleForCountry` in `@mailwoman/resolver-wof-sqlite/labels/street`,
 *   which the reader also calls.
 *   This module stays apart from `region-database-provider.ts`, which opens the
 *   SQLite lookup, so the locale can be tested without a database.
 */

import { createStreetLocaleRegistry, type StreetLocale } from "@mailwoman/resolver-wof-sqlite/labels/street"

// country-branch: BAN is France's register, so this package's extract list holds one country.
// The built extracts' own manifests would replace the list.
/**
 * The countries with a BAN extract.
 * BAN is the French national register.
 */
const BAN_EXTRACT_COUNTRIES = ["fr"] as const

// country-branch: France's national BAN extract (`address-points-fr.db`) stores the five overseas
// departments (Guadeloupe, Martinique, Guyane, La Réunion, Mayotte) alongside metropolitan France.
const BAN_FR_DOM_COUNTRIES: ReadonlySet<string> = new Set(["gp", "mq", "gf", "re", "yt"])

const registry = createStreetLocaleRegistry(
	BAN_EXTRACT_COUNTRIES,
	"Build its BAN extract and add it to BAN_EXTRACT_COUNTRIES."
)

/**
 * Maps an ISO 3166-1 alpha-2 country code to the BAN extract country key that holds
 * its rows, or `null` when no BAN extract covers that country.
 *
 * The five French overseas departments (`gp`, `mq`, `gf`, `re`, `yt`) route to the shared `fr` extract.
 */
export function banExtractCountryFor(countryCode: string): string | null {
	const cc = countryCode.toLowerCase()

	if ((BAN_EXTRACT_COUNTRIES as readonly string[]).includes(cc)) return cc

	return BAN_FR_DOM_COUNTRIES.has(cc) ? "fr" : null
}

/**
 * The street locale a BAN extract country folds under.
 *
 * @throws For a country without a BAN extract.
 */
export function streetLocaleForBANCountry(countryCode: string): StreetLocale {
	return registry.localeFor(countryCode)
}

/**
 * The countries with a BAN extract, for CLI validation and provider filtering.
 */
export function supportedBANCountries(): string[] {
	return registry.supported()
}
