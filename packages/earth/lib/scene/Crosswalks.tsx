// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<Crosswalks>` mounts surface and bridge crosswalk and lane-divider WebGL2 layers.
 *
 * Surface passes draw before bridge layers so overpasses occlude lower markings.
 */

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import type { CustomLayerInterface } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { BikeLanesLayer, STYLE_BIKE_LANES_ANCHOR_ID } from "./bike-lanes/layer.ts"
import { CrosswalksLayer, STYLE_CROSSWALKS_LAYER_ID, STYLE_STAIR_TREADS_LAYER_ID } from "./crosswalks/layer.ts"
import { createIntersectionFilletLayers } from "./intersection-fillets/layer.ts"
import { LaneDividersLayer, STYLE_LANE_DIVIDER_CENTER_ID } from "./lane-dividers/layer.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./look/bridge.tsx"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"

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
	const lookStore = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		const { sidewalkLayer, curbLayer, setRoadLook: setFilletLook } = createIntersectionFilletLayers()
		const bikeSurface = new BikeLanesLayer("surface")
		const bikeBridge = new BikeLanesLayer("bridge")
		const lanesSurface = new LaneDividersLayer("surface")
		const lanesBridge = new LaneDividersLayer("bridge")
		const crosswalksSurface = new CrosswalksLayer("surface")
		const crosswalksBridge = new CrosswalksLayer("bridge")
		const stairTreads = new CrosswalksLayer("surface", "steps")

		const entries = [
			{
				layer: sidewalkLayer,
				beforeStyleID: STYLE_SIDEWALK_LAYER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: true,
			},
			{
				layer: stairTreads,
				beforeStyleID: STYLE_STAIR_TREADS_LAYER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: false,
				minZoom: 14.5,
			},
			{
				layer: curbLayer,
				beforeStyleID: STYLE_SURFACE_ROAD_FILL_LAYER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: true,
			},
			{
				layer: bikeSurface,
				beforeStyleID: STYLE_BIKE_LANES_ANCHOR_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: true,
			},
			{
				layer: lanesSurface,
				beforeStyleID: STYLE_LANE_DIVIDER_CENTER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: true,
			},
			{
				layer: crosswalksSurface,
				beforeStyleID: STYLE_CROSSWALKS_LAYER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: true,
			},
			{
				layer: bikeBridge,
				beforeStyleID: `${STYLE_BIKE_LANES_ANCHOR_ID}--bridge`,
				fallbackSlot: "bridge-markings",
				streetZoomOnly: true,
			},
			{
				layer: lanesBridge,
				beforeStyleID: `${STYLE_LANE_DIVIDER_CENTER_ID}--bridge`,
				fallbackSlot: "bridge-markings",
				streetZoomOnly: true,
			},
			{
				layer: crosswalksBridge,
				beforeStyleID: `${STYLE_CROSSWALKS_LAYER_ID}--bridge`,
				fallbackSlot: "bridge-markings",
				streetZoomOnly: true,
			},
			{
				layer: createStreetFurnitureToggleLayer(),
				beforeStyleID: STYLE_CROSSWALKS_LAYER_ID,
				fallbackSlot: "surface-markings",
				streetZoomOnly: false,
			},
		] as const

		let activeAsphaltStart = ASPHALT_START_ZOOM

		const applyRoadLook = (resolved: ResolvedSceneLook) => {
			const crossfade = resolved.config.transitions?.zoom?.roadAsphaltCrossfade
			const start = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
			const end = crossfade ? Math.max(start + 0.05, crossfade[1]) : ASPHALT_END_ZOOM
			const roads = resolved.config.roads

			setFilletLook(start, end, roads?.sidewalkApron, roads?.local?.asphalt)
			bikeSurface.setRoadLook(start, end, roads?.bikeLane)
			bikeBridge.setRoadLook(start, end, roads?.bikeLane)
			lanesSurface.setRoadLook(start, end, roads?.laneMarking)
			lanesBridge.setRoadLook(start, end, roads?.laneMarking)
			crosswalksSurface.setRoadLook(start, end)
			crosswalksBridge.setRoadLook(start, end)

			if (start !== activeAsphaltStart) {
				activeAsphaltStart = start
				const mountMinZoom = Math.max(0, start - 1)

				for (const { layer, streetZoomOnly } of entries) {
					if (streetZoomOnly && map.getLayer(layer.id)) {
						map.setLayerZoomRange(layer.id, mountMinZoom, MAX_STYLE_ZOOM)
					}
				}
			}
		}

		applyRoadLook(lookStore.resolved)
		const unsubscribeLook = lookStore.subscribe(applyRoadLook)

		const unsubscribeBridgeCorridors = layerHandles.subscribeSuppressedBridgeCorridors((corridors) => {
			lanesBridge.setSuppressedCorridors(corridors)
			bikeBridge.setSuppressedCorridors(corridors)
		})

		const mount = () => {
			if (entries.every(({ layer }) => Boolean(map.getLayer(layer.id)))) return

			const style = map.getStyle()

			if (!style?.layers?.length) return

			const coordinator = getRuntimeStyleCoordinator(map)

			for (const entry of entries) {
				const { layer, beforeStyleID, fallbackSlot, streetZoomOnly } = entry

				if (map.getLayer(layer.id)) continue
				const beforeID = map.getLayer(beforeStyleID) ? beforeStyleID : coordinator.beforeSlot(fallbackSlot)
				map.addLayer(layer, beforeID)

				if (streetZoomOnly) {
					// Keep street-marking layers mounted one zoom below the threshold so timed fade-outs finish.
					map.setLayerZoomRange(layer.id, Math.max(0, activeAsphaltStart - 1), MAX_STYLE_ZOOM)
				} else if ("minZoom" in entry) {
					map.setLayerZoomRange(layer.id, entry.minZoom, MAX_STYLE_ZOOM)
				}
			}
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unsubscribeLook()
			unsubscribeBridgeCorridors()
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
	}, [map, lookStore, layerHandles])

	return null
}
