// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	appendBikeLaneMarkings,
	BIKE_LANE_ICON_FLOATS,
	BIKE_LANE_RIBBON_FLOATS,
	bikeLaneSpecs,
} from "#scene/bike-lanes/geometry"

describe("bikeLaneSpecs", () => {
	test("emits both sides flush against the painted curb on two-way roads with cycleway=lane", () => {
		const specs = bikeLaneSpecs({ kind: "major_road", lanes: 4, cycleway: "lane", oneway: "no" }, 1)

		expect(specs).toHaveLength(2)
		expect(specs.map((s) => s.sideSign)).toEqual([-1, 1])

		// 4-lane road paints 13 m wide (half-width 6.5 m); outer edge sits flush at +-6.5 m.
		for (const spec of specs) {
			expect(Math.abs(spec.centerOffsetMeters) + spec.laneWidthMeters * 0.5).toBeCloseTo(6.5, 5)
			expect(Math.abs(spec.stripeOffsetMeters)).toBeCloseTo(6.5 - spec.laneWidthMeters, 5)
		}
	})

	test("respects oneway travel side, contraflow lanes, and explicit left/right cycleway tags", () => {
		const onewayRight = bikeLaneSpecs({ kind: "major_road", lanes: 2, cycleway: "lane", oneway: "yes" }, 1)
		expect(onewayRight.map((s) => s.sideSign)).toEqual([1])

		const onewayContraflow = bikeLaneSpecs(
			{ kind: "major_road", lanes: 1, cycleway: "opposite_lane", oneway: "yes" },
			1
		)

		expect(onewayContraflow.map((s) => s.sideSign)).toEqual([-1])

		const explicitBoth = bikeLaneSpecs(
			{
				kind: "major_road",
				lanes: 1,
				cycleway: "opposite_lane",
				cycleway_left: "opposite_lane",
				cycleway_right: "lane",
				oneway: "yes",
			},
			1
		)

		expect(explicitBoth.map((s) => s.sideSign)).toEqual([-1, 1])

		const explicitLeftOnly = bikeLaneSpecs({ kind: "minor_road", cycleway: "track", cycleway_left: "track" }, 1)

		expect(explicitLeftOnly).toHaveLength(1)
		expect(explicitLeftOnly[0]?.sideSign).toBe(-1)
		expect(explicitLeftOnly[0]?.isTrack).toBe(true)
	})

	test("skips shared lanes and non-carriageway features", () => {
		expect(bikeLaneSpecs({ kind: "major_road", lanes: 2, cycleway: "shared_lane" }, 1)).toEqual([])
		expect(bikeLaneSpecs({ kind: "rail", cycleway: "lane" }, 1)).toEqual([])
	})
})

describe("appendBikeLaneMarkings", () => {
	test("emits green bands, white inner stripes, and spaced pavement badges along a street", () => {
		const specs = bikeLaneSpecs({ kind: "major_road", lanes: 4, cycleway: "lane", oneway: "no" }, 1)

		const buffers = {
			ribbonVertices: [] as number[],
			ribbonIndices: [] as number[],
			iconVertices: [] as number[],
			iconIndices: [] as number[],
		}

		// 100 m vertical street at 0.1 m/unit (1000 tile units).
		const emitted = appendBikeLaneMarkings(
			[
				[4000, 3000],
				[4000, 4000],
			],
			0.1,
			specs,
			1,
			buffers
		)

		// 2 sides x (1 green band + 1 white stripe) = 4 ribbon segments.
		expect(emitted).toBe(4)
		expect(buffers.ribbonIndices).toHaveLength(4 * 6)
		expect(buffers.ribbonVertices).toHaveLength(4 * 4 * BIKE_LANE_RIBBON_FLOATS)

		// 100 m street with 14 m margins and 44 m spacing emits 2 badges per side = 4 icon quads.
		expect(buffers.iconIndices).toHaveLength(4 * 6)
		expect(buffers.iconVertices).toHaveLength(4 * 4 * BIKE_LANE_ICON_FLOATS)
	})
})
