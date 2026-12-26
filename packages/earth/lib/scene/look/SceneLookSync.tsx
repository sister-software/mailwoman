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
import { LOOK_PRESETS, LookPresetName } from "@mailwoman/cartographer/look"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	attachAtmosphereSync,
	attachTemporalSync,
	createTemporalPlayback,
	createTransitionsSweep,
} from "@mailwoman/maplibre-scene-controls/sync"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { applyLookStyleDiff } from "./style-diff.ts"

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

		const defaultSignature = stringifyJSON({
			roads: defaultConfig.roads ?? null,
			transitions: defaultConfig.transitions ?? null,
		})

		let prevSignature = stringifyJSON({
			roads: store.config.roads ?? null,
			transitions: store.config.transitions ?? null,
		})

		let prevLayers = createBaseLayers("en", store.config)

		const unsubscribeDiff = store.subscribe((resolved) => {
			const nextSignature = stringifyJSON({
				roads: resolved.config.roads ?? null,
				transitions: resolved.config.transitions ?? null,
			})

			if (nextSignature === prevSignature) return
			prevSignature = nextSignature

			const nextLayers = createBaseLayers("en", resolved.config)
			applyLookStyleDiff(map, prevLayers, nextLayers)
			prevLayers = nextLayers
		})

		const onStyleLoad = () => {
			if (prevSignature === defaultSignature) return

			const baselineLayers = createBaseLayers("en", defaultConfig)
			applyLookStyleDiff(map, baselineLayers, prevLayers)
		}

		map.on("style.load", onStyleLoad)

		return () => {
			map.off("style.load", onStyleLoad)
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
