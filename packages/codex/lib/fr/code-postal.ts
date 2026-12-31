// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   French postcodes (code postal): the branded type and shape, plus normalization rules.
 *
 *   The module maps the first two digits to a département.
 *   Of the three systems, this is the postcode-to-admin prior with the fewest exceptions.
 *
 *   The informative contrast across `us/zipcode.ts`, `de/postleitzahl.ts`, and here:
 *
 *   - A US ZIP's first digit maps to a loose band of states.
 *   - A German PLZ's first digit maps to a Leitzone that crosses Bundesland borders.
 *   - A French code postal's first two digits are the département number directly
 *     (`75008` → 75, Paris; `13001` → 13, Bouches-du-Rhône).
 *     The French prefix identifies the admin unit directly.
 *     The région follows from the département.
 *     This is the tightest of the three priors.
 *
 *   The exceptions are the interesting part: Corsica shares prefix `20` across two
 *   départements (`2A` Corse-du-Sud / `2B` Haute-Corse, resolved by the rest of the code),
 *   and the overseas DOM use a three-digit prefix (`971`–`976`).
 *   `departementOfCodePostal` handles both.
 *
 *   Two further real-world caveats it doesn't try to model: a handful of communes sit
 *   under a neighboring département's code (e.g. some `05`/`04` border villages),
 *   and a cedex code can include a large-volume-mail prefix that differs from the
 *   geographic one — both rare enough to leave to the gazetteer.
 */

import type { Tagged } from "type-fest"

import { departementInfo, type DepartementCode, type DepartementInfo } from "#fr/departement"
import { FR_REGIONS, type FrenchRegionInfo } from "#fr/region"

/**
 * A French postcode: five digits (`75008`).
 *
 * Same shape as a US ZIP or a German PLZ.
 * The shape by itself doesn't disambiguate the country.
 *
 * @category Postal
 * @type string
 * @title Code postal
 * @pattern ^\d{5}$
 */
/**
 * Postcode at which Corsica splits between departments 2A (Corse-du-Sud) and 2B (Haute-Corse).
 *
 * Both share the 20xxx range, so the numeric boundary is the only way to tell them apart.
 */
const CORSICA_2A_2B_BOUNDARY = 20_200

export type CodePostal = Tagged<string, "CodePostal">

/**
 * The code-postal shape: exactly five digits.
 */
export const CODE_POSTAL_PATTERN = /^\d{5}$/

/**
 * Normalize a code-postal surface form to the bare five digits: strip an `F-` country
 * courtesy prefix and surrounding whitespace (`F-75008` → `75008`).
 *
 * @returns Null if the result isn't five digits.
 */
export function normalizeCodePostal(raw: unknown): CodePostal | null {
	if (typeof raw !== "string") return null
	const s = raw.trim().toUpperCase().replace(/^F-/, "")

	return CODE_POSTAL_PATTERN.test(s) ? (s as CodePostal) : null
}

/**
 * Type-predicate for a (normalized) French postcode.
 */
export function isCodePostal(input: unknown): input is CodePostal {
	return typeof input === "string" && CODE_POSTAL_PATTERN.test(input)
}

/**
 * The département code a postcode belongs to.
 *
 * The clean rule plus its two exceptions:
 *
 * - `20xxx` → Corsica.
 *   The split is by the rest of the code: roughly `20000`–`20199` → `2A` (Ajaccio side),
 *   `20200`+ → `2B` (Bastia side).
 *   Approximate at the boundary, exact for the bulk.
 * - `970`–`976`xx → an overseas DOM, keyed by the three-digit prefix (`971`–`974`, `976`).
 * - Otherwise the first two digits are the département number.
 *
 * @returns Null for a prefix with no département (e.g. `975`/`977`/`98x` collectivities, or a malformed code).
 */
export function departementOfCodePostal(codePostal: unknown): DepartementCode | null {
	const cp = normalizeCodePostal(codePostal)

	if (!cp) return null

	if (cp.startsWith("20")) {
		// Corsica: prefix 20 covers both départements; the numeric value splits them.
		return Number(cp) < CORSICA_2A_2B_BOUNDARY ? "2A" : "2B"
	}

	if (cp.startsWith("97") || cp.startsWith("98")) {
		// Overseas: three-digit prefix.
		// Only the five DOM are départements.
		const dom = cp.slice(0, 3)

		return departementInfo(dom) ? (dom as DepartementCode) : null
	}

	const dd = cp.slice(0, 2)

	return departementInfo(dd) ? (dd as DepartementCode) : null
}

/**
 * The full département record a postcode resolves to (name + région), or null.
 */
export function departementForCodePostal(codePostal: unknown): DepartementInfo | null {
	return departementInfo(departementOfCodePostal(codePostal))
}

/**
 * French overseas five-digit postcodes whose territory differs from the surrounding three-digit prefix.
 *
 * Saint-Barthélemy (`97133`) and Saint-Martin (`97150`) sit inside Guadeloupe's `971xx` prefix
 * while holding their own ISO 3166-1 alpha-2 codes (`BL` and `MF`).
 */
const FR_OVERSEAS_EXACT_POSTCODES: Readonly<Record<string, string>> = {
	"97133": "BL",
	"97150": "MF",
}

/**
 * Three-digit French postcode prefix → ISO 3166-1 alpha-2 code for overseas departments and collectivities.
 *
 * Every French overseas address writes `FRANCE` on its country line under La Poste and UPU rules,
 * while Who's On First and GeoNames file those territories under their own ISO 3166-1 alpha-2 codes.
 * Monaco (`980xx`) is a separate sovereign state in a postal union
 * rather than a French territory and stays out.
 */
export const FR_OVERSEAS_POSTCODE_PREFIX_COUNTRIES: Readonly<Record<string, string>> = {
	"971": "GP",
	"972": "MQ",
	"973": "GF",
	"974": "RE",
	"975": "PM",
	"976": "YT",
	"984": "TF",
	"986": "WF",
	"987": "PF",
	"988": "NC",
}

/**
 * The ISO 3166-1 alpha-2 codes of the five French overseas departments (DOM) included
 * in France's Base Adresse Nationale national extract (`address-points-fr.db`).
 */
export const FR_OVERSEAS_DOM_COUNTRIES = ["GP", "MQ", "GF", "RE", "YT"] as const

const FR_OVERSEAS_TERRITORY_SET: ReadonlySet<string> = new Set([
	...Object.values(FR_OVERSEAS_EXACT_POSTCODES),
	...Object.values(FR_OVERSEAS_POSTCODE_PREFIX_COUNTRIES),
])

/**
 * Reports whether an ISO 3166-1 alpha-2 code identifies a French overseas department
 * or collectivity whose La Poste / UPU country line is written as France.
 */
export function isFrenchOverseasTerritory(iso2: string): boolean {
	return FR_OVERSEAS_TERRITORY_SET.has(iso2.trim().toUpperCase())
}

/**
 * Returns the ISO 3166-1 alpha-2 territory code for an overseas French postcode
 * (`97xxx` or `984`/`986`–`988`), or `null` for a metropolitan postcode (`01000`–`95999`),
 * Monaco (`980xx`), or a non-code string.
 */
export function overseasCountryOfCodePostal(codePostal: unknown): string | null {
	const cp = normalizeCodePostal(codePostal)

	if (!cp) return null

	return FR_OVERSEAS_EXACT_POSTCODES[cp] ?? FR_OVERSEAS_POSTCODE_PREFIX_COUNTRIES[cp.slice(0, 3)] ?? null
}

/**
 * Returns the overseas ISO 3166-1 alpha-2 territory code when `country` is France (`FR`)
 * and `codePostal` lies in an overseas French postcode range (`97xxx` or `984`/`986`–`988`).
 *
 * Returns `null` for any other country or for metropolitan French postcodes.
 */
export function overseasTerritoryForCountry(country: string | null | undefined, codePostal: unknown): string | null {
	if (country?.trim().toUpperCase() !== "FR") return null

	return overseasCountryOfCodePostal(codePostal)
}

/**
 * The région a postcode resolves to, via its département; null if the code maps to no département.
 */
export function regionForCodePostal(codePostal: unknown): FrenchRegionInfo | null {
	const dep = departementForCodePostal(codePostal)

	return dep ? FR_REGIONS[dep.region] : null
}
