// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CompactBuildings>` draws the compact building tiles that `?buildings3d=<tileset>` asks for with
 *   {@link CompactBuildingsLayer}, and the converted city models with {@link CityModelsLayer}.
 *
 *   It hides the vector-tile building footprints while they draw, and the compact
 *   buildings inside each city model that's drawn.
 *
 *   Each layer mounts the first time the camera rests on a view it draws for,
 *   after the geocoder runtime has loaded.
 *   From then on it keeps what it loaded, and fetches more only while the camera rests.
 */

import { type CityTileset, cityTilesetPath } from "@mailwoman/structures/city-tilesets"
import cityTilesets from "@mailwoman/structures/data/city-tilesets.json" with { type: "json" }
import landmarks from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { type Landmark, landmarkBounds } from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"
import { useEffect, useRef } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { beginThreeDPhase, useMemoryProfile } from "#memory/profile"
import { pageSearchParam } from "#routes"
import { activeBuildings3dTileset } from "#runtime/basemap/sources"
import { DWELL_MIN_PITCH, DWELL_MS, type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"
import type { CityModelsLayer } from "#scene/city-models/layer"

import {
	BUILDING_TEXTURES_LAYER_ID,
	COMPACT_BUILDINGS_LAYER_ID,
	COMPACT_BUILDINGS_MIN_ZOOM,
	CompactBuildingsLayer,
	createBuildingTexturesToggleLayer,
} from "./compact-buildings/layer.ts"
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
 * The camera the compact buildings wait for.
 */
const COMPACT_BUILDINGS_DWELL: DwellCriteria = {
	minZoom: COMPACT_BUILDINGS_MIN_ZOOM,
	minPitch: DWELL_MIN_PITCH,
	dwellMs: DWELL_MS,
}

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
	const tileset = activeBuildings3dTileset(PRODUCTION_CONFIG)
	const cityModelsEnabled = pageSearchParam("plateau") !== null
	// The layers wait for the crash guard's reading, and stay off for a load whose guard tripped.
	const profile = useMemoryProfile()
	const budget = profile?.threeD ? profile.budget : null
	const map = tileset && budget ? (mapRef?.getMap() ?? null) : null

	const buildingsDwell = useCameraDwell(map, COMPACT_BUILDINGS_DWELL, runtimeReady)
	const cityDwell = useCameraDwell(cityModelsEnabled ? map : null, CITY_MODELS_DWELL, runtimeReady)
	const buildingsRef = useRef<CompactBuildingsLayer | null>(null)
	const cityModelsRef = useRef<CityModelsLayer | null>(null)
	const cityArmedRef = useRef(false)

	// Register the lightweight building-textures toggle layer and clamp stock
	// fill-extrusion layers as soon as the map loads so flat initial views never smear
	// perspective towers over the map before the first 3D camera dwell.
	useEffect(() => {
		if (!map || !tileset) return

		const toggleLayer = createBuildingTexturesToggleLayer()
		const handedOff: Array<[id: string, range: [number, number]]> = []

		const mountToggle = () => {
			if (map.getLayer(BUILDING_TEXTURES_LAYER_ID) && handedOff.length) return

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
					!handedOff.some(([id]) => id === styleLayer.id)
				) {
					const range: [number, number] = [styleLayer.minzoom ?? 0, styleLayer.maxzoom ?? MAX_STYLE_ZOOM]
					map.setLayerZoomRange(styleLayer.id, range[0], Math.min(range[1], COMPACT_BUILDINGS_MIN_ZOOM))
					handedOff.push([styleLayer.id, range])
				}
			}
		}

		const onStyleLoad = () => {
			handedOff.length = 0
			mountToggle()
		}

		mountToggle()
		map.on("style.load", onStyleLoad)
		map.on("styledata", mountToggle)
		map.on("load", mountToggle)

		return () => {
			map.off("style.load", onStyleLoad)
			map.off("styledata", mountToggle)
			map.off("load", mountToggle)

			if (map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
				map.removeLayer(BUILDING_TEXTURES_LAYER_ID)
			}

			for (const [id, [minzoom, maxzoom]] of handedOff.filter(([layerID]) => map.getLayer(layerID))) {
				map.setLayerZoomRange(id, minzoom, maxzoom)
			}
		}
	}, [map, tileset])

	useEffect(() => {
		if (!map || !tileset || !buildingsDwell.everArmed) return

		const buildings = new CompactBuildingsLayer(
			(z, x, y) => new URL(`${tileset}/${z}/${x}/${y}.bin`, PRODUCTION_CONFIG.tileWorkerURL).href,
			{ gpuTimer: pageSearchParam("profile") !== null }
		)

		// Each vector building layer the compact layer takes over from, with the zoom range the style gave it.
		const handedOff: Array<[id: string, range: [number, number]]> = []
		let endPhase: (() => void) | null = null

		const mount = () => {
			if (map.getLayer(COMPACT_BUILDINGS_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return

			// Hide stock extruded 3D layers where compact buildings draw, while keeping flat 2D footprints
			// and outlines active underneath so neighborhoods stay populated while 3D tiles load.
			for (const styleLayer of style.layers) {
				if (
					"source-layer" in styleLayer &&
					styleLayer["source-layer"] === "buildings" &&
					styleLayer.type === "fill-extrusion"
				) {
					const range: [number, number] = [styleLayer.minzoom ?? 0, styleLayer.maxzoom ?? MAX_STYLE_ZOOM]
					map.setLayerZoomRange(styleLayer.id, range[0], Math.min(range[1], COMPACT_BUILDINGS_MIN_ZOOM))
					handedOff.push([styleLayer.id, range])
				}
			}

			buildings.setHiddenAreas(LANDMARK_AREAS)
			endPhase = guardUntilIdle(map)
			map.addLayer(buildings, findFirstSymbolLayer(map))
			map.setLayerZoomRange(COMPACT_BUILDINGS_LAYER_ID, COMPACT_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)
			buildingsRef.current = buildings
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
			endPhase?.()
			buildingsRef.current = null

			if (map.getLayer(COMPACT_BUILDINGS_LAYER_ID)) {
				map.removeLayer(COMPACT_BUILDINGS_LAYER_ID)
			}

			for (const [id, [minzoom, maxzoom]] of handedOff.filter(([layerID]) => map.getLayer(layerID))) {
				map.setLayerZoomRange(id, minzoom, maxzoom)
			}
		}
	}, [map, tileset, buildingsDwell.everArmed])

	useEffect(() => {
		if (!map || !budget || !cityModelsEnabled || !buildingsDwell.everArmed || !cityDwell.everArmed) return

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
	}, [map, budget, cityModelsEnabled, buildingsDwell.everArmed, cityDwell.everArmed])

	// Once mounted, compact MWB2 tiles stream continuously during pans (capped by MAX_REQUESTS).
	// Heavy 3D Tiles city models still wait for camera dwell.
	useEffect(() => {
		buildingsRef.current?.setFetching(buildingsDwell.everArmed)
	}, [buildingsDwell.everArmed])

	useEffect(() => {
		cityArmedRef.current = cityDwell.armed
		cityModelsRef.current?.setActivating(cityDwell.armed)
	}, [cityDwell.armed])

	return null
}
