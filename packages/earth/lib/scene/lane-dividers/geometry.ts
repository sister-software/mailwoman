// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * World-meter ribbon geometry builder for WebGL2 analytical lane dividers.
 *
 * Emits metric polyline ribbons carrying exact cumulative distance in meters so dashed
 * white dividers and solid double-yellow centerlines never shimmer across zoom levels.
 */

import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"

/**
 * Tile coordinate extent matching MapLibre's 3D tile projection.
 */
export const LANE_DIVIDER_TILE_EXTENT = 8192

/**
 * Number of `float32` components per vertex: `cx, cy, distM, acrossUV, r, g, b, dashCycleM, ox, oy`.
 */
export const LANE_DIVIDER_VERTEX_FLOATS = 10

const LANE_WIDTH_METERS = 3.25
const DASH_CYCLE_METERS = 6
const WHITE_RIBBON_WIDTH_METERS = 0.12
const YELLOW_RIBBON_WIDTH_METERS = 0.11
const DOUBLE_YELLOW_HALF_GAP_METERS = 0.14
const INTERSECTION_TRIM_METERS = 3.5
const MIN_TRIM_LENGTH_METERS = 14
const MIN_SEGMENT_UNITS = 1e-4
const MIN_MITER_DOT = 0.2
const MAX_MITER_SCALE = 1.6

const WHITE_LINE_RGB = hexToLinearRGB("#f2f5f7")
const YELLOW_LINE_RGB = hexToLinearRGB("#edd15e")

/**
 * One longitudinal lane stripe specification in carriageway-relative meters.
 */
export interface LaneStripeSpec {
	readonly offsetMeters: number
	readonly widthMeters: number
	readonly rgb: readonly [number, number, number]
	readonly dashCycleMeters: number
}

/**
 * Computes carriageway-relative lane divider stripes from a road's lane count and directionality.
 */
export function laneDividerSpecs(lanes: number, isOneway: boolean, kind: string): LaneStripeSpec[] {
	if (!Number.isFinite(lanes) || lanes < 2) return []

	const clampedLanes = Math.min(Math.round(lanes), 8)
	const specs: LaneStripeSpec[] = []

	if (clampedLanes % 2 === 0) {
		if (!isOneway && kind !== "highway") {
			specs.push(
				{
					offsetMeters: -DOUBLE_YELLOW_HALF_GAP_METERS,
					widthMeters: YELLOW_RIBBON_WIDTH_METERS,
					rgb: YELLOW_LINE_RGB,
					dashCycleMeters: 0,
				},
				{
					offsetMeters: DOUBLE_YELLOW_HALF_GAP_METERS,
					widthMeters: YELLOW_RIBBON_WIDTH_METERS,
					rgb: YELLOW_LINE_RGB,
					dashCycleMeters: 0,
				}
			)
		} else {
			specs.push({
				offsetMeters: 0,
				widthMeters: WHITE_RIBBON_WIDTH_METERS,
				rgb: WHITE_LINE_RGB,
				dashCycleMeters: DASH_CYCLE_METERS,
			})
		}

		for (let pair = 1; pair * 2 < clampedLanes; pair++) {
			const offset = pair * LANE_WIDTH_METERS

			specs.push(
				{
					offsetMeters: -offset,
					widthMeters: WHITE_RIBBON_WIDTH_METERS,
					rgb: WHITE_LINE_RGB,
					dashCycleMeters: DASH_CYCLE_METERS,
				},
				{
					offsetMeters: offset,
					widthMeters: WHITE_RIBBON_WIDTH_METERS,
					rgb: WHITE_LINE_RGB,
					dashCycleMeters: DASH_CYCLE_METERS,
				}
			)
		}

		return specs
	}

	const maxHalfSteps = Math.floor(clampedLanes / 2)

	for (let step = 0; step < maxHalfSteps; step++) {
		const offset = (step + 0.5) * LANE_WIDTH_METERS

		specs.push(
			{
				offsetMeters: -offset,
				widthMeters: WHITE_RIBBON_WIDTH_METERS,
				rgb: WHITE_LINE_RGB,
				dashCycleMeters: DASH_CYCLE_METERS,
			},
			{
				offsetMeters: offset,
				widthMeters: WHITE_RIBBON_WIDTH_METERS,
				rgb: WHITE_LINE_RGB,
				dashCycleMeters: DASH_CYCLE_METERS,
			}
		)
	}

	return specs
}

function trimPolylineEnds(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	endpointTrims?: readonly [number, number]
): Array<readonly [number, number]> {
	const cumulative: number[] = [0]
	let totalM = 0

	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1]!
		const [bx, by] = points[i]!
		totalM += Math.hypot(bx - ax, by - ay) * unitMeters
		cumulative.push(totalM)
	}

	let startM: number
	let endM: number

	if (endpointTrims) {
		startM = Math.max(0, endpointTrims[0])
		endM = totalM - Math.max(0, endpointTrims[1])

		if (endM - startM < 2) return []
	} else {
		if (totalM <= MIN_TRIM_LENGTH_METERS) return [...points]
		startM = INTERSECTION_TRIM_METERS
		endM = totalM - INTERSECTION_TRIM_METERS
	}

	const trimmed: Array<readonly [number, number]> = []

	for (let i = 0; i < points.length - 1; i++) {
		const segStart = cumulative[i]!
		const segEnd = cumulative[i + 1]!

		if (segEnd <= startM || segStart >= endM) continue

		const [ax, ay] = points[i]!
		const [bx, by] = points[i + 1]!
		const segM = Math.max(segEnd - segStart, MIN_SEGMENT_UNITS)

		if (!trimmed.length) {
			const t0 = Math.max(0, (startM - segStart) / segM)
			trimmed.push([ax + (bx - ax) * t0, ay + (by - ay) * t0])
		}

		const t1 = Math.min(1, (endM - segStart) / segM)
		trimmed.push([ax + (bx - ax) * t1, ay + (by - ay) * t1])
	}

	return trimmed
}

function appendSingleRibbon(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	spec: LaneStripeSpec,
	vertices: number[],
	indices: number[]
): number {
	const offsetUnits = spec.offsetMeters / unitMeters
	const halfWidthUnits = (spec.widthMeters * 0.5) / unitMeters
	const [r, g, b] = spec.rgb
	const cycle = spec.dashCycleMeters
	const count = points.length

	const tangents: Array<readonly [number, number]> = []

	for (let i = 0; i < count - 1; i++) {
		const [ax, ay] = points[i]!
		const [bx, by] = points[i + 1]!
		const dx = bx - ax
		const dy = by - ay
		const len = Math.hypot(dx, dy)
		tangents.push(len > MIN_SEGMENT_UNITS ? [dx / len, dy / len] : [0, 0])
	}

	const baseVertex = vertices.length / LANE_DIVIDER_VERTEX_FLOATS
	let distM = 0
	let validCount = 0

	for (let i = 0; i < count; i++) {
		const [px, py] = points[i]!

		if (i > 0) {
			const [prevX, prevY] = points[i - 1]!
			distM += Math.hypot(px - prevX, py - prevY) * unitMeters
		}

		const tPrev = i > 0 ? tangents[i - 1]! : tangents[0]!
		const tNext = i < count - 1 ? tangents[i]! : tangents[count - 2]!
		const nPrevX = -tPrev[1]
		const nPrevY = tPrev[0]
		const nNextX = -tNext[1]
		const nNextY = tNext[0]

		let nx = nPrevX + nNextX
		let ny = nPrevY + nNextY
		const nLen = Math.hypot(nx, ny)
		let miterScale = 1

		if (nLen > MIN_SEGMENT_UNITS) {
			nx /= nLen
			ny /= nLen
			const dot = nx * nNextX + ny * nNextY
			miterScale = dot > MIN_MITER_DOT ? Math.min(1 / dot, MAX_MITER_SCALE) : 1
		} else {
			nx = nNextX
			ny = nNextY
		}

		const cx = px + nx * offsetUnits * miterScale
		const cy = py + ny * offsetUnits * miterScale
		const hwX = nx * halfWidthUnits * miterScale
		const hwY = ny * halfWidthUnits * miterScale

		// Store ribbon center and signed half-width offset for minimum screen-space width expansion.
		vertices.push(cx, cy, distM, -1, r, g, b, cycle, -hwX, -hwY)
		vertices.push(cx, cy, distM, 1, r, g, b, cycle, hwX, hwY)

		validCount++
	}

	if (validCount < 2) return 0

	for (let i = 0; i < validCount - 1; i++) {
		const v0 = baseVertex + i * 2
		indices.push(v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2)
	}

	return validCount - 1
}

/**
 * Appends world-meter lane divider ribbons for one road polyline into `vertices` and `indices`.
 */
export function appendLaneDividerRibbons(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	specs: readonly LaneStripeSpec[],
	vertices: number[],
	indices: number[],
	endpointTrims?: readonly [number, number]
): number {
	if (points.length < 2 || unitMeters <= 0 || !specs.length) return 0

	const trimmed = trimPolylineEnds(points, unitMeters, endpointTrims)

	if (trimmed.length < 2) return 0

	let segmentsEmitted = 0

	for (const spec of specs) {
		segmentsEmitted += appendSingleRibbon(trimmed, unitMeters, spec, vertices, indices)
	}

	return segmentsEmitted
}
