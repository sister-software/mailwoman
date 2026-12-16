// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pitch-driven visibility and opacity orchestration for building-adjacent symbol layers
 *   and style-level fill-extrusion muting used by `VectorBuildingsLayer`.
 */

import type { DataDrivenPropertyValueSpecification, Map as MapLibreMap } from "maplibre-gl"

/**
 * Maximum MapLibre zoom passed to `setLayerZoomRange` when hiding a faded-out symbol layer
 * so zero-opacity labels release collision boxes without altering user visibility toggles.
 */
const MAPLIBRE_MAX_ZOOM = 24

/**
 * Camera pitch threshold in degrees above which dense street-level POI and house-number
 * layers defer until close street zoom so pitched 3D skylines stay uncluttered.
 */
const PITCH_DECLUTTER_DEG = 22

/**
 * Duration in milliseconds for MapLibre's smooth opacity transition when toggling pitched label visibility.
 */
const LABEL_FADE_TRANSITION_MS = 220

interface PitchLabelSpec {
	readonly id: string
	readonly minPitchedZoom: number
	readonly hasIcon: boolean
}

/**
 * Dense street-level symbol layers that defer while the camera is pitched back over 3D buildings.
 *
 * Major landmarks (`pois_landmarks`) stay at full opacity across all zooms so icons
 * and labels never turn translucent across `z16..17`.
 */
const PITCH_LABEL_SPECS: readonly PitchLabelSpec[] = [
	{ id: "pois", minPitchedZoom: 17.5, hasIcon: true },
	{ id: "address_label", minPitchedZoom: 18, hasIcon: false },
]

interface PitchLabelBaseline {
	readonly minzoom: number
	readonly maxzoom: number
	readonly hasIcon: boolean
	readonly iconOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	readonly textOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	lastOpacity: number
	lastActive: boolean
}

/**
 * Cached style-layer state for pitch-driven label fading and fill-extrusion muting.
 */
export interface BuildingStyleOverlayState {
	readonly hiddenExtrusions: Map<string, DataDrivenPropertyValueSpecification<number> | undefined>
	readonly pitchLabels: Map<string, PitchLabelBaseline>
	extrudedMuted: boolean
	mutatingStyle: boolean
	lastLabelZoomBucket: number
	lastLabelPitchBucket: number
	lastBuildingsHidden: boolean | null
}

/**
 * Creates a fresh style-overlay state container for a `VectorBuildingsLayer` instance.
 */
export function createBuildingStyleOverlayState(): BuildingStyleOverlayState {
	return {
		hiddenExtrusions: new Map(),
		pitchLabels: new Map(),
		extrudedMuted: false,
		mutatingStyle: false,
		lastLabelZoomBucket: -1,
		lastLabelPitchBucket: -1,
		lastBuildingsHidden: null,
	}
}

/**
 * Mutes MapLibre's built-in `fill-extrusion` building layers once per style load
 * while keeping their vector tile source active for custom WebGL2 extrusion.
 */
export function muteExtrudedBuildingLayers(map: MapLibreMap, state: BuildingStyleOverlayState): void {
	if (state.extrudedMuted) return

	const style = map.getStyle()

	if (!style?.layers?.length) return

	for (const styleLayer of style.layers) {
		if (
			styleLayer.type === "fill-extrusion" &&
			"source-layer" in styleLayer &&
			styleLayer["source-layer"] === "buildings"
		) {
			const current = map.getPaintProperty(styleLayer.id, "fill-extrusion-opacity") as
				| DataDrivenPropertyValueSpecification<number>
				| undefined

			if (current !== 0) {
				if (!state.hiddenExtrusions.has(styleLayer.id)) {
					state.hiddenExtrusions.set(styleLayer.id, current)
				}

				map.setPaintProperty(styleLayer.id, "fill-extrusion-opacity", 0)
			}
		}
	}

	state.extrudedMuted = true
}

/**
 * Synchronizes pitch-dependent POI and house-number label zoom floors and opacities using
 * quantized camera buckets so steady-zoom panning is an O(1) no-op without cloning the style.
 */
export function syncPitchLabels(map: MapLibreMap, layerID: string, state: BuildingStyleOverlayState): void {
	const zoom = map.getZoom()
	let buildingsHidden = false

	try {
		buildingsHidden = map.getLayoutProperty(layerID, "visibility") === "none"
	} catch {
		// Treat buildings as visible when the layer layout lookup is unavailable.
	}

	const pitch = buildingsHidden ? 0 : map.getPitch()
	const pitched = pitch >= PITCH_DECLUTTER_DEG
	const zoomBucket = Math.round(zoom * 4)
	const pitchBucket = pitched ? 1 : 0

	if (
		state.pitchLabels.size &&
		zoomBucket === state.lastLabelZoomBucket &&
		pitchBucket === state.lastLabelPitchBucket &&
		buildingsHidden === state.lastBuildingsHidden
	) {
		return
	}

	state.mutatingStyle = true

	try {
		let foundAny = false

		for (const spec of PITCH_LABEL_SPECS) {
			const layer = map.getLayer(spec.id)

			if (!layer) continue
			foundAny = true

			let baseline = state.pitchLabels.get(spec.id)

			if (!baseline) {
				baseline = {
					minzoom: layer.minzoom ?? 0,
					maxzoom: layer.maxzoom ?? MAPLIBRE_MAX_ZOOM,
					hasIcon: spec.hasIcon,
					iconOpacity: spec.hasIcon
						? (map.getPaintProperty(spec.id, "icon-opacity") as
								| DataDrivenPropertyValueSpecification<number>
								| undefined)
						: undefined,
					textOpacity: map.getPaintProperty(spec.id, "text-opacity") as
						| DataDrivenPropertyValueSpecification<number>
						| undefined,
					lastOpacity: -1,
					lastActive: true,
				}

				state.pitchLabels.set(spec.id, baseline)
			}

			const active = !pitched || zoom >= spec.minPitchedZoom
			const targetOpacity = active ? 1 : 0

			if (active !== baseline.lastActive) {
				map.setLayerZoomRange(
					spec.id,
					active ? baseline.minzoom : MAPLIBRE_MAX_ZOOM,
					active ? baseline.maxzoom : MAPLIBRE_MAX_ZOOM
				)

				baseline.lastActive = active
			}

			if (targetOpacity !== baseline.lastOpacity) {
				if (targetOpacity === 0 || baseline.lastOpacity !== -1) {
					map.setPaintProperty(spec.id, "text-opacity-transition", { duration: LABEL_FADE_TRANSITION_MS })
					map.setPaintProperty(spec.id, "text-opacity", active ? (baseline.textOpacity ?? 1) : 0)

					if (spec.hasIcon) {
						map.setPaintProperty(spec.id, "icon-opacity-transition", { duration: LABEL_FADE_TRANSITION_MS })
						map.setPaintProperty(spec.id, "icon-opacity", active ? (baseline.iconOpacity ?? 1) : 0)
					}
				}

				baseline.lastOpacity = targetOpacity
			}
		}

		if (foundAny) {
			state.lastLabelZoomBucket = zoomBucket
			state.lastLabelPitchBucket = pitchBucket
			state.lastBuildingsHidden = buildingsHidden
		}
	} finally {
		state.mutatingStyle = false
	}
}

/**
 * Restores muted fill-extrusion opacities and baseline symbol layer zoom ranges on teardown.
 */
export function restoreBuildingStyleOverlays(map: MapLibreMap, state: BuildingStyleOverlayState): void {
	for (const [layerID, opacity] of state.hiddenExtrusions) {
		if (map.getLayer(layerID)) {
			map.setPaintProperty(layerID, "fill-extrusion-opacity", opacity)
		}
	}

	state.hiddenExtrusions.clear()

	for (const [layerID, baseline] of state.pitchLabels) {
		if (map.getLayer(layerID)) {
			map.setLayerZoomRange(layerID, baseline.minzoom, baseline.maxzoom)
			map.setPaintProperty(layerID, "text-opacity", baseline.textOpacity)

			if (baseline.hasIcon) {
				map.setPaintProperty(layerID, "icon-opacity", baseline.iconOpacity)
			}
		}
	}

	state.pitchLabels.clear()
}
