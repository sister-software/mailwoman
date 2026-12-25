// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LOOK_PRESETS, LookPresetName } from "@mailwoman/cartographer/look"
import { describe, expect, test } from "vitest"

import { buildSceneMeta, computeEarthCameraGLTF, parseEarthPermalink } from "./camera.ts"
import { decodeTerrariumPNG, encodeTerrariumPNG } from "./terrarium.ts"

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
