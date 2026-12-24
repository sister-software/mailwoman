// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { Geometry } from "geojson"
import { describe, expect, it } from "vitest"

import rawGeometries from "./geometries.json"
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
			// easeOutCubic(0.5) = 0.875, so x bounds contract from [0, 10] toward [4, 6] to [3.5, 6.5].
			const xs = midGeom.coordinates[0]!.map((pt) => pt[0]!)
			expect(Math.min(...xs)).toBeCloseTo(3.5, 1)
			expect(Math.max(...xs)).toBeCloseTo(6.5, 1)
		}
	})

	it("aligns Japan to Tokyo without introducing a large rotational twist", () => {
		const geometries = rawGeometries as Record<string, Geometry>
		const plan = prepareOutlineMorph(geometries["country:JP"]!, geometries["place:jp-tokyo"]!, 160)
		expect(plan).not.toBeNull()

		const from = plan!.fromPrimary.slice(0, -1)
		const to = plan!.toPrimary.slice(0, -1)

		const centroid = (pts: typeof from) => {
			const sx = pts.reduce((acc, p) => acc + p[0]!, 0)
			const sy = pts.reduce((acc, p) => acc + p[1]!, 0)

			return [sx / pts.length, sy / pts.length] as const
		}

		const [fcx, fcy] = centroid(from)
		const [tcx, tcy] = centroid(to)

		let totalSignedDeltaDeg = 0

		for (let i = 0; i < from.length; i++) {
			const a1 = Math.atan2(from[i]![1]! - fcy, from[i]![0]! - fcx)
			const a2 = Math.atan2(to[i]![1]! - tcy, to[i]![0]! - tcx)
			let delta = ((a2 - a1) * 180) / Math.PI

			while (delta > 180) {
				delta -= 360
			}

			while (delta < -180) {
				delta += 360
			}

			totalSignedDeltaDeg += delta
		}

		const meanRotationDeg = Math.abs(totalSignedDeltaDeg / from.length)
		expect(meanRotationDeg).toBeLessThan(20)
	})
})
