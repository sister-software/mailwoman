// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { BathymetryTileSetID, HillshadeTileSetID, TerrainTileSetID } from "@mailwoman/cartographer/base/terrain"
import {
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanLandTextureTileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { describe, expect, it } from "vitest"

import { createHeroBasemapStyle } from "./basemap.ts"

describe("createHeroBasemapStyle", () => {
	it("uses Earth's split default sources in Mercator without DEM terrain, 3D extrusions, or POI venue labels", () => {
		const style = createHeroBasemapStyle("en")

		expect(style.projection).toBeUndefined()
		expect(style.sources).not.toHaveProperty(HillshadeTileSetID)
		expect(style.sources).not.toHaveProperty(TerrainTileSetID)
		expect(style.sources).not.toHaveProperty(MailwomanTreesTileSetID)
		expect(Object.keys(style.sources)).toContain(MailwomanBaseTileSetID)
		expect(Object.keys(style.sources)).toContain(MailwomanStreetsTileSetID)
		expect(Object.keys(style.sources)).toContain(MailwomanBuildingsTileSetID)
		expect(Object.keys(style.sources)).toContain(MailwomanLandTextureTileSetID)
		expect(Object.keys(style.sources)).toContain(BathymetryTileSetID)

		expect(style.layers.some((layer) => layer.type === "fill-extrusion")).toBe(false)
		expect(style.layers.some((layer) => "source" in layer && layer.source === HillshadeTileSetID)).toBe(false)
		expect(style.layers.some((layer) => "source" in layer && layer.source === MailwomanTreesTileSetID)).toBe(false)
		expect(style.layers.some((layer) => layer.id.startsWith("pois"))).toBe(false)
		expect(style.layers.some((layer) => "source-layer" in layer && layer["source-layer"] === "pois")).toBe(false)
		expect(style.layers.some((layer) => layer.id === "buildings" && layer.type === "fill")).toBe(true)

		const background = style.layers.find((layer) => layer.type === "background")
		expect(background && "paint" in background && Array.isArray(background.paint?.["background-color"])).toBe(true)

		// Symbol text sizes shouldn't continuously interpolate on zoom during animated dives.
		const zoomResizingSymbols = style.layers.filter((layer) => {
			if (layer.type !== "symbol" || !layer.layout || !("text-size" in layer.layout)) return false
			const textSize = layer.layout["text-size"]

			return (
				Array.isArray(textSize) &&
				textSize[0] === "interpolate" &&
				Array.isArray(textSize[2]) &&
				textSize[2][0] === "zoom"
			)
		})

		expect(zoomResizingSymbols).toEqual([])
	})
})
