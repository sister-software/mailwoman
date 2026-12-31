// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tile-space motor-road carriageway index shared by WebGL2 street-marking layers.
 *
 * Tests whether a crosswalk bar sits on painted road asphalt and computes endpoint
 * intersection trim distances for lane dividers and bike lanes.
 */

import { paintedRoadWidthMeters, REFERENCE_LATITUDE } from "@mailwoman/cartographer/base/road-width"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { MapGeoJSONFeature } from "maplibre-gl"

import { mercatorWorld } from "./mercator-world.ts"

const MOTOR_ROAD_KINDS = new Set(["major_road", "minor_road", "highway"])
const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const ENDPOINT_MATCH_METERS = 2
const COLLINEAR_COS = Math.cos((25 * Math.PI) / 180)
const MIN_INTERSECTION_TRIM_METERS = 3.5
const INTERSECTION_CLEARANCE_METERS = 3
const MIN_FORK_INCIDENT_ARMS = 3
const MIN_SEGMENT_UNITS = 1e-4

interface IndexedRoadSegment {
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly minX: number
	readonly maxX: number
	readonly minY: number
	readonly maxY: number
	readonly ux: number
	readonly uy: number
	readonly halfWidthM: number
	readonly halfWidthUnits: number
}

interface EndpointArm {
	readonly x: number
	readonly y: number
	readonly ux: number
	readonly uy: number
	readonly halfWidthM: number
}

/**
 * Spatial index of painted motor-road carriageways for one z15 vector tile.
 */
export interface RoadCarriagewayIndex {
	readonly unitMeters: number
	/**
	 * Reports whether tile point `(x, y)` lies on a painted motor-road carriageway,
	 * inset by `insetMeters` from curbs.
	 */
	containsPointOnAsphalt(x: number, y: number, insetMeters?: number): boolean
	/**
	 * Returns `[startTrimMeters, endTrimMeters]` for a road polyline's endpoints
	 * where cross streets or forks meet.
	 */
	endpointTrimMeters(points: ReadonlyArray<readonly [number, number]>): readonly [number, number]
}

function tileCenterLatitude(z: number, y: number): number {
	const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** z

	return (180 / Math.PI) * Math.atan(Math.sinh(n))
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax
	const dy = by - ay
	const lenSq = dx * dx + dy * dy

	if (lenSq <= MIN_SEGMENT_UNITS * MIN_SEGMENT_UNITS) {
		return (px - ax) * (px - ax) + (py - ay) * (py - ay)
	}

	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
	const qx = ax + dx * t
	const qy = ay + dy * t

	return (px - qx) * (px - qx) + (py - qy) * (py - qy)
}

/**
 * Builds a motor-road carriageway index in tile units for one `(z, tx, ty)` tile and pass.
 */
export function buildRoadCarriagewayIndex(
	features: ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>,
	options: {
		readonly z: number
		readonly tx: number
		readonly ty: number
		readonly extent: number
		readonly unitMeters: number
		readonly pass: "surface" | "bridge"
	}
): RoadCarriagewayIndex {
	const { z, tx, ty, extent, unitMeters, pass } = options
	const scale = 2 ** z
	const latRad = (tileCenterLatitude(z, ty) * Math.PI) / 180
	const latScale = Math.cos(latRad) / REFERENCE_COS_LAT
	const wantBridge = pass === "bridge"
	const padUnits = 24 / unitMeters

	const segments: IndexedRoadSegment[] = []
	const endpointArms: EndpointArm[] = []

	for (const feature of features) {
		const props = feature.properties
		const kind = props["kind"]

		if (typeof kind !== "string" || !MOTOR_ROAD_KINDS.has(kind)) continue

		if (props["is_tunnel"] != null) continue

		if (Boolean(props["is_bridge"]) !== wantBridge) continue

		const widthM = paintedRoadWidthMeters(props)

		if (widthM <= 0) continue

		const halfWidthM = widthM * 0.5 * latScale
		const halfWidthUnits = halfWidthM / unitMeters
		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		for (const line of lines) {
			if (line.length < 2) continue

			const pts: Array<readonly [number, number]> = []

			for (const coord of line) {
				const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)
				pts.push([(mx * scale - tx) * extent, (my * scale - ty) * extent])
			}

			for (let i = 0; i < pts.length - 1; i++) {
				const [ax, ay] = pts[i]!
				const [bx, by] = pts[i + 1]!

				if (
					Math.max(ax, bx) < -padUnits ||
					Math.min(ax, bx) > extent + padUnits ||
					Math.max(ay, by) < -padUnits ||
					Math.min(ay, by) > extent + padUnits
				) {
					continue
				}

				const dx = bx - ax
				const dy = by - ay
				const len = Math.hypot(dx, dy)

				if (len <= MIN_SEGMENT_UNITS) continue

				const ux = dx / len
				const uy = dy / len

				segments.push({
					ax,
					ay,
					bx,
					by,
					minX: Math.min(ax, bx) - halfWidthUnits,
					maxX: Math.max(ax, bx) + halfWidthUnits,
					minY: Math.min(ay, by) - halfWidthUnits,
					maxY: Math.max(ay, by) + halfWidthUnits,
					ux,
					uy,
					halfWidthM,
					halfWidthUnits,
				})

				if (i === 0) {
					endpointArms.push({ x: ax, y: ay, ux, uy, halfWidthM })
				}

				if (i === pts.length - 2) {
					endpointArms.push({ x: bx, y: by, ux: -ux, uy: -uy, halfWidthM })
				}
			}
		}
	}

	const endpointMatchUnits = ENDPOINT_MATCH_METERS / unitMeters
	const endpointMatchSq = endpointMatchUnits * endpointMatchUnits

	const containsPointOnAsphalt = (x: number, y: number, insetMeters = 0): boolean => {
		const insetUnits = insetMeters / unitMeters

		for (const seg of segments) {
			if (x < seg.minX || x > seg.maxX || y < seg.minY || y > seg.maxY) continue

			const limit = seg.halfWidthUnits - insetUnits

			if (limit <= 0) continue

			if (pointToSegmentDistSq(x, y, seg.ax, seg.ay, seg.bx, seg.by) <= limit * limit) {
				return true
			}
		}

		return false
	}

	const trimForEndpoint = (px: number, py: number, outUX: number, outUY: number): number => {
		let maxOtherHalfW = 0
		let nonCollinearCount = 0
		let incidentCount = 0

		for (const arm of endpointArms) {
			const dx = arm.x - px
			const dy = arm.y - py

			if (dx * dx + dy * dy > endpointMatchSq) continue

			incidentCount++

			const dot = arm.ux * outUX + arm.uy * outUY

			// Ignore this arm itself (same direction) and straight collinear continuations unless >= 3 arms meet.
			if (dot >= COLLINEAR_COS) continue

			if (dot > -COLLINEAR_COS) {
				nonCollinearCount++
			}

			maxOtherHalfW = Math.max(maxOtherHalfW, arm.halfWidthM)
		}

		// Also detect T-junctions where this endpoint terminates inside another road's continuous segment.
		for (const seg of segments) {
			if (px < seg.minX || px > seg.maxX || py < seg.minY || py > seg.maxY) continue

			if (pointToSegmentDistSq(px, py, seg.ax, seg.ay, seg.bx, seg.by) > endpointMatchSq) continue

			const absDot = Math.abs(seg.ux * outUX + seg.uy * outUY)

			if (absDot < COLLINEAR_COS) {
				nonCollinearCount++
				maxOtherHalfW = Math.max(maxOtherHalfW, seg.halfWidthM)
			}
		}

		if (nonCollinearCount === 0 && incidentCount < MIN_FORK_INCIDENT_ARMS) return 0

		return Math.max(MIN_INTERSECTION_TRIM_METERS, maxOtherHalfW + INTERSECTION_CLEARANCE_METERS)
	}

	const endpointTrimMeters = (points: ReadonlyArray<readonly [number, number]>): readonly [number, number] => {
		if (points.length < 2) return [0, 0]

		const [sx0, sy0] = points[0]!
		const [sx1, sy1] = points[1]!
		const sLen = Math.hypot(sx1 - sx0, sy1 - sy0)
		const startTrim = sLen > MIN_SEGMENT_UNITS ? trimForEndpoint(sx0, sy0, (sx1 - sx0) / sLen, (sy1 - sy0) / sLen) : 0

		const [ex0, ey0] = points.at(-2)!
		const [ex1, ey1] = points.at(-1)!
		const eLen = Math.hypot(ex1 - ex0, ey1 - ey0)
		const endTrim = eLen > MIN_SEGMENT_UNITS ? trimForEndpoint(ex1, ey1, (ex0 - ex1) / eLen, (ey0 - ey1) / eLen) : 0

		return [startTrim, endTrim]
	}

	return {
		unitMeters,
		containsPointOnAsphalt,
		endpointTrimMeters,
	}
}
