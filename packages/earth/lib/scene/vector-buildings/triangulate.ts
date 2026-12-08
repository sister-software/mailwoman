// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Dependency-free 2D polygon ear-clipping triangulator with hole bridging
 *   and building color resolution for extruded WebGL2 vector building meshes.
 */

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"

import { mercatorWorld } from "../mercator-world.ts"
import { hexRGB } from "../meshes.ts"

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
export const BUILDING_TILE_EXTENT = 8192

/**
 * Interleaved float count per building vertex: tile x/y, altitude (m), normal (3), linear RGB (3).
 */
export const BUILDING_VERTEX_FLOATS = 9

const MIN_WALL_SEGMENT_UNITS = 1e-4

const BASE_BUILDING_RGB = hexRGB(GuideMapPalette.building)
const DISTRICT_BUILDING_RGBS = GuideMapPalette.buildingDistricts.map(hexRGB)
const COMMERCIAL_BUILDING_RGBS = GuideMapPalette.buildingCommercial.map(hexRGB)
const TAGGED_COLOR_MIX = 0.5
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i
const COORD_EPSILON = 1e-9
const COLLINEAR_EPSILON = 1e-10
const MIN_RING_VERTICES = 3

type LinearRGB = readonly [number, number, number]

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

			let containsOther = false

			for (const v of poly) {
				if (v === prev || v === curr || v === next) continue
				const px = coords[v * 2]!
				const py = coords[v * 2 + 1]!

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
}

/**
 * Appends extruded wall quads and ear-clipped roof triangles for one polygon (including courtyard holes).
 */
export function appendExtrudedPolygon(
	mesh: { readonly vertices: number[]; readonly indices: number[] },
	input: ExtrudedPolygonInput
): void {
	const { rings, tx, ty, scale, baseM, topM, wallRGB, roofRGB } = input
	const coords: number[] = []
	const holeStarts: number[] = []
	const ringStarts: number[] = []
	const ringLengths: number[] = []

	for (let r = 0; r < rings.length; r++) {
		const ring = rings[r]!

		if (ring.length < MIN_RING_VERTICES) continue
		const startVert = coords.length / 2

		if (r > 0) {
			holeStarts.push(startVert)
		}

		ringStarts.push(startVert)
		const last = ring.at(-1)!
		const first = ring[0]!

		const count =
			ring.length > MIN_RING_VERTICES && last[0] === first[0] && last[1] === first[1] ? ring.length - 1 : ring.length

		for (let i = 0; i < count; i++) {
			const pt = ring[i]!
			const [mx, my] = mercatorWorld(pt[0]!, pt[1]!)
			coords.push((mx * scale - tx) * BUILDING_TILE_EXTENT, (my * scale - ty) * BUILDING_TILE_EXTENT)
		}

		ringLengths.push(count)
	}

	if (!ringLengths.length || ringLengths[0]! < MIN_RING_VERTICES) return

	const verts = mesh.vertices
	const indices = mesh.indices

	for (let r = 0; r < ringStarts.length; r++) {
		const start = ringStarts[r]!
		const len = ringLengths[r]!

		for (let i = 0; i < len; i++) {
			const j = (i + 1) % len
			const x0 = coords[(start + i) * 2]!
			const y0 = coords[(start + i) * 2 + 1]!
			const x1 = coords[(start + j) * 2]!
			const y1 = coords[(start + j) * 2 + 1]!
			const dx = x1 - x0
			const dy = y1 - y0
			const segLen = Math.hypot(dx, dy)

			if (segLen < MIN_WALL_SEGMENT_UNITS) continue
			const nx = dy / segLen
			const ny = -dx / segLen
			const baseIdx = verts.length / BUILDING_VERTEX_FLOATS

			verts.push(
				x0,
				y0,
				baseM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x1,
				y1,
				baseM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x1,
				y1,
				topM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x0,
				y0,
				topM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2]
			)

			indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3)
		}
	}

	const roofTris = triangulatePolygon(coords, holeStarts)

	if (!roofTris.length) return

	const roofBaseIdx = verts.length / BUILDING_VERTEX_FLOATS
	const totalVerts = coords.length / 2

	for (let v = 0; v < totalVerts; v++) {
		verts.push(coords[v * 2]!, coords[v * 2 + 1]!, topM, 0, 0, 1, roofRGB[0], roofRGB[1], roofRGB[2])
	}

	for (const triIdx of roofTris) {
		indices.push(roofBaseIdx + triIdx)
	}
}
