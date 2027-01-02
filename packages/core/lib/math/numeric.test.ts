// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { clamp, smoothstep } from "@mailwoman/sdk/math/numeric"
import { describe, expect, it } from "vitest"

import { pyFixed, pyFloat, pyRound, pySum } from "#math/numeric"

describe("pySum", () => {
	// The expectations are CPython 3.12's `sum()` of the same lists.
	it("compensates as CPython 3.12's float sum does", () => {
		expect(pySum(Array.from({ length: 10 }, () => 0.1))).toBe(1)
		expect(pySum([1e16, 1, -1e16])).toBe(1)
		expect(pySum([0.1, 0.2, 0.3])).toBe(0.6)
	})
})

describe("clamp", () => {
	it("keeps a value inside the closed interval", () => {
		expect(clamp(5, 0, 10)).toBe(5)
		expect(clamp(-1, 0, 10)).toBe(0)
		expect(clamp(11, 0, 10)).toBe(10)
		expect(clamp(0, 0, 0)).toBe(0)
	})
})

describe("smoothstep", () => {
	it("interpolates smoothly across [edge0, edge1] and clamps outside", () => {
		expect(smoothstep(10, 20, 5)).toBe(0)
		expect(smoothstep(10, 20, 10)).toBe(0)
		expect(smoothstep(10, 20, 15)).toBeCloseTo(0.5, 6)
		expect(smoothstep(10, 20, 20)).toBe(1)
		expect(smoothstep(10, 20, 25)).toBe(1)
		expect(smoothstep(5, 5, 4)).toBe(0)
		expect(smoothstep(5, 5, 5)).toBe(1)
	})
})

describe("python compatibility", () => {
	it("pyRound rounds half to even, like python's round()", () => {
		expect(pyRound(2.5)).toBe(2)
		expect(pyRound(3.5)).toBe(4)
	})

	it("pyFloat rejects what python's float() rejects", () => {
		expect(pyFloat("3.14")).toBe(3.14)
		expect(pyFloat("not-a-number")).toBeNull()
	})

	it("pyFixed formats like python's format(x, 'f')", () => {
		expect(pyFixed(1.5, 1)).toBe("1.5")
		expect(pyFixed(1, 2)).toBe("1.00")
	})
})
