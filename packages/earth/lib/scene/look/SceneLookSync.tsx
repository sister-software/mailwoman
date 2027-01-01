// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, CSS-free `<MapCanvas>` child synchronizing `SceneLookStore` with MapLibre's directional light,
 * hillshade, sky, vertical FOV, `global-state` asphalt mode, and in-place base-layer Look Dev diffs.
 *
 * Also owns persistent timelapse and zoom/pitch sweep controllers so playback survives
 * `<MapSheet>` close and reopen without coupling lifecycle to any DOM panel.
 */

import { ASPHALT_ACTIVE_STATE_KEY, ASPHALT_ZOOM_HYSTERESIS, composeEarthStyle } from "@mailwoman/cartographer/base"
import { ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { LOOK_PRESETS, type LookConfig, LookPresetName } from "@mailwoman/cartographer/look"
import {
	attachAtmosphereSync,
	attachTemporalSync,
	createTemporalPlayback,
	createTransitionsSweep,
} from "@mailwoman/maplibre-scene-controls/sync"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { LayerSpecification } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { getRuntimeStyleCoordinator } from "../runtime-style-coordinator.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { applyLookStyleDiff } from "./style-diff.ts"

function resolveAsphaltStart(config: LookConfig): number {
	const crossfade = config.transitions?.zoom?.roadAsphaltCrossfade

	return crossfade ? crossfade[0] : ASPHALT_START_ZOOM
}

function lookSignature(config: LookConfig): string {
	return stringifyJSON({
		roads: config.roads ?? null,
		transitions: config.transitions ?? null,
	})
}

function composeLookLayers(language: string, look: LookConfig): LayerSpecification[] {
	return composeEarthStyle({
		sources: {},
		language,
		look,
		asphaltTransitionMs: DEFAULT_THRESHOLD_TRANSITION_MS,
	}).layers as LayerSpecification[]
}

/**
 * Props for {@linkcode SceneLookSync}.
 */
export interface SceneLookSyncProps {
	/**
	 * Active map label language tag passed to `composeEarthStyle` for Look Dev diffs.
	 *
	 * @defaultValue `"en"`
	 */
	readonly language?: string
}

/**
 * Attaches continuous headless MapLibre look synchronization inside `<MapCanvas>`.
 */
export function SceneLookSync({ language = "en" }: SceneLookSyncProps): null {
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
		const defaultSignature = lookSignature(defaultConfig)
		const asphaltTransition = new ThresholdTransition()

		let currentConfig = store.config
		let prevSignature = lookSignature(currentConfig)
		let defaultBaselineLayers: LayerSpecification[] | null = null
		let appliedLayers: LayerSpecification[] | null = null
		let appliedInitial = false

		const ensureBaselineLayers = (): LayerSpecification[] => {
			defaultBaselineLayers ??= composeLookLayers(language, defaultConfig)

			return defaultBaselineLayers
		}

		const syncAsphaltState = (active: boolean) => {
			try {
				map.setGlobalStateProperty(ASPHALT_ACTIVE_STATE_KEY, active)
			} catch {
				// Style may still be initializing before `style.load`.
			}
		}

		const coordinator = getRuntimeStyleCoordinator(map)

		const applyLookDiff = (nextConfig: LookConfig, forceFromBaseline = false) => {
			const baseline = ensureBaselineLayers()

			const nextLayers =
				lookSignature(nextConfig) === defaultSignature ? baseline : composeLookLayers(language, nextConfig)

			const prevLayers = forceFromBaseline || !appliedLayers ? baseline : appliedLayers

			if (prevLayers !== nextLayers) {
				applyLookStyleDiff(map, prevLayers, nextLayers, coordinator)
			}

			appliedLayers = nextLayers
		}

		const applyInitial = () => {
			if (appliedInitial) return

			const style = map.getStyle()

			if (!style?.layers?.length) return

			const start = resolveAsphaltStart(currentConfig)
			asphaltTransition.reset()

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			syncAsphaltState(sample.active)

			if (prevSignature !== defaultSignature) {
				applyLookDiff(currentConfig, true)
			}

			appliedInitial = true
		}

		const onZoom = () => {
			const start = resolveAsphaltStart(currentConfig)

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			if (!sample.changed) return

			syncAsphaltState(sample.active)
		}

		const unsubscribeDiff = store.subscribe((resolved) => {
			const nextSignature = lookSignature(resolved.config)

			if (nextSignature === prevSignature) return

			prevSignature = nextSignature
			currentConfig = resolved.config
			applyLookDiff(currentConfig)

			const start = resolveAsphaltStart(currentConfig)
			asphaltTransition.reset()

			const sample = asphaltTransition.sample(map.getZoom(), performance.now(), {
				threshold: start,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			syncAsphaltState(sample.active)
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
	}, [map, store, layerHandles, language])

	return null
}
