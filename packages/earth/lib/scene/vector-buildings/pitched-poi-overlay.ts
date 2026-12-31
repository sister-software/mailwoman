// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Rooftop-elevated, 3D building-occluded POI, dot, and house-number overlay for pitched views.
 *
 * Projects visible points onto building roofs with `symbol-height-offset` and culls occluded ones.
 * Flat ground-level vector layers stay hidden until the camera returns near top-down.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type {
	ExpressionSpecification,
	FilterSpecification,
	GeoJSONSource,
	LayerSpecification,
	Map as MapLibreMap,
	MapSourceDataEvent,
	PaddingSpecification,
	SymbolLayerSpecification,
} from "maplibre-gl"

import { mercatorWorld } from "../mercator-world.ts"
import {
	type BuildingTileOcclusionIndex,
	compactAccordionAltitude,
	createOcclusionRayScratch,
	GROUND_ONLY_POI_KINDS,
	isPointOccludedByBuildings,
	type OcclusionRayScratch,
	resolvePointBuildingRoofM,
} from "./building-label-occlusion.ts"
import {
	ensurePitchedDotSprites,
	PITCHED_DOT_IMAGE_EXPR,
	resolvePitchedPOIAnchor,
	STREET_BIASED_POI_ANCHOR_OFFSET,
} from "./storefront-anchor.ts"

const PITCHED_POI_SOURCE_ID = "mailwoman-pitched-pois"
const PITCHED_POI_DOTS_LAYER_ID = "pois_dots_pitched"
const PITCHED_POI_LAYER_ID = "pois_pitched"
const PITCHED_POI_LANDMARKS_LAYER_ID = "pois_landmarks_pitched"
const PITCHED_ADDRESS_LAYER_ID = "address_label_pitched"

const MAPLIBRE_MAX_ZOOM = 24

/**
 * Minimum camera pitch in degrees at which the rooftop and occlusion overlay activates.
 */
export const PITCHED_OVERLAY_MIN_PITCH_DEG = 18

/**
 * Camera pitch in degrees below which an active rooftop overlay deactivates (hysteresis band).
 */
export const PITCHED_OVERLAY_DEACTIVATE_PITCH_DEG = 15

/**
 * Minimum map zoom at which the rooftop and occlusion overlay activates.
 */
export const PITCHED_OVERLAY_MIN_ZOOM = 15.4

/**
 * Map zoom below which an active rooftop overlay deactivates (hysteresis band).
 */
export const PITCHED_OVERLAY_DEACTIVATE_ZOOM = 15.1

const ADDRESS_PITCHED_MIN_ZOOM = 17.5
const ADDRESS_CLOSE_TALL_MIN_ZOOM = 19.5
const ADDRESS_LOW_RISE_MAX_ROOF_M = 14
const ROOF_ANCHOR_CLEARANCE_M = 1.8
const GROUND_ANCHOR_CLEARANCE_M = 1.5
const WALL_SNAP_METERS = 1.8
const BOUNDS_MARGIN_DEG = 0.004
const UPDATE_THROTTLE_MS = 160
const ZOOM_SETTLE_MS = 140
const FALLBACK_HIDE_BASE_DELAY_MS = 260

const DISTRICT_ZOOM = 16.2
const STREET_BLOCK_ZOOM = 17.4
const STOREFRONT_ZOOM = 18.6

const PITCHED_POI_PADDING: readonly [number, number, number, number] = [14, 10, 5, 2]
const PITCHED_LANDMARK_PADDING: readonly [number, number, number, number] = [12, 8, 4, 2]

const ROOF_HEIGHT_PROP = "mw:roofHeight"
const LAYER_ROLE_PROP = "mw:role"
const STREET_SIDE_PROP = "mw:streetSide"

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection<GeoJSON.Point> = {
	type: "FeatureCollection",
	features: [],
}

/**
 * Snapshot of one drawn 3D building frame passed into the pitched label overlay controller.
 */
export interface PitchedBuildingFrameSnapshot {
	readonly activeTiles: readonly BuildingTileOcclusionIndex[]
	readonly tileSignature: string
	readonly camX: number
	readonly camY: number
	readonly camAltAboveGroundM: number
	readonly pitchExpand: number
	readonly heightScale: number
	readonly buildingsHidden: boolean
}

interface BaseLayerRange {
	readonly minzoom: number
	readonly maxzoom: number
}

const DEFAULT_BASE_RANGES: Readonly<Record<string, BaseLayerRange>> = {
	pois_dots: { minzoom: 15, maxzoom: MAPLIBRE_MAX_ZOOM },
	pois: { minzoom: 0, maxzoom: MAPLIBRE_MAX_ZOOM },
	pois_landmarks: { minzoom: 0, maxzoom: MAPLIBRE_MAX_ZOOM },
	address_label: { minzoom: 17, maxzoom: MAPLIBRE_MAX_ZOOM },
}

/**
 * Callbacks linking the pitched POI overlay to the surrounding style-overlay guard.
 */
export interface PitchedPOIOverlayHooks {
	readonly setMutatingStyle?: (mutating: boolean) => void
	readonly onDeactivate?: () => void
	readonly getBaselineRange?: (layerID: string) => BaseLayerRange | undefined
}

/**
 * Runtime state for the pitched rooftop and occlusion POI overlay.
 */
export interface PitchedPOIOverlayState {
	active: boolean
	baseHidden: boolean
	dataUploaded: boolean
	initialDataSent: boolean
	readonly baseRanges: Map<string, BaseLayerRange>
	readonly mirroredFilterJSON: Map<string, string>
	readonly scratch: OcclusionRayScratch
	lastSnapshot: PitchedBuildingFrameSnapshot | null
	lastCameraKey: string
	lastTileSignature: string
	lastUpdateMs: number
	lastZoomBand: number
	scheduledTimer: ReturnType<typeof setTimeout> | null
	hideFallbackTimer: ReturnType<typeof setTimeout> | null
	sourceDataHandler: ((event: MapSourceDataEvent) => void) | null
	moveEndHandler: (() => void) | null
	map: MapLibreMap | null
	hooks: PitchedPOIOverlayHooks
}

/**
 * Creates a fresh pitched POI overlay controller state.
 */
export function createPitchedPOIOverlayState(hooks: PitchedPOIOverlayHooks = {}): PitchedPOIOverlayState {
	return {
		active: false,
		baseHidden: false,
		dataUploaded: false,
		initialDataSent: false,
		baseRanges: new Map(),
		mirroredFilterJSON: new Map(),
		scratch: createOcclusionRayScratch(),
		lastSnapshot: null,
		lastCameraKey: "",
		lastTileSignature: "",
		lastUpdateMs: 0,
		lastZoomBand: -1,
		scheduledTimer: null,
		hideFallbackTimer: null,
		sourceDataHandler: null,
		moveEndHandler: null,
		map: null,
		hooks,
	}
}

function zoomBandFor(zoom: number): 0 | 1 | 2 | 3 {
	if (zoom >= STOREFRONT_ZOOM) return 3

	if (zoom >= STREET_BLOCK_ZOOM) return 2

	if (zoom >= DISTRICT_ZOOM) return 1

	return 0
}

function combineRoleFilter(baseFilter: FilterSpecification | undefined, role: "poi" | "address"): FilterSpecification {
	const roleCheck: ExpressionSpecification = ["==", ["get", LAYER_ROLE_PROP], role]

	if (!baseFilter) return roleCheck

	return ["all", roleCheck, baseFilter as ExpressionSpecification]
}

function cloneSymbolSpec(
	base: SymbolLayerSpecification,
	id: string,
	role: "poi" | "address",
	range: BaseLayerRange,
	initialPadding?: PaddingSpecification
): SymbolLayerSpecification {
	const layout: Record<string, unknown> = {
		...base.layout,
		"symbol-height-offset": ["get", ROOF_HEIGHT_PROP],
		"symbol-height-anchor": "ground",
	}

	if (initialPadding != null) {
		layout["icon-padding"] = initialPadding
	}

	if (id === PITCHED_POI_LAYER_ID) {
		layout["text-variable-anchor-offset"] = STREET_BIASED_POI_ANCHOR_OFFSET
	}

	const paint: Record<string, unknown> = { ...base.paint }

	// Restore readable opacity if the base layer was previously faded out by a pitch toggle.
	if (paint["text-opacity"] === 0) {
		delete paint["text-opacity"]
	}

	if (paint["icon-opacity"] === 0) {
		delete paint["icon-opacity"]
	}

	return {
		id,
		type: "symbol",
		source: PITCHED_POI_SOURCE_ID,
		minzoom: range.minzoom,
		maxzoom: range.maxzoom,
		filter: combineRoleFilter(base.filter, role),
		layout: layout as SymbolLayerSpecification["layout"],
		paint: paint as SymbolLayerSpecification["paint"],
	}
}

function recordBaseRanges(state: PitchedPOIOverlayState, styleLayers: readonly LayerSpecification[]): void {
	for (const id of ["pois_dots", "pois", "pois_landmarks", "address_label"]) {
		if (state.baseRanges.has(id)) continue

		const spec = styleLayers.find((layer) => layer.id === id)

		if (!spec) continue

		const known = state.hooks.getBaselineRange?.(id)

		if (known) {
			state.baseRanges.set(id, known)

			continue
		}

		const fallback = DEFAULT_BASE_RANGES[id] ?? { minzoom: 0, maxzoom: MAPLIBRE_MAX_ZOOM }
		const specMin = spec.minzoom ?? fallback.minzoom
		const specMax = spec.maxzoom ?? fallback.maxzoom

		// Ignore synthetic `(24, 24)` hidden ranges left by an earlier pitch toggle before tiles loaded.
		state.baseRanges.set(id, specMin >= MAPLIBRE_MAX_ZOOM ? fallback : { minzoom: specMin, maxzoom: specMax })
	}
}

function findLayerAfter(styleLayers: readonly LayerSpecification[], targetID: string): string | undefined {
	const idx = styleLayers.findIndex((layer) => layer.id === targetID)

	if (idx === -1 || idx + 1 >= styleLayers.length) return undefined

	return styleLayers[idx + 1]?.id
}

function ensurePitchedLayers(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	zoomBand: 0 | 1 | 2 | 3,
	initialData: GeoJSON.FeatureCollection<GeoJSON.Point>
): boolean {
	const style = map.getStyle()

	if (!style?.layers?.length) return false

	recordBaseRanges(state, style.layers)
	ensurePitchedDotSprites(map)

	if (!map.getSource(PITCHED_POI_SOURCE_ID)) {
		map.addSource(PITCHED_POI_SOURCE_ID, {
			type: "geojson",
			data: initialData,
			maxzoom: 18,
		})
	}

	const poiBase = style.layers.find(
		(layer): layer is SymbolLayerSpecification => layer.id === "pois" && layer.type === "symbol"
	)

	const landmarkBase = style.layers.find(
		(layer): layer is SymbolLayerSpecification => layer.id === "pois_landmarks" && layer.type === "symbol"
	)

	const dotsBase = style.layers.find((layer) => layer.id === "pois_dots")

	const addressBase = style.layers.find(
		(layer): layer is SymbolLayerSpecification => layer.id === "address_label" && layer.type === "symbol"
	)

	if (!poiBase && !landmarkBase) return false

	const beforePOI = findLayerAfter(style.layers, "pois_landmarks")

	if (!map.getLayer(PITCHED_POI_DOTS_LAYER_ID) && dotsBase) {
		const dotsRange = state.baseRanges.get("pois_dots") ?? { minzoom: 15, maxzoom: MAPLIBRE_MAX_ZOOM }
		const dotsFilter = "filter" in dotsBase ? dotsBase.filter : undefined

		map.addLayer(
			{
				id: PITCHED_POI_DOTS_LAYER_ID,
				type: "symbol",
				source: PITCHED_POI_SOURCE_ID,
				minzoom: dotsRange.minzoom,
				maxzoom: dotsRange.maxzoom,
				filter: combineRoleFilter(dotsFilter, "poi"),
				layout: {
					"icon-image": PITCHED_DOT_IMAGE_EXPR,
					"icon-size": ["interpolate", ["linear"], ["zoom"], 15, 0.72, 17, 0.88, 19, 1.05],
					"icon-allow-overlap": false,
					"icon-ignore-placement": true,
					"symbol-height-offset": ["get", ROOF_HEIGHT_PROP],
					"symbol-height-anchor": "ground",
				},
				paint: {
					"icon-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 15.6, 0.92],
				},
			},
			beforePOI
		)
	}

	if (!map.getLayer(PITCHED_POI_LAYER_ID) && poiBase) {
		const poiRange = state.baseRanges.get("pois") ?? { minzoom: 0, maxzoom: MAPLIBRE_MAX_ZOOM }

		map.addLayer(
			cloneSymbolSpec(poiBase, PITCHED_POI_LAYER_ID, "poi", poiRange, PITCHED_POI_PADDING[zoomBand]),
			beforePOI
		)
	}

	if (!map.getLayer(PITCHED_POI_LANDMARKS_LAYER_ID) && landmarkBase) {
		const lmRange = state.baseRanges.get("pois_landmarks") ?? { minzoom: 0, maxzoom: MAPLIBRE_MAX_ZOOM }

		map.addLayer(
			cloneSymbolSpec(landmarkBase, PITCHED_POI_LANDMARKS_LAYER_ID, "poi", lmRange, PITCHED_LANDMARK_PADDING[zoomBand]),
			beforePOI
		)
	}

	if (!map.getLayer(PITCHED_ADDRESS_LAYER_ID) && addressBase) {
		const addrRange = state.baseRanges.get("address_label") ?? { minzoom: 17, maxzoom: MAPLIBRE_MAX_ZOOM }
		const beforeAddr = findLayerAfter(style.layers, "address_label")
		map.addLayer(cloneSymbolSpec(addressBase, PITCHED_ADDRESS_LAYER_ID, "address", addrRange), beforeAddr)
	}

	return true
}

function syncMirroredFiltersAndVisibility(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	zoomBand: 0 | 1 | 2 | 3
): void {
	const pairs: ReadonlyArray<readonly [baseID: string, pitchedID: string, role: "poi" | "address"]> = [
		["pois_dots", PITCHED_POI_DOTS_LAYER_ID, "poi"],
		["pois", PITCHED_POI_LAYER_ID, "poi"],
		["pois_landmarks", PITCHED_POI_LANDMARKS_LAYER_ID, "poi"],
		["address_label", PITCHED_ADDRESS_LAYER_ID, "address"],
	]

	for (const [baseID, pitchedID, role] of pairs) {
		if (!map.getLayer(baseID) || !map.getLayer(pitchedID)) continue

		try {
			const vis = map.getLayoutProperty(baseID, "visibility") === "none" ? "none" : "visible"

			if (map.getLayoutProperty(pitchedID, "visibility") !== vis) {
				map.setLayoutProperty(pitchedID, "visibility", vis)
			}

			const baseFilter = map.getFilter(baseID) as FilterSpecification | undefined
			const composed = combineRoleFilter(baseFilter, role)
			const serialized = stringifyJSON(composed)

			if (state.mirroredFilterJSON.get(pitchedID) !== serialized) {
				map.setFilter(pitchedID, composed)
				state.mirroredFilterJSON.set(pitchedID, serialized)
			}
		} catch {
			// Skip when the style is mid-swap.
		}
	}

	if (zoomBand !== state.lastZoomBand) {
		if (map.getLayer(PITCHED_POI_LAYER_ID)) {
			map.setLayoutProperty(PITCHED_POI_LAYER_ID, "icon-padding", PITCHED_POI_PADDING[zoomBand])
		}

		if (map.getLayer(PITCHED_POI_LANDMARKS_LAYER_ID)) {
			map.setLayoutProperty(PITCHED_POI_LANDMARKS_LAYER_ID, "icon-padding", PITCHED_LANDMARK_PADDING[zoomBand])
		}

		state.lastZoomBand = zoomBand
	}
}

function setBaseVectorLayersHidden(map: MapLibreMap, state: PitchedPOIOverlayState, hidden: boolean): void {
	if (hidden === state.baseHidden) return

	state.hooks.setMutatingStyle?.(true)

	try {
		for (const [id, range] of state.baseRanges) {
			if (!map.getLayer(id)) continue

			map.setLayerZoomRange(id, hidden ? MAPLIBRE_MAX_ZOOM : range.minzoom, hidden ? MAPLIBRE_MAX_ZOOM : range.maxzoom)
		}

		state.baseHidden = hidden
	} finally {
		state.hooks.setMutatingStyle?.(false)
	}
}

function clearTimers(state: PitchedPOIOverlayState): void {
	if (state.scheduledTimer != null) {
		clearTimeout(state.scheduledTimer)
		state.scheduledTimer = null
	}

	if (state.hideFallbackTimer != null) {
		clearTimeout(state.hideFallbackTimer)
		state.hideFallbackTimer = null
	}
}

function hasReadableName(properties: Record<string, unknown> | null | undefined): boolean {
	if (!properties) return false

	for (const key of ["name", "name:en", "pgf:name"]) {
		const value = properties[key]

		if (typeof value === "string" && value.trim().length) return true
	}

	return false
}

function inExpandedBounds(lng: number, lat: number, west: number, south: number, east: number, north: number): boolean {
	if (lat < south || lat > north) return false

	return west <= east ? lng >= west && lng <= east : lng >= west || lng <= east
}

function buildPitchedFeatures(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	snapshot: PitchedBuildingFrameSnapshot
): GeoJSON.FeatureCollection<GeoJSON.Point> {
	const zoom = map.getZoom()
	const pitchDeg = map.getPitch()
	const bearingDeg = map.getBearing()
	const bounds = map.getBounds()
	const west = bounds.getWest() - BOUNDS_MARGIN_DEG
	const east = bounds.getEast() + BOUNDS_MARGIN_DEG
	const south = bounds.getSouth() - BOUNDS_MARGIN_DEG
	const north = bounds.getNorth() + BOUNDS_MARGIN_DEG

	const { activeTiles, camX, camY, camAltAboveGroundM, pitchExpand, heightScale } = snapshot
	let sceneMaxTopM = 0

	for (const tile of activeTiles) {
		const scaled = compactAccordionAltitude(tile.maxTopM, pitchExpand, heightScale)

		if (scaled > sceneMaxTopM) {
			sceneMaxTopM = scaled
		}
	}

	const isOccluded = (mx: number, my: number, anchorZ: number, ownTileKey: string | null, ownBuildingIndex: number) =>
		isPointOccludedByBuildings({
			mx,
			my,
			anchorZ,
			camX,
			camY,
			camAltM: camAltAboveGroundM,
			activeTiles,
			sceneMaxTopM,
			pitchExpand,
			heightScale,
			ownTileKey,
			ownBuildingIndex,
			scratch: state.scratch,
		})

	const features: GeoJSON.Feature<GeoJSON.Point>[] = []
	const maxQueryMinZoom = Math.ceil(zoom) + 1

	const poiLayer = map.getLayer("pois") ?? map.getLayer("pois_landmarks")
	const poiSourceID = poiLayer && "source" in poiLayer && typeof poiLayer.source === "string" ? poiLayer.source : null

	const anchorParamsBase = {
		roofClearanceM: ROOF_ANCHOR_CLEARANCE_M,
		groundClearanceM: GROUND_ANCHOR_CLEARANCE_M,
		zoom,
		pitchDeg,
		bearingDeg,
		camX,
		camY,
		camAltM: camAltAboveGroundM,
		activeTiles,
		sceneMaxTopM,
		pitchExpand,
		heightScale,
		scratch: state.scratch,
	}

	if (poiSourceID && map.getSource(poiSourceID)) {
		const rawPOIs = map.querySourceFeatures(poiSourceID, { sourceLayer: "pois" })
		const seen = new Set<string>()

		for (const feature of rawPOIs) {
			if (feature.geometry.type !== "Point") continue

			const [lng, lat] = feature.geometry.coordinates

			if (typeof lng !== "number" || typeof lat !== "number") continue

			if (!inExpandedBounds(lng, lat, west, south, east, north)) continue

			const props = feature.properties as Record<string, unknown> | undefined

			if (!hasReadableName(props)) continue

			const minZoom = typeof props?.min_zoom === "number" ? props.min_zoom : 16

			if (minZoom > maxQueryMinZoom) continue

			const kind = typeof props?.kind === "string" ? props.kind : ""

			const dedupeKey =
				feature.id != null
					? `id:${String(feature.id)}`
					: `k:${kind}|${String(props?.name ?? "")}|${Math.round(lng * 1e5)}|${Math.round(lat * 1e5)}`

			if (seen.has(dedupeKey)) continue
			seen.add(dedupeKey)

			const [mx, my] = mercatorWorld(lng, lat)

			const roof = GROUND_ONLY_POI_KINDS.has(kind)
				? { roofM: 0, ownTileKey: null, ownBuildingIndex: -1 }
				: resolvePointBuildingRoofM(mx, my, activeTiles, pitchExpand, heightScale, WALL_SNAP_METERS)

			const anchor = resolvePitchedPOIAnchor({ ...anchorParamsBase, lng, lat, mx, my, roof })

			if (anchor.occluded) continue

			features.push({
				type: "Feature",
				...(feature.id != null ? { id: feature.id } : {}),
				geometry: { type: "Point", coordinates: [anchor.lng, anchor.lat] },
				properties: {
					...props,
					[LAYER_ROLE_PROP]: "poi",
					[ROOF_HEIGHT_PROP]: anchor.heightM,
					[STREET_SIDE_PROP]: anchor.streetSide,
				},
			})
		}
	}

	if (zoom >= ADDRESS_PITCHED_MIN_ZOOM) {
		const addrLayer = map.getLayer("address_label")

		const addrSourceID =
			addrLayer && "source" in addrLayer && typeof addrLayer.source === "string" ? addrLayer.source : null

		if (addrSourceID && map.getSource(addrSourceID)) {
			const rawAddresses = map.querySourceFeatures(addrSourceID, {
				sourceLayer: "buildings",
				filter: ["==", ["get", "kind"], "address"],
			})

			const seenAddr = new Set<string>()
			const allowTallAddress = zoom >= ADDRESS_CLOSE_TALL_MIN_ZOOM

			for (const feature of rawAddresses) {
				if (feature.geometry.type !== "Point") continue

				const [lng, lat] = feature.geometry.coordinates

				if (typeof lng !== "number" || typeof lat !== "number") continue

				if (!inExpandedBounds(lng, lat, west, south, east, north)) continue

				const props = feature.properties as Record<string, unknown> | undefined
				const num = props?.addr_housenumber ?? props?.addr_block_number

				if (typeof num !== "string" && typeof num !== "number") continue

				const dedupeKey = `${String(num)}|${Math.round(lng * 1e5)}|${Math.round(lat * 1e5)}`

				if (seenAddr.has(dedupeKey)) continue
				seenAddr.add(dedupeKey)

				const [mx, my] = mercatorWorld(lng, lat)
				const roof = resolvePointBuildingRoofM(mx, my, activeTiles, pitchExpand, heightScale, WALL_SNAP_METERS)

				// Keep house numbers limited to ground or 1-3 storey roofs at street-block zooms.
				// Allow taller roofs once zoomed close enough to inspect individual buildings.
				if (!allowTallAddress && roof.roofM > ADDRESS_LOW_RISE_MAX_ROOF_M) continue

				const anchorZ = roof.roofM > 0 ? roof.roofM + ROOF_ANCHOR_CLEARANCE_M : GROUND_ANCHOR_CLEARANCE_M

				if (isOccluded(mx, my, anchorZ, roof.ownTileKey, roof.ownBuildingIndex)) continue

				features.push({
					type: "Feature",
					...(feature.id != null ? { id: feature.id } : {}),
					geometry: { type: "Point", coordinates: [lng, lat] },
					properties: {
						...props,
						[LAYER_ROLE_PROP]: "address",
						[ROOF_HEIGHT_PROP]: roof.roofM > 0 ? Math.round((roof.roofM + ROOF_ANCHOR_CLEARANCE_M) * 10) / 10 : 0,
					},
				})
			}
		}
	}

	return {
		type: "FeatureCollection",
		features,
	}
}

function attachMapListeners(map: MapLibreMap, state: PitchedPOIOverlayState): void {
	if (state.map === map) return

	detachMapListeners(state)
	state.map = map

	state.sourceDataHandler = (event) => {
		if (event.sourceId !== PITCHED_POI_SOURCE_ID || !state.active || !state.initialDataSent) return

		if (event.isSourceLoaded !== false && event.sourceDataType !== "metadata") {
			state.dataUploaded = true

			if (state.hideFallbackTimer != null) {
				clearTimeout(state.hideFallbackTimer)
				state.hideFallbackTimer = null
			}

			setBaseVectorLayersHidden(map, state, true)
		}
	}

	state.moveEndHandler = () => {
		if (!state.active || !state.lastSnapshot) return

		clearTimers(state)
		flushPitchedPOIOverlay(map, state, state.lastSnapshot)
	}

	map.on("sourcedata", state.sourceDataHandler)
	map.on("moveend", state.moveEndHandler)
}

function detachMapListeners(state: PitchedPOIOverlayState): void {
	if (!state.map) return

	if (state.sourceDataHandler) {
		state.map.off("sourcedata", state.sourceDataHandler)
		state.sourceDataHandler = null
	}

	if (state.moveEndHandler) {
		state.map.off("moveend", state.moveEndHandler)
		state.moveEndHandler = null
	}

	state.map = null
}

function deactivatePitchedPOIOverlay(map: MapLibreMap, state: PitchedPOIOverlayState): void {
	const wasActive = state.active || state.baseHidden
	clearTimers(state)
	state.active = false
	state.dataUploaded = false
	state.initialDataSent = false
	state.lastCameraKey = ""
	state.lastTileSignature = ""
	setBaseVectorLayersHidden(map, state, false)

	const source = map.getSource(PITCHED_POI_SOURCE_ID) as GeoJSONSource | undefined

	if (source && typeof source.setData === "function") {
		source.setData(EMPTY_FEATURE_COLLECTION)
	}

	if (wasActive) {
		state.hooks.onDeactivate?.()
	}
}

function shouldActivateOverlay(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	snapshot: PitchedBuildingFrameSnapshot
): boolean {
	if (snapshot.buildingsHidden || !snapshot.activeTiles.length) return false

	const minPitch = state.active ? PITCHED_OVERLAY_DEACTIVATE_PITCH_DEG : PITCHED_OVERLAY_MIN_PITCH_DEG
	const minZoom = state.active ? PITCHED_OVERLAY_DEACTIVATE_ZOOM : PITCHED_OVERLAY_MIN_ZOOM

	return map.getPitch() >= minPitch && map.getZoom() >= minZoom
}

function resetOverlayRuntimeState(state: PitchedPOIOverlayState, clearSnapshot: boolean): void {
	state.active = false
	state.baseHidden = false
	state.dataUploaded = false
	state.initialDataSent = false
	state.baseRanges.clear()
	state.mirroredFilterJSON.clear()

	if (clearSnapshot) {
		state.lastSnapshot = null
	}

	state.lastCameraKey = ""
	state.lastTileSignature = ""
	state.lastZoomBand = -1
}

function flushPitchedPOIOverlay(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	snapshot: PitchedBuildingFrameSnapshot
): void {
	if (!shouldActivateOverlay(map, state, snapshot)) {
		if (state.active || state.baseHidden) {
			deactivatePitchedPOIOverlay(map, state)
		}

		return
	}

	const zoomBand = zoomBandFor(map.getZoom())
	const fc = buildPitchedFeatures(map, state, snapshot)
	const hadSource = map.getSource(PITCHED_POI_SOURCE_ID) != null
	let layersReady = false

	state.hooks.setMutatingStyle?.(true)

	try {
		layersReady = ensurePitchedLayers(map, state, zoomBand, fc)

		if (layersReady) {
			syncMirroredFiltersAndVisibility(map, state, zoomBand)
		}
	} finally {
		state.hooks.setMutatingStyle?.(false)
	}

	if (!layersReady) return

	const source = map.getSource(PITCHED_POI_SOURCE_ID) as GeoJSONSource | undefined

	if (!source || typeof source.setData !== "function") return

	if (hadSource) {
		source.setData(fc)
	}

	state.active = true
	state.initialDataSent = true
	state.lastUpdateMs = performance.now()
	state.lastTileSignature = snapshot.tileSignature

	if (state.dataUploaded) {
		setBaseVectorLayersHidden(map, state, true)
	} else if (state.hideFallbackTimer == null) {
		state.hideFallbackTimer = setTimeout(() => {
			state.hideFallbackTimer = null

			if (state.active) {
				state.dataUploaded = true
				setBaseVectorLayersHidden(map, state, true)
			}
		}, FALLBACK_HIDE_BASE_DELAY_MS)
	}
}

/**
 * Returns whether the pitched rooftop and occlusion overlay currently owns POI and house-number layers.
 */
export function isPitchedPOIOverlayActive(state: PitchedPOIOverlayState): boolean {
	return state.active
}

/**
 * Schedules or flushes the pitched rooftop and occlusion overlay from a building frame snapshot.
 *
 * Updates run asynchronously outside WebGL `render()` so style changes never re-enter drawing.
 */
export function schedulePitchedPOIOverlaySync(
	map: MapLibreMap,
	state: PitchedPOIOverlayState,
	snapshot: PitchedBuildingFrameSnapshot
): void {
	attachMapListeners(map, state)
	state.lastSnapshot = snapshot

	if (!shouldActivateOverlay(map, state, snapshot)) {
		if (state.active || state.baseHidden) {
			clearTimers(state)

			state.scheduledTimer = setTimeout(() => {
				state.scheduledTimer = null
				deactivatePitchedPOIOverlay(map, state)
			}, 0)
		}

		return
	}

	const center = map.getCenter()
	const bearing = map.getBearing()

	const cameraKey = `${Math.round(center.lng * 5000)}|${Math.round(center.lat * 5000)}|${Math.round(map.getZoom() * 4)}|${Math.round(map.getPitch() * 0.5)}|${Math.round(bearing * 0.5)}`

	if (state.active && snapshot.tileSignature === state.lastTileSignature && cameraKey === state.lastCameraKey) return

	state.lastCameraKey = cameraKey

	const activelyZooming = typeof map.isZooming === "function" && map.isZooming()

	if (activelyZooming) {
		if (state.scheduledTimer != null) {
			clearTimeout(state.scheduledTimer)
		}

		state.scheduledTimer = setTimeout(() => {
			state.scheduledTimer = null

			if (state.lastSnapshot) {
				flushPitchedPOIOverlay(map, state, state.lastSnapshot)
			}
		}, ZOOM_SETTLE_MS)

		return
	}

	if (state.scheduledTimer != null) return

	const elapsed = performance.now() - state.lastUpdateMs
	const delay = !state.active || elapsed >= UPDATE_THROTTLE_MS ? 0 : UPDATE_THROTTLE_MS - elapsed

	state.scheduledTimer = setTimeout(() => {
		state.scheduledTimer = null

		if (state.lastSnapshot) {
			flushPitchedPOIOverlay(map, state, state.lastSnapshot)
		}
	}, delay)
}

/**
 * Restores flat vector-tile POI and house-number layers and removes pitched overlay resources on teardown.
 */
export function disposePitchedPOIOverlay(map: MapLibreMap, state: PitchedPOIOverlayState): void {
	clearTimers(state)
	detachMapListeners(state)
	setBaseVectorLayersHidden(map, state, false)

	state.hooks.setMutatingStyle?.(true)

	try {
		for (const id of [
			PITCHED_ADDRESS_LAYER_ID,
			PITCHED_POI_LANDMARKS_LAYER_ID,
			PITCHED_POI_LAYER_ID,
			PITCHED_POI_DOTS_LAYER_ID,
		]) {
			if (map.getLayer(id)) {
				map.removeLayer(id)
			}
		}

		if (map.getSource(PITCHED_POI_SOURCE_ID)) {
			map.removeSource(PITCHED_POI_SOURCE_ID)
		}
	} finally {
		state.hooks.setMutatingStyle?.(false)
	}

	resetOverlayRuntimeState(state, true)
}

/**
 * Clears cached layer baselines after a full MapLibre style reload so pitched layers remount.
 */
export function resetPitchedPOIOverlayForStyleReload(state: PitchedPOIOverlayState): void {
	clearTimers(state)
	resetOverlayRuntimeState(state, false)
}
