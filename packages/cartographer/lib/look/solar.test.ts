// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { GUIDE_DAY_SUN_AZIMUTH_DEG, GUIDE_DAY_SUN_ELEVATION_DEG } from "#look/presets"
import { computeSolarPosition, solarStateFromAngles } from "#look/solar"

describe("computeSolarPosition", () => {
	it("places northern-hemisphere solar noon roughly south", () => {
		// June solstice near UTC noon at Greenwich (51.5° N, 0° E).
		const solar = computeSolarPosition(new Date("2026-06-21T12:02:00Z"), 51.5, 0)

		expect(solar.azimuthDeg).toBeGreaterThan(175)
		expect(solar.azimuthDeg).toBeLessThan(185)
		expect(solar.elevationDeg).toBeGreaterThan(60)
		expect(solar.elevationDeg).toBeLessThan(64)
		expect(solar.shadowVisibility).toBe(1)
	})

	it("places southern-hemisphere solar noon roughly north", () => {
		// Sydney (33.87° S, 151.21° E) near solar noon (~02:00 UTC in December).
		const solar = computeSolarPosition(new Date("2026-12-21T01:55:00Z"), -33.87, 151.21)

		expect(solar.azimuthDeg < 10 || solar.azimuthDeg > 350).toBe(true)
		expect(solar.elevationDeg).toBeGreaterThan(75)
	})

	it("aligns Manhattanhenge sunset along the 299° WNW Manhattan street grid", () => {
		// May 29, 2026 around 8:12 PM EDT (00:12 UTC May 30) at 42nd St NYC (40.7527° N, -73.9772° W).
		const solar = computeSolarPosition(new Date("2026-05-30T00:12:00Z"), 40.7527, -73.9772)

		expect(solar.azimuthDeg).toBeGreaterThan(295)
		expect(solar.azimuthDeg).toBeLessThan(303)
		expect(solar.elevationDeg).toBeGreaterThan(-2)
		expect(solar.elevationDeg).toBeLessThan(4)
	})

	it("clamps hillshade altitude and fades shadows to zero below the horizon", () => {
		// Midnight in New York in winter.
		const night = computeSolarPosition(new Date("2026-12-21T05:00:00Z"), 40.71, -74.01)

		expect(night.elevationDeg).toBeLessThan(-30)
		expect(night.hillshadeAltitudeDeg).toBe(0)
		expect(night.hillshadeWeight).toBe(0)
		expect(night.shadowVisibility).toBe(0)
	})
})

describe("solarStateFromAngles", () => {
	it("reproduces Earth's baseline NW daylight vectors for guide-day", () => {
		const baseline = solarStateFromAngles(GUIDE_DAY_SUN_AZIMUTH_DEG, GUIDE_DAY_SUN_ELEVATION_DEG)

		expect(baseline.sunDirMercator[0]).toBeCloseTo(-0.45, 2)
		expect(baseline.sunDirMercator[1]).toBeCloseTo(-0.55, 2)
		expect(baseline.sunDirMercator[2]).toBeCloseTo(0.7, 2)
		expect(baseline.sunDirTree[1]).toBeCloseTo(0.55, 2)
		expect(baseline.shadowDirMercator[0]).toBeCloseTo(0.36, 2)
		expect(baseline.shadowDirMercator[1]).toBeCloseTo(0.44, 2)
	})
})
