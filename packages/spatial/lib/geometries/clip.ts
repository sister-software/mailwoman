// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Sutherland-Hodgman polygon clipping against an axis-aligned rectangle or WGS-84 bounding box,
 * and spherical intersection-area computation over clipped rings.
 */

import { splitBoundsAtAntimeridian, type LatLonBounds } from "#bbox"
import { arealPolygons, type MultiPolygonRings, type ParsedGeometry } from "#geometries/polygon"
import { ringSignedAreaM2 } from "#geometries/ring-blob"

type Vertex = readonly [number, number]

const MINIMUM_CLIPPED_VERTICES = 3

/**
 * Axis-aligned 2D rectangle used for planar Sutherland-Hodgman ring clipping.
 *
 * @public
 */
export interface PlanarBounds {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
}

/**
 * Clips an open vertex list against one half-plane of an axis-aligned rectangle.
 */
function clipEdge(
	vertices: readonly Vertex[],
	inside: (point: Vertex) => boolean,
	intersect: (a: Vertex, b: Vertex) => Vertex
): Vertex[] {
	if (!vertices.length) return []

	const output: Vertex[] = []
	let previous = vertices.at(-1)!
	let previousInside = inside(previous)

	for (const current of vertices) {
		const currentInside = inside(current)

		if (currentInside) {
			if (!previousInside) {
				output.push(intersect(previous, current))
			}

			output.push(current)
		} else if (previousInside) {
			output.push(intersect(previous, current))
		}

		previous = current
		previousInside = currentInside
	}

	return output
}

function intersectVertical(a: Vertex, b: Vertex, lon: number): Vertex {
	const dx = b[0] - a[0]

	if (dx === 0) return [lon, a[1]]

	const t = (lon - a[0]) / dx

	return [lon, a[1] + t * (b[1] - a[1])]
}

function intersectHorizontal(a: Vertex, b: Vertex, lat: number): Vertex {
	const dy = b[1] - a[1]

	if (dy === 0) return [a[0], lat]

	const t = (lat - a[1]) / dy

	return [a[0] + t * (b[0] - a[0]), lat]
}

/**
 * Clips a 2D polygon ring to an axis-aligned rectangle with Sutherland-Hodgman half-plane clipping.
 *
 * Accepts an open vertex list or a closed linear ring (`first === last`) and returns an open list.
 * Returns an empty array when the clipped polygon has fewer than three vertices.
 *
 * @public
 */
export function clipRingToBox(
	ring: ReadonlyArray<readonly number[]>,
	bounds: PlanarBounds
): Array<readonly [number, number]> {
	if (ring.length < MINIMUM_CLIPPED_VERTICES) return []

	let ringMinX = Infinity
	let ringMaxX = -Infinity
	let ringMinY = Infinity
	let ringMaxY = -Infinity

	for (const point of ring) {
		const x = point[0]!
		const y = point[1]!

		ringMinX = Math.min(ringMinX, x)
		ringMaxX = Math.max(ringMaxX, x)
		ringMinY = Math.min(ringMinY, y)
		ringMaxY = Math.max(ringMaxY, y)
	}

	// Fast reject when the ring's bounding box is disjoint from `bounds`.
	if (ringMaxX <= bounds.minX || ringMinX >= bounds.maxX || ringMaxY <= bounds.minY || ringMinY >= bounds.maxY) {
		return []
	}

	const first = ring[0]!
	const last = ring.at(-1)!
	const isClosed = first[0] === last[0] && first[1] === last[1]
	const openCount = isClosed ? ring.length - 1 : ring.length

	if (openCount < MINIMUM_CLIPPED_VERTICES) return []

	// Fast path when every vertex already lies inside `bounds` (no clipping needed).
	if (ringMinX >= bounds.minX && ringMaxX <= bounds.maxX && ringMinY >= bounds.minY && ringMaxY <= bounds.maxY) {
		const copy: Array<readonly [number, number]> = new Array(openCount)

		for (let index = 0; index < openCount; index++) {
			const point = ring[index]!

			copy[index] = [point[0]!, point[1]!]
		}

		return copy
	}

	let vertices: readonly Vertex[] = (isClosed ? ring.slice(0, -1) : ring) as readonly Vertex[]

	if (ringMinX < bounds.minX) {
		vertices = clipEdge(
			vertices,
			(p) => p[0] >= bounds.minX,
			(a, b) => intersectVertical(a, b, bounds.minX)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return []
	}

	if (ringMaxX > bounds.maxX) {
		vertices = clipEdge(
			vertices,
			(p) => p[0] <= bounds.maxX,
			(a, b) => intersectVertical(a, b, bounds.maxX)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return []
	}

	if (ringMinY < bounds.minY) {
		vertices = clipEdge(
			vertices,
			(p) => p[1] >= bounds.minY,
			(a, b) => intersectHorizontal(a, b, bounds.minY)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return []
	}

	if (ringMaxY > bounds.maxY) {
		vertices = clipEdge(
			vertices,
			(p) => p[1] <= bounds.maxY,
			(a, b) => intersectHorizontal(a, b, bounds.maxY)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return []
	}

	return [...vertices]
}

/**
 * Clips one GeoJSON linear ring to a non-wrapping {@linkcode LatLonBounds} rectangle.
 *
 * Returns a closed linear ring (`first === last`, at least 4 positions) or `null`
 * when the clipped polygon has fewer than three vertices.
 */
function clipSingleRing(ring: ReadonlyArray<readonly number[]>, bounds: LatLonBounds): number[][] | null {
	const vertices = clipRingToBox(ring, {
		minX: bounds.minLon,
		minY: bounds.minLat,
		maxX: bounds.maxLon,
		maxY: bounds.maxLat,
	})

	if (vertices.length < MINIMUM_CLIPPED_VERTICES) return null

	const closed: number[][] = new Array(vertices.length + 1)

	for (let index = 0; index < vertices.length; index++) {
		const point = vertices[index]!

		closed[index] = [point[0], point[1]]
	}

	closed[vertices.length] = [vertices[0]![0], vertices[0]![1]]

	return closed
}

/**
 * Clips a `MultiPolygonRings` coordinate tree to a non-wrapping {@linkcode LatLonBounds} rectangle.
 *
 * Polygons whose clipped exterior ring is empty are dropped, and empty clipped holes are omitted.
 *
 * @public
 */
export function clipRingsToBounds(polygons: MultiPolygonRings, bounds: LatLonBounds): MultiPolygonRings {
	const clippedPolygons: number[][][][] = []

	for (const rings of polygons) {
		const exterior = rings[0]

		if (!exterior) continue

		const clippedExterior = clipSingleRing(exterior, bounds)

		if (!clippedExterior) continue

		const clippedRings: number[][][] = [clippedExterior]

		for (let index = 1; index < rings.length; index++) {
			const hole = rings[index]

			if (!hole) continue

			const clippedHole = clipSingleRing(hole, bounds)

			if (clippedHole) {
				clippedRings.push(clippedHole)
			}
		}

		clippedPolygons.push(clippedRings)
	}

	return clippedPolygons
}

/**
 * Spherical area in square meters of the intersection between `geometry` and `bounds`.
 *
 * Antimeridian-crossing bounds split across `±180°` and sum both clipped halves.
 * Interior holes subtract from their enclosing exterior ring regardless of winding order.
 *
 * Returns `0` for `null`, non-areal geometries, zero-area boxes, or disjoint shapes.
 *
 * @public
 */
export function boundsIntersectionAreaM2(geometry: ParsedGeometry | null, bounds: LatLonBounds): number {
	if (bounds.maxLat <= bounds.minLat) return 0

	const polygons = arealPolygons(geometry)

	if (!polygons) return 0

	let total = 0

	for (const part of splitBoundsAtAntimeridian(bounds)) {
		if (part.maxLon <= part.minLon) continue

		const clipped = clipRingsToBounds(polygons, part)

		for (const rings of clipped) {
			const exterior = rings[0]

			if (!exterior) continue

			let net = Math.abs(ringSignedAreaM2(exterior))

			for (let index = 1; index < rings.length; index++) {
				const hole = rings[index]

				if (hole) {
					net -= Math.abs(ringSignedAreaM2(hole))
				}
			}

			total += Math.max(0, net)
		}
	}

	return total
}
