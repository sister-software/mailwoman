// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pitch-engagement predicate for `<CompactBuildings>`.
 *
 * Flat initial views skip `MWB2` downloads and keep stock `fill-extrusion` layers clamped.
 * Compact tiles stream and dither in once pitch reaches {@link COMPACT_BUILDINGS_ENGAGE_PITCH}.
 */

import { COMPACT_MIN_ZOOM } from "./tiers.ts"

/**
 * Pitch angle in degrees at which `CompactBuildingsLayer` mounts and begins fetching `MWB2` tiles.
 */
export const COMPACT_BUILDINGS_ENGAGE_PITCH = 4

/**
 * Camera state evaluated for compact building engagement.
 */
export interface CompactBuildingEngagementInput {
	readonly zoom: number
	readonly pitch: number
	readonly everEngaged: boolean
}

/**
 * Reports whether `CompactBuildingsLayer` should be mounted and fetching `MWB2` tiles.
 */
export function shouldEngageCompactBuildings(input: CompactBuildingEngagementInput): boolean {
	if (input.everEngaged) return true

	return input.zoom >= COMPACT_MIN_ZOOM && input.pitch >= COMPACT_BUILDINGS_ENGAGE_PITCH
}
