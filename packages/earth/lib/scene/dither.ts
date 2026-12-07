// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Screen-door (dithered) transparency helpers for opaque depth-writing WebGL2 passes.
 *
 *   Each fragment compares its target opacity against Jimenez's Interleaved
 *   Gradient Noise (IGN) keyed to `gl_FragCoord.xy`.
 *   Rejected fragments execute `discard` while surviving pixels stay opaque with exact depth writes.
 *
 *   Call `screenDoorDiscard` or `screenDoorCrossfade` only after all `fwidth`, `dFdx`, and `dFdy`
 *   calls in a fragment shader so discarded neighbors cannot corrupt screen-space derivatives.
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
 * GLSL ES 3.00 snippet defining `interleavedGradientNoise`, `screenDoorDiscard`,
 * and complementary two-detail `screenDoorCrossfade`.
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
export function computeDetailCrossfade(
	zoom: number,
	startZoom: number,
	endZoom: number
): { readonly low: number; readonly high: number } {
	const high = zoomFadeOpacity(zoom, startZoom, endZoom)

	return { low: 1 - high, high }
}
