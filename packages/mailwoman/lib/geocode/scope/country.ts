// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Framework-free country-scope policy shared by parse, geocode and registry commands.
 */

import type { DefaultCountry } from "@mailwoman/core/resolver"

/**
 * Whether the locale's country scopes the resolver.
 *
 * - `"auto"`: it scopes unless the address shows evidence of another country.
 * - `"locale"`: it always scopes, as a default country the caller stated does.
 * - `"none"`: it never scopes.
 */
export type CountryScope = "auto" | "locale" | "none"

/**
 * ISO-3166 country inferred from a BCP-47 locale's final two-letter region subtag.
 */
export function localeToCountry(locale: string | null): string | null {
	if (!locale) return null

	const parts = locale.split("-")
	const region = parts.length > 1 ? parts.at(-1) : null

	return region && /^[A-Za-z]{2}$/u.test(region) ? region.toUpperCase() : null
}

/**
 * The resolver country scope for an invocation, tagged with where it came from.
 *
 * An explicit `defaultCountry` outranks locale policy and is a `"caller"` scope;
 * `"none"` disables the scope.
 * A country read off the locale's region subtag is `"inferred"` under `"auto"`,
 * so evidence in the address may withhold it.
 *
 * Under `"locale"` the caller chose that country for every input, so it is a `"caller"` scope.
 */
export function resolverDefaultCountry(options: {
	defaultCountry?: string
	locale?: string
	countryScope?: CountryScope
}): DefaultCountry | null {
	if (options.defaultCountry === "none") return null

	if (options.defaultCountry) return { country: options.defaultCountry, source: "caller" }

	if (options.countryScope === "none") return null

	const inferred = localeToCountry(options.locale ?? null)

	return inferred ? { country: inferred, source: options.countryScope === "locale" ? "caller" : "inferred" } : null
}

/**
 * Returns the resolver country scope for one input.
 *
 * Withholds a locale-derived scope when the input routed to another script family.
 * An explicit `defaultCountry` still applies.
 */
export function scopedDefaultCountry(
	options: {
		defaultCountry?: string
		locale?: string
		countryScope?: CountryScope
	},
	routedAway: boolean
): DefaultCountry | null {
	return routedAway && !options.defaultCountry ? null : resolverDefaultCountry(options)
}
