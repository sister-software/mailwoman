// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LOOK_PRESETS, LookPresetName } from "@mailwoman/cartographer/look"
import { describe, expect, test } from "vitest"

import { buildSceneMeta, computeEarthCameraGLTF, parseEarthPermalink } from "./camera.ts"
import { decodeTerrariumPNG } from "./terrarium.ts"

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const TERRARIUM_OFFSET = 32_768

async function encodeTerrariumPNG(width: number, height: number, elevations: Float32Array): Promise<Uint8Array> {
	const stride = width * 3
	const raw = new Uint8Array(height * (stride + 1))

	for (let y = 0; y < height; y++) {
		const dstRow = y * (stride + 1)
		raw[dstRow] = 0

		for (let x = 0; x < width; x++) {
			const elev = elevations[y * width + x]! + TERRARIUM_OFFSET
			const clamped = Math.max(0, Math.min(65_535.996, elev))
			const r = Math.floor(clamped / 256)
			const rem = clamped - r * 256
			const g = Math.floor(rem)
			const b = Math.round((rem - g) * 256) & 0xff
			const off = dstRow + 1 + x * 3
			raw[off] = r & 0xff
			raw[off + 1] = g & 0xff
			raw[off + 2] = b
		}
	}

	const deflated = new Uint8Array(
		await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer()
	)

	const crcTable = new Uint32Array(256)

	for (let n = 0; n < 256; n++) {
		let c = n

		for (let k = 0; k < 8; k++) {
			c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
		}

		crcTable[n] = c >>> 0
	}

	const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
		const out = new Uint8Array(12 + data.byteLength)
		const view = new DataView(out.buffer)
		view.setUint32(0, data.byteLength, false)

		for (let i = 0; i < 4; i++) {
			out[4 + i] = type.charCodeAt(i)
		}

		out.set(data, 8)

		let crc = 0xff_ff_ff_ff

		for (let i = 4; i < 8 + data.byteLength; i++) {
			crc = crcTable[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8)
		}

		view.setUint32(8 + data.byteLength, (crc ^ 0xff_ff_ff_ff) >>> 0, false)

		return out
	}

	const ihdr = new Uint8Array(13)
	const ihdrView = new DataView(ihdr.buffer)
	ihdrView.setUint32(0, width, false)
	ihdrView.setUint32(4, height, false)
	ihdr[8] = 8
	ihdr[9] = 2

	const parts = [
		new Uint8Array(PNG_SIGNATURE),
		makeChunk("IHDR", ihdr),
		makeChunk("IDAT", deflated),
		makeChunk("IEND", new Uint8Array(0)),
	]

	const total = parts.reduce((sum, p) => sum + p.byteLength, 0)
	const png = new Uint8Array(total)
	let at = 0

	for (const part of parts) {
		png.set(part, at)
		at += part.byteLength
	}

	return png
}

describe("Earth-to-Blender scene export codecs", () => {
	test("round-trips Terrarium PNG elevation tiles within 0.01 meters", async () => {
		const elevations = new Float32Array([0, 123.5, -45.25, 2847.75])
		const png = await encodeTerrariumPNG(2, 2, elevations)
		const decoded = await decodeTerrariumPNG(png)

		expect(decoded.width).toBe(2)
		expect(decoded.height).toBe(2)

		for (let i = 0; i < elevations.length; i++) {
			expect(Math.abs(decoded.elevations[i]! - elevations[i]!)).toBeLessThan(0.01)
		}
	})

	test("parses Earth permalink coordinates and zoom", () => {
		expect(parseEarthPermalink("https://earth.mailwoman.post/@40.7527,-73.9772,16.5z")).toEqual({
			lat: 40.7527,
			lon: -73.9772,
			zoom: 16.5,
		})

		expect(parseEarthPermalink("https://earth.mailwoman.post/")).toBeNull()
	})

	test("computes ENU camera position, glTF quaternion, and scene.meta.json v1 sidecar", () => {
		const cameraInput = {
			lat: 40.7527,
			lon: -73.9772,
			zoom: 16,
			pitchDeg: 60,
			bearingDeg: 90,
			verticalFOVDeg: 35,
			aspectRatio: 16 / 9,
		}

		const cam = computeEarthCameraGLTF(cameraInput)
		// Camera heading 90 deg (looking east) sits west of the origin (negative east coordinate) and above ground.
		expect(cam.positionENU[0]).toBeLessThan(-100)
		expect(Math.abs(cam.positionENU[1])).toBeLessThan(1e-4)
		expect(cam.positionENU[2]).toBeGreaterThan(50)
		expect(cam.camera.yfovRad).toBeCloseTo((35 * Math.PI) / 180, 5)

		const qLen = Math.hypot(cam.rotation[0], cam.rotation[1], cam.rotation[2], cam.rotation[3])
		expect(qLen).toBeCloseTo(1, 5)

		const meta = buildSceneMeta({
			cameraInput,
			positionENU: cam.positionENU,
			targetENU: cam.targetENU,
			look: LOOK_PRESETS[LookPresetName.GuideDay],
			attributions: [
				{
					layer: "basemap",
					source: "OpenStreetMap",
					license: "ODbL-1.0",
					creditText: "© OpenStreetMap contributors",
				},
			],
		})

		expect(meta.schemaVersion).toBe(1)
		expect(meta.origin.frame).toBe("ENU_Z_UP_METERS")
		expect(meta.camera.pitchDeg).toBe(60)
		expect(meta.attributions).toHaveLength(1)
	})
})
