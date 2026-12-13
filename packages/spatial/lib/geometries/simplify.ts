// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Simplifies a polygon or multipolygon by Douglas-Peucker over each ring,
 *   for a place boundary drawn on a map.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"

import { planarSegmentDistanceSquared } from "#distance"
import type { ParsedGeometry } from "#geometries/polygon"
import { polygonAreaM2 } from "#geometries/ring-blob"
import { roundCoordinate } from "#geometries/rounding"

type Position = [number, number, ...number[]]

type Ring = Position[]

/**
 * A polygon or multipolygon geometry, as GeoJSON holds it.
 */
export type AreaGeometry = { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] }

/**
 * The fewest distinct vertices a planar polygon ring requires.
 */
const MIN_OPEN_RING_VERTICES = 3

/**
 * The fewest positions a closed ring can hold.
 */
const MIN_RING_POSITIONS = 4

/**
 * The positions a ring keeps when the tolerance collapses it.
 */
const COLLAPSED_RING_POSITIONS = 8

/**
 * Marks kept vertices of an open closed-loop vertex list using iterative Douglas-Peucker,
 * with an explicit stack so a ring of a million positions cannot overflow the call stack.
 */
function markKeptRingVertices(
	ring: ReadonlyArray<readonly [number, number, ...number[]]>,
	openCount: number,
	tolerance: number
): Uint8Array {
	const keep = new Uint8Array(openCount)
	const origin = ring[0]!

	// A closed ring's end points coincide, so the farthest position from the start anchors the split.
	let anchor = 0
	let farthest = -1

	for (let i = 1; i < openCount; i++) {
		const pt = ring[i]!
		const dx = pt[0] - origin[0]
		const dy = pt[1] - origin[1]
		const distance = dx * dx + dy * dy

		if (distance > farthest) {
			farthest = distance
			anchor = i
		}
	}

	keep[0] = 1
	keep[anchor] = 1

	const stack: number[] = [0, anchor, anchor, openCount]
	const squaredTolerance = tolerance * tolerance

	while (stack.length >= 2) {
		const end = stack.pop()!
		const start = stack.pop()!

		if (end - start <= 1) continue

		const a = ring[start]!
		const b = ring[end % openCount]!
		let worst = -1
		let worstDistance = squaredTolerance

		for (let i = start + 1; i < end; i++) {
			const pt = ring[i]!
			const distance = planarSegmentDistanceSquared(pt[0], pt[1], a[0], a[1], b[0], b[1])

			if (distance > worstDistance) {
				worst = i
				worstDistance = distance
			}
		}

		if (worst !== -1) {
			keep[worst] = 1
			stack.push(start, worst, worst, end)
		}
	}

	return keep
}

/**
 * Simplifies an open 2D vertex list representing a closed polygon ring with iterative Douglas-Peucker,
 * returning the original vertices when simplification would collapse the ring below three vertices.
 *
 * @public
 */
export function simplifyPlanarRing(
	points: ReadonlyArray<readonly [number, number]>,
	tolerance: number
): Array<readonly [number, number]> {
	const count = points.length

	if (count <= MIN_RING_POSITIONS || tolerance <= 0) return [...points]

	const keep = markKeptRingVertices(points, count, tolerance)
	const kept: Array<readonly [number, number]> = []

	for (let i = 0; i < count; i++) {
		if (keep[i] === 1) {
			kept.push(points[i]!)
		}
	}

	return kept.length >= MIN_OPEN_RING_VERTICES ? kept : [...points]
}

/**
 * Lists a closed GeoJSON ring's kept positions.
 */
function simplifyRing(ring: Ring, tolerance: number): Ring {
	const openCount = ring.length - 1
	const keep = markKeptRingVertices(ring, openCount, tolerance)
	const kept: Ring = []

	for (let i = 0; i < openCount; i++) {
		if (keep[i] === 1) {
			kept.push(ring[i]!)
		}
	}

	kept.push(ring[openCount]!)

	return kept
}

/**
 * Returns a closed ring of evenly spaced positions from a ring too small to simplify.
 */
function sampleRing(ring: Ring): Ring {
	if (ring.length <= COLLAPSED_RING_POSITIONS) return ring

	const last = ring.length - 1
	const steps = COLLAPSED_RING_POSITIONS - 1

	return Array.from({ length: COLLAPSED_RING_POSITIONS }, (_, step) => ring[Math.round((step * last) / steps)]!)
}

/**
 * Simplifies each ring and rounds its positions to two dimensions at the given precision.
 *
 * A polygon whose outer ring collapses below a closed ring keeps a few evenly spaced
 * positions from that ring, so a small island still draws at a bounded size.
 * An inner ring that collapses drops.
 */
export function simplifyAreaGeometry(geometry: AreaGeometry, tolerance: number, decimals = 5): AreaGeometry {
	const polygon = (rings: Ring[]): Ring[] =>
		rings.flatMap((ring, index) => {
			const simplified = ring.length > MIN_RING_POSITIONS ? simplifyRing(ring, tolerance) : ring

			const kept = simplified.length >= MIN_RING_POSITIONS ? simplified : index === 0 ? sampleRing(ring) : null

			return kept
				? [kept.map(([lon, lat]): Position => [roundCoordinate(lon, decimals), roundCoordinate(lat, decimals)])]
				: []
		})

	return geometry.type === "Polygon"
		? { type: "Polygon", coordinates: polygon(geometry.coordinates) }
		: { type: "MultiPolygon", coordinates: geometry.coordinates.map(polygon) }
}

/**
 * Type predicate for a GeoJSON `Polygon` or `MultiPolygon` geometry matching {@linkcode AreaGeometry}.
 *
 * @public
 */
export function isAreaGeometry(geometry: unknown): geometry is AreaGeometry {
	if (!geometry || typeof geometry !== "object") return false

	const candidate = geometry as { type?: unknown; coordinates?: unknown }

	return (candidate.type === "Polygon" || candidate.type === "MultiPolygon") && Array.isArray(candidate.coordinates)
}

/**
 * Extracts a GeoJSON `Polygon` or `MultiPolygon` from a parsed geometry, returning `null` for other kinds.
 *
 * @public
 */
export function asAreaGeometry(geometry: ParsedGeometry | null | undefined): AreaGeometry | null {
	return isAreaGeometry(geometry) ? geometry : null
}

/**
 * Options for {@linkcode fitAreaGeometry}.
 */
export interface FitAreaGeometryOptions {
	/**
	 * Initial Douglas-Peucker simplification tolerance in degrees.
	 */
	tolerance: number
	/**
	 * Maximum serialized JSON byte length for the simplified geometry.
	 */
	maxBytes: number
	/**
	 * Coarsest simplification tolerance reached before dropping small multipolygon parts.
	 *
	 * @defaultValue `0.5`
	 */
	maxTolerance?: number
	/**
	 * Decimal coordinate rounding precision passed to {@linkcode simplifyAreaGeometry}.
	 *
	 * @defaultValue `5`
	 */
	decimals?: number
}

/**
 * Result returned by {@linkcode fitAreaGeometry}.
 */
export interface FitAreaGeometryResult {
	geometry: AreaGeometry
	json: string
	bytes: number
	coarsened: boolean
}

const DEFAULT_MAX_FIT_TOLERANCE = 0.5

/**
 * Drops a multipolygon's smallest parts (by spherical area) until the JSON representation fits `maxBytes`.
 *
 * Always keeps at least the single largest part so an archipelago never empties completely.
 *
 * @public
 */
export function trimMultiPolygonToByteBudget(
	geometry: AreaGeometry,
	maxBytes: number
): { geometry: AreaGeometry; json: string; bytes: number } {
	if (geometry.type !== "MultiPolygon") {
		const json = stringifyJSON(geometry)

		return { geometry, json, bytes: json.length }
	}

	const largestFirst = geometry.coordinates
		.map((polygon) => ({
			polygon,
			area: polygonAreaM2({ type: "Polygon", coordinates: polygon }),
		}))
		.toSorted((a, b) => b.area - a.area)

	const kept: Ring[][] = []
	let bytes = stringifyJSON({ type: "MultiPolygon", coordinates: [] }).length

	for (const { polygon } of largestFirst) {
		const partBytes = stringifyJSON(polygon).length + 1

		if (bytes + partBytes > maxBytes && kept.length) break

		kept.push(polygon)
		bytes += partBytes
	}

	const trimmed: AreaGeometry = { type: "MultiPolygon", coordinates: kept }
	const json = stringifyJSON(trimmed)

	return { geometry: trimmed, json, bytes: json.length }
}

/**
 * Simplifies an areal geometry until its serialized JSON fits `options.maxBytes`.
 *
 * Doubles the Douglas-Peucker tolerance up to `options.maxTolerance`.
 * If a multipolygon still exceeds `options.maxBytes`, drops its smallest parts by spherical area.
 *
 * @public
 */
export function fitAreaGeometry(geometry: AreaGeometry, options: FitAreaGeometryOptions): FitAreaGeometryResult {
	const maxTolerance = options.maxTolerance ?? DEFAULT_MAX_FIT_TOLERANCE
	const decimals = options.decimals ?? 5

	let current = options.tolerance
	let simplified = simplifyAreaGeometry(geometry, current, decimals)
	let json = stringifyJSON(simplified)

	while (json.length > options.maxBytes && current < maxTolerance) {
		current = Math.min(current * 2, maxTolerance)
		simplified = simplifyAreaGeometry(geometry, current, decimals)
		json = stringifyJSON(simplified)
	}

	if (json.length > options.maxBytes && simplified.type === "MultiPolygon") {
		const trimmed = trimMultiPolygonToByteBudget(simplified, options.maxBytes)

		return {
			geometry: trimmed.geometry,
			json: trimmed.json,
			bytes: trimmed.bytes,
			coarsened: true,
		}
	}

	return {
		geometry: simplified,
		json,
		bytes: json.length,
		coarsened: current !== options.tolerance,
	}
}
