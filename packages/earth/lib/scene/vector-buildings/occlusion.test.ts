// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import { hexRGB } from "#scene/meshes"
import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	isLabelOccludedByBuildings,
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
