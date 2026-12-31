// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { recognizePointQuery } from "#point/reading"
import {
	decodeSpatialID,
	encodeSpatialID,
	parseSpatialID,
	SPATIAL_ID_MAX_WEB_MERCATOR_LAT,
	SPATIAL_ID_MAX_ZOOM,
	SPATIAL_ID_REFERENCE_HEIGHT_M,
	spatialIDBounds,
	spatialIDChildren,
	spatialIDParent,
} from "#spatial-id"

describe("IPA Spatial ID v1.2 codec", () => {
	it("parses standard, polar, and prefixed forms into canonical integer components", () => {
		expect(parseSpatialID("20/0/930992/413456")).toEqual({
			z: 20,
			f: 0,
			x: 930_992,
			y: 413_456,
			polar: false,
		})

		expect(parseSpatialID("  spatial-id:20/-3/930992/413456  ")).toEqual({
			z: 20,
			f: -3,
			x: 930_992,
			y: 413_456,
			polar: false,
		})

		expect(parseSpatialID("ZFXY:20/118/928372/414184")).toEqual({
			z: 20,
			f: 118,
			x: 928_372,
			y: 414_184,
			polar: false,
		})

		expect(parseSpatialID("-3/0/4/1")).toEqual({
			z: 3,
			f: 0,
			x: 4,
			y: 1,
			polar: true,
		})

		expect(parseSpatialID("spatial-id:-20/0/524288/262144")).toEqual({
			z: 20,
			f: 0,
			x: 524_288,
			y: 262_144,
			polar: true,
		})

		expect(parseSpatialID("0/0/0/0")).toEqual({
			z: 0,
			f: 0,
			x: 0,
			y: 0,
			polar: false,
		})
	})

	it("encodes and decodes Tokyo Station, Mount Fuji airspace, and underground negative f voxels", () => {
		// Tokyo Station (35.681236°N, 139.767125°E, 4 m elevation) at zoom 20 (32 m vertical resolution).
		const tokyoCode = encodeSpatialID(35.681236, 139.767125, 4, 20)

		expect(tokyoCode).toBe("20/0/931389/412906")

		const tokyo = decodeSpatialID(tokyoCode)

		expect(tokyo.code).toBe("20/0/931389/412906")
		expect(tokyo.center[0]).toBeCloseTo(139.767125, 3)
		expect(tokyo.center[1]).toBeCloseTo(35.681236, 3)
		expect(tokyo.center[2]).toBe(16)
		expect(tokyo.altitudeBoundsM).toEqual([0, 32])
		expect(tokyo.bbox[0]).toBeLessThanOrEqual(139.767125)
		expect(tokyo.bbox[2]).toBeGreaterThanOrEqual(139.767125)
		expect(tokyo.bbox[1]).toBeLessThanOrEqual(35.681236)
		expect(tokyo.bbox[3]).toBeGreaterThanOrEqual(35.681236)
		expect(tokyo.uncertaintyM).toBeGreaterThanOrEqual(20)
		expect(tokyo.uncertaintyM).toBeLessThanOrEqual(30)

		// Mount Fuji summit (35.3606°N, 138.7274°E, 3776 m elevation) at zoom 20: f = floor(3776 / 32) = 118.
		const fujiCode = encodeSpatialID(35.3606, 138.7274, 3776, 20)

		expect(fujiCode).toBe("20/118/928360/414053")

		const fuji = decodeSpatialID(fujiCode)

		expect(fuji.f).toBe(118)
		expect(fuji.altitudeBoundsM).toEqual([3776, 3808])
		expect(fuji.center[2]).toBe(3792)
		expect(fuji.center[1]).toBeCloseTo(35.3606, 3)
		expect(fuji.center[0]).toBeCloseTo(138.7274, 3)

		// Underground subway level beneath Tokyo Station (-45 m elevation) at zoom 20: f = floor(-45 / 32) = -2.
		const undergroundCode = encodeSpatialID(35.681236, 139.767125, -45, 20)

		expect(undergroundCode).toBe("20/-2/931389/412906")

		const underground = decodeSpatialID(undergroundCode)

		expect(underground.f).toBe(-2)
		expect(underground.altitudeBoundsM).toEqual([-64, -32])
		expect(underground.center[2]).toBe(-48)

		// Reference vector from issue #3870: 20/0/930992/413456.
		const sample = decodeSpatialID("20/0/930992/413456")

		expect(sample.code).toBe("20/0/930992/413456")
		expect(sample.altitudeBoundsM).toEqual([0, 32])
		expect(sample.center[2]).toBe(16)
		expect(encodeSpatialID(sample.center[1], sample.center[0], sample.center[2], 20)).toBe("20/0/930992/413456")
	})

	it("round-trips altitude across zoom levels from z=0 to z=35", () => {
		expect(SPATIAL_ID_REFERENCE_HEIGHT_M).toBe(33_554_432)

		// At z=25, voxel height is exactly 1 meter (2^(25-25) = 1 m).
		const meterVoxel = encodeSpatialID(35.681236, 139.767125, 12.4, 25)
		const decodedMeter = decodeSpatialID(meterVoxel)

		expect(decodedMeter.f).toBe(12)
		expect(decodedMeter.altitudeBoundsM).toEqual([12, 13])
		expect(decodedMeter.center[2]).toBe(12.5)
		expect(encodeSpatialID(decodedMeter.center[1], decodedMeter.center[0], decodedMeter.center[2], 25)).toBe(meterVoxel)

		// At z=0, voxel height is 2^25 m.
		const root = decodeSpatialID("0/0/0/0")

		expect(root.altitudeBoundsM).toEqual([0, SPATIAL_ID_REFERENCE_HEIGHT_M])
		expect(root.center).toEqual([0, 0, SPATIAL_ID_REFERENCE_HEIGHT_M / 2])
		expect(root.bbox[0]).toBeCloseTo(-180, 10)
		expect(root.bbox[2]).toBeCloseTo(180, 10)
		expect(root.bbox[1]).toBeCloseTo(-SPATIAL_ID_MAX_WEB_MERCATOR_LAT, 10)
		expect(root.bbox[3]).toBeCloseTo(SPATIAL_ID_MAX_WEB_MERCATOR_LAT, 10)

		// At z=35 (sub-millimeter height = 2^-10 m), encoding and decoding stay exact without 32-bit overflow.
		const fineCode = encodeSpatialID(35.681236, 139.767125, 42.125, 35)
		const fine = decodeSpatialID(fineCode)

		expect(fine.z).toBe(35)
		expect(fine.altitudeBoundsM[1] - fine.altitudeBoundsM[0]).toBeCloseTo(2 ** -10, 12)
		expect(encodeSpatialID(fine.center[1], fine.center[0], fine.center[2], 35)).toBe(fineCode)
	})

	it("handles IPA v1.2 Polar Spatial IDs for Arctic and Antarctic regions up to ±90°", () => {
		const northPoleCode = encodeSpatialID(90, 0, 10, 20)

		expect(northPoleCode).toBe("-20/0/524288/262144")

		const northPole = decodeSpatialID(northPoleCode)

		expect(northPole.polar).toBe(true)
		expect(northPole.center[1]).toBeGreaterThan(89.999)
		expect(northPole.center[2]).toBe(16)
		expect(northPole.bbox[3]).toBe(90)
		expect(encodeSpatialID(northPole.center[1], northPole.center[0], northPole.center[2], 20)).toBe(northPoleCode)

		const southPoleCode = encodeSpatialID(-90, 0, -50, 20)

		expect(southPoleCode).toBe("-20/-2/524288/786432")

		const southPole = decodeSpatialID(southPoleCode)

		expect(southPole.polar).toBe(true)
		expect(southPole.center[1]).toBeLessThan(-89.999)
		expect(southPole.altitudeBoundsM).toEqual([-64, -32])
		expect(southPole.bbox[1]).toBe(-90)
		expect(encodeSpatialID(southPole.center[1], southPole.center[0], southPole.center[2], 20)).toBe(southPoleCode)

		// Off-pole Arctic and Antarctic coordinates beyond ±85.05112878° round-trip within their voxel bounds.
		for (const [lat, lon, alt, zoom] of [
			[87.5, 45, 120, 16],
			[88.25, -135, -15, 18],
			[-86.4, 120, 2800, 16],
			[-89.1, -60, 500, 18],
		] as const) {
			const encoded = encodeSpatialID(lat, lon, alt, zoom)

			expect(encoded.startsWith(`-${zoom}/`), `${lat},${lon}`).toBe(true)

			const decoded = decodeSpatialID(encoded)

			expect(decoded.polar).toBe(true)
			expect(decoded.center[1]).toBeCloseTo(lat, 2)
			expect(decoded.center[0]).toBeCloseTo(lon, 1)
			expect(decoded.altitudeBoundsM[0]).toBeLessThanOrEqual(alt)
			expect(decoded.altitudeBoundsM[1]).toBeGreaterThan(alt)
			expect(encodeSpatialID(decoded.center[1], decoded.center[0], decoded.center[2], zoom)).toBe(encoded)
		}
	})

	it("computes parent and 8-voxel octree children consistently for positive, negative f, and polar voxels", () => {
		for (const code of ["20/0/931389/412906", "20/-2/931389/412906", "10/5/900/400", "-10/0/512/256"] as const) {
			const parentBounds = spatialIDBounds(code)
			const children = spatialIDChildren(code)

			expect(children, code).toHaveLength(8)
			expect(new Set(children).size, code).toBe(8)

			for (const child of children) {
				expect(spatialIDParent(child), child).toBe(code)

				const childBounds = spatialIDBounds(child)

				expect(childBounds.altitudeBoundsM[0]).toBeGreaterThanOrEqual(parentBounds.altitudeBoundsM[0])
				expect(childBounds.altitudeBoundsM[1]).toBeLessThanOrEqual(parentBounds.altitudeBoundsM[1])
			}
		}

		expect(spatialIDParent("0/0/0/0")).toBeNull()
		expect(spatialIDParent("-1/0/1/0")).toBeNull()
		expect(() => spatialIDChildren(`${SPATIAL_ID_MAX_ZOOM}/0/0/0`)).toThrow(RangeError)
	})

	it("rejects out-of-range inputs, leading zeros, and polar z=0", () => {
		for (const invalid of [
			"",
			"20/0/930992",
			"20/0/930992/413456/1",
			"36/0/0/0",
			"-36/0/0/0",
			"-0/0/0/0",
			"02/0/1/1",
			"20/00/12/2026",
			"10/0/12/2026",
			"1/2/0/0",
			"1/-2/0/0",
			"0/-1/0/0",
			"1/0/2/0",
			"1/0/0/2",
			"12/05/2026",
			"other:20/0/930992/413456",
		]) {
			expect(() => parseSpatialID(invalid), invalid).toThrow(RangeError)
		}

		expect(() => encodeSpatialID(91, 0, 0, 20)).toThrow(RangeError)
		expect(() => encodeSpatialID(0, 181, 0, 20)).toThrow(RangeError)
		expect(() => encodeSpatialID(0, 0, Number.NaN, 20)).toThrow(RangeError)
		expect(() => encodeSpatialID(0, 0, 0, -1)).toThrow(RangeError)
		expect(() => encodeSpatialID(0, 0, 0, 36)).toThrow(RangeError)
		expect(() => encodeSpatialID(89, 0, 0, 0)).toThrow(RangeError)
		expect(() => encodeSpatialID(0, 0, SPATIAL_ID_REFERENCE_HEIGHT_M, 10)).toThrow(RangeError)
	})

	it("agrees with recognizePointQuery on valid Spatial IDs and non-Spatial-ID slash strings", () => {
		expect(recognizePointQuery("20/0/930992/413456")).toMatchObject({
			kind: "spatial_id",
			code: "20/0/930992/413456",
		})

		expect(recognizePointQuery("spatial-id:20/-3/930992/413456")).toMatchObject({
			kind: "spatial_id",
			code: "20/-3/930992/413456",
		})

		expect(recognizePointQuery("zfxy:-3/0/4/1")).toMatchObject({
			kind: "spatial_id",
			code: "-3/0/4/1",
		})

		for (const rejected of ["12/05/2026", "10/0/12/2026", "2026/05/12/01", "Plot 10/2/3/4 Main St", "3/4"]) {
			expect(recognizePointQuery(rejected)?.kind, rejected).not.toBe("spatial_id")
		}
	})
})
