// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Road-aligned heading inference for 3D street-furniture props (`lamp`, `bench`, `signal`)
 *   whose OSM nodes omit an explicit numeric/compass `direction` tag.
 *
 *   Snaps each prop to the nearest loaded road or footway segment within 28 m
 *   so lamp arms overhang the carriageway, benches face the path, and cantilevered
 *   signals cross traffic instead of pointing uniformly due north.
 */

import {
	extractGeoSegments,
	findNearestGeoSegment,
	type GeoSegment,
	type LinearFeatureLike,
} from "@mailwoman/spatial/geometries/segments"

import { directionHeading, StreetProp } from "./meshes.ts"

/**
 * Maximum ground distance in meters from a prop to a road/footway centerline for heading snapping.
 */
const MAX_SNAP_DISTANCE_METERS = 28

/**
 * Distance multiplier penalizing footways when orienting lamps and traffic signals near a road.
 */
const FOOTWAY_PENALTY_MULTIPLIER = 1.8

/**
 * Indexed road and path segments for street-prop orientation lookups.
 */
export interface RoadSegmentIndex {
	readonly segments: readonly GeoSegment<boolean>[]
}

/**
 * Builds a road/path segment index from GeoJSON `LineString` / `MultiLineString` road features.
 */
export function buildRoadSegmentIndex(features: readonly LinearFeatureLike[]): RoadSegmentIndex {
	return {
		segments: extractGeoSegments(features, (feature) => String(feature.properties?.["kind"] ?? "") === "path"),
	}
}

/**
 * Infers a clockwise-from-north heading in degrees for a street prop using its explicit
 * OSM `direction` tag when available or the nearest loaded road/path segment otherwise.
 */
export function inferPropHeading(
	prop: StreetProp,
	lon: number,
	lat: number,
	directionValue: unknown,
	roadIndex: RoadSegmentIndex
): number {
	const explicit = directionHeading(directionValue)

	if (explicit != null) return explicit

	const preferPaths = prop === StreetProp.Bench

	const hit = findNearestGeoSegment(roadIndex.segments, lon, lat, MAX_SNAP_DISTANCE_METERS, (segment) =>
		!preferPaths && segment.data ? FOOTWAY_PENALTY_MULTIPLIER : 1
	)

	if (!hit) {
		// Deterministic varied fallback when no road geometry lies within 28 m (such as inside a wide plaza).
		const hash = Math.imul(Math.round(lon * 1e5) ^ Math.imul(Math.round(lat * 1e5), 374_761_393), 668_265_263) >>> 0

		return (hash % 8) * 45
	}

	const rawDir = typeof directionValue === "string" ? directionValue.trim().toLowerCase() : ""

	if (rawDir === "forward") return hit.segmentBearingDeg

	if (rawDir === "backward") return (hit.segmentBearingDeg + 180) % 360

	if (prop === StreetProp.Lamp || prop === StreetProp.Signal || prop === StreetProp.Bench) {
		return hit.towardSegmentDeg
	}

	return hit.segmentBearingDeg
}
