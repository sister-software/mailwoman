// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LAND_TEXTURE_LAYER_ID } from "@mailwoman/cartographer/base/landuse"
import type { FilterSpecification, LayerSpecification } from "maplibre-gl"
import { describe, expect, test, vi } from "vitest"

import { applyLookStyleDiff } from "#scene/look/style-diff"
import { FLAT_POWER_LINES_LAYER_ID, FLAT_POWER_TOWERS_LAYER_ID } from "#scene/power-lines"
import { RuntimeStyleCoordinator } from "#scene/runtime-style-coordinator"

describe("applyLookStyleDiff", () => {
	test("applies unclaimed style-spec diff commands while respecting coordinator property claims", () => {
		const prev: LayerSpecification[] = [
			{
				id: "background",
				type: "background",
				paint: { "background-color": "#2396de" },
			},
			{
				id: LAND_TEXTURE_LAYER_ID,
				type: "raster",
				source: "mailwoman-land-texture",
				paint: { "raster-opacity": 1, "raster-brightness-max": 1 },
			},
			{
				id: "roads_highway",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
				minzoom: 12,
				layout: { visibility: "visible", "line-cap": "round" },
				paint: { "line-color": "#e59273", "line-width": 4 },
			},
			{
				id: "buildings/buildings-extruded",
				type: "fill-extrusion",
				source: "mailwoman-buildings",
				"source-layer": "buildings",
				minzoom: 11,
				paint: { "fill-extrusion-opacity": 0.9 },
			},
			{
				id: FLAT_POWER_LINES_LAYER_ID,
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "infrastructure",
				paint: { "line-opacity": 0.4, "line-color": "#8c8c8c" },
			},
			{
				id: FLAT_POWER_TOWERS_LAYER_ID,
				type: "circle",
				source: "mailwoman-streets",
				"source-layer": "infrastructure",
				paint: { "circle-opacity": 1, "circle-stroke-opacity": 1 },
			},
		]

		const next: LayerSpecification[] = [
			{
				id: "background",
				type: "background",
				paint: { "background-color": "#111111" },
			},
			{
				id: LAND_TEXTURE_LAYER_ID,
				type: "raster",
				source: "mailwoman-land-texture",
				paint: { "raster-opacity": 0.5, "raster-brightness-max": 0.85 },
			},
			{
				id: "roads_highway",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
				minzoom: 12.5,
				layout: { visibility: "none", "line-cap": "butt" },
				paint: { "line-color": "#404850", "line-width": 4 },
			},
			{
				id: "buildings/buildings-extruded",
				type: "fill-extrusion",
				source: "mailwoman-buildings",
				"source-layer": "buildings",
				minzoom: 12,
				paint: { "fill-extrusion-opacity": 1 },
			},
			{
				id: FLAT_POWER_LINES_LAYER_ID,
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "infrastructure",
				paint: { "line-opacity": 0.8, "line-color": "#666666" },
			},
			{
				id: FLAT_POWER_TOWERS_LAYER_ID,
				type: "circle",
				source: "mailwoman-streets",
				"source-layer": "infrastructure",
				paint: { "circle-opacity": 0.5, "circle-stroke-opacity": 0.5 },
			},
		]

		const setPaintProperty = vi.fn()
		const setLayoutProperty = vi.fn()
		const setLayerZoomRange = vi.fn()
		const triggerRepaint = vi.fn()

		const map = {
			getLayer: (id: string) => ({ id }),
			setPaintProperty,
			setLayoutProperty,
			setLayerZoomRange,
			triggerRepaint,
		}

		const coordinator = new RuntimeStyleCoordinator(map)
		coordinator.claimPaintProperty("land-texture-reveal", LAND_TEXTURE_LAYER_ID, "raster-opacity")

		const result = applyLookStyleDiff(map, prev, next, coordinator)

		// Unclaimed `raster-brightness-max` on `land_texture` updates while claimed `raster-opacity` stays untouched!
		expect(result).toEqual({
			paintUpdates: 3,
			layoutUpdates: 1,
			zoomRangeUpdates: 1,
			filterUpdates: 0,
			layerAdditions: 0,
			layerRemovals: 0,
		})

		expect(setPaintProperty).toHaveBeenCalledWith(LAND_TEXTURE_LAYER_ID, "raster-brightness-max", 0.85)
		expect(setPaintProperty).not.toHaveBeenCalledWith(LAND_TEXTURE_LAYER_ID, "raster-opacity", expect.anything())
		expect(setPaintProperty).toHaveBeenCalledWith("roads_highway", "line-color", "#404850")
		expect(setPaintProperty).toHaveBeenCalledWith(FLAT_POWER_LINES_LAYER_ID, "line-color", "#666666")
		expect(setPaintProperty).not.toHaveBeenCalledWith("background", "background-color", expect.anything())

		expect(setPaintProperty).not.toHaveBeenCalledWith(
			"buildings/buildings-extruded",
			"fill-extrusion-opacity",
			expect.anything()
		)

		expect(setPaintProperty).not.toHaveBeenCalledWith(FLAT_POWER_LINES_LAYER_ID, "line-opacity", expect.anything())
		expect(setPaintProperty).not.toHaveBeenCalledWith(FLAT_POWER_TOWERS_LAYER_ID, "circle-opacity", expect.anything())

		expect(setPaintProperty).not.toHaveBeenCalledWith(
			FLAT_POWER_TOWERS_LAYER_ID,
			"circle-stroke-opacity",
			expect.anything()
		)

		expect(setLayoutProperty).toHaveBeenCalledWith("roads_highway", "line-cap", "butt")
		expect(setLayoutProperty).not.toHaveBeenCalledWith("roads_highway", "visibility", expect.anything())
		expect(setLayerZoomRange).toHaveBeenCalledWith("roads_highway", 12.5, 24)

		expect(setLayerZoomRange).not.toHaveBeenCalledWith(
			"buildings/buildings-extruded",
			expect.anything(),
			expect.anything()
		)

		expect(triggerRepaint).toHaveBeenCalledTimes(1)
	})

	test("routes setFilter through RuntimeStyleCoordinator and guards addLayer/removeLayer", () => {
		const prev: LayerSpecification[] = [
			{
				id: "roads_labels_major",
				type: "symbol",
				source: "mailwoman-streets",
				"source-layer": "roads",
				filter: ["==", ["get", "kind"], "major_road"],
			},
			{
				id: "obsolete_layer",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
			},
		]

		const next: LayerSpecification[] = [
			{
				id: "roads_labels_major",
				type: "symbol",
				source: "mailwoman-streets",
				"source-layer": "roads",
				filter: ["in", ["get", "kind"], ["literal", ["major_road", "highway"]]],
			},
			{
				id: "added_with_missing_source",
				type: "line",
				source: "missing-source",
				"source-layer": "roads",
			},
			{
				id: "added_with_present_source",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
			},
		]

		const presentLayers = new Set(["roads_labels_major", "obsolete_layer"])
		const appliedFilters = new Map<string, FilterSpecification | null | undefined>()
		const addLayer = vi.fn((layer: LayerSpecification) => presentLayers.add(layer.id))
		const removeLayer = vi.fn((id: string) => presentLayers.delete(id))
		const triggerRepaint = vi.fn()

		const map = {
			getLayer: (id: string) => (presentLayers.has(id) ? { id } : undefined),
			getSource: (id: string) => (id === "mailwoman-streets" ? { id } : undefined),
			addLayer,
			removeLayer,
			getFilter: (id: string) => appliedFilters.get(id),
			setFilter: (id: string, filter?: FilterSpecification | null) => appliedFilters.set(id, filter),
			setPaintProperty: vi.fn(),
			setLayoutProperty: vi.fn(),
			setLayerZoomRange: vi.fn(),
			triggerRepaint,
		}

		const coordinator = new RuntimeStyleCoordinator(map)
		const userExclusion: FilterSpecification = ["!", ["==", ["get", "kind"], "highway"]]
		coordinator.setFilterClause("layer-toggles", "roads_labels_major", userExclusion)

		const result = applyLookStyleDiff(map, prev, next, coordinator)

		expect(result).toEqual({
			paintUpdates: 0,
			layoutUpdates: 0,
			zoomRangeUpdates: 0,
			filterUpdates: 1,
			layerAdditions: 1,
			layerRemovals: 1,
		})

		// Active toggle exclusion remains composed over the new base filter!
		expect(appliedFilters.get("roads_labels_major")).toEqual([
			"all",
			["in", ["get", "kind"], ["literal", ["major_road", "highway"]]],
			userExclusion,
		])

		expect(addLayer).toHaveBeenCalledTimes(1)
		expect(addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "added_with_present_source" }), undefined)
		expect(removeLayer).toHaveBeenCalledWith("obsolete_layer")
	})
})
