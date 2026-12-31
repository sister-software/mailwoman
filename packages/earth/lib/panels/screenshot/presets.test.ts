// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	AspectPreset,
	buildScreenshotFilename,
	CompositionGuide,
	computeCropRect,
	computeOutputDimensions,
	formatCameraReadout,
	guideLineFractions,
} from "#panels/screenshot/presets"

describe("computeCropRect", () => {
	it("fills the full viewport for the free preset regardless of padding", () => {
		expect(computeCropRect(1280, 800, AspectPreset.Free, 24)).toEqual({
			x: 0,
			y: 0,
			width: 1280,
			height: 800,
		})
	})

	it("centers a 16:9 crop inside a taller 1280x800 viewport", () => {
		const crop = computeCropRect(1280, 800, AspectPreset.Widescreen)

		expect(crop.width).toBe(1280)
		expect(crop.height).toBe(720)
		expect(crop.x).toBe(0)
		expect(crop.y).toBe(40)
	})

	it("centers a 9:16 portrait crop inside a wide viewport with padding", () => {
		const crop = computeCropRect(1280, 800, AspectPreset.Portrait, 20)

		expect(crop.height).toBe(760)
		expect(crop.width).toBe(Math.round((760 * 9) / 16))
		expect(crop.y).toBe(20)
		expect(crop.x).toBe(Math.round((1280 - crop.width) / 2))
	})

	it("produces a square crop for 1:1", () => {
		const crop = computeCropRect(1000, 600, AspectPreset.Square)

		expect(crop).toEqual({ x: 200, y: 0, width: 600, height: 600 })
	})

	it("returns a zero rect when the viewport is empty", () => {
		expect(computeCropRect(0, 800, AspectPreset.Widescreen)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
	})
})

describe("computeOutputDimensions", () => {
	it("scales crop CSS dimensions by the chosen multiplier", () => {
		const crop = computeCropRect(1280, 800, AspectPreset.Widescreen)

		expect(computeOutputDimensions(crop, 1)).toEqual({ width: 1280, height: 720 })
		expect(computeOutputDimensions(crop, 2)).toEqual({ width: 2560, height: 1440 })
	})
})

describe("guideLineFractions", () => {
	it("returns thirds and golden-ratio fractions", () => {
		expect(guideLineFractions(CompositionGuide.Thirds)).toEqual([1 / 3, 2 / 3])

		const golden = guideLineFractions(CompositionGuide.Golden)

		expect(golden).toHaveLength(2)
		expect(golden[0]!).toBeCloseTo(0.381966, 5)
		expect(golden[1]!).toBeCloseTo(0.618034, 5)
		expect(golden[0]! + golden[1]!).toBeCloseTo(1, 10)
	})

	it("returns no grid lines for none and crosshair", () => {
		expect(guideLineFractions(CompositionGuide.None)).toEqual([])
		expect(guideLineFractions(CompositionGuide.Crosshair)).toEqual([])
	})
})

describe("camera formatting", () => {
	const camera = { lat: 35.6762, lon: 139.6503, zoom: 14.25, pitch: 45.4, bearing: -18.6 }

	it("formats lat, lon, zoom, pitch, bearing, and optional aerial elevation", () => {
		expect(formatCameraReadout(camera)).toBe("35.6762, 139.6503 · z14.25 · 45° pitch · -19° bearing")

		expect(formatCameraReadout({ ...camera, elevationM: 180 })).toBe(
			"35.6762, 139.6503 · z14.25 · 45° pitch · -19° bearing · 180 m"
		)
	})

	it("builds a safe PNG filename with aspect slug", () => {
		expect(buildScreenshotFilename(camera, AspectPreset.Widescreen)).toBe(
			"mailwoman-earth-35.6762_139.6503-z14.3-16x9.png"
		)

		expect(buildScreenshotFilename(camera, AspectPreset.Free)).toBe("mailwoman-earth-35.6762_139.6503-z14.3-free.png")
	})
})
