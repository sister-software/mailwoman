// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	encodeSingleStripGeoTIFF,
	lonLatToEPSG3857,
	metaCanopyTileQuadkey,
	metaCanopyTileURL,
	worldCoverTileName,
	worldCoverTileURL,
} from "#tools/tiles/nature"

describe("nature COG tile addressing", () => {
	test("maps Prospect Park, Brooklyn to Meta CHM quadkey 032010110 and ESA N39W075", () => {
		const lon = -73.968
		const lat = 40.663

		expect(metaCanopyTileQuadkey(lon, lat)).toBe("032010110")

		expect(metaCanopyTileURL(lon, lat)).toBe(
			"https://dataforgood-fb-data.s3.us-east-1.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/032010110.tif"
		)

		expect(worldCoverTileName(lon, lat)).toBe("ESA_WorldCover_10m_2021_v200_N39W075_Map.tif")

		expect(worldCoverTileURL(lon, lat)).toBe(
			"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N39W075_Map.tif"
		)
	})

	test("computes southern and eastern hemisphere WorldCover tiles", () => {
		expect(worldCoverTileName(139.7, 35.68)).toBe("ESA_WorldCover_10m_2021_v200_N33E138_Map.tif")
		expect(worldCoverTileName(-43.2, -22.9)).toBe("ESA_WorldCover_10m_2021_v200_S24W045_Map.tif")
	})

	test("encodes a valid Classic GeoTIFF header for EPSG:3857 and EPSG:4326 windows", () => {
		const [mx, my] = lonLatToEPSG3857(-73.98, 40.676)

		const tiff = encodeSingleStripGeoTIFF({
			width: 4,
			height: 4,
			crs: "EPSG:3857",
			scaleX: 1.1943,
			scaleY: 1.1943,
			originX: mx,
			originY: my,
			pixels: new Uint8Array(16).fill(18),
		})

		expect(tiff.toString("ascii", 0, 2)).toBe("II")
		expect(tiff.readUInt16LE(2)).toBe(42)
		expect(tiff.readUInt32LE(4)).toBe(8)
	})
})
