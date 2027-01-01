// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import landmarksData from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import type { Landmark } from "@mailwoman/structures/landmarks"
import { describe, expect, it } from "vitest"

import { BridgeProvenanceGrade, type CompactBridgeSpan } from "#scene/bridges/format"
import { buildBridgeRibbonGeometry } from "#scene/bridges/layer"
import { mercatorWorld } from "#scene/mercator-world"

const LANDMARKS = landmarksData as Landmark[]
const BROOKLYN_BRIDGE = LANDMARKS.find((entry) => entry.id === "brooklyn-bridge")!

describe("buildBridgeRibbonGeometry", () => {
	it("skips MWBR1 spans inside loaded landmark bridge corridors while rendering approach ramps up to anchorage height", () => {
		const mainSpanInsideCorridor: CompactBridgeSpan = {
			osmWayID: 46_177_152,
			layer: 1,
			halfWidthM: 12,
			provenanceGrade: BridgeProvenanceGrade.Lidar3DEP,
			points: [
				{ lon: -73.998334, lat: 40.707269, elevationM: 36.3 },
				{ lon: -73.9963475, lat: 40.7056985, elevationM: 41.1 },
			],
		}

		const fdrApproachRampOutsideCorridor: CompactBridgeSpan = {
			osmWayID: 90_000_001,
			layer: 1,
			halfWidthM: 5.5,
			provenanceGrade: BridgeProvenanceGrade.Lidar3DEP,
			points: [
				{ lon: -74.0032, lat: 40.7112, elevationM: 2 },
				{ lon: -74.0014, lat: 40.7097, elevationM: 25.5 },
			],
		}

		const [anchorX, anchorY] = mercatorWorld(BROOKLYN_BRIDGE.anchor[0], BROOKLYN_BRIDGE.anchor[1])
		const metersPerWorld = mercatorMetersPerWorldUnit(BROOKLYN_BRIDGE.anchor[1])

		const unsuppressed = buildBridgeRibbonGeometry(
			[mainSpanInsideCorridor, fdrApproachRampOutsideCorridor],
			[],
			anchorX,
			anchorY,
			metersPerWorld
		)

		const suppressed = buildBridgeRibbonGeometry(
			[mainSpanInsideCorridor, fdrApproachRampOutsideCorridor],
			[BROOKLYN_BRIDGE.suppressBridgeCorridor!],
			anchorX,
			anchorY,
			metersPerWorld
		)

		// Each 1-segment span emits 5 quads (deck + 2 fascias + 2 parapets) = 10 triangles = 30 indices.
		expect(unsuppressed.indices).toHaveLength(60)
		expect(suppressed.indices).toHaveLength(30)

		let maxZ = 0

		for (let i = 2; i < suppressed.positions.length; i += 3) {
			maxZ = Math.max(maxZ, suppressed.positions[i]!)
		}

		// Approach ramp reaches anchorage height (25.5 m) + parapet (0.85 m), never the suppressed 41.1 m midspan.
		expect(maxZ).toBeCloseTo(26.35, 2)
	})
})
