// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Analytic-SDF intersection corner fillet geometry for surface street junctions.
 *
 * Computes concentric curb and sidewalk-apron concave arcs bounded by curb-line corner kites.
 * Also emits convex outer round-join caps, dead-end terminal caps, split-way bend bridges,
 * and tapered carriageway width transitions.
 */

import { REFERENCE_LATITUDE, SIDEWALK_APRON_METERS } from "@mailwoman/cartographer/base/road-width"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToByteRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"

import {
	buildStreetJunctionGraph,
	FILLET_TILE_ZOOM,
	type RGB,
	type RoadArm,
	T_JUNCTION_SNAP_METERS,
	type TiledRoadFeature,
	type TileMetrics,
} from "./graph.ts"
import {
	appendFilletQuad,
	appendJoinCap,
	emitTerminalCapsAndGapBridges,
	emitWidthTransitionTaper,
	type FilletCornerBuffers,
} from "./transitions.ts"

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
export const FILLET_TILE_EXTENT = 8192

const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const MIN_SECTOR_RAD = (28 * Math.PI) / 180
const MAX_SECTOR_RAD = (152 * Math.PI) / 180
const MAX_TWO_ARM_CORNER_RAD = (115 * Math.PI) / 180
const REFLEX_JOIN_MIN_RAD = Math.PI + 0.005
const STRAIGHT_SPLIT_TOLERANCE_RAD = 0.08
const MIN_CROSSING_ARMS = 3
const SAME_ARM_COS = Math.cos((14 * Math.PI) / 180)
const MIN_CURB_RADIUS_METERS = 1.6
const MAX_CURB_RADIUS_METERS = 3.6
const MIN_OUTER_RADIUS_METERS = 0.65
const MAX_AVAIL_FRACTION = 0.48
const MIN_EMITTED_CURB_RADIUS_METERS = 0.85
const PARALLEL_DENOM_EPSILON = 1e-4
const CURB_TUCK_METERS = 0.35
const SIDEWALK_TUCK_METERS = 0.45
const JOIN_CAP_PAD_METERS = 0.25
const COLLINEAR_WIDTH_TOLERANCE_RAD = 0.28

function normalizedRGB(hex: string): RGB {
	const [r, g, b] = hexToByteRGB(hex)

	return [r / 255, g / 255, b / 255]
}

const SIDEWALK_RGB = normalizedRGB(GuideMapPalette.asphaltSidewalk)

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

function deduplicateArms(rawArms: readonly RoadArm[]): RoadArm[] {
	const sorted = [...rawArms].toSorted((a, b) => a.angle - b.angle)
	const merged: RoadArm[] = []

	for (const arm of sorted) {
		const prev = merged.at(-1)

		if (prev && prev.ux * arm.ux + prev.uy * arm.uy >= SAME_ARM_COS) {
			const winner =
				arm.halfWidthM > prev.halfWidthM || (arm.halfWidthM === prev.halfWidthM && arm.priority > prev.priority)
					? arm
					: prev

			merged[merged.length - 1] = {
				...winner,
				leftStraightLenM: Math.max(arm.leftStraightLenM, prev.leftStraightLenM),
				rightStraightLenM: Math.max(arm.rightStraightLenM, prev.rightStraightLenM),
				backStraightLenM: Math.max(arm.backStraightLenM, prev.backStraightLenM),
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
				leftStraightLenM: Math.max(first.leftStraightLenM, last.leftStraightLenM),
				rightStraightLenM: Math.max(first.rightStraightLenM, last.rightStraightLenM),
				backStraightLenM: Math.max(first.backStraightLenM, last.backStraightLenM),
			}

			merged.pop()
		}
	}

	return merged
}

function emitCornerFillet(
	a1: RoadArm,
	a2: RoadArm,
	theta: number,
	metrics: TileMetrics,
	buffers: FilletCornerBuffers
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

	const avail1 = a1.leftStraightLenM - Math.max(0, s)
	const avail2 = a2.rightStraightLenM - Math.max(0, t)

	if (avail1 <= 0 || avail2 <= 0) return false

	const maxCurbByAvail = (Math.min(avail1, avail2) * MAX_AVAIL_FRACTION) / Math.max(cotHalf, 0.2)

	const targetCurb = Math.max(
		MIN_CURB_RADIUS_METERS * metrics.latScale,
		Math.min(MAX_CURB_RADIUS_METERS * metrics.latScale, Math.min(a1.halfWidthM, a2.halfWidthM) * 0.85)
	)

	const curbR = Math.min(targetCurb, maxCurbByAvail)

	if (curbR < MIN_EMITTED_CURB_RADIUS_METERS * metrics.latScale) return false

	const appendCornerKite = (
		vertices: number[],
		indices: number[],
		cx: number,
		cy: number,
		radiusM: number,
		tuckM: number,
		color: RGB
	): void => {
		const tangentDist = radiusM * cotHalf
		const t1x = cx + tangentDist * a1.ux
		const t1y = cy + tangentDist * a1.uy
		const t2x = cx + tangentDist * a2.ux
		const t2y = cy + tangentDist * a2.uy
		const ox = t1x + radiusM * n1x
		const oy = t1y + radiusM * n1y
		const distOC = Math.hypot(cx - ox, cy - oy)
		const cTuckX = cx + ((cx - ox) / distOC) * tuckM
		const cTuckY = cy + ((cy - oy) / distOC) * tuckM

		appendFilletQuad(vertices, indices, {
			invUnitMeters: metrics.invUnitMeters,
			originX: ox,
			originY: oy,
			points: [
				[cTuckX, cTuckY],
				[t1x, t1y],
				[ox, oy],
				[t2x, t2y],
			],
			radiusM,
			color,
		})
	}

	// Tuck the inner corner slightly under the road carriageways to prevent anti-aliasing gaps along the curb.
	const curbTuck = Math.min(CURB_TUCK_METERS * metrics.latScale, Math.min(a1.halfWidthM, a2.halfWidthM) * 0.35)
	// Match the lower-priority exiting street so its apron flares directly into the higher-priority curb.
	const curbColor = a1.priority <= a2.priority ? a1.color : a2.color

	appendCornerKite(
		buffers.curbVertices,
		buffers.curbIndices,
		p1x + s * a1.ux,
		p1y + s * a1.uy,
		curbR,
		curbTuck,
		curbColor
	)

	// Outer sidewalk corner: intersect arm 1 and arm 2 outer sidewalk edges when both arms include sidewalks.
	if (a1.sidewalkM > 0 && a2.sidewalkM > 0) {
		const outerP1x = p1x + a1.sidewalkM * n1x
		const outerP1y = p1y + a1.sidewalkM * n1y
		const outerP2x = p2x + a2.sidewalkM * n2x
		const outerP2y = p2y + a2.sidewalkM * n2y
		const odpx = outerP2x - outerP1x
		const odpy = outerP2y - outerP1y
		const outerS = (odpx * a2.uy - odpy * a2.ux) / det
		const outerT = (odpx * a1.uy - odpy * a1.ux) / det
		const outerAvail1 = a1.leftStraightLenM - Math.max(0, outerS)
		const outerAvail2 = a2.rightStraightLenM - Math.max(0, outerT)

		if (outerAvail1 > 0 && outerAvail2 > 0) {
			const minOuterR = MIN_OUTER_RADIUS_METERS * metrics.latScale
			const maxOuterByAvail = (Math.min(outerAvail1, outerAvail2) * MAX_AVAIL_FRACTION) / Math.max(cotHalf, 0.2)
			const sharedSidewalkM = Math.min(a1.sidewalkM, a2.sidewalkM)
			const outerR = Math.min(Math.max(curbR - sharedSidewalkM, minOuterR), maxOuterByAvail)

			if (outerR >= minOuterR * 0.5) {
				const outerTuck = Math.min(SIDEWALK_TUCK_METERS * metrics.latScale, sharedSidewalkM * 0.35)

				appendCornerKite(
					buffers.sidewalkVertices,
					buffers.sidewalkIndices,
					outerP1x + outerS * a1.ux,
					outerP1y + outerS * a1.uy,
					outerR,
					outerTuck,
					SIDEWALK_RGB
				)
			}
		}
	}

	return true
}

/**
 * Builds outer sidewalk-apron and inner asphalt-curb corner fillets for one z15 tile.
 */
export function buildIntersectionFilletsForTile(
	features: readonly TiledRoadFeature[],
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

	const nodes = buildStreetJunctionGraph(features, metrics)

	const buffers: FilletCornerBuffers = {
		sidewalkVertices: [],
		sidewalkIndices: [],
		curbVertices: [],
		curbIndices: [],
	}

	let cornerCount = 0
	const capPadM = JOIN_CAP_PAD_METERS * latScale
	const singleArmNodes: Array<{ readonly index: number; readonly arm: RoadArm }> = []

	for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
		const node = nodes[nodeIndex]!
		const arms = deduplicateArms(node.arms)

		if (arms.length === 1) {
			singleArmNodes.push({ index: nodeIndex, arm: arms[0]! })

			continue
		}

		// Emit each junction once in the tile that owns its center coordinates.
		if (node.xM < 0 || node.xM >= tileSizeMeters || node.yM < 0 || node.yM >= tileSizeMeters) continue

		if (arms.length < 2) continue

		// Close reflex outer bend gaps and straight split-way joins where two butt-capped polylines meet.
		let emittedJoinCap = false

		for (let i = 0; i < arms.length; i++) {
			const a1 = arms[i]!
			const a2 = arms[(i + 1) % arms.length]!
			let theta = a2.angle - a1.angle

			if (theta <= 0) {
				theta += Math.PI * 2
			}

			const isReflexBend = theta > REFLEX_JOIN_MIN_RAD
			const isCollinearSplit = Math.abs(theta - Math.PI) <= STRAIGHT_SPLIT_TOLERANCE_RAD

			if (!emittedJoinCap && a1.polylineID !== a2.polylineID && (isReflexBend || isCollinearSplit)) {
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

				const sharedSidewalkM = Math.min(a1.sidewalkM, a2.sidewalkM)

				if (sharedSidewalkM > 0) {
					appendJoinCap(
						buffers.sidewalkVertices,
						buffers.sidewalkIndices,
						metrics.invUnitMeters,
						node.xM,
						node.yM,
						capR + sharedSidewalkM,
						capPadM,
						SIDEWALK_RGB
					)
				}

				emittedJoinCap = true
			}
		}

		// Also seal straight and obtuse split-way joins across 3+ arm crossings and Y-forks.
		if (!emittedJoinCap && arms.length >= MIN_CROSSING_ARMS) {
			for (let i = 0; i < arms.length && !emittedJoinCap; i++) {
				for (let j = i + 1; j < arms.length; j++) {
					const a1 = arms[i]!
					const a2 = arms[j]!

					if (a1.polylineID === a2.polylineID) continue

					const diff = Math.abs(a2.angle - a1.angle)
					const sector = diff > Math.PI ? Math.PI * 2 - diff : diff

					if (sector >= MAX_SECTOR_RAD) {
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

						emittedJoinCap = true

						break
					}
				}
			}
		}

		// Taper width-bucket transitions along each adjacent obtuse or collinear arm sector.
		for (let i = 0; i < arms.length; i++) {
			const a1 = arms[i]!
			const a2 = arms[(i + 1) % arms.length]!

			if (a1.halfWidthM === a2.halfWidthM) continue

			let theta = a2.angle - a1.angle

			if (theta <= 0) {
				theta += Math.PI * 2
			}

			if (theta < MAX_SECTOR_RAD || theta > Math.PI + COLLINEAR_WIDTH_TOLERANCE_RAD) continue

			const n1x = -a1.uy
			const n1y = a1.ux
			const n2x = a2.uy
			const n2y = -a2.ux

			const side =
				a1.halfWidthM < a2.halfWidthM
					? {
							narrow: a1,
							narrowNX: n1x,
							narrowNY: n1y,
							narrowAvailM: a1.leftStraightLenM,
							wide: a2,
							wideNX: n2x,
							wideNY: n2y,
						}
					: {
							narrow: a2,
							narrowNX: n2x,
							narrowNY: n2y,
							narrowAvailM: a2.rightStraightLenM,
							wide: a1,
							wideNX: n1x,
							wideNY: n1y,
						}

			emitWidthTransitionTaper(side, metrics, buffers, SIDEWALK_RGB, capPadM)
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

	emitTerminalCapsAndGapBridges(nodes, singleArmNodes, metrics, buffers, SIDEWALK_RGB, capPadM)

	return {
		sidewalkVertices: buffers.sidewalkVertices,
		sidewalkIndices: buffers.sidewalkIndices,
		curbVertices: buffers.curbVertices,
		curbIndices: buffers.curbIndices,
		cornerCount,
	}
}
