// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OCEAN_DEPTH_STOPS } from "@mailwoman/cartographer/base/ocean"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { buildBathymetryPMTiles, ETOPO_2022_TILE_NAMES, formatGDALColorReliefTable } from "#tools/bathymetry"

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

describe("buildBathymetryPMTiles", () => {
	test("builds a z2 RGBA PMTiles archive from a synthetic elevation raster and omits pure-land tiles", async () => {
		await using scratch = await temporaryDirectory("bathymetry-test-")

		// Create an 8x4 global ASCII grid: western hemisphere ocean (-3000 m), eastern hemisphere land (+500 m).
		const ascPath = resolvePath(scratch.path, "synthetic.asc")
		const tifPath = resolvePath(scratch.path, "synthetic.tif")
		const outPath = resolvePath(scratch.path, "bathymetry.pmtiles")

		const asc = [
			"ncols 8",
			"nrows 4",
			"xllcorner -180",
			"yllcorner -90",
			"cellsize 45",
			"NODATA_value -99999",
			"-3000 -3000 -3000 -3000 500 500 500 500",
			"-3000 -3000 -3000 -3000 500 500 500 500",
			"-3000 -3000 -3000 -3000 500 500 500 500",
			"-3000 -3000 -3000 -3000 500 500 500 500",
		].join("\n")

		await writeLocalTextFile(`${asc}\n`, ascPath)
		await runFile("gdal_translate", ["-a_srs", "EPSG:4326", "-ot", "Float32", ascPath, tifPath])

		const result = await buildBathymetryPMTiles({
			inputFiles: [tifPath],
			outPath,
			maxZoom: 2,
			tileFormat: "png",
			resampling: "cubicspline",
			tilesetName: "bathymetry-test",
		})

		expect(result.maxZoom).toBe(2)
		expect(result.bytes).toBeGreaterThan(0)
		expect(result.sha256).toMatch(/^[0-9a-f]{64}$/u)

		const { stdout } = await runFile("pmtiles", ["show", outPath])

		expect(stdout).toContain("tile type: png")
		expect(stdout).toContain("min zoom: 0")
		expect(stdout).toContain("max zoom: 2")
		// At z2 there are 16 tiles total, and 8 cover the eastern land half.
		// Pure-land tiles stay omitted from the archive.
		expect(stdout).not.toContain("addressed tiles count: 21")
	})
})
