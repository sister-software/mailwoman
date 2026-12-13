// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Smooth continuous keyboard camera controller mounted inside `<MapCanvas>`.
 *
 * Drives a `requestAnimationFrame` velocity loop from held arrow and zoom keys.
 */

import { clamp } from "@mailwoman/core/math/numeric"
import { useEffect } from "react"
import type { ReactNode } from "react"
import { useMap } from "react-map-gl/maplibre"

import {
	createKeyboardPanVelocity,
	isNavigationKey,
	KEYBOARD_EASE_DURATION_MS,
	type KeyboardTargetLike,
	shouldIgnoreKeyboardTarget,
	stepKeyboardPanVelocity,
} from "#map/canvas/keyboard-pan"

const KEYBOARD_EASE_ID = "keyboardSmoothPan"
const EASE_SECONDS = KEYBOARD_EASE_DURATION_MS / 1000
const LINEAR_EASING = (t: number): number => t

/**
 * Mounts continuous Apple Maps-style arrow-key pan, orbit, tilt, and zoom controls on `<Map>`.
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
			const dt = lastTime > 0 ? (now - lastTime) / 1000 : 1 / 60
			lastTime = now

			const active = stepKeyboardPanVelocity(velocity, heldKeys, shiftHeld, dt)

			if (!active && !heldKeys.size) {
				lastTime = 0

				return
			}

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

			if (!isNavigationKey(event.key)) return

			const target = (event.target ?? document.activeElement) as KeyboardTargetLike | null

			if (shouldIgnoreKeyboardTarget(event, target)) return

			event.preventDefault()

			if (!heldKeys.has(event.key)) {
				heldKeys.add(event.key)
				ensureLoop()
			}
		}

		const onKeyUp = (event: KeyboardEvent) => {
			shiftHeld = event.shiftKey
			heldKeys.delete(event.key)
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
