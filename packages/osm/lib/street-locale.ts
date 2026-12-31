// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The countries the OSM rooftop build has an extract for, and the street locale each folds under.
 *
 *   The locale comes from `streetLocaleForCountry` in `@mailwoman/resolver-wof-sqlite/labels/street`,
 *   which the reader also calls, so a build and a query fold one street to one key.
 */

import { createStreetLocaleRegistry, type StreetLocale } from "@mailwoman/resolver-wof-sqlite/labels/street"

/**
 * The countries with an OSM rooftop extract, in ISO 3166-1 alpha-2.
 *
 * AU's G-NAF register lives under `db/address-points/address-points-au.db`,
 * served by `NationalRegisterDatabaseProvider` ahead of this provider.
 * The `au` entry stays registered here for OpenStreetMap builds and fallback on older data roots.
 */
// country-branch: the list records which countries have a built extract,
// a fact about the data root's contents.
// A read of the layer catalog's OpenStreetMap address-point artifacts would replace it.
const OSM_EXTRACT_COUNTRIES = ["gb", "nz", "au", "fr", "de", "nl", "ca", "pl", "vn", "id", "pk"] as const

const registry = createStreetLocaleRegistry(
	OSM_EXTRACT_COUNTRIES,
	"Build its OSM rooftop extract and add it to OSM_EXTRACT_COUNTRIES."
)

/**
 * The street locale an OSM extract country folds under.
 *
 * @throws For a country without an OSM extract.
 */
export function streetLocaleForOSMCountry(countryCode: string): StreetLocale {
	return registry.localeFor(countryCode)
}

/**
 * The countries with an OSM rooftop extract, for CLI validation and help text.
 */
export function supportedOSMCountries(): string[] {
	return registry.supported()
}
