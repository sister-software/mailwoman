// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file H3 hierarchy semantics: explicit separation between native H3 index lineage
 * (`cellToParent` / `cellToChildren`), geometric interior overlap, and single-count
 * direct point aggregation.
 *
 * H3 cells are non-nested across resolutions (aperture-7 hexagons rotate across
 * Class II and Class III resolutions).
 * Native parent/child functions track index lineage.
 * Geometric sub-zone overlap tests polygon interiors independently of lineage.
 * Geographic point counts index each original point directly at the requested resolution.
 *
 * @see {@link https://github.com/opengeospatial/ogcapi-discrete-global-grid-systems/issues/108 | OGC DGGS Issue #108}
 */

import {
	cellToBoundary,
	cellToChildren,
	cellToLatLng,
	cellToParent,
	getResolution,
	latLngToCell,
	polygonToCellsExperimental,
	POLYGON_TO_CELLS_FLAGS,
	type H3Cell,
} from "@sister.software/h3"

import { isValidLatitude, isValidLongitude } from "#coordinate/bounds"
import { ConversionFactor } from "#distance"
import { H3_MAX_RESOLUTION, isH3Cell } from "#h3/cell"
import type { GeoCoordinate } from "#position"

/**
 * Half-turn in decimal degrees used to wrap antimeridian longitude deltas into `[-180, 180]`.
 */
const HALF_CIRCLE_DEG = 180

/**
 * Full-turn in decimal degrees used to normalize wrapped longitude deltas.
 */
const FULL_CIRCLE_DEG = 360

/**
 * Minimum vertex count required for a non-degenerate clipped polygon.
 */
const MIN_POLYGON_VERTICES = 3

/**
 * Minimum clipped polygon area in squared degrees treated as positive interior overlap
 * rather than a shared vertex or collinear boundary edge.
 */
const INTERIOR_AREA_EPSILON = 1e-18

function assertValidH3Cell(cell: string): H3Cell {
	const normalized = cell.trim().toLowerCase()

	if (!isH3Cell(normalized)) {
		throw new RangeError(`Invalid H3 cell "${cell}"`)
	}

	return normalized
}

function assertValidH3Resolution(resolution: number): void {
	if (!Number.isInteger(resolution) || resolution < 0 || resolution > H3_MAX_RESOLUTION) {
		throw new RangeError(`H3 resolution ${resolution} is outside 0..${H3_MAX_RESOLUTION}`)
	}
}

/**
 * Returns the native H3 index-lineage parent of `cell` at `targetResolution`.
 *
 * Defaults to `resolution - 1` and returns `null` at resolution `0`.
 * Follows native H3 index lineage (`cellToParent`) rather than a center-point lookup.
 *
 * Center-point lookups can land in a neighboring coarse cell on aperture-7 boundaries.
 *
 * @public
 */
export function h3LineageParent(cell: H3Cell | string, targetResolution?: number): H3Cell | null {
	const normalized = assertValidH3Cell(cell)
	const resolution = getResolution(normalized)

	if (targetResolution == null) {
		return resolution === 0 ? null : cellToParent(normalized, resolution - 1)
	}

	assertValidH3Resolution(targetResolution)

	if (targetResolution >= resolution) {
		throw new RangeError(
			`Target parent resolution ${targetResolution} must be coarser than cell resolution ${resolution}`
		)
	}

	return cellToParent(normalized, targetResolution)
}

/**
 * Returns the native H3 index-lineage children of `cell` at `targetResolution`.
 *
 * Defaults to `resolution + 1` and returns an empty array at {@link H3_MAX_RESOLUTION}.
 * Follows H3 index lineage (`cellToChildren`) rather than geometric interior overlap.
 *
 * @public
 */
export function h3LineageChildren(cell: H3Cell | string, targetResolution?: number): readonly H3Cell[] {
	const normalized = assertValidH3Cell(cell)
	const resolution = getResolution(normalized)

	if (targetResolution == null) {
		return resolution >= H3_MAX_RESOLUTION ? [] : cellToChildren(normalized, resolution + 1)
	}

	assertValidH3Resolution(targetResolution)

	if (targetResolution <= resolution) {
		throw new RangeError(`Target child resolution ${targetResolution} must be finer than cell resolution ${resolution}`)
	}

	return cellToChildren(normalized, targetResolution)
}

/**
 * Returns every H3 cell at `fineResolution` whose interior overlaps `coarseCell`.
 *
 * Computes overlap from the coarse boundary polygon independently of H3 lineage.
 * A fine boundary cell can appear in multiple coarse sub-zone lists.
 *
 * Use {@link aggregatePointsByH3Resolution} for geographic point counts.
 *
 * @public
 */
export function h3GeometricOverlappingSubzones(coarseCell: H3Cell | string, fineResolution: number): readonly H3Cell[] {
	const normalized = assertValidH3Cell(coarseCell)
	const coarseResolution = getResolution(normalized)

	assertValidH3Resolution(fineResolution)

	if (fineResolution <= coarseResolution) {
		throw new RangeError(
			`Target sub-zone resolution ${fineResolution} must be finer than coarse cell resolution ${coarseResolution}`
		)
	}

	const ring = cellToBoundary(normalized, true) as number[][]

	// `containmentOverlapping` includes fine cells sharing only a single boundary vertex.
	// Filter to cells with positive interior overlap area.
	return polygonToCellsExperimental([ring], fineResolution, POLYGON_TO_CELLS_FLAGS.containmentOverlapping, true).filter(
		(candidate) => h3CellInteriorsOverlap(normalized, candidate)
	)
}

interface PlanePoint {
	readonly x: number
	readonly y: number
}

function wrapDeltaLon(deltaDeg: number): number {
	if (deltaDeg > HALF_CIRCLE_DEG) {
		return deltaDeg - FULL_CIRCLE_DEG
	}

	if (deltaDeg < -HALF_CIRCLE_DEG) {
		return deltaDeg + FULL_CIRCLE_DEG
	}

	return deltaDeg
}

function ringToLocalPlane(ring: number[][], originLon: number, originLat: number): PlanePoint[] {
	const cosLat = Math.cos(originLat * ConversionFactor.DegreesToRadians)

	const vertices =
		ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring

	return vertices.map((point) => ({
		x: wrapDeltaLon(point[0]! - originLon) * cosLat,
		y: point[1]! - originLat,
	}))
}

function signedPolygonArea(polygon: readonly PlanePoint[]): number {
	let sum = 0

	for (let i = 0; i < polygon.length; i++) {
		const current = polygon[i]!
		const next = polygon[(i + 1) % polygon.length]!

		sum += current.x * next.y - next.x * current.y
	}

	return sum / 2
}

function ensureCounterClockwise(polygon: PlanePoint[]): PlanePoint[] {
	return signedPolygonArea(polygon) < 0 ? polygon.toReversed() : polygon
}

function crossEdge(a: PlanePoint, b: PlanePoint, p: PlanePoint): number {
	return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}

function intersectSegmentWithLine(p1: PlanePoint, p2: PlanePoint, edgeA: PlanePoint, edgeB: PlanePoint): PlanePoint {
	const dx = p2.x - p1.x
	const dy = p2.y - p1.y
	const ex = edgeB.x - edgeA.x
	const ey = edgeB.y - edgeA.y
	const denom = dx * ey - dy * ex

	if (Math.abs(denom) < INTERIOR_AREA_EPSILON) {
		return p2
	}

	const t = ((edgeA.x - p1.x) * ey - (edgeA.y - p1.y) * ex) / denom

	return {
		x: p1.x + t * dx,
		y: p1.y + t * dy,
	}
}

function clipConvexPolygon(subject: readonly PlanePoint[], clipper: readonly PlanePoint[]): PlanePoint[] {
	let output: PlanePoint[] = [...subject]

	for (let i = 0; i < clipper.length; i++) {
		const edgeA = clipper[i]!
		const edgeB = clipper[(i + 1) % clipper.length]!
		const input = output

		output = []

		if (!input.length) break

		let previous = input.at(-1)!

		for (const current of input) {
			const currentInside = crossEdge(edgeA, edgeB, current) >= 0
			const previousInside = crossEdge(edgeA, edgeB, previous) >= 0

			if (currentInside) {
				if (!previousInside) {
					output.push(intersectSegmentWithLine(previous, current, edgeA, edgeB))
				}

				output.push(current)
			} else if (previousInside) {
				output.push(intersectSegmentWithLine(previous, current, edgeA, edgeB))
			}

			previous = current
		}
	}

	return output
}

/**
 * Tests whether the interiors of two H3 cells overlap with positive area.
 *
 * Clips the two WGS 84 boundary polygons in a local tangent plane without consulting
 * `cellToParent`, `cellToChildren`, or `polygonToCellsExperimental`.
 *
 * @public
 */
export function h3CellInteriorsOverlap(cellA: H3Cell | string, cellB: H3Cell | string): boolean {
	const normalizedA = assertValidH3Cell(cellA)
	const normalizedB = assertValidH3Cell(cellB)

	if (normalizedA === normalizedB) {
		return true
	}

	const [originLat, originLon] = cellToLatLng(normalizedB)

	const polyA = ensureCounterClockwise(
		ringToLocalPlane(cellToBoundary(normalizedA, true) as number[][], originLon, originLat)
	)

	const polyB = ensureCounterClockwise(
		ringToLocalPlane(cellToBoundary(normalizedB, true) as number[][], originLon, originLat)
	)

	const intersection = clipConvexPolygon(polyB, polyA)

	return (
		intersection.length >= MIN_POLYGON_VERTICES && Math.abs(signedPolygonArea(intersection)) > INTERIOR_AREA_EPSILON
	)
}

/**
 * Aggregates original geographic points directly into H3 buckets at `targetResolution`.
 *
 * Each point is indexed once via `latLngToCell` so every point contributes once.
 * The sum of bucket counts equals `points.length`.
 *
 * Fine-cell rollups and overlapping sub-zone sums distort geographic point counts.
 *
 * @public
 */
export function aggregatePointsByH3Resolution(
	points: readonly GeoCoordinate[],
	targetResolution: number
): ReadonlyMap<H3Cell, number> {
	assertValidH3Resolution(targetResolution)

	const counts = new Map<H3Cell, number>()

	for (const point of points) {
		if (!isValidLatitude(point.latitude)) {
			throw new RangeError(`Latitude ${point.latitude} is outside -90..90`)
		}

		if (!isValidLongitude(point.longitude)) {
			throw new RangeError(`Longitude ${point.longitude} is outside -180..180`)
		}

		const cell = latLngToCell(point.latitude, point.longitude, targetResolution)

		counts.set(cell, (counts.get(cell) ?? 0) + 1)
	}

	return counts
}
