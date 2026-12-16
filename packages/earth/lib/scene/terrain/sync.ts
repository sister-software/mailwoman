// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Synchronizes MapLibre's internal 3D terrain and hillshade tile caches with Earth's
 * DEM sanitization and continuous camera-driven exaggeration schedule.
 */

import { HillshadeTileSetID, TerrainTileSetID } from "@mailwoman/cartographer/base/terrain"
import type { Map as MapLibreMap } from "maplibre-gl"

import { clampTerrariumDEMToSeaLevel, despikeTerrariumDEM, type TerrariumDEMLike } from "./dem.ts"

/**
 * Minimal structural view of a MapLibre overscaled tile identifier.
 */
interface MapLibreTileIDLike {
	canonical?: {
		z: number
		x: number
		y: number
	}
}

/**
 * Minimal structural view of a MapLibre raster-dem tile instance.
 */
export interface MapLibreTileLike {
	tileID?: MapLibreTileIDLike
	dem?: TerrariumDEMLike | null
	needsTerrainPrepare?: boolean
	needsHillshadePrepare?: boolean
	neighboringTiles?: Record<string, { backfilled?: boolean }>
}

interface MapLibreInViewTilesLike {
	getTileById?: (id: string) => MapLibreTileLike | undefined
	getAllTiles?: () => MapLibreTileLike[]
}

interface MapLibreTileManagerLike {
	_inViewTiles?: MapLibreInViewTilesLike
}

interface MapLibreTerrainTileManagerLike {
	releaseRTT?: (tileID: MapLibreTileIDLike) => void
}

/**
 * Subset of MapLibre's internal map properties read and updated by `<Terrain3D>`.
 */
interface MapLibreTerrainInternals {
	terrain?: {
		exaggeration: number
		options?: { exaggeration?: number }
		coverage?: { exaggeration: number }
		resetElevationCache?: () => void
		tileManager?: MapLibreTerrainTileManagerLike
	} | null
	painter?: {
		markTerrainDepthDirty?: () => void
	}
	style?: {
		tileManagers?: Record<string, MapLibreTileManagerLike | undefined>
	}
}

type TerrainSyncMap = Pick<MapLibreMap, "triggerRepaint">

function asTerrainInternals(map: TerrainSyncMap): MapLibreTerrainInternals {
	return map as TerrainSyncMap & MapLibreTerrainInternals
}

function despikeTileDEM(tile: MapLibreTileLike): boolean {
	const canonical = tile.tileID?.canonical

	if (!tile.dem || !canonical) return false

	return despikeTerrariumDEM(tile.dem, canonical.z, canonical.y)
}

function sanitizeTerrainTile(tile: MapLibreTileLike): boolean {
	if (!tile.dem) return false

	// Despike before sea-level clamping so inland sinkholes heal to local terrain height.
	// A prior sea-level clamp turns -836 m on West Virginia tile 9/140/197 into a 0 m crater.
	const despiked = despikeTileDEM(tile)
	const clamped = clampTerrariumDEMToSeaLevel(tile.dem)

	if (!despiked && !clamped) return false

	tile.needsTerrainPrepare = true

	return true
}

function sanitizeHillshadeTile(tile: MapLibreTileLike): boolean {
	if (!despikeTileDEM(tile)) return false

	tile.needsHillshadePrepare = true

	return true
}

/**
 * Updates MapLibre's active terrain exaggeration uniform in-place.
 *
 * During active motion, only the GPU uniform changes so MapLibre keeps its bounding cache warm.
 * Once motion finishes, CPU coverage exaggeration and the elevation cache synchronize once.
 */
export function updateActiveTerrainExaggeration(
	map: TerrainSyncMap,
	exaggeration: number,
	syncCPUCache: boolean
): boolean {
	const internal = asTerrainInternals(map)
	const active = internal.terrain

	if (!active) return false

	active.exaggeration = exaggeration

	if (active.options) {
		active.options.exaggeration = exaggeration
	}

	if (syncCPUCache) {
		if (active.coverage) {
			active.coverage.exaggeration = exaggeration
		}

		active.resetElevationCache?.()
		internal.painter?.markTerrainDepthDirty?.()
	}

	map.triggerRepaint()

	return true
}

/**
 * Despikes and clamps a newly loaded terrain DEM tile and its loaded same-zoom neighbors.
 *
 * The sea-level clamp (`>= 0 m`) stops negative ocean bathymetry from pulling the
 * globe sphere inward inside the atmosphere ring.
 */
export function sanitizeTerrainTileAndNeighbors(map: TerrainSyncMap, tile: MapLibreTileLike): void {
	const internal = asTerrainInternals(map)
	let anyChanged = sanitizeTerrainTile(tile)

	const inViewTiles = internal.style?.tileManagers?.[TerrainTileSetID]?._inViewTiles

	if (tile.neighboringTiles && typeof inViewTiles?.getTileById === "function") {
		for (const neighborID of Object.keys(tile.neighboringTiles)) {
			const neighbor = inViewTiles.getTileById(neighborID)

			if (neighbor && sanitizeTerrainTile(neighbor)) {
				anyChanged = true
			}
		}
	}

	if (anyChanged && internal.terrain) {
		internal.terrain.resetElevationCache?.()
		internal.painter?.markTerrainDepthDirty?.()
		map.triggerRepaint()
	}
}

/**
 * Sanitizes every currently loaded terrain and hillshade DEM tile when `<Terrain3D>` mounts
 * after initial DEM tiles have already arrived.
 */
export function sanitizeLoadedDEMTiles(map: TerrainSyncMap): void {
	const internal = asTerrainInternals(map)
	const terrainTiles = internal.style?.tileManagers?.[TerrainTileSetID]?._inViewTiles?.getAllTiles?.()
	const hillshadeTiles = internal.style?.tileManagers?.[HillshadeTileSetID]?._inViewTiles?.getAllTiles?.()
	const terrainTileManager = internal.terrain?.tileManager

	let terrainChanged = false
	let hillshadeChanged = false

	if (terrainTiles?.length) {
		for (const tile of terrainTiles) {
			if (sanitizeTerrainTile(tile)) {
				terrainChanged = true
			}
		}
	}

	if (hillshadeTiles?.length) {
		for (const tile of hillshadeTiles) {
			if (sanitizeHillshadeTile(tile)) {
				hillshadeChanged = true

				if (tile.tileID != null && typeof terrainTileManager?.releaseRTT === "function") {
					terrainTileManager.releaseRTT(tile.tileID)
				}
			}
		}
	}

	if (terrainChanged && internal.terrain) {
		internal.terrain.resetElevationCache?.()
		internal.painter?.markTerrainDepthDirty?.()
	}

	if (terrainChanged || hillshadeChanged) {
		map.triggerRepaint()
	}
}

/**
 * Despikes an arriving hillshade tile and releases cached terrain RTT textures
 * for neighbors whose borders MapLibre backfilled.
 *
 * MapLibre invalidates RTT only for the arriving tile, leaving neighbor border updates stale
 * until those neighbor RTT textures are released.
 * Methods on MapLibre's in-view tile store and terrain tile manager must remain bound to
 * their owning objects because throwing inside `sourcedata` marks the tile as errored.
 */
export function handleHillshadeTileLoaded(map: TerrainSyncMap, tile: MapLibreTileLike): void {
	const internal = asTerrainInternals(map)
	const terrainTileManager = internal.terrain?.tileManager
	const inViewTiles = internal.style?.tileManagers?.[HillshadeTileSetID]?._inViewTiles
	const canReleaseRTT = typeof terrainTileManager?.releaseRTT === "function"

	let shouldRepaint = false

	if (sanitizeHillshadeTile(tile)) {
		shouldRepaint = true

		if (canReleaseRTT && tile.tileID != null) {
			terrainTileManager.releaseRTT!(tile.tileID)
		}
	}

	if (tile.neighboringTiles && typeof inViewTiles?.getTileById === "function") {
		for (const neighborID of Object.keys(tile.neighboringTiles)) {
			const neighbor = inViewTiles.getTileById(neighborID)

			if (!neighbor) continue

			const neighborDespiked = sanitizeHillshadeTile(neighbor)

			if (canReleaseRTT && neighbor.tileID != null && (neighborDespiked || neighbor.needsHillshadePrepare !== false)) {
				terrainTileManager.releaseRTT!(neighbor.tileID)
				shouldRepaint = true
			} else if (neighborDespiked) {
				shouldRepaint = true
			}
		}
	}

	if (shouldRepaint) {
		map.triggerRepaint()
	}
}
