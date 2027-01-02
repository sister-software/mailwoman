// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import landmarksData from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import type { Landmark } from "@mailwoman/structures/landmarks"
import { describe, expect, it } from "vitest"

import { BridgeProvenanceGrade, type CompactBridgeSpan } from "#scene/bridges/format"
import { accordionBridgeElevationM, BridgeHeightSampler, sampleBridgeElevationM } from "#scene/bridges/height-sampler"

const LANDMARKS = landmarksData as Landmark[]
const BROOKLYN_BRIDGE = LANDMARKS.find((entry) => entry.id === "brooklyn-bridge")!

const STACKED_INTERCHANGE_SPANS: readonly CompactBridgeSpan[] = [
	{
		osmWayID: 1001,
		layer: 1,
		halfWidthM: 6,
		provenanceGrade: BridgeProvenanceGrade.Lidar3DEP,
		points: [
			{ lon: -74.002, lat: 40.71, elevationM: 8 },
			{ lon: -74.001, lat: 40.71, elevationM: 12 },
		],
	},
	{
		osmWayID: 1002,
		layer: 2,
		halfWidthM: 6,
		provenanceGrade: BridgeProvenanceGrade.Lidar3DEP,
		points: [
			{ lon: -74.002, lat: 40.71, elevationM: 18 },
			{ lon: -74.001, lat: 40.71, elevationM: 22 },
		],
	},
]

describe("BridgeHeightSampler and sampleBridgeElevationM", () => {
	it("interpolates Brooklyn Bridge deckProfile heights from anchorage to midspan and applies pitch accordion", () => {
		const sampler = new BridgeHeightSampler()
		sampler.setLoadedLandmarks([BROOKLYN_BRIDGE])

		const midspan = sampler.sample(-73.9963475, 40.7056985)
		expect(midspan?.source).toBe("landmark")
		expect(midspan?.landmarkID).toBe("brooklyn-bridge")
		expect(midspan?.elevationM).toBeCloseTo(41.1, 1)
		expect(midspan?.renderedElevationM).toBeCloseTo(41.1, 1)

		// Halfway between Manhattan anchorage (25.5 m) and Manhattan tower (36.3 m) -> ~30.9 m.
		const midLon = (-74.000657 + -73.998334) * 0.5
		const midLat = (40.709127 + 40.707269) * 0.5
		const approach = sampler.sample(midLon, midLat)
		expect(approach?.elevationM).toBeCloseTo(30.9, 1)

		// At 0° pitch (pitchExpand = 0), rendered height matches the unified continuous rational accordion curve.
		expect(accordionBridgeElevationM(0, 0)).toBe(0)
		expect(accordionBridgeElevationM(-3, 0)).toBe(-3)
		expect(accordionBridgeElevationM(0.05, 0)).toBeGreaterThan(0.04)
		expect(accordionBridgeElevationM(0.1, 0)).toBeLessThan(0.15)
		expect(accordionBridgeElevationM(381, 0)).toBeLessThanOrEqual(6)
		sampler.setPitchExpand(0)
		const flatMidspan = sampler.sample(-73.9963475, 40.7056985)
		expect(flatMidspan?.elevationM).toBeCloseTo(41.1, 1)
		expect(flatMidspan?.renderedElevationM).toBeCloseTo(accordionBridgeElevationM(41.1, 0), 4)
		expect(flatMidspan!.renderedElevationM).toBeLessThan(6)

		// Coordinates far from the bridge return null.
		expect(sampler.sample(-73.98, 40.72)).toBeNull()
	})

	it("disambiguates stacked multi-level highway interchanges by osmWayID and layer", () => {
		const lower = sampleBridgeElevationM(-74.0015, 40.71, { spans: STACKED_INTERCHANGE_SPANS }, { osmWayID: 1001 })

		const upper = sampleBridgeElevationM(-74.0015, 40.71, { spans: STACKED_INTERCHANGE_SPANS }, { layer: 2 })

		expect(lower?.elevationM).toBeCloseTo(10, 1)
		expect(lower?.layer).toBe(1)
		expect(upper?.elevationM).toBeCloseTo(20, 1)
		expect(upper?.osmWayID).toBe(1002)
	})
})
