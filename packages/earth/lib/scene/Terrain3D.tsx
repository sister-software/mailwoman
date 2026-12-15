// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<Terrain3D>` enables MapLibre 3D terrain extrusion across pitched regional mountain zooms
 * and flattens to `0` before street-level WebGL2 layers appear.
 */

import { HillsLayerID } from "@mailwoman/cartographer/base/layers"
import { TerrainTileSetID } from "@mailwoman/cartographer/base/terrain"
import type { Map as MapLibreMap } from "maplibre-gl"
import type React from "react"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { terrainExaggerationForCamera } from "./terrain-exaggeration.ts"

const EXAGGERATION_EPSILON = 0.002

interface MapLibreTerrainInternals {
	terrain?: {
		exaggeration: number
		options?: { exaggeration?: number }
		coverage?: { exaggeration: number }
		resetElevationCache?: () => void
	} | null
	painter?: {
		markTerrainDepthDirty?: () => void
	}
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
 * Updates MapLibre's active terrain exaggeration uniform and CPU coverage in-place.
 *
 * Avoids `map.setTerrain` calls during continuous zoom and pitch ramps to keep RTT buffers warm.
 */
function updateActiveTerrainExaggeration(map: MapLibreMap, exaggeration: number): boolean {
	const internal: MapLibreTerrainInternals = map as MapLibreMap & MapLibreTerrainInternals
	const active = internal.terrain

	if (!active) return false

	active.exaggeration = exaggeration

	if (active.options) {
		active.options.exaggeration = exaggeration
	}

	if (active.coverage) {
		active.coverage.exaggeration = exaggeration
	}

	active.resetElevationCache?.()
	internal.painter?.markTerrainDepthDirty?.()
	map.triggerRepaint()

	return true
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
		let frame = 0

		const apply = (): void => {
			frame = 0

			if (!map.getStyle()?.layers?.length || !map.getSource(TerrainTileSetID)) return

			const nextExaggeration = terrainExaggerationForCamera(map.getZoom(), map.getPitch(), isReliefVisible(map))

			if (Math.abs(nextExaggeration - appliedExaggeration) < EXAGGERATION_EPSILON) return

			try {
				if (nextExaggeration <= 0) {
					if (appliedExaggeration > 0) {
						map.setTerrain(null)
					}
				} else if (appliedExaggeration > 0 && updateActiveTerrainExaggeration(map, nextExaggeration)) {
					// Updated active terrain uniforms in-place without RTT reallocation.
				} else {
					map.setTerrain({ source: TerrainTileSetID, exaggeration: nextExaggeration })
				}

				appliedExaggeration = nextExaggeration
			} catch {
				// Retry on the next styledata/move event if style initialization is still in flight.
			}
		}

		const applyNow = (): void => {
			if (frame) {
				cancelAnimationFrame(frame)
				frame = 0
			}

			apply()
		}

		const schedule = (): void => {
			if (frame) return
			frame = requestAnimationFrame(apply)
		}

		const onStyleLoad = (): void => {
			appliedExaggeration = 0
			schedule()
		}

		map.on("pitch", applyNow)
		map.on("zoom", applyNow)
		map.on("moveend", applyNow)
		map.on("styledata", schedule)
		map.on("style.load", onStyleLoad)
		schedule()

		return () => {
			cancelAnimationFrame(frame)
			map.off("pitch", applyNow)
			map.off("zoom", applyNow)
			map.off("moveend", applyNow)
			map.off("styledata", schedule)
			map.off("style.load", onStyleLoad)

			if (appliedExaggeration > 0 && map.isStyleLoaded()) {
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
