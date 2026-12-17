// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	BASE_MAX_PITCH_DEGREES,
	highPitchTreeHorizonMeters,
	horizonNdcYForCamera,
	maxPitchForZoom,
	STREET_MAX_PITCH_DEGREES,
} from "#scene/horizon-haze/pitch"

describe("horizon-haze pitch helpers", () => {
	test("caps pitch at 60 degrees through z14 and unlocks 80 degrees by z16", () => {
		expect(maxPitchForZoom(3)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(11.5)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(14)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(15)).toBe(70)
		expect(maxPitchForZoom(16)).toBe(STREET_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(18.5)).toBe(STREET_MAX_PITCH_DEGREES)
	})

	test("places the mathematical horizon above the viewport at 60 degrees and near the upper quarter at 80 degrees", () => {
		const fovRad = (36.87 * Math.PI) / 180
		expect(horizonNdcYForCamera(60, fovRad)).toBeGreaterThan(1.5)
		expect(horizonNdcYForCamera(71.565, fovRad)).toBeCloseTo(1, 2)

		const at80 = horizonNdcYForCamera(80, fovRad)
		expect(at80).toBeGreaterThan(0.45)
		expect(at80).toBeLessThan(0.6)
	})

	test("activates high-pitch tree horizon culling only above 60 degrees", () => {
		expect(highPitchTreeHorizonMeters(45)).toBe(0)
		expect(highPitchTreeHorizonMeters(60)).toBe(0)
		expect(highPitchTreeHorizonMeters(70)).toBeGreaterThan(1500)
		expect(highPitchTreeHorizonMeters(80)).toBe(1200)
	})
})
