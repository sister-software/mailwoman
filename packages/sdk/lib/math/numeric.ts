// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Zero-domain numeric clamping and interpolation helpers.
 */

/**
 * Limits `value` to the closed interval `[min, max]`.
 */
export function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max)
}

/**
 * Limits `value` to the unit interval `[0, 1]`.
 */
export function clamp01(value: number): number {
	return clamp(value, 0, 1)
}

/**
 * Rounds `value` to the nearest integer and limits it to `[min, max]`.
 */
export function clampInt(value: number, min: number, max: number): number {
	return clamp(Math.round(value), min, max)
}

/**
 * Cubic Hermite smoothstep across `[edge0, edge1]`, clamped to `0` before `edge0` and `1` past `edge1`.
 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
	if (edge1 === edge0) return x >= edge1 ? 1 : 0
	const t = clamp01((x - edge0) / (edge1 - edge0))

	return t * t * (3 - 2 * t)
}
