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

import { directionHeading, StreetProp } from "./meshes.ts"

const EARTH_RADIUS_METERS = 6_371_008.8
const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

/**
 * Maximum ground distance in meters from a prop to a road/footway centerline for heading snapping.
 */
const MAX_SNAP_DISTANCE_METERS = 28

/**
 * Minimum squared segment length in square meters below which a road segment is ignored.
 */
const MIN_ROAD_SEGMENT_LEN_SQ = 1e-4

const ON_CENTERLINE_METERS = 0.75

/**
 * One indexed road or path segment in local-meter-friendly WGS84 coordinates.
 */
export interface RoadSegment {
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly isPath: boolean
}

/**
 * Spatial grid indexing loaded road/path segments for fast nearest-segment lookups.
 */
export interface RoadSegmentIndex {
	readonly segments: readonly RoadSegment[]
	readonly cosLat: number
}

/**
 * Builds a lightweight road segment list from GeoJSON `LineString` / `MultiLineString` road features.
 */
export function buildRoadSegmentIndex(
	features: ReadonlyArray<{
		readonly geometry: { readonly type: string; readonly coordinates?: unknown }
		readonly properties?: Readonly<Record<string, unknown>>
	}>,
	centerLat: number
): RoadSegmentIndex {
	const segments: RoadSegment[] = []

	for (const feature of features) {
		const geom = feature.geometry

		if (geom.type !== "LineString" && geom.type !== "MultiLineString") continue

		const kind = String(feature.properties?.["kind"] ?? "")
		const isPath = kind === "path"

		const lines =
			geom.type === "LineString"
				? [geom.coordinates as ReadonlyArray<readonly number[]>]
				: (geom.coordinates as ReadonlyArray<ReadonlyArray<readonly number[]>>)

		for (const line of lines) {
			for (let i = 1; i < line.length; i++) {
				const a = line[i - 1]!
				const b = line[i]!

				if (a.length < 2 || b.length < 2) continue

				segments.push({
					ax: a[0]!,
					ay: a[1]!,
					bx: b[0]!,
					by: b[1]!,
					isPath,
				})
			}
		}
	}

	return {
		segments,
		cosLat: Math.max(0.05, Math.cos(centerLat * DEG_TO_RAD)),
	}
}

interface NearestRoadHit {
	readonly distMeters: number
	readonly roadBearingDeg: number
	readonly towardRoadDeg: number
}

function bearingDeg(dxMeters: number, dyMeters: number): number {
	// Return clockwise compass azimuth in degrees (+y is north, +x is east).
	const deg = Math.atan2(dxMeters, dyMeters) * RAD_TO_DEG

	return (deg + 360) % 360
}

function findNearestRoad(
	index: RoadSegmentIndex,
	lon: number,
	lat: number,
	preferPaths: boolean
): NearestRoadHit | null {
	const metersPerDegLat = EARTH_RADIUS_METERS * DEG_TO_RAD
	const metersPerDegLon = metersPerDegLat * index.cosLat
	const maxDegLat = MAX_SNAP_DISTANCE_METERS / metersPerDegLat
	const maxDegLon = MAX_SNAP_DISTANCE_METERS / metersPerDegLon

	let bestDistSq = MAX_SNAP_DISTANCE_METERS * MAX_SNAP_DISTANCE_METERS
	let bestScore = Infinity
	let bestHit: NearestRoadHit | null = null

	for (const seg of index.segments) {
		const minX = seg.ax < seg.bx ? seg.ax : seg.bx
		const maxX = seg.ax > seg.bx ? seg.ax : seg.bx

		if (lon < minX - maxDegLon || lon > maxX + maxDegLon) continue

		const minY = seg.ay < seg.by ? seg.ay : seg.by
		const maxY = seg.ay > seg.by ? seg.ay : seg.by

		if (lat < minY - maxDegLat || lat > maxY + maxDegLat) continue

		const axM = (seg.ax - lon) * metersPerDegLon
		const ayM = (seg.ay - lat) * metersPerDegLat
		const bxM = (seg.bx - lon) * metersPerDegLon
		const byM = (seg.by - lat) * metersPerDegLat

		const dx = bxM - axM
		const dy = byM - ayM
		const lenSq = dx * dx + dy * dy

		if (lenSq < MIN_ROAD_SEGMENT_LEN_SQ) continue

		const t = Math.max(0, Math.min(1, -(axM * dx + ayM * dy) / lenSq))
		const nearX = axM + dx * t
		const nearY = ayM + dy * t
		const distSq = nearX * nearX + nearY * nearY

		if (distSq > bestDistSq) continue

		// Lamps and traffic signals prefer motorized roads over adjacent footpaths when both are close.
		const penalty = !preferPaths && seg.isPath ? 1.8 : 1
		const score = distSq * penalty * penalty

		if (score < bestScore) {
			bestScore = score
			bestDistSq = Math.max(distSq, bestDistSq)

			const distMeters = Math.sqrt(distSq)
			const roadBearingDeg = bearingDeg(dx, dy)

			const towardRoadDeg = distMeters > ON_CENTERLINE_METERS ? bearingDeg(nearX, nearY) : (roadBearingDeg + 90) % 360

			bestHit = { distMeters, roadBearingDeg, towardRoadDeg }
		}
	}

	return bestHit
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
	const hit = findNearestRoad(roadIndex, lon, lat, preferPaths)

	if (!hit) {
		// Deterministic varied fallback when no road geometry lies within 28 m (such as inside a wide plaza).
		const hash = Math.imul(Math.round(lon * 1e5) ^ Math.imul(Math.round(lat * 1e5), 374_761_393), 668_265_263) >>> 0

		return (hash % 8) * 45
	}

	const rawDir = typeof directionValue === "string" ? directionValue.trim().toLowerCase() : ""

	if (rawDir === "forward") return hit.roadBearingDeg

	if (rawDir === "backward") return (hit.roadBearingDeg + 180) % 360

	if (prop === StreetProp.Lamp || prop === StreetProp.Signal || prop === StreetProp.Bench) {
		return hit.towardRoadDeg
	}

	return hit.roadBearingDeg
}
