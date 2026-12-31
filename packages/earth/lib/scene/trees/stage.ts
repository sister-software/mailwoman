// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stages OSM `trees` points and procedural forest canopy trees into per-z15-tile archetype
 * buckets with building, road/tunnel/rail/aeroway, paved-landuse, and water exclusion.
 */

import { NON_UNDERGROUND_BUILDING_FILTER } from "@mailwoman/cartographer/base/buildings"
import {
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanNatureTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import { metersPerDegreeAt } from "@mailwoman/spatial/distance"
import { extractGeoSegments, type GeoSegment } from "@mailwoman/spatial/geometries/segments"
import type { Map as MapLibreMap, MapGeoJSONFeature } from "maplibre-gl"

import { mercatorWorld } from "../mercator-world.ts"
import { queryCachedRoadsFeatures, resolveRoadsSourceID, type RoadsQueryMap } from "../roads-source-cache.ts"
import {
	classifyHabitatFoliage,
	classifyTreeInstance,
	type FoliageHabitatKind,
	MANGROVE_SHORE_TRANSITION_METERS,
	type TreeLeafType,
} from "./archetypes.ts"
import { FOLIAGE_ARCHETYPE_COUNT } from "./foliage-pack.ts"
import {
	buildTilePointGrid,
	type ChmForestParent,
	filterWaterwaySegmentsForBounds,
	FOREST_BUILDING_CANOPY_SEARCH_METERS,
	FOREST_PAVED_CLEARANCE_METERS,
	FOREST_ROAD_CLEARANCE_METERS,
	habitatWaterDistanceMeters,
	hasPointWithinMeters,
	MANGROVE_MAX_WATER_DEPTH_METERS,
	MIN_CHM_COMPANION_PARENT_HEIGHT_METERS,
	scatterForestTreesForTile,
	scatterHabitatPointsForTile,
	synthesizeChmForestCompanions,
} from "./forest-scatter.ts"
import {
	buildTilePolygonGrid,
	type IndexedPolygon,
	indexPolygons,
	nearestPolygonEdgeDistanceMeters,
	queryTilePolygonGrid,
} from "./polygon-mask.ts"
import {
	buildRoadCarriagewayMask,
	filterRoadMaskForBounds,
	isPointOnRoadCarriageway,
	type RoadCarriagewayMask,
} from "./road-mask.ts"

/**
 * The vector tile zoom that supplies `trees` points and per-tile instanced batches.
 */
export const TREE_TILE_ZOOM = 15

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
export const TREE_TILE_EXTENT = 8192

/**
 * Number of z15 tiles per world axis (`2 ** TREE_TILE_ZOOM`).
 */
export const TREE_TILE_SCALE = 2 ** TREE_TILE_ZOOM

const EXPLICIT_TREE_BUILDING_CLEARANCE_METERS = 1.2
const CHM_TREE_BUILDING_CLEARANCE_METERS = 2.2
const EXPLICIT_BUILDING_CANOPY_SEARCH_METERS = 12
const TREE_CANOPY_WALL_BUFFER_METERS = 0.6
const MIN_CLIPPED_TREE_CROWN_METERS = 3
const CHM_TREE_PAVED_CLEARANCE_METERS = 0.5
const EXPLICIT_TREE_ROAD_CLEARANCE_METERS = 0.6
const WATER_PROXIMITY_METERS = 16
const MANGROVE_CELL_METERS = 13
const MANGROVE_MAX_PER_TILE = 1600
const WETLAND_REED_CELL_METERS = 14
const WETLAND_REED_OCCUPANCY = 0.34
const WETLAND_REED_MAX_PER_TILE = 550
const SCRUB_CELL_METERS = 15
const SCRUB_OCCUPANCY = 0.38
const SCRUB_MAX_PER_TILE = 600
const UNDERSTORY_FERN_CELL_METERS = 24
const UNDERSTORY_FERN_OCCUPANCY = 0.16
const UNDERSTORY_FERN_MAX_PER_TILE = 200
const UNDERSTORY_FERN_CANOPY_RADIUS_METERS = 14

const PAVED_LANDUSE_KINDS = [
	"pedestrian",
	"pier",
	"platform",
	"pitch",
	"track",
	"stadium",
	"sports_centre",
	"runway",
	"aerodrome",
	"area:aeroway",
	"railway",
]

const PAVED_LANDUSE_KIND_SET = new Set(PAVED_LANDUSE_KINDS)

/**
 * Non-forested natural and open landuse surfaces excluded from procedural forest scattering
 * so barren volcanic peaks, glaciers, scree fields, beaches, and pastures stay free of trees.
 */
const NON_FOREST_SCATTER_KINDS = [
	...PAVED_LANDUSE_KINDS,
	"bare_rock",
	"glacier",
	"scree",
	"shingle",
	"sand",
	"beach",
	"mud",
	"shoal",
	"quarry",
	"farmland",
	"meadow",
	"grass",
	"scrub",
]

export interface StagedTree {
	lx: number
	ly: number
	crown: number
	height: number
	yaw: number
	paletteIndex: number
	shadeJitter: number
	lean: number
	priority: number
}

interface StagedTileBucket {
	readonly seen: Set<number>
	readonly coords: Array<[number, number]>
	readonly archetypes: StagedTree[][]
}

interface TreePointFeature {
	readonly lon: number
	readonly lat: number
	readonly properties: MapGeoJSONFeature["properties"]
}

interface TreeSourceContext {
	readonly roadMask: RoadCarriagewayMask
	readonly forestPolygons: readonly IndexedPolygon[]
	readonly mangrovePolygons: readonly IndexedPolygon[]
	readonly wetlandPolygons: readonly IndexedPolygon[]
	readonly scrubPolygons: readonly IndexedPolygon[]
	readonly waterPolygons: readonly IndexedPolygon[]
	readonly waterwaySegments: readonly GeoSegment<number>[]
	readonly buildingPolygons: readonly IndexedPolygon[]
	readonly pavedPolygons: readonly IndexedPolygon[]
	readonly scatterExclusionPolygons: readonly IndexedPolygon[]
	readonly chmCoveragePolygons: readonly IndexedPolygon[]
}

/**
 * Prepared source indices and tile-bucketed tree features reusable across staging frames.
 */
export interface TreeStageSnapshot {
	readonly context: TreeSourceContext
	readonly treeFeaturesByTile: ReadonlyMap<number, readonly TreePointFeature[]>
	readonly sawChmCoverage: boolean
}

/**
 * Checks whether the active `trees` source advertises `chm_coverage` in TileJSON metadata.
 */
export function sourceAdvertisesChmCoverage(map: MapLibreMap, treeSourceID: string | null): boolean {
	if (!treeSourceID) return false

	const source = map.getSource(treeSourceID) as
		| { chm_coverage?: boolean; _tileJSON?: { chm_coverage?: boolean } }
		| undefined

	return Boolean(source?.chm_coverage || source?._tileJSON?.chm_coverage)
}

export function tileNumericKey(x: number, y: number): number {
	return x * TREE_TILE_SCALE + y
}

interface TreeSourceQueryMap extends RoadsQueryMap {
	getCenter(): { readonly lat: number; readonly lng: number }
}

function queryTreeSourceContext(map: TreeSourceQueryMap, treeSourceID: string | null): TreeSourceContext {
	const streetsSource = resolveRoadsSourceID(map)

	const buildingsSource = map.getSource(MailwomanBuildingsTileSetID)
		? MailwomanBuildingsTileSetID
		: map.getSource(MailwomanBaseTileSetID)
			? MailwomanBaseTileSetID
			: null

	const roadFeatures = streetsSource ? queryCachedRoadsFeatures(map, streetsSource) : []
	const roadMask = buildRoadCarriagewayMask(roadFeatures, map.getCenter().lat)

	// Prefer ESA WorldCover 10 m `landcover` whenever the nature tileset has loaded features.
	// OSM `landuse=forest` includes administrative boundaries that cover barren summits and rock.
	const natureLandcover = map.getSource(MailwomanNatureTileSetID)
		? map.querySourceFeatures(MailwomanNatureTileSetID, { sourceLayer: "landcover" })
		: []

	const natureForests = natureLandcover.filter((feature) => feature.properties["kind"] === "forest")
	const natureMangroves = natureLandcover.filter((feature) => feature.properties["kind"] === "mangrove")
	const natureWetlands = natureLandcover.filter((feature) => feature.properties["kind"] === "wetland")
	const natureScrub = natureLandcover.filter((feature) => feature.properties["kind"] === "scrub")

	const landuseForests =
		!natureLandcover.length && streetsSource
			? map.querySourceFeatures(streetsSource, {
					sourceLayer: "landuse",
					filter: ["in", ["get", "kind"], ["literal", ["forest", "wood"]]],
				})
			: []

	// `PAVED_LANDUSE_KINDS` is a subset of `NON_FOREST_SCATTER_KINDS`, so one `landuse` scan covers both masks.
	const scatterExclusionFeatures = streetsSource
		? map.querySourceFeatures(streetsSource, {
				sourceLayer: "landuse",
				filter: ["in", ["get", "kind"], ["literal", NON_FOREST_SCATTER_KINDS]],
			})
		: []

	const pavedFeatures = scatterExclusionFeatures.filter((feature) => {
		const kind = feature.properties["kind"]

		return typeof kind === "string" && PAVED_LANDUSE_KIND_SET.has(kind)
	})

	const waterFeatures = map.getSource(MailwomanBaseTileSetID)
		? map.querySourceFeatures(MailwomanBaseTileSetID, { sourceLayer: "water" })
		: []

	const buildingFeatures = buildingsSource
		? map.querySourceFeatures(buildingsSource, {
				sourceLayer: "buildings",
				filter: NON_UNDERGROUND_BUILDING_FILTER,
			})
		: []

	const chmCoverageFeatures = treeSourceID
		? map.querySourceFeatures(treeSourceID, {
				sourceLayer: "trees",
				filter: ["==", ["get", "kind"], "chm_coverage"],
			})
		: []

	const waterwaySegments = extractGeoSegments(waterFeatures, () => 0)

	return {
		roadMask,
		forestPolygons: indexPolygons(natureLandcover.length ? natureForests : landuseForests),
		mangrovePolygons: indexPolygons(natureMangroves),
		wetlandPolygons: indexPolygons(natureWetlands),
		scrubPolygons: indexPolygons(natureScrub),
		waterPolygons: indexPolygons(waterFeatures),
		waterwaySegments,
		buildingPolygons: indexPolygons(buildingFeatures),
		pavedPolygons: indexPolygons(pavedFeatures),
		scatterExclusionPolygons: indexPolygons(scatterExclusionFeatures),
		chmCoveragePolygons: indexPolygons(chmCoverageFeatures),
	}
}

function addStagedTree(
	buckets: Map<number, StagedTileBucket>,
	input: {
		readonly key: number
		readonly tx: number
		readonly ty: number
		readonly lon: number
		readonly lat: number
		readonly height: number
		readonly crown: number
		readonly leafType: TreeLeafType
		readonly recordCoord: boolean
		readonly isForest: boolean
		readonly preserveMeasuredSize?: boolean
		readonly nearWater?: boolean
	}
): void {
	const {
		key,
		tx,
		ty,
		lon,
		lat,
		height,
		crown,
		leafType,
		recordCoord,
		isForest,
		preserveMeasuredSize = false,
		nearWater = false,
	} = input

	const [mx, my] = mercatorWorld(lon, lat)
	const lx = (mx * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT
	const ly = (my * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT
	const dedupKey = Math.round(lx) * TREE_TILE_EXTENT + Math.round(ly)

	let bucket = buckets.get(key)

	if (!bucket) {
		bucket = {
			seen: new Set<number>(),
			coords: [],
			archetypes: Array.from({ length: FOLIAGE_ARCHETYPE_COUNT }, () => []),
		}

		buckets.set(key, bucket)
	}

	if (bucket.seen.has(dedupKey)) return
	bucket.seen.add(dedupKey)

	if (recordCoord) {
		bucket.coords.push([lon, lat])
	}

	const cls = classifyTreeInstance(lon, lat, height, crown, leafType, isForest, preserveMeasuredSize, nearWater)
	const finalHeight = height * cls.heightScale
	const finalCrown = crown * cls.crownScale
	const jitter = ((dedupKey * 2_654_435_761) >>> 24) / 255
	const priority = finalHeight + finalCrown * 0.6 + jitter * 1.8
	const lean = ((cls.shadeJitter - 1) / 0.09) * 0.035

	bucket.archetypes[cls.archetype]!.push({
		lx,
		ly,
		crown: finalCrown,
		height: finalHeight,
		yaw: cls.yawRadians,
		paletteIndex: cls.paletteIndex,
		shadeJitter: cls.shadeJitter,
		lean,
		priority,
	})
}

function addStagedHabitatFoliage(
	buckets: Map<number, StagedTileBucket>,
	input: {
		readonly key: number
		readonly tx: number
		readonly ty: number
		readonly lon: number
		readonly lat: number
		readonly habitat: FoliageHabitatKind
		readonly waterDistanceMeters?: number
	}
): void {
	const { key, tx, ty, lon, lat, habitat, waterDistanceMeters } = input
	const [mx, my] = mercatorWorld(lon, lat)
	const lx = (mx * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT
	const ly = (my * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT
	const dedupKey = Math.round(lx) * TREE_TILE_EXTENT + Math.round(ly)

	let bucket = buckets.get(key)

	if (!bucket) {
		bucket = {
			seen: new Set<number>(),
			coords: [],
			archetypes: Array.from({ length: FOLIAGE_ARCHETYPE_COUNT }, () => []),
		}

		buckets.set(key, bucket)
	}

	if (bucket.seen.has(dedupKey)) return
	bucket.seen.add(dedupKey)

	const cls = classifyHabitatFoliage(
		habitat,
		lon,
		lat,
		waterDistanceMeters != null ? { waterDistanceMeters } : undefined
	)

	const jitter = ((dedupKey * 2_654_435_761) >>> 24) / 255
	const priority = cls.height + cls.crown * 0.4 + jitter

	bucket.archetypes[cls.archetype]!.push({
		lx,
		ly,
		crown: cls.crown,
		height: cls.height,
		yaw: cls.yawRadians,
		paletteIndex: cls.paletteIndex,
		shadeJitter: cls.shadeJitter,
		lean: 0,
		priority,
	})
}

/**
 * Queries loaded vector sources once and buckets tree points by z15 tile key.
 */
export function prepareTreeStageSnapshot(map: TreeSourceQueryMap, treeSourceID: string | null): TreeStageSnapshot {
	const context = queryTreeSourceContext(map, treeSourceID)

	const features = treeSourceID
		? map.querySourceFeatures(treeSourceID, {
				sourceLayer: "trees",
				filter: ["==", ["get", "kind"], "tree"],
			})
		: []

	const treeFeaturesByTile = new Map<number, TreePointFeature[]>()

	for (const feature of features) {
		if (feature.geometry.type !== "Point") continue

		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const [mx, my] = mercatorWorld(lon, lat)
		const tx = Math.floor(mx * TREE_TILE_SCALE)
		const ty = Math.floor(my * TREE_TILE_SCALE)
		const key = tileNumericKey(tx, ty)
		let list = treeFeaturesByTile.get(key)

		if (!list) {
			list = []
			treeFeaturesByTile.set(key, list)
		}

		list.push({ lon, lat, properties: feature.properties })
	}

	return {
		context,
		treeFeaturesByTile,
		sawChmCoverage: context.chmCoveragePolygons.length > 0,
	}
}

/**
 * Stages explicit OSM/CHM and procedural forest canopy trees for one z15 tile from a snapshot.
 */
export function stageTreeTile(
	snapshot: TreeStageSnapshot,
	key: number,
	tx: number,
	ty: number
): StagedTileBucket | undefined {
	const { context, treeFeaturesByTile } = snapshot
	const tileFeatures = treeFeaturesByTile.get(key)
	const bounds = tileBoundsWGS84(TREE_TILE_ZOOM, tx, ty)
	const forestGrid = buildTilePolygonGrid(context.forestPolygons, bounds)
	const mangroveGrid = buildTilePolygonGrid(context.mangrovePolygons, bounds)
	const wetlandGrid = buildTilePolygonGrid(context.wetlandPolygons, bounds)
	const scrubGrid = buildTilePolygonGrid(context.scrubPolygons, bounds)
	const hasHabitats = mangroveGrid.count + wetlandGrid.count + scrubGrid.count > 0

	if (!tileFeatures?.length && !forestGrid.count && !hasHabitats) return undefined

	const waterPadMeters = Math.max(WATER_PROXIMITY_METERS, MANGROVE_SHORE_TRANSITION_METERS)
	const waterGrid = buildTilePolygonGrid(context.waterPolygons, bounds, waterPadMeters)

	const tileWaterways = mangroveGrid.count
		? filterWaterwaySegmentsForBounds(context.waterwaySegments, bounds, MANGROVE_SHORE_TRANSITION_METERS)
		: []

	const buildingSearchMeters = Math.max(EXPLICIT_BUILDING_CANOPY_SEARCH_METERS, FOREST_BUILDING_CANOPY_SEARCH_METERS)
	const buildingGrid = buildTilePolygonGrid(context.buildingPolygons, bounds, buildingSearchMeters)
	const tileRoadMask = filterRoadMaskForBounds(context.roadMask, bounds, FOREST_ROAD_CLEARANCE_METERS)
	const buckets = new Map<number, StagedTileBucket>()
	const chmForestParents: Array<ChmForestParent & { readonly leafType: TreeLeafType }> = []

	if (tileFeatures?.length) {
		const pavedGrid = buildTilePolygonGrid(context.pavedPolygons, bounds, CHM_TREE_PAVED_CLEARANCE_METERS)

		for (const feature of tileFeatures) {
			const { lon, lat } = feature

			if (isPointOnRoadCarriageway(tileRoadMask, lon, lat, EXPLICIT_TREE_ROAD_CLEARANCE_METERS)) continue

			if (queryTilePolygonGrid(waterGrid, lon, lat)) continue

			const height = Number(feature.properties["height"])
			let crown = Number(feature.properties["crown_diameter"])

			if (!(height > 0 && crown > 0)) continue

			const isChm = feature.properties["source"] === "chm"
			const wallSearch = Math.min(EXPLICIT_BUILDING_CANOPY_SEARCH_METERS, crown * 0.5 + TREE_CANOPY_WALL_BUFFER_METERS)
			const wallDist = nearestPolygonEdgeDistanceMeters(buildingGrid, lon, lat, wallSearch)

			if (isChm) {
				if (wallDist <= CHM_TREE_BUILDING_CLEARANCE_METERS) continue

				if (queryTilePolygonGrid(pavedGrid, lon, lat, CHM_TREE_PAVED_CLEARANCE_METERS)) continue
			} else if (wallDist <= EXPLICIT_TREE_BUILDING_CLEARANCE_METERS) {
				continue
			}

			if (Number.isFinite(wallDist)) {
				const maxCrown = (wallDist - TREE_CANOPY_WALL_BUFFER_METERS) * 2

				if (isChm && maxCrown < MIN_CLIPPED_TREE_CROWN_METERS) continue

				crown = Math.min(crown, Math.max(MIN_CLIPPED_TREE_CROWN_METERS, maxCrown))
			}

			const rawLeaf = feature.properties["leaf_type"]

			const leafType: TreeLeafType =
				rawLeaf === "needleleaved" ? "needleleaved" : rawLeaf === "broadleaved" ? "broadleaved" : null

			const isForest = isChm && queryTilePolygonGrid(forestGrid, lon, lat)
			const nearWater = queryTilePolygonGrid(waterGrid, lon, lat, WATER_PROXIMITY_METERS)

			addStagedTree(buckets, {
				key,
				tx,
				ty,
				lon,
				lat,
				height,
				crown,
				leafType,
				recordCoord: true,
				isForest,
				preserveMeasuredSize: isChm,
				nearWater,
			})

			if (isForest && height >= MIN_CHM_COMPANION_PARENT_HEIGHT_METERS) {
				chmForestParents.push({ lon, lat, height, crown, leafType })
			}
		}
	}

	const scatterPavedGrid =
		forestGrid.count || hasHabitats
			? buildTilePolygonGrid(context.scatterExclusionPolygons, bounds, FOREST_PAVED_CLEARANCE_METERS)
			: null

	if (forestGrid.count && scatterPavedGrid) {
		const chmCoverageGrid = buildTilePolygonGrid(context.chmCoveragePolygons, bounds)

		if (chmForestParents.length) {
			const companions = synthesizeChmForestCompanions({
				bounds,
				parents: chmForestParents,
				existingCoords: buckets.get(key)?.coords ?? [],
				forestGrid,
				waterGrid,
				buildingGrid,
				pavedGrid: scatterPavedGrid,
				tileRoadMask,
			})

			for (const tree of companions) {
				const parent = chmForestParents[tree.parentIndex]!
				const nearWater = queryTilePolygonGrid(waterGrid, tree.lon, tree.lat, WATER_PROXIMITY_METERS)

				addStagedTree(buckets, {
					key,
					tx,
					ty,
					lon: tree.lon,
					lat: tree.lat,
					height: tree.height,
					crown: tree.crown,
					leafType: parent.leafType,
					recordCoord: true,
					isForest: true,
					nearWater,
				})
			}
		}

		const existingCoords = buckets.get(key)?.coords ?? []

		const scattered = scatterForestTreesForTile({
			tx,
			ty,
			zoom: TREE_TILE_ZOOM,
			forestPolygons: context.forestPolygons,
			waterPolygons: context.waterPolygons,
			buildingPolygons: context.buildingPolygons,
			pavedPolygons: context.scatterExclusionPolygons,
			chmCoveragePolygons: context.chmCoveragePolygons,
			roadMask: context.roadMask,
			existingTrees: existingCoords,
			prebuiltGrids: {
				forestGrid,
				waterGrid,
				buildingGrid,
				pavedGrid: scatterPavedGrid,
				chmCoverageGrid,
				tileRoadMask,
			},
		})

		for (const tree of scattered) {
			const nearWater = queryTilePolygonGrid(waterGrid, tree.lon, tree.lat, WATER_PROXIMITY_METERS)

			addStagedTree(buckets, {
				key,
				tx,
				ty,
				lon: tree.lon,
				lat: tree.lat,
				height: tree.height,
				crown: tree.crown,
				leafType: null,
				recordCoord: false,
				isForest: true,
				nearWater,
			})
		}

		// Scatter understory ferns inside forest tiles, anchored to staged trees wherever CHM coverage applies.
		const ferns = scatterHabitatPointsForTile({
			tx,
			ty,
			zoom: TREE_TILE_ZOOM,
			seedSalt: 0x1f_3d,
			cellMeters: UNDERSTORY_FERN_CELL_METERS,
			occupancy: UNDERSTORY_FERN_OCCUPANCY,
			maxPoints: UNDERSTORY_FERN_MAX_PER_TILE,
			excludeWater: true,
			habitatGrid: forestGrid,
			waterGrid,
			buildingGrid,
			pavedGrid: scatterPavedGrid,
			tileRoadMask,
		})

		const [west, south, , north] = bounds
		const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)
		const stagedCoords = buckets.get(key)?.coords ?? []

		const canopyGrid =
			chmCoverageGrid.count > 0 && stagedCoords.length
				? buildTilePointGrid(
						stagedCoords,
						west,
						south,
						metersPerDegLon,
						metersPerDegLat,
						UNDERSTORY_FERN_CANOPY_RADIUS_METERS
					)
				: null

		for (const pt of ferns) {
			if (
				chmCoverageGrid.count > 0 &&
				queryTilePolygonGrid(chmCoverageGrid, pt.lon, pt.lat) &&
				!hasPointWithinMeters(canopyGrid, pt.lon, pt.lat, UNDERSTORY_FERN_CANOPY_RADIUS_METERS)
			) {
				continue
			}

			addStagedHabitatFoliage(buckets, { key, tx, ty, lon: pt.lon, lat: pt.lat, habitat: "understory" })
		}
	}

	if (hasHabitats && scatterPavedGrid) {
		const habitatSpecs: ReadonlyArray<{
			readonly habitat: FoliageHabitatKind
			readonly grid: ReturnType<typeof buildTilePolygonGrid>
			readonly seedSalt: number
			readonly cellMeters: number
			readonly occupancy: number
			readonly maxPoints: number
			readonly excludeWater: boolean
			readonly waterClearanceMeters?: number
			readonly maxWaterDepthMeters?: number
		}> = [
			{
				habitat: "mangrove",
				grid: mangroveGrid,
				seedSalt: 0x2b_71,
				cellMeters: MANGROVE_CELL_METERS,
				occupancy: 0.94,
				maxPoints: MANGROVE_MAX_PER_TILE,
				excludeWater: false,
				maxWaterDepthMeters: MANGROVE_MAX_WATER_DEPTH_METERS,
			},
			{
				habitat: "wetland",
				grid: wetlandGrid,
				seedSalt: 0x3c_97,
				cellMeters: WETLAND_REED_CELL_METERS,
				occupancy: WETLAND_REED_OCCUPANCY,
				maxPoints: WETLAND_REED_MAX_PER_TILE,
				excludeWater: true,
				waterClearanceMeters: 0,
			},
			{
				habitat: "scrub",
				grid: scrubGrid,
				seedSalt: 0x4d_b3,
				cellMeters: SCRUB_CELL_METERS,
				occupancy: SCRUB_OCCUPANCY,
				maxPoints: SCRUB_MAX_PER_TILE,
				excludeWater: true,
			},
		]

		for (const spec of habitatSpecs) {
			if (!spec.grid.count) continue

			const points = scatterHabitatPointsForTile({
				tx,
				ty,
				zoom: TREE_TILE_ZOOM,
				seedSalt: spec.seedSalt,
				cellMeters: spec.cellMeters,
				occupancy: spec.occupancy,
				maxPoints: spec.maxPoints,
				excludeWater: spec.excludeWater,
				...(spec.waterClearanceMeters != null ? { waterClearanceMeters: spec.waterClearanceMeters } : {}),
				...(spec.maxWaterDepthMeters != null ? { maxWaterDepthMeters: spec.maxWaterDepthMeters } : {}),
				habitatGrid: spec.grid,
				waterGrid,
				buildingGrid,
				pavedGrid: scatterPavedGrid,
				tileRoadMask,
			})

			for (const pt of points) {
				const waterDistanceMeters =
					spec.habitat === "mangrove"
						? habitatWaterDistanceMeters(waterGrid, tileWaterways, pt.lon, pt.lat, MANGROVE_SHORE_TRANSITION_METERS)
						: undefined

				addStagedHabitatFoliage(buckets, {
					key,
					tx,
					ty,
					lon: pt.lon,
					lat: pt.lat,
					habitat: spec.habitat,
					...(waterDistanceMeters != null ? { waterDistanceMeters } : {}),
				})
			}
		}
	}

	return buckets.get(key)
}
