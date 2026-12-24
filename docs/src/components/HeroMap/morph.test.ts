// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { Geometry } from "geojson"
import { describe, expect, it } from "vitest"

import { evaluateOutlineMorph, prepareOutlineMorph } from "./morph.ts"

const SQUARE_A: Geometry = {
	type: "Polygon",
	coordinates: [
		[
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
			[0, 0],
		],
	],
}

const SQUARE_B: Geometry = {
	type: "Polygon",
	coordinates: [
		[
			[4, 4],
			[6, 4],
			[6, 6],
			[4, 6],
			[4, 4],
		],
	],
}

describe("outline morphing", () => {
	it("interpolates cleanly between parent and child polygons and snaps to exact target at t=1", () => {
		const plan = prepareOutlineMorph(SQUARE_A, SQUARE_B, 32)
		expect(plan).not.toBeNull()

		const start = evaluateOutlineMorph(plan!, 0)
		const mid = evaluateOutlineMorph(plan!, 0.5)
		const end = evaluateOutlineMorph(plan!, 1)

		expect(start.features).toHaveLength(1)
		expect(mid.features).toHaveLength(1)
		expect(end.features[0]?.geometry).toEqual(SQUARE_B)

		const midGeom = mid.features[0]?.geometry
		expect(midGeom?.type).toBe("Polygon")

		if (midGeom?.type === "Polygon") {
			const xs = midGeom.coordinates[0]!.map((pt) => pt[0]!)
			expect(Math.min(...xs)).toBeCloseTo(2, 1)
			expect(Math.max(...xs)).toBeCloseTo(8, 1)
		}
	})
})
