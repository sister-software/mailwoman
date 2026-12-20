// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Country matching utilities for address parsing.
 *
 * Uses ISO 3166-1 names/codes from {@link ./names.ts} and {@link ./codes.ts},
 * then adds common address spellings (endonyms and abbreviations).
 *
 * Includes {@link matchCountry}, in the same style as other codex matchers.
 */

import { Alpha3ToCountryRecord, CountryISO2 } from "#country/codes"
import type { CountryName } from "#country/names"
import { matchSubdivisionIn } from "#country/subdivision"
import { foldName } from "#names/normalize"

/**
 * Common address spellings by ISO alpha-2.
 *
 * First item is the preferred display form.
 * The matcher ignores case.
 *
 * This is a curated subset.
 * ISO names and codes still cover all countries.
 */
export const COUNTRY_SURFACE_FORMS = {
	US: ["United States", "USA", "US", "U.S.A.", "U.S.", "United States of America", "America"],
	DE: ["Germany", "Deutschland", "DE", "GER", "Federal Republic of Germany"],
	FR: ["France", "FR", "FRA", "French Republic"],
	GB: ["United Kingdom", "UK", "Great Britain", "Britain", "GB", "U.K."],
	ES: ["Spain", "España", "Espana", "ES", "ESP"],
	IT: ["Italy", "Italia", "IT", "ITA"],
	NL: ["Netherlands", "Nederland", "The Netherlands", "Holland", "NL", "NLD"],
	CA: ["Canada", "CA", "CAN"],
	AU: ["Australia", "AU", "AUS"],
	NZ: ["New Zealand", "NZ", "Aotearoa"],
	CH: ["Switzerland", "Schweiz", "Suisse", "Svizzera", "CH"],
	AT: ["Austria", "Österreich", "Osterreich", "AT"],
	BE: ["Belgium", "België", "Belgique", "BE"],
	IE: ["Ireland", "Éire", "IE", "IRL"],
	MX: ["Mexico", "México", "MX", "MEX"],
	BR: ["Brazil", "Brasil", "BR", "BRA"],
	JP: ["Japan", "日本", "Nippon", "JP", "JPN"],
	// `ROM` was Romania's alpha-3 until ISO replaced it with `ROU` in 2002.
	// The ISO table lists `ROU`, and the retired code stays resolvable here
	// because address data outlives a standard's revisions.
	RO: ["Romania", "RO", "ROU", "ROM"],
	MN: ["Mongolia", "Монгол Улс", "Монгол", "MN", "MNG"],
	KG: ["Kyrgyzstan", "Кыргызстан", "Кыргыз Республикасы", "KG", "KGZ"],
	UZ: ["Uzbekistan", "O'zbekiston", "Oʻzbekiston", "Ўзбекистон", "Узбекистан", "UZ", "UZB"],
	ET: ["Ethiopia", "ኢትዮጵያ", "ET", "ETH"],
	VN: ["Vietnam", "Việt Nam", "Viet Nam", "VN", "VNM"],
} as const satisfies Partial<Record<CountryISO2, readonly string[]>>

export type CountrySurfaceISO2 = keyof typeof COUNTRY_SURFACE_FORMS

/**
 * Abbreviations a country's own government or postal users write, outside ISO 3166.
 *
 * The matcher reads these and the corpus renderers leave them out.
 * This table leaves out sporting codes because they collide with ordinary words: `CHI`, `BAR`, `VAN`.
 */
export const COUNTRY_ABBREVIATIONS = {
	AE: ["UAE", "U.A.E."],
	CD: ["DRC"],
	CN: ["PRC"],
	FM: ["FSM"],
	HK: ["HKSAR"],
	KP: ["DPRK"],
	KR: ["ROK"],
	MH: ["RMI"],
	MP: ["CNMI"],
	PG: ["PNG"],
	SA: ["KSA"],
	VI: ["USVI", "U.S.V.I."],
	ZA: ["RSA"],
} as const satisfies Partial<Record<CountryISO2, readonly string[]>>

/**
 * Alpha-2 -> canonical English country name.
 */
export const ISO2_TO_NAME: ReadonlyMap<string, CountryName> = new Map(
	Object.entries(CountryISO2).map(([name, code]) => [code as string, name as CountryName])
)

/**
 * Maps known country text (name/form/alpha-2/alpha-3) to alpha-2.
 *
 * Built once at module load.
 * Stores lowercase keys and {@link foldName}-folded keys, so accents/punctuation still match.
 *
 * Includes ISO names/codes plus curated surface forms.
 * On collisions, curated surface forms win.
 */
export const COUNTRY_LOOKUP: ReadonlyMap<string, string> = (() => {
	const out = new Map<string, string>()

	const put = (k: string, iso2: string) => {
		const key = k.trim().toLowerCase()

		if (key && !out.has(key)) {
			out.set(key, iso2)
		}

		const folded = foldName(k)

		if (folded && !out.has(folded)) {
			out.set(folded, iso2)
		}
	}

	// ISO base: canonical name and alpha-3.
	// Uncurated alpha-2 codes stay out of `COUNTRY_LOOKUP` because `isCountryToken` feeds
	// decode-time venue-head priors and `reconcileAdminPair` checks `matchCountry` on regions.
	// Callers that need every ISO 3166-1 alpha-2 code use `resolveCountryISO2`.
	for (const [name, code] of Object.entries(CountryISO2)) {
		put(name, code as string)
	}

	// Alpha-3 to alpha-2, e.g. "USA" -> "US".
	for (const [alpha3, name] of Object.entries(Alpha3ToCountryRecord)) {
		const iso2 = CountryISO2[name as keyof typeof CountryISO2]

		if (iso2) {
			put(alpha3, iso2)
		}
	}

	for (const [iso2, forms] of Object.entries(COUNTRY_ABBREVIATIONS)) {
		for (const form of forms) {
			put(form, iso2)
		}
	}

	// Curated surface forms override ISO entries on collision.
	for (const [iso2, forms] of Object.entries(COUNTRY_SURFACE_FORMS)) {
		for (const f of forms) {
			out.set(f.trim().toLowerCase(), iso2)

			const folded = foldName(f)

			if (folded) {
				out.set(folded, iso2)
			}
		}
	}

	return out
})()

/**
 * Check lookup by lowercase token first, then by folded token.
 */
function probeCountry(token: string): string | null {
	const direct = COUNTRY_LOOKUP.get(token.trim().toLowerCase())

	if (direct) return direct

	const folded = foldName(token)

	return folded ? (COUNTRY_LOOKUP.get(folded) ?? null) : null
}

/**
 * Result of a country match.
 *
 * Contains the alpha-2 code and canonical name.
 * It also records the matched input.
 */
export interface CountryMatch {
	iso2: string
	canonical: CountryName | undefined
	matched: string
}

/**
 * Resolve a token (surface form, name, alpha-2, or alpha-3) to a country.
 *
 * Case-, accent-, and punctuation-insensitive.
 * Returns null if unrecognized.
 *
 * Multi-word names must be passed as full phrases.
 */
export function matchCountry(token: string | null): CountryMatch | null {
	if (!token || typeof token !== "string") return null
	const iso2 = probeCountry(token)

	if (!iso2) return null

	return { iso2, canonical: ISO2_TO_NAME.get(iso2), matched: token.trim() }
}

/**
 * Resolves a country name, surface form, alpha-3, or any ISO 3166-1 alpha-2
 * code to its upper-case alpha-2 code.
 *
 * Unlike {@link matchCountry}, this accepts all 249 ISO 3166-1 alpha-2 codes via
 * {@link ISO2_TO_NAME} without expanding {@link COUNTRY_LOOKUP} for decode-time priors.
 *
 * @public
 */
export function resolveCountryISO2(token: string | null): string | null {
	if (!token || typeof token !== "string") return null

	const trimmed = token.trim()

	if (!trimmed) return null

	const direct = probeCountry(trimmed)

	if (direct) return direct

	if (/^[A-Za-z]{2}$/u.test(trimmed)) {
		const upper = trimmed.toUpperCase()

		if (ISO2_TO_NAME.has(upper)) return upper
	}

	return null
}

/**
 * Get a table key (ISO alpha-2) from a country field value.
 *
 * If value is 2 letters, treat it as a code directly.
 * This differs from {@link matchCountry}, which is stricter for free-form address text.
 *
 * Longer values are resolved through {@link matchCountry}.
 *
 * Returns undefined if unresolved.
 */
export function countryCodeForTable(country: string | null): string | null {
	const trimmed = country?.trim()

	if (!trimmed) return null

	if (trimmed.length === 2) return trimmed.toUpperCase()

	return matchCountry(trimmed)?.iso2 ?? null
}

/**
 * Normalize and validate an ISO 3166-1 alpha-2 code.
 *
 * Use this when input is expected to be a real country code.
 * For free-form country text, use {@link matchCountry}.
 */
export function formatAsCountryISO2(value: string): CountryISO2 {
	const code = value.trim().toUpperCase()

	if (!Object.values(CountryISO2).includes(code as CountryISO2)) {
		throw new TypeError(`expected an ISO 3166-1 alpha-2 country code, got ${value}`)
	}

	return code as CountryISO2
}

/**
 * Check whether value has the two-uppercase-letter country-code shape.
 *
 * This allows non-ISO values that still use that shape.
 *
 * Examples: `XK` (Kosovo in some systems), `ZZ` (unknown country placeholder).
 *
 * Use {@link formatAsCountryISO2} when ISO membership is required.
 */
export function isAlpha2CodeShape(value: unknown): value is string {
	return typeof value === "string" && /^[A-Z]{2}$/u.test(value)
}

/**
 * Case-insensitive check for any recognized country form.
 */
export function isCountryToken(token: unknown): boolean {
	return typeof token === "string" && probeCountry(token) !== null
}

/**
 * Preferred display forms for an alpha-2 code (canonical first).
 *
 * Returns empty array if none are curated.
 */
export function countrySurfaceForms(iso2: string): readonly string[] {
	return (COUNTRY_SURFACE_FORMS as Record<string, readonly string[]>)[iso2.toUpperCase()] ?? []
}

/**
 * Whether a country form is a two-letter code, with or without periods: `CA`, `US`, `U.K.`.
 *
 * A two-letter code also reads as a region abbreviation (`CA` is California's),
 * so `packages/corpus/AGENTS.md` keeps a rendered country to three or more characters.
 *
 * @public
 */
export function isTwoLetterCountryCode(form: string): boolean {
	return /^(?:[A-Za-z]\.?){2}$/u.test(form.trim())
}

/**
 * Options for {@linkcode countryRenderForms}.
 */
export interface CountryRenderFormsOptions {
	/**
	 * Include the country's bare ISO 3166-1 alpha-2 code (such as `CA` or `MX`)
	 * when it cannot match one of that country's own subdivision codes.
	 *
	 * Callers must pass `true` only when appending the country after an address that
	 * includes that same country's postcode, never on another country's address
	 * (where `CA` reads as California after a US address).
	 *
	 * @defaultValue `false`
	 */
	afterPostcode?: boolean
}

/**
 * The forms a corpus renderer writes for a country: its curated surface forms without
 * the two-letter codes ({@linkcode isTwoLetterCountryCode}), plus the country's bare
 * ISO 3166-1 alpha-2 code when `options.afterPostcode` is set and that code cannot
 * collide with one of the country's own subdivision codes (#3519).
 *
 * The matcher still reads every surface form, so a parsed `CA` resolves to Canada.
 */
export function countryRenderForms(iso2: string, options?: CountryRenderFormsOptions): readonly string[] {
	const code = iso2.trim().toUpperCase()

	const allowOwnAlpha2 =
		Boolean(options?.afterPostcode) && isAlpha2CodeShape(code) && matchSubdivisionIn(code, code) === null

	return countrySurfaceForms(code).filter(
		(form) => !isTwoLetterCountryCode(form) || (allowOwnAlpha2 && form.trim() === code)
	)
}
