// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact aggregation and truncation rules for unit-grade postal systems (`GB`, `NL`, `CA`, `IE`, `SG`).
 *
 * Unit-grade postal systems assign a distinct code to a single building or small delivery walk,
 * so full unit tables contain hundreds of thousands to millions of entries.
 * Compact postcode binaries aggregate unit records under a coarser postal prefix
 * (such as GB sector `SW1A1`, NL PC4 `1012`, CA FSA `M5V`, IE routing key `D02`, or SG sector `21`).
 *
 * Both the compact binary builder (`@mailwoman/postcode`) and the runtime anchor lookup
 * (`@mailwoman/neural`) derive truncated keys from this table so they stay in lockstep.
 */

import { UK_POSTCODE_PATTERN } from "#gb/postcode"
import { NL_PC4_LENGTH, NL_PC6_KEY_PATTERN } from "#nl/postcode"

/**
 * One country's unit-to-compact truncation rule.
 */
export interface CompactPostcodeRule {
	/**
	 * ISO 3166-1 alpha-2 country code.
	 */
	readonly country: string
	/**
	 * Pattern matching an unspaced, uppercased unit-grade postcode in this country.
	 */
	readonly unitPattern: RegExp
	/**
	 * Whether `unitPattern` identifies this country unambiguously without a country hint.
	 *
	 * Six-digit numeric Singapore postcodes collide with area-grade six-digit codes in
	 * other countries, so Singapore requires an explicit country scope.
	 */
	readonly unambiguousShape: boolean
	/**
	 * Truncates a matching unspaced, uppercased unit postcode to its compact aggregation key.
	 */
	readonly truncate: (compactUnit: string) => string
	/**
	 * Optional coarser district key tried when the compact key is absent (such as GB outward `SW1A`).
	 */
	readonly coarserKey?: (compactUnit: string) => string | null
}

/**
 * Result of truncating a unit-grade postcode to its compact key.
 */
export interface CompactPostcodeMatch {
	readonly country: string
	readonly key: string
	readonly coarserKey: string | null
}

const GB_UNIT_SUFFIX_LENGTH = 2
const GB_INWARD_LENGTH = 3
const CA_UNIT_PATTERN = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/u
const CA_FSA_LENGTH = 3
const IE_EIRCODE_PATTERN = /^(?:[ACDEFHKNPRTV-Y]\d{2}|D6W)[0-9ACDEFHKNPRTV-Y]{4}$/u
const IE_ROUTING_KEY_LENGTH = 3
/**
 * Six-digit numeric Singapore postcode shape (ambiguous without an explicit country scope).
 */
export const SG_POSTCODE_PATTERN = /^\d{6}$/u
const SG_SECTOR_LENGTH = 2

/**
 * Compact truncation rules keyed by ISO 3166-1 alpha-2 country code.
 */
export const COMPACT_POSTCODE_RULES: Readonly<Record<string, CompactPostcodeRule>> = {
	GB: {
		country: "GB",
		unitPattern: UK_POSTCODE_PATTERN,
		unambiguousShape: true,
		truncate: (unit) => unit.slice(0, -GB_UNIT_SUFFIX_LENGTH),
		coarserKey: (unit) => (unit.length > GB_INWARD_LENGTH ? unit.slice(0, -GB_INWARD_LENGTH) : null),
	},
	NL: {
		country: "NL",
		unitPattern: NL_PC6_KEY_PATTERN,
		unambiguousShape: true,
		truncate: (unit) => unit.slice(0, NL_PC4_LENGTH),
	},
	CA: {
		country: "CA",
		unitPattern: CA_UNIT_PATTERN,
		unambiguousShape: true,
		truncate: (unit) => unit.slice(0, CA_FSA_LENGTH),
	},
	IE: {
		country: "IE",
		unitPattern: IE_EIRCODE_PATTERN,
		unambiguousShape: true,
		truncate: (unit) => unit.slice(0, IE_ROUTING_KEY_LENGTH),
	},
	SG: {
		country: "SG",
		unitPattern: SG_POSTCODE_PATTERN,
		unambiguousShape: false,
		truncate: (unit) => unit.slice(0, SG_SECTOR_LENGTH),
	},
}

const UNAMBIGUOUS_RULES: readonly CompactPostcodeRule[] = Object.values(COMPACT_POSTCODE_RULES).filter(
	(rule) => rule.unambiguousShape
)

/**
 * Reports whether `country` (ISO 3166-1 alpha-2, case-insensitive) has a unit-to-compact truncation rule.
 */
export function isCompactablePostcodeCountry(country: string): boolean {
	return Object.hasOwn(COMPACT_POSTCODE_RULES, country.trim().toUpperCase())
}

/**
 * Truncates a unit-grade postcode to its compact aggregation key and optional coarser fallback key.
 *
 * When `country` is supplied, only that country's rule is tested
 * (enabling ambiguous numeric shapes such as Singapore's 6-digit codes).
 * When `country` is omitted, only unambiguous alphanumeric shapes (`GB`, `NL`, `CA`, `IE`) are tested.
 */
export function postcodeCompactKey(postcode: string, country?: string | null): CompactPostcodeMatch | null {
	const normalized = postcode.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (!normalized) return null

	if (country != null) {
		const code = country.trim().toUpperCase()
		const rule = Object.hasOwn(COMPACT_POSTCODE_RULES, code) ? COMPACT_POSTCODE_RULES[code] : undefined

		if (!rule || !rule.unitPattern.test(normalized)) return null

		return {
			country: rule.country,
			key: rule.truncate(normalized),
			coarserKey: rule.coarserKey?.(normalized) ?? null,
		}
	}

	for (const rule of UNAMBIGUOUS_RULES) {
		if (!rule.unitPattern.test(normalized)) continue

		return {
			country: rule.country,
			key: rule.truncate(normalized),
			coarserKey: rule.coarserKey?.(normalized) ?? null,
		}
	}

	return null
}
