// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import type { RangeDatabase } from "#httpvfs/database"
import { RangeStreetTable } from "#httpvfs/street/table"

function wrapSQLiteAsRange(db: DatabaseClient<StreetTableDatabase>): RangeDatabase {
	return {
		query: async <Row>(sql: string, params: readonly (string | number | null)[] = []) =>
			db.prepare(sql).all(...params) as Row[],
		bytesRead: async () => 0,
	}
}

describe("RangeStreetTable schema v2 autocomplete", () => {
	it("answers findStreetPrefixes and findCrossingCompletions over schema v2 tables", async () => {
		await using dir = await temporaryDirectory("range-street-v2-")
		const dbPath = dir.path("streets.db")
		const lakeGroveID = 85_978_479
		const h3Res5 = 555_123

		using db = new DatabaseClient<StreetTableDatabase>(dbPath)
		db.exec(STREET_TABLE_DDL)

		const astorKey = String(normalizeStreetForKey("Astor Ct"))
		const dietzKey = String(normalizeStreetForKey("Dietz Ave"))

		db.prepare("INSERT INTO street VALUES (?, ?, ?, ?, ?, ?)").run(
			1,
			"Astor Ct",
			40.858,
			-73.118,
			320,
			stringifyJSON([40.858, -73.118])
		)

		db.prepare("INSERT INTO street VALUES (?, ?, ?, ?, ?, ?)").run(
			2,
			"Dietz Ave",
			40.859,
			-73.119,
			950,
			stringifyJSON([40.859, -73.119])
		)

		db.prepare("INSERT INTO street_place VALUES (?, ?, ?, ?, ?)").run(astorKey, lakeGroveID, 1, 40.858, -73.118)
		db.prepare("INSERT INTO street_place VALUES (?, ?, ?, ?, ?)").run(dietzKey, lakeGroveID, 2, 40.859, -73.119)

		db.prepare("INSERT INTO street_place_prefix VALUES (?, ?, ?, ?, ?, ?, ?)").run(
			lakeGroveID,
			astorKey,
			1,
			"Astor Ct",
			40.858,
			-73.118,
			320
		)

		db.prepare("INSERT INTO street_h3_prefix VALUES (?, ?, ?, ?, ?, ?, ?)").run(
			h3Res5,
			dietzKey,
			2,
			"Dietz Ave",
			40.859,
			-73.119,
			950
		)

		db.prepare("INSERT INTO street_crossing_adj VALUES (?, ?, ?, ?, ?, ?, ?)").run(
			1,
			dietzKey,
			"Dietz Ave",
			10,
			40.8585,
			-73.1185,
			2
		)

		db.prepare("INSERT INTO street_crossing_adj VALUES (?, ?, ?, ?, ?, ?, ?)").run(
			2,
			astorKey,
			"Astor Ct",
			10,
			40.8585,
			-73.1185,
			2
		)

		const range = new RangeStreetTable(wrapSQLiteAsRange(db))

		const prefixHits = await range.findStreetPrefixes({ prefix: "Ast", places: [lakeGroveID] })

		expect(prefixHits.map((hit) => hit.name)).toEqual(["Astor Ct"])

		const h3Hits = await range.findStreetPrefixes({ prefix: "Die", h3Cell: h3Res5 })

		expect(h3Hits.map((hit) => hit.name)).toEqual(["Dietz Ave"])

		const crossings = await range.findCrossingCompletions({
			firstStreet: "Dietz Ave",
			secondPrefix: "Ast",
			places: [lakeGroveID],
		})

		expect(crossings).toHaveLength(1)
		expect(crossings[0]).toMatchObject({ firstStreet: "Dietz Ave", secondStreet: "Astor Ct" })
	})

	it("returns [] on v1 tables lacking schema v2 tables or manifest capabilities", async () => {
		await using dir = await temporaryDirectory("range-street-v1-")
		const dbPath = dir.path("streets-v1.db")

		using db = new DatabaseClient<StreetTableDatabase>(dbPath)

		db.exec(`
			CREATE TABLE street (id INTEGER PRIMARY KEY, name TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, meters REAL NOT NULL, points TEXT NOT NULL);
			CREATE TABLE street_name (name_key TEXT NOT NULL, street_id INTEGER NOT NULL, min_lat REAL NOT NULL, max_lat REAL NOT NULL, min_lon REAL NOT NULL, max_lon REAL NOT NULL, PRIMARY KEY (name_key, street_id)) WITHOUT ROWID;
			CREATE TABLE street_place (name_key TEXT NOT NULL, place_id INTEGER NOT NULL, street_id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, PRIMARY KEY (name_key, place_id, street_id)) WITHOUT ROWID;
			CREATE TABLE street_crossing (a_key TEXT NOT NULL, b_key TEXT NOT NULL, id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, nodes INTEGER NOT NULL, PRIMARY KEY (a_key, b_key, id)) WITHOUT ROWID;
			CREATE TABLE street_crossing_place (crossing_id INTEGER NOT NULL, place_id INTEGER NOT NULL, PRIMARY KEY (crossing_id, place_id)) WITHOUT ROWID;
		`)

		const byMaster = new RangeStreetTable(wrapSQLiteAsRange(db))

		await expect(byMaster.findStreetPrefixes({ prefix: "Ast", places: [1] })).resolves.toEqual([])
		await expect(byMaster.findCrossingCompletions({ firstStreet: "Astor Ct", places: [1] })).resolves.toEqual([])

		const byManifest = new RangeStreetTable(wrapSQLiteAsRange(db), { capabilities: ["streets", "crossings"] })

		await expect(byManifest.findStreetPrefixes({ prefix: "Ast", places: [1] })).resolves.toEqual([])
		await expect(byManifest.findCrossingCompletions({ firstStreet: "Astor Ct", places: [1] })).resolves.toEqual([])
	})
})
