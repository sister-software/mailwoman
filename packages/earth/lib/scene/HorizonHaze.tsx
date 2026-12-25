// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<HorizonHaze>` mounts {@link HorizonHazeLayer} below 3D buildings, trees, and labels.
 *
 * Updates the map's zoom-dependent maximum camera pitch (`60°` at globe zooms up to `80°` in streets).
 */

import type { Map as MapLibreMap } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { HORIZON_HAZE_LAYER_ID, HorizonHazeLayer } from "./horizon-haze/layer.ts"
import { BASE_MAX_PITCH_DEGREES, maxPitchForZoom } from "./horizon-haze/pitch.ts"
import { useSceneLookStore } from "./look/bridge.tsx"
import { findFirstSymbolLayer } from "./mercator-world.ts"

const HAZE_MIN_ZOOM = 13.5
const MAX_STYLE_ZOOM = 24
const THREE_D_OVERLAY_IDS = new Set(["compact-buildings", "vector-buildings", "instanced-trees", "city-models"])

function findBeforeThreeDOrSymbolLayer(map: MapLibreMap): string | undefined {
	const layers = map.getStyle()?.layers

	if (layers) {
		for (const layer of layers) {
			if (THREE_D_OVERLAY_IDS.has(layer.id) || layer.type === "symbol") {
				return layer.id
			}
		}
	}

	return findFirstSymbolLayer(map)
}

/**
 * Synchronizes dynamic zoom-dependent max pitch and mounts the gentle high-pitch horizon mist layer.
 */
export function HorizonHaze(): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		let lastMaxPitch = -1

		const syncMaxPitch = () => {
			// Quantize to 0.5-degree steps to avoid redundant transform updates during wheel zoom.
			const target = Math.round(maxPitchForZoom(map.getZoom()) * 2) / 2

			if (target === lastMaxPitch) return
			lastMaxPitch = target
			map.setMaxPitch(target)
		}

		syncMaxPitch()
		map.on("zoom", syncMaxPitch)

		const layer = new HorizonHazeLayer()

		layer.setHaze(
			lookStore.resolved.hazeRGB,
			lookStore.resolved.config.atmosphere.hazeStrength,
			lookStore.resolved.config.transitions?.pitch?.horizonHaze
		)

		const unsubscribeLook = lookStore.subscribe((resolved) =>
			layer.setHaze(
				resolved.hazeRGB,
				resolved.config.atmosphere.hazeStrength,
				resolved.config.transitions?.pitch?.horizonHaze
			)
		)

		const mount = () => {
			if (map.getLayer(HORIZON_HAZE_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return

			map.addLayer(layer, findBeforeThreeDOrSymbolLayer(map))
			map.setLayerZoomRange(HORIZON_HAZE_LAYER_ID, HAZE_MIN_ZOOM, MAX_STYLE_ZOOM)
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unsubscribeLook()
			map.off("zoom", syncMaxPitch)
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)
			map.setMaxPitch(BASE_MAX_PITCH_DEGREES)

			if (map.getLayer(HORIZON_HAZE_LAYER_ID)) {
				map.removeLayer(HORIZON_HAZE_LAYER_ID)
			}
		}
	}, [map, lookStore])

	return null
}
