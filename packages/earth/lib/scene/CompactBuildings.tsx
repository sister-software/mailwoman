// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CompactBuildings>` draws compact building tiles from `?buildings3d=<tileset>` with
 *   {@link CompactBuildingsLayer} and city models with {@link CityModelsLayer}.
 *
 *   Flat initial views clamp stock `fill-extrusion` layers and skip `MWB2` downloads.
 *   A pitched camera extrudes stock vector volumes immediately while compact tiles load,
 *   then hands off with solid geometry and fades procedural facade textures in.
 */

import { type CityTileset, cityTilesetPath } from "@mailwoman/structures/city-tilesets"
import cityTilesets from "@mailwoman/structures/data/city-tilesets.json" with { type: "json" }
import landmarks from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { type Landmark, landmarkBounds } from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"
import { useCallback, useEffect, useRef, useState } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { beginThreeDPhase, useMemoryProfile } from "#memory/profile"
import { isLookDevMode, pageSearchParam } from "#routes"
import { activeBuildings3dTileset } from "#runtime/basemap/sources"
import { DWELL_MIN_PITCH, DWELL_MS, type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"
import type { CityModelsLayer } from "#scene/city-models/layer"

import { shouldEngageCompactBuildings, shouldShowFallbackExtrusion } from "./compact-buildings/handoff.ts"
import {
	BUILDING_TEXTURES_LAYER_ID,
	COMPACT_BUILDINGS_LAYER_ID,
	COMPACT_BUILDINGS_MIN_ZOOM,
	CompactBuildingsLayer,
	createBuildingTexturesToggleLayer,
} from "./compact-buildings/layer.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./look/bridge.tsx"
import { findFirstSymbolLayer } from "./mercator-world.ts"

/**
 * The highest zoom a MapLibre style layer can declare.
 */
const MAX_STYLE_ZOOM = 24

/**
 * The city model layer's id, repeated here so removing it needs no import of the layer's module.
 */
const CITY_MODELS_LAYER_ID = "city-models"

/**
 * The lowest zoom the city model layer draws at, repeated from its module for the same reason.
 */
const CITY_MODELS_MIN_ZOOM = 14

/**
 * The camera the city models wait for.
 */
const CITY_MODELS_DWELL: DwellCriteria = {
	minZoom: CITY_MODELS_MIN_ZOOM,
	minPitch: DWELL_MIN_PITCH,
	dwellMs: DWELL_MS,
}

const CITY_TILESETS = cityTilesets as CityTileset[]

/**
 * The square around each landmark inside which the building layer stops drawing,
 * because `<Scene3D>` draws the landmark's model there.
 *
 * Tiles built before a landmark joined the list still hold its footprint.
 *
 * The squares come first in the hidden-area list, so city models covering the
 * view cannot push them past the shader's limit.
 */
const LANDMARK_AREAS = (landmarks as Landmark[]).map(landmarkBounds)

/**
 * Marks the 3D phase as running until the map next goes idle or the returned function runs.
 */
function guardUntilIdle(map: MapLibreMap): () => void {
	const end = beginThreeDPhase()

	map.once("idle", end)

	return () => {
		map.off("idle", end)
		end()
	}
}

/**
 * Mounts the GPU building and city model layers under the map's first label layer
 * when the page asks for a compact building tileset.
 */
export function CompactBuildings({ runtimeReady }: { runtimeReady: boolean }): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()
	const tileset = activeBuildings3dTileset(PRODUCTION_CONFIG)
	const cityModelsEnabled = pageSearchParam("plateau") !== null
	// The layers wait for the crash guard's reading, and stay off for a load whose guard tripped.
	const profile = useMemoryProfile()
	const budget = profile?.threeD ? profile.budget : null
	const map = tileset && budget ? (mapRef?.getMap() ?? null) : null

	const [buildingsEngaged, setBuildingsEngaged] = useState(false)
	const cityDwell = useCameraDwell(cityModelsEnabled ? map : null, CITY_MODELS_DWELL, runtimeReady)
	const buildingsRef = useRef<CompactBuildingsLayer | null>(null)
	const cityModelsRef = useRef<CityModelsLayer | null>(null)
	const cityArmedRef = useRef(false)
	const compactReadyRef = useRef(false)
	const syncFallbackExtrusionRef = useRef<(() => void) | null>(null)

	const handleCompactReady = useCallback(() => {
		compactReadyRef.current = true
		syncFallbackExtrusionRef.current?.()
	}, [])

	// Register the lightweight building-textures toggle layer and manage stock fill-extrusion
	// zoom clamping: flat views stay clamped so perspective towers never smear, while tilting
	// pitch immediately un-clamps stock extrusion until compact MWB2 tiles cover the viewport.
	useEffect(() => {
		if (!map || !tileset) return

		const toggleLayer = createBuildingTexturesToggleLayer()
		const extrusionRanges = new Map<string, [number, number]>()
		let showingFallback: boolean | null = null
		let engagedLocal = false

		const syncExtrusionVisibility = () => {
			const zoom = map.getZoom()
			const pitch = map.getPitch()

			if (!engagedLocal && shouldEngageCompactBuildings({ zoom, pitch, everEngaged: false })) {
				engagedLocal = true
				setBuildingsEngaged(true)
			}

			if (!extrusionRanges.size) return

			const nextFallback = shouldShowFallbackExtrusion({ zoom, pitch, compactReady: compactReadyRef.current })

			if (nextFallback === showingFallback) return
			showingFallback = nextFallback

			for (const [id, [minzoom, maxzoom]] of extrusionRanges) {
				if (!map.getLayer(id)) continue

				map.setLayerZoomRange(id, minzoom, nextFallback ? maxzoom : Math.min(maxzoom, COMPACT_BUILDINGS_MIN_ZOOM))
			}
		}

		const discoverStyleLayers = () => {
			if (!map.getLayer(BUILDING_TEXTURES_LAYER_ID) || !extrusionRanges.size) {
				const style = map.getStyle()

				if (!style?.layers?.length) return

				if (!map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
					map.addLayer(toggleLayer, findFirstSymbolLayer(map))
					map.setLayerZoomRange(BUILDING_TEXTURES_LAYER_ID, COMPACT_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)
				}

				for (const styleLayer of style.layers) {
					if (
						"source-layer" in styleLayer &&
						styleLayer["source-layer"] === "buildings" &&
						styleLayer.type === "fill-extrusion" &&
						!extrusionRanges.has(styleLayer.id)
					) {
						extrusionRanges.set(styleLayer.id, [styleLayer.minzoom ?? 0, styleLayer.maxzoom ?? MAX_STYLE_ZOOM])
						showingFallback = null
					}
				}
			}

			syncExtrusionVisibility()
		}

		const onStyleLoad = () => {
			extrusionRanges.clear()
			showingFallback = null
			discoverStyleLayers()
		}

		syncFallbackExtrusionRef.current = syncExtrusionVisibility
		discoverStyleLayers()
		map.on("pitch", syncExtrusionVisibility)
		map.on("move", syncExtrusionVisibility)
		map.on("style.load", onStyleLoad)
		map.on("styledata", discoverStyleLayers)
		map.on("load", discoverStyleLayers)

		return () => {
			syncFallbackExtrusionRef.current = null
			map.off("pitch", syncExtrusionVisibility)
			map.off("move", syncExtrusionVisibility)
			map.off("style.load", onStyleLoad)
			map.off("styledata", discoverStyleLayers)
			map.off("load", discoverStyleLayers)

			if (map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
				map.removeLayer(BUILDING_TEXTURES_LAYER_ID)
			}

			for (const [id, [minzoom, maxzoom]] of extrusionRanges) {
				if (map.getLayer(id)) {
					map.setLayerZoomRange(id, minzoom, maxzoom)
				}
			}
		}
	}, [map, tileset])

	useEffect(() => {
		if (!map || !tileset || !buildingsEngaged) return

		compactReadyRef.current = false

		const buildings = new CompactBuildingsLayer(
			(z, x, y) => new URL(`${tileset}/${z}/${x}/${y}.bin`, PRODUCTION_CONFIG.tileWorkerURL).href,
			{
				gpuTimer: pageSearchParam("profile") !== null,
				retainRawTiles: isLookDevMode(),
				deferDrawUntilCovered: true,
				onViewportCovered: handleCompactReady,
			}
		)

		buildings.setSceneLook(lookStore.resolved)
		const unsubscribeLook = lookStore.subscribe((resolved) => buildings.setSceneLook(resolved))
		const unregisterLayer = layerHandles.registerCompactBuildings(buildings)

		let endPhase: (() => void) | null = null

		const mount = () => {
			if (map.getLayer(COMPACT_BUILDINGS_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return

			let buildingsHidden = false

			for (const styleLayer of style.layers) {
				if (
					"source-layer" in styleLayer &&
					styleLayer["source-layer"] === "buildings" &&
					styleLayer.type === "fill-extrusion" &&
					map.getLayoutProperty(styleLayer.id, "visibility") === "none"
				) {
					buildingsHidden = true
				}
			}

			buildings.setHiddenAreas(LANDMARK_AREAS)
			endPhase = guardUntilIdle(map)
			map.addLayer(buildings, findFirstSymbolLayer(map))
			map.setLayerZoomRange(COMPACT_BUILDINGS_LAYER_ID, COMPACT_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)

			if (buildingsHidden) {
				map.setLayoutProperty(COMPACT_BUILDINGS_LAYER_ID, "visibility", "none")
			}

			buildingsRef.current = buildings
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unregisterLayer()
			unsubscribeLook()
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)
			endPhase?.()
			buildingsRef.current = null
			compactReadyRef.current = false

			if (map.getLayer(COMPACT_BUILDINGS_LAYER_ID)) {
				map.removeLayer(COMPACT_BUILDINGS_LAYER_ID)
			}

			syncFallbackExtrusionRef.current?.()
		}
	}, [map, tileset, buildingsEngaged, handleCompactReady, lookStore, layerHandles])

	useEffect(() => {
		if (!map || !budget || !cityModelsEnabled || !buildingsEngaged || !cityDwell.everArmed) return

		let removed = false
		let endPhase: (() => void) | null = null

		// three.js and 3DTilesRendererJS load only on a page that draws city models.
		// The main bundle stays without them.
		void (async () => {
			const { CityModelsLayer } = await import("#scene/city-models/layer")

			if (removed || map.getLayer(CITY_MODELS_LAYER_ID)) return

			const cityModels = new CityModelsLayer(
				CITY_TILESETS,
				(city) => new URL(cityTilesetPath(city), PRODUCTION_CONFIG.tileWorkerURL).href,
				(covered) => buildingsRef.current?.setHiddenAreas([...LANDMARK_AREAS, ...covered.map((city) => city.bounds)]),
				budget
			)

			cityModels.setActivating(cityArmedRef.current)
			endPhase = guardUntilIdle(map)
			map.addLayer(cityModels, findFirstSymbolLayer(map))
			map.setLayerZoomRange(CITY_MODELS_LAYER_ID, CITY_MODELS_MIN_ZOOM, MAX_STYLE_ZOOM)
			cityModelsRef.current = cityModels
		})()

		return () => {
			removed = true
			endPhase?.()
			cityModelsRef.current = null

			if (map.getLayer(CITY_MODELS_LAYER_ID)) {
				map.removeLayer(CITY_MODELS_LAYER_ID)
			}
		}
	}, [map, budget, cityModelsEnabled, buildingsEngaged, cityDwell.everArmed])

	// Once mounted, compact MWB2 tiles stream continuously during pans (capped by MAX_REQUESTS).
	// Heavy 3D Tiles city models still wait for camera dwell.
	useEffect(() => {
		buildingsRef.current?.setFetching(buildingsEngaged)
	}, [buildingsEngaged])

	useEffect(() => {
		cityArmedRef.current = cityDwell.armed
		cityModelsRef.current?.setActivating(cityDwell.armed)
	}, [cityDwell.armed])

	return null
}
