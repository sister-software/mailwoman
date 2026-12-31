// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `<HorizonHaze>` mounts {@link HorizonHazeLayer} below 3D buildings, trees, and labels.
 *
 * Updates the map's zoom-dependent maximum camera pitch (`60°` at globe zooms up to `80°` in streets).
 */

import type { Map as MapLibreMap } from "maplibre-gl"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { HORIZON_HAZE_LAYER_ID, HorizonHazeLayer } from "./horizon-haze/layer.ts"
import {
	BASE_MAX_PITCH_DEGREES,
	HORIZON_HAZE_MIN_ZOOM,
	maxPitchForZoom,
	resolveSnappedPitch,
} from "./horizon-haze/pitch.ts"
import { useSceneLookStore } from "./look/bridge.tsx"
import { findFirstSymbolLayer } from "./mercator-world.ts"

const MAX_STYLE_ZOOM = 24
const PITCH_SNAP_SETTLE_MS = 60
const PITCH_SNAP_DURATION_MS = 220
const PITCH_SNAP_EVENT_FLAG = "mailwomanPitchSnap"
const THREE_D_OVERLAY_IDS = new Set(["compact-buildings", "vector-buildings", "instanced-trees", "city-models"])

function findBeforeThreeDOrSymbolLayer(map: MapLibreMap): string | undefined {
	const layers = map.getStyle()?.layers

	if (layers) {
		for (const layer of layers) {
			if (THREE_D_OVERLAY_IDS.has(layer.id) || layer.id.startsWith("landmark-")) {
				return layer.id
			}
		}
	}

	return findFirstSymbolLayer(map)
}

/**
 * Synchronizes dynamic zoom-dependent max pitch and mounts the gentle high-pitch horizon mist layer.
 */
export function HorizonHaze(): null {
	const { current: mapRef } = useMap()
	const lookStore = useSceneLookStore()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		let lastMaxPitch = -1

		const syncMaxPitch = () => {
			// Quantize to 0.5-degree steps to avoid redundant transform updates during wheel zoom.
			const target = Math.round(maxPitchForZoom(map.getZoom()) * 2) / 2

			if (target === lastMaxPitch) return
			lastMaxPitch = target
			map.setMaxPitch(target)
		}

		syncMaxPitch()
		map.on("zoom", syncMaxPitch)

		let gestureStartPitch: number | null = null
		let snapTimer: ReturnType<typeof setTimeout> | null = null

		const isSnapEvent = (event: unknown): boolean =>
			typeof event === "object" && event != null && Boolean((event as Record<string, unknown>)[PITCH_SNAP_EVENT_FLAG])

		const cancelPendingSnap = () => {
			if (snapTimer != null) {
				clearTimeout(snapTimer)
				snapTimer = null
			}
		}

		const onPitchStart = (event: unknown) => {
			cancelPendingSnap()

			if (isSnapEvent(event)) return

			if (gestureStartPitch === null) {
				gestureStartPitch = map.getPitch()
			}
		}

		const onPitch = (event: unknown) => {
			if (!isSnapEvent(event)) {
				cancelPendingSnap()
			}
		}

		const onPitchEnd = (event: unknown) => {
			if (isSnapEvent(event)) {
				gestureStartPitch = null

				return
			}

			cancelPendingSnap()
			const startPitch = gestureStartPitch ?? map.getPitch()

			snapTimer = setTimeout(() => {
				snapTimer = null
				gestureStartPitch = null
				const snapped = resolveSnappedPitch(startPitch, map.getPitch(), map.getMaxPitch())

				if (snapped === null) return

				map.easeTo(
					{ pitch: snapped, duration: PITCH_SNAP_DURATION_MS, essential: true },
					{ [PITCH_SNAP_EVENT_FLAG]: true }
				)
			}, PITCH_SNAP_SETTLE_MS)
		}

		map.on("pitchstart", onPitchStart)
		map.on("pitch", onPitch)
		map.on("pitchend", onPitchEnd)

		const layer = new HorizonHazeLayer()

		layer.setHaze(
			lookStore.resolved.hazeRGB,
			lookStore.resolved.config.atmosphere.hazeStrength,
			lookStore.resolved.config.atmosphere.hazeStartRatio
		)

		const unsubscribeLook = lookStore.subscribe((resolved) =>
			layer.setHaze(
				resolved.hazeRGB,
				resolved.config.atmosphere.hazeStrength,
				resolved.config.atmosphere.hazeStartRatio
			)
		)

		const mount = () => {
			if (map.getLayer(HORIZON_HAZE_LAYER_ID)) return
			const style = map.getStyle()

			if (!style?.layers?.length) return

			map.addLayer(layer, findBeforeThreeDOrSymbolLayer(map))
			map.setLayerZoomRange(HORIZON_HAZE_LAYER_ID, HORIZON_HAZE_MIN_ZOOM, MAX_STYLE_ZOOM)
		}

		mount()
		map.on("style.load", mount)
		map.on("styledata", mount)
		map.on("load", mount)
		map.on("idle", mount)

		return () => {
			cancelPendingSnap()
			unsubscribeLook()
			map.off("zoom", syncMaxPitch)
			map.off("pitchstart", onPitchStart)
			map.off("pitch", onPitch)
			map.off("pitchend", onPitchEnd)
			map.off("style.load", mount)
			map.off("styledata", mount)
			map.off("load", mount)
			map.off("idle", mount)
			map.setMaxPitch(BASE_MAX_PITCH_DEGREES)

			if (map.getLayer(HORIZON_HAZE_LAYER_ID)) {
				map.removeLayer(HORIZON_HAZE_LAYER_ID)
			}
		}
	}, [map, lookStore])

	return null
}
