// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   World-meter zebra crosswalk bar geometry builder for tile-space WebGL2 rendering.
 *
 *   Each crossing polyline becomes a centered sequence of fixed-meter white bars so zooming
 *   smoothly scales stripes without changing stripe count or spilling onto sidewalks.
 */

import { clamp } from "@mailwoman/core/math/numeric"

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
 * Short split crossing segments trim proportionally (`<= 14%` per end) so they keep visible bars.
 */
const MIN_CURB_TRIM_METERS = 1.2
const MAX_CURB_TRIM_METERS = 3
const CURB_TRIM_RATIO = 0.16
const MIN_PAINTED_SPAN_METERS = 2.2

/**
 * Minimum crossing polyline length in meters required to emit at least one zebra bar.
 */
const MIN_CROSSING_LENGTH_METERS = 1.2
const STAIR_TREAD_LENGTH_METERS = 0.28
const STAIR_TREAD_GAP_METERS = 0.34
const STAIR_TREAD_PITCH_METERS = STAIR_TREAD_LENGTH_METERS + STAIR_TREAD_GAP_METERS
const MIN_STAIR_LENGTH_METERS = 0.35

/**
 * Degenerate segment length threshold in tile units below which a segment is skipped.
 */
const MIN_SEGMENT_UNITS = 1e-4
const CROSSING_CORNER_SPLIT_COS = 0.7
const MIN_CORNER_SPLIT_VERTICES = 3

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
			const t = segM > MIN_SEGMENT_UNITS ? clamp((targetMeters - startM) / segM, 0, 1) : 0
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

interface BarPatternSpec {
	readonly widthMeters: number
	readonly barLengthMeters: number
	readonly barGapMeters: number
	readonly pitchMeters: number
	readonly startMeters: number
	readonly spanMeters: number
	readonly keepBarCenter?: (x: number, y: number) => boolean
}

function appendBarPattern(
	points: ReadonlyArray<readonly [number, number]>,
	cumulativeMeters: readonly number[],
	unitMeters: number,
	spec: BarPatternSpec,
	vertices: number[],
	indices: number[]
): number {
	if (spec.spanMeters < spec.barLengthMeters) return 0

	const barCount = Math.max(1, Math.floor((spec.spanMeters + spec.barGapMeters) / spec.pitchMeters))
	const patternSpan = barCount * spec.barLengthMeters + (barCount - 1) * spec.barGapMeters
	const firstCenter = spec.startMeters + (spec.spanMeters - patternSpan) * 0.5 + spec.barLengthMeters * 0.5

	const halfLenUnits = (spec.barLengthMeters * 0.5) / unitMeters
	const halfWidthUnits = (spec.widthMeters * 0.5) / unitMeters

	let emitted = 0

	for (let i = 0; i < barCount; i++) {
		const dist = firstCenter + i * spec.pitchMeters
		const sample = samplePolyline(points, cumulativeMeters, dist)

		if (sample.tx === 0 && sample.ty === 0) continue

		if (spec.keepBarCenter && !spec.keepBarCenter(sample.x, sample.y)) continue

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

function polylineCumulativeMeters(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number
): readonly number[] {
	const cumulativeMeters: number[] = [0]
	let totalMeters = 0

	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1]!
		const [bx, by] = points[i]!
		const segUnits = Math.hypot(bx - ax, by - ay)
		totalMeters += segUnits * unitMeters
		cumulativeMeters.push(totalMeters)
	}

	return cumulativeMeters
}

function splitCrossingAtCorners(
	points: ReadonlyArray<readonly [number, number]>
): Array<Array<readonly [number, number]>> {
	if (points.length < MIN_CORNER_SPLIT_VERTICES) return [[...points]]

	const runs: Array<Array<readonly [number, number]>> = []
	let current: Array<readonly [number, number]> = [points[0]!, points[1]!]

	for (let i = 1; i < points.length - 1; i++) {
		const [ax, ay] = points[i - 1]!
		const [bx, by] = points[i]!
		const [cx, cy] = points[i + 1]!
		const d1x = bx - ax
		const d1y = by - ay
		const d2x = cx - bx
		const d2y = cy - by
		const len1 = Math.hypot(d1x, d1y)
		const len2 = Math.hypot(d2x, d2y)

		if (len1 > MIN_SEGMENT_UNITS && len2 > MIN_SEGMENT_UNITS) {
			const dot = (d1x * d2x + d1y * d2y) / (len1 * len2)

			if (dot < CROSSING_CORNER_SPLIT_COS) {
				runs.push(current)
				current = [points[i]!, points[i + 1]!]

				continue
			}
		}

		current.push(points[i + 1]!)
	}

	runs.push(current)

	return runs
}

/**
 * Appends world-meter zebra bar quads for one crossing polyline into `vertices` and `indices`.
 *
 * Splits merged multi-leg crosswalk rectangles at sharp corners and, when `isOnAsphalt` is provided,
 * restricts zebra bars to painted road carriageways so markings never spill onto sidewalks or grass.
 */
export function appendCrosswalkBars(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	vertices: number[],
	indices: number[],
	isOnAsphalt?: (x: number, y: number) => boolean
): number {
	if (points.length < 2 || unitMeters <= 0) return 0

	let totalEmitted = 0

	for (const run of splitCrossingAtCorners(points)) {
		const cumulativeMeters = polylineCumulativeMeters(run, unitMeters)
		const totalMeters = cumulativeMeters.at(-1) ?? 0

		if (totalMeters < MIN_CROSSING_LENGTH_METERS) continue

		if (isOnAsphalt) {
			totalEmitted += appendBarPattern(
				run,
				cumulativeMeters,
				unitMeters,
				{
					widthMeters: CROSSWALK_WIDTH_METERS,
					barLengthMeters: BAR_LENGTH_METERS,
					barGapMeters: BAR_GAP_METERS,
					pitchMeters: BAR_PITCH_METERS,
					startMeters: 0,
					spanMeters: totalMeters,
					keepBarCenter: isOnAsphalt,
				},
				vertices,
				indices
			)

			continue
		}

		const maxTrim = Math.max(0, (totalMeters - MIN_PAINTED_SPAN_METERS) * 0.5)
		const desiredTrim = Math.min(MAX_CURB_TRIM_METERS, Math.max(MIN_CURB_TRIM_METERS, totalMeters * CURB_TRIM_RATIO))
		const trim = Math.min(desiredTrim, maxTrim)

		totalEmitted += appendBarPattern(
			run,
			cumulativeMeters,
			unitMeters,
			{
				widthMeters: CROSSWALK_WIDTH_METERS,
				barLengthMeters: BAR_LENGTH_METERS,
				barGapMeters: BAR_GAP_METERS,
				pitchMeters: BAR_PITCH_METERS,
				startMeters: trim,
				spanMeters: totalMeters - trim * 2,
			},
			vertices,
			indices
		)
	}

	return totalEmitted
}

/**
 * Appends fixed world-meter perpendicular stair-tread quads along one stairway polyline.
 *
 * Returns the number of treads emitted.
 */
export function appendStairTreadBars(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	widthMeters: number,
	vertices: number[],
	indices: number[]
): number {
	if (points.length < 2 || unitMeters <= 0 || widthMeters <= 0) return 0

	const cumulativeMeters = polylineCumulativeMeters(points, unitMeters)
	const totalMeters = cumulativeMeters.at(-1) ?? 0

	if (totalMeters < MIN_STAIR_LENGTH_METERS) return 0

	return appendBarPattern(
		points,
		cumulativeMeters,
		unitMeters,
		{
			widthMeters,
			barLengthMeters: STAIR_TREAD_LENGTH_METERS,
			barGapMeters: STAIR_TREAD_GAP_METERS,
			pitchMeters: STAIR_TREAD_PITCH_METERS,
			startMeters: 0,
			spanMeters: totalMeters,
		},
		vertices,
		indices
	)
}
