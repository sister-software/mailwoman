// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Sutherland-Hodgman polygon clipping against an axis-aligned WGS-84 bounding box
 *   and spherical intersection-area computation over clipped rings.
 */

import { splitBoundsAtAntimeridian, type LatLonBounds } from "#bbox"
import { arealPolygons, type MultiPolygonRings, type ParsedGeometry } from "#geometries/polygon"
import { ringSignedAreaM2 } from "#geometries/ring-blob"

type Vertex = readonly [number, number]

const MINIMUM_CLIPPED_VERTICES = 3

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
 * Clips one GeoJSON linear ring to a non-wrapping {@linkcode LatLonBounds} rectangle.
 *
 * Returns a closed linear ring (`first === last`, at least 4 positions) or `null`
 * when the clipped polygon has fewer than three vertices.
 */
function clipSingleRing(ring: ReadonlyArray<readonly number[]>, bounds: LatLonBounds): number[][] | null {
	if (ring.length < MINIMUM_CLIPPED_VERTICES) return null

	let ringMinLon = Infinity
	let ringMaxLon = -Infinity
	let ringMinLat = Infinity
	let ringMaxLat = -Infinity

	for (const point of ring) {
		const lon = point[0]!
		const lat = point[1]!

		ringMinLon = Math.min(ringMinLon, lon)
		ringMaxLon = Math.max(ringMaxLon, lon)
		ringMinLat = Math.min(ringMinLat, lat)
		ringMaxLat = Math.max(ringMaxLat, lat)
	}

	// Fast reject when the ring's bounding box is disjoint from `bounds`.
	if (
		ringMaxLon <= bounds.minLon ||
		ringMinLon >= bounds.maxLon ||
		ringMaxLat <= bounds.minLat ||
		ringMinLat >= bounds.maxLat
	) {
		return null
	}

	// Fast path when every vertex already lies inside `bounds` (no clipping needed).
	if (
		ringMinLon >= bounds.minLon &&
		ringMaxLon <= bounds.maxLon &&
		ringMinLat >= bounds.minLat &&
		ringMaxLat <= bounds.maxLat
	) {
		const first = ring[0]!
		const last = ring.at(-1)!
		const copy: number[][] = new Array(ring.length)

		for (let index = 0; index < ring.length; index++) {
			const point = ring[index]!

			copy[index] = [point[0]!, point[1]!]
		}

		if (first[0] !== last[0] || first[1] !== last[1]) {
			copy.push([first[0]!, first[1]!])
		}

		return copy
	}

	const first = ring[0]!
	const last = ring.at(-1)!
	const isClosed = first[0] === last[0] && first[1] === last[1]
	let vertices: readonly Vertex[] = (isClosed ? ring.slice(0, -1) : ring) as readonly Vertex[]

	if (ringMinLon < bounds.minLon) {
		vertices = clipEdge(
			vertices,
			(p) => p[0] >= bounds.minLon,
			(a, b) => intersectVertical(a, b, bounds.minLon)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return null
	}

	if (ringMaxLon > bounds.maxLon) {
		vertices = clipEdge(
			vertices,
			(p) => p[0] <= bounds.maxLon,
			(a, b) => intersectVertical(a, b, bounds.maxLon)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return null
	}

	if (ringMinLat < bounds.minLat) {
		vertices = clipEdge(
			vertices,
			(p) => p[1] >= bounds.minLat,
			(a, b) => intersectHorizontal(a, b, bounds.minLat)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return null
	}

	if (ringMaxLat > bounds.maxLat) {
		vertices = clipEdge(
			vertices,
			(p) => p[1] <= bounds.maxLat,
			(a, b) => intersectHorizontal(a, b, bounds.maxLat)
		)

		if (vertices.length < MINIMUM_CLIPPED_VERTICES) return null
	}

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
