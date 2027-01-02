// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<CompactBuildings>` draws compact building tiles from `?buildings3d=<tileset>` with
 *   {@link CompactBuildingsLayer} and city models with {@link CityModelsLayer}.
 *
 *   Stock `fill-extrusion` layers stay clamped while compact tileset rendering is active,
 *   and `MWB2` tiles begin streaming and dithering in as soon as the camera tilts at building zoom.
 */

import { type CityTileset, cityTilesetPath } from "@mailwoman/structures/city-tilesets"
import cityTilesets from "@mailwoman/structures/data/city-tilesets.json" with { type: "json" }
import landmarksData from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { isPublicLandmark, type Landmark } from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"
import { useEffect, useRef, useState } from "react"
import { useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { beginThreeDPhase, useMemoryProfile } from "#memory/profile"
import { isLookDevMode, pageSearchParam } from "#routes"
import { activeBuildings3dTileset } from "#runtime/basemap/sources"
import { DWELL_MIN_PITCH, DWELL_MS, type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"
import type { CityModelsLayer } from "#scene/city-models/layer"

import { COMPACT_BRIDGES_LAYER_ID, COMPACT_BRIDGES_MIN_ZOOM, CompactBridgesLayer } from "./bridges/layer.ts"
import { shouldEngageCompactBuildings } from "./compact-buildings/handoff.ts"
import {
	BUILDING_TEXTURES_LAYER_ID,
	COMPACT_BUILDINGS_LAYER_ID,
	COMPACT_BUILDINGS_MIN_ZOOM,
	CompactBuildingsLayer,
	createBuildingTexturesToggleLayer,
} from "./compact-buildings/layer.ts"
import type { SpatialSuppressionShape } from "./compact-buildings/spatial-suppression.ts"
import { CUSTOM_MESH_TILES_LAYER_ID, CustomMeshTilesLayer } from "./custom-meshes/layer.ts"
import {
	applyLoadedBridgeCorridorSuppression,
	restoreBridgeCorridorSuppression,
	type SavedBridgeLayerFilters,
} from "./landmarks/bridge-suppression.ts"
import { LANDMARKS_LAYER_ID, LandmarksLayer } from "./landmarks/layer.ts"
import { collectLandmarkWatchBounds, collectLoadedLandmarkSuppressions } from "./landmarks/placement.ts"
import {
	collectActiveLandmarkCredits,
	type EarthRuntimeCatalogResponse,
	type EarthRuntimeMWC1Config,
	EarthRuntimeSessionStore,
	fetchPublicLandmarkCatalog,
	mergeLandmarkCatalogs,
	resolveLandmarkFetchRequest,
} from "./landmarks/runtime-catalog.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./look/bridge.tsx"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"

const COMPACT_BUILDINGS_ZOOM_OWNER = "compact-buildings"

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
const PUBLIC_LANDMARKS = (landmarksData as Landmark[]).filter(isPublicLandmark)

function watchIDsForLandmarks(landmarks: readonly Landmark[]): ReadonlySet<number> {
	return new Set(landmarks.flatMap((entry) => entry.suppressFeatureIDs ?? []))
}

function resolveLandmarkURL(path: string): string {
	return path.startsWith("/") ? path : new URL(path, PRODUCTION_CONFIG.tileWorkerURL).href
}

function isAdmittedRuntimeOrigin(resolved: URL): boolean {
	if (globalThis.location === undefined) return false

	if (resolved.origin === globalThis.location.origin) return true

	if (resolved.hostname === "127.0.0.1" || resolved.hostname === "localhost") {
		return globalThis.location.hostname === "localhost" || globalThis.location.hostname === "127.0.0.1"
	}

	return resolved.hostname === "mailwoman.post" || resolved.hostname.endsWith(".mailwoman.post")
}

/**
 * Resolves an optional explicit static runtime catalog URL from `?earth-runtime=<url>`
 * for local rendering smoke tests.
 *
 * Returns `null` when unset so production incurs zero extra requests.
 */
function resolveEarthRuntimeCatalogURL(): URL | null {
	const raw = pageSearchParam("earth-runtime")

	if (!raw || globalThis.location === undefined) return null

	try {
		const resolved = new URL(raw, globalThis.location.href)

		return isAdmittedRuntimeOrigin(resolved) ? resolved : null
	} catch {
		return null
	}
}

/**
 * Resolves an optional explicit runtime Worker origin from `?earth-runtime-origin=<url>`
 * so Earth connects to `POST /earth-runtime/v1/session`, `GET /earth-runtime/v1/catalog.json`,
 * and tokenized `GET /earth-runtime/v1/landmarks/:file`.
 */
function resolveEarthRuntimeWorkerOrigin(): URL | null {
	const raw = pageSearchParam("earth-runtime-origin")

	if (!raw || globalThis.location === undefined) return null

	try {
		const resolved = new URL(raw, globalThis.location.href)

		return isAdmittedRuntimeOrigin(resolved) ? new URL("/", resolved) : null
	} catch {
		return null
	}
}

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
	const bridgesTileset = pageSearchParam("bridges3d")
	const cityModelsEnabled = pageSearchParam("plateau") !== null
	// The layers wait for the crash guard's reading, and stay off for a load whose guard tripped.
	const profile = useMemoryProfile()
	const budget = profile?.threeD ? profile.budget : null
	const map = tileset && budget ? (mapRef?.getMap() ?? null) : null

	const [buildingsEngaged, setBuildingsEngaged] = useState(false)
	const cityDwell = useCameraDwell(cityModelsEnabled ? map : null, CITY_MODELS_DWELL, runtimeReady)
	const buildingsRef = useRef<CompactBuildingsLayer | null>(null)
	const compactBridgesRef = useRef<CompactBridgesLayer | null>(null)
	const cityModelsRef = useRef<CityModelsLayer | null>(null)
	const cityBoundsRef = useRef<Array<readonly [number, number, number, number]>>([])
	const landmarkFallbackAreasRef = useRef<ReadonlyArray<readonly [number, number, number, number]>>([])
	const watchIDsRef = useRef<ReadonlySet<number>>(watchIDsForLandmarks(PUBLIC_LANDMARKS))

	const watchBoundsRef = useRef<Array<readonly [number, number, number, number]>>(
		collectLandmarkWatchBounds(PUBLIC_LANDMARKS)
	)

	const mwc1WatchBoundsRef = useRef<ReadonlyArray<readonly [number, number, number, number]>>([])
	const mwc1SuppressedIDsRef = useRef<ReadonlySet<number>>(new Set())
	const landmarkSuppressedIDsRef = useRef<ReadonlySet<number>>(new Set())
	const [mwc1Config, setMWC1Config] = useState<EarthRuntimeMWC1Config | null>(null)
	const mwc1RuntimeBaseURLRef = useRef<URL | null>(null)
	const runtimeSessionRef = useRef<EarthRuntimeSessionStore | null>(null)

	const suppressedAssemblyIDsRef = useRef<ReadonlySet<number>>(new Set())
	const suppressedShapesRef = useRef<readonly SpatialSuppressionShape[]>([])
	const activeBridgeCorridorsRef = useRef<ReadonlyArray<readonly (readonly [number, number])[]>>([])
	const cityArmedRef = useRef(false)

	// Register the building-textures toggle and clamp stock fill-extrusion layers.
	// Compact MWB2 tiles then dither in directly without low-resolution fallback towers.
	useEffect(() => {
		if (!map || !tileset) return

		const toggleLayer = createBuildingTexturesToggleLayer()
		const extrusionRanges = new Map<string, [number, number]>()
		let engagedLocal = false

		const syncEngagement = () => {
			if (engagedLocal) return

			if (shouldEngageCompactBuildings({ zoom: map.getZoom(), pitch: map.getPitch(), everEngaged: false })) {
				engagedLocal = true
				setBuildingsEngaged(true)
			}
		}

		const coordinator = getRuntimeStyleCoordinator(map)

		const discoverStyleLayers = () => {
			const style = map.getStyle()

			if (!style?.layers?.length) return

			if (!map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
				map.addLayer(toggleLayer, coordinator.beforeSlot("point-labels"))
				map.setLayerZoomRange(BUILDING_TEXTURES_LAYER_ID, COMPACT_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)
			}

			for (const styleLayer of style.layers) {
				if (
					"source-layer" in styleLayer &&
					styleLayer["source-layer"] === "buildings" &&
					styleLayer.type === "fill-extrusion" &&
					!extrusionRanges.has(styleLayer.id)
				) {
					const minzoom = styleLayer.minzoom ?? 0
					const maxzoom = styleLayer.maxzoom ?? MAX_STYLE_ZOOM
					extrusionRanges.set(styleLayer.id, [minzoom, maxzoom])

					coordinator.setClaimedZoomRange(
						COMPACT_BUILDINGS_ZOOM_OWNER,
						styleLayer.id,
						minzoom,
						Math.min(maxzoom, COMPACT_BUILDINGS_MIN_ZOOM)
					)
				}
			}

			syncEngagement()
		}

		const onStyleLoad = () => {
			extrusionRanges.clear()
			discoverStyleLayers()
		}

		discoverStyleLayers()
		map.on("pitch", syncEngagement)
		map.on("move", syncEngagement)
		map.on("style.load", onStyleLoad)
		map.on("styledata", discoverStyleLayers)
		map.on("load", discoverStyleLayers)

		return () => {
			map.off("pitch", syncEngagement)
			map.off("move", syncEngagement)
			map.off("style.load", onStyleLoad)
			map.off("styledata", discoverStyleLayers)
			map.off("load", discoverStyleLayers)

			if (map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
				map.removeLayer(BUILDING_TEXTURES_LAYER_ID)
			}

			for (const [id, [minzoom, maxzoom]] of extrusionRanges) {
				coordinator.releaseZoomRange(COMPACT_BUILDINGS_ZOOM_OWNER, id)

				if (map.getLayer(id)) {
					map.setLayerZoomRange(id, minzoom, maxzoom)
				}
			}
		}
	}, [map, tileset])

	// Mount LandmarksLayer immediately (even at pitch 0°) so GLB v2 landmarks always render
	// with multi-material COLOR_0 vertex colors, solar lighting, and smooth pitch accordion
	// without handing off from deck.gl's monochrome fallback when the camera tilts.
	useEffect(() => {
		if (!map || !tileset) return

		const savedBridgeFilters: SavedBridgeLayerFilters = new Map()
		const runtimeWorkerOrigin = resolveEarthRuntimeWorkerOrigin()
		const runtimeCatalogURL = runtimeWorkerOrigin ? null : resolveEarthRuntimeCatalogURL()

		const sessionClient = runtimeWorkerOrigin
			? new EarthRuntimeSessionStore({ runtimeOrigin: runtimeWorkerOrigin })
			: null

		runtimeSessionRef.current = sessionClient
		const runtimeBaseURL = runtimeWorkerOrigin ?? (runtimeCatalogURL ? new URL("/", runtimeCatalogURL) : null)
		mwc1RuntimeBaseURLRef.current = runtimeBaseURL

		let pendingSuppressionTimer: ReturnType<typeof setTimeout> | null = null
		let pendingLoaded: readonly Landmark[] = []
		let lastFlushedLoadedKey = ""

		const flushSuppressions = () => {
			pendingSuppressionTimer = null

			if (runtimeDisposed) return

			const loaded = pendingLoaded

			const loadedKey = loaded
				.map((entry) => entry.id)
				.toSorted()
				.join(",")

			if (loadedKey === lastFlushedLoadedKey) return
			lastFlushedLoadedKey = loadedKey

			// Whole-assembly spatial suppression ignores fallbackAreas, so pass a zero slot limit.
			const suppression = collectLoadedLandmarkSuppressions(
				loaded,
				{ minLon: -180, maxLon: 180, minLat: -90, maxLat: 90 },
				0
			)

			landmarkSuppressedIDsRef.current = suppression.assemblyIDs
			const mergedIDs = new Set([...suppression.assemblyIDs, ...mwc1SuppressedIDsRef.current])
			suppressedAssemblyIDsRef.current = mergedIDs
			suppressedShapesRef.current = suppression.spatialShapes
			activeBridgeCorridorsRef.current = suppression.bridgeCorridors
			buildingsRef.current?.setSuppressions(mergedIDs, suppression.spatialShapes)
			// Whole-assembly spatial suppression handles landmarks without per-vertex GPU slicing.
			const hadFallbackAreas = landmarkFallbackAreasRef.current.length > 0
			landmarkFallbackAreasRef.current = []

			if (hadFallbackAreas || cityBoundsRef.current.length) {
				buildingsRef.current?.setHiddenAreas([...cityBoundsRef.current])
			}

			applyLoadedBridgeCorridorSuppression(map, suppression.bridgeCorridors, savedBridgeFilters)
			layerHandles.setSuppressedBridgeCorridors(suppression.bridgeCorridors)
			layerHandles.setActiveLandmarkCredits(collectActiveLandmarkCredits(loaded))
			layerHandles.bridgeHeightSampler.setLoadedLandmarks(loaded)
			compactBridgesRef.current?.setSuppressedCorridors(suppression.bridgeCorridors)
		}

		const landmarksLayer = new LandmarksLayer({
			landmarks: PUBLIC_LANDMARKS,
			resolveModelURL: resolveLandmarkURL,
			resolveModelRequest: (landmark, path) =>
				resolveLandmarkFetchRequest(landmark, path, {
					publicTileOrigin: PRODUCTION_CONFIG.tileWorkerURL,
					runtimeBaseURL,
					...(sessionClient ? { getRuntimeToken: (pathname) => sessionClient.getTokenForPath(pathname) } : {}),
				}),
			heightSampler: layerHandles.bridgeHeightSampler,
			onLoadedChange: (loaded) => {
				pendingLoaded = loaded

				if (pendingSuppressionTimer === null) {
					pendingSuppressionTimer = setTimeout(flushSuppressions, 80)
				}
			},
		})

		landmarksLayer.setSceneLook(lookStore.resolved)

		let runtimeDisposed = false
		let activePublicLandmarks: readonly Landmark[] = PUBLIC_LANDMARKS
		let activeRuntimePayload: EarthRuntimeCatalogResponse | null = null

		const syncMergedCatalog = () => {
			if (runtimeDisposed) return

			const merged = mergeLandmarkCatalogs(activePublicLandmarks, activeRuntimePayload)
			watchIDsRef.current = watchIDsForLandmarks(merged.landmarks)
			watchBoundsRef.current = collectLandmarkWatchBounds(merged.landmarks)
			buildingsRef.current?.setWatchAssemblyIDs(watchIDsRef.current)
			buildingsRef.current?.setWatchSuppressionBounds(watchBoundsRef.current)
			landmarksLayer.setLandmarks(merged.landmarks)
			const nextMWC1 = activeRuntimePayload?.mwc1 ?? null
			mwc1WatchBoundsRef.current = nextMWC1?.bounds ?? []
			buildingsRef.current?.setWatchMWC1Bounds(mwc1WatchBoundsRef.current)
			setMWC1Config(nextMWC1)
		}

		const applyRuntimeCatalogPayload = (payload: EarthRuntimeCatalogResponse | null) => {
			activeRuntimePayload = payload
			syncMergedCatalog()
		}

		void fetchPublicLandmarkCatalog(PRODUCTION_CONFIG.tileWorkerURL, PUBLIC_LANDMARKS).then((next) => {
			if (runtimeDisposed || next === activePublicLandmarks) return

			activePublicLandmarks = next
			syncMergedCatalog()
		})

		const refreshRuntimeCatalog = async (forceSessionRefresh = false) => {
			if (runtimeDisposed) return

			if (sessionClient) {
				try {
					const payload = await sessionClient.fetchCatalog(forceSessionRefresh)
					applyRuntimeCatalogPayload(payload)
				} catch {
					applyRuntimeCatalogPayload(null)
				}

				return
			}

			if (!runtimeCatalogURL) return

			try {
				const response = await fetch(runtimeCatalogURL.href, { cache: "no-store" })

				if (!response.ok) {
					applyRuntimeCatalogPayload(null)

					return
				}

				const payload = (await response.json()) as EarthRuntimeCatalogResponse
				applyRuntimeCatalogPayload(payload)
			} catch {
				// Graceful fallback to public/procedural landmarks when runtime catalog is unreachable.
				applyRuntimeCatalogPayload(null)
			}
		}

		const onRuntimeRefresh = () => {
			void refreshRuntimeCatalog(true)
		}

		const hasRuntimeSource = Boolean(sessionClient || runtimeCatalogURL)

		if (hasRuntimeSource) {
			void refreshRuntimeCatalog(false)
			globalThis.addEventListener("mailwoman:earth-runtime-refresh", onRuntimeRefresh)
		}

		const unsubscribeLook = lookStore.subscribe((resolved) => {
			landmarksLayer.setSceneLook(resolved)
		})

		const unregisterLandmarks = layerHandles.registerLandmarks(landmarksLayer)

		const mountLandmarks = () => {
			if (map.getLayer(LANDMARKS_LAYER_ID)) return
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

			const beforeSymbol = getRuntimeStyleCoordinator(map).beforeSlot("point-labels")
			map.addLayer(landmarksLayer, beforeSymbol)

			if (buildingsHidden) {
				map.setLayoutProperty(LANDMARKS_LAYER_ID, "visibility", "none")
			}

			if (activeBridgeCorridorsRef.current.length) {
				applyLoadedBridgeCorridorSuppression(map, activeBridgeCorridorsRef.current, savedBridgeFilters)
			}
		}

		const onStyleReload = () => {
			savedBridgeFilters.clear()
			mountLandmarks()
		}

		mountLandmarks()
		map.on("style.load", onStyleReload)
		map.on("styledata", mountLandmarks)
		map.on("load", mountLandmarks)
		map.on("idle", mountLandmarks)

		return () => {
			runtimeDisposed = true

			if (pendingSuppressionTimer !== null) {
				clearTimeout(pendingSuppressionTimer)
				pendingSuppressionTimer = null
			}

			sessionClient?.clear()
			runtimeSessionRef.current = null
			mwc1RuntimeBaseURLRef.current = null
			mwc1WatchBoundsRef.current = []
			mwc1SuppressedIDsRef.current = new Set()
			landmarkSuppressedIDsRef.current = new Set()

			if (hasRuntimeSource) {
				globalThis.removeEventListener("mailwoman:earth-runtime-refresh", onRuntimeRefresh)
			}

			unregisterLandmarks()
			unsubscribeLook()
			map.off("style.load", onStyleReload)
			map.off("styledata", mountLandmarks)
			map.off("load", mountLandmarks)
			map.off("idle", mountLandmarks)
			suppressedAssemblyIDsRef.current = new Set()
			suppressedShapesRef.current = []
			activeBridgeCorridorsRef.current = []
			landmarkFallbackAreasRef.current = []
			restoreBridgeCorridorSuppression(map, savedBridgeFilters)
			layerHandles.setSuppressedBridgeCorridors([])
			layerHandles.setActiveLandmarkCredits([])
			layerHandles.bridgeHeightSampler.setLoadedLandmarks([])

			if (map.getLayer(LANDMARKS_LAYER_ID)) {
				map.removeLayer(LANDMARKS_LAYER_ID)
			}
		}
	}, [map, tileset, lookStore, layerHandles])

	useEffect(() => {
		if (!map || !tileset || !buildingsEngaged) return

		const buildings = new CompactBuildingsLayer(
			(z, x, y) => new URL(`${tileset}/${z}/${x}/${y}.bin`, PRODUCTION_CONFIG.tileWorkerURL).href,
			{
				gpuTimer: pageSearchParam("profile") !== null,
				retainRawTiles: isLookDevMode(),
			}
		)

		buildings.setSceneLook(lookStore.resolved)
		buildings.setWatchAssemblyIDs(watchIDsRef.current)
		buildings.setWatchSuppressionBounds(watchBoundsRef.current)
		buildings.setWatchMWC1Bounds(mwc1WatchBoundsRef.current)
		buildings.setSuppressions(suppressedAssemblyIDsRef.current, suppressedShapesRef.current)

		const syncHiddenAreas = () => {
			buildings.setHiddenAreas([...landmarkFallbackAreasRef.current, ...cityBoundsRef.current])
		}

		const compactBridges = bridgesTileset
			? new CompactBridgesLayer({
					tileURL: (z, x, y) => new URL(`${bridgesTileset}/${z}/${x}/${y}.bin`, PRODUCTION_CONFIG.tileWorkerURL).href,
					heightSampler: layerHandles.bridgeHeightSampler,
				})
			: null

		compactBridges?.setSceneLook(lookStore.resolved)
		compactBridges?.setSuppressedCorridors(activeBridgeCorridorsRef.current)
		compactBridgesRef.current = compactBridges

		const unsubscribeLook = lookStore.subscribe((resolved) => {
			buildings.setSceneLook(resolved)
			compactBridges?.setSceneLook(resolved)
		})

		const unregisterLayer = layerHandles.registerCompactBuildings(buildings)
		const unregisterBridges = compactBridges ? layerHandles.registerCompactBridges(compactBridges) : null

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

			syncHiddenAreas()
			endPhase = guardUntilIdle(map)
			const beforeSymbol = getRuntimeStyleCoordinator(map).beforeSlot("point-labels")
			const beforeLandmarks = map.getLayer(LANDMARKS_LAYER_ID) ? LANDMARKS_LAYER_ID : beforeSymbol
			map.addLayer(buildings, beforeLandmarks)
			map.setLayerZoomRange(COMPACT_BUILDINGS_LAYER_ID, COMPACT_BUILDINGS_MIN_ZOOM, MAX_STYLE_ZOOM)

			if (compactBridges && !map.getLayer(COMPACT_BRIDGES_LAYER_ID)) {
				map.addLayer(compactBridges, beforeLandmarks)
				map.setLayerZoomRange(COMPACT_BRIDGES_LAYER_ID, COMPACT_BRIDGES_MIN_ZOOM, MAX_STYLE_ZOOM)
			}

			if (buildingsHidden) {
				map.setLayoutProperty(COMPACT_BUILDINGS_LAYER_ID, "visibility", "none")

				if (compactBridges && map.getLayer(COMPACT_BRIDGES_LAYER_ID)) {
					map.setLayoutProperty(COMPACT_BRIDGES_LAYER_ID, "visibility", "none")
				}
			}

			buildingsRef.current = buildings
		}

		const onStyleReload = () => {
			mount()
		}

		mount()
		map.on("style.load", onStyleReload)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			unregisterLayer()
			unregisterBridges?.()
			unsubscribeLook()
			map.off("style.load", onStyleReload)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)
			endPhase?.()
			buildingsRef.current = null
			compactBridgesRef.current = null

			if (map.getLayer(COMPACT_BRIDGES_LAYER_ID)) {
				map.removeLayer(COMPACT_BRIDGES_LAYER_ID)
			}

			if (map.getLayer(COMPACT_BUILDINGS_LAYER_ID)) {
				map.removeLayer(COMPACT_BUILDINGS_LAYER_ID)
			}
		}
	}, [map, tileset, bridgesTileset, buildingsEngaged, lookStore, layerHandles])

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
				(covered) => {
					cityBoundsRef.current = covered.map((city) => city.bounds)
					buildingsRef.current?.setHiddenAreas([...landmarkFallbackAreasRef.current, ...cityBoundsRef.current])
				},
				budget
			)

			cityModels.setActivating(cityArmedRef.current)
			endPhase = guardUntilIdle(map)
			map.addLayer(cityModels, getRuntimeStyleCoordinator(map).beforeSlot("point-labels"))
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

	useEffect(() => {
		const runtimeBaseURL = mwc1RuntimeBaseURLRef.current

		if (!map || !tileset || !buildingsEngaged || !mwc1Config || !runtimeBaseURL) return

		const sessionClient = runtimeSessionRef.current

		const customMeshes = new CustomMeshTilesLayer({
			config: mwc1Config,
			runtimeBaseURL,
			...(sessionClient ? { getPrefixToken: (prefix) => sessionClient.getTokenForPrefix(prefix) } : {}),
			onSuppressionChange: (ids) => {
				mwc1SuppressedIDsRef.current = ids
				const mergedIDs = new Set([...landmarkSuppressedIDsRef.current, ...ids])
				suppressedAssemblyIDsRef.current = mergedIDs
				buildingsRef.current?.setSuppressedAssemblyIDs(mergedIDs)
			},
		})

		customMeshes.setSceneLook(lookStore.resolved)

		const unsubscribeLook = lookStore.subscribe((resolved) => {
			customMeshes.setSceneLook(resolved)
		})

		const unregisterCustomMeshes = layerHandles.registerCustomMeshes(customMeshes)

		const mountCustomMeshes = () => {
			if (map.getLayer(CUSTOM_MESH_TILES_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return

			const beforeSlot = map.getLayer(LANDMARKS_LAYER_ID)
				? LANDMARKS_LAYER_ID
				: getRuntimeStyleCoordinator(map).beforeSlot("point-labels")

			map.addLayer(customMeshes, beforeSlot)
		}

		mountCustomMeshes()
		map.on("style.load", mountCustomMeshes)
		map.on("styledata", mountCustomMeshes)
		map.on("load", mountCustomMeshes)

		return () => {
			unregisterCustomMeshes()
			unsubscribeLook()
			map.off("style.load", mountCustomMeshes)
			map.off("styledata", mountCustomMeshes)
			map.off("load", mountCustomMeshes)
			mwc1SuppressedIDsRef.current = new Set()
			suppressedAssemblyIDsRef.current = new Set(landmarkSuppressedIDsRef.current)
			buildingsRef.current?.setSuppressedAssemblyIDs(suppressedAssemblyIDsRef.current)

			if (map.getLayer(CUSTOM_MESH_TILES_LAYER_ID)) {
				map.removeLayer(CUSTOM_MESH_TILES_LAYER_ID)
			}
		}
	}, [map, tileset, buildingsEngaged, mwc1Config, lookStore, layerHandles])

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
