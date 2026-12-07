// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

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
export const TREE_MIN_ZOOM = 13.5

/**
 * Midpoint zoom where canopy density switches from the overview ramp (18%..45%)
 * to the street ramp (45%..100%).
 */
const DENSITY_MID_ZOOM = 14.8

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
	const t = Math.min(Math.max((zoom - startZoom) / (endZoom - startZoom), 0), 1)

	return t * t * (3 - 2 * t)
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
 * Computes zoom-driven density, global fade-in opacity, and complementary low/high detail weights.
 *
 * - Below z13.5: hidden (ESA WorldCover landcover polygons render canopy cover).
 * - z13.5..14.3: tallest 18%..36% canopy emergents dissolve in via IGN screen-door dithering.
 * - z14.3..16: density ramps smoothly to 100% as understory trees materialize by importance rank.
 * - z15.6..16.4: low-detail crowns (~16 tris) cross-fade into multi-lobe high-detail crowns (~55 tris).
 */
export function treeRenderState(zoom: number): TreeRenderState {
	if (zoom < TREE_MIN_ZOOM) {
		return { visible: false, density: 0, globalOpacity: 0, lowWeight: 0, highWeight: 0 }
	}

	const globalOpacity = zoomFadeOpacity(zoom, TREE_MIN_ZOOM, 14.3)

	const density =
		zoom <= DENSITY_MID_ZOOM
			? 0.18 + 0.27 * zoomFadeOpacity(zoom, TREE_MIN_ZOOM, DENSITY_MID_ZOOM)
			: 0.45 + 0.55 * zoomFadeOpacity(zoom, DENSITY_MID_ZOOM, 16)

	const detail = computeDetailCrossfade(zoom, 15.6, 16.4)

	return {
		visible: true,
		density,
		globalOpacity,
		lowWeight: detail.low * globalOpacity,
		highWeight: detail.high * globalOpacity,
	}
}
