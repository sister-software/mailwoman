// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { WOFReverseGeocoder } from "@mailwoman/resolver-wof-sqlite"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { expect, test } from "vitest"

import { resolvePolygonDBPath } from "#engine/reverse"

test("resolvePolygonDBPath discovers dataRoot/db/wof/wof-polygons.db and enables polygon containment", async () => {
	await using tmp = await temporaryDirectory("mailwoman-reverse-poly-")
	const wofDir = tmp.path("db", "wof")

	await makeDirectories(wofDir)
	const adminDBPath = wofDir("admin-global-priority.db")
	const polygonDBPath = wofDir("wof-polygons.db")

	{
		using adminDB = new DatabaseClient<Record<string, unknown>>(adminDBPath)

		adminDB.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY,
				name TEXT NOT NULL,
				placetype TEXT NOT NULL,
				country TEXT,
				parent_id INTEGER,
				latitude REAL NOT NULL,
				longitude REAL NOT NULL,
				is_current INTEGER NOT NULL DEFAULT 1,
				is_deprecated INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE ancestors (
				id INTEGER NOT NULL,
				ancestor_id INTEGER NOT NULL,
				ancestor_placetype TEXT NOT NULL
			);
			CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lon, max_lon, min_lat, max_lat);
		`)

		adminDB
			.prepare(
				"INSERT INTO spr (id, name, placetype, country, parent_id, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?)"
			)
			.run(1, "Paris", "locality", "FR", null, 48.8566, 2.3522)

		adminDB
			.prepare("INSERT INTO place_bbox (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)")
			.run(1, 2.25, 2.45, 48.8, 48.92)
	}

	{
		using polyDB = new DatabaseClient<Record<string, unknown>>(polygonDBPath)

		polyDB.exec("CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL)")

		polyDB.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)").run(
			1,
			stringifyJSON({
				type: "Polygon",
				coordinates: [
					[
						[2.25, 48.8],
						[2.45, 48.8],
						[2.45, 48.92],
						[2.25, 48.92],
						[2.25, 48.8],
					],
				],
			})
		)
	}

	const discovered = await resolvePolygonDBPath(tmp.path)
	expect(discovered).toBe(polygonDBPath.toString())

	using geocoder = new WOFReverseGeocoder({ adminDBPath, polygonDBPath: discovered })
	const result = await geocoder.reverseGeocode(48.8566, 2.3522)
	expect(result.containment).toBe("polygon")
	expect(result.hierarchy[0]?.name).toBe("Paris")
})
