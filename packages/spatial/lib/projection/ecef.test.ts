// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	localENUFrame,
	WGS84_FIRST_ECCENTRICITY_SQUARED,
	WGS84_SEMI_MAJOR_AXIS_METERS,
	wgs84ToECEF,
} from "#projection/ecef"

function dot3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross3(a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

describe("WGS84 ECEF and ENU frame", () => {
	test("maps prime meridian equator and north pole to exact WGS84 axes", () => {
		expect(wgs84ToECEF(0, 0)).toEqual([WGS84_SEMI_MAJOR_AXIS_METERS, 0, 0])
		expect(wgs84ToECEF(0, 0, 100)).toEqual([WGS84_SEMI_MAJOR_AXIS_METERS + 100, 0, 0])

		const pole = wgs84ToECEF(0, 90)
		const semiMinor = WGS84_SEMI_MAJOR_AXIS_METERS * Math.sqrt(1 - WGS84_FIRST_ECCENTRICITY_SQUARED)

		expect(pole[0]).toBeCloseTo(0, 6)
		expect(pole[1]).toBeCloseTo(0, 6)
		expect(pole[2]).toBeCloseTo(semiMinor, 4)
	})

	test("builds a right-handed orthonormal East-North-Up basis", () => {
		const frame = localENUFrame(139.7671, 35.6812)

		expect(dot3(frame.east, frame.east)).toBeCloseTo(1, 12)
		expect(dot3(frame.north, frame.north)).toBeCloseTo(1, 12)
		expect(dot3(frame.up, frame.up)).toBeCloseTo(1, 12)
		expect(dot3(frame.east, frame.north)).toBeCloseTo(0, 12)
		expect(dot3(frame.east, frame.up)).toBeCloseTo(0, 12)
		expect(dot3(frame.north, frame.up)).toBeCloseTo(0, 12)
		expect(dot3(cross3(frame.east, frame.north), frame.up)).toBeCloseTo(1, 12)

		const equator = localENUFrame(0, 0)

		expect(equator.origin).toEqual([WGS84_SEMI_MAJOR_AXIS_METERS, 0, 0])
		expect(equator.up).toEqual([1, 0, 0])
	})
})
