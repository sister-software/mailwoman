// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared zoom-banded distance scale and proximity weights for viewport-biased autocomplete ranking.
 */

const ZOOM_WORLD_MAX = 4
const ZOOM_REGION_MAX = 8
const ZOOM_METRO_MAX = 12

const DEFAULT_SCALE_KM = 250
const WORLD_SCALE_KM = 2000
const REGION_SCALE_KM = 200
const METRO_SCALE_KM = 50
const STREET_SCALE_KM = 10

const DEFAULT_PROXIMITY_WEIGHT = 1.8
const WORLD_PROXIMITY_WEIGHT = 1
const REGION_PROXIMITY_WEIGHT = 1.8
const METRO_PROXIMITY_WEIGHT = 2.8
const STREET_PROXIMITY_WEIGHT = 3.5

/**
 * Returns the characteristic distance decay scale (km) for a map zoom level.
 */
export function viewportScaleKm(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return DEFAULT_SCALE_KM

	if (zoom <= ZOOM_WORLD_MAX) return WORLD_SCALE_KM

	if (zoom <= ZOOM_REGION_MAX) return REGION_SCALE_KM

	if (zoom <= ZOOM_METRO_MAX) return METRO_SCALE_KM

	return STREET_SCALE_KM
}

/**
 * Returns the additive proximity boost weight for a map zoom level.
 */
export function viewportProximityWeight(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return DEFAULT_PROXIMITY_WEIGHT

	if (zoom <= ZOOM_WORLD_MAX) return WORLD_PROXIMITY_WEIGHT

	if (zoom <= ZOOM_REGION_MAX) return REGION_PROXIMITY_WEIGHT

	if (zoom <= ZOOM_METRO_MAX) return METRO_PROXIMITY_WEIGHT

	return STREET_PROXIMITY_WEIGHT
}
