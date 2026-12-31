// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { metaCanopyTileQuadkey, metaCanopyTileURL, worldCoverTileName, worldCoverTileURL } from "#tools/tiles/nature"

describe("nature COG tile indexing", () => {
	test("computes Meta/WRI zoom-9 quadkey and URL for Prospect Park, Brooklyn", () => {
		expect(metaCanopyTileQuadkey(-73.969, 40.663)).toBe("032010110")

		expect(metaCanopyTileURL(-73.969, 40.663)).toBe(
			"https://dataforgood-fb-data.s3.us-east-1.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/032010110.tif"
		)
	})

	test("computes 3-degree ESA WorldCover tile names across hemispheres", () => {
		expect(worldCoverTileName(-73.969, 40.663)).toBe("ESA_WorldCover_10m_2021_v200_N39W075_Map.tif")
		expect(worldCoverTileName(139.7, 35.68)).toBe("ESA_WorldCover_10m_2021_v200_N33E138_Map.tif")
		expect(worldCoverTileName(-46.63, -23.55)).toBe("ESA_WorldCover_10m_2021_v200_S24W048_Map.tif")

		expect(worldCoverTileURL(-73.969, 40.663)).toBe(
			"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N39W075_Map.tif"
		)
	})
})
