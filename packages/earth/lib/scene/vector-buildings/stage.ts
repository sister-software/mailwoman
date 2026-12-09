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
	resolveTileBuildingColorsAndGroups,
} from "./occlusion.ts"
import { createPackedBuildingMesh, type PackedBuildingMesh } from "./packed-mesh.ts"
import { appendExtrudedPolygon, BUILDING_TILE_EXTENT, resolveBuildingColors } from "./triangulate.ts"

const DEFAULT_BUILDING_HEIGHT = 10
const MIN_EXTRUDED_HEIGHT_METERS = 0.05
const MIN_RING_VERTICES = 3
const ROOF_HEIGHT_JITTER_STEP_METERS = 0.016
const ROOF_HEIGHT_JITTER_BUCKETS = 9
const ROOF_HEIGHT_JITTER_CENTER = 4
const TILE_EDGE_TOUCH_FRACTION = 0.002
const LANDMARKS = landmarkList as Landmark[]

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
 * Assembled CPU-side packed vertex/index buffers and occlusion prisms ready for WebGL2 upload.
 */
export interface StagedTileMesh {
	readonly mesh: PackedBuildingMesh
	readonly prisms: BuildingOcclusionPrism[]
	buildingCount: number
}

/**
 * Minimum footprint span in meters kept during mid-zoom simplification (`z <= 14`)
 * so sub-pixel sheds and kiosks do not inflate distant tile vertex buffers.
 */
const MID_ZOOM_MIN_FOOTPRINT_METERS = 4.5

/**
 * Maximum tile zoom receiving coarse low-zoom polygon simplification.
 */
const LOW_ZOOM_SIMPLIFY_MAX_ZOOM = 13

/**
 * Mid-zoom tile level receiving moderate polygon simplification.
 */
const MID_ZOOM_SIMPLIFY_ZOOM = 14

/**
 * Douglas-Peucker simplification tolerance in meters for z14 footprints.
 */
const Z14_SIMPLIFY_METERS = 1.8

/**
 * Douglas-Peucker simplification tolerance in meters for z11–z13 footprints.
 */
const LOW_ZOOM_SIMPLIFY_METERS = 2.5

/**
 * Tile zoom threshold at or above which per-building occlusion prisms are retained for sightline rays.
 */
const PRISM_MIN_TILE_ZOOM = 15

/**
 * Staged per-tile building records waiting for per-frame budgeted color resolution and mesh extrusion.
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
 * Incremental extrusion job for a single building tile so dense mid-zoom tiles spread
 * polygon triangulation across animation frames within the per-frame CPU budget.
 */
export interface BuildingTileExtrusionJob {
	readonly pending: readonly PendingTileBuilding[]
	readonly groupIDs: readonly number[]
	readonly resolvedColors: ReadonlyArray<{
		readonly wall: readonly [number, number, number]
		readonly roof: readonly [number, number, number]
	}>
	readonly midZoomSimplified: boolean
	readonly simplifyUnits: number
	readonly staged: StagedTileMesh
	cursor: number
}

const EXTRUDE_BATCH_SIZE = 64

/**
 * Queries vector-tile `buildings` features once and partitions records into per-tile
 * buckets for the requested missing canonical `(x, y, z)` tiles.
 */
export function collectMissingBuildingBuckets(
	map: MapLibreMap,
	sourceID: string,
	missing: ReadonlyMap<number, readonly [number, number, number]>
): Map<number, TileStageBucket> {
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

			const parsed = parseBuildingFeature(map, sourceID, feature)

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
					parsed = parseBuildingFeature(map, sourceID, feature)
				}

				if (!parsed) break

				stagePolygonIntoTile(poly, parsed, tx, ty, tz, buckets)
			}

			if (parsed === null) break
		}
	}

	return buckets
}

/**
 * Prepares one tile bucket for progressive per-frame extrusion by filtering sub-pixel
 * mid-zoom footprints, grounding floating parts, and resolving unified assembly colors.
 */
export function prepareBuildingTileExtrusion(
	bucket: TileStageBucket,
	y: number,
	tz: number
): BuildingTileExtrusionJob | null {
	if (!bucket.pending.length) return null

	const unitMeters = tileUnitMeters(y, tz, BUILDING_TILE_EXTENT)
	const midZoomSimplified = tz < PRISM_MIN_TILE_ZOOM
	const minUnits = midZoomSimplified && unitMeters > 0 ? MID_ZOOM_MIN_FOOTPRINT_METERS / unitMeters : 0

	const pending = midZoomSimplified
		? bucket.pending.filter((item) => item.maxX - item.minX >= minUnits || item.maxY - item.minY >= minUnits)
		: bucket.pending

	if (!pending.length) return null

	groundUnsupportedBuildingParts(pending)

	const candidates = pending.map((item) => item.candidate)
	const { groupIDs, colors: resolvedColors } = resolveTileBuildingColorsAndGroups(candidates, unitMeters)

	let simplifyUnits = 0

	if (unitMeters > 0) {
		if (tz <= LOW_ZOOM_SIMPLIFY_MAX_ZOOM) {
			simplifyUnits = LOW_ZOOM_SIMPLIFY_METERS / unitMeters
		} else if (tz === MID_ZOOM_SIMPLIFY_ZOOM) {
			simplifyUnits = Z14_SIMPLIFY_METERS / unitMeters
		}
	}

	return {
		pending,
		groupIDs,
		resolvedColors,
		midZoomSimplified,
		simplifyUnits,
		staged: {
			mesh: createPackedBuildingMesh(Math.max(256, pending.length * 24), Math.max(512, pending.length * 36)),
			prisms: [],
			buildingCount: 0,
		},
		cursor: 0,
	}
}

/**
 * Advances a tile extrusion job until every pending building is extruded or `deadlineMs` elapses.
 *
 * Returns true when the job finished extruding all buildings in the tile.
 */
export function stepBuildingTileExtrusion(job: BuildingTileExtrusionJob, deadlineMs: number): boolean {
	const { pending, groupIDs, resolvedColors, midZoomSimplified, simplifyUnits, staged } = job
	const total = pending.length

	while (job.cursor < total) {
		const batchEnd = Math.min(total, job.cursor + EXTRUDE_BATCH_SIZE)

		for (let i = job.cursor; i < batchEnd; i++) {
			const item = pending[i]!
			const colors = resolvedColors[i]!
			const groupID = groupIDs[i] ?? 0

			staged.buildingCount++

			if (!midZoomSimplified && item.prism.ring.length) {
				staged.prisms.push({ ...item.prism, baseM: item.baseM, groupID })
			}

			appendExtrudedPolygon(staged.mesh, {
				rings: item.rings,
				tx: item.tx,
				ty: item.ty,
				scale: item.scale,
				baseM: item.baseM,
				topM: item.topM,
				wallRGB: colors.wall,
				roofRGB: colors.roof,
				groupID,
				simplifyUnits,
				skipHoles: midZoomSimplified,
				...(item.clipBounds ? { clipBounds: item.clipBounds } : {}),
			})
		}

		job.cursor = batchEnd

		if (job.cursor < total && performance.now() >= deadlineMs) {
			return false
		}
	}

	return true
}
