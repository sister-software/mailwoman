// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * World-meter geometry builder for WebGL2 street bicycle lane markings and badges.
 *
 * Aligns green bike-lane bands flush with painted road curbs and adds white inner lane stripes.
 * Spaces bicycle pavement badges along each active side of the carriageway.
 */

import { paintedRoadWidthMeters, REFERENCE_LATITUDE } from "@mailwoman/cartographer/base/road-width"
import { hexToByteRGB } from "@mailwoman/cartographer/styles/color"

/**
 * Tile coordinate extent matching MapLibre's 3D tile projection.
 */
export const BIKE_LANE_TILE_EXTENT = 8192

/**
 * Number of `float32` components per ribbon vertex: `x, y, acrossUV, r, g, b, alpha`.
 */
export const BIKE_LANE_RIBBON_FLOATS = 7

/**
 * Number of `float32` components per icon quad vertex: `x, y, u, v`.
 */
export const BIKE_LANE_ICON_FLOATS = 4

const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const PAINTED_LANE_WIDTH_METERS = 1.35
const PROTECTED_TRACK_WIDTH_METERS = 1.45
const MAX_WIDTH_SHARE_OF_ROAD = 0.22
const LANE_STRIPE_WIDTH_METERS = 0.15
const TRACK_STRIPE_WIDTH_METERS = 0.22
const ICON_SPACING_METERS = 44
const ICON_EDGE_MARGIN_METERS = 14
const ICON_MIN_SINGLE_LENGTH_METERS = 16
const ICON_MAX_DIAMETER_METERS = 1.35
const ICON_FILL_FRACTION = 0.88
const MIN_SEGMENT_UNITS = 1e-4
const MIN_MITER_DOT = 0.2
const MAX_MITER_SCALE = 1.6

const DEDICATED_BIKE_VALUES = new Set(["lane", "track", "opposite_lane", "opposite_track"])

function normalizedRGB(hex: string): readonly [number, number, number] {
	const [r, g, b] = hexToByteRGB(hex)

	return [r / 255, g / 255, b / 255]
}

const BIKE_LANE_FILL_RGB = normalizedRGB("#4f9c8a")
const BIKE_TRACK_FILL_RGB = normalizedRGB("#469984")
const BIKE_STRIPE_RGB = normalizedRGB("#f4f7f8")

/**
 * One curb-aligned bicycle lane marking specification in ground meters.
 */
export interface BikeLaneSideSpec {
	/**
	 * Side of the road polyline in tile coordinates (`+1` right of travel, `-1` left of travel).
	 */
	readonly sideSign: -1 | 1
	readonly isTrack: boolean
	readonly laneWidthMeters: number
	readonly centerOffsetMeters: number
	readonly stripeOffsetMeters: number
	readonly stripeWidthMeters: number
}

/**
 * Buffers accumulating ribbon and icon badge geometry for one vector tile.
 */
export interface BikeLaneGeometryBuffers {
	readonly ribbonVertices: number[]
	readonly ribbonIndices: number[]
	readonly iconVertices: number[]
	readonly iconIndices: number[]
}

/**
 * Latitude ground-width scale matching MapLibre's fixed reference-latitude road projection.
 */
export function bikeLaneLatitudeScale(z: number, ty: number): number {
	const n = Math.PI - (2 * Math.PI * (ty + 0.5)) / 2 ** z
	const latRad = Math.atan(Math.sinh(n))

	return Math.cos(latRad) / REFERENCE_COS_LAT
}

function parseBikeKind(value: unknown): "track" | "lane" | null {
	if (typeof value !== "string" || !DEDICATED_BIKE_VALUES.has(value)) return null

	return value.endsWith("track") ? "track" : "lane"
}

function buildSideSpec(
	sideSign: -1 | 1,
	kind: "track" | "lane",
	paintedWidthM: number,
	latScale: number
): BikeLaneSideSpec {
	const isTrack = kind === "track"
	const nominalLaneM = isTrack ? PROTECTED_TRACK_WIDTH_METERS : PAINTED_LANE_WIDTH_METERS
	const laneWidthMeters = Math.min(nominalLaneM, paintedWidthM * MAX_WIDTH_SHARE_OF_ROAD) * latScale
	const halfWidthM = paintedWidthM * 0.5 * latScale
	const centerOffsetMeters = sideSign * (halfWidthM - laneWidthMeters * 0.5)
	const stripeOffsetMeters = sideSign * (halfWidthM - laneWidthMeters)
	const stripeWidthMeters = (isTrack ? TRACK_STRIPE_WIDTH_METERS : LANE_STRIPE_WIDTH_METERS) * latScale

	return {
		sideSign,
		isTrack,
		laneWidthMeters,
		centerOffsetMeters,
		stripeOffsetMeters,
		stripeWidthMeters,
	}
}

/**
 * Resolves curb-aligned bicycle lane side specifications from a road feature's `cycleway*` tags.
 */
export function bikeLaneSpecs(properties: Readonly<Record<string, unknown>>, latScale = 1): BikeLaneSideSpec[] {
	const paintedWidthM = paintedRoadWidthMeters(properties)

	if (paintedWidthM <= 0) return []

	const leftTag = properties["cycleway_left"]
	const rightTag = properties["cycleway_right"]
	const hasExplicitSide = leftTag != null || rightTag != null
	const specs: BikeLaneSideSpec[] = []

	if (hasExplicitSide) {
		const leftKind = parseBikeKind(leftTag)
		const rightKind = parseBikeKind(rightTag)

		if (leftKind) {
			specs.push(buildSideSpec(-1, leftKind, paintedWidthM, latScale))
		}

		if (rightKind) {
			specs.push(buildSideSpec(1, rightKind, paintedWidthM, latScale))
		}

		return specs
	}

	const rawCycleway = properties["cycleway"]
	const kind = parseBikeKind(rawCycleway)

	if (!kind || typeof rawCycleway !== "string") return []

	const oneway = properties["oneway"]
	const isContraflow = rawCycleway.startsWith("opposite_")

	if (oneway === "yes") {
		specs.push(buildSideSpec(isContraflow ? -1 : 1, kind, paintedWidthM, latScale))
	} else if (oneway === "-1") {
		specs.push(buildSideSpec(isContraflow ? 1 : -1, kind, paintedWidthM, latScale))
	} else {
		specs.push(buildSideSpec(-1, kind, paintedWidthM, latScale), buildSideSpec(1, kind, paintedWidthM, latScale))
	}

	return specs
}

interface RibbonStyle {
	readonly offsetMeters: number
	readonly widthMeters: number
	readonly rgb: readonly [number, number, number]
	readonly alpha: number
}

function appendOffsetRibbon(
	points: ReadonlyArray<readonly [number, number]>,
	tangents: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	style: RibbonStyle,
	vertices: number[],
	indices: number[]
): number {
	const offsetUnits = style.offsetMeters / unitMeters
	const halfWidthUnits = (style.widthMeters * 0.5) / unitMeters
	const [r, g, b] = style.rgb
	const alpha = style.alpha
	const count = points.length
	const baseVertex = vertices.length / BIKE_LANE_RIBBON_FLOATS

	for (let i = 0; i < count; i++) {
		const [px, py] = points[i]!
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

		vertices.push(cx - hwX, cy - hwY, -1, r, g, b, alpha)
		vertices.push(cx + hwX, cy + hwY, 1, r, g, b, alpha)
	}

	for (let i = 0; i < count - 1; i++) {
		const v0 = baseVertex + i * 2
		indices.push(v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2)
	}

	return count - 1
}

function appendBadgesAlongPolyline(
	points: ReadonlyArray<readonly [number, number]>,
	cumulativeMeters: readonly number[],
	unitMeters: number,
	spec: BikeLaneSideSpec,
	latScale: number,
	vertices: number[],
	indices: number[]
): number {
	const totalMeters = cumulativeMeters.at(-1) ?? 0

	if (totalMeters < ICON_MIN_SINGLE_LENGTH_METERS) return 0

	const sampleDistances: number[] = []
	const usableStart = ICON_EDGE_MARGIN_METERS
	const usableEnd = totalMeters - ICON_EDGE_MARGIN_METERS

	if (usableEnd <= usableStart) {
		sampleDistances.push(totalMeters * 0.5)
	} else {
		const span = usableEnd - usableStart
		const count = Math.max(1, Math.floor(span / ICON_SPACING_METERS) + 1)
		const step = count > 1 ? span / (count - 1) : 0

		for (let i = 0; i < count; i++) {
			sampleDistances.push(count === 1 ? totalMeters * 0.5 : usableStart + i * step)
		}
	}

	const offsetUnits = spec.centerOffsetMeters / unitMeters
	const diameterM = Math.min(spec.laneWidthMeters * ICON_FILL_FRACTION, ICON_MAX_DIAMETER_METERS * latScale)
	const halfUnits = (diameterM * 0.5) / unitMeters
	const lastSeg = points.length - 1
	let emitted = 0

	for (const targetM of sampleDistances) {
		for (let i = 0; i < lastSeg; i++) {
			const startM = cumulativeMeters[i]!
			const endM = cumulativeMeters[i + 1]!

			if (targetM > endM && i < lastSeg - 1) continue

			const [ax, ay] = points[i]!
			const [bx, by] = points[i + 1]!
			const segM = endM - startM

			if (segM <= MIN_SEGMENT_UNITS) break

			const t = Math.max(0, Math.min(1, (targetM - startM) / segM))
			const dx = bx - ax
			const dy = by - ay
			const len = Math.hypot(dx, dy)

			if (len <= MIN_SEGMENT_UNITS) break

			const nx = -dy / len
			const ny = dx / len
			const cx = ax + dx * t + nx * offsetUnits
			const cy = ay + dy * t + ny * offsetUnits

			const base = vertices.length / BIKE_LANE_ICON_FLOATS

			vertices.push(
				cx - halfUnits,
				cy - halfUnits,
				0,
				0,
				cx + halfUnits,
				cy - halfUnits,
				1,
				0,
				cx + halfUnits,
				cy + halfUnits,
				1,
				1,
				cx - halfUnits,
				cy + halfUnits,
				0,
				1
			)

			indices.push(base, base + 1, base + 2, base, base + 2, base + 3)

			emitted++

			break
		}
	}

	return emitted
}

function trimBikePolylineEnds(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	endpointTrims?: readonly [number, number]
): Array<readonly [number, number]> {
	if (!endpointTrims || (endpointTrims[0] <= 0 && endpointTrims[1] <= 0)) {
		return [...points]
	}

	const cumulative: number[] = [0]
	let totalM = 0

	for (let i = 1; i < points.length; i++) {
		const [ax, ay] = points[i - 1]!
		const [bx, by] = points[i]!
		totalM += Math.hypot(bx - ax, by - ay) * unitMeters
		cumulative.push(totalM)
	}

	const startM = Math.max(0, endpointTrims[0])
	const endM = totalM - Math.max(0, endpointTrims[1])

	if (endM - startM < 2) return []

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

/**
 * Appends curb-aligned bicycle lane ribbons, white inner stripes, and pavement badges for one polyline.
 */
export function appendBikeLaneMarkings(
	points: ReadonlyArray<readonly [number, number]>,
	unitMeters: number,
	specs: readonly BikeLaneSideSpec[],
	latScale: number,
	buffers: BikeLaneGeometryBuffers,
	endpointTrims?: readonly [number, number]
): number {
	if (points.length < 2 || unitMeters <= 0 || !specs.length) return 0

	const clipped = trimBikePolylineEnds(points, unitMeters, endpointTrims)

	if (clipped.length < 2) return 0

	const tangents: Array<readonly [number, number]> = []
	const cumulativeMeters: number[] = [0]
	let totalM = 0

	for (let i = 0; i < clipped.length - 1; i++) {
		const [ax, ay] = clipped[i]!
		const [bx, by] = clipped[i + 1]!
		const dx = bx - ax
		const dy = by - ay
		const len = Math.hypot(dx, dy)
		tangents.push(len > MIN_SEGMENT_UNITS ? [dx / len, dy / len] : [0, 0])
		totalM += len * unitMeters
		cumulativeMeters.push(totalM)
	}

	if (totalM <= MIN_SEGMENT_UNITS) return 0

	let segmentsEmitted = 0

	for (const spec of specs) {
		const fillRGB = spec.isTrack ? BIKE_TRACK_FILL_RGB : BIKE_LANE_FILL_RGB
		const fillAlpha = spec.isTrack ? 0.96 : 0.9

		segmentsEmitted += appendOffsetRibbon(
			clipped,
			tangents,
			unitMeters,
			{
				offsetMeters: spec.centerOffsetMeters,
				widthMeters: spec.laneWidthMeters,
				rgb: fillRGB,
				alpha: fillAlpha,
			},
			buffers.ribbonVertices,
			buffers.ribbonIndices
		)

		segmentsEmitted += appendOffsetRibbon(
			clipped,
			tangents,
			unitMeters,
			{
				offsetMeters: spec.stripeOffsetMeters,
				widthMeters: spec.stripeWidthMeters,
				rgb: BIKE_STRIPE_RGB,
				alpha: 0.92,
			},
			buffers.ribbonVertices,
			buffers.ribbonIndices
		)

		appendBadgesAlongPolyline(
			clipped,
			cumulativeMeters,
			unitMeters,
			spec,
			latScale,
			buffers.iconVertices,
			buffers.iconIndices
		)
	}

	return segmentsEmitted
}
