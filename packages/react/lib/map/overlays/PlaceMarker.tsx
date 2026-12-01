// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<PlaceMarker>` — the resolved-place pin, as a declarative `react-map-gl/maplibre` `<Marker>`.
 *
 *   This replaces the old imperative `new maplibre.Marker(...).setLngLat(...).addTo(map)`
 *   (+ the manual `markerRef.current.remove()` teardown) from the demo's redraw effect:
 *   mounting/unmounting the marker is now React's job, keyed on the resolved candidate.
 *   Renders as a child of `<MapCanvas>`.
 *
 *   node-import safety: imports `react-map-gl/maplibre` at module scope, so it is reachable
 *   only through the `@mailwoman/react/map` subpath, never the package root.
 */

import { Tokens } from "@sister.software/theme"
import type { ReactNode } from "react"
import { Marker } from "react-map-gl/maplibre"

/**
 * The brand's selection accent (`--ss-color-cyan-electric`), which reads on
 * both the light and dark basemaps.
 */
const MARKER_COLOR = Tokens.resolve("color.cyan-electric")

export interface PlaceMarkerProps {
	/**
	 * Marker longitude.
	 */
	longitude: number
	/**
	 * Marker latitude.
	 */
	latitude: number
	/**
	 * Pin color.
	 *
	 * @defaultValue the house pink.
	 */
	color?: string
	/**
	 * Which part of the marker sits on the coordinate.
	 *
	 * @defaultValue `"center"` (a symmetric dot).
	 */
	anchor?: "center" | "top" | "bottom" | "left" | "right"
}

/**
 * A single resolved-place marker.
 *
 * Wraps `react-map-gl`'s `<Marker>` with the demo's default color.
 */
export function PlaceMarker({
	longitude,
	latitude,
	color = MARKER_COLOR,
	anchor = "center",
}: PlaceMarkerProps): ReactNode {
	return <Marker longitude={longitude} latitude={latitude} color={color} anchor={anchor} opacityWhenCovered="0" />
}
