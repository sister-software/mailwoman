// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	encodeSphere2VecFull,
	encodeSphere2VecPostcode,
	latLonToUnitSphere,
	SPHERE2VEC_FULL_DIM,
	SPHERE2VEC_POSTCODE_DIM,
} from "#channels/sphere2vec"

function l2Distance(a: readonly number[], b: readonly number[]): number {
	let sum = 0

	for (let i = 0; i < a.length; i++) {
		const d = a[i]! - b[i]!

		sum += d * d
	}

	return Math.sqrt(sum)
}

describe("sphere2vec", () => {
	test("emits expected feature widths with all values bounded in [-1, 1]", () => {
		const postcode = encodeSphere2VecPostcode(51.5034, -0.1276)
		const full = encodeSphere2VecFull(51.5034, -0.1276)

		expect(postcode).toHaveLength(SPHERE2VEC_POSTCODE_DIM)
		expect(full).toHaveLength(SPHERE2VEC_FULL_DIM)

		for (const v of [...postcode, ...full]) {
			expect(Number.isFinite(v)).toBe(true)
			expect(v).toBeGreaterThanOrEqual(-1)
			expect(v).toBeLessThanOrEqual(1)
		}
	})

	test("is continuous across the ±180° dateline with identical geometry to 0°", () => {
		const west = encodeSphere2VecFull(0, 179.9999)
		const east = encodeSphere2VecFull(0, -179.9999)
		const primeWest = encodeSphere2VecFull(0, -0.0001)
		const primeEast = encodeSphere2VecFull(0, 0.0001)

		expect(Math.abs(l2Distance(west, east) - l2Distance(primeWest, primeEast))).toBeLessThan(1e-4)
		expect(l2Distance(encodeSphere2VecFull(12.34, 180), encodeSphere2VecFull(12.34, -180))).toBeLessThan(1e-5)
	})

	test("is exactly invariant to longitude at both poles", () => {
		expect(encodeSphere2VecFull(90, -120.5)).toEqual(encodeSphere2VecFull(90, 45.25))
		expect(encodeSphere2VecFull(-90, 179)).toEqual(encodeSphere2VecFull(-90, -10))
		expect(latLonToUnitSphere(95, 33)).toEqual([0, 0, 1])
		expect(latLonToUnitSphere(-95, -40)).toEqual([0, 0, -1])
	})

	test("separates adjacent buildings at the 10 m scale while keeping them closer than distant cities", () => {
		const tenDowning = encodeSphere2VecFull(51.5033635, -0.1276248)
		const elevenDowning = encodeSphere2VecFull(51.503445, -0.127691)
		const paris = encodeSphere2VecFull(48.8566, 2.3522)

		const dNearby = l2Distance(tenDowning, elevenDowning)
		const dFar = l2Distance(tenDowning, paris)

		expect(dNearby).toBeGreaterThan(0.1)
		expect(dNearby).toBeLessThan(dFar)
	})
})
