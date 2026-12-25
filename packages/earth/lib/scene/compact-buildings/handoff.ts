// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pitch-engagement and fallback-extrusion predicates for `<CompactBuildings>`.
 *
 * Flat initial views skip `MWB2` downloads and clamp stock `fill-extrusion` towers.
 * A pitched camera extrudes stock vector volumes while compact tiles load and fade textures in.
 */

import { COMPACT_MIN_ZOOM } from "./tiers.ts"

/**
 * Pitch angle in degrees at which `CompactBuildingsLayer` mounts and begins fetching `MWB2` tiles.
 */
export const COMPACT_BUILDINGS_ENGAGE_PITCH = 4

/**
 * Pitch angle above which stock `fill-extrusion` extrudes while compact tiles load.
 */
export const FALLBACK_EXTRUSION_PITCH = 8

/**
 * Camera state evaluated for compact building engagement and fallback extrusion.
 */
export interface CompactBuildingEngagementInput {
	readonly zoom: number
	readonly pitch: number
	readonly everEngaged: boolean
	readonly compactReady: boolean
}

/**
 * Reports whether `CompactBuildingsLayer` should be mounted and fetching `MWB2` tiles.
 */
export function shouldEngageCompactBuildings(
	input: Pick<CompactBuildingEngagementInput, "zoom" | "pitch" | "everEngaged">
): boolean {
	if (input.everEngaged) return true

	return input.zoom >= COMPACT_MIN_ZOOM && input.pitch >= COMPACT_BUILDINGS_ENGAGE_PITCH
}

/**
 * Reports whether stock MapLibre `fill-extrusion` building layers should stay un-clamped
 * to provide immediate 3D extrusion before compact `MWB2` tiles cover the viewport.
 */
export function shouldShowFallbackExtrusion(
	input: Pick<CompactBuildingEngagementInput, "zoom" | "pitch" | "compactReady">
): boolean {
	if (input.compactReady) return false

	return input.zoom >= COMPACT_MIN_ZOOM && input.pitch > FALLBACK_EXTRUSION_PITCH
}
