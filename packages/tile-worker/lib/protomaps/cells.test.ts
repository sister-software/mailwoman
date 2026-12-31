// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { loadCellManifest, resolveCellArchiveName, tileJSONFromCellManifest } from "#protomaps/cells"

type Manifest = Parameters<typeof resolveCellArchiveName>[0]

const SAMPLE_MANIFEST: Manifest = {
	schema_version: 1,
	cell_zoom: 6,
	min_zoom: 0,
	max_zoom: 15,
	tile_type: "mvt",
	overview: "z0-z6.pmtiles",
	bounds: [-180, -85.05112878, 180, 85.05112878],
	center: [0, 20, 6],
	vector_layers: [{ id: "roads", source: "planet.v5", fields: {} }],
	cells: {
		"6/31/21": "cells/0009b2-a1b2c3d4.pmtiles",
		"6/56/25": "cells/000d10-deadbeef.pmtiles",
	},
}

describe("cell-partitioned PMTiles routing", () => {
	it("routes z0..z6 to the overview archive and z7..z15 to the content-addressed cell archive", () => {
		expect(resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [0, 0, 0])).toEqual({
			archiveName: "planet.v5/z0-z6",
			immutable: false,
		})

		expect(resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [6, 31, 21])).toEqual({
			archiveName: "planet.v5/z0-z6",
			immutable: false,
		})

		// z14 London tile (8186, 5448) shifts right by 8 bits to z6 (31, 21).
		expect(resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [14, 8186, 5448])).toEqual({
			archiveName: "planet.v5/cells/0009b2-a1b2c3d4",
			immutable: true,
		})

		// z15 Tokyo tile (29_103, 12_905) shifts right by 9 bits to z6 (56, 25).
		expect(resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [15, 29_103, 12_905])).toEqual({
			archiveName: "planet.v5/cells/000d10-deadbeef",
			immutable: true,
		})
	})

	it("returns null for ocean cells absent from the manifest and rejects out-of-range zooms", () => {
		expect(resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [14, 100, 100])).toBeNull()
		expect(() => resolveCellArchiveName(SAMPLE_MANIFEST, "planet.v5", [16, 0, 0])).toThrow(/above the maximum/)

		const b3dManifest: Manifest = {
			...SAMPLE_MANIFEST,
			min_zoom: 12,
			max_zoom: 14,
			tile_type: "bin",
		}

		expect(() => resolveCellArchiveName(b3dManifest, "buildings3d", [11, 0, 0])).toThrow(/below the minimum/)

		expect(tileJSONFromCellManifest(b3dManifest, "buildings3d").tiles).toEqual([
			"https://tiles.mailwoman.post/buildings3d/{z}/{x}/{y}.bin",
		])
	})

	it("caches manifest hits and single-archive misses per isolate", async () => {
		let gets = 0

		const bucket = {
			get: async (key: string) => {
				gets += 1

				if (key === "tiles/planet.v5/cells-manifest.json") {
					return { json: async () => SAMPLE_MANIFEST }
				}

				return null
			},
		}

		expect(await loadCellManifest(bucket, "tiles", "planet.v4")).toBeNull()
		expect(await loadCellManifest(bucket, "tiles", "planet.v4")).toBeNull()
		expect(gets).toBe(1)

		const loaded = await loadCellManifest(bucket, "tiles", "planet.v5")

		expect(loaded?.overview).toBe("z0-z6.pmtiles")
		expect(await loadCellManifest(bucket, "tiles", "planet.v5")).toEqual(loaded)
		expect(gets).toBe(2)
	})

	it("isolates concurrent R2 reads across requests and caches resolved manifests afterward", async () => {
		let gets = 0

		const bucket = {
			get: async () => {
				gets += 1
				await Promise.resolve()

				return null
			},
		}

		const results = await Promise.all([
			loadCellManifest(bucket, "tiles-burst", "streets-2026-12"),
			loadCellManifest(bucket, "tiles-burst", "streets-2026-12"),
			loadCellManifest(bucket, "tiles-burst", "streets-2026-12"),
		])

		expect(results).toEqual([null, null, null])
		expect(gets).toBe(3)

		expect(await loadCellManifest(bucket, "tiles-burst", "streets-2026-12")).toBeNull()
		expect(gets).toBe(3)
	})
})
