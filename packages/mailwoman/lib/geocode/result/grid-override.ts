// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared spatial-grid recognizer singleton and legal-profile withholding helper
 * used by `digipin-override.ts` and `plus-code-override.ts`.
 */

import { GeocodeProfile, type GeocodeResult, GeocodeResultKind } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { createRecognizer } from "@mailwoman/recognizer"
import { spatial } from "@mailwoman/recognizer/spatial"

/**
 * Shared recognizer configured with the `spatial` family only.
 */
export const spatialGridRecognizer = createRecognizer([spatial])

/**
 * Applies `GeocodeProfile.Legal` withholding for a grid reference when no resolved
 * coordinate already accompanied the query.
 */
export function applyLegalGridWithholding(result: GeocodeResult, suppressedTier: "digipin" | "plus_code"): void {
	if (result.lat != null && result.lon != null) return

	result.kind = GeocodeResultKind.GridReference

	result.intent_markers = [
		...result.intent_markers,
		{
			kind: "vague",
			code: QueryIntentCode.GridReferenceWithheld,
			mechanism: "profile:legal",
			message: `The legal geocoding profile withholds coordinates for ${suppressedTier.replaceAll("_", " ")} grid references.`,
			evidence: {
				profile: GeocodeProfile.Legal,
				suppressed_tier: suppressedTier,
			},
		},
	]
}
