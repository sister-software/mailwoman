// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { smoothstep } from "@mailwoman/core/math/numeric"

/**
 *   Screen-door (dithered) transparency helpers for opaque depth-writing WebGL2 passes.
 *
 *   Each fragment compares its target opacity against Jimenez's Interleaved
 *   Gradient Noise (IGN) keyed to `gl_FragCoord.xy`.
 *   Rejected fragments execute `discard` while surviving pixels stay opaque with exact depth writes.
 *
 *   Invoke the GLSL screen-door discard or cross-fade helper only after every screen-space
 *   derivative call (`fwidth`, `dFdx`, `dFdy`) so discarded neighbors cannot corrupt 2x2 quads.
 */

/**
 * Opacity below which a dithered pass discards every fragment and can skip draw submission.
 */
export const MIN_DRAW_OPACITY = 0.001

/**
 * Opacity at or above which a dithered pass keeps every fragment and is treated as fully opaque.
 */
export const FULL_OPACITY_THRESHOLD = 0.999

/**
 * Lowest map zoom at which emergent 3D trees begin dissolving in over the 2D landcover canopy.
 */
export const TREE_MIN_ZOOM = 15

/**
 * Zoom at which instanced trees finish fading to full screen-door opacity.
 */
const TREE_FADE_END_ZOOM = 15.8

/**
 * Midpoint zoom where canopy density transitions from sparse emergence (18%..65%)
 * to the street ramp (65%..100%).
 */
const DENSITY_MID_ZOOM = 15.6

/**
 * Zoom at which instanced trees reach 100% density.
 */
const DENSITY_FULL_ZOOM = 16.2

/**
 * GLSL ES 3.00 snippet defining Interleaved Gradient Noise screen-door discard
 * and complementary two-detail cross-fade functions.
 */
export const IGN_DITHER_GLSL = `
float interleavedGradientNoise(vec2 coord) {
	vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
	return fract(magic.z * fract(dot(coord, magic.xy)));
}

void screenDoorDiscard(float opacity) {
	if (opacity >= 0.999) return;
	if (opacity <= 0.001) discard;
	if (interleavedGradientNoise(gl_FragCoord.xy) >= opacity) discard;
}

void screenDoorCrossfade(float opacity, bool invert) {
	if (opacity >= 0.999) return;
	if (opacity <= 0.001) discard;
	float threshold = interleavedGradientNoise(gl_FragCoord.xy);
	if (invert ? (threshold < 1.0 - opacity) : (threshold >= opacity)) discard;
}
`

/**
 * Smoothstep opacity ramp from `0` at or below `startZoom` to `1` at or above `endZoom`.
 */
export function zoomFadeOpacity(zoom: number, startZoom: number, endZoom: number): number {
	if (endZoom <= startZoom) return zoom >= endZoom ? 1 : 0

	return smoothstep(startZoom, endZoom, zoom)
}

/**
 * Complementary opacity weights for a two-detail screen-door cross-fade over `[startZoom, endZoom]`.
 *
 * `low + high` always equals `1`.
 * The low-detail pass uses `invert = false` and the high-detail pass uses `invert = true`,
 * partitioning screen pixels with zero overlap and zero gaps.
 */
function computeDetailCrossfade(
	zoom: number,
	startZoom: number,
	endZoom: number
): { readonly low: number; readonly high: number } {
	const high = zoomFadeOpacity(zoom, startZoom, endZoom)

	return { low: 1 - high, high }
}

/**
 * Per-zoom rendering parameters controlling canopy density thinning, zoom emergence,
 * and complementary low-to-high detail cross-fades for instanced trees.
 */
interface TreeRenderState {
	readonly visible: boolean
	readonly density: number
	readonly globalOpacity: number
	readonly lowWeight: number
	readonly highWeight: number
}

/**
 * Computes zoom-driven density, fade-in opacity, and complementary low/high detail weights.
 *
 * - Below z15: hidden (ESA WorldCover landcover polygons render canopy cover).
 * - z15..15.8: global screen-door opacity fades smoothly from 0 to 1 while density rises from 18%.
 * - z15.6..16.2: density ramps smoothly to 100% as understory trees materialize by rank.
 * - z16..16.8: low-detail crowns (~16 tris) cross-fade into high-detail crowns (~55 tris).
 */
export function treeRenderState(
	zoom: number,
	overrides?: {
		readonly fadeIn?: readonly [number, number]
		readonly densityMid?: number
		readonly densityFull?: number
	}
): TreeRenderState {
	const minZoom = overrides?.fadeIn ? overrides.fadeIn[0] : TREE_MIN_ZOOM
	const fadeEndZoom = overrides?.fadeIn ? overrides.fadeIn[1] : TREE_FADE_END_ZOOM
	const densityMid = overrides?.densityMid ?? DENSITY_MID_ZOOM
	const densityFull = overrides?.densityFull ?? DENSITY_FULL_ZOOM

	if (zoom < minZoom) {
		return { visible: false, density: 0, globalOpacity: 0, lowWeight: 0, highWeight: 0 }
	}

	const globalOpacity = zoomFadeOpacity(zoom, minZoom, fadeEndZoom)

	const density =
		zoom <= densityMid
			? 0.18 + 0.47 * zoomFadeOpacity(zoom, minZoom, densityMid)
			: 0.65 + 0.35 * zoomFadeOpacity(zoom, densityMid, densityFull)

	const detail = computeDetailCrossfade(zoom, 16, 16.8)

	return {
		visible: true,
		density,
		globalOpacity,
		lowWeight: detail.low * globalOpacity,
		highWeight: detail.high * globalOpacity,
	}
}
