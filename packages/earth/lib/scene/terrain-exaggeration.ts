// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Continuous zoom- and pitch-driven exaggeration schedule for MapLibre 3D terrain.
 *
 * Smoothly ramps 3D mountain extrusion with camera pitch and zoom across z5–z13.4.
 * Relaxes completely to `0` before street-level WebGL2 layers appear at z13.5+.
 */

import { smoothstep } from "@mailwoman/core/math/numeric"

/**
 * Minimum camera pitch in degrees before 3D terrain extrusion engages.
 *
 * Top-down 2D views rely on multidirectional hillshade without incurring terrain
 * render-to-texture draping overhead.
 */
export const TERRAIN_MIN_PITCH_DEG = 2

/**
 * Camera pitch in degrees at which 3D terrain reaches full zoom-envelope exaggeration.
 */
const TERRAIN_FULL_PITCH_DEG = 18

/**
 * Lowest zoom at which regional 3D terrain extrudes above the globe surface.
 */
export const TERRAIN_MIN_ZOOM = 5

/**
 * Zoom at which regional 3D terrain reaches peak exaggeration after rising from globe view.
 */
const TERRAIN_FULL_ZOOM_START = 7

/**
 * Zoom at which 3D terrain begins smoothly relaxing toward flat street-level geometry.
 */
const TERRAIN_RELAX_ZOOM_START = 11

/**
 * Highest zoom before 3D terrain flattens completely to `0` so street-level custom
 * WebGL2 layers (`CompactBuildings`, `InstancedTrees`, `Crosswalks`, `LaneDividers`)
 * stay anchored at sea-level ground without floating or sinking.
 */
export const TERRAIN_MAX_ZOOM = 13.4

/**
 * Peak vertical exaggeration applied in the regional mountain zoom band.
 */
const TERRAIN_PEAK_EXAGGERATION = 1.05

/**
 * Lowest non-zero exaggeration kept active before disabling MapLibre 3D terrain.
 */
const MIN_ACTIVE_EXAGGERATION = 0.005

/**
 * Computes the continuous 3D terrain exaggeration factor for the current camera state.
 */
export function terrainExaggerationForCamera(zoom: number, pitch: number, reliefVisible = true): number {
	if (!reliefVisible || pitch <= TERRAIN_MIN_PITCH_DEG) return 0

	if (zoom <= TERRAIN_MIN_ZOOM || zoom >= TERRAIN_MAX_ZOOM) return 0

	const pitchFactor = smoothstep(TERRAIN_MIN_PITCH_DEG, TERRAIN_FULL_PITCH_DEG, pitch)
	const zoomRise = smoothstep(TERRAIN_MIN_ZOOM, TERRAIN_FULL_ZOOM_START, zoom)
	const zoomFall = 1 - smoothstep(TERRAIN_RELAX_ZOOM_START, TERRAIN_MAX_ZOOM, zoom)
	const exaggeration = TERRAIN_PEAK_EXAGGERATION * pitchFactor * zoomRise * zoomFall

	return exaggeration < MIN_ACTIVE_EXAGGERATION ? 0 : exaggeration
}
