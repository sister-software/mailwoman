// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dynamic zoom-dependent pitch ceiling and geometric horizon helpers for high-pitch street views.
 *
 * Keeps globe and regional 3D terrain capped at 60° while unlocking up to 80° at street zooms.
 */

import { clamp, smoothstep } from "@mailwoman/core/math/numeric"

/**
 * Standard maximum camera pitch in degrees for globe and regional 3D terrain views.
 */
export const BASE_MAX_PITCH_DEGREES = 60

/**
 * Expanded maximum camera pitch in degrees unlocked at street zoom (`z >= 16`).
 */
export const STREET_MAX_PITCH_DEGREES = 80

const PITCH_RAMP_START_ZOOM = 14
const PITCH_RAMP_END_ZOOM = 16
const DEG_TO_RAD = Math.PI / 180

/**
 * Computes the allowed maximum camera pitch in degrees for the active map zoom.
 *
 * Returns `60°` at `z <= 14`, ramps smoothly across `z14..16`, and reaches `80°` at `z >= 16`.
 */
export function maxPitchForZoom(zoom: number): number {
	if (zoom <= PITCH_RAMP_START_ZOOM) return BASE_MAX_PITCH_DEGREES

	if (zoom >= PITCH_RAMP_END_ZOOM) return STREET_MAX_PITCH_DEGREES

	const t = (zoom - PITCH_RAMP_START_ZOOM) / (PITCH_RAMP_END_ZOOM - PITCH_RAMP_START_ZOOM)

	return BASE_MAX_PITCH_DEGREES + (STREET_MAX_PITCH_DEGREES - BASE_MAX_PITCH_DEGREES) * t
}

/**
 * Returns the screen-space NDC Y coordinate (`-1` bottom, `+1` top) of MapLibre's flat ground
 * horizon for a camera pitched `pitchDegrees` from nadir with vertical field of view `fovRadians`.
 */
export function horizonNdcYForCamera(pitchDegrees: number, fovRadians: number): number {
	const clampedPitch = clamp(pitchDegrees, 0, 89.5)
	const halfFov = Math.max(fovRadians * 0.5, 1e-4)

	return Math.tan((90 - clampedPitch) * DEG_TO_RAD) / Math.tan(halfFov)
}

/**
 * Returns the gentle street-horizon tree cull and fade distance in meters at deep camera pitches,
 * or `0` at normal pitches (`pitch <= 60°`) where mid-zoom tree culling rules apply instead.
 */
export function highPitchTreeHorizonMeters(pitchDegrees: number): number {
	if (pitchDegrees <= BASE_MAX_PITCH_DEGREES) return 0

	const weight = smoothstep(BASE_MAX_PITCH_DEGREES, 78, pitchDegrees)

	return 2800 + (1200 - 2800) * weight
}
