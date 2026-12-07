// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { computeDetailCrossfade, IGN_DITHER_GLSL, zoomFadeOpacity } from "#scene/dither"

describe("dither helpers", () => {
	test("zoomFadeOpacity clamps at endpoints and smoothsteps between them", () => {
		expect(zoomFadeOpacity(12, 13, 14)).toBe(0)
		expect(zoomFadeOpacity(13, 13, 14)).toBe(0)
		expect(zoomFadeOpacity(13.5, 13, 14)).toBeCloseTo(0.5, 6)
		expect(zoomFadeOpacity(14, 13, 14)).toBe(1)
		expect(zoomFadeOpacity(16, 13, 14)).toBe(1)
	})

	test("computeDetailCrossfade produces exact complements across the transition band", () => {
		expect(computeDetailCrossfade(15, 15.6, 16.4)).toEqual({ low: 1, high: 0 })
		expect(computeDetailCrossfade(16.8, 15.6, 16.4)).toEqual({ low: 0, high: 1 })

		for (const zoom of [15.6, 15.8, 16, 16.2, 16.4]) {
			const { low, high } = computeDetailCrossfade(zoom, 15.6, 16.4)
			expect(low + high).toBeCloseTo(1, 10)
			expect(low).toBeGreaterThanOrEqual(0)
			expect(high).toBeGreaterThanOrEqual(0)
		}
	})

	test("IGN_DITHER_GLSL defines screen-door discard and complementary crossfade functions", () => {
		expect(IGN_DITHER_GLSL).toContain("float interleavedGradientNoise(vec2 coord)")
		expect(IGN_DITHER_GLSL).toContain("void screenDoorDiscard(float opacity)")
		expect(IGN_DITHER_GLSL).toContain("void screenDoorCrossfade(float opacity, bool invert)")
	})
})
