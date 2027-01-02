// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl"
import { describe, expect, it, vi } from "vitest"

import { applyLoadedBridgeCorridorSuppression, type SavedBridgeLayerFilters } from "#scene/landmarks/bridge-suppression"

const BROOKLYN_CORRIDOR = [
	[-74.000804, 40.708958],
	[-74.000426, 40.70923],
	[-73.991892, 40.70244],
	[-73.99227, 40.702168],
	[-74.000804, 40.708958],
] as const

function createFakeMap(
	initialFilters: Record<string, FilterSpecification | undefined>,
	customLayerIDs: readonly string[] = []
) {
	const filters = new Map<string, FilterSpecification | null | undefined>(Object.entries(initialFilters))

	const layers = [
		...Object.keys(initialFilters).map((id) => ({ id, type: "line", source: "mailwoman-streets" })),
		...customLayerIDs.map((id) => ({ id, type: "custom" })),
	]

	const getStyleSpy = vi.fn(() => ({ layers }))

	const setFilterSpy = vi.fn((id: string, filter: FilterSpecification | null | undefined) => {
		if (customLayerIDs.includes(id)) {
			throw new Error(`custom layer ${id} does not support setFilter`)
		}

		filters.set(id, filter)
	})

	const map = {
		getStyle: () => getStyleSpy(),
		getLayer: (id: string) => layers.find((layer) => layer.id === id),
		getFilter: (id: string) => filters.get(id),
		setFilter: (id: string, filter?: FilterSpecification | null) => {
			setFilterSpy(id, filter)
		},
	}

	return { map: map as MapLibreMap, filters, getStyle: getStyleSpy, setFilter: setFilterSpy }
}

describe("applyLoadedBridgeCorridorSuppression", () => {
	it("suppresses vector bridge decks, bike greenways, arrows, and labels while skipping custom layers", () => {
		const highwayBase: FilterSpecification = ["all", ["has", "is_bridge"], ["==", ["get", "kind"], "highway"]]
		const onewayBase: FilterSpecification = ["all", ["has", "is_bridge"], ["==", ["get", "oneway"], "yes"]]
		const surfaceBase: FilterSpecification = ["==", ["get", "kind"], "major_road"]

		const { map, filters } = createFakeMap(
			{
				roads_bridges_highway: highwayBase,
				"roads_bridges_highway_casing--shadow": highwayBase,
				"mailwoman-base/bike-greenways--bridge": highwayBase,
				"mailwoman-base/oneway-arrows--bridge": onewayBase,
				"roads_labels_major--bridge": highwayBase,
				roads_labels_trails: surfaceBase,
				roads_major: surfaceBase,
			},
			["vector-lane-dividers--bridge", "vector-bike-lanes--bridge"]
		)

		const saved: SavedBridgeLayerFilters = new Map()

		applyLoadedBridgeCorridorSuppression(map, [BROOKLYN_CORRIDOR], saved)

		expect(saved.size).toBe(6)
		expect(filters.get("roads_major")).toEqual(surfaceBase)
		expect(Array.isArray(filters.get("roads_bridges_highway"))).toBe(true)
		expect((filters.get("mailwoman-base/oneway-arrows--bridge") as unknown[])[0]).toBe("all")
		expect((filters.get("roads_labels_trails") as unknown[])[0]).toBe("all")

		// Empty corridors (e.g. landmark 404 fallback or zoom-out eviction) restores exact original filters.
		applyLoadedBridgeCorridorSuppression(map, [], saved)

		expect(saved.size).toBe(0)
		expect(filters.get("roads_bridges_highway")).toEqual(highwayBase)
		expect(filters.get("roads_bridges_highway_casing--shadow")).toEqual(highwayBase)
		expect(filters.get("mailwoman-base/oneway-arrows--bridge")).toEqual(onewayBase)
		expect(filters.get("roads_labels_trails")).toEqual(surfaceBase)
		expect(filters.get("roads_major")).toEqual(surfaceBase)
	})

	it("skips getStyle and setFilter when active bridge corridors are unchanged or remain empty", () => {
		const highwayBase: FilterSpecification = ["all", ["has", "is_bridge"], ["==", ["get", "kind"], "highway"]]
		const { map, getStyle, setFilter } = createFakeMap({ roads_bridges_highway: highwayBase })
		const saved: SavedBridgeLayerFilters = new Map()

		// An empty call with no saved filters is a complete no-op.
		applyLoadedBridgeCorridorSuppression(map, [], saved)
		expect(getStyle).toHaveBeenCalledTimes(0)
		expect(setFilter).toHaveBeenCalledTimes(0)

		applyLoadedBridgeCorridorSuppression(map, [BROOKLYN_CORRIDOR], saved)
		expect(getStyle).toHaveBeenCalledTimes(1)
		expect(setFilter).toHaveBeenCalledTimes(1)

		// A repeat with the same corridors skips both getStyle and setFilter.
		applyLoadedBridgeCorridorSuppression(map, [BROOKLYN_CORRIDOR], saved)
		expect(getStyle).toHaveBeenCalledTimes(1)
		expect(setFilter).toHaveBeenCalledTimes(1)
	})
})
