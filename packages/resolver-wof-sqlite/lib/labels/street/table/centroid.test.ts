// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createLayerManifestTable, writeLayerManifest } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { normalizeStreetForKey } from "#labels/street/normalize"
import { crossingKeys, STREET_TABLE_DDL, type StreetTableDatabase } from "#labels/street/table"
import { StreetTableCentroidLookup } from "#labels/street/table/centroid"

describe("StreetTableCentroidLookup", () => {
	it("scopes streets.db lookups by WOF place ID, falls back to near coordinates, and reads layer_manifest release", async () => {
		await using dir = await temporaryDirectory("street-table-centroid-")
		const dbPath = dir.path("streets.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(STREET_TABLE_DDL)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Grand-Rue",
				49.9332,
				6.2065,
				400,
				stringifyJSON([49.9332, 6.2065])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				2,
				"Grand-Rue",
				49.612,
				6.1291,
				500,
				stringifyJSON([49.612, 6.1291])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				3,
				"Rue Unique",
				49.615,
				6.135,
				180,
				stringifyJSON([49.615, 6.135])
			)

			const grandRueKey = String(normalizeStreetForKey("Grand-Rue"))
			const uniqueKey = String(normalizeStreetForKey("Rue Unique"))

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(grandRueKey, 1, 49.93, 49.94, 6.2, 6.21)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(grandRueKey, 2, 49.61, 49.62, 6.12, 6.14)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(uniqueKey, 3, 49.61, 49.62, 6.13, 6.14)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(grandRueKey, 101_811_727, 1, 49.9332, 6.2065)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(grandRueKey, 101_751_765, 2, 49.612, 6.1291)

			await createLayerManifestTable(db)

			await writeLayerManifest(db, {
				name: "osm-streets-lu",
				version: "2026-10-26",
				schemaVersion: 1,
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: "© OpenStreetMap contributors",
				source: "openstreetmap:lu",
				sourceVintage: "2026-10-26",
				buildCmd: "test",
				buildSHA: "0123456789abcdef",
				freshnessPolicy: "sealed",
				spineKeys: { street: { column: "name_key" } },
				createdAt: "2026-12-04T00:00:00Z",
				sourceRecords: null,
				sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
				sourceSHA256: "a".repeat(64),
				sourceFilename: "planet-261026.osm.pbf",
				sourceSnapshotDate: "2026-10-26",
				transformations: ["test"],
			})
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		expect(lookup.source).toBe("openstreetmap:lu")
		expect(lookup.release).toBe("2026-10-26")

		// WOF place ID picks Vianden's Grand-Rue rather than Luxembourg City's.
		const byPlace = lookup.find({ street: "Grand-Rue", places: [101_811_727] })

		expect(byPlace).toEqual({
			lat: 49.9332,
			lon: 6.2065,
			uncertaintyM: 200,
			source: "openstreetmap:lu",
			release: "2026-10-26",
			sourceSnapshotDate: "2026-10-26",
			matchScope: "place",
		})

		// Near coordinate picks Luxembourg City's Grand-Rue when WOF place IDs are absent.
		const byNear = lookup.find({ street: "Grand-Rue", near: { lat: 49.6116, lon: 6.1319 } })

		expect(byNear).toEqual({
			lat: 49.612,
			lon: 6.1291,
			uncertaintyM: 250,
			source: "openstreetmap:lu",
			release: "2026-10-26",
			sourceSnapshotDate: "2026-10-26",
			matchScope: "near",
		})

		// An ambiguous unscoped lookup returns null, while a unique unscoped lookup succeeds.
		expect(lookup.find({ street: "Grand-Rue" })).toBeNull()
		expect(lookup.find({ street: "Rue Unique" })?.lat).toBe(49.615)

		// An unresolved locality or postcode doesn't fall through to the global unique-name lookup.
		expect(lookup.find({ street: "Rue Unique", locality: "Nowhere" })).toBeNull()
		expect(lookup.find({ street: "Rue Unique", postcode: "99999" })).toBeNull()

		// A near-coordinate fallback respects the resolved place extent when supplied.
		expect(
			lookup.find({
				street: "Grand-Rue",
				places: [999_999],
				near: { lat: 49.6116, lon: 6.1319 },
				extent: { minLat: 49.55, maxLat: 49.59, minLon: 6.08, maxLon: 6.12 },
			})
		).toBeNull()

		expect(
			lookup.find({
				street: "Grand-Rue",
				places: [999_999],
				near: { lat: 49.6116, lon: 6.1319 },
				extent: { minLat: 49.6, maxLat: 49.63, minLon: 6.11, maxLon: 6.15 },
			})?.lat
		).toBe(49.612)
	})

	it("snaps long street_place hits to the polyline point closest to the postcode anchor", async () => {
		await using dir = await temporaryDirectory("street-table-snap-")
		const dbPath = dir.path("streets.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(STREET_TABLE_DDL)

			const key = String(normalizeStreetForKey("Heerstraße"))

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Heerstraße",
				52.5094,
				13.2149,
				21_000,
				stringifyJSON([52.5129, 13.1973, 52.5094, 13.2149, 52.509, 13.25])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				2,
				"Heerstraße",
				52.4916,
				13.5744,
				1050,
				stringifyJSON([52.4916, 13.5744])
			)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(key, 101_909_779, 1, 52.5094, 13.2149)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(key, 101_909_779, 2, 52.4916, 13.5744)
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		const snapped = lookup.find({
			street: "Heerstraße",
			postcode: "13595",
			places: [101_909_779],
			near: { lat: 52.5116, lon: 13.1962 },
		})

		expect(snapped?.lat).toBeCloseTo(52.5129, 4)
		expect(snapped?.lon).toBeCloseTo(13.1973, 4)
	})

	it("resolves street crossings by place ID, falls back to near radius, and avoids distant or ambiguous crossings", async () => {
		await using dir = await temporaryDirectory("street-table-crossing-")
		const dbPath = dir.path("streets.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(STREET_TABLE_DDL)

			const [mainA, mainB] = crossingKeys("Main St", "5th Ave")
			const [thatA, thatB] = crossingKeys("That St", "The Other St")

			db.prepare(
				"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
			).run(mainA, mainB, 1, 40.7501, -73.9871, 2)

			db.prepare(
				"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
			).run(mainA, mainB, 2, 40.758, -73.83, 1)

			db.prepare(
				"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
			).run(mainA, mainB, 3, 34.05, -118.25, 1)

			// Unincorporated crossing with no street_crossing_place row.
			db.prepare(
				"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
			).run(thatA, thatB, 4, 44.73891, -63.3031, 1)

			db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(1, 85_977_539)
			db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(2, 85_977_539)
			db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(3, 85_923_517)

			await createLayerManifestTable(db)

			await writeLayerManifest(db, {
				name: "osm-streets-global",
				version: "2026-10-26",
				schemaVersion: 1,
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: "© OpenStreetMap contributors",
				source: "openstreetmap:planet",
				sourceVintage: "2026-10-26",
				buildCmd: "test",
				buildSHA: "0123456789abcdef",
				freshnessPolicy: "sealed",
				spineKeys: { street: { column: "name_key" } },
				createdAt: "2026-12-05T00:00:00Z",
				sourceRecords: null,
				sourceURL: "https://planet.openstreetmap.org/pbf/planet-261026.osm.pbf",
				sourceSHA256: "b".repeat(64),
				sourceFilename: "planet-261026.osm.pbf",
				sourceSnapshotDate: "2026-10-26",
				transformations: ["test"],
			})
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		// Place-scoped lookup is argument-order independent and ranks multiple hits by `near`.
		const nyc = lookup.findCrossings({
			first: "5th Ave",
			second: "Main St",
			places: [85_977_539],
			near: { lat: 40.751, lon: -73.988 },
		})

		expect(nyc).toHaveLength(2)

		expect(nyc[0]).toEqual({
			lat: 40.7501,
			lon: -73.9871,
			nodes: 2,
			uncertaintyM: 25,
			source: "openstreetmap:planet",
			release: "2026-10-26",
			sourceSnapshotDate: "2026-10-26",
			matchScope: "place",
		})

		// Unincorporated crossing with no place row resolves via the 15 km `near` fallback.
		const portersLake = lookup.findCrossings({
			first: "That St",
			second: "The Other St",
			places: [999_999],
			near: { lat: 44.74, lon: -63.3 },
		})

		expect(portersLake).toEqual([
			{
				lat: 44.73891,
				lon: -63.3031,
				nodes: 1,
				uncertaintyM: 25,
				source: "openstreetmap:planet",
				release: "2026-10-26",
				sourceSnapshotDate: "2026-10-26",
				matchScope: "near",
			},
		])

		// A near coordinate outside 15 km returns no hit.
		expect(
			lookup.findCrossings({
				first: "That St",
				second: "The Other St",
				near: { lat: 45.2, lon: -63.3 },
			})
		).toEqual([])

		// Ambiguous unscoped crossings return empty.
		// A unique unscoped crossing succeeds.
		expect(lookup.findCrossings({ first: "Main St", second: "5th Ave" })).toEqual([])
		expect(lookup.findCrossings({ first: "That St", second: "The Other St" })).toHaveLength(1)
	})

	it("retries German strasse and str abbreviations against ß street_name keys", async () => {
		await using dir = await temporaryDirectory("street-table-de-beta-")
		const dbPath = dir.path("streets.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)
			db.exec(STREET_TABLE_DDL)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Grolmanstraße",
				52.50393,
				13.32403,
				800,
				stringifyJSON([52.50393, 13.32403])
			)

			db.prepare("INSERT INTO street_name VALUES (?, ?, ?, ?, ?, ?)").run("grolmanstraße", 1, 52.5, 52.51, 13.32, 13.33)

			db.prepare("INSERT INTO street_place VALUES (?, ?, ?, ?, ?)").run(
				"grolmanstraße",
				101_748_779,
				1,
				52.50393,
				13.32403
			)
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		const fromAbbr = lookup.find({ street: "Grolmanstr", places: [101_748_779], near: { lat: 52.52, lon: 13.4 } })
		const fromSS = lookup.find({ street: "Grolmanstrasse", places: [101_748_779], near: { lat: 52.52, lon: 13.4 } })

		expect(fromAbbr?.lat).toBeCloseTo(52.50393, 4)
		expect(fromSS?.lat).toBeCloseTo(52.50393, 4)
	})

	it("answers schema v2 street_place_prefix, street_h3_prefix, and bidirectional street_crossing_adj queries", async () => {
		await using dir = await temporaryDirectory("street-table-v2-autocomplete-")
		const dbPath = dir.path("streets.db")
		const lakeGroveID = 85_978_479
		const h3Res5 = 123_456

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)
			db.exec(STREET_TABLE_DDL)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Astor Ct",
				40.858,
				-73.118,
				320,
				stringifyJSON([40.858, -73.118])
			)

			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				2,
				"Dietz Ave",
				40.859,
				-73.119,
				950,
				stringifyJSON([40.859, -73.119])
			)

			const astorKey = String(normalizeStreetForKey("Astor Ct"))
			const dietzKey = String(normalizeStreetForKey("Dietz Ave"))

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

			db.prepare("INSERT INTO street_place_prefix VALUES (?, ?, ?, ?, ?, ?, ?)").run(
				lakeGroveID,
				dietzKey,
				2,
				"Dietz Ave",
				40.859,
				-73.119,
				950
			)

			db.prepare("INSERT INTO street_h3_prefix VALUES (?, ?, ?, ?, ?, ?, ?)").run(
				h3Res5,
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

		using lookup = new StreetTableCentroidLookup(dbPath)

		const placeHits = lookup.findStreetPrefixes({ prefix: "Ast", places: [lakeGroveID] })

		expect(placeHits).toHaveLength(1)
		expect(placeHits[0]?.name).toBe("Astor Ct")

		const h3Hits = lookup.findStreetPrefixes({ prefix: "Ast", h3Cell: h3Res5 })

		expect(h3Hits).toHaveLength(1)
		expect(h3Hits[0]?.name).toBe("Astor Ct")

		// Empty secondPrefix returns all streets crossing Astor Ct ("Astor Ct &").
		const openCrossings = lookup.findCrossingCompletions({ firstStreet: "Astor Ct", places: [lakeGroveID] })

		expect(openCrossings).toHaveLength(1)
		expect(openCrossings[0]?.secondStreet).toBe("Dietz Ave")

		// Reverse order ("Dietz Ave & Ast") resolves symmetrically through street_crossing_adj.
		const reverseCrossings = lookup.findCrossingCompletions({
			firstStreet: "Dietz Ave",
			secondPrefix: "Ast",
			places: [lakeGroveID],
		})

		expect(reverseCrossings).toHaveLength(1)
		expect(reverseCrossings[0]?.secondStreet).toBe("Astor Ct")
	})

	it("degrades gracefully to empty arrays on v1 street tables lacking schema v2 tables", async () => {
		await using dir = await temporaryDirectory("street-table-v1-fallback-")
		const dbPath = dir.path("streets-v1.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(`
				CREATE TABLE street (id INTEGER PRIMARY KEY, name TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, meters REAL NOT NULL, points TEXT NOT NULL);
				CREATE TABLE street_name (name_key TEXT NOT NULL, street_id INTEGER NOT NULL, min_lat REAL NOT NULL, max_lat REAL NOT NULL, min_lon REAL NOT NULL, max_lon REAL NOT NULL, PRIMARY KEY (name_key, street_id)) WITHOUT ROWID;
				CREATE TABLE street_place (name_key TEXT NOT NULL, place_id INTEGER NOT NULL, street_id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, PRIMARY KEY (name_key, place_id, street_id)) WITHOUT ROWID;
				CREATE TABLE street_crossing (a_key TEXT NOT NULL, b_key TEXT NOT NULL, id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, nodes INTEGER NOT NULL, PRIMARY KEY (a_key, b_key, id)) WITHOUT ROWID;
				CREATE TABLE street_crossing_place (crossing_id INTEGER NOT NULL, place_id INTEGER NOT NULL, PRIMARY KEY (crossing_id, place_id)) WITHOUT ROWID;
			`)
		}

		using lookup = new StreetTableCentroidLookup(dbPath)

		expect(lookup.findStreetPrefixes({ prefix: "Ast", places: [1], h3Cell: 1 })).toEqual([])
		expect(lookup.findCrossingCompletions({ firstStreet: "Astor Ct", secondPrefix: "Die", places: [1] })).toEqual([])
	})

	it("rejects disjoint-place streets and crossings on point-only near fallbacks while keeping unincorporated roads", async () => {
		await using dir = await temporaryDirectory("street-table-disjoint-near-")
		const dbPath = dir.path("streets.db")

		const americanCanyonID = 85_922_095
		const vallejoPointOnlyID = 420_552_931

		{
			using db = new DatabaseClient<StreetTableDatabase>(dbPath)

			db.exec(STREET_TABLE_DDL)

			const mainKey = String(normalizeStreetForKey("Main St"))
			const ruralKey = String(normalizeStreetForKey("County Line Rd"))
			const [crossA, crossB] = crossingKeys("Main St", "1st St")

			// Main St belongs to American Canyon (8.7 km north of Vallejo's point-only neighborhood).
			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				1258,
				"Main St",
				38.182858,
				-122.254675,
				800,
				stringifyJSON([38.18032, -122.25349, 38.182858, -122.254675])
			)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(mainKey, 1258, 38.18, 38.185, -122.256, -122.252)

			db.prepare(
				"INSERT INTO street_place (name_key, place_id, street_id, latitude, longitude) VALUES (?, ?, ?, ?, ?)"
			).run(mainKey, americanCanyonID, 1258, 38.182858, -122.254675)

			// An unincorporated road near Vallejo has zero street_place rows.
			db.prepare("INSERT INTO street (id, name, latitude, longitude, meters, points) VALUES (?, ?, ?, ?, ?, ?)").run(
				2001,
				"County Line Rd",
				38.11,
				-122.25,
				400,
				stringifyJSON([38.11, -122.25])
			)

			db.prepare(
				"INSERT INTO street_name (name_key, street_id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?, ?)"
			).run(ruralKey, 2001, 38.109, 38.111, -122.251, -122.249)

			// A crossing assigned to American Canyon must not match a query scoped to Vallejo.
			db.prepare(
				"INSERT INTO street_crossing (a_key, b_key, id, latitude, longitude, nodes) VALUES (?, ?, ?, ?, ?, ?)"
			).run(crossA, crossB, 700, 38.181, -122.254, 1)

			db.prepare("INSERT INTO street_crossing_place (crossing_id, place_id) VALUES (?, ?)").run(700, americanCanyonID)
		}

		using lookup = new StreetTableCentroidLookup(dbPath, { source: "tiger:us", release: "TIGER2023" })

		// A point-only place without extent or postcode must not snap to Main St in neighboring American Canyon.
		expect(
			lookup.find({
				street: "Main St",
				places: [vallejoPointOnlyID],
				near: { lat: 38.104288, lon: -122.254849 },
				extent: null,
			})
		).toBeNull()

		// A postcode-anchored rural query still permits near fallback across municipal boundaries.
		const ruralPostcodeHit = lookup.find({
			street: "Main St",
			postcode: "94503",
			places: [vallejoPointOnlyID],
			near: { lat: 38.104288, lon: -122.254849 },
			extent: null,
		})

		expect(ruralPostcodeHit).toMatchObject({ lat: 38.18032, lon: -122.25349, matchScope: "near" })

		// An unincorporated road with zero street_place rows still resolves via near fallback.
		const unincorporatedHit = lookup.find({
			street: "County Line Rd",
			places: [vallejoPointOnlyID],
			near: { lat: 38.104288, lon: -122.254849 },
			extent: null,
		})

		expect(unincorporatedHit).toMatchObject({ lat: 38.11, lon: -122.25, matchScope: "near" })

		// A point-only locality resolves a local street indexed under an Overture or containing-city polygon within 5 km.
		const localPolygonHit = lookup.find({
			street: "Main St",
			places: [vallejoPointOnlyID],
			near: { lat: 38.175, lon: -122.254 },
			extent: null,
		})

		expect(localPolygonHit).toMatchObject({ lat: 38.18032, lon: -122.25349, matchScope: "near" })

		// A crossing assigned to American Canyon doesn't answer for Vallejo.
		expect(
			lookup.findCrossings({
				first: "Main St",
				second: "1st St",
				places: [vallejoPointOnlyID],
				near: { lat: 38.104288, lon: -122.254849 },
			})
		).toEqual([])
	})
})
