// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, test } from "vitest"

import {
	CoverageCeilingLayers,
	CoverageCeilingTileSetID,
	CoverageFineLayers,
	CoverageFineTileSetID,
	CoverageLayers,
	CoverageLegends,
	createCoverageSource,
} from "#coverage"

describe("the v8 coverage layers", () => {
	test("validate as a MapLibre style with crossfade and Value-by-Alpha expressions", () => {
		const style = {
			version: 8 as const,
			sources: {
				[CoverageCeilingTileSetID]: createCoverageSource("https://tiles.mailwoman.post/coverage-ceiling-v9.json"),
				[CoverageFineTileSetID]: createCoverageSource("https://tiles.mailwoman.post/coverage-fine-v8.json"),
			},
			layers: CoverageLayers,
		}

		expect(validateStyleMin(style)).toEqual([])
		expect(CoverageCeilingLayers.length).toBeGreaterThan(0)
		expect(CoverageFineLayers.length).toBeGreaterThan(0)
		expect(Object.keys(CoverageLegends).toSorted()).toEqual(["diagnostic", "retrieval"])
	})
})
