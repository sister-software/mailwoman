// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<VectorBuildings>` mounts {@link VectorBuildingsLayer} beneath the first symbol layer
 *   when compact `?buildings3d=` tiles are absent so default vector buildings render
 *   opaque with IGN screen-door dithering instead of translucent fill extrusions.
 */

import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { pageTilesetParam } from "#routes"

import { findFirstSymbolLayer } from "./mercator-world.ts"
import { VECTOR_BUILDINGS_LAYER_ID, VectorBuildingsLayer } from "./vector-buildings/layer.ts"

/**
 * Mounts the WebGL2 IGN-dithered vector building layer on the surrounding `<Map>`.
 */
export function VectorBuildings(): null {
	const { current: mapRef } = useMap()
	const hasCompactBuildings = pageTilesetParam("buildings3d") !== null
	const map = hasCompactBuildings ? null : (mapRef?.getMap() ?? null)

	useEffect(() => {
		if (!map) return

		const layer = new VectorBuildingsLayer()

		const mount = () => {
			if (!map.isStyleLoaded() || map.getLayer(VECTOR_BUILDINGS_LAYER_ID)) return
			map.addLayer(layer, findFirstSymbolLayer(map))
		}

		mount()
		map.on("load", mount)
		map.on("styledata", mount)

		return () => {
			map.off("load", mount)
			map.off("styledata", mount)

			if (map.getLayer(VECTOR_BUILDINGS_LAYER_ID)) {
				map.removeLayer(VECTOR_BUILDINGS_LAYER_ID)
			}
		}
	}, [map])

	return null
}
