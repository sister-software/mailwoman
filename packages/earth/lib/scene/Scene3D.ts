// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Scene3D>` draws street furniture, modeled landmarks, and PLATEAU city models through a
 *   deck.gl overlay interleaved with MapLibre layers so meshes share the map's depth buffer.
 *
 *   Trees render through the dedicated WebGL2 instanced tree layer.
 */

import type { MapView } from "@deck.gl/core"
import { Tile3DLayer } from "@deck.gl/geo-layers"
import { MapLibreOverlay, type MapLibreOverlayProps } from "@deck.gl/maplibre"
import { SimpleMeshLayer } from "@deck.gl/mesh-layers"
import { Tiles3DLoader } from "@loaders.gl/tiles-3d/3d-tiles"
import { BUILDING_MODELED_STATE } from "@mailwoman/cartographer/base/buildings"
import {
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanStreetsTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { hexToByteRGB } from "@mailwoman/cartographer/styles/color"
import { isGlobeRenderingAtZoom } from "@mailwoman/react/map/canvas/projection"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import landmarkList from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import plateauTilesets from "@mailwoman/structures/data/plateau-tilesets.json" with { type: "json" }
import { electedPlateauTilesets, plateauTilesetsInView, type PlateauTileset } from "@mailwoman/structures/jp/plateau"
import {
	isGLBLandmark,
	isPublicLandmark,
	landmarkCovering,
	LandmarkModelFormat,
	readLandmarkMesh,
	type Landmark,
	type LandmarkGLBModel,
} from "@mailwoman/structures/landmarks"
import { Matrix4, Vector3 } from "@math.gl/core/matrix"
import { Ellipsoid } from "@math.gl/geospatial/ellipsoid"
import type { Map as MapInstance, MapSourceDataEvent } from "maplibre-gl"
import type React from "react"
import { useEffect, useMemo, useRef } from "react"
import { useControl, useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { bytesPerTileset, type ThreeDBudget } from "#memory/device-tier"
import { beginThreeDPhase } from "#memory/profile"
import { activeBuildings3dTileset, isPlateauImageryEnabled } from "#runtime/basemap/sources"
import { DWELL_MIN_PITCH, DWELL_MS, type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"
import { LANDMARK_MODEL_CACHE_LIMIT, LandmarkModelCache } from "#scene/landmark-cache"

import { COMPACT_BUILDINGS_LAYER_ID } from "./compact-buildings/layer.ts"
import { STREET_FURNITURE_LAYER_ID } from "./Crosswalks.tsx"
import { MapLibreSyncedMapView } from "./deck-camera.ts"
import { LANDMARKS_LAYER_ID } from "./landmarks/layer.ts"
import { type SceneMesh, StreetProp, streetPropMeshes, tokyoSkytreeMesh, tokyoTowerMesh } from "./meshes.ts"
import {
	buildOverheadPowerNetwork,
	buildPowerLineSegmentIndex,
	createOverheadPowerLineLayer,
	inferPoleHeadingFromPowerLines,
	type OverheadPowerSpan,
	type PowerLineSegmentIndex,
	queryPolePoints,
	queryPowerLineFeatures,
} from "./power-lines.ts"
import { buildRoadSegmentIndex, inferPropHeading } from "./prop-orientation.ts"
import { coveringRoadsTileQueryKey, queryCachedRoadsFeatures, resolveRoadsSourceID } from "./roads-source-cache.ts"
import { getRuntimeStyleCoordinator } from "./runtime-style-coordinator.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "./threshold-transition.ts"

/**
 * A street-furniture point from the `infrastructure` source layer.
 */
interface PropInstance {
	position: [number, number]
	prop: StreetProp
	/**
	 * The heading the prop faces, in degrees clockwise from north.
	 */
	heading: number
}

// Exclude `sign` (`stop`, `give_way`, `speed_camera`) because OSM maps stop/give_way nodes
// on road centerlines where a standing 3D red panel intrudes into traffic lanes.
const STREET_PROPS = new Set<unknown>(Object.values(StreetProp).filter((prop) => prop !== StreetProp.Sign))

/**
 * The zoom below which the overlay clears general street props.
 *
 * A prop is about a meter across, a pixel or two below z16.
 */
const PROP_MIN_ZOOM = 16

/**
 * The zoom at which utility poles and 3D overhead power lines rise off the ground.
 */
const POWER_MIN_ZOOM = 18
const PROP_ZOOM_HYSTERESIS = 0.08
const MIN_PROP_HEIGHT_SCALE = 0.02

/**
 * The landmarks the overlay draws from a model, from `packages/structures/data/landmarks.json`.
 * hrt leaves their footprints out of the building tiles, and {@link markModeledFootprints}
 * hides them in older tiles.
 */
const LANDMARKS = (landmarkList as Landmark[]).filter(isPublicLandmark)

/**
 * The mesh builder for each landmark whose model is procedural, by landmark id.
 */
const PROCEDURAL_LANDMARK_MESHES: Readonly<Record<string, () => SceneMesh>> = {
	"tokyo-tower": tokyoTowerMesh,
	"tokyo-skytree": tokyoSkytreeMesh,
}

/**
 * The zoom from which the overlay downloads a converted landmark model whose anchor is near the view.
 * The Eiffel Tower's model is about 560 KB gzipped.
 */
const LANDMARK_MODEL_MIN_ZOOM = 12

/**
 * A converted landmark model in the attribute layout `SimpleMeshLayer` reads.
 *
 * The model has no normals, so the layer shades each triangle flat from its screen-space derivatives.
 */
interface LandmarkModelMesh {
	attributes: { positions: { value: Float32Array; size: 3 } }
	indices: { value: Uint32Array; size: 1 }
}

/**
 * Returns the view's bounds widened by half their width and height on each side.
 *
 * Callers share one bounds lookup across all landmark and street-prop containment checks.
 */
function expandedViewBounds(map: MapInstance): LatLonBounds {
	const bounds = map.getBounds()
	const lonMargin = (bounds.getEast() - bounds.getWest()) / 2
	const latMargin = (bounds.getNorth() - bounds.getSouth()) / 2

	return {
		minLon: bounds.getWest() - lonMargin,
		maxLon: bounds.getEast() + lonMargin,
		minLat: bounds.getSouth() - latMargin,
		maxLat: bounds.getNorth() + latMargin,
	}
}

interface MapLibreCameraInternals {
	_camera?: {
		transform?: Record<string, unknown>
		projectedCamera?: {
			height?: number
			width?: number
			elevation?: number
			nearZ?: number
			farZ?: number
		}
	}
	getCanvas?: () => HTMLCanvasElement
}

/**
 * Exposes MapLibre 6's camera transform as `map.transform`.
 *
 * `@deck.gl/mapbox` 9.4 reads `height`, `elevation`, `_nearZ`, and `_farZ` from `map.transform`.
 * MapLibre 6.20 moved those metrics to `map._camera.projectedCamera`.
 */
function exposeTransform(map: MapInstance): void {
	if ("transform" in map) return

	const adapter = {
		get height(): number {
			const internals = map as MapInstance & MapLibreCameraInternals

			return internals._camera?.projectedCamera?.height ?? internals.getCanvas?.().clientHeight ?? 0
		},
		get width(): number {
			const internals = map as MapInstance & MapLibreCameraInternals

			return internals._camera?.projectedCamera?.width ?? internals.getCanvas?.().clientWidth ?? 0
		},
		get elevation(): number {
			const internals = map as MapInstance & MapLibreCameraInternals

			return internals._camera?.projectedCamera?.elevation ?? 0
		},
		get _nearZ(): number | undefined {
			const internals = map as MapInstance & MapLibreCameraInternals

			return internals._camera?.projectedCamera?.nearZ
		},
		get _farZ(): number | undefined {
			const internals = map as MapInstance & MapLibreCameraInternals

			return internals._camera?.projectedCamera?.farZ
		},
	}

	Object.defineProperty(map, "transform", {
		configurable: true,
		get(this: MapLibreCameraInternals) {
			return this._camera?.transform ?? adapter
		},
	})
}

/**
 * Whether photographic PLATEAU city models are enabled for the current page.
 *
 * Off by default so Japanese cities draw through the map's styled building layer.
 */
const PLATEAU_IMAGERY_ENABLED = isPlateauImageryEnabled(PRODUCTION_CONFIG)

const CITY_MODELS = electedPlateauTilesets(
	plateauTilesets.map(({ bounds: [west = 0, south = 0, east = 0, north = 0], ...tileset }): PlateauTileset => ({
		...tileset,
		bounds: [west, south, east, north],
	}))
)

/**
 * The zoom from which the city models load and start to fade in.
 */
const CITY_MODEL_MIN_ZOOM = 14.5

/**
 * The zoom at which the city models are opaque and replace the extruded footprints they cover.
 */
const CITY_MODEL_OPAQUE_ZOOM = 15.5

/**
 * The city models' opacity at a zoom, in steps of 0.1 so a zoom gesture redraws
 * the overlay at most ten times.
 */
function cityModelOpacity(zoom: number): number {
	const ramp = (zoom - CITY_MODEL_MIN_ZOOM) / (CITY_MODEL_OPAQUE_ZOOM - CITY_MODEL_MIN_ZOOM)

	return Math.round(Math.min(Math.max(ramp, 0), 1) * 10) / 10
}

/**
 * Tileset options that lower a tileset by its geoid height along the local vertical.
 *
 * A PLATEAU building placed above the WGS84 ellipsoid then stands on the map's 0 m ground.
 *
 * Tile3DLayer reads `loadOptions` once per tileset URL.
 * The cache keeps one object per tileset.
 *
 * Tileset3D's default 32 MB cache holds fewer PLATEAU tiles than one ward's view uses.
 * It then destroys tiles that are drawn or still loading.
 * A destroyed tile fails to parse with `assert failed: gltf`.
 */
const cityModelLoadOptions = new Map<string, { tileset: CityModelTilesetOptions }>()

interface CityModelTilesetOptions {
	modelMatrix: Matrix4
	maximumMemoryUsage: number
	maximumScreenSpaceError: number
	maxRequests: number
}

/**
 * Tile requests each tileset keeps in flight.
 *
 * Tileset3D defaults to 64.
 * Tileset3D defaults to 64 parallel requests.
 *
 * PLATEAU's host drops connections at that concurrency when several wards load.
 */
const CITY_MODEL_MAX_REQUESTS = 12

/**
 * The camera a PLATEAU tileset waits for before it joins the view.
 */
const CITY_MODEL_DWELL: DwellCriteria = { minZoom: CITY_MODEL_MIN_ZOOM, minPitch: DWELL_MIN_PITCH, dwellMs: DWELL_MS }

/**
 * The screen-space error in pixels a tile may show before its children load.
 * Tileset3D defaults to 8.
 */
const CITY_MODEL_SCREEN_SPACE_ERROR = 16

/**
 * The load options for one tileset, with its share of the tier's budget when it first joins.
 *
 * Tile3DLayer reads the options once, so a tileset keeps the share it joined with.
 */
function loadOptionsFor(
	{ url, bounds: [west, south, east, north], geoidHeight }: PlateauTileset,
	drawing: number,
	budget: ThreeDBudget
) {
	let options = cityModelLoadOptions.get(url)

	if (!options) {
		const up = Ellipsoid.WGS84.geodeticSurfaceNormalCartographic([(west + east) / 2, (south + north) / 2, 0])
		const offset = new Vector3(up).scale(-geoidHeight)

		options = {
			tileset: {
				modelMatrix: new Matrix4().translate(offset),
				maximumMemoryUsage: bytesPerTileset(budget, drawing) / (1024 * 1024),
				maximumScreenSpaceError: CITY_MODEL_SCREEN_SPACE_ERROR,
				maxRequests: CITY_MODEL_MAX_REQUESTS,
			},
		}

		cityModelLoadOptions.set(url, options)
	}

	return options
}

/**
 * The zoom below which the city model layers are removed.
 */
const CITY_MODEL_KEEP_ZOOM = 14

/**
 * The city models to keep as layers, updating `kept`, the URLs kept so far.
 *
 * The app destroys a tileset when it removes a Tile3DLayer.
 * A tile still loading then fails with `assert failed: gltf`.
 *
 * A tileset joins when it enters the view at `CITY_MODEL_MIN_ZOOM`.
 *
 * It leaves only when the view zooms out past `CITY_MODEL_KEEP_ZOOM` or moves a full view away from it.
 * While `joining` is false, the tilesets kept so far stay and no new one joins.
 */
function cityModelsToKeep(map: MapInstance, kept: Set<string>, joining: boolean): PlateauTileset[] {
	const zoom = map.getZoom()

	if (zoom < CITY_MODEL_KEEP_ZOOM) {
		kept.clear()

		return []
	}

	const bounds = map.getBounds()
	const [west, south, east, north] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]

	if (joining && zoom >= CITY_MODEL_MIN_ZOOM) {
		for (const tileset of plateauTilesetsInView(CITY_MODELS, [west, south, east, north])) {
			kept.add(tileset.url)
		}
	}

	const width = east - west
	const height = north - south

	const nearby = new Set(
		plateauTilesetsInView(CITY_MODELS, [west - width, south - height, east + width, north + height]).map((t) => t.url)
	)

	for (const url of kept) {
		if (!nearby.has(url)) {
			kept.delete(url)
		}
	}

	return CITY_MODELS.filter((tileset) => kept.has(tileset.url))
}

function containsPoint({ bounds: [west, south, east, north] }: PlateauTileset, [lng, lat]: number[]): boolean {
	return latLonBoundsContain({ minLon: west, maxLon: east, minLat: south, maxLat: north }, lat!, lng!)
}

/**
 * Sets the modeled state on each loaded footprint whose first vertex lies inside a
 * drawn city model, or whose vertex mean lies within a landmark's suppression radius,
 * and clears it from footprints that left both.
 *
 * The building layers then skip those footprints, so a model and an extrusion never draw the same building.
 *
 * `marked` holds the ids currently in the modeled state.
 */
function markModeledFootprints(
	map: MapInstance,
	cityModels: PlateauTileset[],
	landmarks: Landmark[],
	marked: Set<string | number>
): void {
	// The footprints come from the separate buildings tileset when the style loads one, else from the basemap.
	const source = map.getSource(MailwomanBuildingsTileSetID) ? MailwomanBuildingsTileSetID : MailwomanBaseTileSetID
	const target = { source, sourceLayer: "buildings" }
	const covered = new Set<string | number>()

	if (cityModels.length || landmarks.length) {
		// Build a coarse degree bounding box over active city models and landmarks so the 99%+
		// of viewport buildings outside any modeled footprint reject in four float comparisons.
		const LANDMARK_DEG_MARGIN = 0.005
		let minLon = Infinity
		let minLat = Infinity
		let maxLon = -Infinity
		let maxLat = -Infinity

		for (const tileset of cityModels) {
			const [west, south, east, north] = tileset.bounds
			minLon = Math.min(minLon, west)
			minLat = Math.min(minLat, south)
			maxLon = Math.max(maxLon, east)
			maxLat = Math.max(maxLat, north)
		}

		for (const landmark of landmarks) {
			const [lng, lat] = landmark.anchor
			minLon = Math.min(minLon, lng - LANDMARK_DEG_MARGIN)
			minLat = Math.min(minLat, lat - LANDMARK_DEG_MARGIN)
			maxLon = Math.max(maxLon, lng + LANDMARK_DEG_MARGIN)
			maxLat = Math.max(maxLat, lat + LANDMARK_DEG_MARGIN)
		}

		for (const feature of map.querySourceFeatures(source, { sourceLayer: "buildings" })) {
			const { id, geometry } = feature

			if (id == null || covered.has(id)) continue

			const ring =
				geometry.type === "Polygon"
					? geometry.coordinates[0]
					: geometry.type === "MultiPolygon"
						? geometry.coordinates[0]?.[0]
						: undefined

			const vertex = ring?.[0]

			if (!vertex) continue

			const vLon = vertex[0] ?? 0
			const vLat = vertex[1] ?? 0

			if (vLon < minLon || vLon > maxLon || vLat < minLat || vLat > maxLat) continue

			if (cityModels.some((tileset) => containsPoint(tileset, vertex))) {
				covered.add(id)

				continue
			}

			if (ring?.length && landmarks.length) {
				// A closed ring repeats its first vertex last, so the mean leaves that copy out.
				const count = ring.length > 1 ? ring.length - 1 : ring.length
				let sumLon = 0
				let sumLat = 0

				for (let i = 0; i < count; i++) {
					sumLon += ring[i]![0] ?? 0
					sumLat += ring[i]![1] ?? 0
				}

				if (landmarkCovering(landmarks, sumLon / count, sumLat / count)) {
					covered.add(id)
				}
			}
		}
	}

	for (const id of marked) {
		if (!covered.has(id)) {
			map.setFeatureState({ ...target, id }, { [BUILDING_MODELED_STATE]: false })
			marked.delete(id)
		}
	}

	for (const id of covered) {
		if (!marked.has(id)) {
			map.setFeatureState({ ...target, id }, { [BUILDING_MODELED_STATE]: true })
			marked.add(id)
		}
	}
}

/**
 * Adds the street-furniture points of loaded tiles to `cache`, keyed by position
 * so repeated copies collapse.
 *
 * A point whose `prop` this overlay has no mesh for is skipped.
 * A point without a stated heading faces north, as do points from tiles built
 * before the basemap wrote `direction`.
 *
 * Returns whether the cache gained a prop.
 */
function addLoadedProps(
	map: MapInstance,
	cache: Map<string, PropInstance>,
	powerLineIndex: PowerLineSegmentIndex,
	poleHeadings: ReadonlyMap<string, number>,
	includePoles: boolean
): boolean {
	let added = false
	const source = resolveRoadsSourceID(map)

	if (!source) return false

	const roadFeatures = queryCachedRoadsFeatures(map, source)
	const roadIndex = buildRoadSegmentIndex(roadFeatures)

	for (const feature of map.querySourceFeatures(source, {
		sourceLayer: "infrastructure",
		filter: ["has", "prop"],
	})) {
		if (feature.geometry.type !== "Point") continue
		const prop = feature.properties["prop"]

		if (!STREET_PROPS.has(prop)) continue

		if (prop === StreetProp.Pole && !includePoles) continue

		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const key = `${lon.toFixed(6)},${lat.toFixed(6)}`

		const poleHeading =
			prop === StreetProp.Pole
				? (poleHeadings.get(key) ?? inferPoleHeadingFromPowerLines(lon, lat, powerLineIndex))
				: null

		const existing = cache.get(key)

		if (existing) {
			if (poleHeading != null && Math.abs(existing.heading - poleHeading) > 0.5) {
				existing.heading = poleHeading
				added = true
			}

			continue
		}

		cache.set(key, {
			position: [lon, lat],
			prop: prop as StreetProp,
			heading:
				poleHeading ?? inferPropHeading(prop as StreetProp, lon, lat, feature.properties["direction"], roadIndex),
		})

		added = true
	}

	return added
}

/**
 * Removes the cached instances outside twice the visible bounds, keeping a margin
 * so a short pan reuses them.
 *
 * Returns whether the cache lost an instance.
 */
function pruneDistant(viewBounds: LatLonBounds, cache: Map<string, { position: [number, number] }>): boolean {
	let removed = false

	for (const [key, { position }] of cache) {
		if (!latLonBoundsContain(viewBounds, position[1], position[0])) {
			cache.delete(key)
			removed = true
		}
	}

	return removed
}

/**
 * Adapts a MapLibre map for `@deck.gl/maplibre`.
 *
 * `@deck.gl/maplibre` rejects expression arrays from `map.getProjection()`.
 */
function adaptMapForDeckOverlay(map: MapInstance): MapInstance {
	const boundMethods = new Map<PropertyKey, unknown>()

	const getProjection = () => {
		const projection = map.getProjection()

		if (!Array.isArray(projection?.type)) return projection

		return { type: isGlobeRenderingAtZoom(projection, map.getZoom()) ? "globe" : "mercator" }
	}

	return new Proxy(map, {
		get(target, property) {
			if (property === "getProjection") {
				return getProjection
			}

			const value: unknown = Reflect.get(target, property, target)

			if (typeof value !== "function") return value

			let bound = boundMethods.get(property)

			if (!bound) {
				bound = value.bind(target)
				boundMethods.set(property, bound)
			}

			return bound
		},
		set(target, property, value) {
			boundMethods.delete(property)

			return Reflect.set(target, property, value, target)
		},
	})
}

type EarthOverlayProps = Omit<MapLibreOverlayProps, "views"> & {
	views?: MapView | MapView[]
}

class ExpressionCompatibleMapLibreOverlay extends MapLibreOverlay {
	constructor(props: EarthOverlayProps) {
		super(props as MapLibreOverlayProps)
	}

	override onAdd(map: MapInstance): HTMLDivElement {
		return super.onAdd(adaptMapForDeckOverlay(map))
	}
}

function isStyleLayerVisible(map: MapInstance, layerID: string): boolean | null {
	if (!map.getLayer(layerID)) return null

	try {
		return map.getLayoutProperty(layerID, "visibility") !== "none"
	} catch {
		return null
	}
}

function areBuildings3DVisible(map: MapInstance): boolean {
	for (const id of [COMPACT_BUILDINGS_LAYER_ID, "vector-buildings", "buildings-extruded"]) {
		const visible = isStyleLayerVisible(map, id)

		if (visible !== null) return visible
	}

	return true
}

/**
 * Mounts the deck.gl overlay on the surrounding `<Map>`.
 *
 * The overlay draws a tree mesh at each `kind=tree` point in the loaded tiles
 * and hides the extruded tree layers.
 * From z16 it also draws a street-furniture mesh at each `infrastructure` point that has a `prop`.
 */
export const Scene3D: React.FC<{ runtimeReady: boolean; budget: ThreeDBudget }> = ({ runtimeReady, budget }) => {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	if (map) {
		exposeTransform(map)
	}

	// A PLATEAU tileset joins only when `?plateau` opts in and the camera rests at street zoom.
	// The first join also needs a tilted camera.
	const cityDwell = useCameraDwell(PLATEAU_IMAGERY_ENABLED ? map : null, CITY_MODEL_DWELL, runtimeReady)
	const joiningRef = useRef(false)
	const scheduleRef = useRef<(() => void) | null>(null)

	useEffect(() => {
		joiningRef.current = cityDwell.armed
		scheduleRef.current?.()
	}, [cityDwell.armed])

	// Preserve whatever cursor MapLibre or `useMapPick` placed on the canvas.
	// Deck's default `getCursor` writes `grab` on every render frame and overrides `pointer` on labels.
	const overlay = useControl(({ map: controlMap }) => {
		const rawMap = controlMap.getMap()

		return new ExpressionCompatibleMapLibreOverlay({
			interleaved: true,
			views: new MapLibreSyncedMapView(rawMap),
			layers: [],
			getCursor: () => rawMap.getCanvas().style.cursor,
		})
	})

	const meshes = useMemo(
		() => ({
			procedural: LANDMARKS.filter((landmark) => landmark.model.format === LandmarkModelFormat.Procedural).map(
				(landmark) => {
					const build = PROCEDURAL_LANDMARK_MESHES[landmark.id]

					if (!build) throw new Error(`landmark ${landmark.id} is procedural but meshes.ts builds no mesh for it`)

					return { id: landmark.id, position: landmark.anchor, mesh: build() }
				}
			),
			props: streetPropMeshes(),
		}),
		[]
	)

	useEffect(() => {
		if (!map) return

		const props = new Map<string, PropInstance>()
		let powerSpans: readonly OverheadPowerSpan[] = []
		let allPowerSpans: readonly OverheadPowerSpan[] = []
		let powerSpansSignature = ""
		let sourceDataRevision = 0
		let lastSourceQueryKey = ""
		let lastPruneBoundsKey = ""
		const propRiseTransition = new ThresholdTransition()
		const powerRiseTransition = new ThresholdTransition()
		const modeledFootprints = new Set<string | number>()
		const keptCityModels = new Set<string>()
		// Each converted landmark model by landmark id, or `null` while it downloads or after it failed.
		// Bounded LRU eviction drops off-screen meshes so deck.gl disposes their
		// GPU buffers and CPU typed arrays.
		const landmarkModels = new LandmarkModelCache<LandmarkModelMesh>(LANDMARK_MODEL_CACHE_LIMIT)
		let nearLandmarkIDs = new Set<string>()
		let drawnLandmarks = ""
		let drawnProps = -1
		let drawnPowerSignature = ""
		let drawnPropRise = -1
		let drawnPowerRise = -1
		let drawnCityModels: string | null = null
		let drawnTilesets = new Set<string>()
		let drawnStreetFurnitureVisible = true
		let drawnBuildings3DVisible = true
		let changed = true

		// The entry is set before the download, so each model downloads once while resident.
		const loadLandmarkModel = (landmark: Landmark & { model: LandmarkGLBModel }) => {
			landmarkModels.markLoading(landmark.id)

			const modelURL = landmark.model.path.startsWith("/")
				? landmark.model.path
				: new URL(landmark.model.path, PRODUCTION_CONFIG.tileWorkerURL).href

			void fetch(modelURL)
				.then((response) => {
					if (!response.ok) throw new Error(`${landmark.model.path} answered ${response.status}`)

					return response.arrayBuffer()
				})
				.then((bytes) => {
					const { positions, indices } = readLandmarkMesh(new Uint8Array(bytes))

					landmarkModels.setLoaded(
						landmark.id,
						{
							attributes: { positions: { value: positions, size: 3 } },
							indices: { value: indices, size: 1 },
						},
						nearLandmarkIDs
					)

					changed = true
					schedule()
				})
				.catch((error: unknown) => console.warn(`landmark model ${landmark.id} did not load`, error))
		}

		// Every read of the style runs once the style has loaded and `getStyle()` lists its layers.
		const update = () => {
			if (!map.isStyleLoaded()) return

			const zoom = map.getZoom()
			const nowMs = performance.now()
			const streetFurnitureVisible = isStyleLayerVisible(map, STREET_FURNITURE_LAYER_ID) ?? true
			const buildings3DVisible = areBuildings3DVisible(map)

			const riseSample = propRiseTransition.sample(streetFurnitureVisible ? zoom : 0, nowMs, {
				threshold: PROP_MIN_ZOOM,
				hysteresis: PROP_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			const powerSample = powerRiseTransition.sample(streetFurnitureVisible ? zoom : 0, nowMs, {
				threshold: POWER_MIN_ZOOM,
				hysteresis: PROP_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			const propRise = streetFurnitureVisible ? riseSample.weight : 0
			const powerRise = streetFurnitureVisible ? powerSample.weight : 0
			const showProps = streetFurnitureVisible && (riseSample.active || riseSample.animating || propRise > 0)
			const showPower = streetFurnitureVisible && (powerSample.active || powerSample.animating || powerRise > 0)
			const viewBounds = zoom >= LANDMARK_MODEL_MIN_ZOOM || showProps || showPower ? expandedViewBounds(map) : null

			if (!showProps && !showPower) {
				changed ||= props.size > 0 || powerSpans.length > 0
				props.clear()
				powerSpans = []
				allPowerSpans = []
				powerSpansSignature = ""
				lastSourceQueryKey = ""
				lastPruneBoundsKey = ""
			} else {
				const queryKey = coveringRoadsTileQueryKey(map, sourceDataRevision, `${+showProps}${+showPower}`)

				if (queryKey !== lastSourceQueryKey) {
					lastSourceQueryKey = queryKey
					let powerLineIndex: PowerLineSegmentIndex = { segments: [] }
					let poleHeadings: ReadonlyMap<string, number> = new Map()

					if (showPower) {
						const powerFeatures = queryPowerLineFeatures(map)
						const polePoints = queryPolePoints(map)
						powerLineIndex = buildPowerLineSegmentIndex(powerFeatures)
						const network = buildOverheadPowerNetwork(powerFeatures, polePoints)
						allPowerSpans = network.spans
						poleHeadings = network.poleHeadings
					} else {
						allPowerSpans = []
						props.forEach((inst, key) => inst.prop === StreetProp.Pole && (changed = props.delete(key) || changed))
					}

					changed = addLoadedProps(map, props, powerLineIndex, poleHeadings, showPower) || changed
				}

				if (showPower) {
					powerSpans = allPowerSpans.filter((s) => latLonBoundsContain(viewBounds!, s.position[1], s.position[0]))
					const nextSig = powerSpans.map((s) => s.key).join("|")
					changed ||= nextSig !== powerSpansSignature
					powerSpansSignature = nextSig
				} else if (powerSpans.length) {
					powerSpans = []
					powerSpansSignature = ""
					changed = true
				}

				const b = viewBounds!
				const pruneBoundsKey = `${b.minLon.toFixed(4)},${b.minLat.toFixed(4)},${b.maxLon.toFixed(4)},${b.maxLat.toFixed(4)}`

				if (pruneBoundsKey !== lastPruneBoundsKey) {
					lastPruneBoundsKey = pruneBoundsKey
					changed = pruneDistant(b, props) || changed
				}
			}

			// Photographic PLATEAU tilesets stay off unless `?plateau` opts in.
			const cityModels =
				buildings3DVisible && PLATEAU_IMAGERY_ENABLED ? cityModelsToKeep(map, keptCityModels, joiningRef.current) : []

			const opacity = cityModelOpacity(zoom)
			const cityModelKey = `${opacity} ${cityModels.map((tileset) => tileset.url).join(" ")}`

			// A tileset that joins starts the 3D phase until the map next goes idle.
			if (cityModels.some((tileset) => !drawnTilesets.has(tileset.url))) {
				map.once("idle", beginThreeDPhase())
			}

			drawnTilesets = new Set(cityModels.map((tileset) => tileset.url))

			const webglLandmarksActive =
				map.getLayer(LANDMARKS_LAYER_ID) != null || activeBuildings3dTileset(PRODUCTION_CONFIG) != null

			const landmarksNear =
				buildings3DVisible && !webglLandmarksActive && viewBounds
					? LANDMARKS.filter((landmark) => latLonBoundsContain(viewBounds, landmark.anchor[1], landmark.anchor[0]))
					: []

			nearLandmarkIDs = new Set(landmarksNear.map((landmark) => landmark.id))
			const landmarkKey = landmarksNear.map((landmark) => landmark.id).join(",")

			// While the models fade in, the footprints under them stay drawn, so the two cross-fade.
			if (cityModels.length || landmarksNear.length || modeledFootprints.size) {
				markModeledFootprints(map, opacity === 1 ? cityModels : [], landmarksNear, modeledFootprints)
			}

			if (buildings3DVisible && zoom >= LANDMARK_MODEL_MIN_ZOOM) {
				for (const landmark of landmarksNear.filter(isGLBLandmark)) {
					if (landmarkModels.has(landmark.id)) {
						landmarkModels.touch(landmark.id)
					} else {
						loadLandmarkModel(landmark)
					}
				}
			}

			if (landmarkModels.evictOverflow(nearLandmarkIDs).length) {
				changed = true
			}

			if (
				!changed &&
				drawnProps === props.size &&
				drawnPowerSignature === powerSpansSignature &&
				drawnPropRise === propRise &&
				drawnPowerRise === powerRise &&
				drawnCityModels === cityModelKey &&
				drawnLandmarks === landmarkKey &&
				drawnStreetFurnitureVisible === streetFurnitureVisible &&
				drawnBuildings3DVisible === buildings3DVisible
			) {
				if (riseSample.animating || powerSample.animating) {
					schedule()
				}

				return
			}

			changed = false
			drawnProps = props.size
			drawnPowerSignature = powerSpansSignature
			drawnPropRise = propRise
			drawnPowerRise = powerRise
			drawnCityModels = cityModelKey
			drawnLandmarks = landmarkKey
			drawnStreetFurnitureVisible = streetFurnitureVisible
			drawnBuildings3DVisible = buildings3DVisible

			// Interleaved deck.gl layers join the end of MapLibre's layer list unless they name a `beforeId`.
			// Place them before the first non-pavement symbol layer so meshes draw over roads and under labels.
			// `@deck.gl/mapbox` reads the prop from every layer and declares it in an
			// internal type, so each layer spreads it in from this object.
			const placement = { beforeId: getRuntimeStyleCoordinator(map).beforeSlot("point-labels") }

			const landmarkMaterial = {
				ambient: 0.55,
				diffuse: 0.6,
				shininess: 24,
				specularColor: [40, 40, 40] as [number, number, number],
			}

			const landmarkLayers = [
				...meshes.procedural
					.filter((landmark) => nearLandmarkIDs.has(landmark.id))
					.map(
						(landmark) =>
							new SimpleMeshLayer({
								id: `landmark-${landmark.id}`,
								...placement,
								data: [landmark],
								mesh: landmark.mesh,
								getPosition: (d: typeof landmark) => d.position,
								getColor: [255, 255, 255],
								material: landmarkMaterial,
							})
					),
				...LANDMARKS.filter((landmark) => isGLBLandmark(landmark) && nearLandmarkIDs.has(landmark.id)).flatMap(
					(landmark) => {
						const mesh = landmarkModels.get(landmark.id)

						return mesh
							? [
									new SimpleMeshLayer({
										id: `landmark-${landmark.id}`,
										...placement,
										data: [landmark],
										mesh,
										getPosition: (d: Landmark) => d.anchor,
										// deck.gl's yaw turns counterclockwise seen from above, and a landmark's yaw turns clockwise.
										getOrientation: (d: Landmark) => [0, -d.yaw, 0],
										getColor: hexToByteRGB(landmark.color ?? "#ffffff"),
										material: landmarkMaterial,
									}),
								]
							: []
					}
				),
			]

			const cachedProps = [...props.values()]
			const propHeightScale = Math.max(MIN_PROP_HEIGHT_SCALE, propRise)
			const poleHeightScale = Math.max(MIN_PROP_HEIGHT_SCALE, powerRise)

			const propLayers = Object.values(StreetProp).flatMap((prop) => {
				const instances = cachedProps.filter((instance) => instance.prop === prop)
				const zScale = prop === StreetProp.Pole ? poleHeightScale : propHeightScale

				return instances.length
					? [
							new SimpleMeshLayer<PropInstance>({
								id: `street-prop-${prop}`,
								...placement,
								data: instances,
								mesh: meshes.props[prop],
								getPosition: (d) => d.position,
								// deck.gl's yaw turns counterclockwise seen from above, and an OSM heading turns clockwise.
								getOrientation: (d) => [0, -d.heading, 0],
								getScale: [1, 1, zScale],
								getColor: [255, 255, 255],
								updateTriggers: { getScale: zScale },
								material: { ambient: 0.6, diffuse: 0.55, shininess: 16, specularColor: [30, 30, 30] },
							}),
						]
					: []
			})

			const powerLineLayers = createOverheadPowerLineLayer(powerSpans, powerRise, placement.beforeId)

			overlay.setProps({
				layers: [
					...propLayers,
					...powerLineLayers,
					...landmarkLayers,
					...cityModels.map(
						(tileset) =>
							new Tile3DLayer({
								// The wards of one designated city, such as Osaka's, are separate
								// tilesets under one city code, so only the URL tells them apart.
								// deck.gl refuses two layers with one id.
								id: `city-model-${tileset.url}`,
								...placement,
								data: tileset.url,
								loaders: [Tiles3DLoader],
								loadOptions: loadOptionsFor(tileset, cityModels.length, budget),
								opacity,
							})
					),
				],
			})

			if (riseSample.animating || powerSample.animating) {
				schedule()
			}
		}

		// A tile load can fire `sourcedata` more than once per frame.
		// Updates therefore run at most once per animation frame.
		let frame = 0

		const schedule = () => {
			if (!frame) {
				frame = requestAnimationFrame(() => {
					frame = 0
					update()
				})
			}
		}

		const seenLoadedTiles = new WeakSet<object>()

		const watched = new Set<string>([MailwomanBaseTileSetID, MailwomanStreetsTileSetID, MailwomanBuildingsTileSetID])

		const scheduleSource = (event: MapSourceDataEvent) => {
			if (!watched.has(event.sourceId)) return

			const tile = (event as MapSourceDataEvent & { tile?: { state?: string } }).tile

			if (!tile) {
				if (event.isSourceLoaded) {
					schedule()
				}

				return
			}

			if ((tile.state != null && tile.state !== "loaded") || seenLoadedTiles.has(tile)) return

			seenLoadedTiles.add(tile)
			sourceDataRevision += 1
			schedule()
		}

		let scheduledOpacity = cityModelOpacity(map.getZoom())

		// A zoom gesture redraws the overlay when city-model opacity or street-prop rise changes.
		const scheduleFade = () => {
			const zoom = map.getZoom()
			const opacity = cityModelOpacity(zoom)

			const crossedPropThreshold = propRiseTransition.active
				? zoom <= PROP_MIN_ZOOM - PROP_ZOOM_HYSTERESIS
				: zoom >= PROP_MIN_ZOOM

			const crossedPowerThreshold = powerRiseTransition.active
				? zoom <= POWER_MIN_ZOOM - PROP_ZOOM_HYSTERESIS
				: zoom >= POWER_MIN_ZOOM

			if (opacity !== scheduledOpacity || crossedPropThreshold || crossedPowerThreshold) {
				scheduledOpacity = opacity
				schedule()
			}
		}

		schedule()
		scheduleRef.current = schedule
		map.on("sourcedata", scheduleSource)
		map.on("styledata", schedule)
		map.on("moveend", schedule)
		map.on("zoom", scheduleFade)

		return () => {
			cancelAnimationFrame(frame)
			scheduleRef.current = null
			landmarkModels.clear()
			map.off("sourcedata", scheduleSource)
			map.off("styledata", schedule)
			map.off("moveend", schedule)
			map.off("zoom", scheduleFade)
		}
	}, [map, overlay, meshes, budget])

	return null
}
