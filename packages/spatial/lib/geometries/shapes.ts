// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   GeoJSON builders for rectangles, squares, triangles, regular polygons, and geodesic circles.
 *
 *   All rings use GeoJSON `[longitude, latitude]` coordinate order.
 *   Each ring closes by repeating its starting position as the final vertex.
 */

import { toDeg, toRad } from "#coordinate/formats"
import { EARTH_RADII } from "#distance"
import type { LineStringPath } from "#geometries/line-string"
import { rectangleRing, type MultiPolygonLiteral, type PolygonLiteral, type PolygonPath } from "#geometries/polygon"
import { type Coordinates2D, wrapLongitude } from "#position"

/**
 * Fewest sides a closed non-degenerate polygon can have.
 */
const MIN_POLYGON_SIDES = 3

/**
 * Default vertex count around a geodesic circle polygon.
 */
const DEFAULT_CIRCLE_STEPS = 64

/**
 * Wraps an exterior ring and optional interior hole rings into a GeoJSON `Polygon` literal.
 *
 * @public
 */
export function polygonFromRings(exterior: LineStringPath, ...holes: LineStringPath[]): PolygonLiteral {
	return {
		type: "Polygon",
		coordinates: [exterior, ...holes],
	}
}

/**
 * Wraps an array of polygon ring lists into a GeoJSON `MultiPolygon` literal.
 *
 * @public
 */
export function multiPolygon(polygons: PolygonPath[]): MultiPolygonLiteral {
	return {
		type: "MultiPolygon",
		coordinates: polygons,
	}
}

/**
 * Builds an axis-aligned GeoJSON `Polygon` from `[minLon, minLat, maxLon, maxLat]`.
 *
 * Optional hole rings are appended after the counter-clockwise exterior ring.
 *
 * @public
 */
export function rectanglePolygon(
	minLon: number,
	minLat: number,
	maxLon: number,
	maxLat: number,
	holes: LineStringPath[] = []
): PolygonLiteral {
	return polygonFromRings(rectangleRing(minLon, minLat, maxLon, maxLat), ...holes)
}

/**
 * Builds an axis-aligned square GeoJSON `Polygon` anchored at its south-west corner `(minLon, minLat)`.
 *
 * @public
 */
export function squarePolygon(minLon: number, minLat: number, size: number): PolygonLiteral {
	return rectanglePolygon(minLon, minLat, minLon + size, minLat + size)
}

/**
 * Builds a closed GeoJSON `Polygon` triangle from three `[longitude, latitude]` vertices.
 *
 * @public
 */
export function trianglePolygon(a: Coordinates2D, b: Coordinates2D, c: Coordinates2D): PolygonLiteral {
	return polygonFromRings([
		[a[0], a[1]],
		[b[0], b[1]],
		[c[0], c[1]],
		[a[0], a[1]],
	])
}

/**
 * Builds a closed regular `sides`-gon ring in degree coordinates centered on `(centerLon, centerLat)`.
 *
 * Vertices trace counter-clockwise starting from `rotationRadians` (east when `0`).
 * Throws a `RangeError` when `sides < 3` or `radiusDegrees <= 0`.
 *
 * @public
 */
export function regularPolygonRing(
	centerLon: number,
	centerLat: number,
	radiusDegrees: number,
	sides: number,
	rotationRadians = 0
): Coordinates2D[] {
	if (!Number.isInteger(sides) || sides < MIN_POLYGON_SIDES) {
		throw new RangeError(`regularPolygonRing expects integer sides >= ${MIN_POLYGON_SIDES}, got ${sides}`)
	}

	if (!(radiusDegrees > 0)) {
		throw new RangeError(`regularPolygonRing expects radiusDegrees > 0, got ${radiusDegrees}`)
	}

	const ring: Coordinates2D[] = []

	for (let step = 0; step < sides; step++) {
		const angle = rotationRadians + (step / sides) * 2 * Math.PI

		ring.push([centerLon + radiusDegrees * Math.cos(angle), centerLat + radiusDegrees * Math.sin(angle)])
	}

	ring.push([ring[0]![0], ring[0]![1]])

	return ring
}

/**
 * Builds a regular `sides`-gon GeoJSON `Polygon` in degree coordinates centered on `(centerLon, centerLat)`.
 *
 * Pass `sides = 3` for an equilateral triangle, `4` for a diamond, or `6` for a hexagon.
 *
 * @public
 */
export function regularPolygon(
	centerLon: number,
	centerLat: number,
	radiusDegrees: number,
	sides: number,
	rotationRadians = 0
): PolygonLiteral {
	return polygonFromRings(regularPolygonRing(centerLon, centerLat, radiusDegrees, sides, rotationRadians))
}

/**
 * Builds a closed spherical geodesic circle GeoJSON `Polygon` centered on `(centerLon, centerLat)`.
 *
 * Each vertex lies at great-circle distance `radiusKM` from the center on the mean Earth sphere.
 * Vertices trace counter-clockwise so the exterior ring follows RFC 7946 winding.
 * Throws a `RangeError` when `radiusKM <= 0` or `steps < 3`.
 *
 * @public
 */
export function circlePolygon(
	centerLon: number,
	centerLat: number,
	radiusKM: number,
	steps = DEFAULT_CIRCLE_STEPS
): PolygonLiteral {
	if (!(radiusKM > 0)) {
		throw new RangeError(`circlePolygon expects radiusKM > 0, got ${radiusKM}`)
	}

	if (!Number.isInteger(steps) || steps < MIN_POLYGON_SIDES) {
		throw new RangeError(`circlePolygon expects integer steps >= ${MIN_POLYGON_SIDES}, got ${steps}`)
	}

	const latRad = toRad(centerLat)
	const lonRad = toRad(centerLon)
	const angularRadius = radiusKM / EARTH_RADII.km
	const sinLat = Math.sin(latRad)
	const cosLat = Math.cos(latRad)
	const sinDist = Math.sin(angularRadius)
	const cosDist = Math.cos(angularRadius)
	const ring: Coordinates2D[] = []

	// Negative azimuth step moves counter-clockwise in [lon, lat] space (north -> west -> south -> east).
	for (let step = 0; step < steps; step++) {
		const azimuth = -(step / steps) * 2 * Math.PI
		const destLat = Math.asin(sinLat * cosDist + cosLat * sinDist * Math.cos(azimuth))

		const destLon = lonRad + Math.atan2(Math.sin(azimuth) * sinDist * cosLat, cosDist - sinLat * Math.sin(destLat))

		ring.push([wrapLongitude(toDeg(destLon)), toDeg(destLat)])
	}

	ring.push([ring[0]![0], ring[0]![1]])

	return polygonFromRings(ring)
}
