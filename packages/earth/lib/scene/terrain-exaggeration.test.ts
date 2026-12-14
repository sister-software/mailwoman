// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	TERRAIN_MAX_ZOOM,
	TERRAIN_MIN_PITCH_DEG,
	TERRAIN_MIN_ZOOM,
	terrainExaggerationForCamera,
} from "#scene/terrain-exaggeration"

describe("terrainExaggerationForCamera", () => {
	test("stays disabled at flat pitch or when relief shading is hidden", () => {
		expect(terrainExaggerationForCamera(9.5, 0)).toBe(0)
		expect(terrainExaggerationForCamera(9.5, TERRAIN_MIN_PITCH_DEG - 0.1)).toBe(0)
		expect(terrainExaggerationForCamera(9.5, 45, false)).toBe(0)
	})

	test("stays disabled at global space zoom and street-level 3D zooms", () => {
		expect(terrainExaggerationForCamera(TERRAIN_MIN_ZOOM - 0.1, 45)).toBe(0)
		expect(terrainExaggerationForCamera(TERRAIN_MAX_ZOOM, 45)).toBe(0)
		expect(terrainExaggerationForCamera(15.5, 55)).toBe(0)
	})

	test("peaks across regional mountain zooms and relaxes monotonically before z13.4", () => {
		const z5 = terrainExaggerationForCamera(5.5, 35)
		const z9 = terrainExaggerationForCamera(9.5, 35)
		const z11 = terrainExaggerationForCamera(11.6, 35)
		const z12 = terrainExaggerationForCamera(12.5, 35)
		const z13 = terrainExaggerationForCamera(13.1, 35)

		expect(z5).toBeGreaterThan(0)
		expect(z9).toBeGreaterThan(z5)
		expect(z9).toBeGreaterThan(z11)
		expect(z11).toBeGreaterThan(z12)
		expect(z12).toBeGreaterThan(z13)
		expect(z13).toBeGreaterThan(0)
	})
})
