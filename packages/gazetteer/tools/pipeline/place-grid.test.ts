// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { readPlaceGrid } from "#tools/pipeline/place-grid"

const boxPolygon = (minLon: number, minLat: number, maxLon: number, maxLat: number) => ({
	type: "Polygon",
	coordinates: [
		[
			[minLon, minLat],
			[maxLon, minLat],
			[maxLon, maxLat],
			[minLon, maxLat],
			[minLon, minLat],
		],
	],
})

describe("readPlaceGrid", () => {
	it("orders containing places smallest-area first and distinguishes boundary, bbox, and none", async () => {
		await using dir = await temporaryDirectory("place-grid-")
		const candidatePath = dir.path("candidate.db")
		const boundariesPath = dir.path("wof-polygons.db")

		{
			using db = new DatabaseClient<CandidateDatabase>(candidatePath)

			db.exec(
				`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
				 CREATE TABLE country_codes (id INTEGER, code TEXT);
				 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
				   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
				 INSERT INTO placetype_codes VALUES (1, 'locality'), (2, 'neighbourhood'), (3, 'region');
				 INSERT INTO country_codes VALUES (1, 'LU');
				 -- Place 10: large locality box [49.5, 49.7] x [6.0, 6.3] (area 0.06), polygon covers southern half [49.5, 49.6]
				 -- Place 20: smaller neighborhood box [49.52, 49.58] x [6.05, 6.15] (area 0.006), full polygon
				 -- Place 30: small locality box [49.62, 49.68] x [6.0, 6.2] (area 0.012), polygon misses (49.65, 6.15)
				 -- Place 40: boundary-less locality box [49.70, 49.80] x [6.0, 6.2] (area 0.02), no polygon row
				 -- Place 50: region (excluded from sub-country place grid)
				 INSERT INTO candidate VALUES
				   (10, 1, 1, 1, 49.5, 49.7, 6.0, 6.3),
				   (20, 2, 1, 1, 49.52, 49.58, 6.05, 6.15),
				   (30, 1, 1, 1, 49.62, 49.68, 6.0, 6.2),
				   (40, 1, 1, 1, 49.70, 49.80, 6.0, 6.2),
				   (50, 3, 1, 1, 49.0, 50.5, 5.5, 6.6);`
			)
		}

		{
			using db = new DatabaseClient<PolygonDatabase>(boundariesPath)

			db.exec("CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL)")
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(10, stringifyJSON(boxPolygon(6, 49.5, 6.3, 49.6)))
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(20, stringifyJSON(boxPolygon(6.05, 49.52, 6.15, 49.58)))
			db.prepare("INSERT INTO polygons VALUES (?, ?)").run(30, stringifyJSON(boxPolygon(6, 49.62, 6.05, 49.64)))
		}

		const grid = readPlaceGrid({ candidatePath, boundariesPath, countries: ["LU"] })

		expect(grid.places).toBe(4)
		expect(grid.placesWithBoundary).toBe(3)

		// Inside both polygon 20 (smaller) and polygon 10 (larger): smallest first, basis = "boundary".
		const nested = grid.assign(49.55, 6.1)

		expect(nested.basis).toBe("boundary")
		expect(nested.ids).toEqual([20, 10])

		// Polygon gap inside boxes 10 and 30 (neither polygon covers 49.65, 6.15): smallest box 30 wins, basis = "bbox".
		const gap = grid.assign(49.65, 6.15)

		expect(gap.basis).toBe("bbox")
		expect(gap.ids).toEqual([30])

		// Inside boundary-less candidate 40: basis = "bbox".
		const noBoundary = grid.assign(49.75, 6.1)

		expect(noBoundary.basis).toBe("bbox")
		expect(noBoundary.ids).toEqual([40])

		// Outside every sub-country candidate box: basis = "none".
		const outside = grid.assign(48, 2)

		expect(outside.basis).toBe("none")
		expect(outside.ids).toEqual([])
	})

	it("returns an empty grid when countries is empty", async () => {
		await using dir = await temporaryDirectory("place-grid-empty-")
		const grid = readPlaceGrid({ candidatePath: dir.path("missing.db"), countries: [] })

		expect(grid.places).toBe(0)
		expect(grid.placesWithBoundary).toBe(0)
		expect(grid.assign(49.6, 6.1)).toEqual({ places: [], ids: [], basis: "none" })
	})
})
