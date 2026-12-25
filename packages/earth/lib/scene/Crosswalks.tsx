// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<Crosswalks>` mounts surface and bridge crosswalk and lane-divider WebGL2 layers.
 *
 * Surface passes draw before bridge layers so overpasses occlude lower markings.
 */

import { ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import type { CustomLayerInterface } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { BikeLanesLayer, STYLE_BIKE_LANES_ANCHOR_ID } from "./bike-lanes/layer.ts"
import { CrosswalksLayer, STYLE_CROSSWALKS_LAYER_ID } from "./crosswalks/layer.ts"
import { createIntersectionFilletLayers } from "./intersection-fillets/layer.ts"
import { LaneDividersLayer, STYLE_LANE_DIVIDER_CENTER_ID } from "./lane-dividers/layer.ts"
import { findFirstSymbolLayer } from "./mercator-world.ts"

const MAX_STYLE_ZOOM = 24
const STYLE_SIDEWALK_LAYER_ID = "roads_other_sidewalk"
const STYLE_SURFACE_ROAD_FILL_LAYER_ID = "roads_minor_service"

/**
 * Style layer ID of the companion toggle layer controlling 3D street-furniture meshes in `<Scene3D>`.
 */
export const STREET_FURNITURE_LAYER_ID = "street-furniture"

function createStreetFurnitureToggleLayer(): CustomLayerInterface {
	return {
		id: STREET_FURNITURE_LAYER_ID,
		type: "custom",
		renderingMode: "2d",
		render: () => {},
	}
}

/**
 * Mounts the WebGL2 world-meter crosswalk and lane divider layers on the surrounding `<Map>`.
 */
export function Crosswalks(): null {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const { sidewalkLayer, curbLayer } = createIntersectionFilletLayers()

		const entries = [
			{ layer: sidewalkLayer, beforeStyleID: STYLE_SIDEWALK_LAYER_ID, streetZoomOnly: true },
			{ layer: curbLayer, beforeStyleID: STYLE_SURFACE_ROAD_FILL_LAYER_ID, streetZoomOnly: true },
			{ layer: new BikeLanesLayer("surface"), beforeStyleID: STYLE_BIKE_LANES_ANCHOR_ID, streetZoomOnly: true },
			{ layer: new LaneDividersLayer("surface"), beforeStyleID: STYLE_LANE_DIVIDER_CENTER_ID, streetZoomOnly: true },
			{ layer: new CrosswalksLayer("surface"), beforeStyleID: STYLE_CROSSWALKS_LAYER_ID, streetZoomOnly: true },
			{
				layer: new BikeLanesLayer("bridge"),
				beforeStyleID: `${STYLE_BIKE_LANES_ANCHOR_ID}--bridge`,
				streetZoomOnly: true,
			},
			{
				layer: new LaneDividersLayer("bridge"),
				beforeStyleID: `${STYLE_LANE_DIVIDER_CENTER_ID}--bridge`,
				streetZoomOnly: true,
			},
			{
				layer: new CrosswalksLayer("bridge"),
				beforeStyleID: `${STYLE_CROSSWALKS_LAYER_ID}--bridge`,
				streetZoomOnly: true,
			},
			{
				layer: createStreetFurnitureToggleLayer(),
				beforeStyleID: STYLE_CROSSWALKS_LAYER_ID,
				streetZoomOnly: false,
			},
		] as const

		const mount = () => {
			if (entries.every(({ layer }) => Boolean(map.getLayer(layer.id)))) return

			const style = map.getStyle()

			if (!style?.layers?.length) return

			for (const { layer, beforeStyleID, streetZoomOnly } of entries) {
				if (map.getLayer(layer.id)) continue
				const beforeID = map.getLayer(beforeStyleID) ? beforeStyleID : findFirstSymbolLayer(map)
				map.addLayer(layer, beforeID)

				if (streetZoomOnly) {
					// Restrict zoom range so MapLibre skips custom-layer RTT splits below street zooms.
					map.setLayerZoomRange(layer.id, ASPHALT_START_ZOOM, MAX_STYLE_ZOOM)
				}
			}
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)

			for (const { layer } of entries) {
				if (map.getLayer(layer.id)) {
					map.removeLayer(layer.id)
				}
			}
		}
	}, [map])

	return null
}
