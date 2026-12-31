// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The support targets: each country, input language, and script Mailwoman tests and treats
 * misses on as bugs, subject to the license's as-is disclaimer rather than a warranty or SLA.
 *
 * The rows live in `./support/targets.json`, so the docs site and non-TypeScript
 * readers see the same declaration.
 * Inside a target's depth, a wrong parse, a miss, or a missing corpus is an engineering bug.
 *
 * Below that depth, the result leaves deeper components unresolved rather than guessing.
 *
 * A target's evidence is every gauntlet case in its country whose letters are all in its input script.
 * The repository check `support-targets` validates every code against `@mailwoman/registry`,
 * refuses a target whose evidence holds no passing case, and reports each failing case as an open bug.
 */

import type { CountryISO2 } from "#country/codes"

import declaration from "./support/targets.json" with { type: "json" }

/**
 * The components a support target can cover, from the deepest to the shallowest.
 */
export const SUPPORT_DEPTHS = ["address-point", "street", "postcode", "locality", "region", "country"] as const

export type SupportDepth = (typeof SUPPORT_DEPTHS)[number]

/**
 * One support target.
 */
export interface SupportTarget {
	/**
	 * The ISO 3166-1 alpha-2 country the address is in, such as `US`.
	 */
	country: CountryISO2
	/**
	 * The BCP 47 language and script of the text the user types, such as `ja-Jpan`.
	 */
	input: string
	/**
	 * ISO 15924 scripts allowed in a name span, such as a restaurant's name,
	 * inside an otherwise `input`-script address.
	 */
	embeddedNameScripts: readonly string[]
	/**
	 * The deepest component covered by the support target.
	 */
	depth: SupportDepth
}

/**
 * Every support target, in declaration order.
 */
export const SUPPORT_TARGETS = declaration.targets as readonly SupportTarget[]

/**
 * The support targets for addresses in one country.
 */
export function supportTargetsFor(country: string): SupportTarget[] {
	return SUPPORT_TARGETS.filter((target) => target.country === country)
}
