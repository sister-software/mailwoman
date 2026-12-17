// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Analytic-SDF intersection corner fillet geometry for surface street junctions.
 *
 * Computes concentric curb and sidewalk-apron concave arcs at street intersections.
 * Carriageway widths scale with latitude to match MapLibre road fills and sidewalk casings.
 */

import { REFERENCE_LATITUDE, renderedRoadWidthMeters } from "@mailwoman/cartographer/base/road-width"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToByteRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { clamp } from "@mailwoman/core/math/numeric"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { MapGeoJSONFeature } from "maplibre-gl"

import { mercatorWorld } from "../mercator-world.ts"

/**
 * Vector tile zoom queried for street intersection corner fillets.
 */
export const FILLET_TILE_ZOOM = 15

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
export const FILLET_TILE_EXTENT = 8192

/**
 * Floats per fillet vertex: tile X, tile Y, local offset X/Y from arc center in meters,
 * arc radius in meters, and RGB color channels.
 */
export const FILLET_VERTEX_FLOATS = 8

const SIDEWALK_APRON_METERS = 2.2
const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const VERTEX_QUANT_METERS = 0.4
const MIN_SECTOR_RAD = (28 * Math.PI) / 180
const MAX_SECTOR_RAD = (152 * Math.PI) / 180
const SAME_ARM_COS = Math.cos((14 * Math.PI) / 180)
const MIN_CURB_RADIUS_METERS = 1.6
const MAX_CURB_RADIUS_METERS = 3.6
const MIN_OUTER_RADIUS_METERS = 0.65
const MAX_ARM_FRACTION = 0.48
const MIN_EMITTED_CURB_RADIUS_METERS = 0.85
const MIN_ARM_SEGMENT_METERS = 1.5
const SEGMENT_GRID_CELL_METERS = 24
const T_JUNCTION_SNAP_METERS = 0.75
const PARALLEL_DENOM_EPSILON = 1e-4

type RGB = readonly [number, number, number]

function normalizedRGB(hex: string): RGB {
	const [r, g, b] = hexToByteRGB(hex)

	return [r / 255, g / 255, b / 255]
}

const SIDEWALK_RGB = normalizedRGB(GuideMapPalette.asphaltSidewalk)
const ASPHALT_MAJOR_RGB = normalizedRGB(GuideMapPalette.asphaltMajor)
const ASPHALT_MINOR_RGB = normalizedRGB(GuideMapPalette.asphaltMinor)
const ASPHALT_SERVICE_RGB = normalizedRGB(GuideMapPalette.asphaltService)

interface RoadArm {
	readonly ux: number
	readonly uy: number
	readonly angle: number
	readonly lengthM: number
	readonly halfWidthM: number
	readonly color: RGB
	readonly priority: number
}

interface JunctionNode {
	readonly xM: number
	readonly yM: number
	readonly arms: RoadArm[]
}

interface RoadSegment {
	readonly x0: number
	readonly y0: number
	readonly x1: number
	readonly y1: number
	readonly dx: number
	readonly dy: number
	readonly lengthM: number
	readonly halfWidthM: number
	readonly color: RGB
	readonly priority: number
}

type AddArmFn = (
	xM: number,
	yM: number,
	dx: number,
	dy: number,
	lengthM: number,
	halfWidthM: number,
	color: RGB,
	priority: number
) => void

function pushTileSegment(
	segments: RoadSegment[],
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	tileExtent: { readonly size: number; readonly margin: number },
	halfWidthM: number,
	style: { readonly color: RGB; readonly priority: number }
): void {
	if (
		Math.max(x0, x1) < -tileExtent.margin ||
		Math.min(x0, x1) > tileExtent.size + tileExtent.margin ||
		Math.max(y0, y1) < -tileExtent.margin ||
		Math.min(y0, y1) > tileExtent.size + tileExtent.margin
	) {
		return
	}

	const dx = x1 - x0
	const dy = y1 - y0

	segments.push({
		x0,
		y0,
		x1,
		y1,
		dx,
		dy,
		lengthM: Math.hypot(dx, dy),
		halfWidthM,
		color: style.color,
		priority: style.priority,
	})
}

function injectSplitArms(px: number, py: number, param: number, seg: RoadSegment, addArm: AddArmFn): void {
	const beforeLen = param * seg.lengthM

	if (beforeLen >= MIN_ARM_SEGMENT_METERS) {
		addArm(px, py, -seg.dx * param, -seg.dy * param, beforeLen, seg.halfWidthM, seg.color, seg.priority)
	}

	const afterLen = (1 - param) * seg.lengthM

	if (afterLen >= MIN_ARM_SEGMENT_METERS) {
		addArm(px, py, seg.dx * (1 - param), seg.dy * (1 - param), afterLen, seg.halfWidthM, seg.color, seg.priority)
	}
}

/**
 * Finds T-junctions and X-crossings where simplified MVT street segments meet without a shared vertex.
 */
function injectSegmentIntersections(segments: readonly RoadSegment[], addArm: AddArmFn): void {
	const grid = new Map<string, number[]>()

	for (let i = 0; i < segments.length; i++) {
		const s = segments[i]!
		const minCX = Math.floor((Math.min(s.x0, s.x1) - T_JUNCTION_SNAP_METERS) / SEGMENT_GRID_CELL_METERS)
		const maxCX = Math.floor((Math.max(s.x0, s.x1) + T_JUNCTION_SNAP_METERS) / SEGMENT_GRID_CELL_METERS)
		const minCY = Math.floor((Math.min(s.y0, s.y1) - T_JUNCTION_SNAP_METERS) / SEGMENT_GRID_CELL_METERS)
		const maxCY = Math.floor((Math.max(s.y0, s.y1) + T_JUNCTION_SNAP_METERS) / SEGMENT_GRID_CELL_METERS)

		for (let cy = minCY; cy <= maxCY; cy++) {
			for (let cx = minCX; cx <= maxCX; cx++) {
				const key = `${cx},${cy}`
				let list = grid.get(key)

				if (!list) {
					list = []
					grid.set(key, list)
				}

				list.push(i)
			}
		}
	}

	const tested = new Set<number>()
	const stride = segments.length + 1

	for (const bucket of grid.values()) {
		if (bucket.length < 2) continue

		for (let a = 0; a < bucket.length; a++) {
			const idxA = bucket[a]!
			const segA = segments[idxA]!

			for (let b = a + 1; b < bucket.length; b++) {
				const idxB = bucket[b]!
				const lo = idxA < idxB ? idxA : idxB
				const hi = idxA < idxB ? idxB : idxA
				const pairKey = lo * stride + hi

				if (tested.has(pairKey)) continue
				tested.add(pairKey)

				const segB = segments[idxB]!
				const denom = segA.dx * segB.dy - segA.dy * segB.dx

				if (Math.abs(denom) <= PARALLEL_DENOM_EPSILON) continue

				const rx = segB.x0 - segA.x0
				const ry = segB.y0 - segA.y0
				const t = (rx * segB.dy - ry * segB.dx) / denom
				const u = (rx * segA.dy - ry * segA.dx) / denom
				const epsA = T_JUNCTION_SNAP_METERS / segA.lengthM
				const epsB = T_JUNCTION_SNAP_METERS / segB.lengthM

				if (t < -epsA || t > 1 + epsA || u < -epsB || u > 1 + epsB) continue

				const tc = clamp(t, 0, 1)
				const uc = clamp(u, 0, 1)

				if ((tc === 0 || tc === 1) && (uc === 0 || uc === 1)) continue

				const pxA = segA.x0 + tc * segA.dx
				const pyA = segA.y0 + tc * segA.dy
				const pxB = segB.x0 + uc * segB.dx
				const pyB = segB.y0 + uc * segB.dy

				if (Math.hypot(pxA - pxB, pyA - pyB) > T_JUNCTION_SNAP_METERS) continue

				const px = (pxA + pxB) * 0.5
				const py = (pyA + pyB) * 0.5
				injectSplitArms(px, py, tc, segA, addArm)
				injectSplitArms(px, py, uc, segB, addArm)
			}
		}
	}
}

/**
 * Staged sidewalk and curb fillet vertex/index arrays for one z15 tile.
 */
export interface StagedFilletTile {
	readonly sidewalkVertices: number[]
	readonly sidewalkIndices: number[]
	readonly curbVertices: number[]
	readonly curbIndices: number[]
	readonly cornerCount: number
}

function tileCenterLatitude(z: number, y: number): number {
	const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** z

	return (180 / Math.PI) * Math.atan(Math.sinh(n))
}

function roadAsphaltStyle(properties: Readonly<Record<string, unknown>>): {
	readonly color: RGB
	readonly priority: number
} {
	const kind = properties["kind"]

	if (kind === "major_road") {
		return { color: ASPHALT_MAJOR_RGB, priority: 2 }
	}

	if (properties["kind_detail"] === "service") {
		return { color: ASPHALT_SERVICE_RGB, priority: 0 }
	}

	return { color: ASPHALT_MINOR_RGB, priority: 1 }
}

interface FilletKite {
	readonly invUnitMeters: number
	readonly originX: number
	readonly originY: number
	readonly points: readonly [
		readonly [number, number],
		readonly [number, number],
		readonly [number, number],
		readonly [number, number],
	]
	readonly radiusM: number
	readonly color: RGB
}

function appendKite(vertices: number[], indices: number[], kite: FilletKite): void {
	const base = vertices.length / FILLET_VERTEX_FLOATS

	for (const [px, py] of kite.points) {
		vertices.push(
			px * kite.invUnitMeters,
			py * kite.invUnitMeters,
			px - kite.originX,
			py - kite.originY,
			kite.radiusM,
			kite.color[0],
			kite.color[1],
			kite.color[2]
		)
	}

	indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function deduplicateArms(rawArms: readonly RoadArm[]): RoadArm[] {
	const sorted = [...rawArms].toSorted((a, b) => a.angle - b.angle)
	const merged: RoadArm[] = []

	for (const arm of sorted) {
		const prev = merged.at(-1)

		if (prev && prev.ux * arm.ux + prev.uy * arm.uy >= SAME_ARM_COS) {
			if (arm.halfWidthM > prev.halfWidthM || (arm.halfWidthM === prev.halfWidthM && arm.priority > prev.priority)) {
				merged[merged.length - 1] = {
					...arm,
					lengthM: Math.max(arm.lengthM, prev.lengthM),
				}
			} else if (arm.lengthM > prev.lengthM) {
				merged[merged.length - 1] = { ...prev, lengthM: arm.lengthM }
			}

			continue
		}

		merged.push(arm)
	}

	if (merged.length > 1) {
		const first = merged[0]!
		const last = merged.at(-1)!

		if (first.ux * last.ux + first.uy * last.uy >= SAME_ARM_COS) {
			const winner = last.halfWidthM > first.halfWidthM ? last : first
			merged[0] = { ...winner, lengthM: Math.max(first.lengthM, last.lengthM) }
			merged.pop()
		}
	}

	return merged
}

/**
 * Builds outer sidewalk-apron and inner asphalt-curb corner fillets for one z15 tile.
 */
export function buildIntersectionFilletsForTile(
	features: ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>,
	tx: number,
	ty: number
): StagedFilletTile {
	const scale = 2 ** FILLET_TILE_ZOOM
	const unitMeters = tileUnitMeters(FILLET_TILE_ZOOM, ty, FILLET_TILE_EXTENT)
	const invUnitMeters = 1 / unitMeters
	const tileSizeMeters = FILLET_TILE_EXTENT * unitMeters
	const marginMeters = 24
	const latRad = (tileCenterLatitude(FILLET_TILE_ZOOM, ty) * Math.PI) / 180
	const latScale = Math.cos(latRad) / REFERENCE_COS_LAT
	const sidewalkM = SIDEWALK_APRON_METERS * latScale
	const nodes = new Map<string, JunctionNode>()
	const segments: RoadSegment[] = []

	const addArm: AddArmFn = (xM, yM, dx, dy, lengthM, halfWidthM, color, priority) => {
		if (
			xM < -marginMeters ||
			xM > tileSizeMeters + marginMeters ||
			yM < -marginMeters ||
			yM > tileSizeMeters + marginMeters
		) {
			return
		}

		const qx = Math.round(xM / VERTEX_QUANT_METERS)
		const qy = Math.round(yM / VERTEX_QUANT_METERS)
		const key = `${qx},${qy}`
		let node = nodes.get(key)

		if (!node) {
			node = { xM: qx * VERTEX_QUANT_METERS, yM: qy * VERTEX_QUANT_METERS, arms: [] }
			nodes.set(key, node)
		}

		const ux = dx / lengthM
		const uy = dy / lengthM
		node.arms.push({ ux, uy, angle: Math.atan2(uy, ux), lengthM, halfWidthM, color, priority })
	}

	for (const feature of features) {
		const props = feature.properties
		const kind = props["kind"]

		if (kind !== "major_road" && kind !== "minor_road") continue

		if (Boolean(props["is_tunnel"]) || Boolean(props["is_bridge"]) || Boolean(props["is_link"])) continue

		const widthM = renderedRoadWidthMeters(props)

		if (widthM <= 0) continue

		const halfWidthM = widthM * 0.5 * latScale
		const style = roadAsphaltStyle(props)
		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		for (const line of lines) {
			if (line.length < 2) continue

			let prevX = 0
			let prevY = 0

			for (let i = 0; i < line.length; i++) {
				const coord = line[i]!
				const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)
				const xM = (mx * scale - tx) * tileSizeMeters
				const yM = (my * scale - ty) * tileSizeMeters

				if (i > 0) {
					const dx = xM - prevX
					const dy = yM - prevY
					const len = Math.hypot(dx, dy)

					if (len >= MIN_ARM_SEGMENT_METERS) {
						addArm(prevX, prevY, dx, dy, len, halfWidthM, style.color, style.priority)
						addArm(xM, yM, -dx, -dy, len, halfWidthM, style.color, style.priority)

						pushTileSegment(
							segments,
							prevX,
							prevY,
							xM,
							yM,
							{ size: tileSizeMeters, margin: marginMeters },
							halfWidthM,
							style
						)
					}
				}

				prevX = xM
				prevY = yM
			}
		}
	}

	injectSegmentIntersections(segments, addArm)

	const sidewalkVertices: number[] = []
	const sidewalkIndices: number[] = []
	const curbVertices: number[] = []
	const curbIndices: number[] = []
	let cornerCount = 0

	for (const node of nodes.values()) {
		// Emit each junction once in the tile that owns its center coordinates.
		if (node.xM < 0 || node.xM >= tileSizeMeters || node.yM < 0 || node.yM >= tileSizeMeters) continue

		const arms = deduplicateArms(node.arms)

		if (arms.length < 2) continue

		for (let i = 0; i < arms.length; i++) {
			const a1 = arms[i]!
			const a2 = arms[(i + 1) % arms.length]!
			let theta = a2.angle - a1.angle

			if (theta <= 0) {
				theta += Math.PI * 2
			}

			if (theta < MIN_SECTOR_RAD || theta > MAX_SECTOR_RAD) continue

			const sinT = Math.sin(theta)
			const cotHalf = (1 + Math.cos(theta)) / sinT
			const minArmLen = Math.min(a1.lengthM, a2.lengthM)

			const maxCurbByLength = (minArmLen * MAX_ARM_FRACTION) / Math.max(cotHalf, 0.2)

			const targetCurb = Math.max(
				MIN_CURB_RADIUS_METERS * latScale,
				Math.min(MAX_CURB_RADIUS_METERS * latScale, Math.min(a1.halfWidthM, a2.halfWidthM) * 0.85)
			)

			const curbR = Math.min(targetCurb, maxCurbByLength)

			if (curbR < MIN_EMITTED_CURB_RADIUS_METERS * latScale) continue

			// Normals pointing into the interior sector from arm 1 and arm 2.
			const n1x = -a1.uy
			const n1y = a1.ux
			const n2x = a2.uy
			const n2y = -a2.ux

			const c1 = (a2.halfWidthM + curbR) / sinT
			const c2 = (a1.halfWidthM + curbR) / sinT
			const ox = node.xM + c1 * a1.ux + c2 * a2.ux
			const oy = node.yM + c1 * a1.uy + c2 * a2.uy

			const t1x = ox - curbR * n1x
			const t1y = oy - curbR * n1y
			const t2x = ox - curbR * n2x
			const t2y = oy - curbR * n2y

			const curbColor = a1.priority >= a2.priority ? a1.color : a2.color

			appendKite(curbVertices, curbIndices, {
				invUnitMeters,
				originX: ox,
				originY: oy,
				points: [
					[node.xM, node.yM],
					[t1x, t1y],
					[ox, oy],
					[t2x, t2y],
				],
				radiusM: curbR,
				color: curbColor,
			})

			const concentricOuterR = curbR - sidewalkM
			const minOuterR = MIN_OUTER_RADIUS_METERS * latScale
			let outerR: number
			let outerOx: number
			let outerOy: number

			if (concentricOuterR >= minOuterR) {
				outerR = concentricOuterR
				outerOx = ox
				outerOy = oy
			} else {
				outerR = minOuterR
				const oc1 = (a2.halfWidthM + sidewalkM + outerR) / sinT
				const oc2 = (a1.halfWidthM + sidewalkM + outerR) / sinT
				outerOx = node.xM + oc1 * a1.ux + oc2 * a2.ux
				outerOy = node.yM + oc1 * a1.uy + oc2 * a2.uy
			}

			const outerT1x = outerOx - outerR * n1x
			const outerT1y = outerOy - outerR * n1y
			const outerT2x = outerOx - outerR * n2x
			const outerT2y = outerOy - outerR * n2y

			appendKite(sidewalkVertices, sidewalkIndices, {
				invUnitMeters,
				originX: outerOx,
				originY: outerOy,
				points: [
					[node.xM, node.yM],
					[outerT1x, outerT1y],
					[outerOx, outerOy],
					[outerT2x, outerT2y],
				],
				radiusM: outerR,
				color: SIDEWALK_RGB,
			})

			cornerCount++
		}
	}

	return { sidewalkVertices, sidewalkIndices, curbVertices, curbIndices, cornerCount }
}
