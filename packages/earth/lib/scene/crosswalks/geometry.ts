// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   World-meter zebra crosswalk bar geometry builder for tile-space WebGL2 rendering.
 *
 *   Each crossing polyline becomes a centered sequence of fixed-meter white bars so zooming
 *   smoothly scales stripes without changing stripe count or spilling onto sidewalks.
 */

/**
 * Tile coordinate extent matching MapLibre's 3D tile projection.
 */
export const CROSSWALK_TILE_EXTENT = 8192

/**
 * Number of `float32` components per vertex: tile X, tile Y, local UV X, local UV Y.
 */
export const CROSSWALK_VERTEX_FLOATS = 4

/**
 * Width of each zebra stripe perpendicular to the pedestrian crossing direction, in meters.
 */
const CROSSWALK_WIDTH_METERS = 2.4

/**
 * Thickness of one zebra bar along the pedestrian crossing direction, in meters.
 */
const BAR_LENGTH_METERS = 0.44

/**
 * Gap between adjacent zebra bars along the pedestrian crossing direction, in meters.
 */
const BAR_GAP_METERS = 0.44

/**
 * Center-to-center spacing between adjacent zebra bars, in meters.
 */
const BAR_PITCH_METERS = BAR_LENGTH_METERS + BAR_GAP_METERS

/**
 * Base curb trim in meters applied to each end of a crossing polyline
 * so bars stay within the asphalt carriageway.
 *
 * OSM crossing ways extend from sidewalk centerline to sidewalk centerline behind each curb.
 */
const MIN_CURB_TRIM_METERS = 1.85

/**
 * Maximum curb trim in meters applied to each end of a wide-avenue crossing polyline.
 */
const MAX_CURB_TRIM_METERS = 3.6

/**
 * Fraction of total crossing length trimmed from each end on wider streets
 * where sidewalks sit farther behind the curb.
 */
const CURB_TRIM_RATIO = 0.21

/**
 * Minimum painted crosswalk span retained on short crossings before curb trimming shrinks proportionally.
 */
const MIN_PAINTED_SPAN_METERS = 2.2

/**
 * Minimum crossing polyline length in meters required to emit at least one zebra bar.
 */
const MIN_CROSSING_LENGTH_METERS = 1.2

/**
 * Degenerate segment length threshold in tile units below which a segment is skipped.
 */
const MIN_SEGMENT_UNITS = 1e-4

interface PolylineSample {
	readonly x: number
	readonly y: number
	readonly tx: number
	readonly ty: number
}

function samplePolyline(
	points: ReadonlyArray<readonly [number, number]>,
	cumulativeMeters: readonly number[],
	targetMeters: number
): PolylineSample {
	const lastIdx = points.length - 1

	for (let i = 0; i < lastIdx; i++) {
		const startM = cumulativeMeters[i]!
		const endM = cumulativeMeters[i + 1]!

		if (targetMeters <= endM || i === lastIdx - 1) {
			const [ax, ay] = points[i]!
			const [bx, by] = points[i + 1]!
			const segM = endM - startM
			const t = segM > MIN_SEGMENT_UNITS ? Math.max(0, Math.min(1, (targetMeters - startM) / segM)) : 0
			const dx = bx - ax
			const dy = by - ay
			const len = Math.hypot(dx, dy)
			const inv = len > MIN_SEGMENT_UNITS ? 1 / len : 0

			return {
				x: ax + dx * t,
				y: ay + dy * t,
				tx: dx * inv,
				ty: dy * inv,
			}
		}
	}

	const [x, y] = points[0]!

	return { x, y, tx: 1, ty: 0 }
}

/**
 * Appends world-meter zebra bar quads for one crossing polyline into `vertices` and `indices`.
 *
 * Returns the number of bars emitted.
 */
export function appendCrosswalkBars(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	vertices: number[],
	indices: number[]
): number {
	if (points.length < 2 || unitMeters <= 0) return 0

	const cumulativeMeters: number[] = [0]
	let totalMeters = 0

	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1]!
		const [bx, by] = points[i]!
		const segUnits = Math.hypot(bx - ax, by - ay)
		totalMeters += segUnits * unitMeters
		cumulativeMeters.push(totalMeters)
	}

	if (totalMeters < MIN_CROSSING_LENGTH_METERS) return 0

	const maxTrim = Math.max(0, (totalMeters - MIN_PAINTED_SPAN_METERS) * 0.5)
	const desiredTrim = Math.min(MAX_CURB_TRIM_METERS, Math.max(MIN_CURB_TRIM_METERS, totalMeters * CURB_TRIM_RATIO))
	const trim = Math.min(desiredTrim, maxTrim)
	const startMeters = trim
	const endMeters = totalMeters - trim
	const spanMeters = endMeters - startMeters

	if (spanMeters < BAR_LENGTH_METERS) return 0

	const barCount = Math.max(1, Math.floor((spanMeters + BAR_GAP_METERS) / BAR_PITCH_METERS))
	const patternSpan = barCount * BAR_LENGTH_METERS + (barCount - 1) * BAR_GAP_METERS
	const firstCenter = startMeters + (spanMeters - patternSpan) * 0.5 + BAR_LENGTH_METERS * 0.5

	const halfLenUnits = (BAR_LENGTH_METERS * 0.5) / unitMeters
	const halfWidthUnits = (CROSSWALK_WIDTH_METERS * 0.5) / unitMeters

	let emitted = 0

	for (let i = 0; i < barCount; i++) {
		const dist = firstCenter + i * BAR_PITCH_METERS
		const sample = samplePolyline(points, cumulativeMeters, dist)

		if (sample.tx === 0 && sample.ty === 0) continue

		const nx = -sample.ty
		const ny = sample.tx

		const lx = sample.tx * halfLenUnits
		const ly = sample.ty * halfLenUnits
		const wx = nx * halfWidthUnits
		const wy = ny * halfWidthUnits

		const baseVertex = vertices.length / CROSSWALK_VERTEX_FLOATS

		// Quad corners with normalized [-1, 1] local coordinates for analytic anti-aliasing.
		vertices.push(
			sample.x - lx - wx,
			sample.y - ly - wy,
			-1,
			-1,
			sample.x + lx - wx,
			sample.y + ly - wy,
			1,
			-1,
			sample.x + lx + wx,
			sample.y + ly + wy,
			1,
			1,
			sample.x - lx + wx,
			sample.y - ly + wy,
			-1,
			1
		)

		indices.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3)

		emitted++
	}

	return emitted
}
