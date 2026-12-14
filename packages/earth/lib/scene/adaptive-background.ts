// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Chooses the unloaded-tile map background color from viewport zoom and rendered land/water
 *   coverage so rapid panning over cities reveals warm land cream while open ocean stays blue.
 */

import { OceanPalette } from "@mailwoman/cartographer/base/ocean"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"

/**
 * Minimum zoom at which the adaptive background replaces the fixed globe ocean fill.
 */
export const ADAPTIVE_BACKGROUND_MIN_ZOOM = 7

/**
 * Zoom below which ocean-dominant viewports use deep abyssal blue instead of coastal shelf blue.
 */
const DEEP_OCEAN_MAX_ZOOM = 10

/**
 * Sample counts gathered across a viewport grid of rendered basemap fill features.
 */
export interface ViewportSurfaceSample {
	readonly zoom: number
	readonly landHits: number
	readonly oceanHits: number
	readonly inlandWaterHits: number
}

/**
 * Selects the background fill hex color matching the dominant visible surface in the viewport.
 */
export function chooseAdaptiveBackgroundColor(sample: ViewportSurfaceSample): string {
	if (sample.zoom < ADAPTIVE_BACKGROUND_MIN_ZOOM) {
		return OceanPalette.abyss
	}

	const waterHits = sample.oceanHits + sample.inlandWaterHits

	// Before the first street-level tiles finish loading, default to warm land cream rather than ocean blue.
	if (sample.landHits === 0 && waterHits === 0) {
		return GuideMapPalette.ground
	}

	if (sample.landHits >= waterHits) {
		return GuideMapPalette.ground
	}

	if (sample.oceanHits > sample.inlandWaterHits && sample.zoom < DEEP_OCEAN_MAX_ZOOM) {
		return OceanPalette.abyss
	}

	return GuideMapPalette.water
}
