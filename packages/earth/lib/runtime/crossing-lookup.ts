// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Intersection lookup for Earth's local browser runtime.
 *
 *   Extracts an intersection pair from resolved tree roots, queries the street-table
 *   crossing route, and chooses the crossing nearest the resolved locality or postcode.
 */

import type { ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { RemoteStreetTable, type StatedPlace } from "@mailwoman/resolver-wof-wasm/remote/street"
import { extractCrossingPair } from "@mailwoman/resolver/street/crossing"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

/**
 * Minimum radius drawn around a street or crossing coordinate, in meters.
 */
const CROSSING_MIN_RADIUS_METERS = 25

/**
 * Search radius around a resolved postcode or place coordinate for crossing lookups, in meters.
 */
const CROSSING_NEAR_RADIUS_METERS = 15_000

/**
 * One resolved crossing answer for Earth's local candidate list.
 */
export interface LocalCrossingAnswer {
	lat: number
	lon: number
	name: string
	nodes: number
	uncertaintyM: number
}

/**
 * Projects a resolved local crossing onto Earth's candidate list shape.
 */
export function buildCrossingCandidate(answer: LocalCrossingAnswer): ResolvedPlaceView {
	return {
		id: 0,
		name: answer.name,
		placetype: "intersection",
		lat: answer.lat,
		lon: answer.lon,
		score: 1,
		bbox: null,
		tier: null,
		uncertaintyM: answer.uncertaintyM,
	}
}

/**
 * Resolves a crossing pair from `resolvedRoots` through `RemoteStreetTable.findCrossings`,
 * returning `null` when the tree holds no crossing pair or no scope can anchor the search.
 */
export async function resolveLocalCrossing(options: {
	landmarkAPIURL: URL
	resolvedRoots: readonly AddressNode[]
	country: string | null
	places: readonly StatedPlace[]
	resolvePostcodePoint: () => Promise<{ lat: number; lon: number } | null>
}): Promise<LocalCrossingAnswer | null> {
	const crossingPair = extractCrossingPair(options.resolvedRoots)

	if (!crossingPair) return null

	const postcodePoint = await options.resolvePostcodePoint()

	if (!options.places.length && !postcodePoint) return null

	const nearAnchor = postcodePoint ?? options.places[0]!
	const sortAnchor = options.places[0] ?? postcodePoint!

	try {
		const hits = await new RemoteStreetTable(options.landmarkAPIURL).findCrossings({
			first: crossingPair.first,
			second: crossingPair.second,
			...(options.country ? { country: options.country } : {}),
			...(options.places.length ? { places: options.places.map((place) => place.id) } : {}),
			near: { lat: nearAnchor.lat, lon: nearAnchor.lon, radiusM: CROSSING_NEAR_RADIUS_METERS },
		})

		if (!hits.length) return null

		const nearest = hits.toSorted(
			(left, right) =>
				haversine(sortAnchor.lat, sortAnchor.lon, left.lat, left.lon, "meters") -
				haversine(sortAnchor.lat, sortAnchor.lon, right.lat, right.lon, "meters")
		)[0]!

		crossingPair.target.metadata = {
			...crossingPair.target.metadata,
			resolution_tier: "intersection",
			uncertainty_m: CROSSING_MIN_RADIUS_METERS,
		}

		return {
			lat: nearest.lat,
			lon: nearest.lon,
			name: `${crossingPair.first} & ${crossingPair.second}`,
			nodes: nearest.nodes,
			uncertaintyM: CROSSING_MIN_RADIUS_METERS,
		}
	} catch (error) {
		console.warn(`The street table did not answer crossing "${crossingPair.first} & ${crossingPair.second}"`, error)

		return null
	}
}
