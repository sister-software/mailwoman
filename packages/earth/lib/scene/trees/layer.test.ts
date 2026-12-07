// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { tileUnitMeters } from "#scene/mercator-world"
import { TREE_MIN_ZOOM, TREE_TILE_ZOOM, treeRenderState } from "#scene/trees/layer"

describe("treeRenderState", () => {
	test("hides trees below TREE_MIN_ZOOM", () => {
		expect(treeRenderState(TREE_MIN_ZOOM - 0.1)).toEqual({
			visible: false,
			density: 0,
			globalOpacity: 0,
			lowWeight: 0,
			highWeight: 0,
		})
	})

	test("thins density and draws only low detail at overview zoom z14.5", () => {
		const state = treeRenderState(14.5)
		expect(state.visible).toBe(true)
		expect(state.density).toBeGreaterThan(0.25)
		expect(state.density).toBeLessThan(0.5)
		expect(state.globalOpacity).toBe(1)
		expect(state.lowWeight).toBe(1)
		expect(state.highWeight).toBe(0)
	})

	test("cross-fades low and high detail weights across z15.6..16.4", () => {
		const mid = treeRenderState(16)
		expect(mid.density).toBe(1)
		expect(mid.lowWeight).toBeCloseTo(0.5, 5)
		expect(mid.highWeight).toBeCloseTo(0.5, 5)
		expect(mid.lowWeight + mid.highWeight).toBeCloseTo(1, 6)
	})

	test("draws full-density high detail only at street zoom z17", () => {
		const street = treeRenderState(17)
		expect(street.density).toBe(1)
		expect(street.lowWeight).toBe(0)
		expect(street.highWeight).toBe(1)
	})
})

describe("tileUnitMeters", () => {
	test("computes ~0.113 m per z15 tile unit at Prospect Park latitude", () => {
		// Prospect Park (40.66° N) lies in z15 tile row y = 12326.
		const meters = tileUnitMeters(12_326, TREE_TILE_ZOOM)
		expect(meters).toBeGreaterThan(0.11)
		expect(meters).toBeLessThan(0.116)
	})
})
