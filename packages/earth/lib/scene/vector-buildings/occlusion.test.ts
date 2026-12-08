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
	isLabelOccludedByBuildings,
	pitchAccordionFactor,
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

describe("isLabelOccludedByBuildings", () => {
	const tower: BuildingOcclusionPrism = {
		minX: 0.4,
		minY: 0.4,
		maxX: 0.6,
		maxY: 0.6,
		baseM: 0,
		topM: 100,
		ring: new Float64Array([0.4, 0.4, 0.6, 0.4, 0.6, 0.6, 0.4, 0.6]),
	}

	test("occludes a ground label behind a taller building along the camera sightline", () => {
		// Camera at y = 0.9, alt = 120 m looking north toward label at (0.5, 0.35, 0);
		// ray crosses tower front wall at y = 0.6 (t = 0.545, rayZ = 54.5 m <= 100 m).
		expect(isLabelOccludedByBuildings(0.5, 0.9, 120, 0.5, 0.35, [tower])).toBe(true)
	})

	test("keeps a label visible when the camera ray clears the roof or sits in front of the tower", () => {
		// Label in front of the tower (y = 0.75) is unobstructed.
		expect(isLabelOccludedByBuildings(0.5, 0.9, 120, 0.5, 0.75, [tower])).toBe(false)
		// High camera (alt = 400 m) sees over the 100 m roof to a label at y = 0.1 (rayZ = 150 m at back wall y = 0.4).
		expect(isLabelOccludedByBuildings(0.5, 0.9, 400, 0.5, 0.1, [tower])).toBe(false)
	})

	test("does not occlude a label anchored inside the building's own footprint", () => {
		expect(isLabelOccludedByBuildings(0.5, 0.9, 120, 0.5, 0.5, [tower])).toBe(false)
	})

	test("handles street-zoom Mercator coordinates (~1e-6 width) without epsilon underflow", () => {
		const x0 = 0.29441
		const y0 = 0.37582
		const w = 1e-6

		const manhattanTower: BuildingOcclusionPrism = {
			minX: x0,
			minY: y0,
			maxX: x0 + w,
			maxY: y0 + w,
			baseM: 0,
			topM: 180,
			ring: new Float64Array([x0, y0, x0 + w, y0, x0 + w, y0 + w, x0, y0 + w]),
		}

		expect(isLabelOccludedByBuildings(x0 + w * 0.5, y0 + w * 4, 200, x0 + w * 0.5, y0 - w, [manhattanTower])).toBe(true)
	})
})

describe("pitchAccordionFactor and flat-angle occlusion", () => {
	test("compacts buildings below 8 degrees so tall towers do not falsely occlude labels in flat view", () => {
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

		// At full pitch (pitchExpand = 1), the 100 m tower occludes the label behind it.
		expect(isLabelOccludedByBuildings(0.5, 0.9, 120, 0.5, 0.35, [tower], 1)).toBe(true)
		// At flat pitch (pitchExpand = 0), the compacted relief (< 6.2 m) stays well below the 54.5 m camera ray.
		expect(isLabelOccludedByBuildings(0.5, 0.9, 120, 0.5, 0.35, [tower], 0)).toBe(false)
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
