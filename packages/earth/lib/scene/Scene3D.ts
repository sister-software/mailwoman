// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Scene3D>` draws trees and modeled landmarks as meshes through a deck.gl overlay interleaved
 *   with the MapLibre layers, so the meshes share the map's depth buffer with the extruded buildings.
 */

import { COORDINATE_SYSTEM } from "@deck.gl/core"
import { Tile3DLayer } from "@deck.gl/geo-layers"
import { MapboxOverlay } from "@deck.gl/mapbox"
import { SimpleMeshLayer } from "@deck.gl/mesh-layers"
import { Tiles3DLoader } from "@loaders.gl/3d-tiles"
import { BUILDING_MODELED_STATE } from "@mailwoman/cartographer/base/buildings"
import {
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanNatureTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { TreeLayers, TreePalette } from "@mailwoman/cartographer/base/trees"
import landmarkList from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import plateauTilesets from "@mailwoman/structures/data/plateau-tilesets.json" with { type: "json" }
import { electedPlateauTilesets, plateauTilesetsInView, type PlateauTileset } from "@mailwoman/structures/jp/plateau"
import {
	isGLBLandmark,
	landmarkCovering,
	LandmarkModelFormat,
	readLandmarkMesh,
	type Landmark,
	type LandmarkGLBModel,
} from "@mailwoman/structures/landmarks"
import { Matrix4, Vector3 } from "@math.gl/core"
import { Ellipsoid } from "@math.gl/geospatial"
import type { Map as MapInstance } from "maplibre-gl"
import type React from "react"
import { useEffect, useMemo, useRef } from "react"
import { useControl, useMap } from "react-map-gl/maplibre"

import { PRODUCTION_CONFIG } from "#config"
import { bytesPerTileset, type ThreeDBudget } from "#memory/device-tier"
import { beginThreeDPhase } from "#memory/profile"
import { pageTilesetParam } from "#routes"
import { DWELL_MIN_PITCH, DWELL_MS, type DwellCriteria, useCameraDwell } from "#scene/camera-dwell"
import { LANDMARK_MODEL_CACHE_LIMIT, LandmarkModelCache } from "#scene/landmark-cache"

import { byteRGB } from "./compact-buildings/decode.ts"
import {
	broadleafTreeMesh,
	coniferTreeMesh,
	directionHeading,
	type SceneMesh,
	StreetProp,
	streetPropMeshes,
	tokyoSkytreeMesh,
	tokyoTowerMesh,
} from "./meshes.ts"

/**
 * A tree point from the `trees` source layer, in meters.
 */
interface TreeInstance {
	position: [number, number]
	height: number
	crownDiameter: number
	conifer: boolean
}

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

const STREET_PROPS = new Set<unknown>(Object.values(StreetProp))

/**
 * The zoom below which the overlay clears its street props.
 *
 * A prop is about a meter across, a pixel or two below z16.
 */
const PROP_MIN_ZOOM = 16

/**
 * The landmarks the overlay draws from a model, from `packages/structures/data/landmarks.json`.
 * hrt leaves their footprints out of the building tiles, and {@link markModeledFootprints}
 * hides them in older tiles.
 */
const LANDMARKS = landmarkList as Landmark[]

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
 * Whether a point lies in the view's bounds widened by half their size on each side.
 */
function nearView(map: MapInstance, [longitude, latitude]: readonly [number, number]): boolean {
	const bounds = map.getBounds()
	const lonMargin = (bounds.getEast() - bounds.getWest()) / 2
	const latMargin = (bounds.getNorth() - bounds.getSouth()) / 2

	return (
		longitude >= bounds.getWest() - lonMargin &&
		longitude <= bounds.getEast() + lonMargin &&
		latitude >= bounds.getSouth() - latMargin &&
		latitude <= bounds.getNorth() + latMargin
	)
}

/**
 * The zoom below which the overlay clears its trees.
 *
 * Tiles supply tree points at z15.
 * The cached trees remain visible through z14 and fade with distance as the camera zooms out across z15.
 */
const TREE_MIN_ZOOM = 14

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
 * The PLATEAU building tilesets whose CKAN record states the elected site policy.
 */
/**
 * Whether the page draws buildings with the GPU building layer.
 * That layer also draws the converted city models.
 */
const GPU_BUILDINGS = pageTilesetParam("buildings3d") !== null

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
	return lng! >= west && lng! <= east && lat! >= south && lat! <= north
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

			if (vertex && cityModels.some((tileset) => containsPoint(tileset, vertex))) {
				covered.add(id)

				continue
			}

			if (ring?.length && landmarks.length) {
				// A closed ring repeats its first vertex last, so the mean leaves that copy out.
				const vertices = ring.length > 1 ? ring.slice(0, -1) : ring
				const longitude = vertices.reduce((sum, [x = 0]) => sum + x, 0) / vertices.length
				const latitude = vertices.reduce((sum, [, y = 0]) => sum + y, 0) / vertices.length

				if (landmarkCovering(landmarks, longitude, latitude)) {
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
 * Adds the tree points of the tiles the map has loaded to `cache`, keyed by position
 * so the copies that adjacent tiles repeat collapse to one.
 *
 * Returns whether the cache gained a tree.
 */
function addLoadedTrees(map: MapInstance, cache: Map<string, TreeInstance>): boolean {
	let added = false
	const source = map.getSource(MailwomanNatureTileSetID) ? MailwomanNatureTileSetID : MailwomanBaseTileSetID

	for (const feature of map.querySourceFeatures(source, {
		sourceLayer: "trees",
		filter: ["==", ["get", "kind"], "tree"],
	})) {
		if (feature.geometry.type !== "Point") continue
		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const key = `${lon.toFixed(6)},${lat.toFixed(6)}`
		const height = Number(feature.properties["height"])
		const crownDiameter = Number(feature.properties["crown_diameter"])

		if (cache.has(key) || !(height > 0 && crownDiameter > 0)) continue

		cache.set(key, {
			position: [lon, lat],
			height,
			crownDiameter,
			conifer: feature.properties["leaf_type"] === "needleleaved",
		})

		added = true
	}

	return added
}

/**
 * Adds the street-furniture points of the loaded tiles to `cache`,
 * keyed by position like {@link addLoadedTrees}.
 *
 * A point whose `prop` this overlay has no mesh for is skipped.
 * A point without a stated heading faces north, as do points from tiles built
 * before the basemap wrote `direction`.
 *
 * Returns whether the cache gained a prop.
 */
function addLoadedProps(map: MapInstance, cache: Map<string, PropInstance>): boolean {
	let added = false

	for (const feature of map.querySourceFeatures(MailwomanBaseTileSetID, {
		sourceLayer: "infrastructure",
		filter: ["has", "prop"],
	})) {
		if (feature.geometry.type !== "Point") continue
		const prop = feature.properties["prop"]

		if (!STREET_PROPS.has(prop)) continue
		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const key = `${lon.toFixed(6)},${lat.toFixed(6)}`

		if (cache.has(key)) continue

		cache.set(key, {
			position: [lon, lat],
			prop: prop as StreetProp,
			heading: directionHeading(feature.properties["direction"]) ?? 0,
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
function pruneDistant(map: MapInstance, cache: Map<string, { position: [number, number] }>): boolean {
	let removed = false

	for (const [key, { position }] of cache) {
		if (!nearView(map, position)) {
			cache.delete(key)
			removed = true
		}
	}

	return removed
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

	// A PLATEAU tileset joins only while the camera rests at street zoom after the runtime loads.
	// The first join also needs a tilted camera.
	const cityDwell = useCameraDwell(GPU_BUILDINGS ? null : map, CITY_MODEL_DWELL, runtimeReady)
	const joiningRef = useRef(false)
	const scheduleRef = useRef<(() => void) | null>(null)

	useEffect(() => {
		joiningRef.current = cityDwell.armed
		scheduleRef.current?.()
	}, [cityDwell.armed])

	// Preserve whatever cursor MapLibre or `useMapPick` placed on the canvas.
	// Deck's default `getCursor` writes `grab` on every render frame and overrides `pointer` on labels.
	const overlay = useControl(
		({ map: controlMap }) =>
			new MapboxOverlay({
				interleaved: true,
				layers: [],
				getCursor: () => controlMap.getMap().getCanvas().style.cursor,
			})
	)

	const meshes = useMemo(
		() => ({
			broadleaf: broadleafTreeMesh(TreePalette.trunk, TreePalette.crown),
			conifer: coniferTreeMesh(TreePalette.trunk, TreePalette.needleCrown),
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

		// Trees accumulate as tiles load and leave only when they fall far outside the view,
		// so a pan or a tile reload keeps the trees already drawn.
		// The overlay redraws only when the cache changes.
		const trees = new Map<string, TreeInstance>()
		const props = new Map<string, PropInstance>()
		const modeledFootprints = new Set<string | number>()
		const keptCityModels = new Set<string>()
		// Each converted landmark model by landmark id, or `null` while it downloads or after it failed.
		// Bounded LRU eviction drops off-screen meshes so deck.gl disposes their
		// GPU buffers and CPU typed arrays.
		const landmarkModels = new LandmarkModelCache<LandmarkModelMesh>(LANDMARK_MODEL_CACHE_LIMIT)
		let nearLandmarkIDs = new Set<string>()
		let drawnSize = -1
		let drawnProps = -1
		let drawnCityModels: string | null = null
		let drawnTilesets = new Set<string>()
		let changed = true

		// The entry is set before the download, so each model downloads once while resident.
		const loadLandmarkModel = (landmark: Landmark & { model: LandmarkGLBModel }) => {
			landmarkModels.markLoading(landmark.id)

			void fetch(new URL(landmark.model.path, PRODUCTION_CONFIG.tileWorkerURL))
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

			if (map.getZoom() < TREE_MIN_ZOOM) {
				changed ||= trees.size > 0
				trees.clear()
			} else {
				changed = addLoadedTrees(map, trees) || changed
				changed = pruneDistant(map, trees) || changed
			}

			if (map.getZoom() < PROP_MIN_ZOOM) {
				changed ||= props.size > 0
				props.clear()
			} else {
				changed = addLoadedProps(map, props) || changed
				changed = pruneDistant(map, props) || changed
			}

			// The GPU building layer draws the converted city models itself.
			const cityModels = GPU_BUILDINGS ? [] : cityModelsToKeep(map, keptCityModels, joiningRef.current)
			const opacity = cityModelOpacity(map.getZoom())
			const cityModelKey = `${opacity} ${cityModels.map((tileset) => tileset.url).join(" ")}`

			// A tileset that joins starts the 3D phase until the map next goes idle.
			if (cityModels.some((tileset) => !drawnTilesets.has(tileset.url))) {
				map.once("idle", beginThreeDPhase())
			}

			drawnTilesets = new Set(cityModels.map((tileset) => tileset.url))

			const landmarksNear = LANDMARKS.filter((landmark) => nearView(map, landmark.anchor))

			nearLandmarkIDs = new Set(landmarksNear.map((landmark) => landmark.id))

			// While the models fade in, the footprints under them stay drawn, so the two cross-fade.
			markModeledFootprints(map, opacity === 1 ? cityModels : [], landmarksNear, modeledFootprints)

			if (map.getZoom() >= LANDMARK_MODEL_MIN_ZOOM) {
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

			if (!changed && drawnSize === trees.size && drawnProps === props.size && drawnCityModels === cityModelKey) return
			changed = false
			drawnSize = trees.size
			drawnProps = props.size
			drawnCityModels = cityModelKey

			// The overlay draws every tree, so the extruded tree layers stay hidden while it is mounted.
			for (const layer of TreeLayers) {
				if (map.getLayer(layer.id) && map.getLayoutProperty(layer.id, "visibility") !== "none") {
					map.setLayoutProperty(layer.id, "visibility", "none")
				}
			}

			// Interleaved deck.gl layers join the end of MapLibre's layer list unless they name a `beforeId`.
			// Place them before the first symbol layer to keep every label drawn above the meshes.
			// `@deck.gl/mapbox` reads the prop from every layer and declares it in an
			// internal type, so each layer spreads it in from this object.
			const placement = { beforeId: map.getStyle().layers.find((layer) => layer.type === "symbol")?.id }

			const cached = [...trees.values()]

			const treeLayer = (id: string, data: TreeInstance[], mesh: typeof meshes.broadleaf) =>
				new SimpleMeshLayer<TreeInstance>({
					id,
					...placement,
					data,
					mesh,
					getPosition: (d) => d.position,
					getScale: (d) => [d.crownDiameter, d.crownDiameter, d.height],
					// A small per-tree variation in shade keeps a row of identical meshes from reading as one block.
					getColor: (d) => {
						const shade = 230 + ((d.position[0] * 1e6 + d.position[1] * 1e6) % 25)

						return [shade, shade, shade]
					},
					material: { ambient: 0.6, diffuse: 0.55, shininess: 8, specularColor: [20, 20, 20] },
				})

			const landmarkMaterial = {
				ambient: 0.55,
				diffuse: 0.6,
				shininess: 24,
				specularColor: [40, 40, 40] as [number, number, number],
			}

			const landmarkLayers = [
				...meshes.procedural.map(
					(landmark) =>
						new SimpleMeshLayer({
							id: `landmark-${landmark.id}`,
							...placement,
							data: [landmark],
							mesh: landmark.mesh,
							getPosition: (d: typeof landmark) => d.position,
							getColor: [255, 255, 255],
							coordinateSystem: COORDINATE_SYSTEM.LNGLAT,
							material: landmarkMaterial,
						})
				),
				...LANDMARKS.filter(isGLBLandmark).flatMap((landmark) => {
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
									getColor: byteRGB(landmark.color ?? "#ffffff"),
									coordinateSystem: COORDINATE_SYSTEM.LNGLAT,
									material: landmarkMaterial,
								}),
							]
						: []
				}),
			]

			const cachedProps = [...props.values()]

			const propLayers = Object.values(StreetProp).map(
				(prop) =>
					new SimpleMeshLayer<PropInstance>({
						id: `street-prop-${prop}`,
						...placement,
						data: cachedProps.filter((instance) => instance.prop === prop),
						mesh: meshes.props[prop],
						getPosition: (d) => d.position,
						// deck.gl's yaw turns counterclockwise seen from above, and an OSM heading turns clockwise.
						getOrientation: (d) => [0, -d.heading, 0],
						getColor: [255, 255, 255],
						material: { ambient: 0.6, diffuse: 0.55, shininess: 16, specularColor: [30, 30, 30] },
					})
			)

			overlay.setProps({
				layers: [
					...propLayers,
					treeLayer(
						"trees-broadleaf",
						cached.filter((tree) => !tree.conifer),
						meshes.broadleaf
					),
					treeLayer(
						"trees-conifer",
						cached.filter((tree) => tree.conifer),
						meshes.conifer
					),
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
								loader: Tiles3DLoader,
								loadOptions: loadOptionsFor(tileset, cityModels.length, budget),
								opacity,
							})
					),
				],
			})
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

		let scheduledOpacity = cityModelOpacity(map.getZoom())

		// A zoom gesture redraws the overlay only when the city models' opacity crosses a step.
		const scheduleFade = () => {
			const opacity = cityModelOpacity(map.getZoom())

			if (opacity !== scheduledOpacity) {
				scheduledOpacity = opacity
				schedule()
			}
		}

		schedule()
		scheduleRef.current = schedule
		map.on("sourcedata", schedule)
		map.on("moveend", schedule)
		map.on("zoom", scheduleFade)

		return () => {
			cancelAnimationFrame(frame)
			scheduleRef.current = null
			landmarkModels.clear()
			map.off("sourcedata", schedule)
			map.off("moveend", schedule)
			map.off("zoom", scheduleFade)
		}
	}, [map, overlay, meshes, budget])

	return null
}
