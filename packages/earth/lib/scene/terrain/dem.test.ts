// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { clampTerrariumDEMToSeaLevel, despikeTerrariumDEM } from "#scene/terrain/dem"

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

function packElevationMeters(meters: number): [number, number, number, number] {
	const shifted = Math.max(0, Math.min(65_535.996, meters + 32_768))
	const r = Math.floor(shifted / 256)
	const rem = shifted - r * 256
	const g = Math.floor(rem)
	const b = Math.min(255, Math.round((rem - g) * 256))

	return [r, g, b, 255]
}

function buildSyntheticDEM(dim: number, elevationAt: (x: number, y: number) => number) {
	const pad = 2
	const stride = dim + pad * 2
	const pixels: Array<[number, number, number, number]> = []
	let min = Number.POSITIVE_INFINITY
	let max = Number.NEGATIVE_INFINITY

	for (let sy = 0; sy < stride; sy += 1) {
		const y = Math.max(0, Math.min(dim - 1, sy - pad))

		for (let sx = 0; sx < stride; sx += 1) {
			const x = Math.max(0, Math.min(dim - 1, sx - pad))
			const ele = elevationAt(x, y)

			if (sy >= pad && sy < pad + dim && sx >= pad && sx < pad + dim) {
				if (ele < min) {
					min = ele
				}

				if (ele > max) {
					max = ele
				}
			}

			pixels.push(packElevationMeters(ele))
		}
	}

	return {
		data: packTerrariumRGBA(pixels),
		dim,
		stride,
		min,
		max,
	}
}

function readElevationMeters(dem: { data: Uint32Array; stride: number }, x: number, y: number, pad = 2): number {
	const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)
	const offset = ((y + pad) * dem.stride + (x + pad)) * 4

	return bytes[offset]! * 256 + bytes[offset + 1]! + bytes[offset + 2]! / 256 - 32_768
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

describe("despikeTerrariumDEM", () => {
	test("replaces an isolated ringing spike cluster and adjacent sinkhole with surrounding lake elevation", () => {
		const dem = buildSyntheticDEM(256, (x, y) => {
			if (y === 10 && x >= 78 && x <= 80) return 3087

			if (y === 11 && x === 76) return -90

			return 760
		})

		// Coldwater Lake tile z10/y363 (lat ~46.3 deg, ~106 m/px)
		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(true)

		for (let x = 78; x <= 80; x += 1) {
			expect(readElevationMeters(dem, x, 10)).toBeCloseTo(760, 0)
		}

		expect(readElevationMeters(dem, 76, 11)).toBeCloseTo(760, 0)
		expect(dem.min).toBeCloseTo(760, 0)
		expect(dem.max).toBeCloseTo(760, 0)
		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(false)
	})

	test("preserves steep natural mountain ridges whose perimeter supports the summit", () => {
		// 35-degree pyramid peak at z10/y363 (~106 m/px -> ~74 m rise per pixel)
		const dem = buildSyntheticDEM(256, (x, y) => {
			const dist = Math.hypot(x - 128, y - 128)

			return Math.max(1000, 2200 - dist * 74)
		})

		const peakBefore = readElevationMeters(dem, 128, 128)

		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(false)
		expect(readElevationMeters(dem, 128, 128)).toBeCloseTo(peakBefore, 2)
	})

	test("preserves backfilled neighbor borders when healing an interior spike", () => {
		const dem = buildSyntheticDEM(256, (x, y) => (x === 10 && y === 10 ? 3000 : 760))
		const bytes = new Uint8Array(dem.data.buffer, dem.data.byteOffset, dem.data.byteLength)

		// Simulate a neighbor-backfilled elevation (900 m) along the left border column (sx = 0..1).
		const [r, g, b, a] = packElevationMeters(900)

		for (let sy = 0; sy < dem.stride; sy += 1) {
			for (let sx = 0; sx < 2; sx += 1) {
				const offset = (sy * dem.stride + sx) * 4
				bytes[offset] = r
				bytes[offset + 1] = g
				bytes[offset + 2] = b
				bytes[offset + 3] = a
			}
		}

		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(true)
		expect(readElevationMeters(dem, 10, 10)).toBeCloseTo(760, 0)
		expect(readElevationMeters(dem, -1, 10)).toBeCloseTo(900, 0)
	})

	test("skips already-despiked buffers even when wrapped in a new DEM object", () => {
		const dem = buildSyntheticDEM(64, (x, y) => (x === 20 && y === 20 ? 3000 : 760))
		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(true)

		// Wrap the same backing buffer in a new object (simulating another hillshade LOD clone).
		const wrapped = { data: dem.data, dim: dem.dim, stride: dem.stride, min: dem.min, max: dem.max }
		expect(despikeTerrariumDEM(wrapped, 10, 363)).toBe(false)
	})

	test("tracks subarray views sharing one ArrayBuffer independently by byteOffset", () => {
		const dim = 16
		const stride = dim + 4
		const pixels = stride * stride
		const shared = new Uint32Array(pixels * 2)

		const fillView = (target: Uint32Array, spikeAtX: number) => {
			const bytes = new Uint8Array(target.buffer, target.byteOffset, target.byteLength)

			for (let sy = 0; sy < stride; sy += 1) {
				const y = Math.max(0, Math.min(dim - 1, sy - 2))

				for (let sx = 0; sx < stride; sx += 1) {
					const x = Math.max(0, Math.min(dim - 1, sx - 2))
					const ele = x === spikeAtX && y === 8 ? 3000 : 760
					const [r, g, b, a] = packElevationMeters(ele)
					const offset = (sy * stride + sx) * 4
					bytes[offset] = r
					bytes[offset + 1] = g
					bytes[offset + 2] = b
					bytes[offset + 3] = a
				}
			}
		}

		const firstView = shared.subarray(0, pixels)
		const secondView = shared.subarray(pixels, pixels * 2)
		fillView(firstView, 8)
		fillView(secondView, 9)

		// Zoom 14 keeps the overshoot threshold at the 250 m floor for a small 16x16 test grid.
		expect(despikeTerrariumDEM({ data: firstView, dim, stride, min: 760, max: 3000 }, 14, 5808)).toBe(true)
		expect(despikeTerrariumDEM({ data: secondView, dim, stride, min: 760, max: 3000 }, 14, 5808)).toBe(true)
		expect(despikeTerrariumDEM({ data: secondView, dim, stride, min: 760, max: 760 }, 14, 5808)).toBe(false)
	})

	test("skips flat tiles whose total elevation span does not exceed the overshoot threshold", () => {
		const dem = buildSyntheticDEM(64, (x, y) => 10 + (x + y) * 0.5)
		expect(dem.max - dem.min).toBeLessThan(250)
		expect(despikeTerrariumDEM(dem, 10, 363)).toBe(false)
	})
})
