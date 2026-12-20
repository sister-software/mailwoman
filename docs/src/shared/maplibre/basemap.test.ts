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
	it("uses Earth's split default sources in Mercator without DEM terrain or 3D extrusions", () => {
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
		expect(style.layers.some((layer) => layer.id === "buildings" && layer.type === "fill")).toBe(true)
	})
})
