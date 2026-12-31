// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { appendCrosswalkBars, appendStairTreadBars, CROSSWALK_VERTEX_FLOATS } from "#scene/crosswalks/geometry"

describe("appendCrosswalkBars", () => {
	it("emits fixed world-meter zebra bars trimmed inside the street curb", () => {
		const vertices: number[] = []
		const indices: number[] = []

		// 14 m sidewalk-to-sidewalk crossing at 0.1 m per tile unit (140 tile units).
		const bars = appendCrosswalkBars(
			[
				[0, 0],
				[140, 0],
			],
			0.1,
			vertices,
			indices
		)

		// 14 m crossing trims 2.24 m (16%) from each end -> 9.52 m span -> floor((9.52 + 0.44) / 0.88) = 11 bars.
		expect(bars).toBe(11)
		expect(vertices).toHaveLength(bars * 4 * CROSSWALK_VERTEX_FLOATS)
		expect(indices).toHaveLength(bars * 6)

		// First and last bar stay inside the 2.24 m curb trim (>= 22.4 tile units).
		const minX = Math.min(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 0))
		const maxX = Math.max(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 0))
		expect(minX).toBeGreaterThanOrEqual(22.39)
		expect(maxX).toBeLessThanOrEqual(117.61)

		// Crosswalk width spans 2.4 m (+/- 12 tile units around Y = 0).
		const minY = Math.min(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 1))
		const maxY = Math.max(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 1))
		expect(minY).toBeCloseTo(-12, 4)
		expect(maxY).toBeCloseTo(12, 4)
	})

	it("keeps bars centered on short crossings without collapsing", () => {
		const vertices: number[] = []
		const indices: number[] = []

		// 3 m narrow alley crossing at 0.1 m per tile unit.
		const bars = appendCrosswalkBars(
			[
				[0, 0],
				[30, 0],
			],
			0.1,
			vertices,
			indices
		)

		expect(bars).toBe(3)
		expect(indices).toHaveLength(18)
	})

	it("skips degenerate crossings shorter than the minimum span", () => {
		const vertices: number[] = []
		const indices: number[] = []

		const bars = appendCrosswalkBars(
			[
				[0, 0],
				[5, 0],
			],
			0.1,
			vertices,
			indices
		)

		expect(bars).toBe(0)
		expect(vertices).toHaveLength(0)
		expect(indices).toHaveLength(0)
	})

	it("splits merged L-shaped crosswalks at corners and clips bars to road asphalt", () => {
		const vertices: number[] = []
		const indices: number[] = []

		// Two perpendicular 20 m legs meeting on a sidewalk corner at (200, 0).
		// Asphalt lies inside x in [40, 160] for the north leg and y in [40, 160] for the east leg.
		const bars = appendCrosswalkBars(
			[
				[0, 0],
				[200, 0],
				[200, 200],
			],
			0.1,
			vertices,
			indices,
			(x, y) => (Math.abs(y) < 5 && x >= 40 && x <= 160) || (Math.abs(x - 200) < 5 && y >= 40 && y <= 160)
		)

		expect(bars).toBeGreaterThan(20)

		// No bar vertex may sit on the sidewalk corner near (200, 0).
		for (let i = 0; i < vertices.length; i += CROSSWALK_VERTEX_FLOATS) {
			const x = vertices[i]!
			const y = vertices[i + 1]!
			expect(Math.hypot(x - 200, y)).toBeGreaterThan(20)
		}
	})
})

describe("appendStairTreadBars", () => {
	it("emits fixed world-meter treads across the full stairway span without curb trim", () => {
		const vertices: number[] = []
		const indices: number[] = []

		// 6.2 m flight at 0.1 m per tile unit -> floor((6.2 + 0.34) / 0.62) = 10 treads spanning 2.2 m wide.
		const treads = appendStairTreadBars(
			[
				[0, 0],
				[62, 0],
			],
			0.1,
			2.2,
			vertices,
			indices
		)

		expect(treads).toBe(10)
		expect(vertices).toHaveLength(treads * 4 * CROSSWALK_VERTEX_FLOATS)
		expect(indices).toHaveLength(treads * 6)

		const minX = Math.min(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 0))
		const maxX = Math.max(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 0))
		expect(minX).toBeLessThan(2.5)
		expect(maxX).toBeGreaterThan(59.5)

		const minY = Math.min(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 1))
		const maxY = Math.max(...vertices.filter((_, idx) => idx % CROSSWALK_VERTEX_FLOATS === 1))
		expect(minY).toBeCloseTo(-11, 4)
		expect(maxY).toBeCloseTo(11, 4)
	})
})
