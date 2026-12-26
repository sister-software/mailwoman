// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Vector-tile (MVT) geometry extraction and biogeographic foliage scatter for Earth-to-Blender exports.
 *
 * Extracts coastlines, class-partitioned surface roads, elevated bridges, piers,
 * and combined explicit/procedural tree and mangrove instances using Earth's
 * own `forest-scatter.ts` and `archetypes.ts`.
 */

import { paintedRoadWidthMeters } from "@mailwoman/cartographer/base/road-width"
import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import { metersPerDegreeAt } from "@mailwoman/spatial/distance"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import { arealPolygons, type ParsedGeometry } from "@mailwoman/spatial/geometries/polygon"
import type { LinearFeatureLike } from "@mailwoman/spatial/geometries/segments"
import { VectorTile } from "@mapbox/vector-tile"
import { PbfReader } from "pbf"

import { classifyHabitatFoliage, classifyTreeInstance, type FoliageHabitatKind } from "#scene/trees/archetypes"
import {
	FOREST_BUILDING_CANOPY_SEARCH_METERS,
	FOREST_PAVED_CLEARANCE_METERS,
	FOREST_ROAD_CLEARANCE_METERS,
	FOREST_WATER_CLEARANCE_METERS,
	scatterForestTreesForTile,
	scatterHabitatPointsForTile,
} from "#scene/trees/forest-scatter"
import { buildTilePolygonGrid, type IndexedPolygon, indexPolygons } from "#scene/trees/polygon-mask"
import { buildRoadCarriagewayMask, filterRoadMaskForBounds } from "#scene/trees/road-mask"

import { type ENUFrame, enuToGLTF, lngLatToENU } from "./enu.ts"
import type { GLBPrimitiveSpec } from "./glb-writer.ts"

const BRIDGE_DECK_ELEVATION_METERS = 5
const SURFACE_ROAD_ELEVATION_OFFSET_METERS = 0.15
const ROAD_SUBDIVIDE_MAX_METERS = 50
const COASTLINE_RIBBON_HALF_WIDTH_METERS = 0.6
const PIER_DEFAULT_WIDTH_METERS = 4
const TREE_MARKER_RADIUS_METERS = 0.25
const DEFAULT_OSM_TREE_HEIGHT = 8
const DEFAULT_OSM_TREE_CROWN = 5
const MIN_RIBBON_SEGMENT_METERS = 0.05
const MIN_POLYGON_VERTICES = 3
const HABITAT_MAX_POINTS_PER_TILE = 1200

/**
 * Road tier slot names for class-partitioned surface road primitives.
 */
export type SurfaceRoadSlot = "Expressway" | "National" | "Prefectural" | "Local" | "Service"

interface RibbonBuilder {
	readonly positions: number[]
	readonly normals: number[]
	readonly indices: number[]
}

function createRibbonBuilder(): RibbonBuilder {
	return { positions: [], normals: [], indices: [] }
}

function appendPolylineRibbon(
	builder: RibbonBuilder,
	pointsENU: ReadonlyArray<readonly [number, number, number]>,
	halfWidthM: number
): void {
	if (pointsENU.length < 2) return

	for (let i = 0; i < pointsENU.length - 1; i++) {
		const a = pointsENU[i]!
		const b = pointsENU[i + 1]!
		const dx = b[0] - a[0]
		const dy = b[1] - a[1]
		const len = Math.hypot(dx, dy)

		if (len < MIN_RIBBON_SEGMENT_METERS) continue

		const px = (-dy / len) * halfWidthM
		const py = (dx / len) * halfWidthM
		const base = builder.positions.length / 3

		const corners = [
			enuToGLTF(a[0] - px, a[1] - py, a[2]),
			enuToGLTF(a[0] + px, a[1] + py, a[2]),
			enuToGLTF(b[0] + px, b[1] + py, b[2]),
			enuToGLTF(b[0] - px, b[1] - py, b[2]),
		]

		const up = enuToGLTF(0, 0, 1)

		for (const c of corners) {
			builder.positions.push(c[0], c[1], c[2])
			builder.normals.push(up[0], up[1], up[2])
		}

		builder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
	}
}

function appendPolygonFan(builder: RibbonBuilder, ringENU: ReadonlyArray<readonly [number, number, number]>): void {
	if (ringENU.length < MIN_POLYGON_VERTICES) return

	const base = builder.positions.length / 3
	const up = enuToGLTF(0, 0, 1)

	for (const pt of ringENU) {
		const g = enuToGLTF(pt[0], pt[1], pt[2])
		builder.positions.push(g[0], g[1], g[2])
		builder.normals.push(up[0], up[1], up[2])
	}

	for (let i = 1; i < ringENU.length - 1; i++) {
		builder.indices.push(base, base + i, base + i + 1)
	}
}

function toRibbonPrimitive(builder: RibbonBuilder, materialIndex: number): GLBPrimitiveSpec | null {
	if (!builder.indices.length) return null

	return {
		materialIndex,
		positions: new Float32Array(builder.positions),
		normals: new Float32Array(builder.normals),
		indices: new Uint32Array(builder.indices),
	}
}

function classifySurfaceRoadSlot(props: Readonly<Record<string, unknown>>): SurfaceRoadSlot {
	const kind = String(props.kind ?? "")
	const detail = String(props.kind_detail ?? "")

	if (kind === "highway") return "Expressway"

	if (kind === "major_road") {
		if (detail === "trunk" || detail === "primary") return "National"

		if (detail === "secondary" || (detail === "tertiary" && props.ref != null)) return "Prefectural"
	}

	if (detail === "service") return "Service"

	return "Local"
}

/**
 * Decoded GeoJSON-like feature extracted from one MVT tile.
 */
interface ExtractedFeature {
	readonly geometry: ParsedGeometry
	readonly properties: Record<string, unknown>
}

function readLayerFeatures(bytes: Uint8Array, layerName: string, x: number, y: number, z: number): ExtractedFeature[] {
	const vt = new VectorTile(new PbfReader(bytes))
	const layer = vt.layers[layerName]

	if (!layer) return []

	const out: ExtractedFeature[] = []

	for (let i = 0; i < layer.length; i++) {
		const feature = layer.feature(i)
		const geo = feature.toGeoJSON(x, y, z)

		out.push({
			geometry: geo.geometry as ParsedGeometry,
			properties: (geo.properties ?? {}) as Record<string, unknown>,
		})
	}

	return out
}

function isNonUndergroundBuilding(props: Readonly<Record<string, unknown>>): boolean {
	if (props.is_underground === true) return false

	if (props.class === "train_station" && props.height == null) return false

	return true
}

/**
 * One biogeographically placed tree or habitat plant ready for Blender Geometry Nodes instancing.
 */
export interface ExportedTreeInstance {
	readonly lon: number
	readonly lat: number
	readonly archetypeID: number
	readonly crownM: number
	readonly heightM: number
	readonly yawRad: number
	readonly paletteIdx: number
}

/**
 * Extracted vector scene geometry ready for glTF 2.0 assembly.
 */
export interface ExtractedVectorScene {
	readonly coastline: GLBPrimitiveSpec | null
	readonly surfaceRoads: ReadonlyArray<{ readonly slot: SurfaceRoadSlot; readonly primitive: GLBPrimitiveSpec }>
	readonly bridges: GLBPrimitiveSpec | null
	readonly piers: GLBPrimitiveSpec | null
	readonly treesPrimitive: GLBPrimitiveSpec | null
	readonly treeCount: number
}

function buildTreeMarkersPrimitive(
	trees: readonly ExportedTreeInstance[],
	frame: ENUFrame,
	materialIndex: number,
	sampleElevation: (lonDeg: number, latDeg: number) => number
): GLBPrimitiveSpec | null {
	if (!trees.length) return null

	const positions: number[] = []
	const normals: number[] = []
	const indices: number[] = []
	const archetypeAttr: number[] = []
	const crownAttr: number[] = []
	const heightAttr: number[] = []
	const yawAttr: number[] = []
	const paletteAttr: number[] = []
	const up = enuToGLTF(0, 0, 1)

	for (const tree of trees) {
		const groundM = sampleElevation(tree.lon, tree.lat)
		const [e, n, u] = lngLatToENU(tree.lon, tree.lat, groundM, frame)
		const base = positions.length / 3

		const corners = [
			enuToGLTF(e, n + TREE_MARKER_RADIUS_METERS, u),
			enuToGLTF(e - TREE_MARKER_RADIUS_METERS, n - TREE_MARKER_RADIUS_METERS, u),
			enuToGLTF(e + TREE_MARKER_RADIUS_METERS, n - TREE_MARKER_RADIUS_METERS, u),
		]

		for (const c of corners) {
			positions.push(c[0], c[1], c[2])
			normals.push(up[0], up[1], up[2])
			archetypeAttr.push(tree.archetypeID)
			crownAttr.push(tree.crownM)
			heightAttr.push(tree.heightM)
			yawAttr.push(tree.yawRad)
			paletteAttr.push(tree.paletteIdx)
		}

		indices.push(base, base + 1, base + 2)
	}

	return {
		materialIndex,
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		indices: new Uint32Array(indices),
		customAttributes: [
			{ name: "_ARCHETYPE_ID", type: "SCALAR", values: new Float32Array(archetypeAttr) },
			{ name: "_CROWN_M", type: "SCALAR", values: new Float32Array(crownAttr) },
			{ name: "_HEIGHT_M", type: "SCALAR", values: new Float32Array(heightAttr) },
			{ name: "_YAW_RAD", type: "SCALAR", values: new Float32Array(yawAttr) },
			{ name: "_PALETTE_IDX", type: "SCALAR", values: new Float32Array(paletteAttr) },
		],
	}
}

function subdivideLngLatPolyline(
	line: ReadonlyArray<readonly number[]>,
	maxSegmentMeters: number,
	refLatDeg: number
): Array<readonly [number, number]> {
	if (line.length < 2) {
		return line.map(([lon, lat]) => [lon!, lat!] as const)
	}

	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt(refLatDeg)
	const out: Array<readonly [number, number]> = [[line[0]![0]!, line[0]![1]!]]

	for (let i = 0; i < line.length - 1; i++) {
		const aLon = line[i]![0]!
		const aLat = line[i]![1]!
		const bLon = line[i + 1]![0]!
		const bLat = line[i + 1]![1]!
		const distM = Math.hypot((bLon - aLon) * metersPerDegLon, (bLat - aLat) * metersPerDegLat)
		const steps = Math.max(1, Math.ceil(distM / maxSegmentMeters))

		for (let s = 1; s <= steps; s++) {
			const t = s / steps
			out.push([aLon + (bLon - aLon) * t, aLat + (bLat - aLat) * t])
		}
	}

	return out
}

function appendPierPolygons(
	builder: RibbonBuilder,
	geometry: ParsedGeometry,
	frame: ENUFrame,
	radiusMeters: number,
	sampleElevation: (lonDeg: number, latDeg: number) => number
): void {
	const polys = arealPolygons(geometry)

	if (!polys) return

	for (const poly of polys) {
		const outer = (poly[0] ?? []).map(([lon, lat]) =>
			lngLatToENU(lon!, lat!, Math.max(0.4, sampleElevation(lon!, lat!) + 0.4), frame)
		)

		if (outer.some(([e, n]) => Math.hypot(e, n) <= radiusMeters * 1.2)) {
			appendPolygonFan(builder, outer)
		}
	}
}

/**
 * Extracts coastlines, roads, bridges, piers, and combined explicit + procedural habitat
 * foliage from fetched split MVT tiles within `radiusMeters` of `frame`.
 */
export function extractVectorSceneFromTiles(params: {
	readonly frame: ENUFrame
	readonly radiusMeters: number
	readonly sampleElevation?: (lonDeg: number, latDeg: number) => number
	readonly materialIndices: {
		readonly coastline: number
		readonly expressway: number
		readonly national: number
		readonly prefectural: number
		readonly local: number
		readonly service: number
		readonly bridge: number
		readonly pier: number
		readonly trees: number
	}
	readonly geographyTiles: ReadonlyArray<{
		readonly z: number
		readonly x: number
		readonly y: number
		readonly bytes: Uint8Array
	}>
	readonly streetsTiles: ReadonlyArray<{
		readonly z: number
		readonly x: number
		readonly y: number
		readonly bytes: Uint8Array
	}>
	readonly buildingsTiles: ReadonlyArray<{
		readonly z: number
		readonly x: number
		readonly y: number
		readonly bytes: Uint8Array
	}>
	readonly natureTiles: ReadonlyArray<{
		readonly z: number
		readonly x: number
		readonly y: number
		readonly bytes: Uint8Array
	}>
	readonly treesTiles: ReadonlyArray<{
		readonly z: number
		readonly x: number
		readonly y: number
		readonly bytes: Uint8Array
	}>
}): ExtractedVectorScene {
	const { frame, radiusMeters, materialIndices } = params
	const sampleElevation = params.sampleElevation ?? (() => 0)
	const coastlineBuilder = createRibbonBuilder()
	const bridgesBuilder = createRibbonBuilder()
	const piersBuilder = createRibbonBuilder()

	const surfaceBuilders: Record<SurfaceRoadSlot, RibbonBuilder> = {
		Expressway: createRibbonBuilder(),
		National: createRibbonBuilder(),
		Prefectural: createRibbonBuilder(),
		Local: createRibbonBuilder(),
		Service: createRibbonBuilder(),
	}

	const waterPolys: IndexedPolygon[] = []
	const buildingPolys: IndexedPolygon[] = []
	const pavedPolys: IndexedPolygon[] = []
	const forestPolys: IndexedPolygon[] = []
	const mangrovePolys: IndexedPolygon[] = []
	const wetlandPolys: IndexedPolygon[] = []
	const scrubPolys: IndexedPolygon[] = []
	const roadLinearFeatures: LinearFeatureLike[] = []
	const explicitTrees: ExportedTreeInstance[] = []
	const explicitCoords: Array<readonly [number, number]> = []

	const projectRingFixed = (ring: ReadonlyArray<readonly number[]>, elevationM: number) =>
		ring.map(([lon, lat]) => lngLatToENU(lon!, lat!, elevationM, frame))

	const projectRingSeated = (
		ring: ReadonlyArray<readonly number[]>,
		elevationFor: (lonDeg: number, latDeg: number) => number
	) => ring.map(([lon, lat]) => lngLatToENU(lon!, lat!, elevationFor(lon!, lat!), frame))

	const ringInRadius = (pts: ReadonlyArray<readonly [number, number, number]>): boolean =>
		pts.some(([e, n]) => Math.hypot(e, n) <= radiusMeters * 1.2)

	// 1. Water & coastline rings from geography tiles.
	for (const tile of params.geographyTiles) {
		const waterFeats = readLayerFeatures(tile.bytes, "water", tile.x, tile.y, tile.z)
		waterPolys.push(...indexPolygons(waterFeats))

		for (const feat of waterFeats) {
			const polys = arealPolygons(feat.geometry)

			if (!polys) continue

			for (const poly of polys) {
				const outer = projectRingFixed(poly[0] ?? [], 0.05)

				if (ringInRadius(outer)) {
					appendPolylineRibbon(coastlineBuilder, outer, COASTLINE_RIBBON_HALF_WIDTH_METERS)
				}
			}
		}
	}

	// 2. Streets: roads, bridges, piers, and paved landuse.
	for (const tile of params.streetsTiles) {
		const roadFeats = readLayerFeatures(tile.bytes, "roads", tile.x, tile.y, tile.z)
		const landuseFeats = readLayerFeatures(tile.bytes, "landuse", tile.x, tile.y, tile.z)

		for (const feat of landuseFeats) {
			const kind = String(feat.properties.kind ?? "")

			if (kind === "pier") {
				appendPierPolygons(piersBuilder, feat.geometry, frame, radiusMeters, sampleElevation)
			} else if (kind === "pedestrian" || kind === "parking" || kind === "industrial") {
				pavedPolys.push(...indexPolygons([feat]))
			}
		}

		for (const feat of roadFeats) {
			const props = feat.properties
			roadLinearFeatures.push({ geometry: feat.geometry, properties: props })

			if (props.is_tunnel) continue

			const lines = linearPolylines(feat.geometry) ?? []

			const isPierLine = props.kind === "path" && props.kind_detail === "pier"
			const isBridge = Boolean(props.is_bridge)
			const widthM = isPierLine ? PIER_DEFAULT_WIDTH_METERS : Math.max(3, paintedRoadWidthMeters(props))
			const slot = classifySurfaceRoadSlot(props)

			for (const line of lines) {
				const subdivided =
					!isPierLine && !isBridge
						? subdivideLngLatPolyline(line, ROAD_SUBDIVIDE_MAX_METERS, frame.origin.latDeg)
						: line

				const pts = projectRingSeated(subdivided, (lon, lat) => {
					const groundM = sampleElevation(lon, lat)

					if (isBridge) return groundM + BRIDGE_DECK_ELEVATION_METERS

					if (isPierLine) return Math.max(0.4, groundM + 0.4)

					return groundM + SURFACE_ROAD_ELEVATION_OFFSET_METERS
				})

				if (!ringInRadius(pts)) continue

				if (isPierLine) {
					appendPolylineRibbon(piersBuilder, pts, widthM * 0.5)
				} else if (isBridge) {
					appendPolylineRibbon(bridgesBuilder, pts, widthM * 0.5)
				} else {
					appendPolylineRibbon(surfaceBuilders[slot], pts, widthM * 0.5)
				}
			}
		}
	}

	// 3. Building footprints (excluding underground structures per NON_UNDERGROUND_BUILDING_FILTER).
	for (const tile of params.buildingsTiles) {
		const bldFeats = readLayerFeatures(tile.bytes, "buildings", tile.x, tile.y, tile.z).filter((f) =>
			isNonUndergroundBuilding(f.properties)
		)

		buildingPolys.push(...indexPolygons(bldFeats))
	}

	// 4. Nature landcover polygons (forest, mangrove, wetland, scrub).
	for (const tile of params.natureTiles) {
		const landcover = readLayerFeatures(tile.bytes, "landcover", tile.x, tile.y, tile.z)

		for (const feat of landcover) {
			const kind = String(feat.properties.kind ?? "")
			const indexed = indexPolygons([feat])

			if (kind === "forest" || kind === "wood") {
				forestPolys.push(...indexed)
			} else if (kind === "mangrove") {
				mangrovePolys.push(...indexed)
			} else if (kind === "wetland") {
				wetlandPolys.push(...indexed)
			} else if (kind === "scrub") {
				scrubPolys.push(...indexed)
			}
		}
	}

	// 5. Explicit OSM/CHM tree points from trees tiles.
	for (const tile of params.treesTiles) {
		const treeFeats = readLayerFeatures(tile.bytes, "trees", tile.x, tile.y, tile.z)

		for (const feat of treeFeats) {
			if (feat.geometry.type !== "Point") continue

			const [lon, lat] = feat.geometry.coordinates as [number, number]
			const [e, n] = lngLatToENU(lon, lat, 0, frame)

			if (Math.hypot(e, n) > radiusMeters) continue

			const rawHeight = Number(feat.properties.height)
			const rawCrown = Number(feat.properties.crown_diameter)
			const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : DEFAULT_OSM_TREE_HEIGHT
			const crown = Number.isFinite(rawCrown) && rawCrown > 0 ? rawCrown : DEFAULT_OSM_TREE_CROWN

			const leaf =
				feat.properties.leaf_type === "needleleaved"
					? "needleleaved"
					: feat.properties.leaf_type === "broadleaved"
						? "broadleaved"
						: null

			const cls = classifyTreeInstance(lon, lat, height, crown, leaf, false, false, false)

			explicitCoords.push([lon, lat])

			explicitTrees.push({
				lon,
				lat,
				archetypeID: cls.archetype,
				crownM: crown * cls.crownScale,
				heightM: height * cls.heightScale,
				yawRad: cls.yawRadians,
				paletteIdx: cls.paletteIndex,
			})
		}
	}

	// 6. Procedural forest + mangrove + wetland + scrub scatter across covering z15 tiles.
	const roadMask = buildRoadCarriagewayMask(roadLinearFeatures, frame.origin.latDeg)
	const scatterTiles = params.treesTiles.length ? params.treesTiles : params.natureTiles
	const allTrees: ExportedTreeInstance[] = [...explicitTrees]

	for (const tile of scatterTiles) {
		const scatteredForest = scatterForestTreesForTile({
			tx: tile.x,
			ty: tile.y,
			zoom: tile.z,
			forestPolygons: forestPolys,
			waterPolygons: waterPolys,
			buildingPolygons: buildingPolys,
			pavedPolygons: pavedPolys,
			roadMask,
			existingTrees: explicitCoords,
		})

		for (const item of scatteredForest) {
			const [e, n] = lngLatToENU(item.lon, item.lat, 0, frame)

			if (Math.hypot(e, n) > radiusMeters) continue

			const cls = classifyTreeInstance(item.lon, item.lat, item.height, item.crown, null, true, false, false)

			allTrees.push({
				lon: item.lon,
				lat: item.lat,
				archetypeID: cls.archetype,
				crownM: item.crown * cls.crownScale,
				heightM: item.height * cls.heightScale,
				yawRad: cls.yawRadians,
				paletteIdx: cls.paletteIndex,
			})
		}

		const bounds = tileBoundsWGS84(tile.z, tile.x, tile.y)
		const waterGrid = buildTilePolygonGrid(waterPolys, bounds, FOREST_WATER_CLEARANCE_METERS)
		const buildingGrid = buildTilePolygonGrid(buildingPolys, bounds, FOREST_BUILDING_CANOPY_SEARCH_METERS)
		const pavedGrid = buildTilePolygonGrid(pavedPolys, bounds, FOREST_PAVED_CLEARANCE_METERS)
		const tileRoadMask = filterRoadMaskForBounds(roadMask, bounds, FOREST_ROAD_CLEARANCE_METERS)

		const habitatConfigs: ReadonlyArray<{
			readonly kind: FoliageHabitatKind
			readonly polys: readonly IndexedPolygon[]
			readonly salt: number
			readonly cellM: number
			readonly occ: number
			readonly excludeWater: boolean
		}> = [
			{ kind: "mangrove", polys: mangrovePolys, salt: 101, cellM: 15, occ: 0.75, excludeWater: false },
			{ kind: "wetland", polys: wetlandPolys, salt: 211, cellM: 16, occ: 0.5, excludeWater: false },
			{ kind: "scrub", polys: scrubPolys, salt: 307, cellM: 16, occ: 0.55, excludeWater: true },
		]

		for (const cfg of habitatConfigs) {
			if (!cfg.polys.length) continue

			const habitatGrid = buildTilePolygonGrid(cfg.polys, bounds)

			const pts = scatterHabitatPointsForTile({
				tx: tile.x,
				ty: tile.y,
				zoom: tile.z,
				seedSalt: cfg.salt,
				cellMeters: cfg.cellM,
				occupancy: cfg.occ,
				maxPoints: HABITAT_MAX_POINTS_PER_TILE,
				excludeWater: cfg.excludeWater,
				habitatGrid,
				waterGrid,
				buildingGrid,
				pavedGrid,
				tileRoadMask,
			})

			for (const pt of pts) {
				const [e, n] = lngLatToENU(pt.lon, pt.lat, 0, frame)

				if (Math.hypot(e, n) > radiusMeters) continue

				const cls = classifyHabitatFoliage(cfg.kind, pt.lon, pt.lat)

				allTrees.push({
					lon: pt.lon,
					lat: pt.lat,
					archetypeID: cls.archetype,
					crownM: cls.crown,
					heightM: cls.height,
					yawRad: cls.yawRadians,
					paletteIdx: cls.paletteIndex,
				})
			}
		}
	}

	const treesPrimitive = buildTreeMarkersPrimitive(allTrees, frame, materialIndices.trees, sampleElevation)

	const slotToMat: Record<SurfaceRoadSlot, number> = {
		Expressway: materialIndices.expressway,
		National: materialIndices.national,
		Prefectural: materialIndices.prefectural,
		Local: materialIndices.local,
		Service: materialIndices.service,
	}

	const surfaceRoads = (Object.keys(surfaceBuilders) as SurfaceRoadSlot[])
		.map((slot) => {
			const prim = toRibbonPrimitive(surfaceBuilders[slot], slotToMat[slot])

			return prim ? { slot, primitive: prim } : null
		})
		.filter(
			(entry): entry is { readonly slot: SurfaceRoadSlot; readonly primitive: GLBPrimitiveSpec } => entry !== null
		)

	return {
		coastline: toRibbonPrimitive(coastlineBuilder, materialIndices.coastline),
		surfaceRoads,
		bridges: toRibbonPrimitive(bridgesBuilder, materialIndices.bridge),
		piers: toRibbonPrimitive(piersBuilder, materialIndices.pier),
		treesPrimitive,
		treeCount: allTrees.length,
	}
}
