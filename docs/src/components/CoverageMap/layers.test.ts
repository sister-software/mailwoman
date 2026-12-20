// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoverageFineTileSetID } from "@mailwoman/cartographer/coverage"
import { describe, expect, test } from "vitest"

import {
	buildCoverageOverlays,
	FINE_CELLS_MIN_ZOOM,
	getCoverageLegend,
	getInteractiveLayerIDs,
	inspectRenderedFeature,
	WORLD_VIEW,
} from "./layers.ts"
import { COVERAGE_MODES, REGION_PRESETS } from "./modes.ts"

describe("CoverageMap layers", () => {
	test("defaults to OpenStreetMap mode and keeps fine H3 cells unmounted at world zoom", () => {
		expect(COVERAGE_MODES[0]?.id).toBe("osm")
		expect(REGION_PRESETS[0]?.id).toBe("world")

		const worldOverlays = buildCoverageOverlays({
			mode: "osm",
			colorMode: "light",
			zoom: WORLD_VIEW.zoom,
			selectedCountry: null,
		})

		const fineAtWorld = worldOverlays.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineAtWorld?.visible).toBe(false)

		const zoomedOverlays = buildCoverageOverlays({
			mode: "osm",
			colorMode: "dark",
			zoom: FINE_CELLS_MIN_ZOOM + 0.5,
			selectedCountry: null,
		})

		const fineAtZoom = zoomedOverlays.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineAtZoom?.visible).toBe(true)

		const parsingAtZoom = buildCoverageOverlays({
			mode: "parsing",
			colorMode: "light",
			zoom: FINE_CELLS_MIN_ZOOM + 1,
			selectedCountry: null,
		})

		const fineInParsing = parsingAtZoom.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineInParsing?.visible).toBe(false)
	})

	test("provides aligned four-tier legends for lookup modes and interactive layers in both themes", () => {
		for (const mode of COVERAGE_MODES) {
			for (const colorMode of ["light", "dark"] as const) {
				const legend = getCoverageLegend(mode.id, colorMode)
				const expectedMinEntries = mode.id === "parsing" ? 3 : 4
				expect(legend.entries).toHaveLength(expectedMinEntries)
				expect(legend.entries.some((entry) => /gazetteer|centroid/i.test(entry.label))).toBe(false)
				expect(getInteractiveLayerIDs(mode.id, WORLD_VIEW.zoom).length).toBeGreaterThan(0)
			}
		}
	})

	test("inspects OSM rooftop countries, regional subdivisions, and permissive percentages cleanly", () => {
		const germany = inspectRenderedFeature(
			{
				iso2: "DE",
				kind: "country",
				name: "Germany",
				tier: "postcode",
				postcode_pct: 84,
			},
			"osm"
		)

		expect(germany?.iso2).toBe("DE")
		expect(germany?.hasOSMRooftop).toBe(true)
		expect(germany?.lookupLevel).toBe("Exact building")

		const newHampshire = inspectRenderedFeature(
			{
				iso2: "US",
				kind: "region",
				name: "New Hampshire",
				tier: "street",
				street_pct: 92,
			},
			"osm",
			"en"
		)

		expect(newHampshire?.name).toBe("New Hampshire, United States")
		expect(newHampshire?.lookupLevel).toBe("Street level")
		expect(newHampshire?.streetPct).toBe(92)

		const latvia = inspectRenderedFeature(
			{
				iso2: "LV",
				kind: "country",
				name: "Latvia",
				tier: "postcode",
				rooftop_pct: 41,
				postcode_pct: 10,
			},
			"permissive"
		)

		expect(latvia?.lookupLevel).toBe("Postal area")
		expect(latvia?.rooftopPct).toBe(41)
	})
})
