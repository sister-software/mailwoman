// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	seaLevelZoomForCamera,
	TERRAIN_MAX_ZOOM,
	TERRAIN_MIN_PITCH_DEG,
	TERRAIN_MIN_ZOOM,
	terrainExaggerationForCamera,
} from "#scene/terrain/exaggeration"

describe("terrainExaggerationForCamera", () => {
	test("stays disabled at flat pitch or when relief shading is hidden", () => {
		expect(terrainExaggerationForCamera(9.5, 0)).toBe(0)
		expect(terrainExaggerationForCamera(9.5, TERRAIN_MIN_PITCH_DEG)).toBe(0)
		expect(terrainExaggerationForCamera(9.5, 45, false)).toBe(0)
	})

	test("stays disabled at global space zoom and street-level 3D zooms", () => {
		expect(terrainExaggerationForCamera(TERRAIN_MIN_ZOOM, 45)).toBe(0)
		expect(terrainExaggerationForCamera(TERRAIN_MAX_ZOOM, 45)).toBe(0)
		expect(terrainExaggerationForCamera(15.5, 55)).toBe(0)
	})

	test("ramps continuously across pitch and relaxes monotonically without discrete jumps from z11 to z13.4", () => {
		let prevPitchVal = 0

		for (let pitch = TERRAIN_MIN_PITCH_DEG + 1; pitch <= 18; pitch += 1) {
			const val = terrainExaggerationForCamera(9.5, pitch)

			expect(val).toBeGreaterThanOrEqual(prevPitchVal)
			expect(val - prevPitchVal).toBeLessThan(0.2)
			prevPitchVal = val
		}

		expect(terrainExaggerationForCamera(7, 60)).toBeGreaterThan(2.4)
		expect(terrainExaggerationForCamera(7, 60)).toBeGreaterThan(terrainExaggerationForCamera(10.5, 60))

		let prevZoomVal = terrainExaggerationForCamera(11, 45)

		expect(prevZoomVal).toBeGreaterThan(1.1)

		for (let z = 11.05; z <= TERRAIN_MAX_ZOOM + 0.001; z += 0.05) {
			const val = terrainExaggerationForCamera(z, 45)

			expect(val).toBeLessThanOrEqual(prevZoomVal)
			expect(prevZoomVal - val).toBeLessThan(0.06)
			prevZoomVal = val
		}

		expect(prevZoomVal).toBe(0)
	})

	test("keeps exaggeration steady across MapLibre ground-clamped zoom shifts on mountain pan release", () => {
		const lat = 39.7
		const pitch = 20
		const viewportHeight = 900
		const fov = 36.87
		const z0 = 11.5
		const e0 = 1500
		const e1 = 3800

		const sea0 = seaLevelZoomForCamera(z0, lat, pitch, e0, viewportHeight, fov)
		// Compute the exact zoom MapLibre's moveCenterToElevation produces when keeping camera altitude fixed.
		const camDist = (0.5 * viewportHeight) / Math.tan((fov * Math.PI) / 360)
		const metersPerWorld = 40_075_016.686 * Math.cos((lat * Math.PI) / 180)
		const alt0 = (Math.cos((pitch * Math.PI) / 180) * camDist) / ((512 * 2 ** z0) / metersPerWorld) + e0
		const z1 = Math.log2((Math.cos((pitch * Math.PI) / 180) * camDist * metersPerWorld) / ((alt0 - e1) * 512))
		const sea1 = seaLevelZoomForCamera(z1, lat, pitch, e1, viewportHeight, fov)

		expect(sea1).toBeCloseTo(sea0, 5)

		expect(terrainExaggerationForCamera(z1, pitch, true, sea1)).toBeCloseTo(
			terrainExaggerationForCamera(z0, pitch, true, sea0),
			5
		)
	})

	test("enforces raw TERRAIN_MAX_ZOOM cutoff over high-altitude cities", () => {
		const seaLevelZoom = seaLevelZoomForCamera(TERRAIN_MAX_ZOOM, -16.5, 45, 3640, 900, 36.87)

		expect(seaLevelZoom).toBeLessThan(TERRAIN_MAX_ZOOM)
		expect(terrainExaggerationForCamera(TERRAIN_MAX_ZOOM, 45, true, seaLevelZoom)).toBe(0)
	})
})
