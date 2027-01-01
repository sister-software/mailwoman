// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LandmarkModelFormat, type Landmark } from "@mailwoman/structures/landmarks"
import { describe, expect, test } from "vitest"

import {
	collectLoadedLandmarkSuppressions,
	estimateLandmarkProjectedPixels,
	filterVisibleSuppressionAreas,
	resolveLandmarkElevationFromInputs,
	selectLandmarkLOD,
} from "#scene/landmarks/placement"
import { TERRAIN_MAX_ZOOM } from "#scene/terrain/exaggeration"

function makeLandmark(index: number, lon: number, lat: number, overrides: Partial<Landmark> = {}): Landmark {
	return {
		id: `landmark-${index}`,
		name: `Landmark ${index}`,
		wikidata: `Q${index}`,
		osm: `way/${index}`,
		anchor: [lon, lat],
		height: 30,
		yaw: 0,
		suppressRadius: 25,
		model: {
			format: LandmarkModelFormat.GLB,
			version: 2,
			source: "us-loc-habs-haer",
			sourceURL: "https://example.test/model.glb",
			path: `landmarks/landmark-${index}.glb`,
		},
		...overrides,
	}
}

describe("resolveLandmarkElevationFromInputs", () => {
	test("tracks Corcovado terrain elevation across z12-z13.4 and seats at sea-level offset from z13.5", () => {
		const corcovadoM = 710
		const pedestalOffsetM = 8

		expect(
			resolveLandmarkElevationFromInputs({
				zoom: 12.2,
				terrainActive: true,
				terrainElevationM: corcovadoM * 1.2,
				elevationOffsetM: pedestalOffsetM,
			})
		).toBeCloseTo(corcovadoM * 1.2 + pedestalOffsetM, 4)

		expect(
			resolveLandmarkElevationFromInputs({
				zoom: TERRAIN_MAX_ZOOM,
				terrainActive: true,
				terrainElevationM: corcovadoM * 0.1,
				elevationOffsetM: pedestalOffsetM,
			})
		).toBeCloseTo(corcovadoM * 0.1 + pedestalOffsetM, 4)

		// Once 3D terrain flattens at z13.5+, hilltop landmarks must not float 710 m above ground.
		expect(
			resolveLandmarkElevationFromInputs({
				zoom: 13.5,
				terrainActive: true,
				terrainElevationM: corcovadoM,
				elevationOffsetM: pedestalOffsetM,
			})
		).toBe(pedestalOffsetM)

		expect(
			resolveLandmarkElevationFromInputs({
				zoom: 16,
				terrainActive: false,
				terrainElevationM: corcovadoM,
				elevationOffsetM: 0,
			})
		).toBe(0)
	})
})

describe("collectLoadedLandmarkSuppressions", () => {
	test("view-culls past 32 global landmarks and restores base footprints when a landmark fails to load", () => {
		// Create 40 global landmarks: indices 0..34 far away in Europe, indices 35..39 in Manhattan.
		const allLandmarks: Landmark[] = []

		for (let i = 0; i < 35; i++) {
			allLandmarks.push(makeLandmark(i, 2.2 + i * 0.1, 48.8))
		}

		for (let i = 35; i < 40; i++) {
			const withID = i === 38 ? { suppressFeatureIDs: [961_210_724_739_124] } : {}
			allLandmarks.push(makeLandmark(i, -73.997 + (i - 35) * 0.002, 40.731, withID))
		}

		const manhattanBounds = { minLon: -74.02, maxLon: -73.97, minLat: 40.71, maxLat: 40.75 }
		// Simulate 39 loaded landmarks and landmark-39 failing with a 404 (excluded from loaded set).
		const loaded = allLandmarks.filter((entry) => entry.id !== "landmark-39")

		const result = collectLoadedLandmarkSuppressions(loaded, manhattanBounds, 32)

		// Landmark 38 (index > 32) suppresses by exact assembly ID without consuming a box slot.
		expect(result.assemblyIDs.has(961_210_724_739_124)).toBe(true)
		// Only the 3 loaded non-ID Manhattan landmarks (35, 36, 37) enter fallbackAreas.
		// Landmarks 0..34 are view-culled, and failed landmark-39 keeps its base footprint visible.
		expect(result.fallbackAreas).toHaveLength(3)
	})

	test("filterVisibleSuppressionAreas obeys the GPU slot cap after viewport culling", () => {
		const areas = Array.from({ length: 50 }, (_, i) => [i * 0.001, 40.7, i * 0.001 + 0.0005, 40.701] as const)
		const view = { minLon: 0.04, maxLon: 0.05, minLat: 40.69, maxLat: 40.71 }
		const visible = filterVisibleSuppressionAreas(areas, view, 32)

		expect(visible.length).toBeGreaterThan(0)
		expect(visible.length).toBeLessThanOrEqual(11)
	})
})

describe("selectLandmarkLOD", () => {
	test("switches across LODs by projected pixel size with hysteresis preventing boundary thrash", () => {
		const bridge = makeLandmark(1, -73.9969, 40.7061, {
			model: {
				format: LandmarkModelFormat.GLB,
				version: 2,
				source: "us-loc-habs-haer",
				sourceURL: "https://example.test/bridge.glb",
				path: "landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb",
				lods: [
					{ maxPixels: 60, path: "landmarks/brooklyn-bridge/a1b2c3d4-lod2.glb" },
					{ minPixels: 60, maxPixels: 180, path: "landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb" },
					{ minPixels: 180, path: "landmarks/brooklyn-bridge/a1b2c3d4-lod0.glb" },
				],
			},
		})

		expect(selectLandmarkLOD(bridge, 40, null)).toBe("landmarks/brooklyn-bridge/a1b2c3d4-lod2.glb")
		expect(selectLandmarkLOD(bridge, 120, null)).toBe("landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb")

		// Small dip below 60 px keeps lod1 active due to 15% hysteresis.
		expect(selectLandmarkLOD(bridge, 55, "landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb")).toBe(
			"landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb"
		)

		// Dropping well below hysteresis switches down to lod2.
		expect(selectLandmarkLOD(bridge, 45, "landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb")).toBe(
			"landmarks/brooklyn-bridge/a1b2c3d4-lod2.glb"
		)

		// Screen height above 180 * 1.15 switches up to lod0.
		expect(selectLandmarkLOD(bridge, 220, "landmarks/brooklyn-bridge/a1b2c3d4-lod1.glb")).toBe(
			"landmarks/brooklyn-bridge/a1b2c3d4-lod0.glb"
		)
	})
})

describe("estimateLandmarkProjectedPixels", () => {
	test("keeps tall narrow towers height-driven while lifting long bridges and broad museums", () => {
		const tower = makeLandmark(1, 2.2945, 48.8583, { height: 310.5, suppressRadius: 95 })
		const narrowHeightOnly = makeLandmark(2, 2.2945, 48.8583, { height: 310.5, suppressRadius: 10 })

		expect(estimateLandmarkProjectedPixels(tower, 14)).toBeCloseTo(
			estimateLandmarkProjectedPixels(narrowHeightOnly, 14),
			6
		)

		// Long bridge (84.3 m tall, ~1,100 m corridor) projects well above its 84.3 m height alone.
		const bridge = makeLandmark(3, -73.9963, 40.7057, {
			height: 84.3,
			suppressRadius: 35,
			suppressBridgeCorridor: [
				[-74.0005, 40.7092],
				[-73.9921, 40.7022],
				[-73.9924, 40.7019],
				[-74.0008, 40.7089],
			],
		})

		const bridgeHeightOnly = makeLandmark(4, -73.9963, 40.7057, { height: 84.3, suppressRadius: 10 })

		expect(estimateLandmarkProjectedPixels(bridge, 14)).toBeGreaterThan(
			estimateLandmarkProjectedPixels(bridgeHeightOnly, 14) * 3
		)

		// Broad low museum (35 m tall, 185 m suppressRadius) projects wider than height alone.
		const museum = makeLandmark(5, -73.9632, 40.7794, { height: 35, suppressRadius: 185 })
		const museumHeightOnly = makeLandmark(6, -73.9632, 40.7794, { height: 35, suppressRadius: 10 })

		expect(estimateLandmarkProjectedPixels(museum, 15)).toBeGreaterThan(
			estimateLandmarkProjectedPixels(museumHeightOnly, 15) * 3
		)
	})
})
