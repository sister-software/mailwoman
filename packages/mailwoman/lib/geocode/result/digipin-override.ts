// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Embedded display-form DIGIPIN result override.
 *
 * India Post DIGIPINs (`3-3-4` hyphenated over `23456789CJKLMPFT`, such as `4P3-JK8-52C9`)
 * encode a ~3.8 m x 3.8 m cell anywhere in India's bounding box.
 * When a validated display-form DIGIPIN containing at least one letter appears inside a postal
 * address, this step evicts the code from parsed components and promotes the decoded cell
 * unless a finer coordinate tier (`address_point` or `plus_code`) already answered.
 */

import { GeocodeProfile, type GeocodeResult, GeocodeResultKind, resultKindForTier } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { createRecognizer } from "@mailwoman/recognizer"
import { isDeterministicDIGIPINDisplay } from "@mailwoman/recognizer/deterministic/spatial"
import { SpatialKind, spatial } from "@mailwoman/recognizer/spatial"
import type { Validated } from "@mailwoman/recognizer/types"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { cellRadiusMeters } from "@mailwoman/spatial/coordinate/cell"
import { DIGIPIN_CELL_DEGREES, getLatLngFromDIGIPIN } from "@mailwoman/spatial/digipin"

import { epistemicStatusFor } from "#geocode/result/epistemic-status"
import { evictSpatialCodeFromComponents, type SpatialCodeSpan } from "#geocode/result/spatial-code-eviction"

/**
 * Options controlling {@link applyDIGIPINOverride}.
 */
export interface DIGIPINOverrideOptions {
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, an embedded DIGIPIN is evicted from parsed components without overriding coordinates.
	 * When no resolved address accompanied the code, coordinates remain null with
	 * `kind: "grid_reference"` and a `grid_reference_withheld` intent marker.
	 */
	readonly profile?: GeocodeProfile | undefined
}

const DIGIPIN_TOKEN_CHARS = "-"

/**
 * Tiers whose existing coordinates take precedence over an embedded DIGIPIN cell.
 */
const HIGHER_PRECEDENCE_TIERS: ReadonlySet<string> = new Set(["address_point", "plus_code"])

const recognizer = createRecognizer([spatial])

interface DIGIPINToken extends SpatialCodeSpan {
	readonly validated: Validated.Digipin
}

/**
 * Finds the first validated display-form DIGIPIN token containing at least one letter in `input`.
 *
 * Compact (non-hyphenated) tokens and all-digit `3-3-4` matches (which collide with North
 * American phone numbers such as `234-567-8932`) are skipped before eviction or decoding.
 */
function findDIGIPINToken(input: string): DIGIPINToken | null {
	for (const recognition of recognizer.recognize(input).recognitions) {
		if (recognition.kind !== SpatialKind.DigipinDisplay) continue

		if (recognition.validation.status !== "validated") continue

		if (!isDeterministicDIGIPINDisplay(recognition, input)) continue

		return {
			code: recognition.text.toUpperCase(),
			validated: recognition.validation.payload.code,
			start: recognition.start,
			end: recognition.end,
		}
	}

	return null
}

/**
 * Applies embedded display-form DIGIPIN handling to a geocode result.
 *
 * A validated display-form DIGIPIN containing at least one letter is always evicted from
 * parsed components so it never pollutes `dependent_locality`, `street`, or `venue`.
 * Under `GeocodeProfile.Functional`, the decoded cell replaces coarser coordinates with
 * `resolution_tier: "digipin"`, `epistemic_status: "derived"`, and `uncertainty_m` equal to the cell's
 * half-diagonal radius, while preserving any existing `address_point` or `plus_code` coordinate.
 */
export function applyDIGIPINOverride(
	result: GeocodeResult,
	input: string,
	resolved: AddressTree,
	options: DIGIPINOverrideOptions = {}
): void {
	const token = findDIGIPINToken(input)

	if (!token) return

	evictSpatialCodeFromComponents(result, resolved, token.code, findDIGIPINToken, {
		tokenChars: DIGIPIN_TOKEN_CHARS,
	})

	if (options.profile === GeocodeProfile.Legal) {
		if (result.lat == null || result.lon == null) {
			result.kind = GeocodeResultKind.GridReference

			result.intent_markers = [
				...result.intent_markers,
				{
					kind: "vague",
					code: QueryIntentCode.GridReferenceWithheld,
					mechanism: "profile:legal",
					message: "The legal geocoding profile withholds coordinates for digipin grid references.",
					evidence: {
						profile: GeocodeProfile.Legal,
						suppressed_tier: "digipin",
					},
				},
			]
		}

		return
	}

	if (
		result.lat != null &&
		result.lon != null &&
		result.resolution_tier != null &&
		HIGHER_PRECEDENCE_TIERS.has(result.resolution_tier)
	) {
		return
	}

	const [lon, lat] = getLatLngFromDIGIPIN(token.validated)

	result.lat = lat
	result.lon = lon
	result.resolution_tier = "digipin"
	result.kind = resultKindForTier("digipin")
	result.epistemic_status = epistemicStatusFor("digipin", result.lat)
	result.coordinate_source = null
	delete result.matched_key
	result.admin_choice = null

	result.uncertainty_m = cellRadiusMeters({
		lat,
		lon,
		latSpanDeg: DIGIPIN_CELL_DEGREES,
		lonSpanDeg: DIGIPIN_CELL_DEGREES,
	})
}
