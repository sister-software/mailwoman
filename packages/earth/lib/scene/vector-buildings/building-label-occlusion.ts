// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-tile 3D building spatial index, rooftop elevation lookup, and camera-to-anchor
 * line-of-sight occlusion solver for pitched map labels.
 */

import { clamp } from "@mailwoman/core/math/numeric"

import type { BuildingOcclusionPrism } from "./occlusion.ts"

/**
 * Grid resolution per tile axis for uniform spatial bucketing of building footprints.
 */
const GRID_DIM = 16
const GRID_CELL_COUNT = GRID_DIM * GRID_DIM

/**
 * Maximum Amanatides-Woo DDA cell steps per tile to bound degenerate ray loops.
 */
const MAX_DDA_STEPS = GRID_DIM * 3

/**
 * Fractional tile-width margin added when clipping rays to tile bounds so buildings
 * overhanging a tile boundary still participate in occlusion tests.
 */
const TILE_CLIP_MARGIN = 0.04

/**
 * Minimum ray parameter along `P -> C` to avoid false self-intersection at the anchor point.
 */
const RAY_START_EPSILON = 0.002

/**
 * Minimum vertical clearance in meters above `anchorZ` before a building occludes a point.
 */
const OCCLUDER_HEIGHT_EPSILON_M = 0.25

/**
 * Ground altitude threshold in meters below which building heights collapse to sea level.
 */
const GROUND_ALTITUDE_EPSILON_M = 0.001

/**
 * Minimum vertex count required for a closed polygon ring.
 */
const MIN_RING_VERTICES = 3

/**
 * Numerical epsilon for 2D segment lengths, cross products, and DDA deltas.
 */
const GEOMETRY_EPSILON = 1e-9

/**
 * Numerical epsilon for axis-aligned ray slab checks in normalized Mercator coordinates.
 */
const RAY_AXIS_EPSILON = 1e-12

/**
 * Half-world horizontal span in normalized Mercator coordinates for antimeridian wrapping.
 */
const ANTIMERIDIAN_HALF_WORLD = 0.5

/**
 * Minimum vertical ray span in meters to divide by `dz` during 3D prism clipping.
 */
const VERTICAL_RAY_EPSILON_M = 1e-3

/**
 * Tile-local building footprints, elevation spans, and `16x16` spatial grid produced
 * while decoding a compact building tile or extruding vector building prisms.
 */
export interface DecodedTileOcclusion {
	readonly extent: number
	readonly count: number
	readonly maxTopM: number
	/**
	 * Interleaved `[minX, minY, maxX, maxY]` in tile units (`4 * count`).
	 */
	readonly bounds: Int16Array
	/**
	 * Building base elevation in decimeters (`count`).
	 */
	readonly baseDm: Uint16Array
	/**
	 * Building roof elevation in decimeters (`count`).
	 */
	readonly topDm: Uint16Array
	/**
	 * Start vertex index in `ringCoords` for each building (`count + 1`).
	 */
	readonly ringOffsets: Uint32Array
	/**
	 * Interleaved `[x0, y0, x1, y1, ...]` exterior ring coordinates in tile units.
	 */
	readonly ringCoords: Int16Array
	/**
	 * CSR cell offsets into `gridEntries` (`GRID_DIM * GRID_DIM + 1`).
	 */
	readonly gridOffsets: Uint32Array
	/**
	 * Building indices overlapping each `16x16` tile grid cell.
	 */
	readonly gridEntries: Uint32Array
}

/**
 * Georeferenced building occlusion index attached to one resident tile.
 */
export interface BuildingTileOcclusionIndex extends DecodedTileOcclusion {
	readonly key: string
	readonly z: number
	readonly x: number
	readonly y: number
	readonly unitMeters: number
}

/**
 * Resolved rooftop anchor for a map point.
 */
export interface ResolvedRoofAnchor {
	/**
	 * Accordion-scaled roof height in meters above ground, or `0` for ground-level points.
	 */
	readonly roofM: number
	/**
	 * Tile key owning the containing building, or `null` when the point is on open ground.
	 */
	readonly ownTileKey: string | null
	/**
	 * Building index inside `ownTileKey`, or `-1` when the point is on open ground.
	 */
	readonly ownBuildingIndex: number
}

/**
 * POI kinds representing outdoor ground, park, water, or street-level transit features
 * that stay anchored on the ground instead of snapping onto adjacent building roofs.
 */
export const GROUND_ONLY_POI_KINDS = new Set([
	"park",
	"garden",
	"playground",
	"pitch",
	"cemetery",
	"beach",
	"marina",
	"pier",
	"bridge",
	"bus_stop",
	"tram_stop",
	"halt",
	"subway_entrance",
	"station",
	"subway",
	"ferry_terminal",
	"heliport",
	"aerodrome",
	"viewpoint",
	"fountain",
	"peak",
	"volcano",
	"saddle",
	"waterfall",
	"trailhead",
	"camp_site",
	"nature_reserve",
	"national_park",
	"protected_area",
	"forest",
	"attraction",
])

/**
 * Maps an architectural elevation in meters through the compact building shader's
 * pitch-accordion curve so rooftop anchors and occlusion tests match rendered roof height.
 */
export function compactAccordionAltitude(rawAltM: number, pitchExpand: number, heightScale: number): number {
	if (rawAltM <= GROUND_ALTITUDE_EPSILON_M) return 0

	const flatAltM = 1.8 + Math.log2(1 + rawAltM * 0.12) * 0.72

	return (flatAltM + (rawAltM - flatAltM) * pitchExpand) * heightScale
}

/**
 * Incremental collector that packs exterior building footprints during compact tile decoding.
 */
export interface TileOcclusionAccumulator {
	addBuilding(xs: Int16Array, ys: Int16Array, exterior: number, baseDm: number, topDm: number): void
	finish(): DecodedTileOcclusion
}

/**
 * Creates a tile-local occlusion accumulator sized for `capacity` compact building records.
 */
export function createTileOcclusionAccumulator(capacity: number, extent: number): TileOcclusionAccumulator {
	const bounds = new Int16Array(capacity * 4)
	const baseDm = new Uint16Array(capacity)
	const topDm = new Uint16Array(capacity)
	const ringOffsets = new Uint32Array(capacity + 1)
	let ringCoords = new Int16Array(Math.max(32, capacity * 12))
	let ringVerts = 0
	let count = 0
	let maxTopM = 0

	return {
		addBuilding(xs, ys, exterior, base, top) {
			const idx = count

			count++
			let minX = 32_767
			let minY = 32_767
			let maxX = -32_768
			let maxY = -32_768

			if ((ringVerts + exterior) * 2 > ringCoords.length) {
				const next = new Int16Array(Math.max(ringCoords.length * 2, (ringVerts + exterior) * 2))
				next.set(ringCoords)
				ringCoords = next
			}

			ringOffsets[idx] = ringVerts

			for (let i = 0; i < exterior; i++) {
				const vx = xs[i]!
				const vy = ys[i]!

				if (vx < minX) {
					minX = vx
				}

				if (vy < minY) {
					minY = vy
				}

				if (vx > maxX) {
					maxX = vx
				}

				if (vy > maxY) {
					maxY = vy
				}

				ringCoords[ringVerts * 2] = vx
				ringCoords[ringVerts * 2 + 1] = vy

				ringVerts++
			}

			bounds[idx * 4] = minX
			bounds[idx * 4 + 1] = minY
			bounds[idx * 4 + 2] = maxX
			bounds[idx * 4 + 3] = maxY
			baseDm[idx] = base
			topDm[idx] = top

			if (top * 0.1 > maxTopM) {
				maxTopM = top * 0.1
			}
		},

		finish() {
			ringOffsets[count] = ringVerts

			return buildDecodedTileOcclusion({
				extent,
				count,
				maxTopM,
				bounds: bounds.subarray(0, count * 4),
				baseDm: baseDm.subarray(0, count),
				topDm: topDm.subarray(0, count),
				ringOffsets: ringOffsets.subarray(0, count + 1),
				ringCoords: ringCoords.subarray(0, ringVerts * 2),
			})
		},
	}
}

/**
 * Builds a `16x16` compressed sparse grid over decoded building bounding boxes.
 */
export function buildDecodedTileOcclusion(input: {
	readonly extent: number
	readonly count: number
	readonly maxTopM: number
	readonly bounds: Int16Array
	readonly baseDm: Uint16Array
	readonly topDm: Uint16Array
	readonly ringOffsets: Uint32Array
	readonly ringCoords: Int16Array
}): DecodedTileOcclusion {
	const { extent, count, maxTopM, bounds, baseDm, topDm, ringOffsets, ringCoords } = input
	const cellSize = extent / GRID_DIM
	const counts = new Uint32Array(GRID_CELL_COUNT)

	for (let i = 0; i < count; i++) {
		const o = i * 4
		const cx0 = clamp(Math.floor(bounds[o]! / cellSize), 0, GRID_DIM - 1)
		const cy0 = clamp(Math.floor(bounds[o + 1]! / cellSize), 0, GRID_DIM - 1)
		const cx1 = clamp(Math.floor(bounds[o + 2]! / cellSize), 0, GRID_DIM - 1)
		const cy1 = clamp(Math.floor(bounds[o + 3]! / cellSize), 0, GRID_DIM - 1)

		for (let cy = cy0; cy <= cy1; cy++) {
			const row = cy * GRID_DIM

			for (let cx = cx0; cx <= cx1; cx++) {
				counts[row + cx] = counts[row + cx]! + 1
			}
		}
	}

	const gridOffsets = new Uint32Array(GRID_CELL_COUNT + 1)
	let total = 0

	for (let cell = 0; cell < GRID_CELL_COUNT; cell++) {
		gridOffsets[cell] = total
		total += counts[cell]!
	}

	gridOffsets[GRID_CELL_COUNT] = total
	const gridEntries = new Uint32Array(total)
	const cursor = new Uint32Array(gridOffsets.subarray(0, GRID_CELL_COUNT))

	for (let i = 0; i < count; i++) {
		const o = i * 4
		const cx0 = clamp(Math.floor(bounds[o]! / cellSize), 0, GRID_DIM - 1)
		const cy0 = clamp(Math.floor(bounds[o + 1]! / cellSize), 0, GRID_DIM - 1)
		const cx1 = clamp(Math.floor(bounds[o + 2]! / cellSize), 0, GRID_DIM - 1)
		const cy1 = clamp(Math.floor(bounds[o + 3]! / cellSize), 0, GRID_DIM - 1)

		for (let cy = cy0; cy <= cy1; cy++) {
			const row = cy * GRID_DIM

			for (let cx = cx0; cx <= cx1; cx++) {
				const cell = row + cx
				const slot = cursor[cell]!
				gridEntries[slot] = i
				cursor[cell] = slot + 1
			}
		}
	}

	return {
		extent,
		count,
		maxTopM,
		bounds,
		baseDm,
		topDm,
		ringOffsets,
		ringCoords,
		gridOffsets,
		gridEntries,
	}
}

/**
 * Converts vector-building Mercator occlusion prisms into a georeferenced tile index.
 */
export function buildTileOcclusionFromPrisms(
	z: number,
	x: number,
	y: number,
	extent: number,
	unitMeters: number,
	prisms: readonly BuildingOcclusionPrism[]
): BuildingTileOcclusionIndex {
	const count = prisms.length
	const scale = 2 ** z
	const originX = x / scale
	const originY = y / scale
	const toTile = scale * extent
	const bounds = new Int16Array(count * 4)
	const baseDm = new Uint16Array(count)
	const topDm = new Uint16Array(count)
	const ringOffsets = new Uint32Array(count + 1)
	let totalVerts = 0

	for (let i = 0; i < count; i++) {
		ringOffsets[i] = totalVerts
		totalVerts += prisms[i]!.ring.length >> 1
	}

	ringOffsets[count] = totalVerts
	const ringCoords = new Int16Array(totalVerts * 2)
	let maxTopM = 0
	let writeVert = 0

	for (let i = 0; i < count; i++) {
		const prism = prisms[i]!
		const o = i * 4
		bounds[o] = clamp(Math.round((prism.minX - originX) * toTile), -32_768, 32_767)
		bounds[o + 1] = clamp(Math.round((prism.minY - originY) * toTile), -32_768, 32_767)
		bounds[o + 2] = clamp(Math.round((prism.maxX - originX) * toTile), -32_768, 32_767)
		bounds[o + 3] = clamp(Math.round((prism.maxY - originY) * toTile), -32_768, 32_767)
		baseDm[i] = clamp(Math.round(prism.baseM * 10), 0, 65_535)
		topDm[i] = clamp(Math.round(prism.topM * 10), 0, 65_535)

		if (prism.topM > maxTopM) {
			maxTopM = prism.topM
		}

		const ring = prism.ring
		const verts = ring.length >> 1

		for (let v = 0; v < verts; v++) {
			ringCoords[writeVert * 2] = clamp(Math.round((ring[v * 2]! - originX) * toTile), -32_768, 32_767)
			ringCoords[writeVert * 2 + 1] = clamp(Math.round((ring[v * 2 + 1]! - originY) * toTile), -32_768, 32_767)

			writeVert++
		}
	}

	const decoded = buildDecodedTileOcclusion({
		extent,
		count,
		maxTopM,
		bounds,
		baseDm,
		topDm,
		ringOffsets,
		ringCoords,
	})

	return {
		...decoded,
		key: `${z}/${x}/${y}`,
		z,
		x,
		y,
		unitMeters,
	}
}

/**
 * Tests whether tile-local point `(px, py)` lies inside one closed polygon ring in `coords`.
 */
export function pointInTileRing(
	px: number,
	py: number,
	coords: Int16Array,
	startVert: number,
	vertCount: number
): boolean {
	if (vertCount < MIN_RING_VERTICES) return false

	let inside = false

	for (let i = 0, j = vertCount - 1; i < vertCount; j = i++) {
		const xi = coords[(startVert + i) * 2]!
		const yi = coords[(startVert + i) * 2 + 1]!
		const xj = coords[(startVert + j) * 2]!
		const yj = coords[(startVert + j) * 2 + 1]!

		if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
			inside = !inside
		}
	}

	return inside
}

function minDistSqPointToRingEdges(
	px: number,
	py: number,
	coords: Int16Array,
	startVert: number,
	vertCount: number
): number {
	if (vertCount < 2) return Infinity

	let best = Infinity

	for (let i = 0, j = vertCount - 1; i < vertCount; j = i++) {
		const ax = coords[(startVert + j) * 2]!
		const ay = coords[(startVert + j) * 2 + 1]!
		const bx = coords[(startVert + i) * 2]!
		const by = coords[(startVert + i) * 2 + 1]!
		const ex = bx - ax
		const ey = by - ay
		const lenSq = ex * ex + ey * ey
		const t = lenSq > GEOMETRY_EPSILON ? clamp(((px - ax) * ex + (py - ay) * ey) / lenSq, 0, 1) : 0
		const dx = px - (ax + t * ex)
		const dy = py - (ay + t * ey)
		const dSq = dx * dx + dy * dy

		if (dSq < best) {
			best = dSq
		}
	}

	return best
}

function segmentIntersectsTileRing(
	ax: number,
	ay: number,
	bx: number,
	by: number,
	coords: Int16Array,
	startVert: number,
	vertCount: number
): boolean {
	if (vertCount < MIN_RING_VERTICES) return false

	if (pointInTileRing(ax, ay, coords, startVert, vertCount)) return true

	if (pointInTileRing(bx, by, coords, startVert, vertCount)) return true

	const segMinX = ax < bx ? ax : bx
	const segMaxX = ax > bx ? ax : bx
	const segMinY = ay < by ? ay : by
	const segMaxY = ay > by ? ay : by
	const sdx = bx - ax
	const sdy = by - ay

	for (let i = 0, j = vertCount - 1; i < vertCount; j = i++) {
		const x0 = coords[(startVert + j) * 2]!
		const y0 = coords[(startVert + j) * 2 + 1]!
		const x1 = coords[(startVert + i) * 2]!
		const y1 = coords[(startVert + i) * 2 + 1]!

		if (
			(x0 > x1 ? x0 : x1) < segMinX ||
			(x0 < x1 ? x0 : x1) > segMaxX ||
			(y0 > y1 ? y0 : y1) < segMinY ||
			(y0 < y1 ? y0 : y1) > segMaxY
		) {
			continue
		}

		const edx = x1 - x0
		const edy = y1 - y0
		const denom = sdx * edy - sdy * edx

		if (Math.abs(denom) <= GEOMETRY_EPSILON) continue

		const rx = x0 - ax
		const ry = y0 - ay
		const t = (rx * edy - ry * edx) / denom

		if (t < 0 || t > 1) continue

		const u = (rx * sdy - ry * sdx) / denom

		if (u >= 0 && u <= 1) return true
	}

	return false
}

const GROUND_ANCHOR: ResolvedRoofAnchor = {
	roofM: 0,
	ownTileKey: null,
	ownBuildingIndex: -1,
}

/**
 * Resolves the accordion-scaled roof elevation in meters for the building containing `(mx, my)`,
 * optionally snapping storefront nodes within `wallSnapMeters` of an exterior wall.
 */
export function resolvePointBuildingRoofM(
	mx: number,
	my: number,
	activeTiles: readonly BuildingTileOcclusionIndex[],
	pitchExpand: number,
	heightScale: number,
	wallSnapMeters: number
): ResolvedRoofAnchor {
	// Prefer highest-zoom tile covering `(mx, my)` so `z14` footprints win over coarse skyline tiers.
	let bestTile: BuildingTileOcclusionIndex | null = null

	for (const tile of activeTiles) {
		if (!tile.count) continue
		const scale = 2 ** tile.z
		const tx = mx * scale - tile.x
		const ty = my * scale - tile.y

		if (tx < 0 || tx > 1 || ty < 0 || ty > 1) continue

		if (!bestTile || tile.z > bestTile.z) {
			bestTile = tile
		}
	}

	if (!bestTile) return GROUND_ANCHOR

	const scale = 2 ** bestTile.z
	const px = (mx * scale - bestTile.x) * bestTile.extent
	const py = (my * scale - bestTile.y) * bestTile.extent
	const cellSize = bestTile.extent / GRID_DIM
	const cx = clamp(Math.floor(px / cellSize), 0, GRID_DIM - 1)
	const cy = clamp(Math.floor(py / cellSize), 0, GRID_DIM - 1)
	const cell = cy * GRID_DIM + cx
	const cellStart = bestTile.gridOffsets[cell]!
	const cellEnd = bestTile.gridOffsets[cell + 1]!

	let containedTopDm = -1
	let containedIdx = -1

	for (let entry = cellStart; entry < cellEnd; entry++) {
		const idx = bestTile.gridEntries[entry]!
		const o = idx * 4

		if (
			px < bestTile.bounds[o]! ||
			px > bestTile.bounds[o + 2]! ||
			py < bestTile.bounds[o + 1]! ||
			py > bestTile.bounds[o + 3]!
		) {
			continue
		}

		const top = bestTile.topDm[idx]!

		if (top <= containedTopDm) continue

		const startVert = bestTile.ringOffsets[idx]!
		const vertCount = bestTile.ringOffsets[idx + 1]! - startVert

		if (pointInTileRing(px, py, bestTile.ringCoords, startVert, vertCount)) {
			containedTopDm = top
			containedIdx = idx
		}
	}

	if (containedIdx >= 0) {
		return {
			roofM: compactAccordionAltitude(containedTopDm * 0.1, pitchExpand, heightScale),
			ownTileKey: bestTile.key,
			ownBuildingIndex: containedIdx,
		}
	}

	if (wallSnapMeters <= 0 || bestTile.unitMeters <= 0) return GROUND_ANCHOR

	const snapUnits = wallSnapMeters / bestTile.unitMeters
	const snapSq = snapUnits * snapUnits
	const cx0 = clamp(Math.floor((px - snapUnits) / cellSize), 0, GRID_DIM - 1)
	const cy0 = clamp(Math.floor((py - snapUnits) / cellSize), 0, GRID_DIM - 1)
	const cx1 = clamp(Math.floor((px + snapUnits) / cellSize), 0, GRID_DIM - 1)
	const cy1 = clamp(Math.floor((py + snapUnits) / cellSize), 0, GRID_DIM - 1)

	let snapDistSq = snapSq
	let snapTopDm = -1
	let snapIdx = -1

	for (let gy = cy0; gy <= cy1; gy++) {
		const row = gy * GRID_DIM

		for (let gx = cx0; gx <= cx1; gx++) {
			const gCell = row + gx
			const start = bestTile.gridOffsets[gCell]!
			const end = bestTile.gridOffsets[gCell + 1]!

			for (let entry = start; entry < end; entry++) {
				const idx = bestTile.gridEntries[entry]!
				const o = idx * 4

				if (
					px < bestTile.bounds[o]! - snapUnits ||
					px > bestTile.bounds[o + 2]! + snapUnits ||
					py < bestTile.bounds[o + 1]! - snapUnits ||
					py > bestTile.bounds[o + 3]! + snapUnits
				) {
					continue
				}

				const startVert = bestTile.ringOffsets[idx]!
				const vertCount = bestTile.ringOffsets[idx + 1]! - startVert
				const dSq = minDistSqPointToRingEdges(px, py, bestTile.ringCoords, startVert, vertCount)

				if (dSq <= snapSq) {
					const top = bestTile.topDm[idx]!

					if (dSq < snapDistSq - 0.5 || (Math.abs(dSq - snapDistSq) <= 0.5 && top > snapTopDm)) {
						snapDistSq = dSq
						snapTopDm = top
						snapIdx = idx
					}
				}
			}
		}
	}

	if (snapIdx >= 0) {
		return {
			roofM: compactAccordionAltitude(snapTopDm * 0.1, pitchExpand, heightScale),
			ownTileKey: bestTile.key,
			ownBuildingIndex: snapIdx,
		}
	}

	return GROUND_ANCHOR
}

/**
 * Reusable scratch stamps avoiding per-ray heap allocations across hundreds of POI visibility tests.
 */
export interface OcclusionRayScratch {
	readonly tileStamps: Map<string, Uint32Array>
	stamp: number
}

/**
 * Creates a reusable scratch state for batch line-of-sight occlusion tests.
 */
export function createOcclusionRayScratch(): OcclusionRayScratch {
	return {
		tileStamps: new Map(),
		stamp: 0,
	}
}

function getTileStampBuffer(scratch: OcclusionRayScratch, tile: BuildingTileOcclusionIndex): Uint32Array {
	let buf = scratch.tileStamps.get(tile.key)

	if (!buf || buf.length < tile.count) {
		buf = new Uint32Array(tile.count)
		scratch.tileStamps.set(tile.key, buf)
	}

	return buf
}

interface RayBoxClipInput {
	readonly ox: number
	readonly oy: number
	readonly dx: number
	readonly dy: number
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
	readonly tMin: number
	readonly tMax: number
}

function clipRayToBox2D(input: RayBoxClipInput): readonly [number, number] | null {
	const { ox, oy, dx, dy, minX, minY, maxX, maxY } = input
	let t0 = input.tMin
	let t1 = input.tMax

	if (Math.abs(dx) <= RAY_AXIS_EPSILON) {
		if (ox < minX || ox > maxX) return null
	} else {
		const inv = 1 / dx
		let a = (minX - ox) * inv
		let b = (maxX - ox) * inv

		if (a > b) {
			const tmp = a
			a = b
			b = tmp
		}

		if (a > t0) {
			t0 = a
		}

		if (b < t1) {
			t1 = b
		}

		if (t0 > t1) return null
	}

	if (Math.abs(dy) <= RAY_AXIS_EPSILON) {
		if (oy < minY || oy > maxY) return null
	} else {
		const inv = 1 / dy
		let a = (minY - oy) * inv
		let b = (maxY - oy) * inv

		if (a > b) {
			const tmp = a
			a = b
			b = tmp
		}

		if (a > t0) {
			t0 = a
		}

		if (b < t1) {
			t1 = b
		}

		if (t0 > t1) return null
	}

	return [t0, t1]
}

/**
 * Tests whether the 3D camera sightline to `(mx, my, anchorZ)` is blocked by any extruded building.
 */
export function isPointOccludedByBuildings(params: {
	readonly mx: number
	readonly my: number
	readonly anchorZ: number
	readonly camX: number
	readonly camY: number
	readonly camAltM: number
	readonly activeTiles: readonly BuildingTileOcclusionIndex[]
	readonly sceneMaxTopM: number
	readonly pitchExpand: number
	readonly heightScale: number
	readonly ownTileKey: string | null
	readonly ownBuildingIndex: number
	readonly scratch: OcclusionRayScratch
}): boolean {
	const {
		mx,
		my,
		anchorZ,
		camX,
		camY,
		camAltM,
		activeTiles,
		sceneMaxTopM,
		pitchExpand,
		heightScale,
		ownTileKey,
		ownBuildingIndex,
		scratch,
	} = params

	if (!activeTiles.length || sceneMaxTopM <= 0) return false

	const dz = camAltM - anchorZ

	if (dz > 0 && anchorZ >= sceneMaxTopM) return false

	const sMax = dz > 0 ? Math.min(1, (sceneMaxTopM - anchorZ) / dz) : 1

	if (sMax <= RAY_START_EPSILON) return false

	// Wrap horizontal ray delta across the antimeridian to `[-0.5, 0.5]`.
	let dx = camX - mx

	if (dx > ANTIMERIDIAN_HALF_WORLD) {
		dx -= 1
	} else if (dx < -ANTIMERIDIAN_HALF_WORLD) {
		dx += 1
	}

	const dy = camY - my

	scratch.stamp = (scratch.stamp + 1) >>> 0

	if (scratch.stamp === 0) {
		for (const buf of scratch.tileStamps.values()) {
			buf.fill(0)
		}

		scratch.stamp = 1
	}

	const stamp = scratch.stamp

	for (const tile of activeTiles) {
		if (!tile.count) continue

		const tileMaxScaled = compactAccordionAltitude(tile.maxTopM, pitchExpand, heightScale)

		if (dz > 0 && tileMaxScaled <= anchorZ + OCCLUDER_HEIGHT_EPSILON_M) continue

		const scale = 2 ** tile.z
		const tileSpan = 1 / scale
		const margin = tileSpan * TILE_CLIP_MARGIN
		const originX = tile.x * tileSpan
		const originY = tile.y * tileSpan

		const clipped = clipRayToBox2D({
			ox: mx,
			oy: my,
			dx,
			dy,
			minX: originX - margin,
			minY: originY - margin,
			maxX: originX + tileSpan + margin,
			maxY: originY + tileSpan + margin,
			tMin: RAY_START_EPSILON,
			tMax: sMax,
		})

		if (!clipped) continue

		const [sTile0, sTile1] = clipped

		// Skip tiles whose entire clipped ray span already passes above the tile's tallest roof.
		if (dz > 0 && anchorZ + sTile0 * dz >= tileMaxScaled) continue

		const toTile = scale * tile.extent
		const startTx = (mx - originX) * toTile
		const startTy = (my - originY) * toTile
		const dtx = dx * toTile
		const dty = dy * toTile

		const cellSize = tile.extent / GRID_DIM
		const gx0 = (startTx + sTile0 * dtx) / cellSize
		const gy0 = (startTy + sTile0 * dty) / cellSize
		const gx1 = (startTx + sTile1 * dtx) / cellSize
		const gy1 = (startTy + sTile1 * dty) / cellSize

		let cx = clamp(Math.floor(gx0), 0, GRID_DIM - 1)
		let cy = clamp(Math.floor(gy0), 0, GRID_DIM - 1)
		const endCx = clamp(Math.floor(gx1), 0, GRID_DIM - 1)
		const endCy = clamp(Math.floor(gy1), 0, GRID_DIM - 1)

		const stepX = gx1 > gx0 ? 1 : gx1 < gx0 ? -1 : 0
		const stepY = gy1 > gy0 ? 1 : gy1 < gy0 ? -1 : 0
		const gdx = Math.abs(gx1 - gx0)
		const gdy = Math.abs(gy1 - gy0)
		const tDeltaX = gdx > GEOMETRY_EPSILON ? 1 / gdx : Infinity
		const tDeltaY = gdy > GEOMETRY_EPSILON ? 1 / gdy : Infinity

		let tMaxX =
			stepX > 0 ? (Math.floor(gx0) + 1 - gx0) * tDeltaX : stepX < 0 ? (gx0 - Math.floor(gx0)) * tDeltaX : Infinity

		let tMaxY =
			stepY > 0 ? (Math.floor(gy0) + 1 - gy0) * tDeltaY : stepY < 0 ? (gy0 - Math.floor(gy0)) * tDeltaY : Infinity

		const tileStamp = getTileStampBuffer(scratch, tile)
		const isOwnTile = tile.key === ownTileKey

		for (let step = 0; step < MAX_DDA_STEPS; step++) {
			const cell = cy * GRID_DIM + cx
			const cellStart = tile.gridOffsets[cell]!
			const cellEnd = tile.gridOffsets[cell + 1]!

			for (let entry = cellStart; entry < cellEnd; entry++) {
				const idx = tile.gridEntries[entry]!

				if (tileStamp[idx] === stamp) continue
				tileStamp[idx] = stamp

				if (isOwnTile && idx === ownBuildingIndex) continue

				const topM = compactAccordionAltitude(tile.topDm[idx]! * 0.1, pitchExpand, heightScale)

				if (dz > 0 && topM <= anchorZ + OCCLUDER_HEIGHT_EPSILON_M) continue

				const baseM = compactAccordionAltitude(tile.baseDm[idx]! * 0.1, pitchExpand, heightScale)

				let sZ0: number
				let sZ1: number

				if (dz > VERTICAL_RAY_EPSILON_M) {
					sZ0 = Math.max(sTile0, (baseM - anchorZ) / dz)
					sZ1 = Math.min(sTile1, (topM - anchorZ) / dz)
				} else if (dz < -VERTICAL_RAY_EPSILON_M) {
					sZ0 = Math.max(sTile0, (topM - anchorZ) / dz)
					sZ1 = Math.min(sTile1, (baseM - anchorZ) / dz)
				} else {
					if (anchorZ < baseM || anchorZ > topM) continue
					sZ0 = sTile0
					sZ1 = sTile1
				}

				if (sZ0 >= sZ1) continue

				const ax = startTx + sZ0 * dtx
				const ay = startTy + sZ0 * dty
				const bx = startTx + sZ1 * dtx
				const by = startTy + sZ1 * dty

				const o = idx * 4
				const minX = tile.bounds[o]!
				const minY = tile.bounds[o + 1]!
				const maxX = tile.bounds[o + 2]!
				const maxY = tile.bounds[o + 3]!

				if (
					(ax > bx ? ax : bx) < minX ||
					(ax < bx ? ax : bx) > maxX ||
					(ay > by ? ay : by) < minY ||
					(ay < by ? ay : by) > maxY
				) {
					continue
				}

				const startVert = tile.ringOffsets[idx]!
				const vertCount = tile.ringOffsets[idx + 1]! - startVert

				if (segmentIntersectsTileRing(ax, ay, bx, by, tile.ringCoords, startVert, vertCount)) {
					return true
				}
			}

			if (cx === endCx && cy === endCy) break

			if (tMaxX < tMaxY) {
				cx += stepX
				tMaxX += tDeltaX
			} else {
				cy += stepY
				tMaxY += tDeltaY
			}

			if (cx < 0 || cx >= GRID_DIM || cy < 0 || cy >= GRID_DIM) break
		}
	}

	return false
}
