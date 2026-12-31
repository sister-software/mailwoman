// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { centralAngle, ConversionFactor } from "@mailwoman/spatial/distance"
import type { EaseToOptions, FitBoundsOptions, FlyToOptions, JumpToOptions, LngLatBoundsLike } from "maplibre-gl"
import { type ReactNode, useEffect, useRef } from "react"
import { useMap } from "react-map-gl/maplibre"

import { createJumpCurtain, JUMP_FADE_MS, type JumpCurtain } from "#map/camera/jump-curtain"
import { prefersReducedMotion } from "#map/camera/reduced-motion"
import type { MapCameraTarget } from "#map/overlays/place-render"

/**
 * The arc, in degrees of the body's great circle, past which a result's camera move
 * jumps most of the way rather than animating across the globe.
 *
 * On Earth 13.5° is about 1,500 km, roughly New York to Chicago.
 * An angle rather than a distance keeps the rule the same on the Moon and Mars.
 *
 * An animated move between continents draws every frame at an intermediate zoom.
 * Each frame requests the basemap and elevation tiles under it, few of which the reader looks at.
 */
export const LONG_MOVE_DEGREES = 13.5

/**
 * The zoom a long move jumps to over its target before it animates in.
 *
 * At zoom 4 the view holds a few dozen tiles, so the jump costs little,
 * and the animation from there requests only tiles over the target.
 */
export const LONG_MOVE_OVERVIEW_ZOOM = 4

/**
 * Minimum fraction of the viewport span that an already-visible feature bounds must
 * fill to keep the current zoom instead of zooming in closer.
 */
const VISIBLE_BOUNDS_MIN_SPAN_RATIO = 0.08

/**
 * Edge margin fraction used to decide whether an already-visible target sits
 * comfortably inside the viewport.
 */
const COMFORTABLE_VIEWPORT_MARGIN = 0.12

/**
 * Duration in milliseconds for gentle in-viewport or short-range camera eases.
 */
const SHORT_MOVE_DURATION_MS = 650

/**
 * Builds `fitBounds` options without an undefined `duration` key.
 *
 * MapLibre checks for existence and can turn into a NaN camera move.
 */
export function fitBoundsOptionsFor(
	padding: number,
	animate: boolean,
	maxZoom?: number,
	linear = false
): FitBoundsOptions {
	const options: FitBoundsOptions = animate
		? { padding, ...(linear ? { linear: true } : {}) }
		: { padding, duration: 0 }

	if (typeof maxZoom === "number") {
		options.maxZoom = maxZoom
	}

	return options
}

/**
 * The point a camera target centers on.
 */
export function cameraTargetCenter(target: MapCameraTarget): [lon: number, lat: number] {
	if (target.kind === "center") return [target.center[0], target.center[1]]

	const [[west, south], [east, north]] = target.bounds

	return [(west + east) / 2, (south + north) / 2]
}

/**
 * Viewport bounding-box subset of MapLibre's `LngLatBounds`.
 */
export interface CameraViewportBounds {
	getWest(): number
	getSouth(): number
	getEast(): number
	getNorth(): number
}

/**
 * The map methods a camera move calls, a subset of MapLibre's `Map`.
 */
export interface CameraMap {
	getCenter(): { lng: number; lat: number }
	getZoom(): number
	getBounds?(): CameraViewportBounds
	jumpTo(options: JumpToOptions): unknown
	flyTo(options: FlyToOptions): unknown
	easeTo?(options: EaseToOptions): unknown
	fitBounds(bounds: LngLatBoundsLike, options?: FitBoundsOptions): unknown
}

function cameraTargetKey(target: MapCameraTarget): string {
	if (target.kind === "center") {
		return `c:${target.center[0].toFixed(6)},${target.center[1].toFixed(6)},${target.zoom}`
	}

	const [[w, s], [e, n]] = target.bounds

	return `b:${w.toFixed(6)},${s.toFixed(6)},${e.toFixed(6)},${n.toFixed(6)},${target.padding},${target.maxZoom ?? ""}`
}

/**
 * Decides whether a target already sits comfortably inside the current viewport
 * so focusing on a visible feature doesn't aggressively zoom out or jerk the camera.
 */
function inViewportMove(
	map: CameraMap,
	target: MapCameraTarget
): { action: "skip" } | { action: "pan"; center: [number, number]; zoom: number } | null {
	if (typeof map.getBounds !== "function") return null

	const view = map.getBounds()
	const viewW = view.getWest()
	const viewS = view.getSouth()
	const viewE = view.getEast()
	const viewN = view.getNorth()
	const viewLonSpan = viewE - viewW
	const viewLatSpan = viewN - viewS

	if (!(viewLonSpan > 0 && viewLatSpan > 0)) return null

	const padLon = viewLonSpan * COMFORTABLE_VIEWPORT_MARGIN
	const padLat = viewLatSpan * COMFORTABLE_VIEWPORT_MARGIN
	const currentZoom = map.getZoom()

	if (target.kind === "bounds") {
		const [[west, south], [east, north]] = target.bounds
		const fullyInside = west >= viewW && east <= viewE && south >= viewS && north <= viewN

		if (!fullyInside) return null

		const spanRatio = Math.max((east - west) / viewLonSpan, (north - south) / viewLatSpan)

		if (spanRatio < VISIBLE_BOUNDS_MIN_SPAN_RATIO) return null

		const comfortablyInside =
			west >= viewW + padLon && east <= viewE - padLon && south >= viewS + padLat && north <= viewN - padLat

		if (comfortablyInside) return { action: "skip" }

		return { action: "pan", center: [(west + east) / 2, (south + north) / 2], zoom: currentZoom }
	}

	const [lon, lat] = target.center
	const inside = lon >= viewW && lon <= viewE && lat >= viewS && lat <= viewN

	if (!inside) return null

	if (currentZoom < target.zoom - 1.5) return null

	const comfortablyInside =
		lon >= viewW + padLon && lon <= viewE - padLon && lat >= viewS + padLat && lat <= viewN - padLat

	if (comfortablyInside) return { action: "skip" }

	return { action: "pan", center: [lon, lat], zoom: Math.max(currentZoom, target.zoom) }
}

/**
 * The overview jump a move longer than {@linkcode LONG_MOVE_DEGREES} makes
 * before it animates in, or `null` for a shorter move.
 */
function longMoveJump(map: CameraMap, target: MapCameraTarget): JumpToOptions | null {
	const from = map.getCenter()
	const [lon, lat] = cameraTargetCenter(target)

	const arcDegrees = centralAngle(from.lat, from.lng, lat, lon) * ConversionFactor.RadiansToDegrees

	if (arcDegrees <= LONG_MOVE_DEGREES) return null

	return { center: [lon, lat], zoom: Math.min(map.getZoom(), LONG_MOVE_OVERVIEW_ZOOM) }
}

/**
 * Moves `map` to `target`, and returns a function that cancels a move still waiting on its fade.
 *
 * A move animates unless `animate` is false or the reader prefers reduced motion.
 * An animated move longer than {@linkcode LONG_MOVE_DEGREES} first jumps to the target at
 * {@linkcode LONG_MOVE_OVERVIEW_ZOOM}, or at the current zoom when that's lower, then animates in.
 *
 * With a `curtain`, the jump happens under it.
 * The curtain fades in over {@linkcode JUMP_FADE_MS}, then the camera jumps.
 *
 * The curtain fades out over the same time while the camera animates in, and is then removed.
 * The returned function removes the curtain, and a move cancelled before its
 * jump leaves the camera where it was.
 */
export function applyCameraTarget(
	map: CameraMap,
	target: MapCameraTarget,
	animate = true,
	curtain: JumpCurtain | null = null
): () => void {
	const inView = inViewportMove(map, target)

	if (inView?.action === "skip") {
		return () => {}
	}

	const animated = animate && !prefersReducedMotion()

	if (inView?.action === "pan") {
		if (!animated) {
			map.jumpTo({ center: inView.center, zoom: inView.zoom })
		} else if (typeof map.easeTo === "function") {
			map.easeTo({ center: inView.center, zoom: inView.zoom, duration: SHORT_MOVE_DURATION_MS })
		} else {
			map.flyTo({ center: inView.center, zoom: inView.zoom })
		}

		return () => {}
	}

	const jump = animated ? longMoveJump(map, target) : null

	if (!jump || !curtain) {
		if (jump) {
			map.jumpTo(jump)
		}

		moveToTarget(map, target, animated, jump === null)

		return () => {}
	}

	curtain.cover()

	let timer = setTimeout(() => {
		map.jumpTo(jump)
		curtain.reveal()
		moveToTarget(map, target, true, false)
		timer = setTimeout(() => curtain.remove(), JUMP_FADE_MS)
	}, JUMP_FADE_MS)

	return () => {
		clearTimeout(timer)
		curtain.remove()
	}
}

/**
 * Moves `map` the rest of the way to `target`, animated or not.
 */
function moveToTarget(map: CameraMap, target: MapCameraTarget, animated: boolean, shortMove: boolean): void {
	if (target.kind === "center") {
		// Avoid zooming out when the visitor is already zoomed in closely on a point within short range.
		const targetZoom = shortMove ? Math.max(map.getZoom(), target.zoom) : target.zoom

		if (!animated) {
			map.jumpTo({ center: target.center, zoom: targetZoom })
		} else if (shortMove && typeof map.easeTo === "function") {
			map.easeTo({ center: target.center, zoom: targetZoom, duration: SHORT_MOVE_DURATION_MS })
		} else {
			map.flyTo({ center: target.center, zoom: targetZoom })
		}

		return
	}

	map.fitBounds(target.bounds, fitBoundsOptionsFor(target.padding, animated, target.maxZoom, shortMove))
}

/**
 * Props for {@link ResultCamera}.
 */
export interface ResultCameraProps {
	/**
	 * The camera target; `null` leaves the camera where it is.
	 */
	target: MapCameraTarget | null
	/**
	 * Whether to animate the move.
	 *
	 * @defaultValue `true`
	 */
	animate?: boolean
	/**
	 * Whether camera moves are enabled.
	 *
	 * A paused camera keeps the last applied target recorded so resuming
	 * (such as clearing a temporary pin) doesn't snap back to an old result.
	 *
	 * @defaultValue `true`
	 */
	enabled?: boolean
}

/**
 * Moves the map to `target`; mount it as a child of `<Map>`.
 */
export function ResultCamera({ target, animate = true, enabled = true }: ResultCameraProps): ReactNode {
	const map = useMap()
	const appliedKeyRef = useRef<string | null>(null)

	useEffect(() => {
		const instance = map.current?.getMap()

		if (!instance || !target) {
			if (!target) {
				appliedKeyRef.current = null
			}

			return
		}

		if (!enabled) return

		const key = cameraTargetKey(target)

		if (appliedKeyRef.current === key) return
		appliedKeyRef.current = key

		// A new target, or an unmount, cancels a fade still in progress.
		return applyCameraTarget(instance, target, animate, createJumpCurtain(instance))
	}, [map, target, animate, enabled])

	return null
}
