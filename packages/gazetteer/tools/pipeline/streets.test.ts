// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import type { PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { RangeStreetTable } from "@mailwoman/resolver-wof-wasm/httpvfs/street/table"
import { readStreetFromTable } from "@mailwoman/resolver-wof-wasm/remote/street"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { shortCellToInt } from "@mailwoman/spatial"
import { rectanglePolygon } from "@mailwoman/spatial/geometries/shapes"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { buildStreetTable, type StreetNetworkEdge } from "#tools/pipeline/streets"
import { openRoadsStreetLayerManifest } from "#tools/pipeline/streets/gb-os-open-roads"

const edge = (
	name: string,
	startNode: string,
	endNode: string,
	lat: number,
	lon: number,
	alternateName: string | null = null
): StreetNetworkEdge => ({
	name,
	alternateName,
	startNode,
	endNode,
	start: { lat, lon },
	middle: { lat: lat + 0.0001, lon },
	end: { lat: lat + 0.0002, lon },
	meters: 22,
})

async function* stream(edges: StreetNetworkEdge[]) {
	yield* edges
}

/**
 * Builds a table from a small network in two towns, and returns a lookup over it.
 *
 * Town 1 spans 51 to 51.1, town 2 spans 53 to 53.1, and each holds a High Street.
 */
async function buildFixture(directory: Awaited<ReturnType<typeof temporaryDirectory>>) {
	const candidatePath = directory.path("candidate.db")

	{
		using db = new DatabaseClient<CandidateDatabase>(candidatePath)

		db.exec(
			`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
			 CREATE TABLE country_codes (id INTEGER, code TEXT);
			 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
			   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
			 INSERT INTO placetype_codes VALUES (1, 'locality');
			 INSERT INTO country_codes VALUES (1, 'GB'), (2, 'FR');
			 INSERT INTO candidate VALUES (1, 1, 1, 1, 51, 51.1, -3, -2.9), (2, 1, 1, 1, 53, 53.1, -3, -2.9),
			   (3, 1, 2, 1, 51, 51.1, -3, -2.9);`
		)
	}

	const out = directory.path("streets.db")

	const counts = await buildStreetTable({
		edges: stream([
			edge("High Street", "a", "b", 51.05, -2.95),
			edge("High Street", "b", "c", 51.0502, -2.95),
			edge("Church Lane", "b", "d", 51.0502, -2.95),
			edge("Stryd Fawr", "x", "y", 53.05, -2.95, "High Street"),
			edge("Far Road", "m", "n", 60, 0),
		]),
		countries: ["GB"],
		out,
		candidatePath,
	})

	const db = new DatabaseClient<StreetTableDatabase>(out, { readOnly: true })

	const lookup = new RangeStreetTable({
		query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
			db.prepare(sql).all(...(parameters as string[])) as Row[],
		bytesRead: async () => 0,
	})

	return { counts, db, lookup }
}

describe("buildStreetTable", () => {
	it("merges same-named links through a shared node, and ties rows to the source's own country", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { counts, db } = await buildFixture(directory)

		using _db = db

		expect(counts).toMatchObject({ places: 2, edges: 5, streets: 4, streetsWithoutPlace: 1, crossingNodes: 1 })

		const places = db.prepare("SELECT DISTINCT place_id FROM street_place ORDER BY 1").all() as Array<{
			place_id: number
		}>

		expect(places.map(({ place_id }) => place_id)).toEqual([1, 2])
	})

	it("reads a street by its place's id, under either of its names", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { db, lookup } = await buildFixture(directory)

		using _db = db

		expect((await lookup.findStreets({ street: "High Street", places: [1] })).map(({ name }) => name)).toEqual([
			"High Street",
		])

		expect((await lookup.findStreets({ street: "High Street", places: [2] })).map(({ name }) => name)).toEqual([
			"Stryd Fawr",
		])
	})

	it("reads a crossing in either order, inside a place, and refuses the wrong place", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { db, lookup } = await buildFixture(directory)

		using _db = db

		const hits = await lookup.findCrossings({ first: "Church Lane", second: "High Street", places: [1] })
		const reversed = await lookup.findCrossings({ first: "High Street", second: "Church Lane" })

		expect(hits).toHaveLength(1)
		expect(reversed).toEqual(hits)
		expect(await lookup.findCrossings({ first: "High Street", second: "Church Lane", places: [2] })).toEqual([])
	})

	it("flushes partitioned edgeBatches into one sealed table with unique ids and no leftover staging tables", async () => {
		await using directory = await temporaryDirectory("streets-batched-")
		const out = directory.path("streets.db")

		const counts = await buildStreetTable({
			edgeBatches: [
				stream([
					{ ...edge("Rue de Rivoli", "fr1", "fr2", 48.8566, 2.3522), wofIDs: [101_751_119] },
					{ ...edge("Rue de Rivoli", "fr2", "fr3", 48.8568, 2.3522), wofIDs: [101_751_119] },
					{ ...edge("Boulevard Sébastopol", "fr2", "fr4", 48.8568, 2.3522), wofIDs: [101_751_119] },
				]),
				stream([
					{ ...edge("Friedrichstraße", "de1", "de2", 52.52, 13.388), wofIDs: [101_748_779] },
					{ ...edge("Unter den Linden", "de2", "de3", 52.517, 13.388), wofIDs: [101_748_779] },
				]),
			],
			countries: ["FR", "DE"],
			useEdgeWOFIDs: true,
			out,
		})

		expect(counts).toMatchObject({
			edges: 5,
			streets: 4,
			streetsWithoutPlace: 0,
			crossingNodes: 2,
			crossings: 2,
			crossingPlaceRows: 2,
		})

		using db = new DatabaseClient<StreetTableDatabase>(out, { readOnly: true })

		const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{
			name: string
		}>

		expect(tables.map((row) => row.name)).not.toContain("street_name_stage")
		expect(tables.map((row) => row.name)).not.toContain("street_place_stage")
		expect(tables.map((row) => row.name)).not.toContain("street_crossing_stage")

		const lookup = new RangeStreetTable({
			query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
				db.prepare(sql).all(...(parameters as string[])) as Row[],
			bytesRead: async () => 0,
		})

		expect(
			(await lookup.findStreets({ street: "Rue de Rivoli", places: [101_751_119] })).map(({ name }) => name)
		).toEqual(["Rue de Rivoli"])

		expect(
			(await lookup.findStreets({ street: "Friedrichstraße", places: [101_748_779] })).map(({ name }) => name)
		).toEqual(["Friedrichstraße"])

		expect(
			await lookup.findCrossings({ first: "Rue de Rivoli", second: "Boulevard Sébastopol", places: [101_751_119] })
		).toHaveLength(1)

		expect(
			await lookup.findCrossings({ first: "Friedrichstraße", second: "Unter den Linden", places: [101_748_779] })
		).toHaveLength(1)
	})

	it("stamps OGL-UK-3.0 layer_manifest and res-6 layer_coverage when given openRoadsStreetLayerManifest", async () => {
		await using directory = await temporaryDirectory("streets-os-manifest-")
		const out = directory.path("streets-gb-os-open-roads.db")

		const manifest = openRoadsStreetLayerManifest({
			release: "2026-04",
			buildCmd: "mailwoman gazetteer build streets",
			buildSHA: "0123456",
			createdAt: "2026-12-09T00:00:00.000Z",
		})

		const counts = await buildStreetTable({
			edges: stream([
				{ ...edge("Downing Street", "a", "b", 51.5034, -0.1276), wofIDs: [101_750_367] },
				{ ...edge("Whitehall", "b", "c", 51.5036, -0.1272), wofIDs: [101_750_367] },
			]),
			countries: ["GB"],
			useEdgeWOFIDs: true,
			manifest,
			out,
		})

		expect(counts.coverageCells).toBeGreaterThan(0)

		{
			using db = new DatabaseClient<StreetTableDatabase & layerschemadatabase>(out, { readOnly: true })
			const stored = await readLayerManifest(db)

			expect(stored).toMatchObject({
				name: "streets-gb-os-open-roads",
				version: "2026-04",
				tier: LayerTier.Shipped,
				license: "OGL-UK-3.0",
				source: "os-open-roads:gb",
				sourceVintage: "2026-04",
			})

			const coverageRows = db.prepare("SELECT COUNT(*) AS n FROM layer_coverage").get() as { n: number }

			expect(coverageRows.n).toBe(counts.coverageCells)
		}

		using centroidLookup = new StreetTableCentroidLookup(out)

		expect(centroidLookup.source).toBe("os-open-roads:gb")
		expect(centroidLookup.release).toBe("2026-04")

		expect(centroidLookup.find({ street: "Downing Street", places: [101_750_367] })).toMatchObject({
			source: "os-open-roads:gb",
			release: "2026-04",
		})
	})

	it("populates schema v2 autocomplete tables (street_place_prefix, bidirectional street_crossing_adj, street_h3_prefix) with index seeks", async () => {
		await using directory = await temporaryDirectory("streets-v2-")
		const out = directory.path("streets-v2.db")
		const lakeGroveID = 85_978_479

		await buildStreetTable({
			edges: stream([
				{
					name: "Astor Ct",
					startNode: "n1",
					endNode: "n2",
					start: { lat: 40.8635, lon: -73.1195 },
					middle: { lat: 40.8637, lon: -73.1194 },
					end: { lat: 40.863897, lon: -73.119311 },
					meters: 85,
					wofIDs: [lakeGroveID],
				},
				{
					name: "Dietz Ave",
					startNode: "n2",
					endNode: "n3",
					start: { lat: 40.863897, lon: -73.119311 },
					middle: { lat: 40.8641, lon: -73.1191 },
					end: { lat: 40.8643, lon: -73.1189 },
					meters: 140,
					wofIDs: [lakeGroveID],
				},
			]),
			countries: ["US"],
			useEdgeWOFIDs: true,
			out,
		})

		using db = new DatabaseClient<StreetTableDatabase>(out, { readOnly: true })

		const tables = (
			db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>
		).map((row) => row.name)

		expect(tables).not.toContain("street_crossing_adj_stage")
		expect(tables).not.toContain("street_h3_prefix_stage")
		expect(tables).toContain("street_place_prefix")
		expect(tables).toContain("street_crossing_adj")
		expect(tables).toContain("street_h3_prefix")

		// 1. Place-scoped street prefix seek ("Ast" in Lake Grove).
		const placePlan = db
			.prepare(
				"EXPLAIN QUERY PLAN SELECT street_id, name, latitude, longitude, meters FROM street_place_prefix WHERE place_id = ? AND name_key >= ? AND name_key < ?"
			)
			.all(lakeGroveID, "ast", "asu") as Array<{ detail: string }>

		expect(placePlan.every((row) => /SEARCH/u.test(row.detail) && !/SCAN/u.test(row.detail))).toBe(true)

		const astorPrefixRows = db
			.prepare(
				"SELECT street_id, name, latitude, longitude, meters FROM street_place_prefix WHERE place_id = ? AND name_key >= ? AND name_key < ?"
			)
			.all(lakeGroveID, "ast", "asu") as Array<{ street_id: number; name: string; meters: number }>

		expect(astorPrefixRows).toHaveLength(1)
		expect(astorPrefixRows[0]).toMatchObject({ name: "Astor Ct", meters: 85 })

		const dietzPrefixRows = db
			.prepare("SELECT street_id, name FROM street_place_prefix WHERE place_id = ? AND name_key >= ? AND name_key < ?")
			.all(lakeGroveID, "dietz", "diet{") as Array<{ street_id: number; name: string }>

		expect(dietzPrefixRows).toHaveLength(1)
		expect(dietzPrefixRows[0]?.name).toBe("Dietz Ave")

		const astorID = astorPrefixRows[0]!.street_id
		const dietzID = dietzPrefixRows[0]!.street_id

		// 2. Bidirectional street_crossing_adj lookup ("Astor Ct & Dietz" and "Dietz Ave & Ast").
		const adjPlan = db
			.prepare(
				"EXPLAIN QUERY PLAN SELECT other_key, other_name, latitude, longitude, nodes FROM street_crossing_adj WHERE street_id = ? AND other_key >= ? AND other_key < ?"
			)
			.all(astorID, "dietz", "diet{") as Array<{ detail: string }>

		expect(adjPlan.every((row) => /SEARCH/u.test(row.detail) && !/SCAN/u.test(row.detail))).toBe(true)

		const forwardAdj = db
			.prepare(
				"SELECT other_key, other_name, latitude, longitude, nodes FROM street_crossing_adj WHERE street_id = ? AND other_key >= ? AND other_key < ?"
			)
			.all(astorID, "dietz", "diet{") as Array<{
			other_key: string
			other_name: string
			latitude: number
			longitude: number
			nodes: number
		}>

		expect(forwardAdj).toHaveLength(1)

		expect(forwardAdj[0]).toMatchObject({
			other_key: "dietz avenue",
			other_name: "Dietz Ave",
			latitude: 40.863897,
			longitude: -73.119311,
			nodes: 1,
		})

		const reverseAdj = db
			.prepare(
				"SELECT other_key, other_name, latitude, longitude, nodes FROM street_crossing_adj WHERE street_id = ? AND other_key >= ? AND other_key < ?"
			)
			.all(dietzID, "ast", "asu") as Array<{
			other_key: string
			other_name: string
			latitude: number
			longitude: number
			nodes: number
		}>

		expect(reverseAdj).toHaveLength(1)

		expect(reverseAdj[0]).toMatchObject({
			other_key: "astor court",
			other_name: "Astor Ct",
			latitude: 40.863897,
			longitude: -73.119311,
			nodes: 1,
		})

		// 3. Coarse res-5 H3 spatial street prefix lookup.
		const cellRes5 = shortCellToInt(latLngToCell(40.8637, -73.1194, 5))

		const h3Plan = db
			.prepare(
				"EXPLAIN QUERY PLAN SELECT street_id, name, meters FROM street_h3_prefix WHERE h3_res5 = ? AND name_key >= ? AND name_key < ?"
			)
			.all(cellRes5, "ast", "asu") as Array<{ detail: string }>

		expect(h3Plan.every((row) => /SEARCH/u.test(row.detail) && !/SCAN/u.test(row.detail))).toBe(true)

		const h3Rows = db
			.prepare(
				"SELECT street_id, name, meters FROM street_h3_prefix WHERE h3_res5 = ? AND name_key >= ? AND name_key < ?"
			)
			.all(cellRes5, "ast", "asu") as Array<{ street_id: number; name: string; meters: number }>

		expect(h3Rows).toEqual([{ street_id: astorID, name: "Astor Ct", meters: 85 }])
	})

	it("keeps StreetTableCentroidLookup and RangeStreetTable backward compatible with v1 streets.db files", async () => {
		await using directory = await temporaryDirectory("streets-v1-compat-")
		const v1Path = directory.path("streets-v1.db")

		{
			using db = new DatabaseClient<StreetTableDatabase>(v1Path)

			db.exec(`
				CREATE TABLE street (id INTEGER PRIMARY KEY, name TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, meters REAL NOT NULL, points TEXT NOT NULL);
				CREATE TABLE street_name (name_key TEXT NOT NULL, street_id INTEGER NOT NULL, min_lat REAL NOT NULL, max_lat REAL NOT NULL, min_lon REAL NOT NULL, max_lon REAL NOT NULL, PRIMARY KEY (name_key, street_id)) WITHOUT ROWID;
				CREATE TABLE street_place (name_key TEXT NOT NULL, place_id INTEGER NOT NULL, street_id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, PRIMARY KEY (name_key, place_id, street_id)) WITHOUT ROWID;
				CREATE TABLE street_crossing (a_key TEXT NOT NULL, b_key TEXT NOT NULL, id INTEGER NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, nodes INTEGER NOT NULL, PRIMARY KEY (a_key, b_key, id)) WITHOUT ROWID;
				CREATE TABLE street_crossing_place (crossing_id INTEGER NOT NULL, place_id INTEGER NOT NULL, PRIMARY KEY (crossing_id, place_id)) WITHOUT ROWID;
				INSERT INTO street VALUES (1, 'Astor Ct', 40.8637, -73.1194, 85, '[40.8637,-73.1194]');
				INSERT INTO street_name VALUES ('astor court', 1, 40.8635, 40.8639, -73.1195, -73.1193);
				INSERT INTO street_place VALUES ('astor court', 85978479, 1, 40.8637, -73.1194);
				INSERT INTO street_crossing VALUES ('astor court', 'dietz avenue', 42, 40.863897, -73.119311, 1);
				INSERT INTO street_crossing_place VALUES (42, 85978479);
			`)
		}

		using centroidLookup = new StreetTableCentroidLookup(v1Path)

		expect(centroidLookup.find({ street: "Astor Ct", places: [85_978_479] })).toMatchObject({
			lat: 40.8637,
			lon: -73.1194,
		})

		expect(
			centroidLookup.findCrossings({ first: "Astor Ct", second: "Dietz Ave", places: [85_978_479] })
		).toMatchObject([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])

		using db = new DatabaseClient<StreetTableDatabase>(v1Path, { readOnly: true })

		const rangeLookup = new RangeStreetTable({
			query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
				db.prepare(sql).all(...(parameters as string[])) as Row[],
			bytesRead: async () => 0,
		})

		expect(
			await rangeLookup.findCrossings({
				first: "Astor Ct",
				second: "Dietz Ave",
				near: { lat: 40.86, lon: -73.12, radiusM: 5000 },
			})
		).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])
	})
})

describe("buildStreetTable with a boundary file", () => {
	it("ties a street to the places whose boundaries hold it, and a street in a gap to the smallest box", async () => {
		await using directory = await temporaryDirectory("streets-")
		const candidatePath = directory.path("candidate.db")

		{
			using db = new DatabaseClient<CandidateDatabase>(candidatePath)

			db.exec(
				`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
				 CREATE TABLE country_codes (id INTEGER, code TEXT);
				 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
				   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
				 INSERT INTO placetype_codes VALUES (1, 'locality');
				 INSERT INTO country_codes VALUES (1, 'GB');
				 INSERT INTO candidate VALUES (1, 1, 1, 1, 51, 52, -3, -2), (2, 1, 1, 1, 51.7, 51.9, -3, -2),
				   (3, 1, 1, 1, 51, 51.4, -3, -2);`
			)
		}

		const boundariesPath = directory.path("boundaries.db")

		// Place 1's box covers both streets, and its boundary holds only the southern half of the box.
		// Place 2's boundary misses North Road inside a small box, and place 3 has no boundary.
		const elsewhere = rectanglePolygon(-3, 51.7, -2.9, 51.75)
		const southernHalf = rectanglePolygon(-3, 51, -2, 51.5)

		{
			using db = new DatabaseClient<PolygonDatabase>(boundariesPath)

			db.exec("CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL)")
			db.prepare("INSERT INTO polygons VALUES (1, ?)").run(stringifyJSON(southernHalf))
			db.prepare("INSERT INTO polygons VALUES (2, ?)").run(stringifyJSON(elsewhere))
		}

		const out = directory.path("streets.db")

		const counts = await buildStreetTable({
			edges: stream([edge("South Road", "a", "b", 51.2, -2.5), edge("North Road", "c", "d", 51.8, -2.5)]),
			countries: ["GB"],
			out,
			candidatePath,
			boundariesPath,
		})

		expect(counts).toMatchObject({ places: 3, placesWithBoundary: 2, streetsWithoutPlace: 0 })

		using db = new DatabaseClient<StreetTableDatabase>(out, { readOnly: true })

		const rows = db.prepare("SELECT name_key, place_id FROM street_place ORDER BY name_key, place_id").all() as Array<{
			name_key: string
			place_id: number
		}>

		expect(rows.map(({ name_key, place_id }) => `${name_key}:${place_id}`)).toEqual([
			"north road:2",
			"south road:1",
			"south road:3",
		])
	})
})

describe("readStreetFromTable", () => {
	it("lets a postcode's point choose among namesakes, and marks a place's namesakes in the answer", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { db, lookup } = await buildFixture(directory)

		using _db = db

		const byPostcode = await readStreetFromTable(lookup, {
			street: "High Street",
			places: [],
			postcodePoint: { lat: 53.05, lon: -2.95 },
		})

		expect(byPostcode).toMatchObject({ name: "Stryd Fawr", basis: "postcode", alternatives: [] })
	})

	it("falls through to the place and reports the disagreement when a postcode reaches no street", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { db, lookup } = await buildFixture(directory)

		using _db = db

		expect(
			await readStreetFromTable(lookup, {
				street: "High Street",
				places: [{ id: 1, lat: 51.05, lon: -2.95 }],
				postcodePoint: { lat: 40, lon: -2.95 },
			})
		).toMatchObject({ name: "High Street", basis: "place", postcodeDisagrees: true })

		expect(
			await readStreetFromTable(lookup, { street: "High Street", places: [], postcodePoint: { lat: 40, lon: -2.95 } })
		).toBeNull()
	})

	it("tries the deepest place first, then the area around a place the table does not hold", async () => {
		await using directory = await temporaryDirectory("streets-")
		const { db, lookup } = await buildFixture(directory)

		using _db = db

		expect(
			await readStreetFromTable(lookup, {
				street: "Church Lane",
				places: [
					{ id: 99, lat: 51.05, lon: -2.95 },
					{ id: 1, lat: 51.05, lon: -2.95 },
				],
			})
		).toMatchObject({ name: "Church Lane", basis: "place" })

		expect(
			await readStreetFromTable(lookup, { street: "Church Lane", places: [{ id: 99, lat: 51.05, lon: -2.95 }] })
		).toMatchObject({ name: "Church Lane", basis: "near_place" })

		expect(
			await readStreetFromTable(lookup, { street: "Church Lane", places: [{ id: 99, lat: 40, lon: -2.95 }] })
		).toBeNull()
	})
})
