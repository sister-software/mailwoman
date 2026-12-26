// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Smooth continuous keyboard camera controller mounted inside `<MapCanvas>`.
 *
 * Drives a `requestAnimationFrame` velocity loop from held arrow, zoom, and elevation keys.
 */

import { clamp } from "@mailwoman/core/math/numeric"
import { useEffect } from "react"
import type { ReactNode } from "react"
import { useMap } from "react-map-gl/maplibre"

import {
	createKeyboardPanVelocity,
	isNavigationKey,
	isPageKeyInsideScrollableChrome,
	KEYBOARD_EASE_DURATION_MS,
	type KeyboardTargetLike,
	MAX_CAMERA_ELEVATION_METERS,
	MAX_KEYBOARD_DT_SECONDS,
	normalizeNavigationKey,
	shouldIgnoreKeyboardTarget,
	stepKeyboardPanVelocity,
} from "#map/canvas/keyboard-pan"

const KEYBOARD_EASE_ID = "keyboardSmoothPan"
const EASE_SECONDS = KEYBOARD_EASE_DURATION_MS / 1000
const GROUND_ELEVATION_EPSILON_METERS = 0.5
const LINEAR_EASING = (t: number): number => t

/**
 * Mounts continuous arrow-key pan, orbit, tilt, zoom, and elevation controls on `<Map>`.
 */
export function KeyboardPanController(): ReactNode {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null

	useEffect(() => {
		if (!map) return

		map.keyboard?.disable()

		const heldKeys = new Set<string>()
		const velocity = createKeyboardPanVelocity()
		let shiftHeld = false
		let rafID = 0
		let lastTime = 0

		const stopLoop = () => {
			if (rafID) {
				cancelAnimationFrame(rafID)
				rafID = 0
			}

			lastTime = 0
		}

		const clearKeys = () => {
			heldKeys.clear()
			shiftHeld = false
		}

		const tick = (now: number) => {
			rafID = 0
			const rawDt = lastTime > 0 ? (now - lastTime) / 1000 : 1 / 60
			const frameDt = Math.max(0, Math.min(rawDt, MAX_KEYBOARD_DT_SECONDS))
			lastTime = now

			const active = stepKeyboardPanVelocity(velocity, heldKeys, shiftHeld, frameDt)

			if (!active && !heldKeys.size) {
				lastTime = 0

				return
			}

			if (velocity.vElevation !== 0) {
				const currentElevation = map.getCenterClampedToGround() ? 0 : map.getCenterElevation()
				const nextElevation = clamp(currentElevation + velocity.vElevation * frameDt, 0, MAX_CAMERA_ELEVATION_METERS)
				const lifted = nextElevation > GROUND_ELEVATION_EPSILON_METERS

				// MapLibre v6 requires unclamping from ground before setting aerial elevation.
				map.setCenterClampedToGround(!lifted)

				let center = map.getCenter()

				if (velocity.vx !== 0 || velocity.vy !== 0) {
					const projected = map.project(center)
					center = map.unproject([projected.x + velocity.vx * frameDt, projected.y + velocity.vy * frameDt])
				}

				const jumpOptions: Parameters<typeof map.jumpTo>[0] = {
					center,
					elevation: lifted ? nextElevation : 0,
				}

				if (velocity.vBearing !== 0) {
					jumpOptions.bearing = map.getBearing() + velocity.vBearing * frameDt
				}

				if (velocity.vPitch !== 0) {
					jumpOptions.pitch = clamp(map.getPitch() + velocity.vPitch * frameDt, 0, map.getMaxPitch())
				}

				if (velocity.vZoom !== 0) {
					jumpOptions.zoom = clamp(map.getZoom() + velocity.vZoom * frameDt, map.getMinZoom(), map.getMaxZoom())
				}

				map.jumpTo(jumpOptions)
			} else {
				const easeOptions: Parameters<typeof map.easeTo>[0] = {
					center: map.getCenter(),
					offset: [-velocity.vx * EASE_SECONDS, -velocity.vy * EASE_SECONDS],
					duration: KEYBOARD_EASE_DURATION_MS,
					easing: LINEAR_EASING,
					essential: true,
				}

				if (velocity.vBearing !== 0) {
					easeOptions.bearing = map.getBearing() + velocity.vBearing * EASE_SECONDS
				}

				if (velocity.vPitch !== 0) {
					easeOptions.pitch = clamp(map.getPitch() + velocity.vPitch * EASE_SECONDS, 0, map.getMaxPitch())
				}

				if (velocity.vZoom !== 0) {
					easeOptions.zoom = clamp(map.getZoom() + velocity.vZoom * EASE_SECONDS, map.getMinZoom(), map.getMaxZoom())
				}

				map.easeTo({ ...easeOptions, easeId: KEYBOARD_EASE_ID } as Parameters<typeof map.easeTo>[0])
			}

			if (active || heldKeys.size) {
				rafID = requestAnimationFrame(tick)
			} else {
				lastTime = 0
			}
		}

		const ensureLoop = () => {
			if (!rafID) {
				lastTime = performance.now()
				rafID = requestAnimationFrame(tick)
			}
		}

		const onKeyDown = (event: KeyboardEvent) => {
			shiftHeld = event.shiftKey

			const normalized = normalizeNavigationKey(event.key)

			if (!isNavigationKey(normalized)) return

			const target = (event.target ?? document.activeElement) as KeyboardTargetLike | null

			if (shouldIgnoreKeyboardTarget(event, target) || isPageKeyInsideScrollableChrome(normalized, target)) return

			event.preventDefault()

			if (!heldKeys.has(normalized)) {
				heldKeys.add(normalized)
				ensureLoop()
			}
		}

		const onKeyUp = (event: KeyboardEvent) => {
			shiftHeld = event.shiftKey
			heldKeys.delete(normalizeNavigationKey(event.key))
		}

		const onVisibilityChange = () => {
			if (document.hidden) {
				clearKeys()
			}
		}

		globalThis.addEventListener("keydown", onKeyDown)
		globalThis.addEventListener("keyup", onKeyUp)
		globalThis.addEventListener("blur", clearKeys)
		document.addEventListener("visibilitychange", onVisibilityChange)

		return () => {
			stopLoop()
			clearKeys()
			globalThis.removeEventListener("keydown", onKeyDown)
			globalThis.removeEventListener("keyup", onKeyUp)
			globalThis.removeEventListener("blur", clearKeys)
			document.removeEventListener("visibilitychange", onVisibilityChange)
		}
	}, [map])

	return null
}
