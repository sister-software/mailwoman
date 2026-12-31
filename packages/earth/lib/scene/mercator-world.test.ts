// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld } from "#scene/mercator-world"

function mockMap(options: { lng: number; lat: number; zoom: number; pitch: number; bearing: number }) {
	return {
		getCenter: () => ({ lng: options.lng, lat: options.lat }),
		getZoom: () => options.zoom,
		getPitch: () => options.pitch,
		getBearing: () => options.bearing,
		getCanvas: () => ({ clientHeight: 800 }),
	}
}

describe("cameraMercatorPosition", () => {
	test("places an unpitched camera directly above the target center", () => {
		const [tx, ty] = mercatorWorld(-73.969, 40.6602)
		const cam = cameraMercatorPosition(mockMap({ lng: -73.969, lat: 40.6602, zoom: 16, pitch: 0, bearing: 0 }), 0.64)

		expect(cam.x).toBeCloseTo(tx, 10)
		expect(cam.y).toBeCloseTo(ty, 10)
		expect(cam.altitudeMeters).toBeGreaterThan(200)
	})

	test("offsets a pitched camera south when facing north and west when facing east", () => {
		const [tx, ty] = mercatorWorld(-73.969, 40.6602)

		const northFacing = cameraMercatorPosition(
			mockMap({ lng: -73.969, lat: 40.6602, zoom: 17, pitch: 60, bearing: 0 }),
			0.64
		)

		expect(northFacing.x).toBeCloseTo(tx, 10)
		expect(northFacing.y).toBeGreaterThan(ty)

		const eastFacing = cameraMercatorPosition(
			mockMap({ lng: -73.969, lat: 40.6602, zoom: 17, pitch: 60, bearing: 90 }),
			0.64
		)

		expect(eastFacing.x).toBeLessThan(tx)
		expect(eastFacing.y).toBeCloseTo(ty, 10)
	})
})

describe("isTileBehindGlobeHorizon", () => {
	test("keeps front-hemisphere tiles visible and culls far-hemisphere tiles in globe projection", () => {
		// Camera directly above (lon=0, lat=0) -> plane normal (0, 0, 1), horizon at z >= 0.5.
		const plane: readonly [number, number, number, number] = [0, 0, 1, -0.5]
		const [frontX, frontY] = mercatorWorld(0, 0)
		const [backX, backY] = mercatorWorld(179, 0)
		const zoom = 4
		const scale = 2 ** zoom

		expect(isTileBehindGlobeHorizon(Math.floor(frontX * scale), Math.floor(frontY * scale), zoom, plane, 1)).toBe(false)
		expect(isTileBehindGlobeHorizon(Math.floor(backX * scale), Math.floor(backY * scale), zoom, plane, 1)).toBe(true)
		expect(isTileBehindGlobeHorizon(Math.floor(backX * scale), Math.floor(backY * scale), zoom, plane, 0)).toBe(false)
	})
})
