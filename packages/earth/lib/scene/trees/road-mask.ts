// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Motorized road carriageway exclusion mask for 3D instanced trees.
 *
 *   Computes each loaded road segment's rendered asphalt half-width at the tile's latitude
 *   so mislocated OSM street-tree nodes and scattered forest trees never stand inside road lanes.
 */

import { REFERENCE_LATITUDE, roadCarriagewayWidthMeters } from "@mailwoman/cartographer/base/road-width"
import { ConversionFactor, metersPerDegreeAt, planarSegmentDistanceSquared } from "@mailwoman/spatial/distance"
import { extractGeoSegments, type GeoSegment, type LinearFeatureLike } from "@mailwoman/spatial/geometries/segments"

const REFERENCE_COS_LAT = Math.cos(REFERENCE_LATITUDE * ConversionFactor.DegreesToRadians)
const TRUNK_CLEARANCE_METERS = 0.6
const MOTORIZED_ROAD_KINDS = new Set(["highway", "major_road", "minor_road"])

/**
 * Indexed motorized road segments used to reject tree trunks falling inside road asphalt.
 */
export interface RoadCarriagewayMask {
	readonly segments: readonly GeoSegment<number>[]
	readonly metersPerDegLat: number
	readonly metersPerDegLon: number
	readonly maxPadDegLat: number
	readonly maxPadDegLon: number
}

/**
 * Builds a road carriageway mask from loaded GeoJSON `roads` vector-tile features.
 */
export function buildRoadCarriagewayMask(
	features: readonly LinearFeatureLike[],
	centerLat: number
): RoadCarriagewayMask {
	const { cosLat, metersPerDegLat, metersPerDegLon } = metersPerDegreeAt(centerLat)
	const latScale = cosLat / REFERENCE_COS_LAT
	let maxHalfWidthM = 0

	const segments = extractGeoSegments(features, (feature) => {
		const props = feature.properties ?? {}

		if (props["is_tunnel"]) return null

		if (!MOTORIZED_ROAD_KINDS.has(String(props["kind"] ?? ""))) return null

		const fullWidthM = roadCarriagewayWidthMeters(props)

		if (fullWidthM <= 0) return null

		const halfWidthM = fullWidthM * 0.5 * latScale + TRUNK_CLEARANCE_METERS
		maxHalfWidthM = Math.max(maxHalfWidthM, halfWidthM)

		return halfWidthM * halfWidthM
	})

	return {
		segments,
		metersPerDegLat,
		metersPerDegLon,
		maxPadDegLat: maxHalfWidthM / metersPerDegLat,
		maxPadDegLon: maxHalfWidthM / metersPerDegLon,
	}
}

/**
 * Returns true when `(lon, lat)` falls inside any rendered motorized road carriageway in `mask`.
 */
export function isPointOnRoadCarriageway(mask: RoadCarriagewayMask, lon: number, lat: number): boolean {
	if (!mask.segments.length) return false

	const { metersPerDegLon, metersPerDegLat, maxPadDegLon, maxPadDegLat } = mask

	for (const seg of mask.segments) {
		if (
			lon < seg.minX - maxPadDegLon ||
			lon > seg.maxX + maxPadDegLon ||
			lat < seg.minY - maxPadDegLat ||
			lat > seg.maxY + maxPadDegLat
		) {
			continue
		}

		const distSq = planarSegmentDistanceSquared(
			0,
			0,
			(seg.ax - lon) * metersPerDegLon,
			(seg.ay - lat) * metersPerDegLat,
			(seg.bx - lon) * metersPerDegLon,
			(seg.by - lat) * metersPerDegLat
		)

		if (distSq <= seg.data) return true
	}

	return false
}
