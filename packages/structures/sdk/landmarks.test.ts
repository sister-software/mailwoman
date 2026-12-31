// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { readGLB, writeGLB, type GLTFDocument } from "#glb"
import { readLandmarkMesh } from "#landmarks"
import { convertLandmarkModel } from "#sdk/landmarks"

/**
 * A GLB of two triangle primitives: one triangle under a node translated 10 up and scaled by 2,
 * and one triangle that repeats a vertex of the first in world space, under an untransformed node.
 */
function twoPrimitiveGLB(): Uint8Array {
	const first = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
	// (0, 10, 0) is the first triangle's first vertex after its node's transform.
	const second = new Float32Array([0, 10, 0, 2, 12, 0, -4, 30, 0])
	const binary = new Uint8Array(first.byteLength + second.byteLength)

	binary.set(new Uint8Array(first.buffer), 0)
	binary.set(new Uint8Array(second.buffer), first.byteLength)

	const document: GLTFDocument = {
		asset: { version: "2.0" },
		scenes: [{ nodes: [0, 1] }],
		nodes: [
			{ mesh: 0, translation: [0, 10, 0], scale: [2, 2, 2] },
			{ mesh: 1, children: [] },
		],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }],
		buffers: [{ byteLength: binary.byteLength }],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: first.byteLength },
			{ buffer: 0, byteOffset: first.byteLength, byteLength: second.byteLength },
		],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
			{ bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
		],
	}

	return writeGLB(document, binary)
}

describe("convertLandmarkModel", () => {
	it("applies node transforms, joins equal positions, and scales the result to the height with its base at zero", () => {
		const converted = convertLandmarkModel(twoPrimitiveGLB(), 40)

		expect(converted.sourcePrimitives).toBe(2)
		expect(converted.sourceVertices).toBe(6)
		expect(converted.vertices).toBe(5)
		expect(converted.triangles).toBe(2)
		// World heights run from 10 to 30, so the source is 20 tall and the scale is 2.
		expect(converted.sourceHeight).toBe(20)
		expect(converted.min).toEqual([-6, 0, 0])
		expect(converted.max).toEqual([6, 40, 0])

		const { document, binary } = readGLB(converted.glb)

		expect(document.meshes).toHaveLength(1)
		expect(document.meshes![0]!.primitives[0]!.attributes).toEqual({ POSITION: 0 })

		const positions = new Float32Array(binary.slice(0, 5 * 12).buffer)
		const indices = new Uint32Array(binary.slice(5 * 12, 5 * 12 + 6 * 4).buffer)

		// The horizontal center, x = -1, moves to the origin before the scale.
		expect(Array.from(positions.subarray(0, 3))).toEqual([2, 0, 0])
		expect([...indices]).toEqual([0, 1, 2, 0, 3, 4])
	})

	it("reads back through readLandmarkMesh with glTF's up axis as the map's z", () => {
		const mesh = readLandmarkMesh(convertLandmarkModel(twoPrimitiveGLB(), 40).glb)

		expect(mesh.positions).toHaveLength(15)
		expect(Math.max(...mesh.positions.filter((_, i) => i % 3 === 2))).toBe(40)
		expect([...mesh.indices]).toEqual([0, 1, 2, 0, 3, 4])
	})

	it("refuses a primitive that is not a triangle list", () => {
		const { document, binary } = readGLB(twoPrimitiveGLB())

		document.meshes![1]!.primitives[0]!.mode = 1

		expect(() => convertLandmarkModel(writeGLB(document, binary), 40)).toThrow(/mode 1/)
	})

	it("preserves asymmetric authoring origin, metric scale, normals, and per-primitive PBR colors in v2 mode", () => {
		// Asymmetric L-shaped two-material GLB: wing A at x in [0, 10], wing B at x in [10, 26] (copper green).
		const wingA = new Float32Array([0, 0, 0, 10, 0, 0, 0, 12, 0])
		const wingB = new Float32Array([10, 0, 0, 26, 0, 0, 10, 6, -4])
		const binary = new Uint8Array(wingA.byteLength + wingB.byteLength)

		binary.set(new Uint8Array(wingA.buffer), 0)
		binary.set(new Uint8Array(wingB.buffer), wingA.byteLength)

		const doc: GLTFDocument = {
			asset: { version: "2.0" },
			scenes: [{ nodes: [0] }],
			nodes: [{ mesh: 0 }],
			materials: [
				{ name: "Limestone", pbrMetallicRoughness: { baseColorFactor: [0.6, 0.55, 0.45, 1] } },
				{ name: "Copper", pbrMetallicRoughness: { baseColorFactor: [0.15, 0.5, 0.4, 1] } },
			],
			meshes: [
				{
					primitives: [
						{ attributes: { POSITION: 0 }, material: 0 },
						{ attributes: { POSITION: 1 }, material: 1 },
					],
				},
			],
			buffers: [{ byteLength: binary.byteLength }],
			bufferViews: [
				{ buffer: 0, byteOffset: 0, byteLength: wingA.byteLength },
				{ buffer: 0, byteOffset: wingA.byteLength, byteLength: wingB.byteLength },
			],
			accessors: [
				{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
				{ bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
			],
		}

		const converted = convertLandmarkModel(writeGLB(doc, binary), 999, {
			preserveMaterials: true,
			preserveOrigin: true,
			preserveScale: true,
		})

		// Origin [0, 0, 0] and metric coordinates survive without bbox recentering or rescaling.
		expect(converted.min).toEqual([0, 0, -4])
		expect(converted.max).toEqual([26, 12, 0])

		const mesh = readLandmarkMesh(converted.glb)

		expect(mesh.normals).toBeDefined()
		expect(mesh.colors).toBeDefined()

		// glTF (10, 6, -4) rotates to ENU (10, +4, 6).
		const hasRotatedPoint = Array.from({ length: mesh.positions.length / 3 }, (_, i) => [
			mesh.positions[i * 3],
			mesh.positions[i * 3 + 1],
			mesh.positions[i * 3 + 2],
		]).some(([x, y, z]) => x === 10 && y === 4 && z === 6)

		expect(hasRotatedPoint).toBe(true)

		// Distinct sRGB vertex colors survive for Limestone vs. Copper primitives.
		const uniqueColors = new Set(
			Array.from(
				{ length: mesh.colors!.length / 4 },
				(_, i) => `${mesh.colors![i * 4]},${mesh.colors![i * 4 + 1]},${mesh.colors![i * 4 + 2]}`
			)
		)

		expect(uniqueColors.size).toBe(2)
	})
})
