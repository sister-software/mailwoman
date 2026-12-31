// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { expandFoliageModelToGeometry, FoliageArchetypeID } from "#scene/trees/foliage-pack"
import { normalizeFoliageGLB } from "#scene/trees/glb-normalize"

function buildTestGLB(gltf: Record<string, unknown>, bin: Uint8Array): Uint8Array {
	const jsonRaw = new TextEncoder().encode(stringifyJSON(gltf))
	const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4
	const jsonLength = jsonRaw.byteLength + jsonPad
	const binPad = (4 - (bin.byteLength % 4)) % 4
	const binLength = bin.byteLength + binPad
	const total = 12 + 8 + jsonLength + 8 + binLength
	const out = new Uint8Array(total)
	const view = new DataView(out.buffer)

	view.setUint32(0, 0x46_54_6c_67, true)
	view.setUint32(4, 2, true)
	view.setUint32(8, total, true)
	view.setUint32(12, jsonLength, true)
	view.setUint32(16, 0x4e_4f_53_4a, true)
	out.set(jsonRaw, 20)
	out.fill(0x20, 20 + jsonRaw.byteLength, 20 + jsonLength)

	const binChunk = 20 + jsonLength
	view.setUint32(binChunk, binLength, true)
	view.setUint32(binChunk + 4, 0x00_4e_49_42, true)
	out.set(bin, binChunk + 8)

	return out
}

describe("normalizeFoliageGLB", () => {
	it("normalizes a minimal GLB without NORMAL attributes and expands to GPU geometry", () => {
		const positions = new Float32Array([0, 0, 0, 2, 0, 0, 1, 4, 0])

		const glb = buildTestGLB(
			{
				accessors: [{ bufferView: 0, componentType: 5126, count: 3 }],
				bufferViews: [{ byteOffset: 0, byteLength: positions.byteLength }],
				materials: [{ name: "green" }],
				meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
				nodes: [{ name: "canopy", mesh: 0 }],
			},
			new Uint8Array(positions.buffer)
		)

		const { model, stats } = normalizeFoliageGLB(FoliageArchetypeID.Cypress, "cypress", glb)

		expect(stats.vertexCount).toBe(3)
		expect(stats.triangleCount).toBe(1)
		expect(stats.naturalAspect).toBeCloseTo(0.5, 2)

		const geometry = expandFoliageModelToGeometry(model)

		expect(geometry.bodyIndexCount).toBe(3)
		expect(geometry.shadowIndexCount).toBeGreaterThan(0)
	})

	it("rotates authored normals in the same direction as node positions and keeps UV-split normals aligned", () => {
		// Two triangles share an edge in glTF Y-up space, duplicated at the shared vertices as a UV split.
		// The first triangle lies in the XY plane facing +Z.
		// The second triangle folds back sharply while both split copies store the same local +Z normal.
		const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, -0.2, 0.5, -1])

		const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, -0.98, 0, -0.2])

		const bin = new Uint8Array(positions.byteLength + normals.byteLength)
		bin.set(new Uint8Array(positions.buffer), 0)
		bin.set(new Uint8Array(normals.buffer), positions.byteLength)

		// Rotate +90 deg around glTF +Y: (x, y, z) -> (z, y, -x), so local +Z normal becomes +X.
		const halfAngle = Math.PI / 4

		const glb = buildTestGLB(
			{
				accessors: [
					{ bufferView: 0, componentType: 5126, count: 6 },
					{ bufferView: 1, componentType: 5126, count: 6 },
				],
				bufferViews: [
					{ byteOffset: 0, byteLength: positions.byteLength },
					{ byteOffset: positions.byteLength, byteLength: normals.byteLength },
				],
				materials: [{ name: "green.022" }, { name: "brown.014" }],
				meshes: [
					{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] },
					{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 1 }] },
				],
				nodes: [
					{ name: "canopy", mesh: 0, rotation: [0, Math.sin(halfAngle), 0, Math.cos(halfAngle)] },
					{ name: "vase-broadleaf_trunk", mesh: 1 },
				],
			},
			bin
		)

		const { model, stats } = normalizeFoliageGLB(FoliageArchetypeID.VaseBroadleaf, "vase-broadleaf", glb)
		const v0 = model.vertices[model.indices[0]!]!
		const v3 = model.vertices[model.indices[3]!]!

		// A +90 deg rotation around glTF +Y maps local +Z to glTF +X, and Z-up conversion keeps +X unchanged.
		expect(v0.nx).toBeCloseTo(1, 4)
		expect(v0.ny).toBeCloseTo(0, 4)
		expect(v0.nz).toBeCloseTo(0, 4)
		// Both UV-split copies keep identical outward normals and weld to one shared vertex.
		expect(model.indices[3]).toBe(model.indices[0])
		expect(model.indices[4]).toBe(model.indices[2])
		expect(stats.vertexCount).toBe(8)
		expect(stats.hasTrunk).toBe(true)
		expect(v3.nx).toBeCloseTo(v0.nx, 4)
		expect(v3.ny).toBeCloseTo(v0.ny, 4)
		expect(v3.nz).toBeCloseTo(v0.nz, 4)
	})

	it("rejects invalid magic and Draco-compressed primitives with clear errors", () => {
		expect(() => normalizeFoliageGLB(FoliageArchetypeID.Cypress, "cypress", new Uint8Array(32))).toThrow(
			/Invalid GLB header magic/u
		)

		const dracoGLB = buildTestGLB(
			{
				accessors: [{ bufferView: 0, componentType: 5126, count: 3 }],
				bufferViews: [{ byteOffset: 0, byteLength: 36 }],
				meshes: [
					{
						primitives: [
							{
								attributes: { POSITION: 0 },
								extensions: { KHR_draco_mesh_compression: { bufferView: 0 } },
							},
						],
					},
				],
				nodes: [{ mesh: 0 }],
			},
			new Uint8Array(36)
		)

		expect(() => normalizeFoliageGLB(FoliageArchetypeID.Cypress, "cypress", dracoGLB)).toThrow(/Draco/u)
	})
})
