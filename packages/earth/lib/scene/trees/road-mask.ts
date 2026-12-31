// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Road, path, surface-rail, and aeroway exclusion mask for 3D instanced trees.
 *
 * Computes each corridor's half-width at the tile's latitude so trees stay clear of roads.
 */

import { REFERENCE_LATITUDE, renderedRoadWidthMeters } from "@mailwoman/cartographer/base/road-width"
import { ConversionFactor, metersPerDegreeAt, planarSegmentDistanceSquared } from "@mailwoman/spatial/distance"
import { extractGeoSegments, type GeoSegment, type LinearFeatureLike } from "@mailwoman/spatial/geometries/segments"

const REFERENCE_COS_LAT = Math.cos(REFERENCE_LATITUDE * ConversionFactor.DegreesToRadians)
const DEFAULT_TRUNK_CLEARANCE_METERS = 0.6
const MOTOR_ROAD_CURB_MARGIN_METERS = 1
const SURFACE_RAIL_WIDTH_METERS = 4.5
const RUNWAY_WIDTH_METERS = 45
const TAXIWAY_WIDTH_METERS = 23
const DEFAULT_AEROWAY_WIDTH_METERS = 15

/**
 * Indexed corridor segments storing each segment's rendered half-width in meters.
 */
export interface RoadCarriagewayMask {
	readonly segments: readonly GeoSegment<number>[]
	readonly metersPerDegLat: number
	readonly metersPerDegLon: number
	readonly maxHalfWidthMeters: number
}

function corridorWidthMeters(props: Readonly<Record<string, unknown>>): number {
	const kind = String(props["kind"] ?? "")

	if (kind === "rail") {
		// Underground subways run beneath parks and must not carve treeless strips on the surface.
		return props["is_tunnel"] ? 0 : SURFACE_RAIL_WIDTH_METERS
	}

	if (kind === "aeroway") {
		const detail = String(props["kind_detail"] ?? "")

		if (detail === "runway") return RUNWAY_WIDTH_METERS

		if (detail === "taxiway") return TAXIWAY_WIDTH_METERS

		return DEFAULT_AEROWAY_WIDTH_METERS
	}

	const renderedWidth = renderedRoadWidthMeters(props)

	if (renderedWidth <= 0) return 0

	if (kind === "highway" || kind === "major_road" || kind === "minor_road") {
		return renderedWidth + MOTOR_ROAD_CURB_MARGIN_METERS * 2
	}

	return renderedWidth
}

/**
 * Builds a corridor exclusion mask from loaded GeoJSON `roads` vector-tile features.
 */
export function buildRoadCarriagewayMask(
	features: readonly LinearFeatureLike[],
	centerLat: number
): RoadCarriagewayMask {
	const { cosLat, metersPerDegLat, metersPerDegLon } = metersPerDegreeAt(centerLat)
	const latScale = cosLat / REFERENCE_COS_LAT
	let maxHalfWidthMeters = 0

	const segments = extractGeoSegments(features, (feature) => {
		const props = feature.properties ?? {}
		const fullWidthM = corridorWidthMeters(props)

		if (fullWidthM <= 0) return null

		const halfWidthM = fullWidthM * 0.5 * latScale
		maxHalfWidthMeters = Math.max(maxHalfWidthMeters, halfWidthM)

		return halfWidthM
	})

	return {
		segments,
		metersPerDegLat,
		metersPerDegLon,
		maxHalfWidthMeters,
	}
}

/**
 * Narrows a global road mask to segments intersecting `bounds` plus `clearanceMeters`.
 */
export function filterRoadMaskForBounds(
	mask: RoadCarriagewayMask,
	bounds: readonly [number, number, number, number],
	clearanceMeters = DEFAULT_TRUNK_CLEARANCE_METERS
): RoadCarriagewayMask {
	if (!mask.segments.length) return mask

	const [west, south, east, north] = bounds
	const padLon = (mask.maxHalfWidthMeters + clearanceMeters) / mask.metersPerDegLon
	const padLat = (mask.maxHalfWidthMeters + clearanceMeters) / mask.metersPerDegLat

	const segments = mask.segments.filter(
		(seg) =>
			seg.maxX + padLon >= west && seg.minX - padLon <= east && seg.maxY + padLat >= south && seg.minY - padLat <= north
	)

	return {
		segments,
		metersPerDegLat: mask.metersPerDegLat,
		metersPerDegLon: mask.metersPerDegLon,
		maxHalfWidthMeters: mask.maxHalfWidthMeters,
	}
}

/**
 * Returns true when `(lon, lat)` falls within `clearanceMeters` of any rendered corridor in `mask`.
 */
export function isPointOnRoadCarriageway(
	mask: RoadCarriagewayMask,
	lon: number,
	lat: number,
	clearanceMeters = DEFAULT_TRUNK_CLEARANCE_METERS
): boolean {
	if (!mask.segments.length) return false

	const { metersPerDegLon, metersPerDegLat } = mask
	const maxPadLon = (mask.maxHalfWidthMeters + clearanceMeters) / metersPerDegLon
	const maxPadLat = (mask.maxHalfWidthMeters + clearanceMeters) / metersPerDegLat

	for (const seg of mask.segments) {
		if (
			lon < seg.minX - maxPadLon ||
			lon > seg.maxX + maxPadLon ||
			lat < seg.minY - maxPadLat ||
			lat > seg.maxY + maxPadLat
		) {
			continue
		}

		const thresholdM = seg.data + clearanceMeters

		const distSq = planarSegmentDistanceSquared(
			0,
			0,
			(seg.ax - lon) * metersPerDegLon,
			(seg.ay - lat) * metersPerDegLat,
			(seg.bx - lon) * metersPerDegLon,
			(seg.by - lat) * metersPerDegLat
		)

		if (distSq <= thresholdM * thresholdM) return true
	}

	return false
}
