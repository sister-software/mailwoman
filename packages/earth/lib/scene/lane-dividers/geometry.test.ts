// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { appendLaneDividerRibbons, LANE_DIVIDER_VERTEX_FLOATS, laneDividerSpecs } from "#scene/lane-dividers/geometry"

describe("lane divider ribbons", () => {
	test("assigns solid double yellow centerline for two-way multi-lane roads and dashed white for one-way", () => {
		const twoWay2 = laneDividerSpecs(2, false, "major_road")
		expect(twoWay2).toHaveLength(2)
		expect(twoWay2.every((spec) => spec.dashCycleMeters === 0)).toBe(true)

		const oneWay2 = laneDividerSpecs(2, true, "major_road")
		expect(oneWay2).toHaveLength(1)
		expect(oneWay2[0]!.dashCycleMeters).toBe(12)

		const highway4 = laneDividerSpecs(4, false, "highway")
		expect(highway4).toHaveLength(3)
		expect(highway4.every((spec) => spec.dashCycleMeters === 12)).toBe(true)
	})

	test("emits trimmed world-meter ribbons with monotonically increasing distance", () => {
		const vertices: number[] = []
		const indices: number[] = []
		const specs = laneDividerSpecs(2, true, "major_road")

		// 30 m straight road along tile X (unitMeters = 0.1 -> 300 tile units).
		const emitted = appendLaneDividerRibbons(
			[
				[100, 200],
				[400, 200],
			],
			0.1,
			specs,
			vertices,
			indices
		)

		expect(emitted).toBe(1)
		expect(vertices).toHaveLength(4 * LANE_DIVIDER_VERTEX_FLOATS)
		expect(indices).toHaveLength(6)
		// 30 m trimmed by 3.5 m at each end -> 23 m span.
		expect(vertices[2]).toBeCloseTo(0, 5)
		expect(vertices[2 * LANE_DIVIDER_VERTEX_FLOATS + 2]).toBeCloseTo(23, 3)
	})
})
