// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { composeEarthStyle } from "@mailwoman/cartographer/base/composition"
import { LAND_TEXTURE_LAYER_ID } from "@mailwoman/cartographer/base/landuse"
import { MailwomanBaseTileSetID, MailwomanLandTextureTileSetID } from "@mailwoman/cartographer/base/theme"
import {
	NATURE_LANDCOVER_CROSSFADE_OPACITY,
	NATURE_LANDCOVER_DEFAULT_OPACITY,
	NatureLandcoverLayer,
} from "@mailwoman/cartographer/base/trees"
import type { FilterSpecification, LayerSpecification } from "maplibre-gl"
import { describe, expect, test, vi } from "vitest"

import { attachBiomeTextureCrossfadeRule } from "#scene/land-texture-reveal"
import {
	getRuntimeStyleCoordinator,
	RuntimeStyleCoordinator,
	type RuntimeStyleMap,
} from "#scene/runtime-style-coordinator"

function createMockRuntimeMap(layers: readonly LayerSpecification[]) {
	const layoutProps = new Map<string, Map<string, unknown>>()
	const paintProps = new Map<string, Map<string, unknown>>()
	const filters = new Map<string, FilterSpecification | null | undefined>()
	const zoomRanges = new Map<string, [number, number]>()
	const styleLoadListeners = new Set<() => void>()

	for (const layer of layers) {
		if ("filter" in layer && layer.filter) {
			filters.set(layer.id, layer.filter as FilterSpecification)
		}
	}

	const setLayoutProperty = vi.fn((layerID: string, name: string, value: unknown) => {
		let entry = layoutProps.get(layerID)

		if (!entry) {
			entry = new Map()
			layoutProps.set(layerID, entry)
		}

		entry.set(name, value)
	})

	const map: RuntimeStyleMap = {
		getLayer: (id) => layers.find((layer) => layer.id === id),
		getStyle: () => ({ layers }),
		getLayoutProperty: (layerID, name) => layoutProps.get(layerID)?.get(name),
		setLayoutProperty,
		getPaintProperty: (layerID, name) => paintProps.get(layerID)?.get(name),
		setPaintProperty: (layerID, name, value) => {
			let entry = paintProps.get(layerID)

			if (!entry) {
				entry = new Map()
				paintProps.set(layerID, entry)
			}

			entry.set(name, value)
		},
		getFilter: (layerID) => filters.get(layerID),
		setFilter: (layerID, filter) => {
			filters.set(layerID, filter)
		},
		setLayerZoomRange: (layerID, minzoom, maxzoom) => {
			zoomRanges.set(layerID, [minzoom, maxzoom])
		},
		on: (_type, listener) => {
			styleLoadListeners.add(listener)
		},
		off: (_type, listener) => {
			styleLoadListeners.delete(listener)
		},
	}

	return { map, layoutProps, paintProps, filters, zoomRanges, styleLoadListeners, setLayoutProperty }
}

describe("RuntimeStyleCoordinator", () => {
	test("arbitrates layered visibility leases so WebGL2 takeovers never clobber user toggles", () => {
		const { map, layoutProps } = createMockRuntimeMap([
			{ id: "tree-crowns", type: "fill-extrusion", source: "trees", "source-layer": "trees" },
		])

		const coordinator = new RuntimeStyleCoordinator(map)

		// Takeover suppresses fallback style layer.
		coordinator.setVisibilityLease("takeover:instanced-trees", "tree-crowns", false)
		expect(layoutProps.get("tree-crowns")?.get("visibility")).toBe("none")

		// User turns trees off while takeover is active.
		coordinator.setUserVisibility("tree-crowns", false)
		expect(layoutProps.get("tree-crowns")?.get("visibility")).toBe("none")

		// Takeover unmounts and releases its lease.
		// The user-off lease keeps the layer hidden.
		coordinator.clearOwnerVisibilityLeases("takeover:instanced-trees")
		expect(layoutProps.get("tree-crowns")?.get("visibility")).toBe("none")

		// User turns trees back on so the layer becomes visible again.
		coordinator.setUserVisibility("tree-crowns", true)
		expect(layoutProps.get("tree-crowns")?.get("visibility")).toBe("visible")
	})

	test("composes filter clauses from multiple owners without overwriting each other", () => {
		const baseFilter: FilterSpecification = ["all", ["has", "is_bridge"], ["==", ["get", "kind"], "major_road"]]

		const { map, filters } = createMockRuntimeMap([
			{
				id: "roads_labels_major--bridge",
				type: "symbol",
				source: "mailwoman-streets",
				"source-layer": "roads",
				filter: baseFilter,
			},
		])

		const coordinator = new RuntimeStyleCoordinator(map)
		const toggleClause: FilterSpecification = ["!", ["==", ["get", "kind"], "highway"]]
		const bridgeClause: FilterSpecification = ["!", ["within", { type: "Polygon", coordinates: [] }]]

		coordinator.setFilterClause("layer-toggles", "roads_labels_major--bridge", toggleClause)
		coordinator.setFilterClause("bridge-suppression", "roads_labels_major--bridge", bridgeClause)

		const combined = filters.get("roads_labels_major--bridge") as unknown[]
		expect(combined[0]).toBe("all")
		expect(combined).toContainEqual(baseFilter)
		expect(combined).toContainEqual(toggleClause)
		expect(combined).toContainEqual(bridgeClause)

		// Clear bridge suppression while keeping the user toggle exclusion intact.
		coordinator.clearOwnerFilters("bridge-suppression")
		expect(filters.get("roads_labels_major--bridge")).toEqual(["all", baseFilter, toggleClause])

		// Clear toggle exclusion to restore the original base filter.
		coordinator.clearOwnerFilters("layer-toggles")
		expect(filters.get("roads_labels_major--bridge")).toEqual(baseFilter)
	})

	test("tracks fine-grained (layerID, paintProperty) claims independently on the same layer", () => {
		const { map } = createMockRuntimeMap([
			{ id: LAND_TEXTURE_LAYER_ID, type: "raster", source: MailwomanLandTextureTileSetID },
		])

		const coordinator = new RuntimeStyleCoordinator(map)
		coordinator.claimPaintProperty("land-texture-reveal", LAND_TEXTURE_LAYER_ID, "raster-opacity")

		expect(coordinator.isPaintPropertyClaimed(LAND_TEXTURE_LAYER_ID, "raster-opacity")).toBe(true)
		expect(coordinator.isPaintPropertyClaimed(LAND_TEXTURE_LAYER_ID, "raster-brightness-max")).toBe(false)
		expect(coordinator.isPaintPropertyClaimed(LAND_TEXTURE_LAYER_ID, "raster-saturation")).toBe(false)

		expect(coordinator.isPaintPropertyClaimed(LAND_TEXTURE_LAYER_ID, "raster-opacity", "land-texture-reveal")).toBe(
			false
		)

		coordinator.releaseOwner("land-texture-reveal")
		expect(coordinator.isPaintPropertyClaimed(LAND_TEXTURE_LAYER_ID, "raster-opacity")).toBe(false)
	})

	test("resolves slot anchors via metadata[mailwoman:slot] and Mapbox Standard aliases", () => {
		const style = composeEarthStyle({
			sources: {
				[MailwomanBaseTileSetID]: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.mvt"] },
				[MailwomanLandTextureTileSetID]: {
					type: "raster",
					tiles: ["https://example.com/{z}/{x}/{y}.png"],
					tileSize: 256,
				},
			},
		})

		const { map } = createMockRuntimeMap(style.layers as LayerSpecification[])
		const coordinator = new RuntimeStyleCoordinator(map)

		expect(coordinator.beforeSlot("point-labels")).toBe("address_label")
		expect(coordinator.beforeSlot("surface-markings")).toBe(`${MailwomanBaseTileSetID}/bike-lanes--narrow`)
		expect(coordinator.beforeSlot("bridge-markings")).toBe(`${MailwomanBaseTileSetID}/bike-greenways--bridge`)
		expect(coordinator.beforeSlot("bottom")).toBe("roads_tunnels_highway_casing")
		expect(coordinator.beforeSlot("middle")).toBe("buildings/buildings-extruded")
	})

	test("drives NatureLandcover crossfade reactively when biome-texture visibility toggles", () => {
		const { map, paintProps, styleLoadListeners } = createMockRuntimeMap([
			{ id: LAND_TEXTURE_LAYER_ID, type: "raster", source: MailwomanLandTextureTileSetID },
			{ id: NatureLandcoverLayer.id, type: "fill", source: "mailwoman-nature", "source-layer": "landcover" },
		])

		const detach = attachBiomeTextureCrossfadeRule(map)
		const coordinator = getRuntimeStyleCoordinator(map)

		coordinator.setUserVisibility(LAND_TEXTURE_LAYER_ID, false)
		expect(paintProps.get(NatureLandcoverLayer.id)?.get("fill-opacity")).toEqual(NATURE_LANDCOVER_DEFAULT_OPACITY)

		coordinator.setUserVisibility(LAND_TEXTURE_LAYER_ID, true)
		expect(paintProps.get(NatureLandcoverLayer.id)?.get("fill-opacity")).toEqual(NATURE_LANDCOVER_CROSSFADE_OPACITY)

		detach()
		expect(coordinator.isPaintPropertyClaimed(NatureLandcoverLayer.id, "fill-opacity")).toBe(false)
		expect(styleLoadListeners.size).toBe(1) // User visibility lease still registered on coordinator.
	})

	test("short-circuits redundant setVisibilityLease writes and reapplies after style reload", () => {
		const { map, layoutProps, setLayoutProperty } = createMockRuntimeMap([
			{ id: "tree-crowns", type: "fill-extrusion", source: "trees", "source-layer": "trees" },
		])

		const coordinator = new RuntimeStyleCoordinator(map)
		const listener = vi.fn()
		coordinator.onVisibilityChange("tree-crowns", listener)

		coordinator.setVisibilityLease("takeover:instanced-trees", "tree-crowns", false)
		expect(setLayoutProperty).toHaveBeenCalledTimes(1)
		expect(listener).toHaveBeenCalledTimes(1)

		// A repeat of the same lease or another false lease skips layout writes and notifications.
		coordinator.setVisibilityLease("takeover:instanced-trees", "tree-crowns", false)
		coordinator.setUserVisibility("tree-crowns", false)
		expect(setLayoutProperty).toHaveBeenCalledTimes(1)
		expect(listener).toHaveBeenCalledTimes(1)

		// After style reload clears applied state, the lease writes again.
		coordinator.resetForStyleReload()
		layoutProps.clear()
		coordinator.setVisibilityLease("takeover:instanced-trees", "tree-crowns", false)
		expect(setLayoutProperty).toHaveBeenCalledTimes(2)
	})
})
