// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Web Mercator camera transition helpers for the homepage hero map.
 *
 * Uses MapLibre's native `easeTo` and `flyTo` transitions so MapLibre keeps its moving flag active,
 * avoids firing `moveend` on every frame, and avoids mismatched zoom tiles during camera dives.
 */

import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl"

/**
 * A camera center and zoom level in Web Mercator coordinates.
 */
export interface CameraPose {
	readonly center: readonly [number, number]
	readonly zoom: number
}

const FULL_LONGITUDE_SPAN = 360
const HALF_LONGITUDE_SPAN = 180
const MAX_MERCATOR_LAT = 85.05112878
const MIN_ZOOM_DELTA_FOR_SCALE_WEIGHT = 0.05
const RAD_PER_DEG = Math.PI / HALF_LONGITUDE_SPAN

function clampLatitude(lat: number): number {
	return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat))
}

function latToMercatorY(lat: number): number {
	const sin = Math.sin(clampLatitude(lat) * RAD_PER_DEG)

	return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
}

function mercatorYToLat(y: number): number {
	const n = Math.PI - 2 * Math.PI * y

	return (HALF_LONGITUDE_SPAN / Math.PI) * Math.atan(Math.sinh(n))
}

function shortestLongitudeDelta(fromLon: number, toLon: number): number {
	let delta = toLon - fromLon

	if (delta > HALF_LONGITUDE_SPAN) {
		delta -= FULL_LONGITUDE_SPAN
	} else if (delta < -HALF_LONGITUDE_SPAN) {
		delta += FULL_LONGITUDE_SPAN
	}

	return delta
}

function wrapLongitude(lon: number): number {
	let wrapped = (((lon + HALF_LONGITUDE_SPAN) % FULL_LONGITUDE_SPAN) + FULL_LONGITUDE_SPAN) % FULL_LONGITUDE_SPAN

	wrapped -= HALF_LONGITUDE_SPAN

	return wrapped
}

function easeInOutCubic(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/**
 * Interpolates a straight screen-space dive between `from` and `to` at progress `t` in `[0, 1]`.
 */
export function interpolateStraightDive(from: CameraPose, to: CameraPose, t: number): CameraPose {
	const clamped = Math.max(0, Math.min(1, t))

	if (clamped === 0) return from

	if (clamped === 1) return to

	const eased = easeInOutCubic(clamped)
	const zoomDelta = to.zoom - from.zoom
	const zoom = from.zoom + zoomDelta * eased

	const centerWeight =
		Math.abs(zoomDelta) > MIN_ZOOM_DELTA_FOR_SCALE_WEIGHT
			? (1 - 2 ** -(zoom - from.zoom)) / (1 - 2 ** -zoomDelta)
			: eased

	const lonDelta = shortestLongitudeDelta(from.center[0], to.center[0])
	const lon = wrapLongitude(from.center[0] + lonDelta * centerWeight)

	const y0 = latToMercatorY(from.center[1])
	const y1 = latToMercatorY(to.center[1])
	const lat = mercatorYToLat(y0 + (y1 - y0) * centerWeight)

	return { center: [lon, lat], zoom }
}

/**
 * Drives a MapLibre camera transition via MapLibre's native `easeTo` or `flyTo` engine.
 *
 * Returns a cleanup callback that halts the animation if interrupted or scrolled out of view.
 */
export function animateStraightDive(
	map: MapLibreMap,
	target: CameraPose,
	options: {
		padding: PaddingOptions
		durationMs: number
		arc?: boolean
		onComplete: () => void
	}
): () => void {
	let cancelled = false

	const handleMoveEnd = () => {
		if (cancelled) return

		options.onComplete()
	}

	map.stop()
	map.once("moveend", handleMoveEnd)

	if (options.arc) {
		map.flyTo({
			center: [target.center[0], target.center[1]],
			zoom: target.zoom,
			padding: options.padding,
			duration: options.durationMs,
			curve: 1.2,
			essential: true,
		})
	} else {
		map.easeTo({
			center: [target.center[0], target.center[1]],
			zoom: target.zoom,
			padding: options.padding,
			duration: options.durationMs,
			easing: easeInOutCubic,
			essential: true,
		})
	}

	return () => {
		cancelled = true
		map.off("moveend", handleMoveEnd)
		map.stop()
	}
}
