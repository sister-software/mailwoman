// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// The build invokes GDAL (`gdalbuildvrt`, `gdalwarp`, `gdaldem`, `gdal_translate`, `gdaladdo`)
// and `pmtiles`, which a hosted runner's image doesn't have.

// ci-runner: mailwoman-data

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { buildBathymetryPMTiles } from "#tools/bathymetry"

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
