// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	BASE_MAX_PITCH_DEGREES,
	computeMapSceneHorizon,
	maxPitchForZoom,
	resolveSnappedPitch,
	STREET_MAX_PITCH_DEGREES,
} from "#scene/horizon-haze/pitch"

function mockCamera(options: {
	readonly zoom: number
	readonly pitch: number
	readonly fovDeg?: number
	readonly lat?: number
	readonly elevationM?: number
	readonly heightPx?: number
}) {
	return {
		getCenter: () => ({ lat: options.lat ?? 20.8 }),
		getZoom: () => options.zoom,
		getPitch: () => options.pitch,
		getVerticalFieldOfView: () => options.fovDeg ?? 36.87,
		getCenterElevation: () => options.elevationM ?? 0,
		getCanvas: () => ({ clientHeight: options.heightPx ?? 800 }),
	}
}

describe("horizon-haze pitch helpers", () => {
	test("caps pitch at 60 degrees through z14 and unlocks 80 degrees by z16", () => {
		expect(maxPitchForZoom(3)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(11.5)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(14)).toBe(BASE_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(15)).toBe(70)
		expect(maxPitchForZoom(16)).toBe(STREET_MAX_PITCH_DEGREES)
		expect(maxPitchForZoom(18.5)).toBe(STREET_MAX_PITCH_DEGREES)
	})

	test("places MapLibre's horizon above the viewport at 60 degrees default FOV and inside the upper half at 80 degrees", () => {
		const at60 = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 60 }))
		const at68 = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 68.6 }))
		const at80 = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 80 }))

		expect(at60.maplibreHorizonNdcY).toBeGreaterThan(1.4)
		expect(at68.maplibreHorizonNdcY).toBeCloseTo(1, 2)
		expect(at80.maplibreHorizonNdcY).toBeGreaterThan(0.4)
		expect(at80.maplibreHorizonNdcY).toBeLessThan(0.5)
	})

	test("disables horizon fog and culling on flat top-down views", () => {
		const flat = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 0 }))

		expect(flat.fogEndM).toBe(0)
		expect(flat.buildingCullDistM).toBe(0)
		expect(flat.treeCullDistM).toBe(0)
	})

	test("unifies horizon fog and culling across wide FOV, telephoto FOV, and camera elevation", () => {
		// Wide 60° FOV brings MapLibre's horizon onto the screen at 58° pitch, engaging fog before far-clip.
		const wide58 = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 58, fovDeg: 60 }))
		expect(wide58.maplibreHorizonNdcY).toBeLessThan(1)

		const wide = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 67, fovDeg: 60 }))

		expect(wide.fogEndM).toBeGreaterThan(0)
		expect(wide.fogEndM).toBeLessThan(wide.clipGroundDistM)
		expect(wide.buildingCullDistM).toBe(wide.fogEndM)
		expect(wide.treeCullDistM).toBe(wide.fogEndM)

		// Telephoto 15° FOV keeps the horizon off-screen at 70° pitch so foreground buildings are not culled.
		const tele = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 70, fovDeg: 15 }))

		expect(tele.maplibreHorizonNdcY).toBeGreaterThan(2)
		expect(tele.fogEndM).toBe(0)

		// Elevated 600 m street camera scales fog and cull bounds beyond viewport center ground distance.
		const elevated = computeMapSceneHorizon(mockCamera({ zoom: 17, pitch: 78, lat: 48.85, elevationM: 600 }))

		expect(elevated.fogStartM).toBeGreaterThan(elevated.centerGroundDistM)
		expect(elevated.buildingCullDistM).toBeGreaterThan(elevated.centerGroundDistM * 2)
		expect(elevated.treeCullDistM).toBeGreaterThan(elevated.centerGroundDistM * 1.5)

		// Overview z13.2 pitched sea-level views without an on-screen horizon leave building culling disabled.
		const overview = computeMapSceneHorizon(mockCamera({ zoom: 13.22, pitch: 45, lat: 40.71, heightPx: 1000 }))

		expect(overview.fogEndM).toBe(0)
		expect(overview.buildingCullDistM).toBe(0)
		expect(overview.buildingFadeStartM).toBe(0)

		// High-pitch sky horizon follows farZ past getMercatorHorizon so ground fog never ends before the sky.
		const highPitch = computeMapSceneHorizon(mockCamera({ zoom: 16.5, pitch: 78, lat: 40.76, heightPx: 900 }), {
			farZPx: 25_000,
		})

		expect(highPitch.skyHorizonNdcY).toBeGreaterThan(highPitch.maplibreHorizonNdcY)
		expect(highPitch.skyHorizonNdcY).toBeLessThan(Math.tan(12 * (Math.PI / 180)) / Math.tan(18.435 * (Math.PI / 180)))
	})

	test("snaps shallow pitches up to 30 degrees when tilting upward and down to 0 below 30 degrees", () => {
		// Upward tilt from flat ground snaps up to 30 degrees.
		expect(resolveSnappedPitch(0, 6)).toBe(30)
		expect(resolveSnappedPitch(0, 22)).toBe(30)
		expect(resolveSnappedPitch(10, 18)).toBe(30)

		// Micro-jitter near flat ground settles back to 0 degrees.
		expect(resolveSnappedPitch(0, 0.4)).toBe(0)
		expect(resolveSnappedPitch(0, 0.8)).toBe(0)
		expect(resolveSnappedPitch(0, 0)).toBeNull()

		// Dropping below 30 degrees from pitched views snaps flat to 0 degrees.
		expect(resolveSnappedPitch(45, 25)).toBe(0)
		expect(resolveSnappedPitch(30, 28)).toBe(0)
		expect(resolveSnappedPitch(20, 12)).toBe(0)

		// Pitches at or above 30 degrees remain unsnapped.
		expect(resolveSnappedPitch(0, 30)).toBeNull()
		expect(resolveSnappedPitch(45, 35)).toBeNull()
		expect(resolveSnappedPitch(0, 60)).toBeNull()
	})
})
