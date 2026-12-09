// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pitch-driven visibility and opacity orchestration for building-adjacent symbol layers
 *   and style-level fill-extrusion muting used by `VectorBuildingsLayer`.
 */

import type { DataDrivenPropertyValueSpecification, Map as MapLibreMap } from "maplibre-gl"

import { MIN_DRAW_OPACITY } from "../dither.ts"
import { pitchLabelOpacity } from "./occlusion.ts"

/**
 * Maximum MapLibre zoom passed to `setLayerZoomRange` when hiding a faded-out symbol layer
 * so zero-opacity labels release collision boxes without altering user visibility toggles.
 */
const MAPLIBRE_MAX_ZOOM = 24

/**
 * Opacity quantization step for pitch-driven symbol fade updates during continuous camera motion.
 */
const LABEL_OPACITY_STEP = 16

interface PitchLabelSpec {
	readonly id: string
	readonly startZoom: number
	readonly endZoom: number
	readonly hasIcon: boolean
}

/**
 * Symbol layers whose zoom floor rises as camera pitch lifts buildings into 3D.
 *
 * Parks and transit landmarks stay visible at neighborhood overview zoom while commercial
 * venue badges and house numbers defer until street-block close-up zoom.
 */
const PITCH_LABEL_SPECS: readonly PitchLabelSpec[] = [
	{ id: "pois_landmarks", startZoom: 16, endZoom: 16.6, hasIcon: true },
	{ id: "pois", startZoom: 18.2, endZoom: 18.8, hasIcon: true },
	{ id: "address_label", startZoom: 18.5, endZoom: 19.1, hasIcon: false },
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
	const zoomBucket = Math.round(zoom * LABEL_OPACITY_STEP)
	const pitchBucket = Math.round(pitch)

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

			const rawOpacity = pitchLabelOpacity(zoom, pitch, spec.startZoom, spec.endZoom)
			const quantized = Math.round(rawOpacity * LABEL_OPACITY_STEP) / LABEL_OPACITY_STEP
			const active = quantized > MIN_DRAW_OPACITY

			if (active !== baseline.lastActive) {
				map.setLayerZoomRange(
					spec.id,
					active ? baseline.minzoom : MAPLIBRE_MAX_ZOOM,
					active ? baseline.maxzoom : MAPLIBRE_MAX_ZOOM
				)

				baseline.lastActive = active
			}

			if (quantized !== baseline.lastOpacity) {
				map.setPaintProperty(spec.id, "text-opacity", quantized)

				if (spec.hasIcon) {
					map.setPaintProperty(spec.id, "icon-opacity", quantized)
				}

				baseline.lastOpacity = quantized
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
