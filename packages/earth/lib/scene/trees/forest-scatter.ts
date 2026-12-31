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
import { findNearestGeoSegment, type GeoSegment } from "@mailwoman/spatial/geometries/segments"

import {
	buildTilePolygonGrid,
	type IndexedPolygon,
	nearestPolygonBoundaryDistanceMeters,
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
 * Smallest parent height in meters for a CHM forest tree to spawn sub-canopy companions.
 */
export const MIN_CHM_COMPANION_PARENT_HEIGHT_METERS = 10

/**
 * Minimum trunk spacing in meters between a synthesized CHM companion and any existing tree.
 */
const CHM_COMPANION_TRUNK_CLEARANCE_METERS = 3.8

/**
 * Maximum synthesized CHM sub-canopy companion trees emitted per z15 tile.
 */
const MAX_CHM_COMPANIONS_PER_TILE = 2500

const MIN_CHM_COMPANION_HEIGHT_METERS = 4.5
const MIN_CHM_COMPANION_CROWN_METERS = 4

/**
 * Parent height in meters above which a CHM forest canopy leader spawns two or three companions.
 */
const TALL_CHM_PARENT_HEIGHT_METERS = 24

/**
 * Parent height in meters above which a CHM forest canopy leader spawns one or two companions.
 */
const MID_CHM_PARENT_HEIGHT_METERS = 15

/**
 * Share of tall (`>= 24 m`) CHM forest parents that spawn three companions instead of two.
 */
const TALL_PARENT_TRIPLE_SHARE = 0.45

/**
 * Share of mid-height (`15–24 m`) CHM forest parents that spawn two companions instead of one.
 */
const MID_PARENT_DOUBLE_SHARE = 0.72

/**
 * Share of shorter (`10–15 m`) CHM forest parents that spawn one companion tree.
 */
const SHORT_PARENT_SINGLE_SHARE = 0.75

/**
 * One procedurally scattered forest tree in WGS84 coordinates with organic height and crown size.
 */
export interface ScatteredForestTree {
	readonly lon: number
	readonly lat: number
	readonly height: number
	readonly crown: number
}

/**
 * One tall CHM forest parent passed to {@link synthesizeChmForestCompanions}.
 */
export interface ChmForestParent {
	readonly lon: number
	readonly lat: number
	readonly height: number
	readonly crown: number
}

/**
 * One sub-canopy companion tree anchored to a CHM forest parent.
 */
export interface SynthesizedCompanionTree extends ScatteredForestTree {
	readonly parentIndex: number
}

function hashGridCell(tx: number, ty: number, gx: number, gy: number): number {
	let h = Math.imul(tx, 0x27_d4_eb_2d) ^ Math.imul(ty, 0x16_56_67_b1)
	h ^= Math.imul(gx, 0x85_eb_ca_6b) ^ Math.imul(gy, 0xc2_b2_ae_35)
	h ^= h >>> 15
	h = Math.imul(h, 0x2c_1b_3c_6d)

	return (h ^ (h >>> 16)) >>> 0
}

function feistelMix(value: number, key: number): number {
	let h = Math.imul(value ^ key, 0x85_eb_ca_6b)
	h ^= h >>> 13
	h = Math.imul(h, 0xc2_b2_ae_35)

	return (h ^ (h >>> 16)) >>> 0
}

/**
 * Maps sequential `step` in `[0, total)` through a cycle-walking 4-round Feistel bijection so truncating
 * a 2D scatter grid at `maxPoints` samples uniformly across the tile without rank-1 lattice rows.
 */
function permuteGridIndex(step: number, total: number, seed: number): number {
	if (total <= 1) return 0

	const bits = Math.max(2, Math.ceil(Math.log2(total)))
	const leftBits = bits >> 1
	const rightBits = bits - leftBits
	const leftMask = (1 << leftBits) - 1
	const rightMask = (1 << rightBits) - 1
	let val = step

	do {
		let left = (val >>> rightBits) & leftMask
		let right = val & rightMask
		left = (left ^ feistelMix(right, seed ^ 0x9e_37_79_b9)) & leftMask
		right = (right ^ feistelMix(left, seed ^ 0x85_eb_ca_6b)) & rightMask
		left = (left ^ feistelMix(right, seed ^ 0xc2_b2_ae_35)) & leftMask
		right = (right ^ feistelMix(left, seed ^ 0x27_d4_eb_2d)) & rightMask
		val = (left << rightBits) | right
	} while (val >= total)

	return val
}

/**
 * Spatial hash grid of ground coordinates for fast radius queries inside a single z15 tile.
 */
export interface TilePointGrid {
	readonly originLon: number
	readonly originLat: number
	readonly invCellLon: number
	readonly invCellLat: number
	readonly metersPerDegLon: number
	readonly metersPerDegLat: number
	readonly cells: Map<number, Array<readonly [number, number]>>
}

const EXISTING_TREE_KEY_STRIDE = 1 << 16

function existingTreeCellKey(cx: number, cy: number): number {
	return (cx + 32_768) * EXISTING_TREE_KEY_STRIDE + (cy + 32_768)
}

/**
 * Builds an appendable spatial hash grid over `points` using `cellMeters` buckets.
 */
export function buildTilePointGrid(
	points: ReadonlyArray<readonly [number, number]>,
	originLon: number,
	originLat: number,
	metersPerDegLon: number,
	metersPerDegLat: number,
	cellMeters: number
): TilePointGrid {
	const invCellLon = metersPerDegLon / cellMeters
	const invCellLat = metersPerDegLat / cellMeters
	const cells = new Map<number, Array<readonly [number, number]>>()

	const grid: TilePointGrid = {
		originLon,
		originLat,
		invCellLon,
		invCellLat,
		metersPerDegLon,
		metersPerDegLat,
		cells,
	}

	for (const coord of points) {
		addPointToTileGrid(grid, coord[0], coord[1])
	}

	return grid
}

/**
 * Inserts `(lon, lat)` into a {@link TilePointGrid}.
 */
function addPointToTileGrid(grid: TilePointGrid, lon: number, lat: number): void {
	const cx = Math.floor((lon - grid.originLon) * grid.invCellLon)
	const cy = Math.floor((lat - grid.originLat) * grid.invCellLat)
	const key = existingTreeCellKey(cx, cy)
	let bucket = grid.cells.get(key)

	if (!bucket) {
		bucket = []
		grid.cells.set(key, bucket)
	}

	bucket.push([lon, lat])
}

/**
 * Returns true when any point in `grid` lies closer than `radiusMeters` to `(lon, lat)`.
 */
export function hasPointWithinMeters(
	grid: TilePointGrid | null,
	lon: number,
	lat: number,
	radiusMeters: number
): boolean {
	if (!grid || !grid.cells.size) return false

	const cx = Math.floor((lon - grid.originLon) * grid.invCellLon)
	const cy = Math.floor((lat - grid.originLat) * grid.invCellLat)
	const radiusSq = radiusMeters * radiusMeters

	for (let dy = -1; dy <= 1; dy++) {
		for (let dx = -1; dx <= 1; dx++) {
			const bucket = grid.cells.get(existingTreeCellKey(cx + dx, cy + dy))

			if (!bucket) continue

			for (const [ox, oy] of bucket) {
				const dxM = (lon - ox) * grid.metersPerDegLon
				const dyM = (lat - oy) * grid.metersPerDegLat

				if (dxM * dxM + dyM * dyM < radiusSq) return true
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
 * Maximum distance in meters a mangrove may wade into open water from the shoreline boundary.
 */
export const MANGROVE_MAX_WATER_DEPTH_METERS = 18

/**
 * Narrows linear waterway segments (`stream`, `river`) to segments overlapping `bounds` plus `padMeters`.
 */
export function filterWaterwaySegmentsForBounds(
	segments: readonly GeoSegment<number>[],
	bounds: readonly [number, number, number, number],
	padMeters: number
): readonly GeoSegment<number>[] {
	if (!segments.length) return segments

	const [west, south, east, north] = bounds
	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)
	const padLon = padMeters / metersPerDegLon
	const padLat = padMeters / metersPerDegLat

	return segments.filter(
		(seg) =>
			seg.maxX + padLon >= west && seg.minX - padLon <= east && seg.maxY + padLat >= south && seg.minY - padLat <= north
	)
}

/**
 * Returns the distance in meters from `(lon, lat)` to the nearest water polygon or linear waterway
 * up to `maxSearchMeters`, returning `0` inside a water polygon and `Infinity` beyond range.
 */
export function habitatWaterDistanceMeters(
	waterGrid: TilePolygonGrid,
	waterwaySegments: readonly GeoSegment<number>[],
	lon: number,
	lat: number,
	maxSearchMeters: number
): number {
	const polyDist = nearestPolygonEdgeDistanceMeters(waterGrid, lon, lat, maxSearchMeters)

	if (polyDist <= 0 || !waterwaySegments.length) return polyDist

	const search = Math.min(polyDist, maxSearchMeters)
	const lineHit = findNearestGeoSegment(waterwaySegments, lon, lat, search)

	return lineHit ? Math.min(polyDist, lineHit.distMeters) : polyDist
}

/**
 * Generates deterministic non-forest habitat foliage coordinates inside one z15 tile (`tx`, `ty`).
 *
 * Uses a jittered grid with a cycle-walking Feistel permutation, occupancy thinning,
 * and road, building, and paved exclusion.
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
	readonly maxWaterDepthMeters?: number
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
		maxWaterDepthMeters,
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
	const permSeed = hashGridCell(tx ^ seedSalt, ty + seedSalt, cols, rows)
	const out: ScatteredHabitatPoint[] = []

	for (let step = 0; step < totalCells && out.length < maxPoints; step++) {
		const cell = permuteGridIndex(step, totalCells, permSeed)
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

		if (excludeWater) {
			if (queryTilePolygonGrid(waterGrid, lon, lat, waterClearanceMeters)) continue
		} else if (
			maxWaterDepthMeters != null &&
			queryTilePolygonGrid(waterGrid, lon, lat, 0) &&
			nearestPolygonBoundaryDistanceMeters(waterGrid, lon, lat, maxWaterDepthMeters) > maxWaterDepthMeters
		) {
			continue
		}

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

	const existingGrid = existingTrees.length
		? buildTilePointGrid(existingTrees, west, south, metersPerDegLon, metersPerDegLat, OSM_TREE_CLEARANCE_METERS)
		: null

	return sampleScatteredCells({
		tx,
		ty,
		west,
		south,
		cols,
		rows,
		stepLon,
		stepLat,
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
	readonly forestGrid: TilePolygonGrid
	readonly waterGrid: TilePolygonGrid
	readonly buildingGrid: TilePolygonGrid
	readonly pavedGrid: TilePolygonGrid
	readonly chmCoverageGrid: TilePolygonGrid
	readonly tileRoadMask: RoadCarriagewayMask
	readonly existingGrid: TilePointGrid | null
}): ScatteredForestTree[] {
	const totalCells = input.cols * input.rows
	const permSeed = hashGridCell(input.tx, input.ty, input.cols, input.rows)
	const out: ScatteredForestTree[] = []

	for (let step = 0; step < totalCells && out.length < MAX_SCATTERED_TREES_PER_TILE; step++) {
		const cell = permuteGridIndex(step, totalCells, permSeed)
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

		if (hasPointWithinMeters(input.existingGrid, lon, lat, OSM_TREE_CLEARANCE_METERS)) {
			continue
		}

		out.push({ lon, lat, height, crown })
	}

	return out
}

function hashCompanion(lon: number, lat: number, index: number): number {
	let h = Math.imul(Math.round(lon * 1e6), 0x27_d4_eb_2d) ^ Math.imul(Math.round(lat * 1e6), 0x16_56_67_b1)
	h ^= Math.imul(index + 1, 0x9e_37_79_b9)
	h ^= h >>> 15
	h = Math.imul(h, 0x85_eb_ca_6b)
	h ^= h >>> 13
	h = Math.imul(h, 0xc2_b2_ae_35)

	return (h ^ (h >>> 16)) >>> 0
}

/**
 * Synthesizes deterministic sub-canopy companion trees clustered around CHM overstory peaks.
 *
 * Anchors every companion to a CHM forest parent so clearings remain open while closed
 * forests gain multi-height groves without clipping roads, buildings, or water.
 */
export function synthesizeChmForestCompanions(params: {
	readonly bounds: readonly [number, number, number, number]
	readonly parents: readonly ChmForestParent[]
	readonly existingCoords: ReadonlyArray<readonly [number, number]>
	readonly forestGrid: TilePolygonGrid
	readonly waterGrid: TilePolygonGrid
	readonly buildingGrid: TilePolygonGrid
	readonly pavedGrid: TilePolygonGrid
	readonly tileRoadMask: RoadCarriagewayMask
}): SynthesizedCompanionTree[] {
	const { bounds, parents, existingCoords, forestGrid, waterGrid, buildingGrid, pavedGrid, tileRoadMask } = params

	if (!parents.length || !forestGrid.count) return []

	const [west, south, east, north] = bounds
	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)

	const trunkGrid = buildTilePointGrid(
		existingCoords,
		west,
		south,
		metersPerDegLon,
		metersPerDegLat,
		CHM_COMPANION_TRUNK_CLEARANCE_METERS
	)

	const out: SynthesizedCompanionTree[] = []

	for (let parentIndex = 0; parentIndex < parents.length && out.length < MAX_CHM_COMPANIONS_PER_TILE; parentIndex++) {
		const parent = parents[parentIndex]!

		if (parent.height < MIN_CHM_COMPANION_PARENT_HEIGHT_METERS) continue

		const baseHash = hashCompanion(parent.lon, parent.lat, 0)
		const uCount = (baseHash & 0xff) / 255
		const uBaseAngle = ((baseHash >>> 8) & 0xff) / 255

		const count =
			parent.height >= TALL_CHM_PARENT_HEIGHT_METERS
				? uCount < TALL_PARENT_TRIPLE_SHARE
					? 3
					: 2
				: parent.height >= MID_CHM_PARENT_HEIGHT_METERS
					? uCount < MID_PARENT_DOUBLE_SHARE
						? 2
						: 1
					: uCount < SHORT_PARENT_SINGLE_SHARE
						? 1
						: 0

		if (count === 0) continue

		const baseAngle = uBaseAngle * Math.PI * 2

		for (let idx = 0; idx < count && out.length < MAX_CHM_COMPANIONS_PER_TILE; idx++) {
			const h = hashCompanion(parent.lon, parent.lat, idx + 1)
			const uAngle = (h & 0xff) / 255
			const uDist = ((h >>> 8) & 0xff) / 255
			const uHeight = ((h >>> 16) & 0xff) / 255
			const uCrown = ((h >>> 24) & 0xff) / 255

			const angle = baseAngle + ((idx + 0.15 + uAngle * 0.7) / count) * Math.PI * 2
			const distMeters = Math.max(4.5, parent.crown * (0.42 + uDist * 0.44))
			const lon = parent.lon + (Math.cos(angle) * distMeters) / metersPerDegLon
			const lat = parent.lat + (Math.sin(angle) * distMeters) / metersPerDegLat

			if (lon < west || lon > east || lat < south || lat > north) continue

			if (!queryTilePolygonGrid(forestGrid, lon, lat)) continue

			if (queryTilePolygonGrid(waterGrid, lon, lat, FOREST_WATER_CLEARANCE_METERS)) continue

			if (queryTilePolygonGrid(pavedGrid, lon, lat, FOREST_PAVED_CLEARANCE_METERS)) continue

			if (isPointOnRoadCarriageway(tileRoadMask, lon, lat, FOREST_ROAD_CLEARANCE_METERS)) continue

			if (hasPointWithinMeters(trunkGrid, lon, lat, CHM_COMPANION_TRUNK_CLEARANCE_METERS)) continue

			let height = Math.max(MIN_CHM_COMPANION_HEIGHT_METERS, parent.height * (0.44 + uHeight * 0.34))
			let crown = Math.max(MIN_CHM_COMPANION_CROWN_METERS, parent.crown * (0.5 + uCrown * 0.32))

			const wallDist = nearestPolygonEdgeDistanceMeters(
				buildingGrid,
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
					height = Math.max(MIN_CHM_COMPANION_HEIGHT_METERS, height * (0.45 + 0.55 * scale))
				}
			}

			addPointToTileGrid(trunkGrid, lon, lat)
			out.push({ lon, lat, height, crown, parentIndex })
		}
	}

	return out
}
