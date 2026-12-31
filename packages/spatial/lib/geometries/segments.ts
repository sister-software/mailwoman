// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Indexed WGS84 line segments extracted from GeoJSON `LineString` and `MultiLineString`
 * features, with local-meter nearest-segment queries.
 */

import { metersPerDegreeAt, planarBearingDeg, projectPointToSegment } from "#distance"
import { linearPolylines } from "#geometries/line-string"

const MIN_SEGMENT_LEN_SQ_METERS = 1e-4
const ON_SEGMENT_EPSILON_METERS = 0.75

/**
 * One WGS84 line segment with precomputed bounding box and caller-supplied metadata.
 */
export interface GeoSegment<T = undefined> {
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly minX: number
	readonly maxX: number
	readonly minY: number
	readonly maxY: number
	readonly data: T
}

/**
 * Nearest-segment hit in local equirectangular meters.
 */
export interface NearestGeoSegment<T> {
	readonly segment: GeoSegment<T>
	readonly distMeters: number
	readonly segmentBearingDeg: number
	readonly towardSegmentDeg: number
}

/**
 * Minimal feature shape accepted by {@link extractGeoSegments}.
 */
export interface LinearFeatureLike {
	readonly geometry: { readonly type: string; readonly coordinates?: unknown }
	readonly properties?: Readonly<Record<string, unknown>>
}

/**
 * Flattens GeoJSON `LineString` and `MultiLineString` features into bounded {@link GeoSegment} records.
 *
 * Return `null` from `mapData` to skip a feature.
 */
export function extractGeoSegments<T>(
	features: readonly LinearFeatureLike[],
	mapData: (feature: LinearFeatureLike) => T | null
): GeoSegment<T>[] {
	const segments: GeoSegment<T>[] = []

	for (const feature of features) {
		const data = mapData(feature)

		if (data === null) continue

		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		for (const line of lines) {
			for (let i = 1; i < line.length; i++) {
				const a = line[i - 1]!
				const b = line[i]!

				if (a.length < 2 || b.length < 2) continue

				const ax = a[0]!
				const ay = a[1]!
				const bx = b[0]!
				const by = b[1]!

				segments.push({
					ax,
					ay,
					bx,
					by,
					minX: ax < bx ? ax : bx,
					maxX: ax > bx ? ax : bx,
					minY: ay < by ? ay : by,
					maxY: ay > by ? ay : by,
					data,
				})
			}
		}
	}

	return segments
}

/**
 * Finds the nearest segment in `segments` within `maxDistanceMeters` of `(lon, lat)`.
 *
 * When `distanceMultiplier` is supplied, candidate ranking multiplies ground distance by the
 * returned factor (`>= 1`) while still enforcing `maxDistanceMeters` on true ground distance.
 */
export function findNearestGeoSegment<T>(
	segments: readonly GeoSegment<T>[],
	lon: number,
	lat: number,
	maxDistanceMeters: number,
	distanceMultiplier?: (segment: GeoSegment<T>) => number
): NearestGeoSegment<T> | null {
	if (!segments.length || maxDistanceMeters <= 0) return null

	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt(lat)
	const maxDegLat = maxDistanceMeters / metersPerDegLat
	const maxDegLon = maxDistanceMeters / metersPerDegLon
	const maxDistSq = maxDistanceMeters * maxDistanceMeters

	let bestScore = Infinity
	let bestHit: NearestGeoSegment<T> | null = null

	for (const segment of segments) {
		if (
			lon < segment.minX - maxDegLon ||
			lon > segment.maxX + maxDegLon ||
			lat < segment.minY - maxDegLat ||
			lat > segment.maxY + maxDegLat
		) {
			continue
		}

		const axM = (segment.ax - lon) * metersPerDegLon
		const ayM = (segment.ay - lat) * metersPerDegLat
		const bxM = (segment.bx - lon) * metersPerDegLon
		const byM = (segment.by - lat) * metersPerDegLat
		const dx = bxM - axM
		const dy = byM - ayM

		if (dx * dx + dy * dy < MIN_SEGMENT_LEN_SQ_METERS) continue

		const projected = projectPointToSegment(0, 0, axM, ayM, bxM, byM)

		if (projected.distSq > maxDistSq) continue

		const penalty = distanceMultiplier ? distanceMultiplier(segment) : 1
		const score = projected.distSq * penalty * penalty

		if (score < bestScore) {
			bestScore = score

			const distMeters = Math.sqrt(projected.distSq)
			const segmentBearingDeg = planarBearingDeg(dx, dy)

			const towardSegmentDeg =
				distMeters > ON_SEGMENT_EPSILON_METERS
					? planarBearingDeg(projected.nearX, projected.nearY)
					: (segmentBearingDeg + 90) % 360

			bestHit = { segment, distMeters, segmentBearingDeg, towardSegmentDeg }
		}
	}

	return bestHit
}
