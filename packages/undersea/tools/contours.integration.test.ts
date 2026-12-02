// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

// The build invokes GDAL (`gdalbuildvrt`, `gdalwarp`, `gdal_contour`), `tippecanoe`,
// and `pmtiles`, which a hosted runner's image doesn't have.

// ci-runner: mailwoman-data

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { buildBathymetryContoursPMTiles } from "#tools/contours"

describe("buildBathymetryContoursPMTiles", () => {
	test("builds a z4..z6 vector isobath PMTiles archive from a synthetic bathymetry basin", async () => {
		await using scratch = await temporaryDirectory("contours-int-")

		const ascPath = resolvePath(scratch.path, "basin.asc")
		const tifPath = resolvePath(scratch.path, "basin.tif")
		const outPath = resolvePath(scratch.path, "contours.pmtiles")

		// Synthetic ocean basin sloping from 0 m at the edges to -5000 m in the center.
		const rows: string[] = [
			"ncols 18",
			"nrows 9",
			"xllcorner -180",
			"yllcorner -90",
			"cellsize 20",
			"NODATA_value -99999",
		]

		for (let r = 0; r < 9; r++) {
			const values: string[] = []

			for (let c = 0; c < 18; c++) {
				const dx = Math.abs(c - 8.5) / 8.5
				const dy = Math.abs(r - 4) / 4
				const dist = Math.hypot(dx, dy)
				const elev = Math.round(Math.min(200, -5000 * Math.max(0, 1 - dist)))

				values.push(String(elev))
			}

			rows.push(values.join(" "))
		}

		await writeLocalTextFile(rows, ascPath)
		await runFile("gdal_translate", ["-a_srs", "EPSG:4326", "-ot", "Float32", ascPath, tifPath])

		const result = await buildBathymetryContoursPMTiles({
			inputFiles: [tifPath],
			outPath,
			minZoom: 4,
			maxZoom: 6,
			smoothWidth: 180,
			smoothHeight: 90,
			contourWidth: 360,
			contourHeight: 180,
			tilesetName: "bathymetry-contours-test",
		})

		expect(result.bytes).toBeGreaterThan(0)
		expect(result.keptCount).toBeGreaterThan(0)
		expect(result.keptByDepthM[100]).toBeGreaterThan(0)
		expect(result.keptByDepthM[1000]).toBeGreaterThan(0)
		expect(result.keptByDepthM[2000]).toBeGreaterThan(0)
		expect(result.keptByDepthM[4000]).toBeGreaterThan(0)
		expect(result.sha256).toMatch(/^[0-9a-f]{64}$/u)

		const { stdout } = await runFile("pmtiles", ["show", outPath])

		expect(stdout).toContain("tile type: mvt")
		expect(stdout).toContain("min zoom: 4")
		expect(stdout).toContain("max zoom: 6")
		expect(stdout).toContain("isobaths")
	})
})
