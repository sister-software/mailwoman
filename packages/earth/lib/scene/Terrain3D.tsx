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

import { terrainExaggerationForCamera } from "./terrain/exaggeration.ts"
import {
	handleHillshadeTileLoaded,
	type MapLibreTileLike,
	sanitizeLoadedDEMTiles,
	sanitizeTerrainTileAndNeighbors,
	updateActiveTerrainExaggeration,
} from "./terrain/sync.ts"

const EXAGGERATION_EPSILON = 0.002

/**
 * Delay after camera motion stops before tearing down MapLibre's terrain RTT pool
 * when exaggeration drops to zero, avoiding teardown stalls on brief flat-pitch pauses.
 */
const TERRAIN_TEARDOWN_DEBOUNCE_MS = 400

function isReliefVisible(map: MapLibreMap): boolean {
	if (!map.getLayer(HillsLayerID)) return true

	try {
		return map.getLayoutProperty(HillsLayerID, "visibility") !== "none"
	} catch {
		return true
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
						sanitizeLoadedDEMTiles(map)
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
			sanitizeLoadedDEMTiles(map)
			schedule()
		}

		const onSourceData = (event: MapSourceDataEvent): void => {
			const tile = (event as MapSourceDataEvent & { tile?: MapLibreTileLike }).tile

			if (!tile) return

			if (event.sourceId === TerrainTileSetID) {
				sanitizeTerrainTileAndNeighbors(map, tile)
			} else if (event.sourceId === HillshadeTileSetID) {
				handleHillshadeTileLoaded(map, tile)
			}
		}

		map.on("movestart", clearTeardownTimer)
		map.on("pitch", applyMoving)
		map.on("zoom", applyMoving)
		map.on("moveend", applySettled)
		map.on("styledata", schedule)
		map.on("style.load", onStyleLoad)
		map.on("sourcedata", onSourceData)
		sanitizeLoadedDEMTiles(map)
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
