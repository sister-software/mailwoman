// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Deterministic procedural forest canopy scattering for z15 tree tiles.
 *
 *   Samples jittered grid trees inside loaded ESA WorldCover `landcover` (`kind = "forest"`)
 *   and OSM `landuse` (`forest` / `wood`) polygons while excluding holes, buildings, inland water,
 *   paved areas, road/path/rail corridors, and existing OSM-mapped trees so urban parks and rural
 *   woodlands render as cohesive 3D forests globally without requiring global canopy-height tiles.
 */

import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import { metersPerDegreeAt } from "@mailwoman/spatial/distance"

import {
	buildTilePolygonGrid,
	type IndexedPolygon,
	nearestPolygonEdgeDistanceMeters,
	queryTilePolygonGrid,
	type TilePolygonGrid,
} from "./polygon-mask.ts"
import { filterRoadMaskForBounds, isPointOnRoadCarriageway, type RoadCarriagewayMask } from "./road-mask.ts"

/**
 * Average spacing in meters between jittered procedural forest canopy trees.
 */
const FOREST_CELL_METERS = 17

/**
 * Upper bound on scatter grid cells per tile axis (covers equatorial z15 tiles at 17 m spacing).
 */
const MAX_GRID_CELLS_PER_AXIS = 76

/**
 * Maximum procedural forest trees emitted per z15 tile to keep GPU memory and draw time bounded.
 */
const MAX_SCATTERED_TREES_PER_TILE = 4200

/**
 * Minimum separation in meters between a scattered forest tree and an already-present OSM tree.
 */
const OSM_TREE_CLEARANCE_METERS = 5

/**
 * Clearance in meters kept between procedural forest trunks and building footprints.
 */
const FOREST_BUILDING_CLEARANCE_METERS = 2.2

/**
 * Maximum search radius in meters around a scattered tree when clamping its crown against building walls.
 */
export const FOREST_BUILDING_CANOPY_SEARCH_METERS = 15

/**
 * Extra gap in meters kept between the outer canopy edge of a scattered tree and a building wall.
 */
const FOREST_CANOPY_WALL_BUFFER_METERS = 0.8

/**
 * Smallest crown diameter in meters retained when a building wall trims a candidate forest tree.
 */
const MIN_CLIPPED_FOREST_CROWN_METERS = 4.5

/**
 * Clearance in meters kept between procedural forest trunks and road/path/rail edges.
 */
export const FOREST_ROAD_CLEARANCE_METERS = 1.6

/**
 * Clearance in meters kept between procedural forest trunks and shorelines.
 */
export const FOREST_WATER_CLEARANCE_METERS = 1.5

/**
 * Clearance in meters kept between procedural forest trunks and paved plazas or sports pitches.
 */
export const FOREST_PAVED_CLEARANCE_METERS = 0.5

/**
 * One procedurally scattered forest tree in WGS84 coordinates with organic height and crown size.
 */
export interface ScatteredForestTree {
	readonly lon: number
	readonly lat: number
	readonly height: number
	readonly crown: number
}

function hashGridCell(tx: number, ty: number, gx: number, gy: number): number {
	let h = Math.imul(tx, 0x27_d4_eb_2d) ^ Math.imul(ty, 0x16_56_67_b1)
	h ^= Math.imul(gx, 0x85_eb_ca_6b) ^ Math.imul(gy, 0xc2_b2_ae_35)
	h ^= h >>> 15
	h = Math.imul(h, 0x2c_1b_3c_6d)

	return (h ^ (h >>> 16)) >>> 0
}

function gcd(a: number, b: number): number {
	let x = a
	let y = b

	while (y !== 0) {
		const next = x % y
		x = y
		y = next
	}

	return x
}

/**
 * Picks a stride coprime to `total` near the golden ratio so hitting `MAX_SCATTERED_TREES_PER_TILE`
 * samples the entire tile uniformly instead of clipping the northern rows.
 */
function coprimeGoldenStride(total: number): number {
	if (total <= 2) return 1

	const goldenRatioConjugate = (Math.sqrt(5) - 1) / 2
	let stride = Math.max(1, Math.round(total * goldenRatioConjugate))

	while (gcd(stride, total) !== 1) {
		stride = stride + 1 < total ? stride + 1 : 1
	}

	return stride
}

interface ExistingTreeGrid {
	readonly originLon: number
	readonly originLat: number
	readonly invCellLon: number
	readonly invCellLat: number
	readonly cells: Map<number, Array<readonly [number, number]>>
}

const EXISTING_TREE_KEY_STRIDE = 1 << 16

function existingTreeCellKey(cx: number, cy: number): number {
	return (cx + 32_768) * EXISTING_TREE_KEY_STRIDE + (cy + 32_768)
}

function buildExistingTreeGrid(
	existingTrees: ReadonlyArray<readonly [number, number]>,
	originLon: number,
	originLat: number,
	metersPerDegLon: number,
	metersPerDegLat: number,
	clearanceMeters: number
): ExistingTreeGrid | null {
	if (!existingTrees.length) return null

	const invCellLon = metersPerDegLon / clearanceMeters
	const invCellLat = metersPerDegLat / clearanceMeters
	const cells = new Map<number, Array<readonly [number, number]>>()

	for (const coord of existingTrees) {
		const cx = Math.floor((coord[0] - originLon) * invCellLon)
		const cy = Math.floor((coord[1] - originLat) * invCellLat)
		const key = existingTreeCellKey(cx, cy)
		let bucket = cells.get(key)

		if (!bucket) {
			bucket = []
			cells.set(key, bucket)
		}

		bucket.push(coord)
	}

	return { originLon, originLat, invCellLon, invCellLat, cells }
}

function isNearExistingTree(
	lon: number,
	lat: number,
	existingGrid: ExistingTreeGrid | null,
	metersPerDegLon: number,
	metersPerDegLat: number,
	clearanceSqM: number
): boolean {
	if (!existingGrid) return false

	const cx = Math.floor((lon - existingGrid.originLon) * existingGrid.invCellLon)
	const cy = Math.floor((lat - existingGrid.originLat) * existingGrid.invCellLat)

	for (let dy = -1; dy <= 1; dy++) {
		for (let dx = -1; dx <= 1; dx++) {
			const bucket = existingGrid.cells.get(existingTreeCellKey(cx + dx, cy + dy))

			if (!bucket) continue

			for (const [ox, oy] of bucket) {
				const dxM = (lon - ox) * metersPerDegLon
				const dyM = (lat - oy) * metersPerDegLat

				if (dxM * dxM + dyM * dyM < clearanceSqM) return true
			}
		}
	}

	return false
}

/**
 * One procedurally scattered habitat foliage item (mangrove, reed, shrub, tussock, or understory fern).
 */
export interface ScatteredHabitatPoint {
	readonly lon: number
	readonly lat: number
}

/**
 * Generates deterministic non-forest habitat foliage coordinates inside one z15 tile (`tx`, `ty`).
 *
 * Uses a jittered grid with golden-ratio stride, occupancy thinning, and full road/building/paved exclusion.
 */
export function scatterHabitatPointsForTile(params: {
	readonly tx: number
	readonly ty: number
	readonly zoom: number
	readonly seedSalt: number
	readonly cellMeters: number
	readonly occupancy: number
	readonly maxPoints: number
	readonly excludeWater: boolean
	readonly waterClearanceMeters?: number
	readonly habitatGrid: TilePolygonGrid
	readonly waterGrid: TilePolygonGrid
	readonly buildingGrid: TilePolygonGrid
	readonly pavedGrid: TilePolygonGrid
	readonly tileRoadMask: RoadCarriagewayMask
}): ScatteredHabitatPoint[] {
	const {
		tx,
		ty,
		zoom,
		seedSalt,
		cellMeters,
		occupancy,
		maxPoints,
		excludeWater,
		waterClearanceMeters = FOREST_WATER_CLEARANCE_METERS,
		habitatGrid,
		waterGrid,
		buildingGrid,
		pavedGrid,
		tileRoadMask,
	} = params

	if (!habitatGrid.count) return []

	const [west, south, east, north] = tileBoundsWGS84(zoom, tx, ty)
	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)

	const cols = Math.max(
		4,
		Math.min(MAX_GRID_CELLS_PER_AXIS, Math.round(((east - west) * metersPerDegLon) / cellMeters))
	)

	const rows = Math.max(
		4,
		Math.min(MAX_GRID_CELLS_PER_AXIS, Math.round(((north - south) * metersPerDegLat) / cellMeters))
	)

	const stepLon = (east - west) / cols
	const stepLat = (north - south) / rows
	const totalCells = cols * rows
	const stride = coprimeGoldenStride(totalCells)
	const start = hashGridCell(tx ^ seedSalt, ty + seedSalt, 0, 0) % totalCells
	const out: ScatteredHabitatPoint[] = []

	for (let step = 0; step < totalCells && out.length < maxPoints; step++) {
		const cell = (start + step * stride) % totalCells
		const gy = Math.floor(cell / cols)
		const gx = cell - gy * cols
		const h = hashGridCell(tx ^ seedSalt, ty + seedSalt, gx, gy)
		const uOcc = ((h >>> 16) & 0xff) / 255

		if (uOcc > occupancy) continue

		const jx = 0.14 + ((h & 0xff) / 255) * 0.72
		const jy = 0.14 + (((h >>> 8) & 0xff) / 255) * 0.72
		const lon = west + (gx + jx) * stepLon
		const lat = south + (gy + jy) * stepLat

		if (!queryTilePolygonGrid(habitatGrid, lon, lat)) continue

		if (excludeWater && queryTilePolygonGrid(waterGrid, lon, lat, waterClearanceMeters)) continue

		if (queryTilePolygonGrid(buildingGrid, lon, lat, FOREST_BUILDING_CLEARANCE_METERS)) continue

		if (queryTilePolygonGrid(pavedGrid, lon, lat, FOREST_PAVED_CLEARANCE_METERS)) continue

		if (isPointOnRoadCarriageway(tileRoadMask, lon, lat, FOREST_ROAD_CLEARANCE_METERS)) continue

		out.push({ lon, lat })
	}

	return out
}

/**
 * Generates deterministic forest canopy trees inside one z15 tile (`tx`, `ty`).
 *
 * Clips to `forestPolygons` and excludes water, buildings, paved areas, and corridors.
 */
export function scatterForestTreesForTile(params: {
	readonly tx: number
	readonly ty: number
	readonly zoom: number
	readonly forestPolygons: readonly IndexedPolygon[]
	readonly waterPolygons: readonly IndexedPolygon[]
	readonly buildingPolygons?: readonly IndexedPolygon[]
	readonly pavedPolygons?: readonly IndexedPolygon[]
	readonly chmCoveragePolygons?: readonly IndexedPolygon[]
	readonly roadMask: RoadCarriagewayMask
	readonly existingTrees: ReadonlyArray<readonly [number, number]>
	readonly prebuiltGrids?: {
		readonly forestGrid: TilePolygonGrid
		readonly waterGrid: TilePolygonGrid
		readonly buildingGrid: TilePolygonGrid
		readonly pavedGrid: TilePolygonGrid
		readonly chmCoverageGrid: TilePolygonGrid
		readonly tileRoadMask: RoadCarriagewayMask
	}
}): ScatteredForestTree[] {
	const {
		tx,
		ty,
		zoom,
		forestPolygons,
		waterPolygons,
		buildingPolygons = [],
		pavedPolygons = [],
		chmCoveragePolygons = [],
		roadMask,
		existingTrees,
		prebuiltGrids,
	} = params

	if (!prebuiltGrids && !forestPolygons.length) return []

	const bounds = tileBoundsWGS84(zoom, tx, ty)
	const [west, south, east, north] = bounds
	const forestGrid = prebuiltGrids?.forestGrid ?? buildTilePolygonGrid(forestPolygons, bounds)

	if (!forestGrid.count) return []

	const waterGrid =
		prebuiltGrids?.waterGrid ?? buildTilePolygonGrid(waterPolygons, bounds, FOREST_WATER_CLEARANCE_METERS)

	const buildingGrid =
		prebuiltGrids?.buildingGrid ?? buildTilePolygonGrid(buildingPolygons, bounds, FOREST_BUILDING_CANOPY_SEARCH_METERS)

	const pavedGrid =
		prebuiltGrids?.pavedGrid ?? buildTilePolygonGrid(pavedPolygons, bounds, FOREST_PAVED_CLEARANCE_METERS)

	const chmCoverageGrid = prebuiltGrids?.chmCoverageGrid ?? buildTilePolygonGrid(chmCoveragePolygons, bounds)

	const tileRoadMask =
		prebuiltGrids?.tileRoadMask ?? filterRoadMaskForBounds(roadMask, bounds, FOREST_ROAD_CLEARANCE_METERS)

	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)

	const cols = Math.max(
		4,
		Math.min(MAX_GRID_CELLS_PER_AXIS, Math.round(((east - west) * metersPerDegLon) / FOREST_CELL_METERS))
	)

	const rows = Math.max(
		4,
		Math.min(MAX_GRID_CELLS_PER_AXIS, Math.round(((north - south) * metersPerDegLat) / FOREST_CELL_METERS))
	)

	const stepLon = (east - west) / cols
	const stepLat = (north - south) / rows
	const clearanceSqM = OSM_TREE_CLEARANCE_METERS * OSM_TREE_CLEARANCE_METERS

	const existingGrid = buildExistingTreeGrid(
		existingTrees,
		west,
		south,
		metersPerDegLon,
		metersPerDegLat,
		OSM_TREE_CLEARANCE_METERS
	)

	return sampleScatteredCells({
		tx,
		ty,
		west,
		south,
		cols,
		rows,
		stepLon,
		stepLat,
		metersPerDegLon,
		metersPerDegLat,
		clearanceSqM,
		forestGrid,
		waterGrid,
		buildingGrid,
		pavedGrid,
		chmCoverageGrid,
		tileRoadMask,
		existingGrid,
	})
}

function sampleScatteredCells(input: {
	readonly tx: number
	readonly ty: number
	readonly west: number
	readonly south: number
	readonly cols: number
	readonly rows: number
	readonly stepLon: number
	readonly stepLat: number
	readonly metersPerDegLon: number
	readonly metersPerDegLat: number
	readonly clearanceSqM: number
	readonly forestGrid: TilePolygonGrid
	readonly waterGrid: TilePolygonGrid
	readonly buildingGrid: TilePolygonGrid
	readonly pavedGrid: TilePolygonGrid
	readonly chmCoverageGrid: TilePolygonGrid
	readonly tileRoadMask: RoadCarriagewayMask
	readonly existingGrid: ExistingTreeGrid | null
}): ScatteredForestTree[] {
	const totalCells = input.cols * input.rows
	const stride = coprimeGoldenStride(totalCells)
	const start = hashGridCell(input.tx, input.ty, 0, 0) % totalCells
	const out: ScatteredForestTree[] = []

	for (let step = 0; step < totalCells && out.length < MAX_SCATTERED_TREES_PER_TILE; step++) {
		const cell = (start + step * stride) % totalCells
		const gy = Math.floor(cell / input.cols)
		const gx = cell - gy * input.cols
		const h = hashGridCell(input.tx, input.ty, gx, gy)
		const jx = 0.14 + ((h & 0xff) / 255) * 0.72
		const jy = 0.14 + (((h >>> 8) & 0xff) / 255) * 0.72
		const lon = input.west + (gx + jx) * input.stepLon
		const lat = input.south + (gy + jy) * input.stepLat

		if (!queryTilePolygonGrid(input.forestGrid, lon, lat)) continue

		if (input.chmCoverageGrid.count > 0 && queryTilePolygonGrid(input.chmCoverageGrid, lon, lat)) continue

		if (queryTilePolygonGrid(input.waterGrid, lon, lat, FOREST_WATER_CLEARANCE_METERS)) continue

		const uSize = ((h >>> 16) & 0xff) / 255
		const uCrown = ((h >>> 24) & 0xff) / 255
		// Crowns span 19–28 m on a 17 m grid so groves coalesce into a continuous canopy.
		let height = 14 + uSize * 12
		let crown = 19 + uCrown * 9

		const wallDist = nearestPolygonEdgeDistanceMeters(
			input.buildingGrid,
			lon,
			lat,
			crown * 0.5 + FOREST_CANOPY_WALL_BUFFER_METERS
		)

		if (wallDist <= FOREST_BUILDING_CLEARANCE_METERS) continue

		if (Number.isFinite(wallDist)) {
			const maxCrown = (wallDist - FOREST_CANOPY_WALL_BUFFER_METERS) * 2

			if (maxCrown < MIN_CLIPPED_FOREST_CROWN_METERS) continue

			if (maxCrown < crown) {
				const scale = maxCrown / crown
				crown = maxCrown
				height = Math.max(5.5, height * (0.45 + 0.55 * scale))
			}
		}

		if (queryTilePolygonGrid(input.pavedGrid, lon, lat, FOREST_PAVED_CLEARANCE_METERS)) continue

		if (isPointOnRoadCarriageway(input.tileRoadMask, lon, lat, FOREST_ROAD_CLEARANCE_METERS)) continue

		if (
			isNearExistingTree(lon, lat, input.existingGrid, input.metersPerDegLon, input.metersPerDegLat, input.clearanceSqM)
		) {
			continue
		}

		out.push({ lon, lat, height, crown })
	}

	return out
}
