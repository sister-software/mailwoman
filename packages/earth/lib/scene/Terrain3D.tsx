// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<Terrain3D>` enables MapLibre 3D terrain extrusion across pitched regional mountain zooms
 * and flattens to `0` before street-level WebGL2 layers appear.
 */

import { HillsLayerID } from "@mailwoman/cartographer/base/layers"
import { HillshadeTileSetID, TerrainTileSetID } from "@mailwoman/cartographer/base/terrain"
import type { Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"
import type React from "react"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { clampTerrariumDEMToSeaLevel, type TerrariumDEMLike } from "./terrain/dem.ts"
import { terrainExaggerationForCamera } from "./terrain/exaggeration.ts"

const EXAGGERATION_EPSILON = 0.002

/**
 * Delay after camera motion stops before tearing down MapLibre's terrain RTT pool
 * when exaggeration drops to zero, avoiding teardown stalls on brief flat-pitch pauses.
 */
const TERRAIN_TEARDOWN_DEBOUNCE_MS = 400

interface MapLibreTileLike {
	tileID?: unknown
	dem?: TerrariumDEMLike | null
	needsTerrainPrepare?: boolean
	neighboringTiles?: Record<string, { backfilled?: boolean }>
}

interface MapLibreTileManagerLike {
	_inViewTiles?: {
		getTileById?: (id: string) => MapLibreTileLike | undefined
		getAllTiles?: () => MapLibreTileLike[]
	}
}

interface MapLibreTerrainInternals {
	terrain?: {
		exaggeration: number
		options?: { exaggeration?: number }
		coverage?: { exaggeration: number }
		resetElevationCache?: () => void
		tileManager?: {
			releaseRTT?: (tileID: unknown) => void
		}
	} | null
	painter?: {
		markTerrainDepthDirty?: () => void
	}
	style?: {
		tileManagers?: Record<string, MapLibreTileManagerLike | undefined>
	}
}

function asTerrainInternals(map: MapLibreMap): MapLibreTerrainInternals {
	return map as MapLibreMap & MapLibreTerrainInternals
}

function isReliefVisible(map: MapLibreMap): boolean {
	if (!map.getLayer(HillsLayerID)) return true

	try {
		return map.getLayoutProperty(HillsLayerID, "visibility") !== "none"
	} catch {
		return true
	}
}

/**
 * Updates MapLibre's active terrain exaggeration uniform in-place.
 *
 * During active motion, only the GPU uniform changes so MapLibre keeps its bounding cache warm.
 * Once motion finishes, CPU coverage exaggeration and the elevation cache synchronize once.
 */
function updateActiveTerrainExaggeration(map: MapLibreMap, exaggeration: number, syncCPUCache: boolean): boolean {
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
 * Clamps a newly loaded terrain DEM tile and its already-backfilled same-zoom neighbors
 * to sea level (`>= 0 m`) so ocean bathymetry never pulls the globe sphere inward.
 */
function clampTerrainTileAndNeighbors(map: MapLibreMap, tile: MapLibreTileLike): void {
	const internal = asTerrainInternals(map)
	let anyChanged = false

	if (tile.dem && clampTerrariumDEMToSeaLevel(tile.dem)) {
		tile.needsTerrainPrepare = true
		anyChanged = true
	}

	const tileManager = internal.style?.tileManagers?.[TerrainTileSetID]

	if (tile.neighboringTiles && tileManager?._inViewTiles?.getTileById) {
		for (const neighborID of Object.keys(tile.neighboringTiles)) {
			const neighbor = tileManager._inViewTiles.getTileById(neighborID)

			if (neighbor?.dem && clampTerrariumDEMToSeaLevel(neighbor.dem)) {
				neighbor.needsTerrainPrepare = true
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
 * Clamps every currently loaded terrain DEM tile to sea level when `<Terrain3D>` mounts
 * after initial DEM tiles have already arrived.
 */
function clampLoadedTerrainTiles(map: MapLibreMap): void {
	const internal = asTerrainInternals(map)
	const tiles = internal.style?.tileManagers?.[TerrainTileSetID]?._inViewTiles?.getAllTiles?.()

	if (!tiles?.length) return

	let anyChanged = false

	for (const tile of tiles) {
		if (tile.dem && clampTerrariumDEMToSeaLevel(tile.dem)) {
			tile.needsTerrainPrepare = true
			anyChanged = true
		}
	}

	if (anyChanged && internal.terrain) {
		internal.terrain.resetElevationCache?.()
		internal.painter?.markTerrainDepthDirty?.()
		map.triggerRepaint()
	}
}

/**
 * Releases cached terrain RTT textures for neighbors backfilled by a newly loaded hillshade tile.
 *
 * MapLibre invalidates RTT only for the arriving tile, leaving neighbor border updates stale.
 */
function releaseBackfilledHillshadeNeighborRTT(map: MapLibreMap, tile: MapLibreTileLike): void {
	const internal = asTerrainInternals(map)
	const releaseRTT = internal.terrain?.tileManager?.releaseRTT
	const getTileById = internal.style?.tileManagers?.[HillshadeTileSetID]?._inViewTiles?.getTileById

	if (!releaseRTT || !getTileById || !tile.neighboringTiles) return

	let releasedAny = false

	for (const neighborID of Object.keys(tile.neighboringTiles)) {
		const neighbor = getTileById(neighborID)

		if (neighbor?.tileID != null) {
			releaseRTT(neighbor.tileID)
			releasedAny = true
		}
	}

	if (releasedAny) {
		map.triggerRepaint()
	}
}

/**
 * Synchronizes MapLibre's 3D terrain mesh with camera zoom, pitch, and the relief toggle.
 */
export const Terrain3D: React.FC = () => {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		let appliedExaggeration = 0
		let terrainMounted = false
		let elevationCacheDirty = false
		let frame = 0
		let teardownTimer: ReturnType<typeof setTimeout> | null = null

		const clearTeardownTimer = (): void => {
			if (teardownTimer !== null) {
				clearTimeout(teardownTimer)
				teardownTimer = null
			}
		}

		const scheduleTeardown = (): void => {
			if (!terrainMounted || teardownTimer !== null) return

			teardownTimer = setTimeout(() => {
				teardownTimer = null

				if (!terrainMounted || !map.isStyleLoaded()) return

				const currentExaggeration = terrainExaggerationForCamera(map.getZoom(), map.getPitch(), isReliefVisible(map))

				if (currentExaggeration > 0) return

				try {
					map.setTerrain(null)
					terrainMounted = false
					appliedExaggeration = 0
					elevationCacheDirty = false
				} catch {
					// Ignore teardown races when the style is unloading.
				}
			}, TERRAIN_TEARDOWN_DEBOUNCE_MS)
		}

		const apply = (settled: boolean): void => {
			frame = 0

			if (!map.getStyle()?.layers?.length || !map.getSource(TerrainTileSetID)) return

			const nextExaggeration = terrainExaggerationForCamera(map.getZoom(), map.getPitch(), isReliefVisible(map))
			const changed = Math.abs(nextExaggeration - appliedExaggeration) >= EXAGGERATION_EPSILON

			if (!changed && !(settled && elevationCacheDirty)) return

			try {
				if (nextExaggeration <= 0) {
					if (terrainMounted) {
						updateActiveTerrainExaggeration(map, 0, settled)
						appliedExaggeration = 0
						elevationCacheDirty = !settled

						if (settled) {
							scheduleTeardown()
						}
					}
				} else {
					clearTeardownTimer()

					if (terrainMounted && updateActiveTerrainExaggeration(map, nextExaggeration, settled)) {
						appliedExaggeration = nextExaggeration
						elevationCacheDirty = !settled
					} else {
						clampLoadedTerrainTiles(map)
						map.setTerrain({ source: TerrainTileSetID, exaggeration: nextExaggeration })
						terrainMounted = true
						appliedExaggeration = nextExaggeration
						elevationCacheDirty = false
					}
				}
			} catch {
				// Retry on the next styledata/move event if style initialization is still in flight.
			}
		}

		const applyMoving = (): void => {
			clearTeardownTimer()

			if (frame) {
				cancelAnimationFrame(frame)
				frame = 0
			}

			apply(!map.isMoving())
		}

		const applySettled = (): void => {
			if (frame) {
				cancelAnimationFrame(frame)
				frame = 0
			}

			apply(true)
		}

		const schedule = (): void => {
			if (frame) return
			frame = requestAnimationFrame(() => apply(!map.isMoving()))
		}

		const onStyleLoad = (): void => {
			clearTeardownTimer()
			appliedExaggeration = 0
			terrainMounted = false
			elevationCacheDirty = false
			clampLoadedTerrainTiles(map)
			schedule()
		}

		const onSourceData = (event: MapSourceDataEvent): void => {
			const tile = (event as MapSourceDataEvent & { tile?: MapLibreTileLike }).tile

			if (!tile) return

			if (event.sourceId === TerrainTileSetID) {
				clampTerrainTileAndNeighbors(map, tile)
			} else if (event.sourceId === HillshadeTileSetID) {
				releaseBackfilledHillshadeNeighborRTT(map, tile)
			}
		}

		map.on("movestart", clearTeardownTimer)
		map.on("pitch", applyMoving)
		map.on("zoom", applyMoving)
		map.on("moveend", applySettled)
		map.on("styledata", schedule)
		map.on("style.load", onStyleLoad)
		map.on("sourcedata", onSourceData)
		clampLoadedTerrainTiles(map)
		schedule()

		return () => {
			clearTeardownTimer()
			cancelAnimationFrame(frame)
			map.off("movestart", clearTeardownTimer)
			map.off("pitch", applyMoving)
			map.off("zoom", applyMoving)
			map.off("moveend", applySettled)
			map.off("styledata", schedule)
			map.off("style.load", onStyleLoad)
			map.off("sourcedata", onSourceData)

			if (terrainMounted && map.isStyleLoaded()) {
				try {
					map.setTerrain(null)
				} catch {
					// Ignore teardown races when the map is already being removed.
				}
			}
		}
	}, [map])

	return null
}
