// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GEONAMES_ID_BASE, geonamesPlaceID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, expect, test } from "vitest"

import { ingestGeonamesAliases } from "#geonames"
import type { WOFDatabase } from "#schema"

type Row = Record<string, string | number | null>

let dir: TemporaryDirectory

/**
 * The ids the GeoNames ingest gives the fixture places, from their GeoNames ids.
 */
const GABORONE = geonamesPlaceID(933_773)
const WIEN = geonamesPlaceID(2_761_369)

function row(over: Record<number, string>): string {
	const f = new Array(19).fill("")

	for (const [i, v] of Object.entries(over)) {
		f[Number(i)] = v
	}

	return f.join("\t")
}

function freshDB(): DatabaseClient<WOFDatabase> {
	const db = DatabaseClient.temp<WOFDatabase>()

	db.exec(
		`CREATE TABLE spr (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
		 latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
		 is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER, lastmodified INTEGER)`
	)

	db.exec(
		`CREATE TABLE names (id INTEGER, name TEXT, placetype TEXT, country TEXT, language TEXT, privateuse TEXT, official INTEGER, lastmodified INTEGER, source TEXT)`
	)

	db.exec(`CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER)`)
	db.exec(`CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER)`)

	return db
}

beforeAll(async () => {
	dir = await temporaryDirectory("geonames-rerun-")

	await writeLocalFile(
		row({
			0: "933773",
			1: "Gaborone",
			2: "Gaborone",
			3: "Gaberones,Gaborone City",
			4: "-24.65451",
			5: "25.90859",
			6: "P",
			7: "PPLC",
			8: "BW",
			14: "208411",
		}),
		dir.path("BW.txt")
	)

	await writeLocalTextFile(
		[
			row({ 0: "2761369", 1: "Wien", 2: "Wien", 3: "Vienna", 4: "48.2", 5: "16.37", 6: "P", 7: "PPLC", 8: "AT" }),
			row({ 0: "2761370", 1: "Aichegg", 2: "Aichegg", 4: "47.05", 5: "15.2", 6: "P", 7: "PPL", 8: "AT" }),
		].join("\n"),
		dir.path("AT.txt")
	)
})

afterAll(() => dir[Symbol.asyncDispose]())

test("a rerun with a different country list leaves no name bound to another country's place", async () => {
	using db = freshDB()

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})

	expect((db.prepare(`SELECT name, country FROM spr WHERE id = ?`).get(GABORONE) as Row).name).toBe("Gaborone")

	await ingestGeonamesAliases(db, ["AT"], dir.path, () => {})

	const disagreeing = db
		.prepare(`SELECT COUNT(*) AS n FROM names n JOIN spr s ON s.id = n.id WHERE n.id >= ? AND n.country <> s.country`)
		.get(GEONAMES_ID_BASE) as Row

	expect(disagreeing.n).toBe(0)
})

test("a rerun rewrites the range wholesale — no row survives from the previous run", async () => {
	using db = freshDB()

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})
	await ingestGeonamesAliases(db, ["AT"], dir.path, () => {})

	const leftovers = db
		.prepare(
			`SELECT (SELECT COUNT(*) FROM spr WHERE id >= ? AND country = 'BW') AS spr,
			        (SELECT COUNT(*) FROM names WHERE id >= ? AND country = 'BW') AS names`
		)
		.get(GEONAMES_ID_BASE, GEONAMES_ID_BASE) as Row

	expect(leftovers).toEqual({ spr: 0, names: 0 })

	const sprRows = db.prepare(`SELECT COUNT(*) AS n FROM spr WHERE id >= ?`).get(GEONAMES_ID_BASE) as Row

	expect(sprRows.n).toBe(2)
})

test("a stale population cannot outlive the place it belonged to", async () => {
	using db = freshDB()

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})

	expect((db.prepare(`SELECT population FROM place_population WHERE id = ?`).get(GABORONE) as Row)?.population).toBe(
		208_411
	)

	await ingestGeonamesAliases(db, ["AT"], dir.path, () => {})

	const pop = db.prepare(`SELECT population FROM place_population WHERE id = ?`).get(GABORONE) as Row | undefined

	expect(pop).toBeUndefined()
})

test("a place keeps its GeoNames id whichever other countries a build adds (#3061)", async () => {
	using both = freshDB()
	using austriaOnly = freshDB()

	await ingestGeonamesAliases(both, ["BW", "AT"], dir.path, () => {})
	await ingestGeonamesAliases(austriaOnly, ["AT"], dir.path, () => {})

	const wienIn = (db: DatabaseClient<WOFDatabase>) =>
		(db.prepare(`SELECT name FROM spr WHERE id = ?`).get(WIEN) as Row | undefined)?.name

	expect(wienIn(both)).toBe("Wien")
	expect(wienIn(austriaOnly)).toBe("Wien")
})

test("running the SAME list twice is a no-op, not a doubling", async () => {
	using db = freshDB()

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})
	const first = db.prepare(`SELECT COUNT(*) AS n FROM names WHERE id >= ?`).get(GEONAMES_ID_BASE) as Row

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})
	const second = db.prepare(`SELECT COUNT(*) AS n FROM names WHERE id >= ?`).get(GEONAMES_ID_BASE) as Row

	expect(second.n).toBe(first.n)
})

test("every added locality gets its self-ancestor row, with or without the admin rows", async () => {
	using db = freshDB()

	await ingestGeonamesAliases(db, ["BW", "AT"], dir.path, () => {})

	const selves = db
		.prepare(
			`SELECT COUNT(*) AS n FROM ancestors a JOIN spr s ON s.id = a.id
			 WHERE a.id >= ? AND a.ancestor_id = a.id AND a.ancestor_placetype = 'locality'`
		)
		.get(GEONAMES_ID_BASE) as Row

	const localities = db
		.prepare(`SELECT COUNT(*) AS n FROM spr WHERE id >= ? AND placetype = 'locality'`)
		.get(GEONAMES_ID_BASE) as Row

	expect(selves.n).toBe(localities.n)
	expect(localities.n).toBe(3)
})

test("a place GeoNames codes as abandoned, destroyed or historical gets no row", async () => {
	using db = freshDB()

	const place = (id: number, name: string, code: string) =>
		row({ 0: String(id), 1: name, 2: name, 4: "18.1", 5: "102.6", 6: "P", 7: code, 8: "LA" })

	await writeLocalTextFile(
		[
			place(1_000_001, "Ban Song", "PPLQ"),
			place(1_000_002, "Ban Senkeo", "PPLW"),
			place(1_000_003, "Ban Naphiang", "PPLH"),
			place(1_000_004, "Muang Xua", "PPLCH"),
			place(1_000_005, "Ban Vangboung", "PPL"),
		].join("\n"),
		dir.path("LA.txt")
	)

	await ingestGeonamesAliases(db, ["LA"], dir.path, () => {})

	const written = db.prepare(`SELECT name FROM spr WHERE id >= ? ORDER BY id`).all(GEONAMES_ID_BASE) as Row[]

	expect(written.map((entry) => entry.name)).toEqual(["Ban Vangboung"])
})

test("the purge stops at the GeoNames-POSTAL namespace above it", async () => {
	using db = freshDB()

	db.prepare(`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified)
	            VALUES (?, 'AD500', 'postalcode', 'AD', '', '', 0, 0)`).run(9_500_000_000_000)

	await ingestGeonamesAliases(db, ["AT"], dir.path, () => {})

	const postal = db.prepare(`SELECT COUNT(*) AS n FROM names WHERE id >= ?`).get(9_500_000_000_000) as Row

	expect(postal.n).toBe(1)
})
