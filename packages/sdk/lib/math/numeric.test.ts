// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { clamp, clamp01, clampInt, smoothstep } from "#math/numeric"

describe("math/numeric", () => {
	it("clamps numbers, unit intervals, and rounded ints", () => {
		expect(clamp(5, 0, 10)).toBe(5)
		expect(clamp(-2, 0, 10)).toBe(0)
		expect(clamp01(1.4)).toBe(1)
		expect(clamp01(-0.2)).toBe(0)
		expect(clampInt(2.6, 0, 5)).toBe(3)
		expect(clampInt(9.8, 0, 5)).toBe(5)
	})

	it("evaluates smoothstep across edges", () => {
		expect(smoothstep(10, 20, 5)).toBe(0)
		expect(smoothstep(10, 20, 15)).toBeCloseTo(0.5, 6)
		expect(smoothstep(10, 20, 25)).toBe(1)
		expect(smoothstep(5, 5, 5)).toBe(1)
	})
})
