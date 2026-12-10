// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tile-level building staging, tile-boundary deduplication, and mesh assembly
 *   for the WebGL2 vector buildings layer.
 */

import { BUILDING_MODELED_STATE } from "@mailwoman/cartographer/base/buildings"
import landmarkList from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import plateauTilesets from "@mailwoman/structures/data/plateau-tilesets.json" with { type: "json" }
import { electedPlateauTilesets, type PlateauTileset, plateauTilesetsInView } from "@mailwoman/structures/jp/plateau"
import { type Landmark, landmarkCovering } from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"

import { PRODUCTION_CONFIG } from "#config"
import { isPlateauImageryEnabled } from "#runtime/basemap/sources"

import { mercatorWorld } from "../mercator-world.ts"
import type { BlockColorCandidate, BuildingOcclusionPrism } from "./occlusion.ts"
import { BUILDING_TILE_EXTENT, resolveBuildingColors } from "./triangulate.ts"

const DEFAULT_BUILDING_HEIGHT = 10
const MIN_EXTRUDED_HEIGHT_METERS = 0.05
const MIN_RING_VERTICES = 3
const ROOF_HEIGHT_JITTER_STEP_METERS = 0.016
const ROOF_HEIGHT_JITTER_BUCKETS = 9
const ROOF_HEIGHT_JITTER_CENTER = 4
const TILE_EDGE_TOUCH_FRACTION = 0.002
const PRISM_MIN_TILE_ZOOM = 15
const LANDMARKS = landmarkList as Landmark[]
const CITY_MODELS = electedPlateauTilesets(plateauTilesets as PlateauTileset[])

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
 * Staged per-tile building records waiting for off-thread color resolution and mesh extrusion.
 */
export interface TileStageBucket {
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
	readonly buildingID: string | null
	readonly isPart: boolean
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
	feature: QueriedSourceFeature,
	checkModeledState: boolean
): ParsedBuildingFeature | null {
	const geom = feature.geometry

	if (geom.type !== "Polygon" && geom.type !== "MultiPolygon") return null

	if (checkModeledState && feature.id != null) {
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
	const buildingIDRaw = typeof props["building_id"] === "string" ? props["building_id"].trim() : ""
	const buildingID = buildingIDRaw.length ? buildingIDRaw : null
	const isPart = props["kind"] === "building_part" || baseM > 0
	const topM = Math.max(baseM + MIN_EXTRUDED_HEIGHT_METERS, rawTopM + featureRoofJitter(featureKey))

	return {
		polygons,
		baseM,
		rawTopM,
		topM,
		featureKey,
		buildingID,
		isPart,
		hasExplicitColor,
		commercialTint,
		districtTint,
		wall,
		roof,
	}
}

function stagePolygonIntoTile(
	poly: ReadonlyArray<ReadonlyArray<readonly number[]>>,
	parsed: ParsedBuildingFeature,
	tx: number,
	ty: number,
	tz: number,
	buckets: Map<number, TileStageBucket>
): void {
	const outer = poly[0]

	if (!outer || outer.length < MIN_RING_VERTICES) return

	const scale = 2 ** tz
	let sumLon = 0
	let sumLat = 0
	const n = outer.length > 1 ? outer.length - 1 : outer.length
	const retainPrism = tz >= PRISM_MIN_TILE_ZOOM
	const ringMercator = retainPrism ? new Float64Array(n * 2) : null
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

		if (ringMercator) {
			ringMercator[i * 2] = pmx
			ringMercator[i * 2 + 1] = pmy
		}

		minMX = Math.min(minMX, pmx)
		minMY = Math.min(minMY, pmy)
		maxMX = Math.max(maxMX, pmx)
		maxMY = Math.max(maxMY, pmy)
	}

	const cLon = sumLon / n
	const cLat = sumLat / n

	if (landmarkCovering(LANDMARKS, cLon, cLat)) return

	const cellMinMX = tx / scale
	const cellMaxMX = (tx + 1) / scale
	const cellMinMY = ty / scale
	const cellMaxMY = (ty + 1) / scale
	const overlapW = Math.min(maxMX, cellMaxMX) - Math.max(minMX, cellMinMX)
	const overlapH = Math.min(maxMY, cellMaxMY) - Math.max(minMY, cellMinMY)

	if (overlapW <= 0 || overlapH <= 0) return

	const edgeTol = (cellMaxMX - cellMinMX) * TILE_EDGE_TOUCH_FRACTION

	const touchesTileEdge =
		minMX <= cellMinMX + edgeTol ||
		maxMX >= cellMaxMX - edgeTol ||
		minMY <= cellMinMY + edgeTol ||
		maxMY >= cellMaxMY - edgeTol

	const key = buildingTileKey(tx, ty, tz)

	const dedup = parsed.featureKey
		? `${parsed.featureKey}:${tz}/${tx}/${ty}:${Math.round(parsed.baseM * 10)}:${Math.round(parsed.rawTopM * 10)}`
		: `${Math.round(cLon * 1e6)}:${Math.round(cLat * 1e6)}:${tz}/${tx}/${ty}:${Math.round(parsed.baseM * 10)}:${Math.round(parsed.rawTopM * 10)}`

	let bucket = buckets.get(key)

	if (!bucket) {
		bucket = { byFeature: new Map<string, number>(), pending: [] }
		buckets.set(key, bucket)
	}

	const clipBounds = {
		minX: 0,
		minY: 0,
		maxX: BUILDING_TILE_EXTENT,
		maxY: BUILDING_TILE_EXTENT,
	}

	const minTX = Math.max(0, (minMX * scale - tx) * BUILDING_TILE_EXTENT)
	const minTY = Math.max(0, (minMY * scale - ty) * BUILDING_TILE_EXTENT)
	const maxTX = Math.min(BUILDING_TILE_EXTENT, (maxMX * scale - tx) * BUILDING_TILE_EXTENT)
	const maxTY = Math.min(BUILDING_TILE_EXTENT, (maxMY * scale - ty) * BUILDING_TILE_EXTENT)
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
			isPart: parsed.isPart,
			buildingID: parsed.buildingID,
		},
		prism: {
			minX: minMX,
			minY: minMY,
			maxX: maxMX,
			maxY: maxMY,
			baseM: parsed.baseM,
			topM: parsed.topM,
			ring: ringMercator ?? new Float64Array(0),
			isPart: parsed.isPart,
		},
	}

	const prevIndex = bucket.byFeature.get(dedup)

	if (prevIndex != null) {
		if (overlapArea > bucket.pending[prevIndex]!.overlapArea) {
			bucket.pending[prevIndex] = entry
		}

		return
	}

	bucket.byFeature.set(dedup, bucket.pending.length)
	bucket.pending.push(entry)
}

/**
 * Queries vector-tile `buildings` features once and partitions records into per-tile
 * buckets for the requested missing canonical `(x, y, z)` tiles.
 */
export function collectMissingBuildingBuckets(
	map: MapLibreMap,
	sourceID: string,
	missing: ReadonlyMap<number, readonly [number, number, number]>
): Map<number, TileStageBucket> {
	const bounds = map.getBounds()

	const checkModeledState =
		isPlateauImageryEnabled(PRODUCTION_CONFIG) &&
		plateauTilesetsInView(CITY_MODELS, [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()])
			.length > 0

	const features = map.querySourceFeatures(sourceID, { sourceLayer: "buildings" })
	const buckets = new Map<number, TileStageBucket>()
	const fallbackZooms: number[] = []
	const seenZooms = new Set<number>()

	for (const coords of missing.values()) {
		if (!seenZooms.has(coords[2])) {
			seenZooms.add(coords[2])
			fallbackZooms.push(coords[2])
		}
	}

	const maxMissingZoom = Math.max(...fallbackZooms, 0)

	for (const feature of features) {
		const tileMeta = (feature as QueriedSourceFeature).tile

		if (
			tileMeta &&
			typeof tileMeta.x === "number" &&
			typeof tileMeta.y === "number" &&
			typeof tileMeta.z === "number"
		) {
			// Skip already-resident tiles before reading `feature.geometry`, which lazily decodes protobuf coordinates.
			const shift = tileMeta.z > maxMissingZoom ? tileMeta.z - maxMissingZoom : 0
			const tx = shift > 0 ? tileMeta.x >> shift : tileMeta.x
			const ty = shift > 0 ? tileMeta.y >> shift : tileMeta.y
			const tz = shift > 0 ? maxMissingZoom : tileMeta.z
			const key = buildingTileKey(tx, ty, tz)

			if (!missing.has(key)) continue

			const parsed = parseBuildingFeature(map, sourceID, feature, checkModeledState)

			if (!parsed) continue

			for (const poly of parsed.polygons) {
				stagePolygonIntoTile(poly, parsed, tx, ty, tz, buckets)
			}

			continue
		}

		const geom = feature.geometry

		if (geom.type !== "Polygon" && geom.type !== "MultiPolygon") continue

		const polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly number[]>>> =
			geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates

		// Reject features whose polygons fall entirely inside already-resident tiles
		// before calling `getFeatureState` and color parsing.
		let parsed: ParsedBuildingFeature | null | undefined

		for (const poly of polygons) {
			const outer = poly[0]

			if (!outer || outer.length < MIN_RING_VERTICES) continue
			const [pmx, pmy] = mercatorWorld(outer[0]![0]!, outer[0]![1]!)

			for (const tz of fallbackZooms) {
				const scale = 2 ** tz
				const tx = Math.floor(pmx * scale)
				const ty = Math.floor(pmy * scale)

				if (!missing.has(buildingTileKey(tx, ty, tz))) continue

				if (parsed === undefined) {
					parsed = parseBuildingFeature(map, sourceID, feature, checkModeledState)
				}

				if (!parsed) break

				stagePolygonIntoTile(poly, parsed, tx, ty, tz, buckets)
			}

			if (parsed === null) break
		}
	}

	return buckets
}
