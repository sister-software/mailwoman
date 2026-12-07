// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Shared property readers for Who's On First GeoJSON records: active-status checks
 *   and country/dependency ISO 3166-1 alpha-2 code resolution.
 */

import { CountryISO2 } from "@mailwoman/codex/country/codes"

import { isEDTFDate } from "#whosonfirst/edtf"
import type { WOFFeature } from "#whosonfirst/placetypes/admin"

/**
 * Valid uppercase ISO 3166-1 alpha-2 codes from `@mailwoman/codex/country/codes`.
 */
export const VALID_COUNTRY_ISO2_CODES: ReadonlySet<string> = new Set(Object.values(CountryISO2))

/**
 * Who's On First placetypes that represent a sovereign country or ISO-coded territory.
 *
 * Who's On First files territories such as Puerto Rico (`PR`) as `dependency`.
 */
export const WOF_COUNTRY_LEVEL_PLACETYPES: ReadonlySet<string> = new Set(["country", "dependency"])

/**
 * Normalizes a candidate country code to uppercase ISO 3166-1 alpha-2, returning `null` for sentinels.
 *
 * Excludes Who's On First sentinel codes such as `XX`, `XN`, `XS`, and `UN`.
 */
export function normalizeCountryISO2(value: unknown): string | null {
	if (typeof value !== "string") return null

	const upper = value.trim().toUpperCase()

	return VALID_COUNTRY_ISO2_CODES.has(upper) ? upper : null
}

/**
 * Whether a Who's On First record's properties mark it active and unretired.
 *
 * Returns `false` when `mz:is_current === 0`, `wof:superseded_by` is non-empty,
 * or `edtf:deprecated` / `edtf:cessation` holds an EDTF date.
 */
export function isActiveWOFRecord(properties: Partial<WOFFeature["properties"]> | null | undefined): boolean {
	if (!properties) return false

	if (properties["mz:is_current"] === 0) return false

	if (properties["wof:superseded_by"]?.length) return false

	if (isEDTFDate(properties["edtf:deprecated"])) return false

	if (isEDTFDate(properties["edtf:cessation"])) return false

	return true
}

/**
 * Resolves the uppercase country code a Who's On First record represents.
 *
 * Dependencies store their parent in `wof:country` and own code in `iso:country`.
 * For `"dependency"`, reads `iso:country` so the parent never replaces the territory.
 *
 * When `validISO2Only` is `true`, rejects sentinel codes outside `CountryISO2`.
 */
export function wofOwnCountryCode(
	properties: Partial<WOFFeature["properties"]> | null | undefined,
	options: { placetype?: string; validISO2Only?: boolean } = {}
): string | null {
	if (!properties) return null

	const placetype = options.placetype ?? String(properties["wof:placetype"] ?? "")

	const read = (value: unknown): string | null => {
		if (options.validISO2Only) return normalizeCountryISO2(value)

		if (typeof value !== "string") return null

		const trimmed = value.trim().toUpperCase()

		return trimmed.length ? trimmed : null
	}

	if (placetype === "dependency") {
		return read(properties["iso:country"])
	}

	return read(properties["iso:country"]) ?? read(properties["wof:country"])
}
