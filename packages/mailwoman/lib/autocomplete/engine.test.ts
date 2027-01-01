// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { createCandidateAncestorTable } from "@mailwoman/resolver-wof-sqlite/candidate/ancestors/schema"
import { createCandidateDel1 } from "@mailwoman/resolver-wof-sqlite/candidate/del1"
import {
	type CandidateDatabase,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { NodeAutocompleteEngine } from "#autocomplete/engine"

describe("NodeAutocompleteEngine", () => {
	it("routes places, landmarks, crossings, and streets through the shared deterministic router", async () => {
		await using dir = await temporaryDirectory("mw-node-ac-")
		const dataRoot = dir.path
		const wofDir = dataRoot("db", "wof")
		const poiDir = dataRoot("db", "poi")
		const streetDir = dataRoot("db", "streets", "us", "2026-12-10")

		await makeDirectories(wofDir)
		await makeDirectories(poiDir)
		await makeDirectories(streetDir)

		{
			using db = new DatabaseClient<CandidateDatabase>(wofDir("candidate.db"))
			await createCandidateStagingTables(db)
			await createCandidateTable(db)
			await createCandidateAncestorTable(db)

			db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(1, "US")
			db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(2, "FR")
			db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(1, "region")
			db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(4, "locality")

			const ins = db.prepare(
				"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
			)

			ins.run("lake grove", 1, 10, 4, -4.04, 85_978_479, "Lake Grove", 40.8582, -73.1173, 11_000, 1)
			ins.run("paris", 2, 20, 4, -6.32, 101_751_119, "Paris", 48.8566, 2.3522, 2_100_000, 1)

			db.prepare(
				"INSERT INTO candidate_ancestor (spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?)"
			).run(85_978_479, 1, 10, 1, "New York", "new york", 1)

			await createCandidateDel1(db)
		}

		{
			using db = new DatabaseClient<Record<string, unknown>>(poiDir("landmarks.db"))

			db.exec(`
				CREATE TABLE landmark_name (
					name_key TEXT NOT NULL,
					qid TEXT NOT NULL,
					name TEXT NOT NULL,
					kind TEXT NOT NULL,
					country TEXT,
					latitude REAL NOT NULL,
					longitude REAL NOT NULL,
					sitelinks INTEGER NOT NULL,
					code TEXT,
					is_primary INTEGER NOT NULL,
					importance REAL,
					h3_cell INTEGER,
					PRIMARY KEY (name_key, qid)
				) WITHOUT ROWID;
			`)

			db.prepare("INSERT INTO landmark_name VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
				"eiffel tower",
				"Q243",
				"Eiffel Tower",
				"venue",
				"FR",
				48.8583,
				2.2945,
				191,
				null,
				1,
				null,
				null
			)
		}

		{
			using db = new DatabaseClient<StreetTableDatabase>(streetDir("streets-us-ny.db"))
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

			db.prepare("INSERT INTO street_place VALUES (?, ?, ?, ?, ?)").run(astorKey, 85_978_479, 1, 40.858, -73.118)
			db.prepare("INSERT INTO street_place VALUES (?, ?, ?, ?, ?)").run(dietzKey, 85_978_479, 2, 40.859, -73.119)

			db.prepare("INSERT INTO street_place_prefix VALUES (?, ?, ?, ?, ?, ?, ?)").run(
				85_978_479,
				astorKey,
				1,
				"Astor Ct",
				40.858,
				-73.118,
				320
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
		}

		await writeLocalJSONFile(
			{
				schemaVersion: 1,
				countries: {
					US: {
						version: "2026-12-10",
						manifest: "streets/us/2026-12-10/manifest.json",
						bbox: { minLat: 40.4, maxLat: 41.4, minLon: -74.5, maxLon: -71.8 },
					},
				},
			},
			dataRoot("db", "streets", "index.json")
		)

		await writeLocalJSONFile(
			{
				schemaVersion: 2,
				country: "US",
				version: "2026-12-10",
				source: "us-census-tiger",
				release: "2026-12-10",
				license: "Public Domain",
				attribution: "U.S. Census Bureau TIGER/Line",
				epistemicStatus: "designated",
				capabilities: ["streets", "crossings", "street-prefix", "crossing-adj"],
				regions: [
					{
						region: "us-ny",
						subdivision: "US-NY",
						bbox: { minLat: 40.4, maxLat: 41.4, minLon: -74.5, maxLon: -71.8 },
						file: { path: "streets/us/2026-12-10/streets-us-ny.db" },
					},
				],
			},
			streetDir("manifest.json")
		)

		using engine = await NodeAutocompleteEngine.open({ dataRoot, refuseODbL: true })

		const placeRes = await engine.suggest("Lake G")

		expect(placeRes.suggestions[0]).toMatchObject({
			value: "Lake Grove",
			label: "Lake Grove, New York, US",
			kind: "place",
		})

		const landmarkRes = await engine.suggest("Eiffel")

		expect(landmarkRes.suggestions[0]).toMatchObject({
			value: "Eiffel Tower",
			kind: "landmark",
			country: "FR",
		})

		const streetRes = await engine.suggest("Astor Ct, Lake G")

		expect(streetRes.shape).toBe("comma")
		expect(streetRes.usesOSM).toBe(false)

		expect(streetRes.suggestions[0]).toMatchObject({
			kind: "street",
			source: "us-census-tiger",
		})

		const crossingRes = await engine.suggest("Dietz Ave & Ast, Lake Grove")

		expect(crossingRes.shape).toBe("crossing")
		expect(crossingRes.usesOSM).toBe(false)

		expect(crossingRes.suggestions[0]).toMatchObject({
			kind: "intersection",
			value: "Dietz Ave & Astor Ct",
			source: "us-census-tiger",
		})
	})
})
