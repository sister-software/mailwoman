// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pitch- and zoom-driven spacing, visibility, and opacity orchestration for building-adjacent
 *   POI and house-number layers, plus style-level fill-extrusion muting.
 */

import type { DataDrivenPropertyValueSpecification, Map as MapLibreMap, PaddingSpecification } from "maplibre-gl"

import { getRuntimeStyleCoordinator } from "../runtime-style-coordinator.ts"
import type { BuildingTileOcclusionIndex } from "./building-label-occlusion.ts"
import {
	createPitchedPOIOverlayState,
	disposePitchedPOIOverlay,
	isPitchedPOIOverlayActive,
	type PitchedBuildingFrameSnapshot,
	PITCHED_OVERLAY_DEACTIVATE_PITCH_DEG,
	PITCHED_OVERLAY_DEACTIVATE_ZOOM,
	type PitchedPOIOverlayState,
	resetPitchedPOIOverlayForStyleReload,
	schedulePitchedPOIOverlaySync,
} from "./pitched-poi-overlay.ts"

const PITCH_LABELS_OWNER = "pitch-labels"
const VECTOR_BUILDINGS_MUTE_OWNER = "vector-buildings-mute"

/**
 * Maximum MapLibre zoom passed to `setLayerZoomRange` when hiding a faded-out layer
 * so zero-opacity labels release collision boxes without altering user visibility toggles.
 */
const MAPLIBRE_MAX_ZOOM = 24

/**
 * Pitch thresholds separating flat, moderate-pitch, and steep-pitch symbol spacing bands.
 */
const MID_PITCH_DEGREES = 25
const STEEP_PITCH_DEGREES = 55

/**
 * Zoom thresholds separating overview, district, street-block, and storefront POI padding bands.
 */
const DISTRICT_ZOOM = 16.2
const STREET_BLOCK_ZOOM = 17.4
const STOREFRONT_ZOOM = 18.6

/**
 * Pitch thresholds governing house-number and ground-dot suppression over 3D buildings.
 */
const ADDRESS_MID_PITCH_DEGREES = 28
const ADDRESS_STEEP_PITCH_DEGREES = 48
const ADDRESS_MID_PITCH_MIN_ZOOM = 19.2
const ADDRESS_STEEP_PITCH_MIN_ZOOM = 20
const POI_DOTS_HIDE_PITCH_DEGREES = 32

/**
 * Duration in milliseconds for MapLibre's smooth opacity transition when toggling pitched layer visibility.
 */
const LABEL_FADE_TRANSITION_MS = 220

/**
 * Settle delay in milliseconds after scroll zoom ends before updating POI icon collision padding.
 */
const ZOOM_SETTLE_DELAY_MS = 140

type PitchBand = 0 | 1 | 2

type ZoomBand = 0 | 1 | 2 | 3

interface PitchPaddingSpec {
	readonly id: string
	/**
	 * Icon collision padding indexed by `[pitchBand][zoomBand]`.
	 */
	readonly iconPaddingMatrix: readonly [
		readonly [number, number, number, number],
		readonly [number, number, number, number],
		readonly [number, number, number, number],
	]
}

/**
 * Symbol layers whose icon collision padding adapts to settled `(pitchBand, zoomBand)`.
 *
 * Widens at steep pitch so skylines stay uncluttered and tightens at close zoom so neighboring
 * storefronts promote from dots to labels by z18–19 without detaching text from its icon.
 */
const PITCH_PADDING_SPECS: readonly PitchPaddingSpec[] = [
	{
		id: "pois",
		iconPaddingMatrix: [
			[11, 6, 2, 1],
			[24, 18, 10, 5],
			[40, 32, 22, 12],
		],
	},
	{
		id: "pois_landmarks",
		iconPaddingMatrix: [
			[8, 6, 3, 1],
			[12, 10, 6, 3],
			[16, 12, 8, 4],
		],
	},
]

interface PitchPaddingBaseline {
	readonly iconPadding: DataDrivenPropertyValueSpecification<PaddingSpecification> | undefined
	lastValue: number
}

interface PitchToggleBaseline {
	readonly id: string
	readonly kind: "symbol" | "circle"
	readonly minzoom: number
	readonly maxzoom: number
	readonly opacity: DataDrivenPropertyValueSpecification<number> | undefined
	readonly strokeOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	lastActive: boolean
	lastOpacity: number
}

/**
 * Cached style-layer state for pitch-driven label spacing, fading, and fill-extrusion muting.
 */
export interface BuildingStyleOverlayState {
	readonly hiddenExtrusions: Map<string, DataDrivenPropertyValueSpecification<number> | undefined>
	readonly pitchPadding: Map<string, PitchPaddingBaseline>
	readonly pitchToggles: Map<string, PitchToggleBaseline>
	readonly pitchedOverlay: PitchedPOIOverlayState
	extrudedMuted: boolean
	mutatingStyle: boolean
	lastLabelZoomBucket: number
	lastObservedZoomBucket: number
	lastLabelPitchBucket: number
	lastBuildingsHidden: boolean | null
	zoomSettleTimer: ReturnType<typeof setTimeout> | null
}

/**
 * Creates a fresh style-overlay state container for a 3D building layer instance.
 */
export function createBuildingStyleOverlayState(): BuildingStyleOverlayState {
	const pitchToggles = new Map<string, PitchToggleBaseline>()
	let overlayState: BuildingStyleOverlayState | null = null

	const pitchedOverlay = createPitchedPOIOverlayState({
		setMutatingStyle: (mutating) => {
			if (overlayState) {
				overlayState.mutatingStyle = mutating
			}
		},
		getBaselineRange: (layerID) => {
			const toggle = pitchToggles.get(layerID)

			return toggle ? { minzoom: toggle.minzoom, maxzoom: toggle.maxzoom } : undefined
		},
		onDeactivate: () => {
			if (overlayState) {
				overlayState.lastLabelPitchBucket = -1
				overlayState.lastLabelZoomBucket = -1
			}

			for (const toggle of pitchToggles.values()) {
				toggle.lastActive = true
				toggle.lastOpacity = -1
			}
		},
	})

	const state: BuildingStyleOverlayState = {
		hiddenExtrusions: new Map(),
		pitchPadding: new Map(),
		pitchToggles,
		pitchedOverlay,
		extrudedMuted: false,
		mutatingStyle: false,
		lastLabelZoomBucket: -1,
		lastObservedZoomBucket: -1,
		lastLabelPitchBucket: -1,
		lastBuildingsHidden: null,
		zoomSettleTimer: null,
	}

	overlayState = state

	return state
}

/**
 * Mutes MapLibre's built-in `fill-extrusion` building layers once per style load
 * while keeping their vector tile source active for custom WebGL2 extrusion.
 */
export function muteExtrudedBuildingLayers(map: MapLibreMap, state: BuildingStyleOverlayState): void {
	if (state.extrudedMuted) return

	const style = map.getStyle()

	if (!style?.layers?.length) return

	const coordinator = getRuntimeStyleCoordinator(map)

	for (const styleLayer of style.layers) {
		if (
			styleLayer.type === "fill-extrusion" &&
			"source-layer" in styleLayer &&
			styleLayer["source-layer"] === "buildings"
		) {
			const current = map.getPaintProperty(styleLayer.id, "fill-extrusion-opacity") as
				| DataDrivenPropertyValueSpecification<number>
				| undefined

			coordinator.claimPaintProperty(VECTOR_BUILDINGS_MUTE_OWNER, styleLayer.id, "fill-extrusion-opacity")

			if (current !== 0) {
				if (!state.hiddenExtrusions.has(styleLayer.id)) {
					state.hiddenExtrusions.set(styleLayer.id, current)
				}

				coordinator.setClaimedPaintProperty(VECTOR_BUILDINGS_MUTE_OWNER, styleLayer.id, "fill-extrusion-opacity", 0)
			}
		}
	}

	state.extrudedMuted = true
}

function pitchBandFor(pitchDegrees: number): PitchBand {
	if (pitchDegrees >= STEEP_PITCH_DEGREES) return 2

	if (pitchDegrees >= MID_PITCH_DEGREES) return 1

	return 0
}

function zoomBandFor(zoom: number): ZoomBand {
	if (zoom >= STOREFRONT_ZOOM) return 3

	if (zoom >= STREET_BLOCK_ZOOM) return 2

	if (zoom >= DISTRICT_ZOOM) return 1

	return 0
}

function addressActiveFor(zoom: number, pitchDegrees: number): boolean {
	if (pitchDegrees >= ADDRESS_STEEP_PITCH_DEGREES) return zoom >= ADDRESS_STEEP_PITCH_MIN_ZOOM

	if (pitchDegrees >= ADDRESS_MID_PITCH_DEGREES) return zoom >= ADDRESS_MID_PITCH_MIN_ZOOM

	return true
}

function clearZoomSettleTimer(state: BuildingStyleOverlayState): void {
	if (state.zoomSettleTimer != null) {
		clearTimeout(state.zoomSettleTimer)
		state.zoomSettleTimer = null
	}
}

function syncToggleLayer(
	map: MapLibreMap,
	state: BuildingStyleOverlayState,
	id: string,
	kind: "symbol" | "circle",
	active: boolean
): boolean {
	const layer = map.getLayer(id)

	if (!layer) return false

	let baseline = state.pitchToggles.get(id)

	if (!baseline) {
		const opacityProp = kind === "circle" ? "circle-opacity" : "text-opacity"

		baseline = {
			id,
			kind,
			minzoom: layer.minzoom ?? 0,
			maxzoom: layer.maxzoom ?? MAPLIBRE_MAX_ZOOM,
			opacity: map.getPaintProperty(id, opacityProp) as DataDrivenPropertyValueSpecification<number> | undefined,
			strokeOpacity:
				kind === "circle"
					? (map.getPaintProperty(id, "circle-stroke-opacity") as
							| DataDrivenPropertyValueSpecification<number>
							| undefined)
					: undefined,
			lastActive: true,
			lastOpacity: -1,
		}

		state.pitchToggles.set(id, baseline)
	}

	const coordinator = getRuntimeStyleCoordinator(map)
	const targetOpacity = active ? 1 : 0

	if (active !== baseline.lastActive) {
		coordinator.setClaimedZoomRange(
			PITCH_LABELS_OWNER,
			id,
			active ? baseline.minzoom : MAPLIBRE_MAX_ZOOM,
			active ? baseline.maxzoom : MAPLIBRE_MAX_ZOOM
		)

		baseline.lastActive = active
	}

	if (targetOpacity !== baseline.lastOpacity) {
		if (targetOpacity === 0 || baseline.lastOpacity !== -1) {
			if (kind === "circle") {
				coordinator.setClaimedPaintProperty(
					PITCH_LABELS_OWNER,
					id,
					"circle-opacity",
					active ? (baseline.opacity ?? 1) : 0,
					{ duration: LABEL_FADE_TRANSITION_MS }
				)

				coordinator.setClaimedPaintProperty(
					PITCH_LABELS_OWNER,
					id,
					"circle-stroke-opacity",
					active ? (baseline.strokeOpacity ?? 1) : 0,
					{ duration: LABEL_FADE_TRANSITION_MS }
				)
			} else {
				coordinator.setClaimedPaintProperty(
					PITCH_LABELS_OWNER,
					id,
					"text-opacity",
					active ? (baseline.opacity ?? 1) : 0,
					{ duration: LABEL_FADE_TRANSITION_MS }
				)
			}
		}

		baseline.lastOpacity = targetOpacity
	}

	return true
}

function applySettledPitchLabels(
	map: MapLibreMap,
	state: BuildingStyleOverlayState,
	zoom: number,
	pitch: number,
	zoomBucket: number,
	pitchBucket: number,
	buildingsHidden: boolean
): void {
	state.mutatingStyle = true

	try {
		let foundAny = false
		const pitchBand = pitchBandFor(pitch)
		const zoomBand = zoomBandFor(zoom)

		for (const spec of PITCH_PADDING_SPECS) {
			if (!map.getLayer(spec.id)) continue
			foundAny = true

			let baseline = state.pitchPadding.get(spec.id)

			if (!baseline) {
				baseline = {
					iconPadding: map.getLayoutProperty(spec.id, "icon-padding") as
						| DataDrivenPropertyValueSpecification<PaddingSpecification>
						| undefined,
					lastValue: -1,
				}

				state.pitchPadding.set(spec.id, baseline)
			}

			const targetPadding = spec.iconPaddingMatrix[pitchBand][zoomBand]

			if (targetPadding !== baseline.lastValue) {
				getRuntimeStyleCoordinator(map).setClaimedLayoutProperty(
					PITCH_LABELS_OWNER,
					spec.id,
					"icon-padding",
					targetPadding
				)

				baseline.lastValue = targetPadding
			}
		}

		if (syncToggleLayer(map, state, "pois_dots", "circle", pitch < POI_DOTS_HIDE_PITCH_DEGREES)) {
			foundAny = true
		}

		if (syncToggleLayer(map, state, "address_label", "symbol", addressActiveFor(zoom, pitch))) {
			foundAny = true
		}

		if (foundAny) {
			state.lastLabelZoomBucket = zoomBucket
			state.lastObservedZoomBucket = zoomBucket
			state.lastLabelPitchBucket = pitchBucket
			state.lastBuildingsHidden = buildingsHidden
		}
	} finally {
		state.mutatingStyle = false
	}
}

/**
 * Synchronizes pitch- and zoom-dependent POI collision spacing, dot visibility, and house-number
 * zoom floors while deferring zoom-driven layout updates until scroll zooming settles.
 */
export function syncPitchLabels(map: MapLibreMap, layerID: string, state: BuildingStyleOverlayState): void {
	if (isPitchedPOIOverlayActive(state.pitchedOverlay) || state.pitchedOverlay.baseHidden) {
		clearZoomSettleTimer(state)

		return
	}

	const zoom = map.getZoom()
	let buildingsHidden = false

	try {
		buildingsHidden = map.getLayoutProperty(layerID, "visibility") === "none"
	} catch {
		// Treat buildings as visible when the layer layout lookup is unavailable.
	}

	const pitch = buildingsHidden ? 0 : map.getPitch()
	const zoomBucket = Math.round(zoom * 5)
	const pitchBucket = Math.round(pitch)
	const hasInitialized = state.lastLabelZoomBucket !== -1

	if (
		(state.pitchPadding.size || state.pitchToggles.size) &&
		zoomBucket === state.lastLabelZoomBucket &&
		pitchBucket === state.lastLabelPitchBucket &&
		buildingsHidden === state.lastBuildingsHidden
	) {
		return
	}

	const zoomChanged = hasInitialized && zoomBucket !== state.lastLabelZoomBucket
	const activelyZooming = typeof map.isZooming === "function" && map.isZooming()

	if (hasInitialized && (activelyZooming || zoomChanged)) {
		const zoomStillMoving = activelyZooming || zoomBucket !== state.lastObservedZoomBucket
		state.lastObservedZoomBucket = zoomBucket

		if (!zoomStillMoving && state.zoomSettleTimer != null) {
			return
		}

		// Defer padding updates until wheel or pinch zooming finishes.
		// Settled updates promote dots to icons in one pass without mid-scroll stutter.
		clearZoomSettleTimer(state)

		state.zoomSettleTimer = setTimeout(() => {
			state.zoomSettleTimer = null

			if (typeof map.isZooming === "function" && map.isZooming()) {
				syncPitchLabels(map, layerID, state)

				return
			}

			const settledZoom = map.getZoom()
			const settledPitch = buildingsHidden ? 0 : map.getPitch()

			applySettledPitchLabels(
				map,
				state,
				settledZoom,
				settledPitch,
				Math.round(settledZoom * 5),
				Math.round(settledPitch),
				buildingsHidden
			)
		}, ZOOM_SETTLE_DELAY_MS)

		return
	}

	clearZoomSettleTimer(state)
	applySettledPitchLabels(map, state, zoom, pitch, zoomBucket, pitchBucket, buildingsHidden)
}

const EMPTY_BUILDING_SNAPSHOT: PitchedBuildingFrameSnapshot = {
	activeTiles: [],
	tileSignature: "",
	camX: 0,
	camY: 0,
	camAltAboveGroundM: 0,
	pitchExpand: 0,
	heightScale: 0,
	buildingsHidden: false,
}

const HIDDEN_BUILDING_SNAPSHOT: PitchedBuildingFrameSnapshot = {
	...EMPTY_BUILDING_SNAPSHOT,
	buildingsHidden: true,
}

/**
 * Syncs pitched labels on `styledata` and deactivates rooftop occlusion if buildings hide.
 */
export function syncPitchLabelsOnStyleData(map: MapLibreMap, layerID: string, state: BuildingStyleOverlayState): void {
	if (state.mutatingStyle) return

	let buildingsHidden = false

	try {
		buildingsHidden = map.getLayoutProperty(layerID, "visibility") === "none"
	} catch {
		// Treat buildings as visible when the layout lookup is unavailable.
	}

	if (buildingsHidden) {
		schedulePitchedPOIOverlaySync(map, state.pitchedOverlay, HIDDEN_BUILDING_SNAPSHOT)
	}

	syncPitchLabels(map, layerID, state)
}

/**
 * Syncs pitched labels on camera moves and clears rooftop occlusion below pitch or zoom floors.
 */
export function syncPitchLabelsOnMove(map: MapLibreMap, layerID: string, state: BuildingStyleOverlayState): void {
	if (map.getPitch() < PITCHED_OVERLAY_DEACTIVATE_PITCH_DEG || map.getZoom() < PITCHED_OVERLAY_DEACTIVATE_ZOOM) {
		schedulePitchedPOIOverlaySync(map, state.pitchedOverlay, EMPTY_BUILDING_SNAPSHOT)
	}

	syncPitchLabels(map, layerID, state)
}

/**
 * Updates the pitched rooftop and occlusion overlay from the active building layer's drawn tiles.
 */
export function syncPitchedBuildingTiles(
	map: MapLibreMap,
	state: BuildingStyleOverlayState,
	activeTiles: readonly BuildingTileOcclusionIndex[],
	cam: { readonly x: number; readonly y: number; readonly altitudeMeters: number },
	pitchExpand: number,
	heightScale: number
): void {
	const tileSignature = activeTiles.map((tile) => tile.key).join(",")
	const centerElevation = typeof map.getCenterElevation === "function" ? map.getCenterElevation() : 0

	schedulePitchedPOIOverlaySync(map, state.pitchedOverlay, {
		activeTiles,
		tileSignature,
		camX: cam.x,
		camY: cam.y,
		camAltAboveGroundM: Math.max(2, cam.altitudeMeters - centerElevation),
		pitchExpand,
		heightScale,
		buildingsHidden: false,
	})
}

/**
 * Clears cached pitched label state after a MapLibre style reload.
 */
export function resetBuildingStyleOverlayForStyleReload(state: BuildingStyleOverlayState): void {
	clearZoomSettleTimer(state)
	state.extrudedMuted = false
	state.hiddenExtrusions.clear()
	state.pitchPadding.clear()
	state.pitchToggles.clear()
	state.lastLabelZoomBucket = -1
	state.lastObservedZoomBucket = -1
	state.lastLabelPitchBucket = -1
	state.lastBuildingsHidden = null
	resetPitchedPOIOverlayForStyleReload(state.pitchedOverlay)
}

/**
 * Restores muted fill-extrusion opacities, baseline POI paddings, and layer zoom ranges on teardown.
 */
export function restoreBuildingStyleOverlays(map: MapLibreMap, state: BuildingStyleOverlayState): void {
	clearZoomSettleTimer(state)
	disposePitchedPOIOverlay(map, state.pitchedOverlay)

	const coordinator = getRuntimeStyleCoordinator(map)
	coordinator.releaseOwner(VECTOR_BUILDINGS_MUTE_OWNER)
	coordinator.releaseOwner(PITCH_LABELS_OWNER)

	for (const [layerID, opacity] of state.hiddenExtrusions) {
		if (map.getLayer(layerID)) {
			map.setPaintProperty(layerID, "fill-extrusion-opacity", opacity)
		}
	}

	state.hiddenExtrusions.clear()

	for (const [layerID, baseline] of state.pitchPadding) {
		if (map.getLayer(layerID)) {
			map.setLayoutProperty(layerID, "icon-padding", baseline.iconPadding)
		}
	}

	state.pitchPadding.clear()

	for (const [layerID, baseline] of state.pitchToggles) {
		if (map.getLayer(layerID)) {
			map.setLayerZoomRange(layerID, baseline.minzoom, baseline.maxzoom)

			if (baseline.kind === "circle") {
				map.setPaintProperty(layerID, "circle-opacity", baseline.opacity)
				map.setPaintProperty(layerID, "circle-stroke-opacity", baseline.strokeOpacity)
			} else {
				map.setPaintProperty(layerID, "text-opacity", baseline.opacity)
			}
		}
	}

	state.pitchToggles.clear()
}
