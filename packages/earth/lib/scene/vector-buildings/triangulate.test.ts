// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { describe, expect, test } from "vitest"

import {
	BUILDING_VERTEX_BYTES,
	createPackedBuildingMesh,
	finalizePackedBuildingMesh,
	type PackedBuildingMesh,
} from "#scene/vector-buildings/packed-mesh"
import { appendExtrudedPolygon, resolveBuildingColors } from "#scene/vector-buildings/triangulate"

const SHORTS_PER_VERTEX = BUILDING_VERTEX_BYTES / Int16Array.BYTES_PER_ELEMENT
const BUILDING_XY_SCALE = 4
const BUILDING_ALT_SCALE = 64

function vertexX(mesh: PackedBuildingMesh, index: number): number {
	return mesh.vertexUint16[index * SHORTS_PER_VERTEX]! / BUILDING_XY_SCALE
}

function vertexY(mesh: PackedBuildingMesh, index: number): number {
	return mesh.vertexUint16[index * SHORTS_PER_VERTEX + 1]! / BUILDING_XY_SCALE
}

function vertexAlt(mesh: PackedBuildingMesh, index: number): number {
	return mesh.vertexUint16[index * SHORTS_PER_VERTEX + 2]! / BUILDING_ALT_SCALE
}

function vertexNormalZ(mesh: PackedBuildingMesh, index: number): number {
	return mesh.vertexInt8[index * BUILDING_VERTEX_BYTES + 10]! / 127
}

function roofTriangleAreaSum(mesh: PackedBuildingMesh): number {
	let area = 0

	for (let i = 0; i < mesh.indexCount; i += 3) {
		const a = mesh.indices[i]!
		const b = mesh.indices[i + 1]!
		const c = mesh.indices[i + 2]!

		// Count upward-facing roof triangles only (normal.z > 0.5).
		if (vertexNormalZ(mesh, a) <= 0.5) continue

		const ax = vertexX(mesh, a)
		const ay = vertexY(mesh, a)
		const bx = vertexX(mesh, b)
		const by = vertexY(mesh, b)
		const cx = vertexX(mesh, c)
		const cy = vertexY(mesh, c)

		area += 0.5 * Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay))
	}

	return area
}

const WHITE: readonly [number, number, number] = [1, 1, 1]

describe("appendExtrudedPolygon", () => {
	test("extrudes a convex rectangle with wall quads, two roof triangles, and 16-byte packed vertices", () => {
		const mesh = createPackedBuildingMesh()

		const outer = [
			[-74.01, 40.71],
			[-74.009, 40.71],
			[-74.009, 40.7105],
			[-74.01, 40.7105],
			[-74.01, 40.71],
		]

		// Tile (4823, 6160) at z14 (`scale = 16384`) covers Lower Manhattan around (-74.01, 40.71).
		appendExtrudedPolygon(mesh, {
			rings: [outer],
			tx: 4823,
			ty: 6160,
			scale: 16_384,
			baseM: 0,
			topM: 30,
			wallRGB: WHITE,
			roofRGB: WHITE,
			groupID: 42,
		})

		// 4 wall quads (8 tris) + 2 roof tris = 10 tris = 30 indices.
		expect(mesh.indexCount).toBe(30)
		expect(roofTriangleAreaSum(mesh)).toBeGreaterThan(0)

		const finalized = finalizePackedBuildingMesh(mesh)
		expect(finalized.vertices.byteLength).toBe(mesh.vertexCount * BUILDING_VERTEX_BYTES)
		expect(finalized.usesUint16Indices).toBe(true)
		expect(finalized.indices).toBeInstanceOf(Uint16Array)
		expect(vertexAlt(mesh, mesh.vertexCount - 1)).toBeCloseTo(30, 1)
	})

	test("extrudes a concave L-shaped footprint and courtyard hole with exact net roof area ratio", () => {
		const squareMesh = createPackedBuildingMesh()
		const courtyardMesh = createPackedBuildingMesh()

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

		// Tile (1024, 1023) at z11 (`scale = 2048`) holds `(0.005, 0.005)` inside tile bounds.
		appendExtrudedPolygon(squareMesh, {
			rings: [outer],
			tx: 1024,
			ty: 1023,
			scale: 2048,
			baseM: 0,
			topM: 20,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		appendExtrudedPolygon(courtyardMesh, {
			rings: [outer, hole],
			tx: 1024,
			ty: 1023,
			scale: 2048,
			baseM: 0,
			topM: 20,
			wallRGB: WHITE,
			roofRGB: WHITE,
		})

		const fullArea = roofTriangleAreaSum(squareMesh)
		const netArea = roofTriangleAreaSum(courtyardMesh)

		// A centered 40% x 40% courtyard leaves 84% of the outer roof area.
		expect(netArea / fullArea).toBeCloseTo(0.84, 2)
	})

	test("clips tile-crossing polygons to tile bounds without emitting clipped boundary walls and keeps screen-space CCW roof winding", () => {
		const mesh = createPackedBuildingMesh()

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
		expect(mesh.indexCount).toBe(24)

		for (let i = 0; i < mesh.vertexCount; i++) {
			expect(vertexX(mesh, i)).toBeGreaterThanOrEqual(-0.001)
			expect(vertexX(mesh, i)).toBeLessThanOrEqual(8192.001)
		}

		// Every roof triangle is screen-space CCW (`cross2_tileXY < 0` because tile +y points south).
		for (let i = 0; i < mesh.indexCount; i += 3) {
			const a = mesh.indices[i]!
			const b = mesh.indices[i + 1]!
			const c = mesh.indices[i + 2]!

			if (vertexNormalZ(mesh, a) <= 0.5) continue

			const crossTile =
				(vertexX(mesh, b) - vertexX(mesh, a)) * (vertexY(mesh, c) - vertexY(mesh, a)) -
				(vertexY(mesh, b) - vertexY(mesh, a)) * (vertexX(mesh, c) - vertexX(mesh, a))

			expect(crossTile).toBeLessThan(0)
		}
	})
})

describe("resolveBuildingColors", () => {
	test("follows facade, roof, commercial_tint, district, and base fallback precedence", () => {
		expect(resolveBuildingColors({}).wall).toEqual(hexToLinearRGB(GuideMapPalette.building))
		expect(resolveBuildingColors({ district: 3 }).wall).toEqual(hexToLinearRGB(GuideMapPalette.buildingDistricts[3]!))

		expect(resolveBuildingColors({ district: 3, commercial_tint: 2 }).wall).toEqual(
			hexToLinearRGB(GuideMapPalette.buildingCommercial[2]!)
		)

		const tower = resolveBuildingColors({ facade_color: "#8085A2", roof_color: "#DEDCDB", commercial_tint: 2 })
		expect(tower.wall).not.toEqual(tower.roof)
	})
})
