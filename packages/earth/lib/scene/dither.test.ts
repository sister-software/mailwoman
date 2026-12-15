// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { IGN_DITHER_GLSL, treeRenderState, zoomFadeOpacity } from "#scene/dither"

describe("dither helpers", () => {
	test("zoomFadeOpacity clamps at endpoints and smoothsteps between them", () => {
		expect(zoomFadeOpacity(12, 13, 14)).toBe(0)
		expect(zoomFadeOpacity(13, 13, 14)).toBe(0)
		expect(zoomFadeOpacity(13.5, 13, 14)).toBeCloseTo(0.5, 6)
		expect(zoomFadeOpacity(14, 13, 14)).toBe(1)
		expect(zoomFadeOpacity(16, 13, 14)).toBe(1)
	})

	test("treeRenderState produces exact complementary detail weights across z16..16.8", () => {
		const fadedIn = treeRenderState(15.9)
		expect(fadedIn.lowWeight).toBe(1)
		expect(fadedIn.highWeight).toBe(0)

		const street = treeRenderState(17)
		expect(street.lowWeight).toBe(0)
		expect(street.highWeight).toBe(1)

		for (const zoom of [16, 16.2, 16.4, 16.6, 16.8]) {
			const state = treeRenderState(zoom)
			expect(state.lowWeight + state.highWeight).toBeCloseTo(1, 10)
			expect(state.lowWeight).toBeGreaterThanOrEqual(0)
			expect(state.highWeight).toBeGreaterThanOrEqual(0)
		}
	})

	test("IGN_DITHER_GLSL defines screen-door discard and complementary crossfade functions", () => {
		expect(IGN_DITHER_GLSL).toContain("float interleavedGradientNoise(vec2 coord)")
		expect(IGN_DITHER_GLSL).toContain("void screenDoorDiscard(float opacity)")
		expect(IGN_DITHER_GLSL).toContain("void screenDoorCrossfade(float opacity, bool invert)")
	})
})
