// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, test } from "vitest"

import { composeEarthStyle } from "#base/composition"
import { MailwomanBaseFlavor, MailwomanDarkFlavor } from "#base/flavors"
import { BaseLayers } from "#base/layers"
import { OceanPalette } from "#base/ocean"
import { HillsLayerID, HillsSlopeLayerID, HillsZ4LayerID, HillsZ5LayerID } from "#base/terrain"
import {
	GuideMapPalette,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanDistrictsTileSetID,
	MailwomanLandTextureTileSetID,
	MailwomanNatureTileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
} from "#base/theme"
import { createUnderseaLabelSource, UnderseaLabelLayers, UnderseaTileSetID } from "#base/undersea"
import { resolveLayerToggle } from "#layer-toggles"
import { byteRGBToOKLab, hexToByteRGB } from "#styles/color"

const indexOf = (id: string) => BaseLayers.findIndex((layer) => layer.id.endsWith(id))

describe("BaseLayers ocean order", () => {
	test("draws the opaque ocean fill over every land-use layer and the sub-national boundaries", () => {
		const oceanFill = indexOf("ocean-fill")

		const landuse = BaseLayers.flatMap((layer, index) =>
			layer.id.startsWith("landuse_") && index < oceanFill ? [index] : []
		)

		expect(oceanFill).toBeGreaterThan(-1)
		expect(BaseLayers.filter((layer) => layer.id.startsWith("landuse_")).length).toBeGreaterThan(0)
		// Tidal flats, piers, and pedestrian plazas stand over the water, so they draw above it.
		const overWater = new Set(["landuse_tidal_flat", "landuse_pier", "landuse_pedestrian"])

		for (const layer of BaseLayers.filter((entry) => entry.id.startsWith("landuse_") && !overWater.has(entry.id))) {
			expect(landuse).toContain(BaseLayers.indexOf(layer))
		}

		for (const boundaryID of [
			"boundaries_region_band",
			"boundaries_region",
			"boundaries_county",
			"boundaries_locality",
			"boundaries_protected_band",
			"boundaries_protected",
			"boundaries_military",
		]) {
			const idx = BaseLayers.findIndex((layer) => layer.id === boundaryID)
			expect(idx).toBeGreaterThan(-1)
			expect(idx).toBeLessThan(oceanFill)
		}

		for (const [boundaryID, minZoom, fullZoom] of [
			["boundaries_region_band", 1, 1.6],
			["boundaries_region", 1, 1.6],
			["boundaries_county", 8, 8.6],
			["boundaries_locality", 10, 10.6],
			["boundaries_protected_band", 9, 9.6],
			["boundaries_protected", 9, 9.6],
			["boundaries_military", 9, 9.6],
		] as const) {
			const layer = BaseLayers.find((entry) => entry.id === boundaryID)
			expect(layer?.minzoom).toBe(minZoom)

			expect(layer?.type === "line" ? layer.paint?.["line-opacity"] : null).toEqual([
				"interpolate",
				["linear"],
				["zoom"],
				minZoom,
				0,
				fullZoom,
				expect.any(Number),
			])
		}

		const municipalLayer = BaseLayers.find((layer) => layer.id === "boundaries_locality")
		expect(municipalLayer?.layout?.visibility).toBe("none")

		const undergroundRailLayer = BaseLayers.find((layer) => layer.id === "roads_rail_tunnel")
		expect(undergroundRailLayer?.layout?.visibility).toBe("none")

		expect(BaseLayers.findIndex((layer) => layer.id === "land_texture")).toBeGreaterThan(
			BaseLayers.findIndex((layer) => layer.id === "earth")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "land_texture")).toBeLessThan(
			BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail_z11")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail_z11")).toBeLessThan(
			BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail_z12")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail_z12")).toBeLessThan(
			BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail")).toBeLessThan(
			BaseLayers.findIndex((layer) => layer.id === "landuse_commercial_area")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "landuse_commercial_area")).toBeLessThan(
			BaseLayers.findIndex((layer) => layer.id === "landuse_park")
		)

		expect(BaseLayers.findIndex((layer) => layer.id === "landcover_nature_detail")).toBeLessThan(oceanFill)
		expect(BaseLayers.findIndex((layer) => layer.id === "districts_boundary")).toBeLessThan(oceanFill)
		expect(BaseLayers.findIndex((layer) => layer.id === "districts_label")).toBeGreaterThan(oceanFill)
		expect(indexOf("boundaries_country")).toBeGreaterThan(oceanFill)
	})

	test("shades depth over the ocean fill and keeps the inland water fill", () => {
		const oceanFill = BaseLayers[indexOf("ocean-fill")]
		const depthIndex = indexOf("ocean-depth")
		const isobathIndex = indexOf("ocean-isobaths")
		const isobathLabelIndex = indexOf("ocean-isobath-labels")
		const oceanLabelIndex = BaseLayers.findIndex((layer) => layer.id === "water_label_ocean")

		// `ocean-fill` stays `OceanPalette.shelf` at every zoom so transparent continental shelves
		// (`> -100 m`) in `ocean-depth` show pale shelf blue from globe view through coastal zoom.
		expect(oceanFill?.type).toBe("fill")
		expect(oceanFill?.type === "fill" ? oceanFill.paint?.["fill-color"] : null).toBe(OceanPalette.shelf)
		expect(depthIndex).toBe(indexOf("ocean-fill") + 1)
		expect(BaseLayers[depthIndex]?.type).toBe("raster")
		expect(isobathIndex).toBe(depthIndex + 1)
		expect(BaseLayers[isobathIndex]?.type).toBe("line")
		expect(isobathLabelIndex).toBeGreaterThan(-1)
		expect(isobathLabelIndex).toBeLessThan(oceanLabelIndex)

		const globeWaterIndex = BaseLayers.findIndex((layer) => layer.id === "water_globe")
		const coarseWaterIndex = BaseLayers.findIndex((layer) => layer.id === "water_coarse")
		const inlandIndex = BaseLayers.findIndex((layer) => layer.id === "water")
		const globeWater = BaseLayers[globeWaterIndex]
		const coarseWater = BaseLayers[coarseWaterIndex]
		const inland = BaseLayers[inlandIndex]

		expect(globeWaterIndex).toBeGreaterThan(-1)
		expect(coarseWaterIndex).toBe(globeWaterIndex + 1)
		expect(inlandIndex).toBe(coarseWaterIndex + 1)
		expect(globeWater?.minzoom).toBe(1)
		expect(globeWater?.maxzoom).toBe(2.75)
		expect(coarseWater?.minzoom).toBe(2)
		expect(coarseWater?.maxzoom).toBe(6.75)
		expect(inland?.minzoom).toBe(6)
		expect(inland?.type).toBe("fill")
		expect(inland?.type === "fill" ? inland.filter : null).toContainEqual(["!=", ["get", "kind"], "ocean"])
	})

	test("keeps building base and district rooftop tints distinct from the ground color", () => {
		const [groundL] = byteRGBToOKLab(hexToByteRGB(GuideMapPalette.ground))
		const [buildingL] = byteRGBToOKLab(hexToByteRGB(GuideMapPalette.building))

		expect(groundL - buildingL).toBeGreaterThanOrEqual(0.04)

		for (const tint of GuideMapPalette.buildingDistricts) {
			const [tintL] = byteRGBToOKLab(hexToByteRGB(tint))
			expect(groundL - tintL).toBeGreaterThanOrEqual(0.04)
		}
	})

	test("draws no relief shading on the sea floor", () => {
		expect(BaseLayers.some((layer) => layer.id.endsWith("ocean-floor"))).toBe(false)

		const hillsZ4 = BaseLayers.findIndex((layer) => layer.id === HillsZ4LayerID)
		const hillsZ5 = BaseLayers.findIndex((layer) => layer.id === HillsZ5LayerID)
		const hills = BaseLayers.findIndex((layer) => layer.id === HillsLayerID)
		const hillsSlope = BaseLayers.findIndex((layer) => layer.id === HillsSlopeLayerID)
		const earth = BaseLayers.findIndex((layer) => layer.id === "earth")
		const oceanFill = indexOf("ocean-fill")
		const roads = BaseLayers.findIndex((layer) => layer.id === "roads_major")

		expect(hillsZ4).toBeGreaterThan(earth)
		expect(hillsZ5).toBe(hillsZ4 + 1)
		expect(hills).toBe(hillsZ5 + 1)
		expect(hillsSlope).toBe(hills + 1)
		expect(hillsSlope).toBeLessThan(oceanFill)
		expect(hills).toBeLessThan(roads)

		for (const id of [HillsZ4LayerID, HillsZ5LayerID, HillsLayerID, HillsSlopeLayerID]) {
			const layer = BaseLayers.find((entry) => entry.id === id)
			const exag = layer?.type === "hillshade" ? layer.paint?.["hillshade-exaggeration"] : null

			expect(Array.isArray(exag) ? exag[4] : null).toBe(0)
		}

		const naturalSurface = BaseLayers.find((layer) => layer.id === "landuse_natural_surface")
		const naturalOpacity = naturalSurface?.type === "fill" ? naturalSurface.paint?.["fill-opacity"] : null
		expect(Array.isArray(naturalOpacity) ? naturalOpacity.slice(3, 5) : null).toEqual([9, 0])
	})

	test("styles ocean and inland water labels for contrast over bathymetry and shallow water", () => {
		const oceanLabel = BaseLayers.find((layer) => layer.id === "water_label_ocean")

		expect(oceanLabel?.type).toBe("symbol")

		const paint = oceanLabel?.type === "symbol" ? oceanLabel.paint : null

		expect(paint?.["text-color"]).toBe("#f4fbff")
		expect(paint?.["text-halo-color"]).toBe("rgba(14, 58, 112, 0.78)")
		expect(MailwomanBaseFlavor.ocean_label).toBe("#124273")
		expect(MailwomanDarkFlavor.ocean_label).toBe("#9fb8d4")
	})

	test("transitions roads, sidewalk casings, lane dividers, and street labels to paved asphalt at street zoom", () => {
		const majorRoad = BaseLayers.find((layer) => layer.id === "roads_major")
		const minorCasing = BaseLayers.find((layer) => layer.id === "roads_minor_casing")
		const laneCenter = BaseLayers.find((layer) => layer.id.endsWith("lane-dividers-center"))
		const majorLabel = BaseLayers.find((layer) => layer.id === "roads_labels_major")

		expect(majorRoad?.type).toBe("line")

		expect(stringifyJSON(majorRoad?.type === "line" ? majorRoad.paint?.["line-color"] : null)).toContain(
			GuideMapPalette.asphaltMajor
		)

		expect(minorCasing?.type).toBe("line")

		expect(stringifyJSON(minorCasing?.type === "line" ? minorCasing.paint?.["line-color"] : null)).toContain(
			GuideMapPalette.asphaltSidewalk
		)

		expect(laneCenter?.type).toBe("line")
		expect(majorLabel?.type).toBe("symbol")

		// Validate the complete composed post-asphalt Earth style against the official MapLibre style specification.
		const composedStyle = composeEarthStyle({
			sources: {
				[MailwomanBaseTileSetID]: { type: "vector", tiles: ["https://example.com/base/{z}/{x}/{y}.mvt"] },
				[MailwomanStreetsTileSetID]: { type: "vector", tiles: ["https://example.com/streets/{z}/{x}/{y}.mvt"] },
				[MailwomanBuildingsTileSetID]: { type: "vector", tiles: ["https://example.com/buildings/{z}/{x}/{y}.mvt"] },
				[MailwomanCommercialTileSetID]: { type: "vector", tiles: ["https://example.com/commercial/{z}/{x}/{y}.mvt"] },
				[MailwomanDistrictsTileSetID]: { type: "vector", tiles: ["https://example.com/districts/{z}/{x}/{y}.mvt"] },
				[MailwomanNatureTileSetID]: { type: "vector", tiles: ["https://example.com/nature/{z}/{x}/{y}.mvt"] },
				[MailwomanTreesTileSetID]: { type: "vector", tiles: ["https://example.com/trees/{z}/{x}/{y}.mvt"] },
				[MailwomanLandTextureTileSetID]: {
					type: "raster",
					tiles: ["https://example.com/land-texture/{z}/{x}/{y}.png"],
					tileSize: 256,
				},
				[UnderseaTileSetID]: createUnderseaLabelSource({ type: "FeatureCollection", features: [] }),
			},
			slots: { "undersea-labels": UnderseaLabelLayers },
		})

		const errors = validateStyleMin(composedStyle)

		expect(errors).toEqual([])
	})

	test("declares native tree-points anchor, valid water-outline filter, and drops hidden casings", () => {
		const treePoints = BaseLayers.find((layer) => layer.id.endsWith("tree-points"))
		expect(treePoints?.type).toBe("circle")
		expect(resolveLayerToggle(treePoints!)).toMatchObject({ key: "trees" })

		const waterOutline = BaseLayers.find((layer) => layer.id.endsWith("water-outline"))
		expect(waterOutline?.type).toBe("line")
		expect(stringifyJSON(waterOutline?.type === "line" ? waterOutline.filter : null)).toContain('["get","kind"]')

		for (const deadID of [
			"roads_tunnels_minor_casing",
			"roads_tunnels_other_casing",
			"roads_tunnels_major_casing",
			"roads_highway_casing_late",
			"roads_link_casing",
		]) {
			expect(BaseLayers.some((layer) => layer.id === deadID)).toBe(false)
		}

		for (const layer of BaseLayers) {
			expect(resolveLayerToggle(layer)).not.toBeNull()
		}
	})
})
