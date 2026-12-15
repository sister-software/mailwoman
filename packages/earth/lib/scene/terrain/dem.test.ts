// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { clampTerrariumDEMToSeaLevel } from "#scene/terrain/dem"

function packTerrariumRGBA(pixels: Array<[r: number, g: number, b: number, a: number]>): Uint32Array {
	const bytes = new Uint8Array(pixels.length * 4)

	for (let index = 0; index < pixels.length; index += 1) {
		const [r, g, b, a] = pixels[index]!
		bytes[index * 4] = r
		bytes[index * 4 + 1] = g
		bytes[index * 4 + 2] = b
		bytes[index * 4 + 3] = a
	}

	return new Uint32Array(bytes.buffer)
}

describe("clampTerrariumDEMToSeaLevel", () => {
	test("clamps negative ocean bathymetry pixels to 0 m while preserving land elevations", () => {
		const dem = {
			data: packTerrariumRGBA([
				[110, 42, 99, 255], // -4565.6 m ocean floor
				[127, 255, 255, 255], // -0.004 m shallow coast
				[128, 0, 0, 255], // 0.0 m sea level
				[144, 73, 12, 255], // +4169.05 m Mauna Loa
			]),
			min: -4565.6,
			max: 4169.05,
		}

		expect(clampTerrariumDEMToSeaLevel(dem)).toBe(true)

		const bytes = new Uint8Array(dem.data.buffer)

		expect(Array.from(bytes.subarray(0, 4))).toEqual([128, 0, 0, 255])
		expect(Array.from(bytes.subarray(4, 8))).toEqual([128, 0, 0, 255])
		expect(Array.from(bytes.subarray(8, 12))).toEqual([128, 0, 0, 255])
		expect(Array.from(bytes.subarray(12, 16))).toEqual([144, 73, 12, 255])
		expect(dem.min).toBe(0)
		expect(dem.max).toBe(4169.05)

		// Second call is a no-op once every pixel and bound sits at or above sea level.
		expect(clampTerrariumDEMToSeaLevel(dem)).toBe(false)
	})

	test("clamps all-ocean tile extrema to zero", () => {
		const dem = {
			data: packTerrariumRGBA([
				[108, 0, 0, 255],
				[112, 10, 20, 255],
			]),
			min: -5120,
			max: -4086,
		}

		expect(clampTerrariumDEMToSeaLevel(dem)).toBe(true)
		expect(dem.min).toBe(0)
		expect(dem.max).toBe(0)
	})
})
