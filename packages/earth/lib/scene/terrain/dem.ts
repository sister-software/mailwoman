// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Clamps MapLibre Terrarium DEM elevation buffers to sea level (`>= 0 m`).
 *
 * AWS Terrarium tiles encode negative ocean bathymetry down to `-10,994 m`.
 * MapLibre's globe shader pulls negative ocean pixels inward inside the atmosphere ring.
 *
 * This helper clamps only the terrain source so hillshade and bathymetry stay intact.
 */

const TERRARIUM_SEA_LEVEL_RED = 128

/**
 * Minimal structural view of MapLibre's internal `DEMData` tile buffer.
 */
export interface TerrariumDEMLike {
	data: Uint32Array
	min: number
	max: number
}

/**
 * Clamps every sub-sea-level pixel in a Terrarium `DEMData` buffer to `0 m` (`RGB 128, 0, 0`).
 *
 * Returns `true` when at least one pixel or cached extrema value was modified.
 */
export function clampTerrariumDEMToSeaLevel(dem: TerrariumDEMLike): boolean {
	const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)
	let changed = false

	for (let offset = 0; offset < bytes.length; offset += 4) {
		if (bytes[offset]! < TERRARIUM_SEA_LEVEL_RED) {
			bytes[offset] = TERRARIUM_SEA_LEVEL_RED
			bytes[offset + 1] = 0
			bytes[offset + 2] = 0
			changed = true
		}
	}

	if (dem.min < 0) {
		dem.min = 0
		changed = true
	}

	if (dem.max < 0) {
		dem.max = 0
		changed = true
	}

	return changed
}
