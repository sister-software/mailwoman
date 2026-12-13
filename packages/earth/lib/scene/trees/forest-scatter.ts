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

import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import { latLonBoundsContain, type LatLonBounds } from "@mailwoman/spatial/bbox"
import { metersPerDegreeAt } from "@mailwoman/spatial/distance"
import {
	arealPolygons,
	pointInPolygon,
	type ParsedGeometry,
	type PolygonRings,
} from "@mailwoman/spatial/geometries/polygon"
import { ringsBoundingBox } from "@mailwoman/spatial/geometries/ring-blob"

import { isPointOnRoadCarriageway, type RoadCarriagewayMask } from "./road-mask.ts"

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

const MIN_RING_VERTICES = 3

interface IndexedPolygon {
	readonly rings: PolygonRings
	readonly bounds: LatLonBounds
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

function indexedPolygonContains(lon: number, lat: number, poly: IndexedPolygon): boolean {
	return latLonBoundsContain(poly.bounds, lat, lon) && pointInPolygon(lon, lat, poly.rings)
}

/**
 * Extracts bounded `Polygon` / `MultiPolygon` rings from GeoJSON vector-tile features.
 */
export function indexPolygons(features: ReadonlyArray<{ readonly geometry: ParsedGeometry }>): IndexedPolygon[] {
	const out: IndexedPolygon[] = []

	for (const feature of features) {
		const polygons = arealPolygons(feature.geometry)

		if (!polygons) continue

		for (const rings of polygons) {
			if (!rings.length || rings[0]!.length < MIN_RING_VERTICES) continue
			out.push({ rings, bounds: ringsBoundingBox([rings]) })
		}
	}

	return out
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

	const [west, south, east, north] = tileBoundsWGS84(zoom, tx, ty)

	// Narrow polygon lists to those whose bounding box intersects this z15 tile.
	const tileForests = forestPolygons.filter(
		(p) => p.bounds.maxLon >= west && p.bounds.minLon <= east && p.bounds.maxLat >= south && p.bounds.minLat <= north
	)

	if (!tileForests.length) return []

	const tileWater = waterPolygons.filter(
		(p) => p.bounds.maxLon >= west && p.bounds.minLon <= east && p.bounds.maxLat >= south && p.bounds.minLat <= north
	)

	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)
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
				if (indexedPolygonContains(lon, lat, poly)) {
					inForest = true

					break
				}
			}

			if (!inForest) continue

			let inWater = false

			for (const poly of tileWater) {
				if (indexedPolygonContains(lon, lat, poly)) {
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
