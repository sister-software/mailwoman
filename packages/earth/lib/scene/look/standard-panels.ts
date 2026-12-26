// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy chunk 1 for default Earth visitors: Temporal and Atmosphere headless panel bodies
 * plus the shared `@mailwoman/maplibre-scene-controls/styles.css` stylesheet.
 *
 * Isolates standard visitor panels from Look Dev panels, `glb-normalize`, and `zod`.
 */

import "@mailwoman/maplibre-scene-controls/styles.css"
import { mountAtmospherePanel } from "@mailwoman/maplibre-scene-controls/atmosphere-control"
import { mountTemporalPanel } from "@mailwoman/maplibre-scene-controls/temporal-control"
import type { MapPanelProps } from "@mailwoman/react/map"
import { createElement, type ReactNode, useCallback } from "react"

import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { ImperativePanelHost } from "./ImperativePanelHost.tsx"

function TemporalPanelBase({ lookDev }: { readonly lookDev: boolean }): ReactNode {
	const store = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()

	const mount = useCallback(
		() =>
			mountTemporalPanel({
				store,
				lookDev,
				playback: layerHandles.temporalPlayback ?? undefined,
			}),
		[store, lookDev, layerHandles]
	)

	return createElement(ImperativePanelHost, { mount })
}

function AtmospherePanelBase({ map, lookDev }: MapPanelProps & { readonly lookDev: boolean }): ReactNode {
	const store = useSceneLookStore()

	const mount = useCallback(
		() =>
			mountAtmospherePanel({
				store,
				map,
				lookDev,
			}),
		[store, map, lookDev]
	)

	return createElement(ImperativePanelHost, { mount })
}

/**
 * Standard visitor Solar Time panel body.
 */
export function TemporalPanelBody(_props: MapPanelProps): ReactNode {
	return createElement(TemporalPanelBase, { lookDev: false })
}

/**
 * Look Dev Solar Time panel body exposing manual solar azimuth and elevation sliders.
 */
export function TemporalLookDevPanelBody(_props: MapPanelProps): ReactNode {
	return createElement(TemporalPanelBase, { lookDev: true })
}

/**
 * Standard visitor Atmosphere presets panel body.
 */
export function AtmospherePanelBody(props: MapPanelProps): ReactNode {
	return createElement(AtmospherePanelBase, { ...props, lookDev: false })
}

/**
 * Look Dev Atmosphere panel body exposing full sky, haze, FOV, and JSON import/export tools.
 */
export function AtmosphereLookDevPanelBody(props: MapPanelProps): ReactNode {
	return createElement(AtmospherePanelBase, { ...props, lookDev: true })
}
