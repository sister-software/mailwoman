// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoverageFineTileSetID } from "@mailwoman/cartographer/coverage"
import { SUPPORT_TARGETS } from "@mailwoman/codex/support"
import { describe, expect, test } from "vitest"

import {
	buildCoverageOverlays,
	buildSupportTargetDepthMap,
	FINE_CELLS_MIN_ZOOM,
	FOCUS_VIEWPORTS,
	getCoverageLegend,
	getInteractiveLayerIDs,
	inspectRenderedFeature,
	WORLD_VIEW,
} from "./layers.ts"
import { COVERAGE_MODES } from "./modes.ts"

describe("CoverageMap layers", () => {
	test("provides a focus viewport for every country in SUPPORT_TARGETS", () => {
		const deepest = buildSupportTargetDepthMap()

		for (const country of deepest.keys()) {
			const viewport = FOCUS_VIEWPORTS[country]
			expect(viewport, `missing FOCUS_VIEWPORTS entry for ${country}`).toBeDefined()
			expect(viewport!.zoom).toBeGreaterThan(WORLD_VIEW.zoom)
		}

		expect(deepest.size).toBe(new Set(SUPPORT_TARGETS.map((target) => target.country)).size)
	})

	test("keeps coverage-fine-v8 unmounted at world zoom and mounts it at fine zoom in ceiling mode", () => {
		const worldOverlays = buildCoverageOverlays({
			mode: "ceiling",
			colorMode: "light",
			zoom: WORLD_VIEW.zoom,
			selectedCountry: null,
		})

		const fineAtWorld = worldOverlays.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineAtWorld?.visible).toBe(false)

		const zoomedOverlays = buildCoverageOverlays({
			mode: "ceiling",
			colorMode: "dark",
			zoom: FINE_CELLS_MIN_ZOOM + 0.5,
			selectedCountry: null,
		})

		const fineAtZoom = zoomedOverlays.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineAtZoom?.visible).toBe(true)

		const supportAtZoom = buildCoverageOverlays({
			mode: "support",
			colorMode: "light",
			zoom: FINE_CELLS_MIN_ZOOM + 1,
			selectedCountry: null,
		})

		const fineInSupport = supportAtZoom.find((overlay) => overlay.id === CoverageFineTileSetID)
		expect(fineInSupport?.visible).toBe(false)
	})

	test("provides legends and interactive layers for every mode in both themes", () => {
		for (const mode of COVERAGE_MODES) {
			for (const colorMode of ["light", "dark"] as const) {
				const legend = getCoverageLegend(mode.id, colorMode)
				expect(legend.entries.length).toBeGreaterThanOrEqual(3)
				expect(getInteractiveLayerIDs(mode.id, WORLD_VIEW.zoom).length).toBeGreaterThan(0)
			}
		}
	})

	test("inspects jurisdiction features alongside codex support targets", () => {
		const inspection = inspectRenderedFeature({
			iso2: "US",
			name: "United States",
			parser_familiarity: "familiar",
			draws: 42_000_000,
			tier: "rooftop",
			rooftop_pct: 84,
		})

		expect(inspection).not.toBeNull()
		expect(inspection?.iso2).toBe("US")
		expect(inspection?.supportTargets.length).toBeGreaterThanOrEqual(2)
		expect(inspection?.parserFamiliarity).toBe("familiar")
		expect(inspection?.rooftopPct).toBe(84)
	})
})
