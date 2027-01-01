// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Trees3D>` mounts {@link InstancedTreesLayer} beneath the first symbol layer.
 *
 *   Multi-archetype instanced trees share the depth buffer with buildings and stay below labels.
 */

import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { TREE_MIN_ZOOM } from "./dither.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./look/bridge.tsx"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"
import { INSTANCED_TREES_LAYER_ID, InstancedTreesLayer } from "./trees/layer.ts"

const MAX_STYLE_ZOOM = 24

/**
 * Mounts the WebGL2 instanced tree layer on the surrounding `<Map>`.
 */
export function Trees3D(): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const layer = new InstancedTreesLayer()
		const unregisterTrees = layerHandles.registerTrees(layer)
		layer.setSceneLook(lookStore.resolved)
		const unsubscribeLook = lookStore.subscribe((resolved) => layer.setSceneLook(resolved))

		const mount = () => {
			if (map.getLayer(INSTANCED_TREES_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return
			map.addLayer(layer, getRuntimeStyleCoordinator(map).beforeSlot("point-labels"))
			// Keep the custom layer mounted one zoom below TREE_MIN_ZOOM so timed fade-outs finish.
			map.setLayerZoomRange(INSTANCED_TREES_LAYER_ID, Math.max(0, TREE_MIN_ZOOM - 1), MAX_STYLE_ZOOM)
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unregisterTrees()
			unsubscribeLook()
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)

			if (map.getLayer(INSTANCED_TREES_LAYER_ID)) {
				map.removeLayer(INSTANCED_TREES_LAYER_ID)
			}
		}
	}, [map, lookStore, layerHandles])

	return null
}
