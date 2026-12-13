// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { byteRGBToOKLab, hexToByteRGB, hexToLinearRGB, oklabToByteRGB, remapHighKeyByteRGB } from "#styles/color"

describe("hex color parsing and OKLab high-key tonal remapping", () => {
	test("parses #rrggbb strings into normalized [0, 1] and byte [0, 255] triples", () => {
		expect(hexToByteRGB("#f2551d")).toEqual([242, 85, 29])
		expect(hexToLinearRGB("#ff8000")).toEqual([1, 128 / 255, 0])
	})

	test("round-trips sRGB colors through OKLab within one 8-bit channel step", () => {
		for (const hex of ["#222223", "#89594b", "#d3a595", "#8fdaf7", "#bfdf94", "#efede7"]) {
			const rgb = hexToByteRGB(hex)
			const roundTripped = oklabToByteRGB(byteRGBToOKLab(rgb))

			expect(Math.abs(roundTripped[0] - rgb[0])).toBeLessThanOrEqual(1)
			expect(Math.abs(roundTripped[1] - rgb[1])).toBeLessThanOrEqual(1)
			expect(Math.abs(roundTripped[2] - rgb[2])).toBeLessThanOrEqual(1)
		}
	})

	test("lifts dark slate and brick materials into a high-key envelope while preserving cool/warm identity", () => {
		const slate = remapHighKeyByteRGB([54, 54, 55], {
			minL: 0.66,
			maxL: 0.84,
			chromaScale: 0.62,
			maxChroma: 0.078,
			gamma: 0.95,
			coolNeutralShift: 0.026,
		})

		const [slateL, , slateB] = byteRGBToOKLab(slate)
		expect(slateL).toBeGreaterThanOrEqual(0.68)
		expect(slateL).toBeLessThanOrEqual(0.76)
		// Cool blue-slate shift moves OKLab b negative (blueward).
		expect(slateB).toBeLessThan(-0.008)

		const brick = remapHighKeyByteRGB([151, 98, 83], {
			minL: 0.72,
			maxL: 0.92,
			chromaScale: 0.65,
			maxChroma: 0.075,
			gamma: 1,
		})

		const [brickL, brickA] = byteRGBToOKLab(brick)
		expect(brickL).toBeGreaterThanOrEqual(0.78)
		expect(brickL).toBeLessThanOrEqual(0.86)
		// Warm red brick retains positive OKLab a.
		expect(brickA).toBeGreaterThan(0.02)

		const warmStone = remapHighKeyByteRGB([160, 160, 160], {
			minL: 0.6,
			maxL: 0.92,
			chromaScale: 1.32,
			maxChroma: 0.135,
			warmNeutralShift: 0.022,
		})

		const warmStoneLab = byteRGBToOKLab(warmStone)
		// Warm neutral shift moves pale neutral stone positive along OKLab b (creamward).
		expect(warmStoneLab[2]).toBeGreaterThan(0.01)
	})
})
