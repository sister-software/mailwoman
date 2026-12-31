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
import { type ReactNode, useEffect, useState } from "react"
import { Marker, useMap } from "react-map-gl/maplibre"

import { isGlobeRenderingAtZoom } from "#map/canvas/projection"

/**
 * The brand's selection accent (`--ss-color-cyan-electric`), which reads on
 * both the light and dark basemaps.
 */
const MARKER_COLOR = Tokens.resolve("color.cyan-electric")

/**
 * Default vertical field of view in radians matching MapLibre's default camera (`~36.87°`).
 */
const DEFAULT_FOV_RADIANS = (36.87 * Math.PI) / 180

/**
 * Earth circumference in meters for globe camera-distance calculations.
 */
const EARTH_CIRCUMFERENCE_METERS = 2 * Math.PI * 6_378_137

/**
 * Small angular slack above the exact tangent horizon so pins sitting directly on the
 * globe limb disappear slightly before wrapping onto the far hemisphere.
 */
const HORIZON_OCCLUSION_MARGIN = 0.002

function isMarkerBehindGlobeHorizon(
	map: {
		getProjection(): { readonly type?: unknown } | undefined
		getCenter(): { readonly lng: number; readonly lat: number }
		getZoom(): number
		getPitch(): number
		getBearing(): number
		getCanvas(): { readonly clientHeight: number }
	},
	longitude: number,
	latitude: number
): boolean {
	if (!isGlobeRenderingAtZoom(map.getProjection(), map.getZoom())) return false

	const center = map.getCenter()
	const latRad = (center.lat * Math.PI) / 180
	const lonRad = (center.lng * Math.PI) / 180
	const pitchRad = (map.getPitch() * Math.PI) / 180
	const bearingRad = (map.getBearing() * Math.PI) / 180
	const worldPixels = 512 * 2 ** map.getZoom()
	const metersPerPixel = (EARTH_CIRCUMFERENCE_METERS * Math.max(Math.cos(latRad), 1e-4)) / worldPixels
	const height = map.getCanvas().clientHeight || 800
	const cameraToCenterMeters = ((0.5 * height) / Math.tan(DEFAULT_FOV_RADIANS * 0.5)) * metersPerPixel
	const distB = cameraToCenterMeters / 6_378_137
	const distA = Math.sin(pitchRad) * distB
	const distC = Math.cos(pitchRad) * distB + 1
	const camRadius = Math.hypot(distA, distC)
	const cosHorizon = 1 / camRadius

	// Rotate local camera direction into MapLibre's unit-sphere coordinate frame.
	let vx = 0
	let vy = -distA / camRadius
	let vz = distC / camRadius

	// Rotate around Z by negative map heading.
	const cb = Math.cos(-bearingRad)
	const sb = Math.sin(-bearingRad)
	const rx1 = vx * cb - vy * sb
	const ry1 = vx * sb + vy * cb
	vx = rx1
	vy = ry1

	// RotateX(-lat)
	const clat = Math.cos(-latRad)
	const slat = Math.sin(-latRad)
	const ry2 = vy * clat - vz * slat
	const rz2 = vy * slat + vz * clat
	vy = ry2
	vz = rz2

	// RotateY(+lon)
	const clon = Math.cos(lonRad)
	const slon = Math.sin(lonRad)
	const rx3 = vx * clon + vz * slon
	const rz3 = -vx * slon + vz * clon
	vx = rx3
	vz = rz3

	const pLat = (latitude * Math.PI) / 180
	const pLon = (longitude * Math.PI) / 180
	const px = Math.sin(pLon) * Math.cos(pLat)
	const py = Math.sin(pLat)
	const pz = Math.cos(pLon) * Math.cos(pLat)

	return px * vx + py * vy + pz * vz < cosHorizon + HORIZON_OCCLUSION_MARGIN
}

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
 * Wraps `react-map-gl`'s `<Marker>` with the demo's default color and hides the pin
 * when it rotates behind the Earth's horizon in globe projection.
 */
export function PlaceMarker({
	longitude,
	latitude,
	color = MARKER_COLOR,
	anchor = "center",
}: PlaceMarkerProps): ReactNode {
	const { current: mapRef } = useMap()
	const [occludedByGlobe, setOccludedByGlobe] = useState(false)

	useEffect(() => {
		const map = mapRef?.getMap()

		if (!map) return

		const sync = () => {
			setOccludedByGlobe(isMarkerBehindGlobeHorizon(map, longitude, latitude))
		}

		sync()
		map.on("move", sync)
		map.on("styledata", sync)

		return () => {
			map.off("move", sync)
			map.off("styledata", sync)
		}
	}, [mapRef, longitude, latitude])

	return (
		<Marker
			longitude={longitude}
			latitude={latitude}
			color={color}
			anchor={anchor}
			opacity={occludedByGlobe ? "0" : "1"}
			opacityWhenCovered="0"
			style={occludedByGlobe ? { pointerEvents: "none" } : undefined}
		/>
	)
}
