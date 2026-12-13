// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Deterministic procedural forest canopy scattering for z15 tree tiles.
 *
 *   Samples jittered grid trees inside loaded ESA WorldCover `landcover` (`kind = "forest"`)
 *   and OSM `landuse` (`forest` / `wood`) polygons while excluding holes, inland water,
 *   motorized roads, and existing OSM-mapped trees so urban parks and rural woodlands
 *   render as full 3D forests globally without requiring global canopy-height tiles.
 */

import { isPointOnRoadCarriageway, type RoadCarriagewayMask } from "./road-mask.ts"

const EARTH_RADIUS_METERS = 6_371_008.8
const DEG_TO_RAD = Math.PI / 180

/**
 * Average spacing in meters between jittered procedural forest canopy trees.
 */
const FOREST_CELL_METERS = 10.5

/**
 * Maximum procedural forest trees emitted per z15 tile to keep GPU memory and draw time bounded.
 */
const MAX_SCATTERED_TREES_PER_TILE = 1350

/**
 * Minimum separation in meters between a scattered forest tree and an already-present OSM tree.
 */
const OSM_TREE_CLEARANCE_METERS = 6

type Ring = ReadonlyArray<readonly number[]>

interface IndexedPolygon {
	readonly exterior: Ring
	readonly holes: readonly Ring[]
	readonly minX: number
	readonly maxX: number
	readonly minY: number
	readonly maxY: number
}

/**
 * One procedurally scattered forest tree in WGS84 coordinates with organic height and crown size.
 */
export interface ScatteredForestTree {
	readonly lon: number
	readonly lat: number
	readonly height: number
	readonly crown: number
}

const MIN_RING_VERTICES = 3

function ringBounds(ring: Ring): [number, number, number, number] {
	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity

	for (const pt of ring) {
		const x = pt[0]!
		const y = pt[1]!
		minX = Math.min(minX, x)
		maxX = Math.max(maxX, x)
		minY = Math.min(minY, y)
		maxY = Math.max(maxY, y)
	}

	return [minX, maxX, minY, maxY]
}

function pointInRing(lon: number, lat: number, ring: Ring): boolean {
	let inside = false

	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const xi = ring[i]![0]!
		const yi = ring[i]![1]!
		const xj = ring[j]![0]!
		const yj = ring[j]![1]!

		if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
			inside = !inside
		}
	}

	return inside
}

function pointInPolygon(lon: number, lat: number, poly: IndexedPolygon): boolean {
	if (lon < poly.minX || lon > poly.maxX || lat < poly.minY || lat > poly.maxY) return false

	if (!pointInRing(lon, lat, poly.exterior)) return false

	for (const hole of poly.holes) {
		if (pointInRing(lon, lat, hole)) return false
	}

	return true
}

/**
 * Extracts bounded `Polygon` / `MultiPolygon` rings from GeoJSON vector-tile features.
 */
export function indexPolygons(
	features: ReadonlyArray<{ readonly geometry: { readonly type: string; readonly coordinates?: unknown } }>
): IndexedPolygon[] {
	const out: IndexedPolygon[] = []

	for (const feature of features) {
		const geom = feature.geometry

		if (geom.type === "Polygon") {
			const rings = geom.coordinates as readonly Ring[]

			if (!rings.length || rings[0]!.length < MIN_RING_VERTICES) continue
			const [minX, maxX, minY, maxY] = ringBounds(rings[0]!)
			out.push({ exterior: rings[0]!, holes: rings.slice(1), minX, maxX, minY, maxY })
		} else if (geom.type === "MultiPolygon") {
			const polys = geom.coordinates as ReadonlyArray<readonly Ring[]>

			for (const rings of polys) {
				if (!rings.length || rings[0]!.length < MIN_RING_VERTICES) continue
				const [minX, maxX, minY, maxY] = ringBounds(rings[0]!)
				out.push({ exterior: rings[0]!, holes: rings.slice(1), minX, maxX, minY, maxY })
			}
		}
	}

	return out
}

function tileBoundsWGS84(
	tx: number,
	ty: number,
	zoom: number
): [west: number, south: number, east: number, north: number] {
	const scale = 2 ** zoom
	const west = (tx / scale) * 360 - 180
	const east = ((tx + 1) / scale) * 360 - 180
	const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / scale))) * 180) / Math.PI
	const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 1)) / scale))) * 180) / Math.PI

	return [west, south, east, north]
}

function hashGridCell(tx: number, ty: number, gx: number, gy: number): number {
	let h = Math.imul(tx, 0x27_d4_eb_2d) ^ Math.imul(ty, 0x16_56_67_b1)
	h ^= Math.imul(gx, 0x85_eb_ca_6b) ^ Math.imul(gy, 0xc2_b2_ae_35)
	h ^= h >>> 15
	h = Math.imul(h, 0x2c_1b_3c_6d)

	return (h ^ (h >>> 16)) >>> 0
}

/**
 * Generates deterministic forest canopy trees inside one z15 tile (`tx`, `ty`),
 * clipped to `forestPolygons` and excluding `waterPolygons`, `roadMask`, and `existingTrees`.
 */
export function scatterForestTreesForTile(params: {
	readonly tx: number
	readonly ty: number
	readonly zoom: number
	readonly forestPolygons: readonly IndexedPolygon[]
	readonly waterPolygons: readonly IndexedPolygon[]
	readonly roadMask: RoadCarriagewayMask
	readonly existingTrees: ReadonlyArray<readonly [number, number]>
}): ScatteredForestTree[] {
	const { tx, ty, zoom, forestPolygons, waterPolygons, roadMask, existingTrees } = params

	if (!forestPolygons.length) return []

	const [west, south, east, north] = tileBoundsWGS84(tx, ty, zoom)

	// Narrow polygon lists to those whose bounding box intersects this z15 tile.
	const tileForests = forestPolygons.filter(
		(p) => p.maxX >= west && p.minX <= east && p.maxY >= south && p.minY <= north
	)

	if (!tileForests.length) return []

	const tileWater = waterPolygons.filter((p) => p.maxX >= west && p.minX <= east && p.maxY >= south && p.minY <= north)

	const midLat = (south + north) * 0.5
	const cosLat = Math.max(0.05, Math.cos(midLat * DEG_TO_RAD))
	const metersPerDegLat = EARTH_RADIUS_METERS * DEG_TO_RAD
	const metersPerDegLon = metersPerDegLat * cosLat
	const tileWidthM = (east - west) * metersPerDegLon
	const tileHeightM = (north - south) * metersPerDegLat

	const cols = Math.max(4, Math.min(40, Math.round(tileWidthM / FOREST_CELL_METERS)))
	const rows = Math.max(4, Math.min(40, Math.round(tileHeightM / FOREST_CELL_METERS)))
	const stepLon = (east - west) / cols
	const stepLat = (north - south) / rows
	const clearanceSqM = OSM_TREE_CLEARANCE_METERS * OSM_TREE_CLEARANCE_METERS

	const out: ScatteredForestTree[] = []

	for (let gy = 0; gy < rows && out.length < MAX_SCATTERED_TREES_PER_TILE; gy++) {
		for (let gx = 0; gx < cols && out.length < MAX_SCATTERED_TREES_PER_TILE; gx++) {
			const h = hashGridCell(tx, ty, gx, gy)
			const jx = 0.14 + ((h & 0xff) / 255) * 0.72
			const jy = 0.14 + (((h >>> 8) & 0xff) / 255) * 0.72
			const lon = west + (gx + jx) * stepLon
			const lat = south + (gy + jy) * stepLat

			let inForest = false

			for (const poly of tileForests) {
				if (pointInPolygon(lon, lat, poly)) {
					inForest = true

					break
				}
			}

			if (!inForest) continue

			let inWater = false

			for (const poly of tileWater) {
				if (pointInPolygon(lon, lat, poly)) {
					inWater = true

					break
				}
			}

			if (inWater) continue

			if (isPointOnRoadCarriageway(roadMask, lon, lat)) continue

			let nearOSM = false

			for (const [ox, oy] of existingTrees) {
				const dxM = (lon - ox) * metersPerDegLon
				const dyM = (lat - oy) * metersPerDegLat

				if (dxM * dxM + dyM * dyM < clearanceSqM) {
					nearOSM = true

					break
				}
			}

			if (nearOSM) continue

			const uSize = ((h >>> 16) & 0xff) / 255
			const uCrown = ((h >>> 24) & 0xff) / 255
			const height = 11 + uSize * 12
			const crown = 7.5 + uCrown * 6

			out.push({ lon, lat, height, crown })
		}
	}

	return out
}
