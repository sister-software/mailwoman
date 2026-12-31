// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, CSS-free `<MapCanvas>` child synchronizing `SceneLookStore` with MapLibre's
 * directional light, hillshade, sky, vertical FOV, and in-place base-layer style diffs.
 *
 * Also owns persistent timelapse and zoom/pitch sweep controllers so playback survives
 * `<MapSheet>` close and reopen without coupling lifecycle to any DOM panel.
 */

import { createBaseLayers } from "@mailwoman/cartographer/base/layers"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { LOOK_PRESETS, type LookConfig, LookPresetName } from "@mailwoman/cartographer/look"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	attachAtmosphereSync,
	attachTemporalSync,
	createTemporalPlayback,
	createTransitionsSweep,
} from "@mailwoman/maplibre-scene-controls/sync"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { applyAsphaltModeToLayers, ASPHALT_ZOOM_HYSTERESIS } from "./asphalt-mode.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { applyLookStyleDiff } from "./style-diff.ts"

function resolveAsphaltStops(config: LookConfig): { readonly start: number; readonly end: number } {
	const crossfade = config.transitions?.zoom?.roadAsphaltCrossfade
	const start = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const end = crossfade ? Math.max(start + 0.05, crossfade[1]) : ASPHALT_END_ZOOM

	return { start, end }
}

/**
 * Attaches continuous headless MapLibre look synchronization inside `<MapCanvas>`.
 */
export function SceneLookSync(): null {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null
	const store = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()

	useEffect(() => {
		if (!map) return

		const temporalSync = attachTemporalSync(map, store)
		const atmosphereSync = attachAtmosphereSync(map, store)
		const playback = createTemporalPlayback(store)
		const sweep = createTransitionsSweep(() => map)
		const unregisterPlayback = layerHandles.registerPlaybackControllers(playback, sweep)

		const defaultConfig = LOOK_PRESETS[LookPresetName.GuideDay]
		const asphaltTransition = new ThresholdTransition()

		const defaultBaselineLayers = applyAsphaltModeToLayers(createBaseLayers("en", defaultConfig), {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: false,
			transitionMs: DEFAULT_THRESHOLD_TRANSITION_MS,
		})

		let currentConfig = store.config

		let prevSignature = stringifyJSON({
			roads: currentConfig.roads ?? null,
			transitions: currentConfig.transitions ?? null,
		})

		const initialStops = resolveAsphaltStops(currentConfig)

		const initialSample = asphaltTransition.sample(map.getZoom(), performance.now(), {
			threshold: initialStops.start,
			hysteresis: ASPHALT_ZOOM_HYSTERESIS,
			durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
		})

		let currentAsphaltActive = initialSample.active
		let rawConfigLayers = createBaseLayers("en", currentConfig)
		let appliedLayers = defaultBaselineLayers
		let appliedInitial = false

		const syncToMap = (nextConfig: LookConfig, nextAsphaltActive: boolean, forceFromBaseline = false) => {
			const { start, end } = resolveAsphaltStops(nextConfig)

			const nextLayers = applyAsphaltModeToLayers(rawConfigLayers, {
				asphaltStart: start,
				asphaltEnd: end,
				asphaltActive: nextAsphaltActive,
				transitionMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			const baseLayers = forceFromBaseline ? defaultBaselineLayers : appliedLayers
			applyLookStyleDiff(map, baseLayers, nextLayers)
			appliedLayers = nextLayers
		}

		const applyInitial = () => {
			if (appliedInitial) return

			const style = map.getStyle()

			if (!style?.layers?.length) return

			const { start } = resolveAsphaltStops(currentConfig)
			asphaltTransition.reset()

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			currentAsphaltActive = sample.active
			syncToMap(currentConfig, currentAsphaltActive, true)
			appliedInitial = true
		}

		const onZoom = () => {
			const { start } = resolveAsphaltStops(currentConfig)

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			if (!sample.changed) return

			currentAsphaltActive = sample.active
			syncToMap(currentConfig, currentAsphaltActive)
		}

		const unsubscribeDiff = store.subscribe((resolved) => {
			const nextSignature = stringifyJSON({
				roads: resolved.config.roads ?? null,
				transitions: resolved.config.transitions ?? null,
			})

			if (nextSignature === prevSignature) return
			prevSignature = nextSignature
			currentConfig = resolved.config
			rawConfigLayers = createBaseLayers("en", currentConfig)

			const { start } = resolveAsphaltStops(currentConfig)

			asphaltTransition.reset()

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			currentAsphaltActive = sample.active
			syncToMap(currentConfig, currentAsphaltActive)
		})

		const onStyleLoad = () => {
			appliedInitial = false
			applyInitial()
		}

		const onLoad = () => {
			applyInitial()
		}

		applyInitial()
		map.on("zoom", onZoom)
		map.on("style.load", onStyleLoad)
		map.on("load", onLoad)

		return () => {
			map.off("zoom", onZoom)
			map.off("style.load", onStyleLoad)
			map.off("load", onLoad)
			unsubscribeDiff()
			unregisterPlayback()
			sweep.dispose()
			playback.dispose()
			atmosphereSync.dispose()
			temporalSync.dispose()
		}
	}, [map, store, layerHandles])

	return null
}
