// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { createENUFrame, enuToGLTF, lngLatToENU, lngLatToTileXY, tileUnitToENU } from "./enu.ts"
import { writeGLB } from "./glb-writer.ts"

describe("ENU projection and glTF 2.0 .glb writer", () => {
	test("projects origin to zero and measures local metric east/north distances accurately", () => {
		const frame = createENUFrame({ latDeg: 40.7527, lonDeg: -73.9772, elevationMeters: 0 })
		const [ox, oy, oz] = lngLatToENU(-73.9772, 40.7527, 0, frame)

		expect(Math.abs(ox)).toBeLessThan(1e-6)
		expect(Math.abs(oy)).toBeLessThan(1e-6)
		expect(Math.abs(oz)).toBeLessThan(1e-6)

		// A 0.001 deg north step is ~111.05 m.
		// A 0.001 deg east step at 40.75 deg N is ~84.3 m.
		const [eNorth, nNorth, uNorth] = lngLatToENU(-73.9772, 40.7537, 25, frame)
		expect(Math.abs(eNorth)).toBeLessThan(0.05)
		expect(nNorth).toBeGreaterThan(110.5)
		expect(nNorth).toBeLessThan(111.5)
		expect(uNorth).toBeCloseTo(25, 1)

		const [eEast, nEast] = lngLatToENU(-73.9762, 40.7527, 0, frame)
		expect(eEast).toBeGreaterThan(83.5)
		expect(eEast).toBeLessThan(85)
		expect(Math.abs(nEast)).toBeLessThan(0.05)

		// Tile coordinate round-trip stays within tile extent around origin.
		const tile = lngLatToTileXY(-73.9772, 40.7527, 14)
		const centerPt = tileUnitToENU(14, tile.x, tile.y, 4096, 4096, 10, frame, 8192)
		expect(Math.hypot(centerPt[0], centerPt[1])).toBeLessThan(2000)
		expect(centerPt[2]).toBeCloseTo(10, 0)
	})

	test("converts ENU Z-up to right-handed glTF Y-up", () => {
		expect(enuToGLTF(10, 20, 30)).toEqual([10, 30, -20])
	})

	test("writes a 4-byte aligned binary glTF 2.0 container with named materials, custom attributes, and camera", () => {
		const glb = writeGLB({
			materials: [
				{ name: "Wall", baseColorFactor: [0.9, 0.88, 0.85, 1] },
				{ name: "Glass_Bay", baseColorFactor: [0.35, 0.45, 0.6, 1], roughnessFactor: 0.12 },
			],
			nodes: [
				{
					name: "Building_Sandbox_Block",
					primitives: [
						{
							materialIndex: 0,
							positions: new Float32Array([0, 0, 0, 10, 0, 0, 10, 15, 0]),
							normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
							colors: new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
							indices: new Uint32Array([0, 1, 2]),
							customAttributes: [{ name: "_HEIGHT_M", type: "SCALAR", values: new Float32Array([15, 15, 15]) }],
						},
					],
				},
				{
					name: "Earth_Camera",
					translation: [0, 80, 120],
					camera: { name: "Earth_Camera", yfovRad: 0.64, aspectRatio: 16 / 9, znear: 0.5, zfar: 10_000 },
				},
			],
		})

		expect(glb.byteLength % 4).toBe(0)
		const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
		// Magic "glTF", version 2, total length.
		expect(view.getUint32(0, true)).toBe(0x46_54_6c_67)
		expect(view.getUint32(4, true)).toBe(2)
		expect(view.getUint32(8, true)).toBe(glb.byteLength)

		const jsonLen = view.getUint32(12, true)
		expect(view.getUint32(16, true)).toBe(0x4e_4f_53_4a)
		const jsonText = new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))

		const doc = parseJSONStrict(jsonText) as {
			asset: { version: string }
			materials: Array<{ name: string }>
			meshes: Array<{ primitives: Array<{ attributes: Record<string, number> }> }>
			cameras: Array<{ name: string }>
		}

		expect(doc.asset.version).toBe("2.0")
		expect(doc.materials.map((m) => m.name)).toEqual(["Wall", "Glass_Bay"])
		expect(doc.meshes[0]?.primitives[0]?.attributes._HEIGHT_M).toBeTypeOf("number")
		expect(doc.cameras[0]?.name).toBe("Earth_Camera")

		const binHeaderOffset = 20 + jsonLen
		expect(view.getUint32(binHeaderOffset + 4, true)).toBe(0x00_4e_49_42)
	})
})
