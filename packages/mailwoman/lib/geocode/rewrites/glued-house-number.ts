// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Splits a glued digit run and following word token (such as `130Baird Street` to `130 Baird Street`)
 * for retry after a coarse or unresolved geocode.
 */

import { HOUSE_NUMBER_REPETITION_INDEXES } from "@mailwoman/codex/labels/house-number/repetition"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { ResolutionTier } from "@mailwoman/sdk/wire/geocode"

import { tierRank } from "#ablation/expectation"

/**
 * Matches a token at a start, whitespace, comma, or semicolon boundary with 1 to 6 ASCII digits
 * followed by at least 3 Unicode letters, ending at whitespace, comma, semicolon, or end of string.
 *
 * The left boundary excludes letter-led grid tokens (`W330N4361`) and UK outward postcodes (`SW1A`).
 * The 3-letter minimum excludes unit suffixes (`12A`, `12a`), English ordinals (`1st`),
 * and Dutch postcodes (`4413ND`).
 *
 * The right boundary excludes alphanumeric codes with trailing digits or hyphens (`0B1`, `123ABC-45`).
 */
const GLUED_HOUSE_NUMBER_PATTERN = /(^|[\s,;])([0-9]{1,6})(\p{L}{3,})(?=$|[\s,;])/gu

/**
 * Lowercase letter runs that remain valid intact house-number or ordinal suffixes
 * and therefore stay glued to a leading digit run.
 */
const EXCLUDED_SUFFIXES: ReadonlySet<string> = new Set([
	...HOUSE_NUMBER_REPETITION_INDEXES,
	"st",
	"nd",
	"rd",
	"th",
	"ere",
	"ère",
	"eme",
	"ème",
	"ieme",
	"ième",
	"ste",
])

/**
 * Resolution tiers that represent a coarse fallback rather than a street,
 * premise, venue, or plus-code answer.
 */
const COARSE_TIERS: ReadonlySet<ResolutionTier> = new Set(["admin", "postcode"])

type GeocodeTierSummary = Pick<GeocodeResult, "lat" | "lon" | "resolution_tier">

/**
 * Inserts a space between each qualifying glued digit run and following word in `input`.
 *
 * Returns the rewritten string when at least one token changed, or `null` when none matched.
 */
export function rewriteGluedHouseNumber(input: string): string | null {
	let changed = false

	const rewritten = input.replaceAll(
		GLUED_HOUSE_NUMBER_PATTERN,
		(match, boundary: string, digits: string, letters: string) => {
			if (EXCLUDED_SUFFIXES.has(letters.toLowerCase())) {
				return match
			}

			changed = true

			return `${boundary}${digits} ${letters}`
		}
	)

	return changed && rewritten !== input ? rewritten : null
}

/**
 * Returns whether a geocode result is unresolved or resolved only at a coarse tier (`admin` or `postcode`).
 */
export function isCoarseGeocodeResult(result: GeocodeTierSummary): boolean {
	return result.lat == null || result.lon == null || COARSE_TIERS.has(result.resolution_tier)
}

function resultPrecisionRank(result: GeocodeTierSummary): number {
	if (result.lat == null || result.lon == null) return 0

	return tierRank(result.resolution_tier)
}

/**
 * Returns whether a retry answer escapes coarse resolution and reaches a
 * strictly finer tier than the baseline.
 */
export function isFinerGeocodeResult(candidate: GeocodeTierSummary, baseline: GeocodeTierSummary): boolean {
	if (isCoarseGeocodeResult(candidate)) return false

	return resultPrecisionRank(candidate) > resultPrecisionRank(baseline)
}
