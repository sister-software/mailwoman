// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Hex-string color parsing helpers shared by MapLibre themes and WebGL2 scene layers.
 */

/**
 * Normalized `[r, g, b]` color triple with channels in `[0, 1]`.
 */
export type LinearRGB = readonly [number, number, number]

/**
 * Eight-bit `[r, g, b]` color triple with channels in `[0, 255]`.
 */
export type ByteRGB = readonly [number, number, number]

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
