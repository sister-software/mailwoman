// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OCEAN_DEPTH_STOPS } from "@mailwoman/cartographer/base/ocean"
import { describe, expect, test } from "vitest"

import { ETOPO_2022_TILE_NAMES, formatGDALColorReliefTable } from "#tools/bathymetry"

describe("ETOPO 2022 bathymetry helpers", () => {
	test("enumerates all 288 15-degree GeoTIFF tiles without duplicates", () => {
		expect(ETOPO_2022_TILE_NAMES).toHaveLength(288)
		expect(new Set(ETOPO_2022_TILE_NAMES).size).toBe(288)
		expect(ETOPO_2022_TILE_NAMES).toContain("ETOPO_2022_v1_15s_N90W180_surface.tif")
		expect(ETOPO_2022_TILE_NAMES).toContain("ETOPO_2022_v1_15s_N00E000_surface.tif")
		expect(ETOPO_2022_TILE_NAMES).toContain("ETOPO_2022_v1_15s_S75E165_surface.tif")
	})

	test("formats a GDAL RGBA color-relief table matching OCEAN_DEPTH_STOPS", () => {
		const table = formatGDALColorReliefTable(OCEAN_DEPTH_STOPS)

		expect(table).toBe(
			[
				"0 143 218 247 0",
				"-100 143 218 247 0",
				"-400 92 196 242 255",
				"-1500 53 172 232 255",
				"-4000 35 150 222 255",
				"-9000 22 121 201 255",
				"nv 0 0 0 0",
				"",
			].join("\n")
		)
	})
})
