// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Analytic-SDF geometry helpers for rounded dead-end road caps, split-way bend bridges,
 * and tapered carriageway width-bucket transitions.
 */

import type { JunctionNode, RGB, RoadArm, TileMetrics } from "./graph.ts"

/**
 * Floats per fillet vertex: tile X/Y, local arc offset X/Y, signed radius, and RGB channels.
 *
 * Positive radii draw concave corner fillets.
 * Negative radii draw convex outer round-join caps and half-plane tapered quads.
 */
export const FILLET_VERTEX_FLOATS = 8

const PARALLEL_DENOM_EPSILON = 1e-4
const HALF_PLANE_SDF_OFFSET = 100
const CURB_TUCK_METERS = 0.35
const SIDEWALK_TUCK_METERS = 0.45
const MAX_AVAIL_FRACTION = 0.48
const MAX_SPLIT_GAP_METERS = 3.5
const SPLIT_GAP_WIDTH_RATIO = 1.15
const SPLIT_GAP_ALIGN_COS = 0.45
const SPLIT_GAP_MAX_WIDTH_DIFF_METERS = 1.5
const MIN_WIDTH_TAPER_DELTA_METERS = 0.4
const WIDTH_TAPER_SLOPE = 6
const MIN_WIDTH_TAPER_METERS = 4
const MAX_WIDTH_TAPER_METERS = 14
const MIN_EMITTED_TAPER_METERS = 2
const MAX_TAPER_PROTRUSION_METERS = 0.06

/**
 * Mutable sidewalk and curb vertex/index accumulators shared across fillet emitters.
 */
export interface FilletCornerBuffers {
	readonly sidewalkVertices: number[]
	readonly sidewalkIndices: number[]
	readonly curbVertices: number[]
	readonly curbIndices: number[]
}

/**
 * One quad carrying a shared SDF origin, signed radius, and RGB fill color.
 */
export interface FilletQuad {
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

/**
 * Appends one indexed quad to `vertices` and `indices` in tile-space units.
 */
export function appendFilletQuad(vertices: number[], indices: number[], quad: FilletQuad): void {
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

/**
 * Appends an anti-aliased convex circle cap centered at `(ox, oy)` with radius `radiusM`.
 */
export function appendJoinCap(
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

	appendFilletQuad(vertices, indices, {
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

interface HalfPlaneQuadSpec {
	readonly invUnitMeters: number
	readonly points: readonly [
		readonly [number, number],
		readonly [number, number],
		readonly [number, number],
		readonly [number, number],
	]
	readonly edgeOriginX: number
	readonly edgeOriginY: number
	readonly edgeOutNX: number
	readonly edgeOutNY: number
	readonly color: RGB
}

function appendHalfPlaneQuad(vertices: number[], indices: number[], quad: HalfPlaneQuadSpec): void {
	const base = vertices.length / FILLET_VERTEX_FLOATS

	for (const [px, py] of quad.points) {
		const signedOut = (px - quad.edgeOriginX) * quad.edgeOutNX + (py - quad.edgeOriginY) * quad.edgeOutNY

		vertices.push(
			px * quad.invUnitMeters,
			py * quad.invUnitMeters,
			HALF_PLANE_SDF_OFFSET + signedOut,
			0,
			-HALF_PLANE_SDF_OFFSET,
			quad.color[0],
			quad.color[1],
			quad.color[2]
		)
	}

	indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

interface BridgeStripSpec {
	readonly invUnitMeters: number
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly halfWidthM: number
	readonly padM: number
	readonly color: RGB
}

function appendBridgeStrip(vertices: number[], indices: number[], strip: BridgeStripSpec): void {
	const dx = strip.bx - strip.ax
	const dy = strip.by - strip.ay
	const len = Math.hypot(dx, dy)

	if (len <= PARALLEL_DENOM_EPSILON) return

	const nx = -dy / len
	const ny = dx / len
	const outer = strip.halfWidthM + strip.padM
	const base = vertices.length / FILLET_VERTEX_FLOATS

	const corners: ReadonlyArray<readonly [number, number, number]> = [
		[strip.ax - outer * nx, strip.ay - outer * ny, -outer],
		[strip.bx - outer * nx, strip.by - outer * ny, -outer],
		[strip.bx + outer * nx, strip.by + outer * ny, outer],
		[strip.ax + outer * nx, strip.ay + outer * ny, outer],
	]

	for (const [px, py, localX] of corners) {
		vertices.push(
			px * strip.invUnitMeters,
			py * strip.invUnitMeters,
			localX,
			0,
			-strip.halfWidthM,
			strip.color[0],
			strip.color[1],
			strip.color[2]
		)
	}

	indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

/**
 * Adjacent-arm sector geometry for one side of a carriageway width-bucket transition.
 */
export interface WidthTransitionSide {
	readonly narrow: RoadArm
	readonly narrowNX: number
	readonly narrowNY: number
	readonly narrowAvailM: number
	readonly wide: RoadArm
	readonly wideNX: number
	readonly wideNY: number
}

function outwardEdgeNormal(
	ex: number,
	ey: number,
	elen: number,
	refX: number,
	refY: number
): readonly [number, number] {
	let enx = -ey / elen
	let eny = ex / elen

	if (enx * refX + eny * refY < 0) {
		enx = -enx
		eny = -eny
	}

	return [enx, eny]
}

function boundedEdgeTuck(ux: number, uy: number, enx: number, eny: number, tuckM: number, latScale: number): number {
	const outDot = ux * enx + uy * eny

	if (outDot >= 0) return tuckM

	return Math.min(tuckM, (MAX_TAPER_PROTRUSION_METERS * latScale) / Math.max(0.2, -outDot))
}

/**
 * Emits one tapered asphalt and sidewalk wedge along an adjacent wide-to-narrow arm sector.
 */
export function emitWidthTransitionTaper(
	side: WidthTransitionSide,
	metrics: TileMetrics,
	buffers: FilletCornerBuffers,
	sidewalkRGB: RGB,
	padM: number
): boolean {
	const { narrow, wide } = side
	const deltaW = wide.halfWidthM - narrow.halfWidthM

	if (deltaW < MIN_WIDTH_TAPER_DELTA_METERS * metrics.latScale) return false

	const idealLen = Math.max(
		MIN_WIDTH_TAPER_METERS * metrics.latScale,
		Math.min(MAX_WIDTH_TAPER_METERS * metrics.latScale, deltaW * WIDTH_TAPER_SLOPE)
	)

	const taperLen = Math.min(idealLen, side.narrowAvailM * MAX_AVAIL_FRACTION)

	if (taperLen < MIN_EMITTED_TAPER_METERS * metrics.latScale) return false

	const curbTuck = Math.min(CURB_TUCK_METERS * metrics.latScale, narrow.halfWidthM * 0.35)
	const sidewalkTuck = Math.min(SIDEWALK_TUCK_METERS * metrics.latScale, metrics.sidewalkM * 0.35)
	const fillColor = wide.priority >= narrow.priority ? wide.color : narrow.color
	const outRefX = side.wideNX + side.narrowNX
	const outRefY = side.wideNY + side.narrowNY

	// Anchor each end on its own arm's actual curb edge so angled Y-forks join without overhanging spikes.
	const e0x = wide.originX + wide.halfWidthM * side.wideNX
	const e0y = wide.originY + wide.halfWidthM * side.wideNY
	const e1x = narrow.originX + taperLen * narrow.ux + narrow.halfWidthM * side.narrowNX
	const e1y = narrow.originY + taperLen * narrow.uy + narrow.halfWidthM * side.narrowNY
	const ex = e1x - e0x
	const ey = e1y - e0y
	const elen = Math.hypot(ex, ey)

	if (elen <= PARALLEL_DENOM_EPSILON) return false

	const [enx, eny] = outwardEdgeNormal(ex, ey, elen, outRefX, outRefY)
	const curbEdgeTuck = boundedEdgeTuck(wide.ux, wide.uy, enx, eny, curbTuck, metrics.latScale)
	const innerOffset = Math.max(0, narrow.halfWidthM - curbTuck)

	appendHalfPlaneQuad(buffers.curbVertices, buffers.curbIndices, {
		invUnitMeters: metrics.invUnitMeters,
		points: [
			[e0x + curbEdgeTuck * wide.ux + padM * enx, e0y + curbEdgeTuck * wide.uy + padM * eny],
			[e1x + padM * enx, e1y + padM * eny],
			[
				narrow.originX + taperLen * narrow.ux + innerOffset * side.narrowNX,
				narrow.originY + taperLen * narrow.uy + innerOffset * side.narrowNY,
			],
			[wide.originX + curbTuck * wide.ux, wide.originY + curbTuck * wide.uy],
		],
		edgeOriginX: e0x,
		edgeOriginY: e0y,
		edgeOutNX: enx,
		edgeOutNY: eny,
		color: fillColor,
	})

	if (wide.sidewalkM > 0 || narrow.sidewalkM > 0) {
		const sw0x = e0x + wide.sidewalkM * side.wideNX
		const sw0y = e0y + wide.sidewalkM * side.wideNY
		const sw1x = e1x + narrow.sidewalkM * side.narrowNX
		const sw1y = e1y + narrow.sidewalkM * side.narrowNY
		const swEx = sw1x - sw0x
		const swEy = sw1y - sw0y
		const swElen = Math.hypot(swEx, swEy)

		if (swElen > PARALLEL_DENOM_EPSILON) {
			const [swEnx, swEny] = outwardEdgeNormal(swEx, swEy, swElen, outRefX, outRefY)
			const swEdgeTuck = boundedEdgeTuck(wide.ux, wide.uy, swEnx, swEny, sidewalkTuck, metrics.latScale)

			appendHalfPlaneQuad(buffers.sidewalkVertices, buffers.sidewalkIndices, {
				invUnitMeters: metrics.invUnitMeters,
				points: [
					[sw0x + swEdgeTuck * wide.ux + padM * swEnx, sw0y + swEdgeTuck * wide.uy + padM * swEny],
					[sw1x + padM * swEnx, sw1y + padM * swEny],
					[e1x - sidewalkTuck * side.narrowNX, e1y - sidewalkTuck * side.narrowNY],
					[
						e0x + sidewalkTuck * wide.ux - sidewalkTuck * side.wideNX,
						e0y + sidewalkTuck * wide.uy - sidewalkTuck * side.wideNY,
					],
				],
				edgeOriginX: sw0x,
				edgeOriginY: sw0y,
				edgeOutNX: swEnx,
				edgeOutNY: swEny,
				color: sidewalkRGB,
			})
		}
	}

	return true
}

/**
 * Bridges short split-way bend gaps and emits concentric rounded caps on dead-end roads.
 */
export function emitTerminalCapsAndGapBridges(
	nodes: readonly JunctionNode[],
	singleArmNodes: ReadonlyArray<{ readonly index: number; readonly arm: RoadArm }>,
	metrics: TileMetrics,
	buffers: FilletCornerBuffers,
	sidewalkRGB: RGB,
	capPadM: number
): void {
	const bridgedNodeIndices = new Set<number>()
	const maxGapM = MAX_SPLIT_GAP_METERS * metrics.latScale
	const maxWidthDiffM = SPLIT_GAP_MAX_WIDTH_DIFF_METERS * metrics.latScale

	for (let i = 0; i < singleArmNodes.length; i++) {
		const entryA = singleArmNodes[i]!

		if (bridgedNodeIndices.has(entryA.index)) continue

		const nodeA = nodes[entryA.index]!

		if (nodeA.blockedTerminal) continue

		let bestMatch: { readonly entry: (typeof singleArmNodes)[number]; readonly dist: number } | null = null

		for (let j = i + 1; j < singleArmNodes.length; j++) {
			const entryB = singleArmNodes[j]!

			if (bridgedNodeIndices.has(entryB.index)) continue

			const nodeB = nodes[entryB.index]!

			if (nodeB.blockedTerminal) continue

			if (Math.abs(entryA.arm.halfWidthM - entryB.arm.halfWidthM) > maxWidthDiffM) continue

			const dx = nodeB.xM - nodeA.xM
			const dy = nodeB.yM - nodeA.yM
			const dist = Math.hypot(dx, dy)

			const pairLimit = Math.min(
				maxGapM,
				Math.min(entryA.arm.halfWidthM, entryB.arm.halfWidthM) * SPLIT_GAP_WIDTH_RATIO
			)

			if (dist <= PARALLEL_DENOM_EPSILON || dist > pairLimit) continue

			const gx = dx / dist
			const gy = dy / dist
			const alignA = entryA.arm.ux * gx + entryA.arm.uy * gy
			const alignB = entryB.arm.ux * gx + entryB.arm.uy * gy

			// Arm A leaves nodeA away from nodeB and arm B leaves nodeB away from nodeA.
			if (alignA > -SPLIT_GAP_ALIGN_COS || alignB < SPLIT_GAP_ALIGN_COS) continue

			if (!bestMatch || dist < bestMatch.dist) {
				bestMatch = { entry: entryB, dist }
			}
		}

		if (!bestMatch) continue

		bridgedNodeIndices.add(entryA.index)
		bridgedNodeIndices.add(bestMatch.entry.index)

		const nodeB = nodes[bestMatch.entry.index]!
		const midX = (nodeA.xM + nodeB.xM) * 0.5
		const midY = (nodeA.yM + nodeB.yM) * 0.5

		if (midX < 0 || midX >= metrics.tileSizeMeters || midY < 0 || midY >= metrics.tileSizeMeters) continue

		const bridgeHalfW = (entryA.arm.halfWidthM + bestMatch.entry.arm.halfWidthM) * 0.5

		const bridgeColor =
			entryA.arm.priority >= bestMatch.entry.arm.priority ? entryA.arm.color : bestMatch.entry.arm.color

		appendBridgeStrip(buffers.curbVertices, buffers.curbIndices, {
			invUnitMeters: metrics.invUnitMeters,
			ax: nodeA.xM,
			ay: nodeA.yM,
			bx: nodeB.xM,
			by: nodeB.yM,
			halfWidthM: bridgeHalfW,
			padM: capPadM,
			color: bridgeColor,
		})

		const bridgeSidewalkM = Math.min(entryA.arm.sidewalkM, bestMatch.entry.arm.sidewalkM)

		if (bridgeSidewalkM > 0) {
			appendBridgeStrip(buffers.sidewalkVertices, buffers.sidewalkIndices, {
				invUnitMeters: metrics.invUnitMeters,
				ax: nodeA.xM,
				ay: nodeA.yM,
				bx: nodeB.xM,
				by: nodeB.yM,
				halfWidthM: bridgeHalfW + bridgeSidewalkM,
				padM: capPadM,
				color: sidewalkRGB,
			})
		}

		for (const end of [
			{ node: nodeA, arm: entryA.arm },
			{ node: nodeB, arm: bestMatch.entry.arm },
		]) {
			appendJoinCap(
				buffers.curbVertices,
				buffers.curbIndices,
				metrics.invUnitMeters,
				end.node.xM,
				end.node.yM,
				end.arm.halfWidthM,
				capPadM,
				bridgeColor
			)

			if (end.arm.sidewalkM > 0) {
				appendJoinCap(
					buffers.sidewalkVertices,
					buffers.sidewalkIndices,
					metrics.invUnitMeters,
					end.node.xM,
					end.node.yM,
					end.arm.halfWidthM + end.arm.sidewalkM,
					capPadM,
					sidewalkRGB
				)
			}
		}
	}

	// Emit concentric rounded endcaps on dead-end road terminations inside the tile.
	for (const { index, arm } of singleArmNodes) {
		if (bridgedNodeIndices.has(index)) continue

		const node = nodes[index]!

		if (node.blockedTerminal) continue

		if (node.xM < 0 || node.xM >= metrics.tileSizeMeters || node.yM < 0 || node.yM >= metrics.tileSizeMeters) {
			continue
		}

		appendJoinCap(
			buffers.curbVertices,
			buffers.curbIndices,
			metrics.invUnitMeters,
			node.xM,
			node.yM,
			arm.halfWidthM,
			capPadM,
			arm.color
		)

		if (arm.sidewalkM > 0) {
			appendJoinCap(
				buffers.sidewalkVertices,
				buffers.sidewalkIndices,
				metrics.invUnitMeters,
				node.xM,
				node.yM,
				arm.halfWidthM + arm.sidewalkM,
				capPadM,
				sidewalkRGB
			)
		}
	}
}
