// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Street junction graph construction for intersection corner fillets.
 *
 * Extracts surface road segments, records side-aware T-junction and X-crossing splits,
 * and clusters vertices within 0.75 m into junction nodes without grid quantization.
 */

import { paintedRoadWidthMeters } from "@mailwoman/cartographer/base/road-width"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToByteRGB } from "@mailwoman/cartographer/styles/color"
import { clamp } from "@mailwoman/core/math/numeric"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { MapGeoJSONFeature } from "maplibre-gl"

import { mercatorWorld } from "../mercator-world.ts"

const NODE_MERGE_METERS = 0.75
const NODE_GRID_CELL_METERS = 1
const COLLINEAR_COS = Math.cos((8 * Math.PI) / 180)
const COLLINEAR_MAX_PERP_METERS = 0.25
const MIN_ARM_SEGMENT_METERS = 0.5
const MIN_VERTEX_STEP_METERS = 0.05
const SEGMENT_GRID_CELL_METERS = 24
const MIN_CROSSING_SIN = Math.sin((15 * Math.PI) / 180)
const TILE_MARGIN_METERS = 24
const TILE_CLIP_GUARD_METERS = 2
const EXCLUDED_TERMINAL_MATCH_METERS = 1.75

/**
 * Vector tile zoom queried for street intersection corner fillets.
 *
 * Road `lanes` and `width` tags are emitted from z15 upward.
 * Lower-zoom parent tiles fall back to class widths and are skipped so they don't override z15 arms.
 */
export const FILLET_TILE_ZOOM = 15

/**
 * Snap distance in meters used to detect T-junctions and X-crossings across MVT quantization.
 */
export const T_JUNCTION_SNAP_METERS = 0.75

/**
 * Road feature shape accepted by the fillet graph builder, including MapLibre's runtime tile coordinate.
 */
export interface TiledRoadFeature extends Pick<MapGeoJSONFeature, "geometry" | "properties"> {
	readonly tile?: { readonly z?: number; readonly x?: number; readonly y?: number }
}

function isSubDetailTileFeature(feature: TiledRoadFeature): boolean {
	const tileZoom = feature.tile?.z

	return typeof tileZoom === "number" && tileZoom < FILLET_TILE_ZOOM
}

function isNearSourceTileEdge(mx: number, my: number, tile: TiledRoadFeature["tile"], metrics: TileMetrics): boolean {
	if (!tile || typeof tile.z !== "number" || typeof tile.x !== "number" || typeof tile.y !== "number") {
		return false
	}

	const tileScale = 2 ** tile.z
	const tileSpanMeters = metrics.tileSizeMeters * (metrics.scale / tileScale)
	const localXM = (mx * tileScale - tile.x) * tileSpanMeters
	const localYM = (my * tileScale - tile.y) * tileSpanMeters

	return (
		localXM <= TILE_CLIP_GUARD_METERS ||
		localXM >= tileSpanMeters - TILE_CLIP_GUARD_METERS ||
		localYM <= TILE_CLIP_GUARD_METERS ||
		localYM >= tileSpanMeters - TILE_CLIP_GUARD_METERS
	)
}

/**
 * Normalized RGB triple in `[0, 1]`.
 */
export type RGB = readonly [number, number, number]

function normalizedRGB(hex: string): RGB {
	const [r, g, b] = hexToByteRGB(hex)

	return [r / 255, g / 255, b / 255]
}

const ASPHALT_MAJOR_RGB = normalizedRGB(GuideMapPalette.asphaltMajor)
const ASPHALT_MINOR_RGB = normalizedRGB(GuideMapPalette.asphaltMinor)
const ASPHALT_SERVICE_RGB = normalizedRGB(GuideMapPalette.asphaltService)

interface RoadStyle {
	readonly color: RGB
	readonly priority: number
	readonly hasSidewalk: boolean
}

/**
 * One directed road arm leaving a clustered junction node.
 */
export interface RoadArm {
	readonly originX: number
	readonly originY: number
	readonly ux: number
	readonly uy: number
	readonly angle: number
	readonly leftStraightLenM: number
	readonly rightStraightLenM: number
	readonly backStraightLenM: number
	readonly halfWidthM: number
	readonly sidewalkM: number
	readonly color: RGB
	readonly priority: number
	readonly polylineID: number
}

/**
 * Clustered junction vertex carrying every outgoing road arm.
 */
export interface JunctionNode {
	readonly xM: number
	readonly yM: number
	readonly arms: RoadArm[]
	/**
	 * True when this node sits on a tile edge or bridge/tunnel/link abutment.
	 */
	blockedTerminal: boolean
}

/**
 * Tile-space scale parameters shared across graph extraction and fillet emission.
 */
export interface TileMetrics {
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly invUnitMeters: number
	readonly tileSizeMeters: number
	readonly latScale: number
	readonly sidewalkM: number
}

interface SegmentSplit {
	param: number
	leftCrossingHalfWidthM: number
	rightCrossingHalfWidthM: number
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
	readonly segIndex: number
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

function roadAsphaltStyle(properties: Readonly<Record<string, unknown>>): RoadStyle {
	const kind = properties["kind"]

	if (kind === "major_road") {
		return { color: ASPHALT_MAJOR_RGB, priority: 2, hasSidewalk: true }
	}

	if (properties["kind_detail"] === "service") {
		return { color: ASPHALT_SERVICE_RGB, priority: 0, hasSidewalk: false }
	}

	return { color: ASPHALT_MINOR_RGB, priority: 1, hasSidewalk: true }
}

function collinearLength(segs: readonly RawSegment[], startIndex: number, step: 1 | -1): number {
	const base = segs[startIndex]!
	const anchorX = step === 1 ? base.x0 : base.x1
	const anchorY = step === 1 ? base.y0 : base.y1
	let total = base.lengthM

	for (let j = startIndex + step; j >= 0 && j < segs.length; j += step) {
		const seg = segs[j]!

		if (seg.ux * base.ux + seg.uy * base.uy < COLLINEAR_COS) break

		const endX = step === 1 ? seg.x1 : seg.x0
		const endY = step === 1 ? seg.y1 : seg.y0
		const perp = Math.abs((endX - anchorX) * -base.uy + (endY - anchorY) * base.ux)

		if (perp > COLLINEAR_MAX_PERP_METERS) break

		total += seg.lengthM
	}

	return total
}

function endpointSide(param: number, lengthM: number): "start" | "end" | null {
	if (param * lengthM <= NODE_MERGE_METERS) return "start"

	if ((1 - param) * lengthM <= NODE_MERGE_METERS) return "end"

	return null
}

function pushCrossingSplit(
	target: RoadSegment,
	param: number,
	other: RoadSegment,
	otherEndpoint: "start" | "end" | null,
	cluster: readonly [number, number]
): void {
	let leftW = other.halfWidthM
	let rightW = other.halfWidthM

	if (otherEndpoint != null) {
		const outX = otherEndpoint === "start" ? other.ux : -other.ux
		const outY = otherEndpoint === "start" ? other.uy : -other.uy
		const side = target.ux * outY - target.uy * outX
		leftW = side >= 0 ? other.halfWidthM : 0
		rightW = side < 0 ? other.halfWidthM : 0
	}

	target.splits.push({
		param,
		leftCrossingHalfWidthM: leftW,
		rightCrossingHalfWidthM: rightW,
		clusterX: cluster[0],
		clusterY: cluster[1],
	})
}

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

				if (segA.polylineID === segB.polylineID && Math.abs(segA.segIndex - segB.segIndex) <= 1) continue

				// Skip near-parallel overlaps from adjacent tiles and shallow forks.
				if (Math.abs(segA.ux * segB.uy - segA.uy * segB.ux) < MIN_CROSSING_SIN) continue

				const denom = segA.dx * segB.dy - segA.dy * segB.dx
				const rx = segB.x0 - segA.x0
				const ry = segB.y0 - segA.y0
				const t = (rx * segB.dy - ry * segB.dx) / denom
				const u = (rx * segA.dy - ry * segA.dx) / denom
				const epsA = T_JUNCTION_SNAP_METERS / segA.lengthM
				const epsB = T_JUNCTION_SNAP_METERS / segB.lengthM

				if (t < -epsA || t > 1 + epsA || u < -epsB || u > 1 + epsB) continue

				const tc = clamp(t, 0, 1)
				const uc = clamp(u, 0, 1)
				const aEnd = endpointSide(tc, segA.lengthM)
				const bEnd = endpointSide(uc, segB.lengthM)

				if (aEnd != null && bEnd != null) continue

				const pxA = segA.x0 + tc * segA.dx
				const pyA = segA.y0 + tc * segA.dy
				const pxB = segB.x0 + uc * segB.dx
				const pyB = segB.y0 + uc * segB.dy

				if (Math.hypot(pxA - pxB, pyA - pyB) > T_JUNCTION_SNAP_METERS) continue

				// Anchor T-junction clusters on the terminating endpoint so split arms merge into its node.
				const cluster: readonly [number, number] =
					bEnd === "start"
						? [segB.x0, segB.y0]
						: bEnd === "end"
							? [segB.x1, segB.y1]
							: aEnd === "start"
								? [segA.x0, segA.y0]
								: aEnd === "end"
									? [segA.x1, segA.y1]
									: [(pxA + pxB) * 0.5, (pyA + pyB) * 0.5]

				if (aEnd == null) {
					pushCrossingSplit(segA, tc, segB, bEnd, cluster)
				}

				if (bEnd == null) {
					pushCrossingSplit(segB, uc, segA, aEnd, cluster)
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
			prev.leftCrossingHalfWidthM = Math.max(prev.leftCrossingHalfWidthM, split.leftCrossingHalfWidthM)
			prev.rightCrossingHalfWidthM = Math.max(prev.rightCrossingHalfWidthM, split.rightCrossingHalfWidthM)

			continue
		}

		merged.push({ ...split })
	}

	return merged
}

function extractRoadSegments(
	features: readonly TiledRoadFeature[],
	metrics: TileMetrics
): {
	readonly segments: RoadSegment[]
	readonly excludedTerminals: ReadonlyArray<readonly [number, number]>
} {
	const segments: RoadSegment[] = []
	const excludedTerminals: Array<readonly [number, number]> = []
	let nextPolylineID = 1

	const recordExcludedEndpoints = (geometry: MapGeoJSONFeature["geometry"]): void => {
		const lines = linearPolylines(geometry)

		if (!lines) return

		for (const line of lines) {
			if (line.length < 2) continue

			for (const coord of [line[0]!, line.at(-1)!]) {
				const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)
				const xM = (mx * metrics.scale - metrics.tx) * metrics.tileSizeMeters
				const yM = (my * metrics.scale - metrics.ty) * metrics.tileSizeMeters

				if (
					xM >= -TILE_MARGIN_METERS &&
					xM <= metrics.tileSizeMeters + TILE_MARGIN_METERS &&
					yM >= -TILE_MARGIN_METERS &&
					yM <= metrics.tileSizeMeters + TILE_MARGIN_METERS
				) {
					excludedTerminals.push([xM, yM])
				}
			}
		}
	}

	for (const feature of features) {
		if (isSubDetailTileFeature(feature)) continue

		const props = feature.properties
		const kind = props["kind"]

		if (kind === "highway") {
			recordExcludedEndpoints(feature.geometry)

			continue
		}

		if (kind !== "major_road" && kind !== "minor_road") continue

		if (Boolean(props["is_tunnel"]) || Boolean(props["is_bridge"]) || Boolean(props["is_link"])) {
			recordExcludedEndpoints(feature.geometry)

			continue
		}

		const widthM = paintedRoadWidthMeters(props)

		if (widthM <= 0) continue

		const halfWidthM = widthM * 0.5 * metrics.latScale
		const style = roadAsphaltStyle(props)
		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		for (const line of lines) {
			if (line.length < 2) continue

			const pts: Array<readonly [number, number]> = []

			for (let coordIndex = 0; coordIndex < line.length; coordIndex++) {
				const coord = line[coordIndex]!
				const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)
				const xM = (mx * metrics.scale - metrics.tx) * metrics.tileSizeMeters
				const yM = (my * metrics.scale - metrics.ty) * metrics.tileSizeMeters

				if (
					(coordIndex === 0 || coordIndex === line.length - 1) &&
					isNearSourceTileEdge(mx, my, feature.tile, metrics) &&
					xM >= -TILE_MARGIN_METERS &&
					xM <= metrics.tileSizeMeters + TILE_MARGIN_METERS &&
					yM >= -TILE_MARGIN_METERS &&
					yM <= metrics.tileSizeMeters + TILE_MARGIN_METERS
				) {
					excludedTerminals.push([xM, yM])
				}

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

				const fwdLen = collinearLength(rawSegments, i, 1)
				const bwdLen = collinearLength(rawSegments, i, -1)

				const prevBackStraightM =
					i > 0 && rawSegments[i - 1]!.ux * s.ux + rawSegments[i - 1]!.uy * s.uy >= COLLINEAR_COS
						? collinearLength(rawSegments, i - 1, -1)
						: 0

				const nextBackStraightM =
					i + 1 < rawSegments.length && rawSegments[i + 1]!.ux * s.ux + rawSegments[i + 1]!.uy * s.uy >= COLLINEAR_COS
						? collinearLength(rawSegments, i + 1, 1)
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
					segIndex: i,
					splits: [],
				})
			}
		}
	}

	return { segments, excludedTerminals }
}

/**
 * Builds the clustered street junction node graph with side-specific free curb spans for one z15 tile.
 */
export function buildStreetJunctionGraph(features: readonly TiledRoadFeature[], metrics: TileMetrics): JunctionNode[] {
	const { segments, excludedTerminals } = extractRoadSegments(features, metrics)
	recordSegmentIntersections(segments)

	const isNearExcludedTerminal = (xM: number, yM: number): boolean => {
		if (
			xM <= TILE_CLIP_GUARD_METERS ||
			xM >= metrics.tileSizeMeters - TILE_CLIP_GUARD_METERS ||
			yM <= TILE_CLIP_GUARD_METERS ||
			yM >= metrics.tileSizeMeters - TILE_CLIP_GUARD_METERS
		) {
			return true
		}

		for (const [ex, ey] of excludedTerminals) {
			if (Math.hypot(ex - xM, ey - yM) <= EXCLUDED_TERMINAL_MATCH_METERS) {
				return true
			}
		}

		return false
	}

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

		const created: JunctionNode = {
			xM,
			yM,
			arms: [],
			blockedTerminal: isNearExcludedTerminal(xM, yM),
		}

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
			clusterX > metrics.tileSizeMeters + TILE_MARGIN_METERS ||
			clusterY < -TILE_MARGIN_METERS ||
			clusterY > metrics.tileSizeMeters + TILE_MARGIN_METERS
		) {
			return
		}

		findOrCreateNode(clusterX, clusterY).arms.push(arm)
	}

	// Emit endpoint and split arms using side-specific inter-split distances so staggered T-junctions stay full-radius.
	for (const seg of segments) {
		const splits = mergeSegmentSplits(seg)

		const nextSideSplitDist = (fromParam: number, startIndex: number, side: "left" | "right"): number => {
			for (let j = startIndex; j < splits.length; j++) {
				const sp = splits[j]!
				const crossingW = side === "left" ? sp.leftCrossingHalfWidthM : sp.rightCrossingHalfWidthM

				if (crossingW > 0) {
					return Math.max(0, (sp.param - fromParam) * seg.lengthM - crossingW)
				}
			}

			return (1 - fromParam) * seg.lengthM + seg.fwdAfterEndM
		}

		const prevSideSplitDist = (fromParam: number, startIndex: number, side: "left" | "right"): number => {
			for (let j = startIndex; j >= 0; j--) {
				const sp = splits[j]!
				const crossingW = side === "left" ? sp.leftCrossingHalfWidthM : sp.rightCrossingHalfWidthM

				if (crossingW > 0) {
					return Math.max(0, (fromParam - sp.param) * seg.lengthM - crossingW)
				}
			}

			return fromParam * seg.lengthM + seg.bwdBeforeStartM
		}

		const fwdAngle = Math.atan2(seg.uy, seg.ux)
		const bwdAngle = Math.atan2(-seg.uy, -seg.ux)

		const emitDir = (
			clusterX: number,
			clusterY: number,
			originX: number,
			originY: number,
			forward: boolean,
			leftStraightLenM: number,
			rightStraightLenM: number,
			backStraightLenM: number
		): void => {
			addArm(clusterX, clusterY, {
				originX,
				originY,
				ux: forward ? seg.ux : -seg.ux,
				uy: forward ? seg.uy : -seg.uy,
				angle: forward ? fwdAngle : bwdAngle,
				leftStraightLenM,
				rightStraightLenM,
				backStraightLenM,
				halfWidthM: seg.halfWidthM,
				sidewalkM: seg.style.hasSidewalk ? metrics.sidewalkM : 0,
				color: seg.style.color,
				priority: seg.style.priority,
				polylineID: seg.polylineID,
			})
		}

		emitDir(
			seg.x0,
			seg.y0,
			seg.x0,
			seg.y0,
			true,
			nextSideSplitDist(0, 0, "left"),
			nextSideSplitDist(0, 0, "right"),
			seg.prevBackStraightM
		)

		// Along the reversed direction (-u), the +n normal is the segment's right side and -n is its left side.
		emitDir(
			seg.x1,
			seg.y1,
			seg.x1,
			seg.y1,
			false,
			prevSideSplitDist(1, splits.length - 1, "right"),
			prevSideSplitDist(1, splits.length - 1, "left"),
			seg.nextBackStraightM
		)

		for (let i = 0; i < splits.length; i++) {
			const split = splits[i]!
			const px = seg.x0 + split.param * seg.dx
			const py = seg.y0 + split.param * seg.dy
			const fwdLeftLen = nextSideSplitDist(split.param, i + 1, "left")
			const fwdRightLen = nextSideSplitDist(split.param, i + 1, "right")
			const bwdSegLeftLen = prevSideSplitDist(split.param, i - 1, "left")
			const bwdSegRightLen = prevSideSplitDist(split.param, i - 1, "right")

			if (split.param * seg.lengthM >= MIN_ARM_SEGMENT_METERS) {
				emitDir(
					split.clusterX,
					split.clusterY,
					px,
					py,
					false,
					bwdSegRightLen,
					bwdSegLeftLen,
					Math.max(fwdLeftLen, fwdRightLen)
				)
			}

			if ((1 - split.param) * seg.lengthM >= MIN_ARM_SEGMENT_METERS) {
				emitDir(
					split.clusterX,
					split.clusterY,
					px,
					py,
					true,
					fwdLeftLen,
					fwdRightLen,
					Math.max(bwdSegLeftLen, bwdSegRightLen)
				)
			}
		}
	}

	return nodes
}
