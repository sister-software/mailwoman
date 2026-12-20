// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Straight-line Web Mercator camera dive interpolation.
 *
 * Center movement scales with reciprocal ground zoom so dives lock onto the target early.
 * A zoom-out pulls straight up before panning to the next country.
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
 * Animates a MapLibre instance along a straight-line dive using `requestAnimationFrame`
 * and returns a cleanup callback that cancels the in-flight animation.
 */
export function animateStraightDive(
	map: MapLibreMap,
	target: CameraPose,
	options: {
		padding: PaddingOptions
		durationMs: number
		onComplete: () => void
	}
): () => void {
	const startCenter = map.getCenter()

	const from: CameraPose = {
		center: [startCenter.lng, startCenter.lat],
		zoom: map.getZoom(),
	}

	let frameID = 0
	let cancelled = false
	let startedAt: number | null = null

	const step = (now: number) => {
		if (cancelled) return

		startedAt ??= now
		const elapsed = now - startedAt
		const progress = options.durationMs > 0 ? Math.min(1, elapsed / options.durationMs) : 1
		const pose = interpolateStraightDive(from, target, progress)

		map.jumpTo({
			center: [pose.center[0], pose.center[1]],
			zoom: pose.zoom,
			padding: options.padding,
		})

		if (progress < 1) {
			frameID = globalThis.requestAnimationFrame(step)

			return
		}

		options.onComplete()
	}

	frameID = globalThis.requestAnimationFrame(step)

	return () => {
		cancelled = true

		if (frameID) {
			globalThis.cancelAnimationFrame(frameID)
		}
	}
}
