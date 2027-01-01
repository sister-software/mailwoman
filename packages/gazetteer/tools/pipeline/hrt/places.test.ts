// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import {
	createPlaceImportanceTable,
	type PlaceImportanceDatabase,
} from "@mailwoman/resolver-wof-sqlite/schema/place-importance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { TextSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { buildHRTPlaces, placePopulationRank } from "#tools/pipeline/hrt/places"

async function createMinimalAdminDB(path: string): Promise<void> {
	using db = new DatabaseClient<PlaceImportanceDatabase>(path)

	await db.schema
		.createTable("spr")
		.addColumn("id", "integer", (c) => c.primaryKey())
		.addColumn("name", "text")
		.addColumn("placetype", "text")
		.addColumn("country", "text")
		.addColumn("latitude", "real", (c) => c.notNull())
		.addColumn("longitude", "real", (c) => c.notNull())
		.addColumn("min_latitude", "real", (c) => c.notNull())
		.addColumn("min_longitude", "real", (c) => c.notNull())
		.addColumn("max_latitude", "real", (c) => c.notNull())
		.addColumn("max_longitude", "real", (c) => c.notNull())
		.addColumn("is_current", "integer", (c) => c.notNull())
		.addColumn("is_deprecated", "integer", (c) => c.notNull())
		.addColumn("is_superseded", "integer", (c) => c.notNull())
		.addColumn("is_ceased", "integer", (c) => c.notNull())
		.execute()

	await db.schema
		.createTable("concordances")
		.addColumn("id", "integer", (c) => c.notNull())
		.addColumn("other_id", "text", (c) => c.notNull())
		.addColumn("other_source", "text", (c) => c.notNull())
		.execute()

	await db.schema
		.createTable("place_population")
		.addColumn("id", "integer", (c) => c.primaryKey())
		.addColumn("population", "integer", (c) => c.notNull())
		.execute()

	await createPlaceImportanceTable(db)

	const insertSpr = db.prepare(
		`INSERT INTO spr
		 (id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_superseded, is_ceased)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	)

	const insertConc = db.prepare("INSERT INTO concordances (id, other_id, other_source) VALUES (?, ?, 'wd:id')")
	const insertPop = db.prepare("INSERT INTO place_population (id, population) VALUES (?, ?)")

	const insertImp = db.prepare(
		"INSERT INTO place_importance (id, referential, encyclopedic, importance) VALUES (?, ?, ?, ?)"
	)

	// Australia (continental country) -> z1..5.
	insertSpr.run(1, "Australia", "country", "AU", -25, 134, -44, 113, -10, 154, 1, 0, 0, 0)
	insertConc.run(1, "Q408")
	insertPop.run(1, 26_000_000)
	insertImp.run(1, 0.9, 0.92, 0.92)

	// Andorra (microstate) -> z4..9.
	insertSpr.run(2, "Andorra", "country", "AD", 42.5, 1.5, 42.4, 1.4, 42.7, 1.8, 1, 0, 0, 0)
	insertConc.run(2, "Q228")
	insertPop.run(2, 77_000)
	insertImp.run(2, 0.4, 0.72, 0.65)

	// Fiji spans the antimeridian and stays below zoom 1.
	insertSpr.run(3, "Fiji", "country", "FJ", -18, 178, -21, -180, -12, 180, 1, 0, 0, 0)
	insertConc.run(3, "Q712")
	insertPop.run(3, 900_000)
	insertImp.run(3, 0.55, 0.72, 0.72)

	// Texas (US region -> included) vs Bavaria (DE region -> excluded from REGION_COUNTRIES).
	insertSpr.run(4, "Texas", "region", "US", 31, -99, 25.8, -106.6, 36.5, -93.5, 1, 0, 0, 0)
	insertConc.run(4, "Q1439")
	insertPop.run(4, 29_000_000)
	insertImp.run(4, 0.9, 0.85, 0.9)

	insertSpr.run(5, "Bavaria", "region", "DE", 48.8, 11.4, 47.3, 9, 50.6, 13.8, 1, 0, 0, 0)
	insertConc.run(5, "Q980")
	insertPop.run(5, 13_000_000)
	insertImp.run(5, 0.85, 0.82, 0.85)

	// Tokyo Metropolis is a region in WOF outside HRT_REGION_COUNTRIES.
	// Its Ogasawara Islands widen the bounding box and shift the centroid 27 km west of downtown Tokyo.
	insertSpr.run(10, "Tokyo", "region", "JP", 35.6751, 139.3933, 20.42, 136.07, 35.9, 153.99, 1, 0, 0, 0)
	insertConc.run(10, "Q1490")
	insertPop.run(10, 14_000_000)
	insertImp.run(10, 0.98, 0.95, 0.98)

	insertSpr.run(11, "Yokohama", "locality", "JP", 35.44, 139.64, 35.3, 139.5, 35.6, 139.7, 1, 0, 0, 0)
	insertConc.run(11, "Q38283")
	insertPop.run(11, 3_700_000)
	insertImp.run(11, 0.88, 0.79, 0.88)

	// Reykjavik (isolated national capital in sparse cell -> promoted early despite smaller population).
	insertSpr.run(12, "Reykjavik", "locality", "IS", 64.14, -21.94, 64.1, -22, 64.2, -21.8, 1, 0, 0, 0)
	insertConc.run(12, "Q1764")
	insertPop.run(12, 135_000)
	insertImp.run(12, 0.52, 0.76, 0.76)

	// Duplicate Wikidata ID on a locality vs country: country must win.
	insertSpr.run(13, "Andorra duplicate", "locality", "AD", 42.5, 1.5, 42.5, 1.5, 42.5, 1.5, 1, 0, 0, 0)
	insertConc.run(13, "Q228")
	insertPop.run(13, 22_000)
	insertImp.run(13, 0.35, 0.5, 0.5)

	// Inactive locality must be ignored.
	insertSpr.run(14, "Old City", "locality", "US", 40.7, -74, 40.7, -74, 40.7, -74, 0, 0, 0, 0)
	insertConc.run(14, "Q999999")
	insertPop.run(14, 9_000_000)
	insertImp.run(14, 0.95, 0.95, 0.95)

	// Puebla state shares its name with its admin-1 seat inside a wide bounding box and stays excluded.
	insertSpr.run(15, "Puebla", "region", "MX", 18.62, -98.19, 17.86, -99.07, 20.84, -96.72, 1, 0, 0, 0)
	insertConc.run(15, "Q79923")
	insertPop.run(15, 6_583_278)
	insertImp.run(15, 0.8, 0.72, 0.8)
}

describe("buildHRTPlaces", () => {
	it("writes hrt-compatible CSV with country spans, region filtering, capital boost, and grid de-crowding", async () => {
		await using tmp = await temporaryDirectory("hrt-places-")
		const adminDB = tmp.path("admin.db")
		const capitalsPath = tmp.path("capitals.json")
		const out = tmp.path("places.csv")

		await createMinimalAdminDB(adminDB.toString())

		await writeLocalJSONFile(
			{
				entries: [
					{ country: "JP", latitude: 35.6895, longitude: 139.6917, level: "national", k: ["tokyo"] },
					{ country: "IS", latitude: 64.14, longitude: -21.94, level: "national", k: ["reykjavik"] },
					{ country: "MX", latitude: 19.04, longitude: -98.2, level: "admin1", k: ["puebla"] },
				],
			},
			capitalsPath
		)

		const result = await buildHRTPlaces({ adminDB, capitalsPath, out })

		expect(result.countries).toBe(3)
		// Only Texas belongs to HRT_REGION_COUNTRIES.
		// Bavaria is excluded.
		expect(result.regions).toBe(1)
		expect(result.localities).toBe(3)
		expect(result.deduplicatedWikidata).toBe(1)

		const text = await readLocalTextFile(out)
		const lines = TextSpliterator.from(text.trim()).toArray()

		expect(lines[0]).toBe("wikidata,minzoom,maxzoom,rankmax,wof_id")

		const rows = new Map(
			lines.slice(1).map((line) => {
				const [wikidata, minZoom, maxZoom, rankMax, wofID] = line.split(",")

				return [
					wikidata!,
					{ minZoom: Number(minZoom), maxZoom: Number(maxZoom), rankMax: Number(rankMax), wofID: Number(wofID) },
				]
			})
		)

		// Australia gets continental z1..5, Andorra keeps its duplicate locality rankMax, and Fiji stays at z3 or deeper.
		expect(rows.get("Q408")).toEqual({ minZoom: 1, maxZoom: 5, rankMax: -1, wofID: 1 })
		expect(rows.get("Q228")).toEqual({ minZoom: 4, maxZoom: 9, rankMax: placePopulationRank(22_000), wofID: 2 })
		expect(rows.get("Q712")?.minZoom).toBeGreaterThanOrEqual(3)
		expect(rows.get("Q712")?.wofID).toBe(3)

		// Texas is included as a region, and Bavaria is omitted.
		expect(rows.get("Q1439")).toEqual({ minZoom: 3, maxZoom: 7, rankMax: -1, wofID: 4 })
		expect(rows.has("Q980")).toBe(false)

		// Tokyo wins the z2 cell over Yokohama, pushing Yokohama to a deeper zoom.
		expect(rows.get("Q1490")?.minZoom).toBe(2)
		expect(rows.get("Q1490")?.wofID).toBe(10)
		expect(rows.get("Q38283")?.minZoom).toBeGreaterThan(2)
		expect(rows.get("Q38283")?.wofID).toBe(11)
		expect(rows.get("Q1490")?.rankMax).toBe(14)

		// Reykjavik promoted at z3 by capital boost + sparse cell.
		expect(rows.get("Q1764")?.minZoom).toBe(3)
		expect(rows.get("Q1764")?.wofID).toBe(12)
		expect(rows.get("Q1764")?.rankMax).toBe(placePopulationRank(135_000) + 1)

		// Inactive locality and wide admin-1 province excluded.
		expect(rows.has("Q999999")).toBe(false)
		expect(rows.has("Q79923")).toBe(false)
	})
})
