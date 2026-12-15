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
	MailwomanStreetsTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import type { Map as MapLibreMap, MapGeoJSONFeature } from "maplibre-gl"

import { mercatorWorld } from "../mercator-world.ts"
import { classifyTreeInstance, TREE_ARCHETYPE_COUNT, type TreeLeafType } from "./archetypes.ts"
import { scatterForestTreesForTile } from "./forest-scatter.ts"
import {
	buildTilePolygonGrid,
	type IndexedPolygon,
	indexPolygons,
	nearestPolygonEdgeDistanceMeters,
	queryTilePolygonGrid,
	type TilePolygonGrid,
} from "./polygon-mask.ts"
import { buildRoadCarriagewayMask, isPointOnRoadCarriageway, type RoadCarriagewayMask } from "./road-mask.ts"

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

export interface StagedTileBucket {
	readonly seen: Set<number>
	readonly coords: Array<[number, number]>
	readonly archetypes: StagedTree[][]
}

export interface StagedTilesResult {
	readonly buckets: Map<number, StagedTileBucket>
	readonly sawChmCoverage: boolean
}

interface TreeSourceContext {
	readonly roadMask: RoadCarriagewayMask
	readonly forestPolygons: readonly IndexedPolygon[]
	readonly waterPolygons: readonly IndexedPolygon[]
	readonly buildingPolygons: readonly IndexedPolygon[]
	readonly pavedPolygons: readonly IndexedPolygon[]
	readonly scatterExclusionPolygons: readonly IndexedPolygon[]
	readonly chmCoveragePolygons: readonly IndexedPolygon[]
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

interface TreeSourceQueryMap {
	getCenter(): { readonly lat: number; readonly lng: number }
	getSource(id: string): unknown
	querySourceFeatures(
		sourceID: string,
		parameters?: Parameters<MapLibreMap["querySourceFeatures"]>[1]
	): ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>
}

function queryTreeSourceContext(map: TreeSourceQueryMap, treeSourceID: string | null): TreeSourceContext {
	const streetsSource = map.getSource(MailwomanStreetsTileSetID)
		? MailwomanStreetsTileSetID
		: map.getSource(MailwomanBaseTileSetID)
			? MailwomanBaseTileSetID
			: null

	const buildingsSource = map.getSource(MailwomanBuildingsTileSetID)
		? MailwomanBuildingsTileSetID
		: map.getSource(MailwomanBaseTileSetID)
			? MailwomanBaseTileSetID
			: null

	const roadFeatures = streetsSource ? map.querySourceFeatures(streetsSource, { sourceLayer: "roads" }) : []
	const roadMask = buildRoadCarriagewayMask(roadFeatures, map.getCenter().lat)

	// Prefer ESA WorldCover 10 m `landcover` whenever the nature tileset has loaded features.
	// OSM `landuse=forest` includes administrative boundaries that cover barren summits and rock.
	const natureLandcover = map.getSource(MailwomanNatureTileSetID)
		? map.querySourceFeatures(MailwomanNatureTileSetID, { sourceLayer: "landcover" })
		: []

	const natureForests = natureLandcover.filter((feature) => feature.properties["kind"] === "forest")

	const landuseForests =
		!natureLandcover.length && streetsSource
			? map.querySourceFeatures(streetsSource, {
					sourceLayer: "landuse",
					filter: ["in", ["get", "kind"], ["literal", ["forest", "wood"]]],
				})
			: []

	const pavedFeatures = streetsSource
		? map.querySourceFeatures(streetsSource, {
				sourceLayer: "landuse",
				filter: ["in", ["get", "kind"], ["literal", PAVED_LANDUSE_KINDS]],
			})
		: []

	const scatterExclusionFeatures = streetsSource
		? map.querySourceFeatures(streetsSource, {
				sourceLayer: "landuse",
				filter: ["in", ["get", "kind"], ["literal", NON_FOREST_SCATTER_KINDS]],
			})
		: []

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

	return {
		roadMask,
		forestPolygons: indexPolygons(natureLandcover.length ? natureForests : landuseForests),
		waterPolygons: indexPolygons(waterFeatures),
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
	}
): void {
	const { key, tx, ty, lon, lat, height, crown, leafType, recordCoord, isForest, preserveMeasuredSize = false } = input
	const [mx, my] = mercatorWorld(lon, lat)
	const lx = (mx * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT
	const ly = (my * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT
	const dedupKey = Math.round(lx) * TREE_TILE_EXTENT + Math.round(ly)

	let bucket = buckets.get(key)

	if (!bucket) {
		bucket = {
			seen: new Set<number>(),
			coords: [],
			archetypes: Array.from({ length: TREE_ARCHETYPE_COUNT }, () => []),
		}

		buckets.set(key, bucket)
	}

	if (bucket.seen.has(dedupKey)) return
	bucket.seen.add(dedupKey)

	if (recordCoord) {
		bucket.coords.push([lon, lat])
	}

	const cls = classifyTreeInstance(lon, lat, height, crown, leafType, isForest, preserveMeasuredSize)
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

/**
 * Queries loaded vector sources and stages all OSM and procedural forest trees for `missing` tiles.
 */
export function stageMissingTreeTiles(
	map: {
		getCenter(): { readonly lat: number; readonly lng: number }
		getSource(id: string): unknown
		querySourceFeatures(
			sourceID: string,
			parameters?: Parameters<MapLibreMap["querySourceFeatures"]>[1]
		): ReadonlyArray<Pick<MapGeoJSONFeature, "geometry" | "properties">>
	},
	treeSourceID: string | null,
	missing: ReadonlyMap<number, readonly [number, number]>
): StagedTilesResult {
	const context = queryTreeSourceContext(map, treeSourceID)

	const features = treeSourceID
		? map.querySourceFeatures(treeSourceID, {
				sourceLayer: "trees",
				filter: ["==", ["get", "kind"], "tree"],
			})
		: []

	const buckets = new Map<number, StagedTileBucket>()
	const tileWaterGrids = new Map<number, TilePolygonGrid>()
	const tileBuildingGrids = new Map<number, TilePolygonGrid>()
	const tileChmBuildingGrids = new Map<number, TilePolygonGrid>()
	const tilePavedGrids = new Map<number, TilePolygonGrid>()
	const tileForestGrids = new Map<number, TilePolygonGrid>()

	for (const [key, [tx, ty]] of missing) {
		const bounds = tileBoundsWGS84(TREE_TILE_ZOOM, tx, ty)
		tileWaterGrids.set(key, buildTilePolygonGrid(context.waterPolygons, bounds))

		tileBuildingGrids.set(
			key,
			buildTilePolygonGrid(context.buildingPolygons, bounds, EXPLICIT_BUILDING_CANOPY_SEARCH_METERS)
		)

		tileChmBuildingGrids.set(
			key,
			buildTilePolygonGrid(context.buildingPolygons, bounds, EXPLICIT_BUILDING_CANOPY_SEARCH_METERS)
		)

		tilePavedGrids.set(key, buildTilePolygonGrid(context.pavedPolygons, bounds, CHM_TREE_PAVED_CLEARANCE_METERS))

		tileForestGrids.set(key, buildTilePolygonGrid(context.forestPolygons, bounds))
	}

	for (const feature of features) {
		if (feature.geometry.type !== "Point") continue
		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const [mx, my] = mercatorWorld(lon, lat)
		const tx = Math.floor(mx * TREE_TILE_SCALE)
		const ty = Math.floor(my * TREE_TILE_SCALE)
		const key = tileNumericKey(tx, ty)

		if (!missing.has(key)) continue

		if (isPointOnRoadCarriageway(context.roadMask, lon, lat, EXPLICIT_TREE_ROAD_CLEARANCE_METERS)) continue

		if (queryTilePolygonGrid(tileWaterGrids.get(key)!, lon, lat)) continue

		const height = Number(feature.properties["height"])
		let crown = Number(feature.properties["crown_diameter"])

		if (!(height > 0 && crown > 0)) continue

		const isChm = feature.properties["source"] === "chm"
		const wallSearch = Math.min(EXPLICIT_BUILDING_CANOPY_SEARCH_METERS, crown * 0.5 + TREE_CANOPY_WALL_BUFFER_METERS)
		const activeBuildingGrid = isChm ? tileChmBuildingGrids.get(key)! : tileBuildingGrids.get(key)!
		const wallDist = nearestPolygonEdgeDistanceMeters(activeBuildingGrid, lon, lat, wallSearch)

		if (isChm) {
			if (wallDist <= CHM_TREE_BUILDING_CLEARANCE_METERS) continue

			if (queryTilePolygonGrid(tilePavedGrids.get(key)!, lon, lat, CHM_TREE_PAVED_CLEARANCE_METERS)) continue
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

		const isForest = isChm && queryTilePolygonGrid(tileForestGrids.get(key)!, lon, lat)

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
		})
	}

	for (const [key, [tx, ty]] of missing) {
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
		})

		for (const tree of scattered) {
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
			})
		}
	}

	return {
		buckets,
		sawChmCoverage: context.chmCoveragePolygons.length > 0,
	}
}
