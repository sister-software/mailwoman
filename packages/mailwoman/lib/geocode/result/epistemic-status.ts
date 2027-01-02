// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file One derivation of a result's epistemic status from its tier, shared by the extractor and the
 *   two places that rewrite a tier afterwards (the fork→entity answer and the plus-code override),
 *   so the two fields cannot disagree.
 */

import { CoverageBasis, EpistemicStatus } from "@mailwoman/evidence"
import type { ResolutionTier } from "@mailwoman/sdk/wire/geocode"

/**
 * What may be claimed about a coordinate, from how it was produced and, when the answering
 * register includes one, the coverage basis of the row that answered.
 *
 * - No coordinate → `unresolved`
 * - A register row whose coverage basis is `designated` → `designated` (an authority assigned it)
 * - `interpolated`, `intersection`, `street`, `postcode`, `plus_code`,
 *   `digipin`, `spatial_id`, `coordinate`, `h3`, and `geohash` → `derived`
 *   (a stated rule computed the point, such as a crossing, centroid, or cell decoder)
 * - Everything else → `observed` (an identified source recorded it without claiming authority)
 *
 * `inferred` isn't producible here and stays defined and unused rather than repurposed.
 */
export function epistemicStatusFor(
	tier: ResolutionTier,
	lat: number | null,
	basis: string | null | undefined = undefined
): EpistemicStatus {
	if (lat === null) return EpistemicStatus.Unresolved

	if (basis === CoverageBasis.Designated) return EpistemicStatus.Designated

	if (
		tier === "interpolated" ||
		tier === "intersection" ||
		tier === "street" ||
		tier === "postcode" ||
		tier === "plus_code" ||
		tier === "digipin" ||
		tier === "spatial_id" ||
		tier === "coordinate" ||
		tier === "h3" ||
		tier === "geohash"
	) {
		return EpistemicStatus.Derived
	}

	return EpistemicStatus.Observed
}
