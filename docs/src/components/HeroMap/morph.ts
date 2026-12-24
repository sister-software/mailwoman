// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Smooth polygon morphing between nested geographic outlines (country -> region -> city -> footprint).
 *
 * Resamples the primary outer ring of each geometry to an equal-arc-length vertex ring aligned
 * by northernmost vertex and consistent clockwise winding so outlines contract without twisting.
 */

import type { FeatureCollection, Geometry, Position } from "geojson"

const DEFAULT_SAMPLE_COUNT = 220
const MIN_CLOSED_RING_VERTICES = 4
const MIN_VISIBLE_ISLAND_SCALE = 0.04

type Ring = readonly Position[]

function extractOuterRings(geometry: Geometry): Ring[] {
	if (geometry.type === "Polygon") {
		return geometry.coordinates[0] ? [geometry.coordinates[0]] : []
	}

	if (geometry.type === "MultiPolygon") {
		return geometry.coordinates.map((polygon) => polygon[0]).filter((ring): ring is Position[] => Boolean(ring?.length))
	}

	return []
}

function ringSignedArea(ring: Ring): number {
	let area = 0

	for (let i = 0; i < ring.length - 1; i++) {
		const a = ring[i]!
		const b = ring[i + 1]!
		area += a[0]! * b[1]! - b[0]! * a[1]!
	}

	return area * 0.5
}

function ringCentroid(ring: Ring): [number, number] {
	let sumX = 0
	let sumY = 0
	const last = ring.at(-1)

	const count =
		ring.length > 1 && last != null && ring[0]![0] === last[0] && ring[0]![1] === last[1]
			? ring.length - 1
			: ring.length

	if (count === 0) return [0, 0]

	for (let i = 0; i < count; i++) {
		sumX += ring[i]![0]!
		sumY += ring[i]![1]!
	}

	return [sumX / count, sumY / count]
}

function normalizeClockwise(ring: Ring): Position[] {
	const pts = ring.slice()

	if (pts.length > 1) {
		const first = pts[0]!
		const last = pts.at(-1)!

		if (first[0] !== last[0] || first[1] !== last[1]) {
			pts.push([first[0]!, first[1]!])
		}
	}

	// Standardize winding (negative signed area = clockwise in lon/lat) so source and target align.
	if (ringSignedArea(pts) > 0) {
		pts.reverse()
	}

	return pts
}

function rotateToNorthmost(ring: Position[]): Position[] {
	if (ring.length < MIN_CLOSED_RING_VERTICES) return ring

	const open = ring.slice(0, -1)
	let bestIndex = 0
	let bestLat = -Infinity

	for (let i = 0; i < open.length; i++) {
		const lat = open[i]![1]!

		if (lat > bestLat) {
			bestLat = lat
			bestIndex = i
		}
	}

	const rotated = [...open.slice(bestIndex), ...open.slice(0, bestIndex)]
	rotated.push([rotated[0]![0]!, rotated[0]![1]!])

	return rotated
}

function resampleRing(rawRing: Ring, sampleCount: number): Position[] {
	const ring = rotateToNorthmost(normalizeClockwise(rawRing))

	if (ring.length < 2) return []

	const cumLengths: number[] = [0]
	let total = 0

	for (let i = 1; i < ring.length; i++) {
		const prev = ring[i - 1]!
		const curr = ring[i]!
		total += Math.hypot(curr[0]! - prev[0]!, curr[1]! - prev[1]!)
		cumLengths.push(total)
	}

	if (total === 0) {
		const pt = ring[0]!

		return Array.from({ length: sampleCount + 1 }, () => [pt[0]!, pt[1]!])
	}

	const sampled: Position[] = []
	let segIdx = 0

	for (let s = 0; s < sampleCount; s++) {
		const targetDist = (s / sampleCount) * total

		while (segIdx < cumLengths.length - 2 && cumLengths[segIdx + 1]! < targetDist) {
			segIdx += 1
		}

		const segStart = cumLengths[segIdx]!
		const segEnd = cumLengths[segIdx + 1]!
		const span = segEnd - segStart
		const frac = span > 0 ? (targetDist - segStart) / span : 0
		const a = ring[segIdx]!
		const b = ring[segIdx + 1]!

		sampled.push([a[0]! + (b[0]! - a[0]!) * frac, a[1]! + (b[1]! - a[1]!) * frac])
	}

	sampled.push([sampled[0]![0]!, sampled[0]![1]!])

	return sampled
}

function splitPrimaryAndSecondary(geometry: Geometry): { primary: Ring; secondary: Ring[] } | null {
	const rings = extractOuterRings(geometry)

	if (!rings.length) return null

	const sorted = rings
		.map((ring) => ({ ring, area: Math.abs(ringSignedArea(ring)) }))
		.toSorted((left, right) => right.area - left.area)

	return {
		primary: sorted[0]!.ring,
		secondary: sorted.slice(1).map((entry) => entry.ring),
	}
}

export interface OutlineMorphPlan {
	readonly fromPrimary: readonly Position[]
	readonly toPrimary: readonly Position[]
	readonly secondaryFrom: readonly {
		readonly ring: readonly Position[]
		readonly centroid: readonly [number, number]
	}[]
	readonly targetGeometry: Geometry
}

/**
 * Prepares a reusable morph plan between two polygon/multipolygon geometries.
 */
export function prepareOutlineMorph(
	fromGeometry: Geometry,
	toGeometry: Geometry,
	sampleCount = DEFAULT_SAMPLE_COUNT
): OutlineMorphPlan | null {
	const fromParts = splitPrimaryAndSecondary(fromGeometry)
	const toParts = splitPrimaryAndSecondary(toGeometry)

	if (!fromParts || !toParts) return null

	const fromPrimary = resampleRing(fromParts.primary, sampleCount)
	const toPrimary = resampleRing(toParts.primary, sampleCount)

	if (!fromPrimary.length || fromPrimary.length !== toPrimary.length) return null

	const secondaryFrom = fromParts.secondary.map((ring) => ({
		ring,
		centroid: ringCentroid(ring),
	}))

	return {
		fromPrimary,
		toPrimary,
		secondaryFrom,
		targetGeometry: toGeometry,
	}
}

function easeInOutCubic(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/**
 * Evaluates a morph plan at normalized progress `t` in `[0, 1]` and returns a GeoJSON FeatureCollection.
 */
export function evaluateOutlineMorph(plan: OutlineMorphPlan, t: number): FeatureCollection {
	const clamped = Math.max(0, Math.min(1, t))

	if (clamped >= 1) {
		return {
			type: "FeatureCollection",
			features: [{ type: "Feature", properties: {}, geometry: plan.targetGeometry }],
		}
	}

	const eased = easeInOutCubic(clamped)

	const primaryRing: Position[] = plan.fromPrimary.map((start, index) => {
		const end = plan.toPrimary[index]!

		return [start[0]! + (end[0]! - start[0]!) * eased, start[1]! + (end[1]! - start[1]!) * eased]
	})

	// Contract secondary islands smoothly to their centroids during the first half of the morph.
	const secondaryScale = Math.max(0, 1 - eased * 2.2)
	const polygons: Position[][][] = [[primaryRing]]

	if (secondaryScale > MIN_VISIBLE_ISLAND_SCALE) {
		for (const island of plan.secondaryFrom) {
			const [cx, cy] = island.centroid

			const shrunk = island.ring.map((pt) => [cx + (pt[0]! - cx) * secondaryScale, cy + (pt[1]! - cy) * secondaryScale])

			polygons.push([shrunk])
		}
	}

	return {
		type: "FeatureCollection",
		features: [
			{
				type: "Feature",
				properties: {},
				geometry:
					polygons.length === 1
						? { type: "Polygon", coordinates: polygons[0]! }
						: { type: "MultiPolygon", coordinates: polygons },
			},
		],
	}
}
