// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Motorized road carriageway exclusion mask for 3D instanced trees.
 *
 *   Computes each loaded road segment's rendered asphalt half-width at the tile's latitude
 *   so mislocated OSM street-tree nodes and scattered forest trees never stand inside road lanes.
 */

const EARTH_RADIUS_METERS = 6_371_008.8
const DEG_TO_RAD = Math.PI / 180
const REFERENCE_COS_LAT = Math.cos((40 * Math.PI) / 180)
const TRUNK_CLEARANCE_METERS = 0.45
const MIN_EXPLICIT_WIDTH_METERS = 1.5
const MAX_EXPLICIT_WIDTH_METERS = 60
const MAX_PLAUSIBLE_LANES = 12
const MIN_SEGMENT_LEN_SQ = 1e-6

/**
 * Default carriageway full widths in meters matching `@mailwoman/cartographer/base/road-width`.
 */
function roadFullWidthMeters(props: Readonly<Record<string, unknown>>): number {
	const explicitWidth = Number(props["width"])

	if (
		Number.isFinite(explicitWidth) &&
		explicitWidth > MIN_EXPLICIT_WIDTH_METERS &&
		explicitWidth < MAX_EXPLICIT_WIDTH_METERS
	) {
		return explicitWidth
	}

	const lanes = Number(props["lanes"])

	if (Number.isFinite(lanes) && lanes >= 1 && lanes <= MAX_PLAUSIBLE_LANES) {
		return Math.max(4, lanes * 3.25)
	}

	const kind = String(props["kind"] ?? "")
	const detail = String(props["kind_detail"] ?? "")

	if (kind === "highway") return 16

	if (kind === "major_road") {
		if (detail === "trunk" || detail === "primary") return 13

		return 10
	}

	if (kind === "minor_road") {
		if (detail === "service" || detail === "living_street") return 5.5

		return 7.5
	}

	return 0
}

interface MaskedRoadSegment {
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly minX: number
	readonly maxX: number
	readonly minY: number
	readonly maxY: number
	readonly halfWidthSqM: number
}

/**
 * Indexed motorized road segments used to reject tree trunks falling inside road asphalt.
 */
export interface RoadCarriagewayMask {
	readonly segments: readonly MaskedRoadSegment[]
	readonly metersPerDegLat: number
	readonly metersPerDegLon: number
	readonly maxPadDegLat: number
	readonly maxPadDegLon: number
}

/**
 * Builds a road carriageway mask from loaded GeoJSON `roads` vector-tile features.
 */
export function buildRoadCarriagewayMask(
	features: ReadonlyArray<{
		readonly geometry: { readonly type: string; readonly coordinates?: unknown }
		readonly properties?: Readonly<Record<string, unknown>>
	}>,
	centerLat: number
): RoadCarriagewayMask {
	const cosLat = Math.max(0.05, Math.cos(centerLat * DEG_TO_RAD))
	const latScale = cosLat / REFERENCE_COS_LAT
	const metersPerDegLat = EARTH_RADIUS_METERS * DEG_TO_RAD
	const metersPerDegLon = metersPerDegLat * cosLat
	const segments: MaskedRoadSegment[] = []
	let maxHalfWidthM = 0

	for (const feature of features) {
		const props = feature.properties ?? {}

		if (props["is_tunnel"]) continue

		const fullWidthM = roadFullWidthMeters(props)

		if (fullWidthM <= 0) continue

		const geom = feature.geometry

		if (geom.type !== "LineString" && geom.type !== "MultiLineString") continue

		const halfWidthM = fullWidthM * 0.5 * latScale + TRUNK_CLEARANCE_METERS
		maxHalfWidthM = Math.max(maxHalfWidthM, halfWidthM)

		const halfWidthSqM = halfWidthM * halfWidthM

		const lines =
			geom.type === "LineString"
				? [geom.coordinates as ReadonlyArray<readonly number[]>]
				: (geom.coordinates as ReadonlyArray<ReadonlyArray<readonly number[]>>)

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
					halfWidthSqM,
				})
			}
		}
	}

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

		const axM = (seg.ax - lon) * metersPerDegLon
		const ayM = (seg.ay - lat) * metersPerDegLat
		const bxM = (seg.bx - lon) * metersPerDegLon
		const byM = (seg.by - lat) * metersPerDegLat
		const dx = bxM - axM
		const dy = byM - ayM
		const lenSq = dx * dx + dy * dy

		if (lenSq < MIN_SEGMENT_LEN_SQ) {
			if (axM * axM + ayM * ayM <= seg.halfWidthSqM) return true

			continue
		}

		const t = Math.max(0, Math.min(1, -(axM * dx + ayM * dy) / lenSq))
		const nearX = axM + dx * t
		const nearY = ayM + dy * t

		if (nearX * nearX + nearY * nearY <= seg.halfWidthSqM) return true
	}

	return false
}
