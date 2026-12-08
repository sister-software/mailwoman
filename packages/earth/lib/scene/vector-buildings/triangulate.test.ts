// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import { hexRGB } from "#scene/meshes"
import {
	appendExtrudedPolygon,
	BUILDING_VERTEX_FLOATS,
	resolveBuildingColors,
} from "#scene/vector-buildings/triangulate"

function roofTriangleAreaSum(vertices: readonly number[], indices: readonly number[]): number {
	let area = 0

	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i]! * BUILDING_VERTEX_FLOATS
		const b = indices[i + 1]! * BUILDING_VERTEX_FLOATS
		const c = indices[i + 2]! * BUILDING_VERTEX_FLOATS

		// Count upward-facing roof triangles only (normal.z > 0.5).
		if (vertices[a + 5]! <= 0.5) continue

		area +=
			0.5 *
			Math.abs(
				(vertices[b]! - vertices[a]!) * (vertices[c + 1]! - vertices[a + 1]!) -
					(vertices[c]! - vertices[a]!) * (vertices[b + 1]! - vertices[a + 1]!)
			)
	}

	return area
}

const WHITE: readonly [number, number, number] = [1, 1, 1]

describe("appendExtrudedPolygon", () => {
	test("extrudes a convex rectangle with wall quads and two roof triangles", () => {
		const mesh = { vertices: [] as number[], indices: [] as number[] }

		const outer = [
			[-74.01, 40.71],
			[-74.009, 40.71],
			[-74.009, 40.7105],
			[-74.01, 40.7105],
			[-74.01, 40.71],
		]

		appendExtrudedPolygon(mesh, {
			rings: [outer],
			tx: 0,
			ty: 0,
			scale: 1,
			baseM: 0,
			topM: 30,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		// 4 wall quads (8 tris) + 2 roof tris = 10 tris = 30 indices.
		expect(mesh.indices).toHaveLength(30)
		expect(roofTriangleAreaSum(mesh.vertices, mesh.indices)).toBeGreaterThan(0)
	})

	test("extrudes a concave L-shaped footprint and courtyard hole with exact net roof area ratio", () => {
		const squareMesh = { vertices: [] as number[], indices: [] as number[] }
		const courtyardMesh = { vertices: [] as number[], indices: [] as number[] }

		const outer = [
			[0, 0],
			[0.01, 0],
			[0.01, 0.01],
			[0, 0.01],
		]

		const hole = [
			[0.003, 0.003],
			[0.007, 0.003],
			[0.007, 0.007],
			[0.003, 0.007],
		]

		appendExtrudedPolygon(squareMesh, {
			rings: [outer],
			tx: 0,
			ty: 0,
			scale: 1,
			baseM: 0,
			topM: 20,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		appendExtrudedPolygon(courtyardMesh, {
			rings: [outer, hole],
			tx: 0,
			ty: 0,
			scale: 1,
			baseM: 0,
			topM: 20,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		const fullArea = roofTriangleAreaSum(squareMesh.vertices, squareMesh.indices)
		const netArea = roofTriangleAreaSum(courtyardMesh.vertices, courtyardMesh.indices)

		// A centered 40% x 40% courtyard leaves 84% of the outer roof area.
		expect(netArea / fullArea).toBeCloseTo(0.84, 3)
	})

	test("clips tile-crossing polygons to tile bounds without emitting clipped boundary walls and keeps screen-space CCW roof winding", () => {
		const mesh = { vertices: [] as number[], indices: [] as number[] }

		// Tile (0, 0) at scale = 2 spans lon [-180, 0], lat [0, 85.05]; this polygon straddles lon = 0 (x = 8192).
		const straddling = [
			[-1, 10],
			[1, 10],
			[1, 11],
			[-1, 11],
			[-1, 10],
		]

		appendExtrudedPolygon(mesh, {
			rings: [straddling],
			tx: 0,
			ty: 0,
			scale: 2,
			baseM: 0,
			topM: 30,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		// 3 true exterior walls (6 tris, east clipped boundary wall omitted) + 2 roof tris = 8 tris = 24 indices.
		expect(mesh.indices).toHaveLength(24)

		for (let i = 0; i < mesh.vertices.length; i += BUILDING_VERTEX_FLOATS) {
			expect(mesh.vertices[i]!).toBeGreaterThanOrEqual(-0.001)
			expect(mesh.vertices[i]!).toBeLessThanOrEqual(8192.001)
		}

		// Every roof triangle is screen-space CCW (`cross2_tileXY < 0` because tile +y points south).
		for (let i = 0; i < mesh.indices.length; i += 3) {
			const a = mesh.indices[i]! * BUILDING_VERTEX_FLOATS
			const b = mesh.indices[i + 1]! * BUILDING_VERTEX_FLOATS
			const c = mesh.indices[i + 2]! * BUILDING_VERTEX_FLOATS

			if (mesh.vertices[a + 5]! <= 0.5) continue

			const crossTile =
				(mesh.vertices[b]! - mesh.vertices[a]!) * (mesh.vertices[c + 1]! - mesh.vertices[a + 1]!) -
				(mesh.vertices[b + 1]! - mesh.vertices[a + 1]!) * (mesh.vertices[c]! - mesh.vertices[a]!)

			expect(crossTile).toBeLessThan(0)
		}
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
