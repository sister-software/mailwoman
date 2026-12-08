// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Crosswalks>` mounts {@link CrosswalksLayer} in the style's crosswalk slot
 *   so pedestrian crossings render as fixed world-meter zebra stripes above asphalt
 *   and bike lanes and beneath street labels, buildings, and trees.
 */

import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { CrosswalksLayer, STYLE_CROSSWALKS_LAYER_ID, VECTOR_CROSSWALKS_LAYER_ID } from "./crosswalks/layer.ts"
import { findFirstSymbolLayer } from "./mercator-world.ts"

/**
 * Mounts the WebGL2 world-meter crosswalk layer on the surrounding `<Map>`.
 */
export function Crosswalks(): null {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const layer = new CrosswalksLayer()

		const mount = () => {
			if (!map.isStyleLoaded() || map.getLayer(VECTOR_CROSSWALKS_LAYER_ID)) return
			const beforeID = map.getLayer(STYLE_CROSSWALKS_LAYER_ID) ? STYLE_CROSSWALKS_LAYER_ID : findFirstSymbolLayer(map)
			map.addLayer(layer, beforeID)
		}

		mount()
		map.on("load", mount)
		map.on("styledata", mount)

		return () => {
			map.off("load", mount)
			map.off("styledata", mount)

			if (map.getLayer(VECTOR_CROSSWALKS_LAYER_ID)) {
				map.removeLayer(VECTOR_CROSSWALKS_LAYER_ID)
			}
		}
	}, [map])

	return null
}
