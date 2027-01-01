// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildFSTFromWOF, isPointOnlyUnpopulatedRoadNeighborhood } from "#fst/builder"
import type { WOFDatabase } from "#schema"

describe("isPointOnlyUnpopulatedRoadNeighborhood", () => {
	it("flags unpopulated point-only neighborhoods whose primary name ends in a road designator", () => {
		for (const name of ["Bellary Rd", "Outer Ring Road", "DVG Road", "Sahkar Marg", "Anna Salai"]) {
			expect(
				isPointOnlyUnpopulatedRoadNeighborhood({
					placetype: "neighbourhood",
					name,
					population: 0,
					min_latitude: 13.04691,
					max_latitude: 13.04691,
					min_longitude: 77.59146,
					max_longitude: 77.59146,
				}),
				name
			).toBe(true)
		}
	})

	it("keeps populated neighborhoods, polygon-backed neighborhoods, non-neighborhoods, and single-word names", () => {
		// Populated neighborhood stays.
		expect(
			isPointOnlyUnpopulatedRoadNeighborhood({
				placetype: "neighbourhood",
				name: "Abbey Road",
				population: 12_000,
				min_latitude: 51.53,
				max_latitude: 51.53,
				min_longitude: -0.17,
				max_longitude: -0.17,
			})
		).toBe(false)

		// Polygon-backed neighborhood stays.
		expect(
			isPointOnlyUnpopulatedRoadNeighborhood({
				placetype: "neighbourhood",
				name: "Bellary Rd",
				population: 0,
				min_latitude: 13.04,
				max_latitude: 13.06,
				min_longitude: 77.58,
				max_longitude: 77.6,
			})
		).toBe(false)

		// Locality ending in Road stays.
		expect(
			isPointOnlyUnpopulatedRoadNeighborhood({
				placetype: "locality",
				name: "Mira Road",
				population: 0,
				min_latitude: 19.27,
				max_latitude: 19.27,
				min_longitude: 72.86,
				max_longitude: 72.86,
			})
		).toBe(false)

		// Single-word village name (`Salai`) stays.
		expect(
			isPointOnlyUnpopulatedRoadNeighborhood({
				placetype: "neighbourhood",
				name: "Salai",
				population: 0,
				min_latitude: 21.87,
				max_latitude: 21.87,
				min_longitude: 79.08,
				max_longitude: 79.08,
			})
		).toBe(false)
	})
})

describe("buildFSTFromWOF road-neighborhood exclusion", () => {
	it("excludes point-only unpopulated road-named neighborhoods while keeping populated and polygon-backed ones", async () => {
		await using dir = await temporaryDirectory("fst-road-nbhd-")
		const dbPath = dir.path("wof.db")

		{
			using db = new DatabaseClient<WOFDatabase>(dbPath)

			db.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY,
					parent_id INTEGER,
					name TEXT,
					placetype TEXT,
					country TEXT,
					latitude REAL,
					longitude REAL,
					min_latitude REAL,
					max_latitude REAL,
					min_longitude REAL,
					max_longitude REAL,
					is_current INTEGER
				);
				CREATE TABLE names (
					id INTEGER,
					name TEXT,
					language TEXT,
					privateuse TEXT
				);
				CREATE TABLE place_population (
					id INTEGER PRIMARY KEY,
					population INTEGER NOT NULL
				);
				INSERT INTO spr VALUES
					(1, -1, 'Bellary Rd', 'neighbourhood', 'IN', 13.04691, 77.59146, 13.04691, 13.04691, 77.59146, 77.59146, 1),
					(2, -1, 'Indiranagar', 'neighbourhood', 'IN', 12.9784, 77.6408, 12.9784, 12.9784, 77.6408, 77.6408, 1),
					(3, -1, 'Church Street', 'neighbourhood', 'IN', 12.975, 77.605, 12.97, 12.98, 77.60, 77.61, 1),
					(4, -1, 'Abbey Road', 'neighbourhood', 'IN', 12.97, 77.60, 12.97, 12.97, 77.60, 77.60, 1);
				INSERT INTO place_population VALUES (1, 0), (2, 0), (3, 0), (4, 5000);
			`)
		}

		const built = await buildFSTFromWOF({ dbPath, countries: ["IN"] })

		expect(built.matcher.query("Bellary Rd").accepting).toHaveLength(0)
		expect(built.matcher.query("Indiranagar").accepting).toHaveLength(1)
		expect(built.matcher.query("Church Street").accepting).toHaveLength(1)
		expect(built.matcher.query("Abbey Road").accepting).toHaveLength(1)
		expect(built.result.placeCount).toBe(3)
	})
})
