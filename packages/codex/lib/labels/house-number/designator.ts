// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Countries that mark a street-trailing house number with an explicit designator word,
 * and the rules that separate the designator from the street name and bare number.
 *
 * Indonesian addressing writes the house number after the thoroughfare with `No.` or `Nomor`
 * (for example `Jalan Merdeka No. 19`, `Jalan Ahmad Akuan no.337`, `Jalan Teuku Umar nomor 57`).
 * When a sequence labeler leaves the designator or the whole `No. <N>` tail inside `street`,
 * address-point and street-centroid lookups probe the wrong street key and skip rooftop lookup.
 *
 * Other countries use `No.` inside thoroughfare names (`County Road No. 5`)
 * or sub-building designators (`Flat No. 4`), so street-tail splitting applies only here.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/idnEn.pdf UPU Indonesia addressing profile}
 */

/**
 * Designator prefixes stored in pre-existing Indonesian OSM extracts (`no. `, `no.`, `no `, `nomor `).
 */
export const ID_HOUSE_NUMBER_DESIGNATOR_PREFIXES: readonly string[] = ["no. ", "no.", "no ", "nomor "]

/**
 * Countries whose postal convention marks a trailing house number after the street with `No.`/`Nomor`.
 */
export const CITED_STREET_HOUSE_NUMBER_DESIGNATOR_COUNTRIES: Readonly<Record<string, string>> = {
	ID: "UPU Indonesia addressing profile (`Jalan ... No. <N>`)",
}

/**
 * Pattern for an Indonesian house-number designator followed by a non-empty value.
 *
 * Requires whitespace or a period after `no` so words such as `north` stay intact.
 * Requires trailing non-whitespace so a bare `No.` never collapses to empty.
 */
const LEADING_HOUSE_NUMBER_DESIGNATOR = /^(?:(?:nom[oe]r|no)\.?\s+|no\.\s*)(?=\S)/iu

/**
 * Pattern for a street span ending with a house-number designator and a value with a digit.
 *
 * The street stem matches non-greedily so compound Indonesian premise numbers with a second `No.`
 * (such as `Griya Cahaya Masannang 1 No. blok g no. 6`) split at the first marker.
 */
const STREET_WITH_HOUSE_NUMBER = /^(.+?)\s+(?:nom[oe]r\.?\s+|no\.\s*|no\s+)(.+)$/iu

/**
 * Pattern for a street span ending with a house-number designator and an optional prefix,
 * used when a separate `house_number` span already follows the street in the parse tree.
 */
const STREET_WITH_TRAILING_DESIGNATOR = /^(.+?)\s+(?:nom[oe]r\.?|no\.?)(?:\s+(.+))?$/iu

const HAS_DIGIT = /\d/u

/**
 * Returns whether `country` marks street-trailing house numbers with an explicit `No.`/`Nomor` designator.
 */
export function usesStreetHouseNumberDesignator(country: string): boolean {
	return Object.hasOwn(CITED_STREET_HOUSE_NUMBER_DESIGNATOR_COUNTRIES, country.trim().toUpperCase())
}

/**
 * Strips a leading `No.`/`no`/`nomor`/`nomer` designator from a house number when a value follows it.
 */
export function stripLeadingHouseNumberDesignator(number: string): string {
	return number.trim().replace(LEADING_HOUSE_NUMBER_DESIGNATOR, "").trim()
}

/**
 * Splits a trailing `No. <N>`, `no.<N>`, or `Nomor <N>` house number off a street span.
 *
 * Returns `null` without a designator, a non-empty street stem, or a digit in the tail.
 */
export function splitStreetHouseNumberDesignator(street: string): { street: string; number: string } | null {
	const trimmed = street.trim()
	const match = STREET_WITH_HOUSE_NUMBER.exec(trimmed)

	if (!match?.[1] || !match[2]) return null

	const stem = match[1].replace(/[,\s]+$/u, "").trim()
	const number = match[2].trim()

	if (!stem || !number || !HAS_DIGIT.test(number)) return null

	return { street: stem, number }
}

/**
 * Splits a trailing `No.`/`Nomor` designator (and any partial house-number prefix after it)
 * off a street span that sits immediately before a parsed `house_number` node.
 *
 * Returns `null` when the street has no trailing designator or would collapse to empty.
 */
export function splitStreetTrailingHouseNumberPrefix(street: string): { street: string; numberPrefix: string } | null {
	const trimmed = street.trim()
	const match = STREET_WITH_TRAILING_DESIGNATOR.exec(trimmed)

	if (!match?.[1]) return null

	const stem = match[1].replace(/[,\s]+$/u, "").trim()

	if (!stem) return null

	return { street: stem, numberPrefix: match[2]?.trim() ?? "" }
}
