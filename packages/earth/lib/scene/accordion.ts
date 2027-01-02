// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared continuous pitch-accordion elevation curve for WebGL2 shaders and samplers.
 *
 * Uses `1.8 * z / (z + 1.8) + log2(1.0 + z * 0.12) * 0.72` so low curbs clear shadows.
 * Keeps `z = 0` continuous while supertalls stay below street-tree canopies at flat pitch.
 */

/**
 * Rational ramp knee height in meters giving unit initial slope at ground level.
 */
export const ACCORDION_RAMP_M = 1.8

/**
 * Logarithmic compression scale applied to building and landmark heights above ground.
 */
export const ACCORDION_LOG_SCALE = 0.12

/**
 * Weight applied to the logarithmic height term at flat (`0°`) pitch.
 */
export const ACCORDION_LOG_WEIGHT = 0.72

/**
 * Unsigned building ground clamp threshold in meters.
 */
export const ACCORDION_GROUND_EPSILON_M = 0.001

/**
 * Flat-pitch (`pitch = 0°`) accordion height in meters for positive `zMeters`.
 */
export function accordionFlatHeightM(zMeters: number): number {
	return (
		(ACCORDION_RAMP_M * zMeters) / (zMeters + ACCORDION_RAMP_M) +
		Math.log2(1 + zMeters * ACCORDION_LOG_SCALE) * ACCORDION_LOG_WEIGHT
	)
}

/**
 * Continuous pitch-accordion elevation for unsigned building geometry (`z <= 0.001` clamps to `0`).
 */
export function accordionBuildingHeightM(zMeters: number, pitchExpand: number, heightScale = 1): number {
	if (zMeters <= ACCORDION_GROUND_EPSILON_M) return 0

	const t = Math.max(0, Math.min(1, pitchExpand))
	const flatAlt = accordionFlatHeightM(zMeters)

	return (flatAlt + (zMeters - flatAlt) * t) * heightScale
}

/**
 * Continuous pitch-accordion elevation for signed-Z meshes (`z <= 0` preserves buried foundation skirts).
 */
export function accordionSignedHeightM(zMeters: number, pitchExpand: number, heightScale = 1): number {
	if (zMeters <= 0) return zMeters

	const t = Math.max(0, Math.min(1, pitchExpand))
	const flatAlt = accordionFlatHeightM(zMeters)

	return (flatAlt + (zMeters - flatAlt) * t) * heightScale
}

/**
 * Shared GLSL helper computing flat-pitch accordion height for positive `z`.
 */
export const ACCORDION_FLAT_GLSL = `float accordionFlatHeightM(float z) {
	return (${ACCORDION_RAMP_M.toFixed(1)} * z) / (z + ${ACCORDION_RAMP_M.toFixed(1)}) + log2(1.0 + z * ${ACCORDION_LOG_SCALE}) * ${ACCORDION_LOG_WEIGHT};
}`
