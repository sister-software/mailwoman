// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import { hexRGB } from "#scene/meshes"
import { resolveBuildingColors, triangulatePolygon } from "#scene/vector-buildings/triangulate"

function triangleAreaSum(coords: readonly number[], indices: readonly number[]): number {
	let area = 0

	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i]! * 2
		const b = indices[i + 1]! * 2
		const c = indices[i + 2]! * 2

		area +=
			0.5 *
			Math.abs(
				(coords[b]! - coords[a]!) * (coords[c + 1]! - coords[a + 1]!) -
					(coords[c]! - coords[a]!) * (coords[b + 1]! - coords[a + 1]!)
			)
	}

	return area
}

describe("triangulatePolygon", () => {
	test("triangulates a convex rectangle into two triangles with exact area", () => {
		const coords = [0, 0, 10, 0, 10, 5, 0, 5, 0, 0]
		const indices = triangulatePolygon(coords)

		expect(indices).toHaveLength(6)
		expect(triangleAreaSum(coords, indices)).toBeCloseTo(50, 6)
	})

	test("triangulates a concave L-shaped building footprint with exact area", () => {
		// 10x10 square with a 6x6 notch removed from the top-right corner -> area 64.
		const coords = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10]
		const indices = triangulatePolygon(coords)

		expect(indices).toHaveLength(12)
		expect(triangleAreaSum(coords, indices)).toBeCloseTo(64, 6)
	})

	test("triangulates a courtyard building with an interior hole with exact net area", () => {
		// 10x10 outer square (100) minus 4x4 courtyard hole (16) -> net area 84.
		const coords = [0, 0, 10, 0, 10, 10, 0, 10, 3, 3, 7, 3, 7, 7, 3, 7]
		const indices = triangulatePolygon(coords, [4])

		expect(indices.length).toBeGreaterThanOrEqual(24)
		expect(triangleAreaSum(coords, indices)).toBeCloseTo(84, 6)
	})
})

describe("resolveBuildingColors", () => {
	test("follows facade, roof, commercial_tint, district, and base fallback precedence", () => {
		expect(resolveBuildingColors({}).wall).toEqual(hexRGB(GuideMapPalette.building))
		expect(resolveBuildingColors({ district: 3 }).wall).toEqual(hexRGB(GuideMapPalette.buildingDistricts[3]!))

		expect(resolveBuildingColors({ district: 3, commercial_tint: 2 }).wall).toEqual(
			hexRGB(GuideMapPalette.buildingCommercial[2]!)
		)

		const tower = resolveBuildingColors({ facade_color: "#8085A2", roof_color: "#DEDCDB", commercial_tint: 2 })
		expect(tower.wall).not.toEqual(tower.roof)
	})
})
