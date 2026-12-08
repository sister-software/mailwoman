// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tile-level building staging, tile-boundary deduplication, and mesh assembly
 *   for the WebGL2 vector buildings layer.
 */

import { BUILDING_MODELED_STATE } from "@mailwoman/cartographer/base/buildings"
import landmarkList from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { type Landmark, landmarkCovering } from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"

import { mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	groundUnsupportedBuildingParts,
	resolveBlockBuildingColors,
} from "./occlusion.ts"
import { appendExtrudedPolygon, BUILDING_TILE_EXTENT, resolveBuildingColors } from "./triangulate.ts"

const DEFAULT_BUILDING_HEIGHT = 10
const MIN_EXTRUDED_HEIGHT_METERS = 0.05
const MIN_RING_VERTICES = 3
const ROOF_HEIGHT_JITTER_STEP_METERS = 0.001
const ROOF_HEIGHT_JITTER_BUCKETS = 17
const ROOF_HEIGHT_JITTER_CENTER = 8
const LANDMARKS = landmarkList as Landmark[]

interface SourceTileCell {
	readonly x: number
	readonly y: number
	readonly z: number
}

interface PendingTileBuilding {
	readonly rings: ReadonlyArray<ReadonlyArray<readonly number[]>>
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly clipBounds?: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
	readonly overlapArea: number
	baseM: number
	readonly topM: number
	readonly candidate: BlockColorCandidate
	readonly prism: BuildingOcclusionPrism
}

/**
 * Assembled CPU-side vertex/index buffers and occlusion prisms ready for WebGL2 upload.
 */
export interface StagedTileMesh {
	readonly vertices: number[]
	readonly indices: number[]
	readonly prisms: BuildingOcclusionPrism[]
	buildingCount: number
}

interface TileStageBucket {
	readonly byFeature: Map<string, number>
	readonly pending: PendingTileBuilding[]
}

/**
 * Packs a tile coordinate `(x, y, zoom)` into a unique safe-integer map key through z19.
 */
export function buildingTileKey(x: number, y: number, zoom: number): number {
	return (zoom * 524_288 + x) * 524_288 + y
}

function featureRoofJitter(featureKey: string | null): number {
	let idHash = 0

	if (featureKey) {
		for (let ci = 0; ci < featureKey.length; ci++) {
			idHash = (idHash * 31 + (featureKey.codePointAt(ci) ?? 0)) | 0
		}
	}

	return ((Math.abs(idHash) % ROOF_HEIGHT_JITTER_BUCKETS) - ROOF_HEIGHT_JITTER_CENTER) * ROOF_HEIGHT_JITTER_STEP_METERS
}

interface ParsedBuildingFeature {
	readonly polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly number[]>>>
	readonly baseM: number
	readonly rawTopM: number
	readonly topM: number
	readonly featureKey: string | null
	readonly sourceTile: SourceTileCell | null
	readonly hasExplicitColor: boolean
	readonly commercialTint: number | null
	readonly districtTint: number | null
	readonly wall: readonly [number, number, number]
	readonly roof: readonly [number, number, number]
}

type QueriedSourceFeature = ReturnType<MapLibreMap["querySourceFeatures"]>[number] & {
	readonly tile?: { readonly x?: number; readonly y?: number; readonly z?: number }
}

function parseBuildingFeature(
	map: MapLibreMap,
	sourceID: string,
	feature: QueriedSourceFeature
): ParsedBuildingFeature | null {
	const geom = feature.geometry

	if (geom.type !== "Polygon" && geom.type !== "MultiPolygon") return null

	if (feature.id != null) {
		const state = map.getFeatureState({ source: sourceID, sourceLayer: "buildings", id: feature.id }) as Record<
			string,
			unknown
		>

		if (state[BUILDING_MODELED_STATE]) return null
	}

	const props = feature.properties
	const baseRaw = Number(props["min_height"])
	const baseM = Number.isFinite(baseRaw) && baseRaw > 0 ? baseRaw : 0
	const heightRaw = Number(props["height"])
	const rawTopM = Number.isFinite(heightRaw) && heightRaw > 0 ? heightRaw : baseM + DEFAULT_BUILDING_HEIGHT

	if (rawTopM <= baseM + MIN_EXTRUDED_HEIGHT_METERS) return null

	const polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly number[]>>> =
		geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates

	const { wall, roof } = resolveBuildingColors(props)
	const facadeRaw = typeof props["facade_color"] === "string" ? props["facade_color"].trim() : ""
	const roofRaw = typeof props["roof_color"] === "string" ? props["roof_color"].trim() : ""
	const hasExplicitColor = facadeRaw.startsWith("#") || roofRaw.startsWith("#")
	const commercialRaw = Number(props["commercial_tint"])
	const commercialTint = Number.isInteger(commercialRaw) && commercialRaw >= 0 ? commercialRaw : null
	const districtRaw = Number(props["district"])
	const districtTint = Number.isInteger(districtRaw) && districtRaw >= 0 ? districtRaw : null
	const featureKey = feature.id != null ? String(feature.id) : null
	const topM = Math.max(baseM + MIN_EXTRUDED_HEIGHT_METERS, rawTopM + featureRoofJitter(featureKey))

	const tileMeta = feature.tile

	const sourceTile: SourceTileCell | null =
		tileMeta && typeof tileMeta.x === "number" && typeof tileMeta.y === "number" && typeof tileMeta.z === "number"
			? { x: tileMeta.x, y: tileMeta.y, z: tileMeta.z }
			: null

	return {
		polygons,
		baseM,
		rawTopM,
		topM,
		featureKey,
		sourceTile,
		hasExplicitColor,
		commercialTint,
		districtTint,
		wall,
		roof,
	}
}

function stagePolygonIntoTiles(
	poly: ReadonlyArray<ReadonlyArray<readonly number[]>>,
	parsed: ParsedBuildingFeature,
	tileZoom: number,
	scale: number,
	missing: ReadonlyMap<number, [number, number]>,
	buckets: Map<number, TileStageBucket>
): void {
	const outer = poly[0]

	if (!outer || outer.length < MIN_RING_VERTICES) return

	let sumLon = 0
	let sumLat = 0
	const n = outer.length > 1 ? outer.length - 1 : outer.length
	const ringMercator = new Float64Array(n * 2)
	let minMX = Infinity
	let minMY = Infinity
	let maxMX = -Infinity
	let maxMY = -Infinity

	for (let i = 0; i < n; i++) {
		const lon = outer[i]![0]!
		const lat = outer[i]![1]!
		sumLon += lon
		sumLat += lat
		const [pmx, pmy] = mercatorWorld(lon, lat)
		ringMercator[i * 2] = pmx
		ringMercator[i * 2 + 1] = pmy
		minMX = Math.min(minMX, pmx)
		minMY = Math.min(minMY, pmy)
		maxMX = Math.max(maxMX, pmx)
		maxMY = Math.max(maxMY, pmy)
	}

	const cLon = sumLon / n
	const cLat = sumLat / n

	if (landmarkCovering(LANDMARKS, cLon, cLat)) return

	const srcTile = parsed.sourceTile
	const srcScale = srcTile ? 2 ** srcTile.z : scale
	const cellMinMX = srcTile ? srcTile.x / srcScale : minMX
	const cellMaxMX = srcTile ? (srcTile.x + 1) / srcScale : maxMX
	const cellMinMY = srcTile ? srcTile.y / srcScale : minMY
	const cellMaxMY = srcTile ? (srcTile.y + 1) / srcScale : maxMY

	const startTX = Math.floor(Math.max(minMX, cellMinMX) * scale)
	const endTX = Math.floor(Math.min(maxMX, cellMaxMX) * scale)
	const startTY = Math.floor(Math.max(minMY, cellMinMY) * scale)
	const endTY = Math.floor(Math.min(maxMY, cellMaxMY) * scale)

	const touchesTileEdge = srcTile
		? minMX < cellMinMX || maxMX > cellMaxMX || minMY < cellMinMY || maxMY > cellMaxMY
		: startTX !== endTX || startTY !== endTY

	const cellSuffix = srcTile ? `:${srcTile.z}/${srcTile.x}/${srcTile.y}` : ""

	const dedup = parsed.featureKey
		? `${parsed.featureKey}${cellSuffix}:${Math.round(parsed.baseM * 10)}:${Math.round(parsed.rawTopM * 10)}`
		: `${Math.round(cLon * 1e6)}:${Math.round(cLat * 1e6)}${cellSuffix}:${Math.round(parsed.baseM * 10)}:${Math.round(parsed.rawTopM * 10)}`

	for (let tx = startTX; tx <= endTX; tx++) {
		for (let ty = startTY; ty <= endTY; ty++) {
			const key = buildingTileKey(tx, ty, tileZoom)

			if (!missing.has(key)) continue

			const clipMinMX = Math.max(tx / scale, cellMinMX)
			const clipMaxMX = Math.min((tx + 1) / scale, cellMaxMX)
			const clipMinMY = Math.max(ty / scale, cellMinMY)
			const clipMaxMY = Math.min((ty + 1) / scale, cellMaxMY)
			const overlapW = Math.min(maxMX, clipMaxMX) - Math.max(minMX, clipMinMX)
			const overlapH = Math.min(maxMY, clipMaxMY) - Math.max(minMY, clipMinMY)

			if (overlapW <= 0 || overlapH <= 0) continue

			let bucket = buckets.get(key)

			if (!bucket) {
				bucket = { byFeature: new Map<string, number>(), pending: [] }
				buckets.set(key, bucket)
			}

			const clipBounds = {
				minX: (clipMinMX * scale - tx) * BUILDING_TILE_EXTENT,
				minY: (clipMinMY * scale - ty) * BUILDING_TILE_EXTENT,
				maxX: (clipMaxMX * scale - tx) * BUILDING_TILE_EXTENT,
				maxY: (clipMaxMY * scale - ty) * BUILDING_TILE_EXTENT,
			}

			const minTX = Math.max(clipBounds.minX, (minMX * scale - tx) * BUILDING_TILE_EXTENT)
			const minTY = Math.max(clipBounds.minY, (minMY * scale - ty) * BUILDING_TILE_EXTENT)
			const maxTX = Math.min(clipBounds.maxX, (maxMX * scale - tx) * BUILDING_TILE_EXTENT)
			const maxTY = Math.min(clipBounds.maxY, (maxMY * scale - ty) * BUILDING_TILE_EXTENT)
			const overlapArea = overlapW * overlapH

			const entry: PendingTileBuilding = {
				rings: poly,
				tx,
				ty,
				scale,
				clipBounds,
				minX: minTX,
				minY: minTY,
				maxX: maxTX,
				maxY: maxTY,
				overlapArea,
				baseM: parsed.baseM,
				topM: parsed.topM,
				candidate: {
					minX: minTX,
					minY: minTY,
					maxX: maxTX,
					maxY: maxTY,
					hasExplicitColor: parsed.hasExplicitColor,
					commercialTint: parsed.commercialTint,
					districtTint: parsed.districtTint,
					wall: parsed.wall,
					roof: parsed.roof,
					featureKey: parsed.featureKey,
					touchesTileEdge,
				},
				prism: {
					minX: minMX,
					minY: minMY,
					maxX: maxMX,
					maxY: maxMY,
					baseM: parsed.baseM,
					topM: parsed.topM,
					ring: ringMercator,
				},
			}

			const prevIndex = bucket.byFeature.get(dedup)

			if (prevIndex != null) {
				if (overlapArea > bucket.pending[prevIndex]!.overlapArea) {
					bucket.pending[prevIndex] = entry
				}

				continue
			}

			bucket.byFeature.set(dedup, bucket.pending.length)
			bucket.pending.push(entry)
		}
	}
}

/**
 * Queries vector-tile `buildings` features for all missing tiles, grounds orphaned floating
 * `building_part` features, resolves pocket and tile-boundary colors, and extrudes clipped tile meshes.
 */
export function buildMissingBuildingTileMeshes(
	map: MapLibreMap,
	sourceID: string,
	tileZoom: number,
	missing: ReadonlyMap<number, [number, number]>
): Map<number, StagedTileMesh> {
	const scale = 2 ** tileZoom
	const features = map.querySourceFeatures(sourceID, { sourceLayer: "buildings" })
	const buckets = new Map<number, TileStageBucket>()

	for (const feature of features) {
		const parsed = parseBuildingFeature(map, sourceID, feature)

		if (!parsed) continue

		for (const poly of parsed.polygons) {
			stagePolygonIntoTiles(poly, parsed, tileZoom, scale, missing, buckets)
		}
	}

	const meshes = new Map<number, StagedTileMesh>()

	for (const [key, [, y]] of missing) {
		const bucket = buckets.get(key)

		if (!bucket || !bucket.pending.length) continue

		groundUnsupportedBuildingParts(bucket.pending)

		const unitMeters = tileUnitMeters(y, tileZoom, BUILDING_TILE_EXTENT)

		const resolvedColors = resolveBlockBuildingColors(
			bucket.pending.map((item) => item.candidate),
			unitMeters
		)

		const staged: StagedTileMesh = {
			vertices: [],
			indices: [],
			prisms: [],
			buildingCount: 0,
		}

		for (let i = 0; i < bucket.pending.length; i++) {
			const item = bucket.pending[i]!
			const colors = resolvedColors[i]!

			staged.buildingCount++
			staged.prisms.push({ ...item.prism, baseM: item.baseM })

			appendExtrudedPolygon(staged, {
				rings: item.rings,
				tx: item.tx,
				ty: item.ty,
				scale: item.scale,
				baseM: item.baseM,
				topM: item.topM,
				wallRGB: colors.wall,
				roofRGB: colors.roof,
				...(item.clipBounds ? { clipBounds: item.clipBounds } : {}),
			})
		}

		if (staged.indices.length) {
			meshes.set(key, staged)
		}
	}

	return meshes
}
