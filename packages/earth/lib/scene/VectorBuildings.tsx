// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<VectorBuildings>` mounts {@link VectorBuildingsLayer} beneath the first symbol layer
 *   when compact `?buildings3d=` tiles are absent so default vector buildings render
 *   opaque with IGN screen-door dithering instead of translucent fill extrusions.
 */

import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { activeBuildings3dTileset } from "#runtime/basemap/sources"

import { useSceneLookStore } from "./look/bridge.tsx"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"
import { VECTOR_BUILDINGS_LAYER_ID, VECTOR_BUILDINGS_MIN_ZOOM, VectorBuildingsLayer } from "./vector-buildings/layer.ts"

const MAX_STYLE_ZOOM = 24

/**
 * Mounts the WebGL2 IGN-dithered vector building layer on the surrounding `<Map>`.
 */
export function VectorBuildings(): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const hasCompactBuildings = activeBuildings3dTileset(PRODUCTION_CONFIG) !== null
	const map = hasCompactBuildings ? null : (mapRef?.getMap() ?? null)

	useEffect(() => {
		if (!map) return

		const layer = new VectorBuildingsLayer()
		layer.setSceneLook(lookStore.resolved)
		const unsubscribeLook = lookStore.subscribe((resolved) => layer.setSceneLook(resolved))

		const mount = () => {
			if (map.getLayer(VECTOR_BUILDINGS_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return
			map.addLayer(layer, getRuntimeStyleCoordinator(map).beforeSlot("point-labels"))
			map.setLayerZoomRange(VECTOR_BUILDINGS_LAYER_ID, VECTOR_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unsubscribeLook()
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)

			if (map.getLayer(VECTOR_BUILDINGS_LAYER_ID)) {
				map.removeLayer(VECTOR_BUILDINGS_LAYER_ID)
			}
		}
	}, [map, lookStore])

	return null
}
