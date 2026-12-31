// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Continuous zoom- and pitch-driven exaggeration schedule for MapLibre 3D terrain.
 *
 * Smoothly ramps 3D mountain extrusion with camera pitch and zoom across z5–z13.4.
 * Relaxes completely to `0` before street-level WebGL2 layers appear at z13.5+.
 */

import { smoothstep } from "@mailwoman/core/math/numeric"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"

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
export const TERRAIN_MIN_ZOOM = 5.5

/**
 * Zoom at which regional 3D terrain reaches peak exaggeration after rising from globe view.
 */
const TERRAIN_FULL_ZOOM_START = 7

/**
 * Zoom at which zoom-scaled exaggeration settles to the mid-zoom mountain relief factor.
 */
const TERRAIN_MID_ZOOM_SETTLE = 10.5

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
 * Vertical exaggeration at regional overview zooms (`z7`) for clear mountain silhouettes.
 */
const TERRAIN_OVERVIEW_EXAGGERATION = 2.6

/**
 * Vertical exaggeration at mid-zoom regional views (`z10.5–z11`) for natural proportions.
 */
const TERRAIN_MID_ZOOM_EXAGGERATION = 1.2

/**
 * Lowest non-zero exaggeration kept active before disabling MapLibre 3D terrain.
 */
const MIN_ACTIVE_EXAGGERATION = 0.005

/**
 * Tile size in CSS pixels used by MapLibre's Mercator camera scale.
 */
const MAPLIBRE_TILE_SIZE_PX = 512

/**
 * Lowest zoom at which MapLibre's Mercator camera clamps center elevation to terrain.
 */
const MERCATOR_CLAMP_MIN_ZOOM = 7.5

const MIN_COS_PITCH = 0.05
const MIN_SEA_LEVEL_SCALE_FACTOR = 0.5

/**
 * Converts a terrain-clamped Mercator zoom to its sea-level equivalent zoom.
 *
 * MapLibre holds camera altitude invariant when releasing a drag over mountains,
 * rewriting `zoom` upward as `centerElevation` rises.
 * The sea-level equivalent stays constant across that release, avoiding exaggeration drops.
 */
export function seaLevelZoomForCamera(
	zoom: number,
	latitude: number,
	pitchDeg: number,
	centerElevationMeters: number,
	viewportHeightPx: number,
	verticalFOVDeg: number
): number {
	if (zoom < MERCATOR_CLAMP_MIN_ZOOM || centerElevationMeters <= 0 || viewportHeightPx <= 0 || verticalFOVDeg <= 0) {
		return zoom
	}

	const fovRad = (verticalFOVDeg * Math.PI) / 180
	const pitchRad = (pitchDeg * Math.PI) / 180
	const cameraToCenterDistance = (0.5 * viewportHeightPx) / Math.tan(fovRad * 0.5)
	const worldPixels = MAPLIBRE_TILE_SIZE_PX * 2 ** zoom
	const pixelsPerMeter = worldPixels / mercatorMetersPerWorldUnit(latitude)
	const cosPitch = Math.max(MIN_COS_PITCH, Math.cos(pitchRad))

	const factor = Math.max(
		MIN_SEA_LEVEL_SCALE_FACTOR,
		1 + (centerElevationMeters * pixelsPerMeter) / (cameraToCenterDistance * cosPitch)
	)

	return zoom - Math.log2(factor)
}

/**
 * Computes the continuous 3D terrain exaggeration factor for the current camera state.
 *
 * Raw `zoom` enforces the hard upper cutoff at `TERRAIN_MAX_ZOOM` so high-altitude cities
 * always flatten before sea-level street layers appear, while `seaLevelZoom` drives the
 * smooth curve so releasing a pan over mountains keeps exaggeration steady.
 */
export function terrainExaggerationForCamera(
	zoom: number,
	pitch: number,
	reliefVisible = true,
	seaLevelZoom = zoom
): number {
	if (!reliefVisible || pitch <= TERRAIN_MIN_PITCH_DEG) return 0

	if (zoom >= TERRAIN_MAX_ZOOM || seaLevelZoom <= TERRAIN_MIN_ZOOM) return 0

	const pitchFactor = smoothstep(TERRAIN_MIN_PITCH_DEG, TERRAIN_FULL_PITCH_DEG, pitch)
	const zoomRise = smoothstep(TERRAIN_MIN_ZOOM, TERRAIN_FULL_ZOOM_START, seaLevelZoom)
	const zoomFall = 1 - smoothstep(TERRAIN_RELAX_ZOOM_START, TERRAIN_MAX_ZOOM, seaLevelZoom)
	const zoomDrop = TERRAIN_OVERVIEW_EXAGGERATION - TERRAIN_MID_ZOOM_EXAGGERATION
	const settleProgress = smoothstep(TERRAIN_FULL_ZOOM_START, TERRAIN_MID_ZOOM_SETTLE, seaLevelZoom)
	const zoomScale = TERRAIN_OVERVIEW_EXAGGERATION - zoomDrop * settleProgress
	const exaggeration = zoomScale * pitchFactor * zoomRise * zoomFall

	return exaggeration < MIN_ACTIVE_EXAGGERATION ? 0 : exaggeration
}
