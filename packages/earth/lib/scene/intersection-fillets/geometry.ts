// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Analytic-SDF intersection corner fillet geometry for surface street junctions.
 *
 * Computes concentric curb and sidewalk-apron concave arcs bounded by curb-line corner kites.
 * Also emits convex outer round-join caps where separate butt-capped ways meet at an angle.
 */

import { paintedRoadWidthMeters, REFERENCE_LATITUDE } from "@mailwoman/cartographer/base/road-width"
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
 * Floats per fillet vertex: tile X/Y, local arc offset X/Y, signed radius, and RGB channels.
 *
 * Positive radii draw concave corner fillets.
 * Negative radii draw convex outer round-join caps.
 */
export const FILLET_VERTEX_FLOATS = 8

const SIDEWALK_APRON_METERS = 2.2
const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const NODE_MERGE_METERS = 0.75
const NODE_GRID_CELL_METERS = 1
const COLLINEAR_COS = Math.cos((8 * Math.PI) / 180)
const COLLINEAR_MAX_PERP_METERS = 0.25
const MIN_SECTOR_RAD = (28 * Math.PI) / 180
const MAX_SECTOR_RAD = (152 * Math.PI) / 180
const MAX_TWO_ARM_CORNER_RAD = (115 * Math.PI) / 180
const REFLEX_JOIN_MIN_RAD = Math.PI + 0.08
const SAME_ARM_COS = Math.cos((14 * Math.PI) / 180)
const MIN_CURB_RADIUS_METERS = 1.6
const MAX_CURB_RADIUS_METERS = 3.6
const MIN_OUTER_RADIUS_METERS = 0.65
const MAX_AVAIL_FRACTION = 0.48
const MIN_EMITTED_CURB_RADIUS_METERS = 0.85
const MIN_ARM_SEGMENT_METERS = 0.5
const MIN_VERTEX_STEP_METERS = 0.05
const SEGMENT_GRID_CELL_METERS = 24
const T_JUNCTION_SNAP_METERS = 0.75
const PARALLEL_DENOM_EPSILON = 1e-4
const CURB_TUCK_METERS = 0.35
const SIDEWALK_TUCK_METERS = 0.45
const JOIN_CAP_PAD_METERS = 0.25
const TILE_MARGIN_METERS = 24

type RGB = readonly [number, number, number]

function normalizedRGB(hex: string): RGB {
	const [r, g, b] = hexToByteRGB(hex)

	return [r / 255, g / 255, b / 255]
}

const SIDEWALK_RGB = normalizedRGB(GuideMapPalette.asphaltSidewalk)
const ASPHALT_MAJOR_RGB = normalizedRGB(GuideMapPalette.asphaltMajor)
const ASPHALT_MINOR_RGB = normalizedRGB(GuideMapPalette.asphaltMinor)
const ASPHALT_SERVICE_RGB = normalizedRGB(GuideMapPalette.asphaltService)

interface RoadStyle {
	readonly color: RGB
	readonly priority: number
}

interface RoadArm {
	readonly originX: number
	readonly originY: number
	readonly ux: number
	readonly uy: number
	readonly angle: number
	readonly straightLenM: number
	readonly backStraightLenM: number
	readonly halfWidthM: number
	readonly color: RGB
	readonly priority: number
	readonly polylineID: number
}

interface JunctionNode {
	readonly xM: number
	readonly yM: number
	readonly arms: RoadArm[]
}

interface SegmentSplit {
	param: number
	crossingHalfWidthM: number
	readonly clusterX: number
	readonly clusterY: number
}

interface RoadSegment {
	readonly x0: number
	readonly y0: number
	readonly x1: number
	readonly y1: number
	readonly dx: number
	readonly dy: number
	readonly ux: number
	readonly uy: number
	readonly lengthM: number
	readonly fwdAfterEndM: number
	readonly bwdBeforeStartM: number
	readonly prevBackStraightM: number
	readonly nextBackStraightM: number
	readonly halfWidthM: number
	readonly style: RoadStyle
	readonly polylineID: number
	readonly splits: SegmentSplit[]
}

interface RawSegment {
	readonly x0: number
	readonly y0: number
	readonly x1: number
	readonly y1: number
	readonly dx: number
	readonly dy: number
	readonly ux: number
	readonly uy: number
	readonly lengthM: number
}

interface TileMetrics {
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly invUnitMeters: number
	readonly tileSizeMeters: number
	readonly latScale: number
	readonly sidewalkM: number
}

interface CornerBuffers {
	readonly sidewalkVertices: number[]
	readonly sidewalkIndices: number[]
	readonly curbVertices: number[]
	readonly curbIndices: number[]
}

function forwardCollinearLength(segs: readonly RawSegment[], startIndex: number): number {
	const base = segs[startIndex]!
	let total = base.lengthM

	for (let j = startIndex + 1; j < segs.length; j++) {
		const next = segs[j]!

		if (next.ux * base.ux + next.uy * base.uy < COLLINEAR_COS) break

		const perp = Math.abs((next.x1 - base.x0) * -base.uy + (next.y1 - base.y0) * base.ux)

		if (perp > COLLINEAR_MAX_PERP_METERS) break

		total += next.lengthM
	}

	return total
}

function backwardCollinearLength(segs: readonly RawSegment[], startIndex: number): number {
	const base = segs[startIndex]!
	let total = base.lengthM

	for (let j = startIndex - 1; j >= 0; j--) {
		const prev = segs[j]!

		if (prev.ux * base.ux + prev.uy * base.uy < COLLINEAR_COS) break

		const perp = Math.abs((prev.x0 - base.x1) * -base.uy + (prev.y0 - base.y1) * base.ux)

		if (perp > COLLINEAR_MAX_PERP_METERS) break

		total += prev.lengthM
	}

	return total
}

/**
 * Finds T-junctions and X-crossings where simplified MVT segments meet without a shared vertex.
 *
 * Records split parameters and crossing half-widths on each intersected segment.
 */
function recordSegmentIntersections(segments: readonly RoadSegment[]): void {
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

				if (segA.polylineID === segB.polylineID) continue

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
				const aIsEndpoint = tc === 0 || tc === 1
				const bIsEndpoint = uc === 0 || uc === 1

				if (aIsEndpoint && bIsEndpoint) continue

				const pxA = segA.x0 + tc * segA.dx
				const pyA = segA.y0 + tc * segA.dy
				const pxB = segB.x0 + uc * segB.dx
				const pyB = segB.y0 + uc * segB.dy

				if (Math.hypot(pxA - pxB, pyA - pyB) > T_JUNCTION_SNAP_METERS) continue

				// Anchor T-junction clusters on the terminating endpoint so split arms merge into its node.
				const clusterX = bIsEndpoint ? pxB : aIsEndpoint ? pxA : (pxA + pxB) * 0.5
				const clusterY = bIsEndpoint ? pyB : aIsEndpoint ? pyA : (pyA + pyB) * 0.5

				if (!aIsEndpoint) {
					segA.splits.push({ param: tc, crossingHalfWidthM: segB.halfWidthM, clusterX, clusterY })
				}

				if (!bIsEndpoint) {
					segB.splits.push({ param: uc, crossingHalfWidthM: segA.halfWidthM, clusterX, clusterY })
				}
			}
		}
	}
}

function mergeSegmentSplits(seg: RoadSegment): SegmentSplit[] {
	if (!seg.splits.length) return []

	const sorted = [...seg.splits].toSorted((a, b) => a.param - b.param)
	const merged: SegmentSplit[] = []

	for (const split of sorted) {
		const distFromStart = split.param * seg.lengthM
		const distFromEnd = (1 - split.param) * seg.lengthM

		if (distFromStart <= NODE_MERGE_METERS || distFromEnd <= NODE_MERGE_METERS) continue

		const prev = merged.at(-1)

		if (prev && (split.param - prev.param) * seg.lengthM <= NODE_MERGE_METERS) {
			prev.param = (prev.param + split.param) * 0.5
			prev.crossingHalfWidthM = Math.max(prev.crossingHalfWidthM, split.crossingHalfWidthM)

			continue
		}

		merged.push({ ...split })
	}

	return merged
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

function roadAsphaltStyle(properties: Readonly<Record<string, unknown>>): RoadStyle {
	const kind = properties["kind"]

	if (kind === "major_road") {
		return { color: ASPHALT_MAJOR_RGB, priority: 2 }
	}

	if (properties["kind_detail"] === "service") {
		return { color: ASPHALT_SERVICE_RGB, priority: 0 }
	}

	return { color: ASPHALT_MINOR_RGB, priority: 1 }
}

interface FilletQuad {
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

function appendQuad(vertices: number[], indices: number[], quad: FilletQuad): void {
	const base = vertices.length / FILLET_VERTEX_FLOATS

	for (const [px, py] of quad.points) {
		vertices.push(
			px * quad.invUnitMeters,
			py * quad.invUnitMeters,
			px - quad.originX,
			py - quad.originY,
			quad.radiusM,
			quad.color[0],
			quad.color[1],
			quad.color[2]
		)
	}

	indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function appendJoinCap(
	vertices: number[],
	indices: number[],
	invUnitMeters: number,
	ox: number,
	oy: number,
	radiusM: number,
	padM: number,
	color: RGB
): void {
	const half = radiusM + padM

	appendQuad(vertices, indices, {
		invUnitMeters,
		originX: ox,
		originY: oy,
		points: [
			[ox - half, oy - half],
			[ox + half, oy - half],
			[ox + half, oy + half],
			[ox - half, oy + half],
		],
		// Negative radius instructs the fragment shader to draw a convex anti-aliased circle.
		radiusM: -radiusM,
		color,
	})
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
					straightLenM: Math.max(arm.straightLenM, prev.straightLenM),
					backStraightLenM: Math.max(arm.backStraightLenM, prev.backStraightLenM),
				}
			} else if (arm.straightLenM > prev.straightLenM) {
				merged[merged.length - 1] = {
					...prev,
					straightLenM: arm.straightLenM,
					backStraightLenM: Math.max(arm.backStraightLenM, prev.backStraightLenM),
				}
			}

			continue
		}

		merged.push(arm)
	}

	if (merged.length > 1) {
		const first = merged[0]!
		const last = merged.at(-1)!

		if (first.ux * last.ux + first.uy * last.uy >= SAME_ARM_COS) {
			const winner =
				last.halfWidthM > first.halfWidthM || (last.halfWidthM === first.halfWidthM && last.priority > first.priority)
					? last
					: first

			merged[0] = {
				...winner,
				straightLenM: Math.max(first.straightLenM, last.straightLenM),
				backStraightLenM: Math.max(first.backStraightLenM, last.backStraightLenM),
			}

			merged.pop()
		}
	}

	return merged
}

function extractRoadSegments(
	features: ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>,
	metrics: TileMetrics
): RoadSegment[] {
	const segments: RoadSegment[] = []
	let nextPolylineID = 1

	for (const feature of features) {
		const props = feature.properties
		const kind = props["kind"]

		if (kind !== "major_road" && kind !== "minor_road") continue

		if (Boolean(props["is_tunnel"]) || Boolean(props["is_bridge"]) || Boolean(props["is_link"])) continue

		const widthM = paintedRoadWidthMeters(props)

		if (widthM <= 0) continue

		const halfWidthM = widthM * 0.5 * metrics.latScale
		const style = roadAsphaltStyle(props)
		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		for (const line of lines) {
			if (line.length < 2) continue

			const pts: Array<readonly [number, number]> = []

			for (const coord of line) {
				const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)
				const xM = (mx * metrics.scale - metrics.tx) * metrics.tileSizeMeters
				const yM = (my * metrics.scale - metrics.ty) * metrics.tileSizeMeters
				const prev = pts.at(-1)

				if (!prev || Math.hypot(xM - prev[0], yM - prev[1]) >= MIN_VERTEX_STEP_METERS) {
					pts.push([xM, yM])
				}
			}

			if (pts.length < 2) continue

			const rawSegments: RawSegment[] = []

			for (let i = 0; i < pts.length - 1; i++) {
				const [x0, y0] = pts[i]!
				const [x1, y1] = pts[i + 1]!
				const dx = x1 - x0
				const dy = y1 - y0
				const lengthM = Math.hypot(dx, dy)

				if (lengthM < MIN_VERTEX_STEP_METERS) continue

				rawSegments.push({ x0, y0, x1, y1, dx, dy, ux: dx / lengthM, uy: dy / lengthM, lengthM })
			}

			if (!rawSegments.length) continue

			const polylineID = nextPolylineID++

			for (let i = 0; i < rawSegments.length; i++) {
				const s = rawSegments[i]!

				if (s.lengthM < MIN_ARM_SEGMENT_METERS) continue

				if (
					Math.max(s.x0, s.x1) < -TILE_MARGIN_METERS ||
					Math.min(s.x0, s.x1) > metrics.tileSizeMeters + TILE_MARGIN_METERS ||
					Math.max(s.y0, s.y1) < -TILE_MARGIN_METERS ||
					Math.min(s.y0, s.y1) > metrics.tileSizeMeters + TILE_MARGIN_METERS
				) {
					continue
				}

				const fwdLen = forwardCollinearLength(rawSegments, i)
				const bwdLen = backwardCollinearLength(rawSegments, i)

				const prevBackStraightM =
					i > 0 && rawSegments[i - 1]!.ux * s.ux + rawSegments[i - 1]!.uy * s.uy >= COLLINEAR_COS
						? backwardCollinearLength(rawSegments, i - 1)
						: 0

				const nextBackStraightM =
					i + 1 < rawSegments.length && rawSegments[i + 1]!.ux * s.ux + rawSegments[i + 1]!.uy * s.uy >= COLLINEAR_COS
						? forwardCollinearLength(rawSegments, i + 1)
						: 0

				segments.push({
					...s,
					fwdAfterEndM: fwdLen - s.lengthM,
					bwdBeforeStartM: bwdLen - s.lengthM,
					prevBackStraightM,
					nextBackStraightM,
					halfWidthM,
					style,
					polylineID,
					splits: [],
				})
			}
		}
	}

	return segments
}

function buildJunctionNodes(segments: readonly RoadSegment[], tileSizeMeters: number): JunctionNode[] {
	const nodes: JunctionNode[] = []
	const nodeGrid = new Map<string, JunctionNode[]>()

	const findOrCreateNode = (xM: number, yM: number): JunctionNode => {
		const cx = Math.floor(xM / NODE_GRID_CELL_METERS)
		const cy = Math.floor(yM / NODE_GRID_CELL_METERS)
		let best: JunctionNode | null = null
		let bestDist = NODE_MERGE_METERS

		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const bucket = nodeGrid.get(`${cx + dx},${cy + dy}`)

				if (!bucket) continue

				for (const candidate of bucket) {
					const dist = Math.hypot(candidate.xM - xM, candidate.yM - yM)

					if (dist < bestDist) {
						bestDist = dist
						best = candidate
					}
				}
			}
		}

		if (best) return best

		const created: JunctionNode = { xM, yM, arms: [] }
		nodes.push(created)
		const key = `${cx},${cy}`
		let bucket = nodeGrid.get(key)

		if (!bucket) {
			bucket = []
			nodeGrid.set(key, bucket)
		}

		bucket.push(created)

		return created
	}

	const addArm = (clusterX: number, clusterY: number, arm: RoadArm): void => {
		if (
			clusterX < -TILE_MARGIN_METERS ||
			clusterX > tileSizeMeters + TILE_MARGIN_METERS ||
			clusterY < -TILE_MARGIN_METERS ||
			clusterY > tileSizeMeters + TILE_MARGIN_METERS
		) {
			return
		}

		findOrCreateNode(clusterX, clusterY).arms.push(arm)
	}

	// Emit endpoint and split arms using exact inter-split free curb distances so close T-junctions never collide.
	for (const seg of segments) {
		const splits = mergeSegmentSplits(seg)
		const firstSplit = splits[0]
		const lastSplit = splits.at(-1)

		const startFwdLen = firstSplit
			? Math.max(0, firstSplit.param * seg.lengthM - firstSplit.crossingHalfWidthM)
			: seg.lengthM + seg.fwdAfterEndM

		const endBwdLen = lastSplit
			? Math.max(0, (1 - lastSplit.param) * seg.lengthM - lastSplit.crossingHalfWidthM)
			: seg.lengthM + seg.bwdBeforeStartM

		const fwdAngle = Math.atan2(seg.uy, seg.ux)
		const bwdAngle = Math.atan2(-seg.uy, -seg.ux)

		addArm(seg.x0, seg.y0, {
			originX: seg.x0,
			originY: seg.y0,
			ux: seg.ux,
			uy: seg.uy,
			angle: fwdAngle,
			straightLenM: startFwdLen,
			backStraightLenM: seg.prevBackStraightM,
			halfWidthM: seg.halfWidthM,
			color: seg.style.color,
			priority: seg.style.priority,
			polylineID: seg.polylineID,
		})

		addArm(seg.x1, seg.y1, {
			originX: seg.x1,
			originY: seg.y1,
			ux: -seg.ux,
			uy: -seg.uy,
			angle: bwdAngle,
			straightLenM: endBwdLen,
			backStraightLenM: seg.nextBackStraightM,
			halfWidthM: seg.halfWidthM,
			color: seg.style.color,
			priority: seg.style.priority,
			polylineID: seg.polylineID,
		})

		for (let i = 0; i < splits.length; i++) {
			const split = splits[i]!
			const px = seg.x0 + split.param * seg.dx
			const py = seg.y0 + split.param * seg.dy
			const prevSplit = i > 0 ? splits[i - 1]! : null
			const nextSplit = i + 1 < splits.length ? splits[i + 1]! : null

			const bwdLen = prevSplit
				? Math.max(0, (split.param - prevSplit.param) * seg.lengthM - prevSplit.crossingHalfWidthM)
				: split.param * seg.lengthM + seg.bwdBeforeStartM

			const fwdLen = nextSplit
				? Math.max(0, (nextSplit.param - split.param) * seg.lengthM - nextSplit.crossingHalfWidthM)
				: (1 - split.param) * seg.lengthM + seg.fwdAfterEndM

			if (split.param * seg.lengthM >= MIN_ARM_SEGMENT_METERS) {
				addArm(split.clusterX, split.clusterY, {
					originX: px,
					originY: py,
					ux: -seg.ux,
					uy: -seg.uy,
					angle: bwdAngle,
					straightLenM: bwdLen,
					backStraightLenM: fwdLen,
					halfWidthM: seg.halfWidthM,
					color: seg.style.color,
					priority: seg.style.priority,
					polylineID: seg.polylineID,
				})
			}

			if ((1 - split.param) * seg.lengthM >= MIN_ARM_SEGMENT_METERS) {
				addArm(split.clusterX, split.clusterY, {
					originX: px,
					originY: py,
					ux: seg.ux,
					uy: seg.uy,
					angle: fwdAngle,
					straightLenM: fwdLen,
					backStraightLenM: bwdLen,
					halfWidthM: seg.halfWidthM,
					color: seg.style.color,
					priority: seg.style.priority,
					polylineID: seg.polylineID,
				})
			}
		}
	}

	return nodes
}

function emitCornerFillet(
	a1: RoadArm,
	a2: RoadArm,
	theta: number,
	metrics: TileMetrics,
	buffers: CornerBuffers
): boolean {
	const sinT = Math.sin(theta)
	const cotHalf = (1 + Math.cos(theta)) / sinT

	// Normals pointing into the interior sector from arm 1 and arm 2.
	const n1x = -a1.uy
	const n1y = a1.ux
	const n2x = a2.uy
	const n2y = -a2.ux

	// Intersect arm 1's actual curb line with arm 2's actual curb line.
	const p1x = a1.originX + a1.halfWidthM * n1x
	const p1y = a1.originY + a1.halfWidthM * n1y
	const p2x = a2.originX + a2.halfWidthM * n2x
	const p2y = a2.originY + a2.halfWidthM * n2y
	const det = a1.ux * a2.uy - a1.uy * a2.ux

	if (det <= PARALLEL_DENOM_EPSILON) return false

	const dpx = p2x - p1x
	const dpy = p2y - p1y
	const s = (dpx * a2.uy - dpy * a2.ux) / det
	const t = (dpx * a1.uy - dpy * a1.ux) / det

	if (s < -Math.max(a1.backStraightLenM, T_JUNCTION_SNAP_METERS)) return false

	if (t < -Math.max(a2.backStraightLenM, T_JUNCTION_SNAP_METERS)) return false

	const avail1 = a1.straightLenM - Math.max(0, s)
	const avail2 = a2.straightLenM - Math.max(0, t)

	if (avail1 <= 0 || avail2 <= 0) return false

	const maxCurbByAvail = (Math.min(avail1, avail2) * MAX_AVAIL_FRACTION) / Math.max(cotHalf, 0.2)

	const targetCurb = Math.max(
		MIN_CURB_RADIUS_METERS * metrics.latScale,
		Math.min(MAX_CURB_RADIUS_METERS * metrics.latScale, Math.min(a1.halfWidthM, a2.halfWidthM) * 0.85)
	)

	const curbR = Math.min(targetCurb, maxCurbByAvail)

	if (curbR < MIN_EMITTED_CURB_RADIUS_METERS * metrics.latScale) return false

	const cx = p1x + s * a1.ux
	const cy = p1y + s * a1.uy
	const tangentDist = curbR * cotHalf
	const t1x = cx + tangentDist * a1.ux
	const t1y = cy + tangentDist * a1.uy
	const t2x = cx + tangentDist * a2.ux
	const t2y = cy + tangentDist * a2.uy
	const ox = t1x + curbR * n1x
	const oy = t1y + curbR * n1y

	// Tuck the inner corner slightly under the road carriageways to prevent anti-aliasing gaps along the curb.
	const distOC = Math.hypot(cx - ox, cy - oy)
	const curbTuck = Math.min(CURB_TUCK_METERS * metrics.latScale, Math.min(a1.halfWidthM, a2.halfWidthM) * 0.35)
	const cTuckX = cx + ((cx - ox) / distOC) * curbTuck
	const cTuckY = cy + ((cy - oy) / distOC) * curbTuck

	// Match the lower-priority exiting street so its apron flares directly into the higher-priority curb.
	const curbColor = a1.priority <= a2.priority ? a1.color : a2.color

	appendQuad(buffers.curbVertices, buffers.curbIndices, {
		invUnitMeters: metrics.invUnitMeters,
		originX: ox,
		originY: oy,
		points: [
			[cTuckX, cTuckY],
			[t1x, t1y],
			[ox, oy],
			[t2x, t2y],
		],
		radiusM: curbR,
		color: curbColor,
	})

	// Outer sidewalk corner: intersect arm 1 and arm 2 outer sidewalk edges independently.
	const outerP1x = p1x + metrics.sidewalkM * n1x
	const outerP1y = p1y + metrics.sidewalkM * n1y
	const outerP2x = p2x + metrics.sidewalkM * n2x
	const outerP2y = p2y + metrics.sidewalkM * n2y
	const odpx = outerP2x - outerP1x
	const odpy = outerP2y - outerP1y
	const outerS = (odpx * a2.uy - odpy * a2.ux) / det
	const outerT = (odpx * a1.uy - odpy * a1.ux) / det
	const outerAvail1 = a1.straightLenM - Math.max(0, outerS)
	const outerAvail2 = a2.straightLenM - Math.max(0, outerT)

	if (outerAvail1 > 0 && outerAvail2 > 0) {
		const minOuterR = MIN_OUTER_RADIUS_METERS * metrics.latScale
		const maxOuterByAvail = (Math.min(outerAvail1, outerAvail2) * MAX_AVAIL_FRACTION) / Math.max(cotHalf, 0.2)
		const outerR = Math.min(Math.max(curbR - metrics.sidewalkM, minOuterR), maxOuterByAvail)

		if (outerR >= minOuterR * 0.5) {
			const outerCx = outerP1x + outerS * a1.ux
			const outerCy = outerP1y + outerS * a1.uy
			const outerTangentDist = outerR * cotHalf
			const outerT1x = outerCx + outerTangentDist * a1.ux
			const outerT1y = outerCy + outerTangentDist * a1.uy
			const outerT2x = outerCx + outerTangentDist * a2.ux
			const outerT2y = outerCy + outerTangentDist * a2.uy
			const outerOx = outerT1x + outerR * n1x
			const outerOy = outerT1y + outerR * n1y
			const distOuterOC = Math.hypot(outerCx - outerOx, outerCy - outerOy)
			const outerTuck = Math.min(SIDEWALK_TUCK_METERS * metrics.latScale, metrics.sidewalkM * 0.35)
			const outerCTuckX = outerCx + ((outerCx - outerOx) / distOuterOC) * outerTuck
			const outerCTuckY = outerCy + ((outerCy - outerOy) / distOuterOC) * outerTuck

			appendQuad(buffers.sidewalkVertices, buffers.sidewalkIndices, {
				invUnitMeters: metrics.invUnitMeters,
				originX: outerOx,
				originY: outerOy,
				points: [
					[outerCTuckX, outerCTuckY],
					[outerT1x, outerT1y],
					[outerOx, outerOy],
					[outerT2x, outerT2y],
				],
				radiusM: outerR,
				color: SIDEWALK_RGB,
			})
		}
	}

	return true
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
	const tileSizeMeters = FILLET_TILE_EXTENT * unitMeters
	const latRad = (tileCenterLatitude(FILLET_TILE_ZOOM, ty) * Math.PI) / 180
	const latScale = Math.cos(latRad) / REFERENCE_COS_LAT

	const metrics: TileMetrics = {
		tx,
		ty,
		scale,
		invUnitMeters: 1 / unitMeters,
		tileSizeMeters,
		latScale,
		sidewalkM: SIDEWALK_APRON_METERS * latScale,
	}

	const segments = extractRoadSegments(features, metrics)
	recordSegmentIntersections(segments)
	const nodes = buildJunctionNodes(segments, tileSizeMeters)

	const buffers: CornerBuffers = {
		sidewalkVertices: [],
		sidewalkIndices: [],
		curbVertices: [],
		curbIndices: [],
	}

	let cornerCount = 0
	const capPadM = JOIN_CAP_PAD_METERS * latScale

	for (const node of nodes) {
		// Emit each junction once in the tile that owns its center coordinates.
		if (node.xM < 0 || node.xM >= tileSizeMeters || node.yM < 0 || node.yM >= tileSizeMeters) continue

		const arms = deduplicateArms(node.arms)

		if (arms.length < 2) continue

		// Close reflex outer bend gaps (> 180 deg) where two separate butt-capped polylines meet end-to-end.
		for (let i = 0; i < arms.length; i++) {
			const a1 = arms[i]!
			const a2 = arms[(i + 1) % arms.length]!
			let theta = a2.angle - a1.angle

			if (theta <= 0) {
				theta += Math.PI * 2
			}

			if (theta > REFLEX_JOIN_MIN_RAD && a1.polylineID !== a2.polylineID) {
				const capR = Math.min(a1.halfWidthM, a2.halfWidthM)
				const capColor = a1.priority >= a2.priority ? a1.color : a2.color

				appendJoinCap(
					buffers.curbVertices,
					buffers.curbIndices,
					metrics.invUnitMeters,
					node.xM,
					node.yM,
					capR,
					capPadM,
					capColor
				)

				appendJoinCap(
					buffers.sidewalkVertices,
					buffers.sidewalkIndices,
					metrics.invUnitMeters,
					node.xM,
					node.yM,
					capR + metrics.sidewalkM,
					capPadM,
					SIDEWALK_RGB
				)
			}
		}

		const maxSectorRad = arms.length === 2 ? MAX_TWO_ARM_CORNER_RAD : MAX_SECTOR_RAD

		for (let i = 0; i < arms.length; i++) {
			const a1 = arms[i]!
			const a2 = arms[(i + 1) % arms.length]!
			let theta = a2.angle - a1.angle

			if (theta <= 0) {
				theta += Math.PI * 2
			}

			if (theta < MIN_SECTOR_RAD || theta > maxSectorRad) continue

			if (emitCornerFillet(a1, a2, theta, metrics, buffers)) {
				cornerCount++
			}
		}
	}

	return {
		sidewalkVertices: buffers.sidewalkVertices,
		sidewalkIndices: buffers.sidewalkIndices,
		curbVertices: buffers.curbVertices,
		curbIndices: buffers.curbIndices,
		cornerCount,
	}
}
