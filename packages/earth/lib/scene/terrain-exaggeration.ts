// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure zoom- and pitch-driven exaggeration schedule for MapLibre 3D terrain.
 *
 * Activates 3D mountain extrusion when tilted in the regional mountain zoom band.
 * Relaxes to `0` before street-level buildings, trees, and markings emerge at z13.5+.
 */

/**
 * Minimum camera pitch in degrees before 3D terrain extrusion engages.
 *
 * Top-down 2D views rely on multidirectional hillshade without incurring terrain
 * render-to-texture draping overhead.
 */
export const TERRAIN_MIN_PITCH_DEG = 3

/**
 * Lowest zoom at which regional 3D terrain extrudes above the globe surface.
 */
export const TERRAIN_MIN_ZOOM = 5

/**
 * Highest zoom before 3D terrain flattens completely to `0` so street-level custom
 * WebGL2 layers (`CompactBuildings`, `InstancedTrees`, `Crosswalks`, `LaneDividers`)
 * stay anchored at sea-level ground without floating or sinking.
 */
export const TERRAIN_MAX_ZOOM = 13.4

/**
 * Quantized `(maxZoom, exaggeration)` bands so `map.setTerrain` runs only across coarse
 * zoom steps instead of reallocating MapLibre's terrain RTT framebuffer on every frame.
 */
const TERRAIN_ZOOM_BANDS: ReadonlyArray<readonly [maxZoom: number, exaggeration: number]> = [
	[6, 0.9],
	[11.2, 1.4],
	[12.2, 1],
	[12.9, 0.55],
	[TERRAIN_MAX_ZOOM, 0.25],
]

/**
 * Computes the quantized 3D terrain exaggeration factor for the current camera state.
 */
export function terrainExaggerationForCamera(zoom: number, pitch: number, reliefVisible = true): number {
	if (!reliefVisible || pitch < TERRAIN_MIN_PITCH_DEG) return 0

	if (zoom < TERRAIN_MIN_ZOOM || zoom >= TERRAIN_MAX_ZOOM) return 0

	for (const [maxZoom, exaggeration] of TERRAIN_ZOOM_BANDS) {
		if (zoom < maxZoom) return exaggeration
	}

	return 0
}
