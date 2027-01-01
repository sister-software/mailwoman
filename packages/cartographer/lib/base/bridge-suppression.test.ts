// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	buildBridgeCorridorExclusionFilter,
	isBridgeDeckStyleLayer,
	polylineIntersectsBridgeCorridors,
} from "#base/bridge-suppression"

const CORRIDOR = [
	[-74.000804, 40.708958],
	[-74.000426, 40.70923],
	[-73.991892, 40.70244],
	[-73.99227, 40.702168],
	[-74.000804, 40.708958],
] as const

describe("bridge-suppression helpers", () => {
	it("identifies 2D bridge deck, shadow, and partitioned marking/arrow/label layers while excluding surface roads", () => {
		expect(isBridgeDeckStyleLayer("roads_bridges_highway")).toBe(true)
		expect(isBridgeDeckStyleLayer("roads_bridges_major--wide")).toBe(true)
		expect(isBridgeDeckStyleLayer("roads_bridges_highway_casing--shadow")).toBe(true)
		expect(isBridgeDeckStyleLayer("mailwoman-base/bike-greenways--bridge")).toBe(true)
		expect(isBridgeDeckStyleLayer("mailwoman-base/oneway-arrows--bridge")).toBe(true)
		expect(isBridgeDeckStyleLayer("roads_labels_major--bridge")).toBe(true)
		expect(isBridgeDeckStyleLayer("roads_labels_trails")).toBe(true)
		expect(isBridgeDeckStyleLayer("roads_major")).toBe(false)
		expect(isBridgeDeckStyleLayer("roads_tunnels_highway")).toBe(false)
		expect(isBridgeDeckStyleLayer("mailwoman-base/oneway-arrows")).toBe(false)
	})

	it("returns the base filter unchanged when no corridors are loaded and composes distance exclusion when loaded", () => {
		const base = ["has", "is_bridge"] as const

		expect(buildBridgeCorridorExclusionFilter([...base], [])).toEqual([...base])

		const combined = buildBridgeCorridorExclusionFilter([...base], [CORRIDOR])
		expect(Array.isArray(combined)).toBe(true)
		expect((combined as unknown[])[0]).toBe("all")
		expect((combined as unknown[])[1]).toEqual([...base])
		expect(((combined as unknown[])[2] as unknown[])[0]).toBe(">")
	})

	it("detects polylines crossing the bridge corridor and leaves nearby surface streets outside it", () => {
		const brooklynBridgeSpan = [
			[-74.0005, 40.709],
			[-73.9963, 40.7057],
			[-73.9921, 40.7023],
		] as const

		const manhattanBridgeSpan = [
			[-73.995, 40.7135],
			[-73.9905, 40.7072],
		] as const

		expect(polylineIntersectsBridgeCorridors(brooklynBridgeSpan, [CORRIDOR])).toBe(true)
		expect(polylineIntersectsBridgeCorridors(manhattanBridgeSpan, [CORRIDOR])).toBe(false)
		expect(polylineIntersectsBridgeCorridors(brooklynBridgeSpan, [])).toBe(false)
	})
})
