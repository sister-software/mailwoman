// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Dependency-free 2D polygon ear-clipping triangulator, tile-boundary clipper,
 *   and building color resolution for extruded WebGL2 vector building meshes.
 */

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"

import { mercatorWorld } from "../mercator-world.ts"
import { hexRGB } from "../meshes.ts"
import {
	appendPackedRoofVertex,
	appendPackedTriangle,
	appendPackedWallQuad,
	type PackedBuildingMesh,
} from "./packed-mesh.ts"

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
export const BUILDING_TILE_EXTENT = 8192

const MIN_WALL_SEGMENT_UNITS = 1e-4
const CONVEX_FAN_MAX_VERTICES = 16

/**
 * Tolerance in tile units for recognizing an artificial edge introduced by clipping
 * a building against `[0, BUILDING_TILE_EXTENT]`.
 *
 * Walls along clipped tile edges are omitted so neighboring tiles join edge-to-edge
 * without internal divider walls or buffer-overlap z-fighting.
 */
const TILE_EDGE_EPSILON = 0.25

const BASE_BUILDING_RGB = hexRGB(GuideMapPalette.building)
const DISTRICT_BUILDING_RGBS = GuideMapPalette.buildingDistricts.map(hexRGB)
const COMMERCIAL_BUILDING_RGBS = GuideMapPalette.buildingCommercial.map(hexRGB)
const TAGGED_COLOR_MIX = 0.5
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i
const COORD_EPSILON = 1e-9
const COLLINEAR_EPSILON = 1e-10
const MIN_RING_VERTICES = 3
const MIN_SIMPLIFY_VERTICES = 4

type LinearRGB = readonly [number, number, number]

type Point2 = readonly [number, number]

function mixTowardBase(hex: string): LinearRGB {
	const rgb = hexRGB(hex)

	return [
		BASE_BUILDING_RGB[0] + (rgb[0] - BASE_BUILDING_RGB[0]) * TAGGED_COLOR_MIX,
		BASE_BUILDING_RGB[1] + (rgb[1] - BASE_BUILDING_RGB[1]) * TAGGED_COLOR_MIX,
		BASE_BUILDING_RGB[2] + (rgb[2] - BASE_BUILDING_RGB[2]) * TAGGED_COLOR_MIX,
	]
}

/**
 * Resolves wall and roof linear RGB colors from a vector-tile building feature's properties.
 *
 * Matches the precedence in `@mailwoman/cartographer/base/buildings`: tagged `facade_color`,
 * tagged `roof_color`, graph-colored `commercial_tint`, cell `district`, and the base tint.
 */
export function resolveBuildingColors(properties: Record<string, unknown>): {
	readonly wall: LinearRGB
	readonly roof: LinearRGB
} {
	const facadeRaw = typeof properties["facade_color"] === "string" ? properties["facade_color"].trim() : ""
	const roofRaw = typeof properties["roof_color"] === "string" ? properties["roof_color"].trim() : ""
	const facadeColor = HEX_COLOR_RE.test(facadeRaw) ? mixTowardBase(facadeRaw) : null
	const roofColor = HEX_COLOR_RE.test(roofRaw) ? mixTowardBase(roofRaw) : null

	let fallback = BASE_BUILDING_RGB
	const commercial = Number(properties["commercial_tint"])

	if (Number.isInteger(commercial) && commercial >= 0 && commercial < COMMERCIAL_BUILDING_RGBS.length) {
		fallback = COMMERCIAL_BUILDING_RGBS[commercial]!
	} else {
		const district = Number(properties["district"])

		if (Number.isInteger(district) && district >= 0 && district < DISTRICT_BUILDING_RGBS.length) {
			fallback = DISTRICT_BUILDING_RGBS[district]!
		}
	}

	const wall = facadeColor ?? roofColor ?? fallback
	const roof = roofColor ?? facadeColor ?? fallback

	return { wall, roof }
}

function signedArea2(coords: readonly number[], ring: readonly number[]): number {
	let sum = 0

	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const ax = coords[ring[j]! * 2]!
		const ay = coords[ring[j]! * 2 + 1]!
		const bx = coords[ring[i]! * 2]!
		const by = coords[ring[i]! * 2 + 1]!
		sum += (bx - ax) * (by + ay)
	}

	return sum
}

function signedArea2Points(points: readonly Point2[]): number {
	let sum = 0

	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [ax, ay] = points[j]!
		const [bx, by] = points[i]!
		sum += (bx - ax) * (by + ay)
	}

	return sum
}

function clipPolygonHalfPlane(
	points: readonly Point2[],
	inside: (p: Point2) => boolean,
	intersect: (a: Point2, b: Point2) => Point2
): Point2[] {
	if (!points.length) return []

	const output: Point2[] = []
	let prev = points.at(-1)!
	let prevInside = inside(prev)

	for (const curr of points) {
		const currInside = inside(curr)

		if (currInside) {
			if (!prevInside) {
				output.push(intersect(prev, curr))
			}

			output.push(curr)
		} else if (prevInside) {
			output.push(intersect(prev, curr))
		}

		prev = curr
		prevInside = currInside
	}

	return output
}

interface TileClipBounds {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
}

const DEFAULT_TILE_CLIP_BOUNDS: TileClipBounds = {
	minX: 0,
	minY: 0,
	maxX: BUILDING_TILE_EXTENT,
	maxY: BUILDING_TILE_EXTENT,
}

function clipRingToBounds(points: readonly Point2[], bounds: TileClipBounds): Point2[] {
	let minX = Infinity
	let minY = Infinity
	let maxX = -Infinity
	let maxY = -Infinity

	for (const [x, y] of points) {
		minX = Math.min(minX, x)
		minY = Math.min(minY, y)
		maxX = Math.max(maxX, x)
		maxY = Math.max(maxY, y)
	}

	if (maxX <= bounds.minX || minX >= bounds.maxX || maxY <= bounds.minY || minY >= bounds.maxY) {
		return []
	}

	if (minX >= bounds.minX && maxX <= bounds.maxX && minY >= bounds.minY && maxY <= bounds.maxY) {
		return [...points]
	}

	let clipped = clipPolygonHalfPlane(
		points,
		(p) => p[0] >= bounds.minX,
		(a, b) => {
			const t = (bounds.minX - a[0]) / (b[0] - a[0])

			return [bounds.minX, a[1] + t * (b[1] - a[1])]
		}
	)

	clipped = clipPolygonHalfPlane(
		clipped,
		(p) => p[0] <= bounds.maxX,
		(a, b) => {
			const t = (bounds.maxX - a[0]) / (b[0] - a[0])

			return [bounds.maxX, a[1] + t * (b[1] - a[1])]
		}
	)

	clipped = clipPolygonHalfPlane(
		clipped,
		(p) => p[1] >= bounds.minY,
		(a, b) => {
			const t = (bounds.minY - a[1]) / (b[1] - a[1])

			return [a[0] + t * (b[0] - a[0]), bounds.minY]
		}
	)

	clipped = clipPolygonHalfPlane(
		clipped,
		(p) => p[1] <= bounds.maxY,
		(a, b) => {
			const t = (bounds.maxY - a[1]) / (b[1] - a[1])

			return [a[0] + t * (b[0] - a[0]), bounds.maxY]
		}
	)

	return clipped
}

function isTileClipBoundaryEdge(x0: number, y0: number, x1: number, y1: number, bounds: TileClipBounds): boolean {
	return (
		(Math.abs(x0 - bounds.minX) <= TILE_EDGE_EPSILON && Math.abs(x1 - bounds.minX) <= TILE_EDGE_EPSILON) ||
		(Math.abs(x0 - bounds.maxX) <= TILE_EDGE_EPSILON && Math.abs(x1 - bounds.maxX) <= TILE_EDGE_EPSILON) ||
		(Math.abs(y0 - bounds.minY) <= TILE_EDGE_EPSILON && Math.abs(y1 - bounds.minY) <= TILE_EDGE_EPSILON) ||
		(Math.abs(y0 - bounds.maxY) <= TILE_EDGE_EPSILON && Math.abs(y1 - bounds.maxY) <= TILE_EDGE_EPSILON)
	)
}

function cross2(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
	return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

function pointInTriangle(
	px: number,
	py: number,
	ax: number,
	ay: number,
	bx: number,
	by: number,
	cx: number,
	cy: number
): boolean {
	const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
	const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
	const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)

	return (c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0)
}

function cleanRing(coords: readonly number[], start: number, end: number, wantCCW: boolean): number[] {
	const ring: number[] = []

	for (let v = start; v < end; v++) {
		const x = coords[v * 2]!
		const y = coords[v * 2 + 1]!

		if (ring.length) {
			const prev = ring.at(-1)!

			if (Math.abs(coords[prev * 2]! - x) < COORD_EPSILON && Math.abs(coords[prev * 2 + 1]! - y) < COORD_EPSILON) {
				continue
			}
		}

		ring.push(v)
	}

	while (ring.length > 1) {
		const first = ring[0]!
		const last = ring.at(-1)!

		if (
			Math.abs(coords[first * 2]! - coords[last * 2]!) < COORD_EPSILON &&
			Math.abs(coords[first * 2 + 1]! - coords[last * 2 + 1]!) < COORD_EPSILON
		) {
			ring.pop()
		} else {
			break
		}
	}

	if (ring.length < MIN_RING_VERTICES) return []

	// In standard math XY, negative shoelace `(bx - ax) * (by + ay)` means CCW.
	const isCCW = signedArea2(coords, ring) < 0

	if (isCCW !== wantCCW) {
		ring.reverse()
	}

	return ring
}

/**
 * Bridges a single CW hole into a CCW outer polygon ring from the hole's rightmost
 * vertex to a mutually visible vertex on the outer ring.
 */
function bridgeHole(coords: readonly number[], outer: number[], hole: number[]): number[] {
	let holeRightIdx = 0
	let maxHoleX = -Infinity

	for (let i = 0; i < hole.length; i++) {
		const x = coords[hole[i]! * 2]!

		if (x > maxHoleX) {
			maxHoleX = x
			holeRightIdx = i
		}
	}

	const hv = hole[holeRightIdx]!
	const hx = coords[hv * 2]!
	const hy = coords[hv * 2 + 1]!

	// Cast a horizontal ray +x from (hx, hy) to find the nearest outer edge intersection.
	let bestRayX = Infinity
	let bestOuterIdx = 0

	for (let i = 0; i < outer.length; i++) {
		const v0 = outer[i]!
		const v1 = outer[(i + 1) % outer.length]!
		const x0 = coords[v0 * 2]!
		const y0 = coords[v0 * 2 + 1]!
		const x1 = coords[v1 * 2]!
		const y1 = coords[v1 * 2 + 1]!

		if (y0 > hy === y1 > hy) continue

		const ix = x0 + ((hy - y0) * (x1 - x0)) / (y1 - y0)

		if (ix >= hx && ix < bestRayX) {
			bestRayX = ix
			bestOuterIdx = x0 >= x1 ? i : (i + 1) % outer.length
		}
	}

	// Verify no reflex outer vertex lies strictly inside the triangle (holeRight, rayHit, candidate).
	const candV = outer[bestOuterIdx]!
	const cx = coords[candV * 2]!
	const cy = coords[candV * 2 + 1]!
	let bestDist2 = (cx - hx) * (cx - hx) + (cy - hy) * (cy - hy)

	for (let i = 0; i < outer.length; i++) {
		const v = outer[i]!

		if (v === candV) continue
		const px = coords[v * 2]!
		const py = coords[v * 2 + 1]!

		if (px < hx || px > Math.max(bestRayX, cx)) continue

		if (pointInTriangle(px, py, hx, hy, bestRayX, hy, cx, cy)) {
			const d2 = (px - hx) * (px - hx) + (py - hy) * (py - hy)

			if (d2 < bestDist2) {
				bestDist2 = d2
				bestOuterIdx = i
			}
		}
	}

	const orderedHole: number[] = []

	for (let i = 0; i < hole.length; i++) {
		orderedHole.push(hole[(holeRightIdx + i) % hole.length]!)
	}

	return [
		...outer.slice(0, bestOuterIdx + 1),
		...orderedHole,
		hv,
		outer[bestOuterIdx]!,
		...outer.slice(bestOuterIdx + 1),
	]
}

/**
 * Triangulates a simple 2D polygon with optional interior holes into triangle index triples.
 *
 * `coords` stores interleaved `[x0, y0, x1, y1, ...]` coordinates.
 * `holeStarts` lists the starting vertex index of each interior hole ring inside `coords`.
 */
function triangulatePolygon(coords: readonly number[], holeStarts: readonly number[] = []): number[] {
	const totalVerts = Math.floor(coords.length / 2)

	if (totalVerts < MIN_RING_VERTICES) return []

	// Fast path for hole-free triangles and small convex footprints (majority of urban buildings).
	if (!holeStarts.length && totalVerts <= CONVEX_FAN_MAX_VERTICES) {
		let convex = true

		for (let i = 0; i < totalVerts; i++) {
			const prev = (i + totalVerts - 1) % totalVerts
			const next = (i + 1) % totalVerts

			if (
				cross2(
					coords[prev * 2]!,
					coords[prev * 2 + 1]!,
					coords[i * 2]!,
					coords[i * 2 + 1]!,
					coords[next * 2]!,
					coords[next * 2 + 1]!
				) <= COLLINEAR_EPSILON
			) {
				convex = false

				break
			}
		}

		if (convex) {
			const fan: number[] = []

			for (let i = 1; i < totalVerts - 1; i++) {
				fan.push(0, i, i + 1)
			}

			return fan
		}
	}

	const outerEnd = holeStarts.length ? holeStarts[0]! : totalVerts
	let poly = cleanRing(coords, 0, outerEnd, true)

	if (poly.length < MIN_RING_VERTICES) return []

	if (holeStarts.length) {
		const holes: Array<{ ring: number[]; maxX: number }> = []

		for (let h = 0; h < holeStarts.length; h++) {
			const start = holeStarts[h]!
			const end = h + 1 < holeStarts.length ? holeStarts[h + 1]! : totalVerts
			const ring = cleanRing(coords, start, end, false)

			if (!ring.length) continue
			let maxX = -Infinity

			for (const v of ring) {
				maxX = Math.max(maxX, coords[v * 2]!)
			}

			holes.push({ ring, maxX })
		}

		// Bridge holes from rightmost to leftmost so earlier bridges stay clear of remaining holes.
		holes.sort((a, b) => b.maxX - a.maxX)

		for (const { ring } of holes) {
			poly = bridgeHole(coords, poly, ring)
		}
	}

	const triangles: number[] = []
	let guard = poly.length * poly.length + 16

	while (poly.length > MIN_RING_VERTICES && guard-- > 0) {
		let clipped = false

		for (let i = 0; i < poly.length; i++) {
			const prev = poly[(i + poly.length - 1) % poly.length]!
			const curr = poly[i]!
			const next = poly[(i + 1) % poly.length]!
			const ax = coords[prev * 2]!
			const ay = coords[prev * 2 + 1]!
			const bx = coords[curr * 2]!
			const by = coords[curr * 2 + 1]!
			const cx = coords[next * 2]!
			const cy = coords[next * 2 + 1]!

			if (cross2(ax, ay, bx, by, cx, cy) <= COLLINEAR_EPSILON) continue

			const triMinX = Math.min(ax, bx, cx)
			const triMaxX = Math.max(ax, bx, cx)
			const triMinY = Math.min(ay, by, cy)
			const triMaxY = Math.max(ay, by, cy)

			let containsOther = false

			for (const v of poly) {
				if (v === prev || v === curr || v === next) continue
				const px = coords[v * 2]!
				const py = coords[v * 2 + 1]!

				if (px < triMinX || px > triMaxX || py < triMinY || py > triMaxY) continue

				if (
					(Math.abs(px - ax) < COORD_EPSILON && Math.abs(py - ay) < COORD_EPSILON) ||
					(Math.abs(px - bx) < COORD_EPSILON && Math.abs(py - by) < COORD_EPSILON) ||
					(Math.abs(px - cx) < COORD_EPSILON && Math.abs(py - cy) < COORD_EPSILON)
				) {
					continue
				}

				if (pointInTriangle(px, py, ax, ay, bx, by, cx, cy)) {
					containsOther = true

					break
				}
			}

			if (containsOther) continue

			triangles.push(prev, curr, next)
			poly.splice(i, 1)
			clipped = true

			break
		}

		if (!clipped) {
			// Fall back on degenerate/self-intersecting footprints by dropping the smallest-area ear.
			const prev = poly[0]!
			const curr = poly[1]!
			const next = poly[2]!
			triangles.push(prev, curr, next)
			poly.splice(1, 1)
		}
	}

	if (poly.length === MIN_RING_VERTICES) {
		triangles.push(poly[0]!, poly[1]!, poly[2]!)
	}

	return triangles
}

function pointSegmentDistSq(p: Point2, a: Point2, b: Point2): number {
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const lenSq = dx * dx + dy * dy

	if (lenSq <= COORD_EPSILON) {
		return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2
	}

	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq))
	const px = a[0] + t * dx
	const py = a[1] + t * dy

	return (p[0] - px) ** 2 + (p[1] - py) ** 2
}

/**
 * Simplifies a closed 2D ring in tile units using iterative Douglas-Peucker
 * while preserving at least 3 vertices.
 */
function simplifyClosedRing(points: readonly Point2[], toleranceUnits: number): Point2[] {
	const n = points.length

	if (n <= MIN_SIMPLIFY_VERTICES || toleranceUnits <= 0) return [...points]

	const tolSq = toleranceUnits * toleranceUnits
	const keep = new Uint8Array(n)
	keep[0] = 1
	const half = Math.floor(n / 2)
	keep[half] = 1

	const stack: number[] = [0, half, half, n]

	while (stack.length >= 2) {
		const end = stack.pop()!
		const start = stack.pop()!

		if (end - start <= 1) continue

		const a = points[start]!
		const b = points[end % n]!
		let maxDistSq = -1
		let maxIdx = -1

		for (let i = start + 1; i < end; i++) {
			const dSq = pointSegmentDistSq(points[i]!, a, b)

			if (dSq > maxDistSq) {
				maxDistSq = dSq
				maxIdx = i
			}
		}

		if (maxIdx >= 0 && maxDistSq > tolSq) {
			keep[maxIdx] = 1
			stack.push(start, maxIdx, maxIdx, end)
		}
	}

	const out: Point2[] = []

	for (let i = 0; i < n; i++) {
		if (keep[i]) {
			out.push(points[i]!)
		}
	}

	return out.length >= MIN_RING_VERTICES ? out : [...points]
}

/**
 * Geometry parameters for extruding one building polygon into interleaved vertex and index arrays.
 */
interface ExtrudedPolygonInput {
	readonly rings: ReadonlyArray<ReadonlyArray<readonly number[]>>
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly baseM: number
	readonly topM: number
	readonly wallRGB: readonly [number, number, number]
	readonly roofRGB: readonly [number, number, number]
	readonly clipBounds?: TileClipBounds
	readonly groupID?: number
	/**
	 * Optional Douglas-Peucker simplification tolerance in tile units for mid-zoom simplification.
	 */
	readonly simplifyUnits?: number
	/**
	 * When true, omits interior courtyard hole rings (used below street zoom where holes are sub-pixel).
	 */
	readonly skipHoles?: boolean
}

/**
 * Appends extruded wall quads and ear-clipped roof triangles for one polygon (including courtyard holes).
 *
 * Clips polygons to `clipBounds` (defaulting to `[0, BUILDING_TILE_EXTENT]`) and omits artificial
 * walls along clipped borders so tile-buffer overlaps never z-fight across neighboring vector tiles.
 * Every wall and roof triangle is wound outward counter-clockwise in screen space for back-face culling.
 */
export function appendExtrudedPolygon(mesh: PackedBuildingMesh, input: ExtrudedPolygonInput): void {
	const {
		rings,
		tx,
		ty,
		scale,
		baseM,
		topM,
		wallRGB,
		roofRGB,
		clipBounds = DEFAULT_TILE_CLIP_BOUNDS,
		groupID = 0,
		simplifyUnits = 0,
		skipHoles = false,
	} = input

	const coords: number[] = []
	const holeStarts: number[] = []
	const ringStarts: number[] = []
	const ringLengths: number[] = []

	const ringCount = skipHoles ? Math.min(1, rings.length) : rings.length

	for (let r = 0; r < ringCount; r++) {
		const ring = rings[r]!

		if (ring.length < MIN_RING_VERTICES) continue
		const last = ring.at(-1)!
		const first = ring[0]!

		const count =
			ring.length > MIN_RING_VERTICES && last[0] === first[0] && last[1] === first[1] ? ring.length - 1 : ring.length

		const rawPoints: Point2[] = []

		for (let i = 0; i < count; i++) {
			const pt = ring[i]!
			const [mx, my] = mercatorWorld(pt[0]!, pt[1]!)
			rawPoints.push([(mx * scale - tx) * BUILDING_TILE_EXTENT, (my * scale - ty) * BUILDING_TILE_EXTENT])
		}

		const simplified = simplifyUnits > 0 ? simplifyClosedRing(rawPoints, simplifyUnits) : rawPoints
		const clipped = clipRingToBounds(simplified, clipBounds)

		if (clipped.length < MIN_RING_VERTICES) {
			if (r === 0) return

			continue
		}

		// Normalize ring winding before wall extrusion: outer rings tile-XY CCW
		// (`signedArea2 < 0`), courtyard hole rings tile-XY CW (`signedArea2 > 0`),
		// so outward normals and back-face culling match.
		const wantTileCCW = r === 0
		const isTileCCW = signedArea2Points(clipped) < 0

		if (isTileCCW !== wantTileCCW) {
			clipped.reverse()
		}

		const startVert = coords.length / 2

		if (r > 0) {
			holeStarts.push(startVert)
		}

		ringStarts.push(startVert)

		for (const [cx, cy] of clipped) {
			coords.push(cx, cy)
		}

		ringLengths.push(clipped.length)
	}

	if (!ringLengths.length || ringLengths[0]! < MIN_RING_VERTICES) return

	for (let r = 0; r < ringStarts.length; r++) {
		const start = ringStarts[r]!
		const len = ringLengths[r]!

		for (let i = 0; i < len; i++) {
			const j = (i + 1) % len
			const x0 = coords[(start + i) * 2]!
			const y0 = coords[(start + i) * 2 + 1]!
			const x1 = coords[(start + j) * 2]!
			const y1 = coords[(start + j) * 2 + 1]!

			if (isTileClipBoundaryEdge(x0, y0, x1, y1, clipBounds)) continue

			const dx = x1 - x0
			const dy = y1 - y0
			const segLen = Math.hypot(dx, dy)

			if (segLen < MIN_WALL_SEGMENT_UNITS) continue
			const nx = dy / segLen
			const ny = -dx / segLen

			appendPackedWallQuad(mesh, {
				x0,
				y0,
				x1,
				y1,
				baseM,
				topM,
				nx,
				ny,
				rgb: wallRGB,
				groupID,
			})
		}
	}

	const roofTris = triangulatePolygon(coords, holeStarts)

	if (!roofTris.length) return

	const roofBaseIdx = mesh.vertexCount
	const totalVerts = coords.length / 2

	for (let v = 0; v < totalVerts; v++) {
		appendPackedRoofVertex(mesh, coords[v * 2]!, coords[v * 2 + 1]!, topM, roofRGB, groupID)
	}

	// Swap each ear-clipped tile-XY CCW triangle to screen-space CCW so upward roofs face the camera.
	for (let i = 0; i < roofTris.length; i += 3) {
		appendPackedTriangle(
			mesh,
			roofBaseIdx + roofTris[i]!,
			roofBaseIdx + roofTris[i + 2]!,
			roofBaseIdx + roofTris[i + 1]!
		)
	}
}
