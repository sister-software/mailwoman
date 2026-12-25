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
