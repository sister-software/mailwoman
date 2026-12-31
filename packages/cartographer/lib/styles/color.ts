// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Hex-string parsing and perceptual OKLab color remapping for themes and WebGL2 scene layers.
 */

import { clamp } from "@mailwoman/core/math/numeric"

/**
 * Normalized `[r, g, b]` color triple with channels in `[0, 1]`.
 */
export type LinearRGB = readonly [number, number, number]

/**
 * Eight-bit `[r, g, b]` color triple with channels in `[0, 255]`.
 */
export type ByteRGB = readonly [number, number, number]

/**
 * Perceptual OKLab triple `[L, a, b]` where `L` spans `[0, 1]`.
 */
export type OKLab = readonly [L: number, a: number, b: number]

/**
 * Parameters controlling high-key cartographic tonal compression in OKLab.
 */
export interface HighKeyToneOptions {
	/**
	 * Floor perceptual lightness `L` in `[0, 1]` for the darkest input materials.
	 */
	readonly minL: number
	/**
	 * Upper perceptual lightness `L` in `[0, 1]` for the brightest input materials.
	 */
	readonly maxL: number
	/**
	 * Multiplier applied to input OKLab chroma to soften overly saturated materials.
	 */
	readonly chromaScale: number
	/**
	 * Maximum output OKLab chroma allowed after scaling.
	 */
	readonly maxChroma: number
	/**
	 * Lightness curve exponent (`< 1` lifts shadows faster; `> 1` preserves more highlight separation).
	 */
	readonly gamma?: number
	/**
	 * Cool blue-slate OKLab shift added to dark low-chroma neutrals (such as charcoal slate or dark glass).
	 */
	readonly coolNeutralShift?: number
	/**
	 * Warm cream OKLab shift added to light low-chroma neutrals (such as pale concrete or grey stone walls).
	 */
	readonly warmNeutralShift?: number
}

const SRGB_LINEAR_THRESHOLD = 0.04045
const LINEAR_SRGB_THRESHOLD = 0.0031308
const GAMUT_CLAMP_ITERATIONS = 10
const NEUTRAL_CHROMA_CEILING = 0.035
const NEUTRAL_LIGHTNESS_CEILING = 0.82
const WARM_NEUTRAL_LIGHTNESS_FLOOR = 0.35
const WARM_NEUTRAL_LIGHTNESS_SPAN = 0.55
const MIN_CHROMA_EPSILON = 1e-5

/**
 * Parses a six-digit `#rrggbb` hex color string into normalized `[0, 1]` RGB channels.
 */
export function hexToLinearRGB(hex: string): LinearRGB {
	const n = Number.parseInt(hex.slice(1), 16)

	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/**
 * Parses a six-digit `#rrggbb` hex color string into eight-bit `[0, 255]` RGB channels.
 */
export function hexToByteRGB(hex: string): ByteRGB {
	const n = Number.parseInt(hex.slice(1), 16)

	return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function srgbToLinear(channel: number): number {
	return channel <= SRGB_LINEAR_THRESHOLD ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function linearToSRGB(channel: number): number {
	const c = clamp(channel, 0, 1)

	return c <= LINEAR_SRGB_THRESHOLD ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
}

function oklabToLinearRGB(L: number, a: number, b: number): [number, number, number] {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3

	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	]
}

function inSRGBGamut(r: number, g: number, b: number): boolean {
	return r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1
}

/**
 * Converts an eight-bit sRGB color triple to perceptual OKLab `[L, a, b]`.
 */
export function byteRGBToOKLab([rByte, gByte, bByte]: ByteRGB): OKLab {
	const r = srgbToLinear(clamp(rByte / 255, 0, 1))
	const g = srgbToLinear(clamp(gByte / 255, 0, 1))
	const b = srgbToLinear(clamp(bByte / 255, 0, 1))

	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}

/**
 * Converts perceptual OKLab `[L, a, b]` to eight-bit sRGB, reducing chroma to stay in gamut.
 */
export function oklabToByteRGB([rawL, rawA, rawB]: OKLab): ByteRGB {
	const L = clamp(rawL, 0, 1)
	let [r, g, b] = oklabToLinearRGB(L, rawA, rawB)

	if (!inSRGBGamut(r, g, b)) {
		let low = 0
		let high = 1

		for (let step = 0; step < GAMUT_CLAMP_ITERATIONS; step++) {
			const mid = (low + high) * 0.5
			const [mr, mg, mb] = oklabToLinearRGB(L, rawA * mid, rawB * mid)

			if (inSRGBGamut(mr, mg, mb)) {
				low = mid
			} else {
				high = mid
			}
		}

		;[r, g, b] = oklabToLinearRGB(L, rawA * low, rawB * low)
	}

	return [Math.round(linearToSRGB(r) * 255), Math.round(linearToSRGB(g) * 255), Math.round(linearToSRGB(b) * 255)]
}

/**
 * Compresses an sRGB color into a high-key cartographic OKLab lightness and chroma envelope
 * while preserving material hue and optionally tinting dark neutral greys toward cool slate.
 */
export function remapHighKeyByteRGB(rgb: ByteRGB, options: HighKeyToneOptions): ByteRGB {
	const [L, a, b] = byteRGBToOKLab(rgb)
	const gamma = options.gamma ?? 1
	const liftedL = options.minL + (options.maxL - options.minL) * clamp(L, 0, 1) ** gamma
	const chroma = Math.hypot(a, b)
	const targetChroma = Math.min(options.maxChroma, chroma * options.chromaScale)
	const scale = chroma > MIN_CHROMA_EPSILON ? targetChroma / chroma : 0

	let outA = a * scale
	let outB = b * scale

	if (options.coolNeutralShift && options.coolNeutralShift > 0) {
		const neutrality = clamp(1 - chroma / NEUTRAL_CHROMA_CEILING, 0, 1)
		const darkness = clamp(1 - L / NEUTRAL_LIGHTNESS_CEILING, 0, 1)
		const shift = options.coolNeutralShift * neutrality * darkness
		outA -= shift * 0.16
		outB -= shift
	}

	if (options.warmNeutralShift && options.warmNeutralShift > 0) {
		const neutrality = clamp(1 - chroma / NEUTRAL_CHROMA_CEILING, 0, 1)
		const brightness = clamp((L - WARM_NEUTRAL_LIGHTNESS_FLOOR) / WARM_NEUTRAL_LIGHTNESS_SPAN, 0, 1)
		const shift = options.warmNeutralShift * neutrality * brightness
		outA += shift * 0.28
		outB += shift
	}

	return oklabToByteRGB([liftedL, outA, outB])
}
