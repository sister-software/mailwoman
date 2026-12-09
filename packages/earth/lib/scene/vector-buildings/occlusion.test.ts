// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import { hexRGB } from "#scene/meshes"
import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	firstSightlineBuildingCutoff,
	groundUnsupportedBuildingParts,
	pitchAccordionFactor,
	pitchLabelOpacity,
	resolveBlockBuildingColors,
} from "#scene/vector-buildings/occlusion"

const COMMERCIAL_RGBS = GuideMapPalette.buildingCommercial.map(hexRGB)
const BASE_RGB = hexRGB(GuideMapPalette.building)

describe("resolveBlockBuildingColors", () => {
	test("promotes an untagged building nestled between commercial neighbors without adjacent collisions", () => {
		const candidates: BlockColorCandidate[] = [
			{
				minX: 0,
				minY: 0,
				maxX: 10,
				maxY: 10,
				hasExplicitColor: false,
				commercialTint: 0,
				districtTint: null,
				wall: COMMERCIAL_RGBS[0]!,
				roof: COMMERCIAL_RGBS[0]!,
			},
			{
				minX: 11,
				minY: 0,
				maxX: 21,
				maxY: 10,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
			},
			{
				minX: 22,
				minY: 0,
				maxX: 32,
				maxY: 10,
				hasExplicitColor: false,
				commercialTint: 1,
				districtTint: null,
				wall: COMMERCIAL_RGBS[1]!,
				roof: COMMERCIAL_RGBS[1]!,
			},
		]

		const resolved = resolveBlockBuildingColors(candidates, 1)

		expect(resolved[1]!.wall).not.toEqual(BASE_RGB)
		expect(resolved[1]!.wall).not.toEqual(resolved[0]!.wall)
		expect(resolved[1]!.wall).not.toEqual(resolved[2]!.wall)
	})
})

describe("pitchAccordionFactor and flat-angle sightline clearance", () => {
	test("compacts buildings below 8 degrees so tall towers clear the sightline ray in flat view", () => {
		expect(pitchAccordionFactor(0)).toBe(0)
		expect(pitchAccordionFactor(8)).toBe(0)
		expect(pitchAccordionFactor(20)).toBeGreaterThan(0)
		expect(pitchAccordionFactor(20)).toBeLessThan(0.5)
		expect(pitchAccordionFactor(40)).toBe(1)

		const tower: BuildingOcclusionPrism = {
			minX: 0.4,
			minY: 0.4,
			maxX: 0.6,
			maxY: 0.6,
			baseM: 0,
			topM: 100,
			ring: new Float64Array([0.4, 0.4, 0.6, 0.4, 0.6, 0.6, 0.4, 0.6]),
		}

		// At full pitch (pitchExpand = 1), the 100 m tower intersects the sightline ray at 57 m altitude.
		expect(firstSightlineBuildingCutoff(0.5, 0.9, 120, 0.5, 0.35, 6, [tower], 1)).toBeGreaterThan(0)
		// At flat pitch (pitchExpand = 0), the compacted relief (< 6.2 m) stays well below the camera ray.
		expect(firstSightlineBuildingCutoff(0.5, 0.9, 120, 0.5, 0.35, 6, [tower], 0)).toBe(0)
	})
})

describe("groundUnsupportedBuildingParts", () => {
	test("grounds an orphaned high-altitude tower shaft while keeping stacked penthouses and supported parts elevated", () => {
		const parts = [
			{ minX: 0, minY: 0, maxX: 10, maxY: 10, baseM: 46.4, topM: 78.3 },
			{ minX: 2, minY: 2, maxX: 8, maxY: 8, baseM: 78.3, topM: 85.3 },
			{ minX: 50, minY: 50, maxX: 60, maxY: 60, baseM: 0, topM: 25 },
			{ minX: 51, minY: 51, maxX: 59, maxY: 59, baseM: 25, topM: 42 },
		]

		groundUnsupportedBuildingParts(parts)

		expect(parts[0]!.baseM).toBe(0)
		expect(parts[1]!.baseM).toBe(78.3)
		expect(parts[2]!.baseM).toBe(0)
		expect(parts[3]!.baseM).toBe(25)
	})
})

describe("firstSightlineBuildingCutoff", () => {
	test("terminates sightline dithering before the second building along the camera ray", () => {
		const front: BuildingOcclusionPrism = {
			minX: 0.4,
			minY: 0.6,
			maxX: 0.6,
			maxY: 0.7,
			baseM: 0,
			topM: 120,
			ring: new Float64Array([0.4, 0.6, 0.6, 0.6, 0.6, 0.7, 0.4, 0.7]),
		}

		const behind: BuildingOcclusionPrism = {
			minX: 0.4,
			minY: 0.35,
			maxX: 0.6,
			maxY: 0.5,
			baseM: 0,
			topM: 120,
			ring: new Float64Array([0.4, 0.35, 0.6, 0.35, 0.6, 0.5, 0.4, 0.5]),
		}

		// Camera at y = 0.9, alt = 100 m looking north to target at y = 0.2, alt = 6 m.
		// Front wall hits at y = 0.7 (t = 0.286) and exits at y = 0.6 (t = 0.429);
		// second building starts at y = 0.5 (t = 0.571).
		const cutoff = firstSightlineBuildingCutoff(0.5, 0.9, 100, 0.5, 0.2, 6, [front, behind])
		expect(cutoff).toBeGreaterThan(0.42)
		expect(cutoff).toBeLessThan(0.57)
	})
})

describe("pitchLabelOpacity", () => {
	test("keeps full opacity in flat views and requires higher zoom once camera pitch raises 3D buildings", () => {
		// Flat view (pitch <= 10 deg) leaves labels visible at standard zoom levels.
		expect(pitchLabelOpacity(16, 0, 18.2, 18.8)).toBe(1)
		expect(pitchLabelOpacity(17.4, 10, 18.2, 18.8)).toBe(1)

		// Fully pitched view (pitch >= 30 deg) hides dense POIs below the pitched zoom floor,
		// fades them in across [startZoom, endZoom], and restores full opacity at street zoom.
		expect(pitchLabelOpacity(17.4, 45, 18.2, 18.8)).toBe(0)
		expect(pitchLabelOpacity(18.5, 45, 18.2, 18.8)).toBeCloseTo(0.5, 5)
		expect(pitchLabelOpacity(19, 45, 18.2, 18.8)).toBe(1)

		// Mid-pitch transition blends smoothly between flat and pitched visibility.
		const midPitch = pitchLabelOpacity(17.4, 20, 18.2, 18.8)
		expect(midPitch).toBeGreaterThan(0)
		expect(midPitch).toBeLessThan(1)
	})
})
