// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Projects a local browser/WASM parse and street resolution into a standardized address projection.
 */

import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import { walkNodes } from "@mailwoman/core/decoder"
import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { StreetResolution } from "@mailwoman/resolver-wof-wasm/httpvfs/street"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { extractGeocodeResult } from "mailwoman/geocode/result"

/**
 * Builds {@link ParseResult.standardized} for Earth's local WASM geocoder runtime.
 */
export function projectLocalStandardized(
	input: string,
	resolvedRoots: readonly AddressNode[],
	streetResolution: StreetResolution | null,
	options: { postalStandard?: PostalStandard; country?: string | null }
): ParseResult["standardized"] {
	const projectionRoots = structuredClone([...resolvedRoots])

	if (streetResolution?.tier === "address_point") {
		const targetStreet = [...walkNodes(projectionRoots)].find((node) => node.tag === "street")

		if (targetStreet) {
			targetStreet.metadata = {
				...targetStreet.metadata,
				resolution_tier: "address_point",
				address_point: {
					lat: streetResolution.lat,
					lon: streetResolution.lon,
					source: streetResolution.source ?? "address-layer",
					release: null,
					...(streetResolution.matchedNumber != null ? { matched_number: streetResolution.matchedNumber } : {}),
					...(streetResolution.numberMatch != null ? { number_match: streetResolution.numberMatch } : {}),
					...(streetResolution.matchedStreet != null ? { matched_street: streetResolution.matchedStreet } : {}),
					...(streetResolution.streetMatch != null ? { street_match: streetResolution.streetMatch } : {}),
					...(streetResolution.unitMatched != null ? { unit_matched: streetResolution.unitMatched } : {}),
					...(streetResolution.matchedStatus != null ? { matched_status: streetResolution.matchedStatus } : {}),
					...(streetResolution.currentStreet != null ? { current_street: streetResolution.currentStreet } : {}),
					...(streetResolution.postcodeMatch != null ? { postcode_match: streetResolution.postcodeMatch } : {}),
					...(streetResolution.neighborSuburb ? { neighbor_suburb: true } : {}),
					...(streetResolution.record ? { record: streetResolution.record } : {}),
				},
			}
		}
	}

	const extracted = extractGeocodeResult(
		input,
		{ raw: input, roots: projectionRoots },
		{
			includeStandardized: true,
			...(options.postalStandard ? { postalStandard: options.postalStandard } : {}),
			...(options.country ? { country: options.country } : {}),
		}
	)

	return extracted.standardized ?? null
}

/**
 * Builds the synthesized street-level candidate entry placed first in Earth's local results.
 */
export function buildStreetResolutionCandidate(
	houseNumber: string,
	streetValue: string,
	streetResolution: StreetResolution
): ResolvedPlaceView & { tier: StreetResolution["tier"]; uncertaintyM: number } {
	return {
		id: 0,
		name: `${houseNumber} ${streetValue}`,
		placetype: streetResolution.tier,
		lat: streetResolution.lat,
		lon: streetResolution.lon,
		score: 1,
		bbox: null,
		tier: streetResolution.tier,
		uncertaintyM: streetResolution.uncertaintyM,
	}
}

/**
 * Builds the synthesized street-table candidates and their uncertainty radii for Earth's local results.
 */
export function buildTableStreetCandidates(
	houseNumberPrefix: string,
	tableAnswer: {
		name: string
		lat: number
		lon: number
		meters: number
		alternatives: ReadonlyArray<{ name: string; lat: number; lon: number; meters: number }>
	},
	alternativeLimit: number,
	minRadiusMeters: number
): Array<{ candidate: ResolvedPlaceView; uncertaintyM: number }> {
	return [
		{ ...tableAnswer, name: `${houseNumberPrefix}${tableAnswer.name}` },
		...tableAnswer.alternatives.slice(0, alternativeLimit),
	].map(({ name, lat, lon, meters }, index) => {
		const uncertaintyM = Math.max(minRadiusMeters, meters / 2)

		return {
			uncertaintyM,
			candidate: {
				id: 0,
				name,
				placetype: "street",
				lat,
				lon,
				score: index ? 0 : 1,
				bbox: null,
				tier: null,
				uncertaintyM,
			},
		}
	})
}
