// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { describe, expect, test } from "vitest"

import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	findSightlineOccluderAssembly,
	groundUnsupportedBuildingParts,
	pitchAccordionFactor,
	pitchLabelOpacity,
	resolveTileBuildingColorsAndGroups,
} from "#scene/vector-buildings/occlusion"

const COMMERCIAL_RGBS = GuideMapPalette.buildingCommercial.map(hexToLinearRGB)
const BASE_RGB = hexToLinearRGB(GuideMapPalette.building)

describe("resolveTileBuildingColorsAndGroups", () => {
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

		const { colors: resolved } = resolveTileBuildingColorsAndGroups(candidates, 1)

		expect(resolved[1]!.wall).not.toEqual(BASE_RGB)
		expect(resolved[1]!.wall).not.toEqual(resolved[0]!.wall)
		expect(resolved[1]!.wall).not.toEqual(resolved[2]!.wall)
	})

	test("gives touching building_part assemblies one uniform color while contrasting separate adjacent buildings", () => {
		const candidates: BlockColorCandidate[] = [
			{
				minX: 0,
				minY: 0,
				maxX: 40,
				maxY: 20,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
				featureKey: "gallery-main",
				isPart: true,
			},
			{
				minX: 15,
				minY: 20,
				maxX: 25,
				maxY: 24,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
				featureKey: "gallery-portico",
				isPart: true,
			},
			{
				minX: 18,
				minY: 8,
				maxX: 22,
				maxY: 12,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
				featureKey: "gallery-dome",
				isPart: true,
			},
			{
				minX: 42,
				minY: 0,
				maxX: 60,
				maxY: 20,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
				featureKey: "adjacent-rowhouse-a",
				isPart: false,
			},
			{
				minX: 60,
				minY: 0,
				maxX: 78,
				maxY: 20,
				hasExplicitColor: false,
				commercialTint: null,
				districtTint: null,
				wall: BASE_RGB,
				roof: BASE_RGB,
				featureKey: "adjacent-rowhouse-b",
				isPart: false,
			},
		]

		const { groupIDs: groups, colors: resolved } = resolveTileBuildingColorsAndGroups(candidates, 1)

		expect(groups[0]).toBeGreaterThan(0)
		expect(groups[1]).toBe(groups[0])
		expect(groups[2]).toBe(groups[0])
		expect(groups[3]).not.toBe(groups[0])
		expect(groups[4]).not.toBe(groups[3])

		expect(resolved[1]!.wall).toEqual(resolved[0]!.wall)
		expect(resolved[2]!.wall).toEqual(resolved[0]!.wall)
		expect(resolved[4]!.wall).not.toEqual(resolved[3]!.wall)
	})

	test("gives a tile-crossing multi-part building the same stone color across tiles with different part subsets", () => {
		const { colors: tileA } = resolveTileBuildingColorsAndGroups(
			[
				{
					minX: 0,
					minY: 10,
					maxX: 40,
					maxY: 30,
					hasExplicitColor: false,
					commercialTint: null,
					districtTint: null,
					wall: BASE_RGB,
					roof: BASE_RGB,
					featureKey: "999999",
					touchesTileEdge: true,
					isPart: true,
				},
				{
					minX: 10,
					minY: 30,
					maxX: 20,
					maxY: 35,
					hasExplicitColor: false,
					commercialTint: null,
					districtTint: null,
					wall: BASE_RGB,
					roof: BASE_RGB,
					featureKey: "100001",
					touchesTileEdge: false,
					isPart: true,
				},
			],
			1
		)

		const { colors: tileB } = resolveTileBuildingColorsAndGroups(
			[
				{
					minX: 0,
					minY: 10,
					maxX: 40,
					maxY: 30,
					hasExplicitColor: false,
					commercialTint: null,
					districtTint: null,
					wall: BASE_RGB,
					roof: BASE_RGB,
					featureKey: "999999",
					touchesTileEdge: true,
					isPart: true,
				},
			],
			1
		)

		expect(tileA[0]!.wall).toEqual(tileB[0]!.wall)
		expect(tileA[1]!.wall).toEqual(tileB[0]!.wall)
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
			groupID: 101,
		}

		// At full pitch (pitchExpand = 1) within 110 m, the 100 m tower dissolves uniformly.
		const pitched = findSightlineOccluderAssembly({
			camX: 0.5,
			camY: 0.9,
			camAltM: 120,
			targetX: 0.5,
			targetY: 0.35,
			targetAltM: 6,
			prisms: [tower],
			metersPerMercator: 200,
			sightlineWeight: 1,
			pitchExpand: 1,
		})

		expect(pitched.groupIDs[0]).toBe(101)
		expect(pitched.alpha).toBeLessThan(0.85)

		// At flat pitch (pitchExpand = 0), compacted relief stays below the sightline ray.
		const flat = findSightlineOccluderAssembly({
			camX: 0.5,
			camY: 0.9,
			camAltM: 120,
			targetX: 0.5,
			targetY: 0.35,
			targetAltM: 6,
			prisms: [tower],
			metersPerMercator: 200,
			sightlineWeight: 1,
			pitchExpand: 0,
		})

		expect(flat.groupIDs[0]).toBe(0)
		expect(flat.alpha).toBe(1)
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

describe("findSightlineOccluderAssembly", () => {
	test("collects every touching building_part of the frontmost assembly while leaving the building behind solid", () => {
		const frontMain: BuildingOcclusionPrism = {
			minX: 0.4,
			minY: 0.6,
			maxX: 0.6,
			maxY: 0.7,
			baseM: 0,
			topM: 120,
			ring: new Float64Array([0.4, 0.6, 0.6, 0.6, 0.6, 0.7, 0.4, 0.7]),
			groupID: 201,
			isPart: true,
		}

		// A corner turret on a neighboring tile (different tile-local group id) touching the front building.
		const frontTurret: BuildingOcclusionPrism = {
			minX: 0.6,
			minY: 0.6,
			maxX: 0.63,
			maxY: 0.63,
			baseM: 0,
			topM: 130,
			ring: new Float64Array([0.6, 0.6, 0.63, 0.6, 0.63, 0.63, 0.6, 0.63]),
			groupID: 202,
			isPart: true,
		}

		const behind: BuildingOcclusionPrism = {
			minX: 0.4,
			minY: 0.35,
			maxX: 0.6,
			maxY: 0.5,
			baseM: 0,
			topM: 120,
			ring: new Float64Array([0.4, 0.35, 0.6, 0.35, 0.6, 0.5, 0.4, 0.5]),
			groupID: 303,
			isPart: false,
		}

		const result = findSightlineOccluderAssembly({
			camX: 0.5,
			camY: 0.9,
			camAltM: 100,
			targetX: 0.5,
			targetY: 0.2,
			targetAltM: 6,
			prisms: [frontMain, frontTurret, behind],
			metersPerMercator: 200,
			sightlineWeight: 1,
			pitchExpand: 1,
		})

		expect(result.groupIDs).toContain(201)
		expect(result.groupIDs).toContain(202)
		expect(result.groupIDs).not.toContain(303)
		expect(result.alpha).toBeLessThan(0.5)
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
