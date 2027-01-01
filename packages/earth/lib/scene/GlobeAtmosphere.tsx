// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<GlobeAtmosphere>` mounts {@link GlobeAtmosphereLayer} below symbol labels and keeps
 * MapLibre's stock backlit `atmosphere-blend` at `0` so the two passes never double-draw.
 */

import type { Map as MapLibreMap } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { globeAtmospherePaletteForLook } from "./globe-atmosphere/geometry.ts"
import { GLOBE_ATMOSPHERE_LAYER_ID, GlobeAtmosphereLayer } from "./globe-atmosphere/layer.ts"
import { useSceneLookStore } from "./look/bridge.tsx"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"

function muteBuiltinAtmosphere(map: MapLibreMap): void {
	if (typeof map.getSky !== "function" || typeof map.setSky !== "function") return

	const currentSky = map.getSky()

	if (!currentSky || currentSky["atmosphere-blend"] === 0) return

	map.setSky({ ...currentSky, "atmosphere-blend": 0 })
}

/**
 * Mounts the full-360° WebGL2 orbital atmosphere layer and synchronizes its palette with look state.
 */
export function GlobeAtmosphere(): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const layer = new GlobeAtmosphereLayer()

		layer.setPalette(globeAtmospherePaletteForLook(lookStore.resolved))

		const unsubscribeLook = lookStore.subscribe((resolved) => {
			layer.setPalette(globeAtmospherePaletteForLook(resolved))
			muteBuiltinAtmosphere(map)
		})

		const mount = () => {
			const style = map.getStyle()

			if (!style?.layers?.length) return

			muteBuiltinAtmosphere(map)

			if (map.getLayer(GLOBE_ATMOSPHERE_LAYER_ID)) return

			map.addLayer(layer, getRuntimeStyleCoordinator(map).beforeSlot("point-labels"))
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

			if (map.getLayer(GLOBE_ATMOSPHERE_LAYER_ID)) {
				map.removeLayer(GLOBE_ATMOSPHERE_LAYER_ID)
			}
		}
	}, [map, lookStore])

	return null
}
