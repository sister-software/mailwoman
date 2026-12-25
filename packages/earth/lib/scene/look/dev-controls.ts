// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy-loaded MapLibre `IControl` mount for Earth's Temporal and Atmosphere controls.
 *
 * Loaded asynchronously so `@mailwoman/maplibre-scene-controls` and its CSS stay
 * outside Earth's initial entry chunk and PWA precache.
 */

import "@mailwoman/maplibre-scene-controls/styles.css"
import { AtmosphereControl, TemporalControl } from "@mailwoman/maplibre-scene-controls"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { useSceneLookStore } from "./bridge.tsx"

/**
 * Mounts {@link TemporalControl} and {@link AtmosphereControl} onto the surrounding `<Map>`.
 */
export function LookDevControls({ lookDev }: { readonly lookDev: boolean }): null {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null
	const store = useSceneLookStore()

	useEffect(() => {
		if (!map) return

		const temporal = new TemporalControl({ store, lookDev })
		const atmosphere = new AtmosphereControl({ store, lookDev })

		map.addControl(temporal, "top-right")
		map.addControl(atmosphere, "top-right")

		return () => {
			map.removeControl(atmosphere)
			map.removeControl(temporal)
		}
	}, [map, store, lookDev])

	// Keep the store's initial viewport center aligned on mount.
	useEffect(() => {
		if (!map) return
		const center = map.getCenter()
		store.setCenter(center.lat, center.lng)
	}, [map, store])

	return null
}
