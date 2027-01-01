// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `ingestGeonamesAliases({ includeAdmin: true })` adds the GeoNames A-class admin
 * (pcli country and ADM1 regions) alongside the P-class localities and links the locality to
 * region to country ancestry, so `parentID` scoping and adminCoherence reach the gap countries.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, expect, test } from "vitest"

import { ingestGeonamesAliases } from "#geonames"
import type { WOFDatabase } from "#schema"

/**
 * A loose SQLite row shape for the test's column probes.
 * It avoids an explicit `any`.
 */
type Row = Record<string, string | number | null>

let dir: TemporaryDirectory
let db: DatabaseClient<WOFDatabase>

// One GeoNames row: 19 tab-separated columns (id, name, ascii, alt, lat, lon, fclass,
// fcode, country, cc2, admin1, admin2, admin3, admin4, pop, elev, dem, tz, mod).
function row(over: Record<number, string>): string {
	const f = new Array(19).fill("")

	for (const [i, v] of Object.entries(over)) {
		f[Number(i)] = v
	}

	return f.join("\t")
}

beforeAll(async () => {
	dir = await temporaryDirectory("geonames-admin-")

	const lines = [
		// pcli country: Georgia
		row({ 0: "614540", 1: "Georgia", 2: "Georgia", 4: "42.0", 5: "43.5", 6: "A", 7: "PCLI", 8: "GE" }),
		// ADM1 region: T'bilisi (admin1 code 51)
		row({ 0: "611716", 1: "Tbilisi", 2: "Tbilisi", 4: "41.7", 5: "44.8", 6: "A", 7: "ADM1", 8: "GE", 10: "51" }),
		// pplc locality: Tbilisi (in admin1 51)
		row({
			0: "611717",
			1: "Tbilisi",
			2: "Tbilisi",
			4: "41.69",
			5: "44.83",
			6: "P",
			7: "PPLC",
			8: "GE",
			10: "51",
			14: "1049498",
		}),
	].join("\n")

	await writeLocalFile(lines, dir.path("GE.txt"))

	db = DatabaseClient.temp<WOFDatabase>()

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

	await ingestGeonamesAliases(db, ["GE"], dir.path, () => {}, { adminForCountries: new Set(["GE"]) })
})

afterAll(async () => {
	db.destroy()
	await dir[Symbol.asyncDispose]()
})

test("adds the country (PCLI) and region (ADM1) as admin spr rows", () => {
	const country = db
		.prepare("SELECT name, placetype, country FROM spr WHERE placetype='country' AND country='GE'")
		.get() as Row

	const region = db.prepare("SELECT name, placetype FROM spr WHERE placetype='region' AND country='GE'").get() as Row

	expect(country?.name).toBe("Georgia")
	expect(region?.name).toBe("Tbilisi")
})

test("links the locality → region → country ancestry so parentID scoping reaches it", () => {
	const loc = db.prepare("SELECT id, parent_id FROM spr WHERE placetype='locality' AND country='GE'").get() as Row
	const region = db.prepare("SELECT id FROM spr WHERE placetype='region' AND country='GE'").get() as Row
	const country = db.prepare("SELECT id FROM spr WHERE placetype='country' AND country='GE'").get() as Row

	// The locality's direct parent is its region.
	// Its ancestor chain includes both region and country.
	expect(loc.parent_id).toBe(region.id)

	const ancestorIDs = db
		.prepare("SELECT ancestor_id FROM ancestors WHERE id = ? ORDER BY ancestor_id")
		.all(loc.id!)
		.map((r) => (r as Row).ancestor_id)

	expect(ancestorIDs).toContain(region.id)
	expect(ancestorIDs).toContain(country.id)

	// The region itself ancestors to the country, so a region-to-country query works too.
	const regionAnc = db
		.prepare("SELECT ancestor_id FROM ancestors WHERE id = ?")
		.all(region.id!)
		.map((r) => (r as Row).ancestor_id)

	expect(regionAnc).toContain(country.id)
})

test("default (no includeAdmin) stays localities-only with no admin rows — byte-stable", async () => {
	using db2 = DatabaseClient.temp<WOFDatabase>()

	db2.exec(`CREATE TABLE spr (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
		 latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
		 is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER, lastmodified INTEGER)`)

	db2.exec(
		`CREATE TABLE names (id INTEGER, name TEXT, placetype TEXT, country TEXT, language TEXT, privateuse TEXT, official INTEGER, lastmodified INTEGER, source TEXT)`
	)

	db2.exec(`CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER)`)
	db2.exec(`CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER)`)
	await ingestGeonamesAliases(db2, ["GE"], dir.path, () => {})

	expect((db2.prepare("SELECT COUNT(*) n FROM spr WHERE placetype IN ('country','region')").get() as Row).n).toBe(0)

	// No linkage.
	// The single ancestor row is the self row that `populateAncestors` writes for every
	// spr row, so the admin check counts linkage separately.
	expect(
		(db2.prepare("SELECT COUNT(*) n FROM ancestors WHERE ancestor_placetype IN ('country','region')").get() as Row).n
	).toBe(0)

	expect((db2.prepare("SELECT COUNT(*) n FROM ancestors WHERE id = ancestor_id").get() as Row).n).toBe(1)
	expect((db2.prepare("SELECT parent_id FROM spr WHERE placetype='locality'").get() as Row).parent_id).toBe(-1)
})

test("a matched place writes no row, adds its names to the record it matched, and leaves that record's parent", async () => {
	using matched = DatabaseClient.temp<WOFDatabase>()

	matched.exec(`CREATE TABLE spr (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
		 latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
		 is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER, lastmodified INTEGER)`)

	matched.exec(
		`CREATE TABLE names (id INTEGER, name TEXT, placetype TEXT, country TEXT, language TEXT, privateuse TEXT, official INTEGER, lastmodified INTEGER, source TEXT)`
	)

	matched.exec(
		`CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER)`
	)

	matched.exec(`CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER)`)

	// The existing records: Georgia, and a T'bilisi region whose parent is Georgia.
	matched.exec(
		`INSERT INTO spr (id, parent_id, name, placetype, country) VALUES (85632229, -1, 'Georgia', 'country', 'GE')`
	)

	matched.exec(
		`INSERT INTO spr (id, parent_id, name, placetype, country) VALUES (85672345, 85632229, 'Tbilisi', 'region', 'GE')`
	)

	const existing = new Map([
		["country", { id: 85_632_229, placetype: "country" }],
		["region", { id: 85_672_345, placetype: "region" }],
	])

	const gaps: number[] = []

	await ingestGeonamesAliases(matched, ["GE"], dir.path, () => {}, {
		adminForCountries: new Set(["GE"]),
		existing: {
			match: (place) => existing.get(place.placetype) ?? null,
			claimName: (_match, _country, name) => name !== "Georgia",
			onGap: (place) => void gaps.push(place.geonamesID),
		},
	})

	// The country and region matched, so the only row the ingest wrote is the locality.
	expect((matched.prepare("SELECT COUNT(*) n FROM spr").get() as Row).n).toBe(3)
	expect(gaps).toEqual([611_717])

	const locality = matched.prepare("SELECT parent_id FROM spr WHERE placetype = 'locality'").get() as Row

	expect(locality.parent_id).toBe(85_672_345)
	expect((matched.prepare("SELECT parent_id FROM spr WHERE id = 85672345").get() as Row).parent_id).toBe(85_632_229)

	// The matcher refused "Georgia" as a name the record already has,
	// and "Tbilisi" was claimed onto the region.
	// The claimed name keeps its own source, so a license filter can tell it from a WOF name.
	expect(matched.prepare("SELECT id, name, source FROM names WHERE id < 100000000 ORDER BY id").all()).toEqual([
		{ id: 85_672_345, name: "Tbilisi", source: "geonames" },
	])
})

test("a matched place gives its population to a record that has none, and a record with one keeps it", async () => {
	await using fixtureDirectory = await temporaryDirectory("geonames-population-")
	const fixture = fixtureDirectory.path

	const place = (id: string, name: string, population: string) =>
		row({ 0: id, 1: name, 2: name, 4: "-35.28", 5: "149.13", 6: "P", 7: "PPL", 8: "AU", 14: population })

	await writeLocalTextFile(
		[
			// A suburb row that shares the city's record is read first and has the smaller population.
			place("1", "Canberra", "12000"),
			place("2", "Canberra", "367752"),
			place("3", "Sydney", "4627345"),
			place("4", "Hall", "0"),
		].join("\n"),
		fixture("AU.txt")
	)

	using matched = DatabaseClient.temp<WOFDatabase>()

	matched.exec(`CREATE TABLE spr (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
		 latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
		 is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER, lastmodified INTEGER)`)

	matched.exec(
		`CREATE TABLE names (id INTEGER, name TEXT, placetype TEXT, country TEXT, language TEXT, privateuse TEXT, official INTEGER, lastmodified INTEGER, source TEXT)`
	)

	matched.exec(
		`CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER)`
	)

	matched.exec(`CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER)`)
	// Sydney's record has a population of its own, and Hall's has a zero row.
	matched.exec(`INSERT INTO place_population (id, population) VALUES (200, 5000000), (300, 0)`)

	const records = new Map([
		["Canberra", { id: 100, placetype: "locality" }],
		["Sydney", { id: 200, placetype: "locality" }],
		["Hall", { id: 300, placetype: "locality" }],
	])

	await ingestGeonamesAliases(matched, ["AU"], fixture, () => {}, {
		existing: {
			match: (candidate) => records.get(candidate.name) ?? null,
			claimName: () => false,
			onGap: () => {},
		},
	})

	expect(matched.prepare("SELECT id, population FROM place_population ORDER BY id").all()).toEqual([
		{ id: 100, population: 367_752 },
		{ id: 200, population: 5_000_000 },
		{ id: 300, population: 0 },
	])
})

test("recognizes a PCLS special-administrative-region as the country (HK/MO/PS)", async () => {
	await using dDirectory = await temporaryDirectory("geonames-pcls-")
	const d = dDirectory.path

	await writeLocalTextFile(
		[
			row({ 0: "1819730", 1: "Hong Kong", 2: "Hong Kong", 4: "22.3", 5: "114.2", 6: "A", 7: "PCLS", 8: "HK" }),
			row({
				0: "1819729",
				1: "Hong Kong",
				2: "Hong Kong",
				4: "22.28",
				5: "114.16",
				6: "P",
				7: "PPLC",
				8: "HK",
				14: "7012738",
			}),
		].join("\n"),
		d("HK.txt")
	)

	using hk = DatabaseClient.temp<WOFDatabase>()

	hk.exec(`CREATE TABLE spr (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
		 latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
		 is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER, lastmodified INTEGER)`)

	hk.exec(
		`CREATE TABLE names (id INTEGER, name TEXT, placetype TEXT, country TEXT, language TEXT, privateuse TEXT, official INTEGER, lastmodified INTEGER, source TEXT)`
	)

	hk.exec(`CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER)`)
	hk.exec(`CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER)`)
	await ingestGeonamesAliases(hk, ["HK"], d, () => {}, { adminForCountries: new Set(["HK"]) })

	// pcls is a country-level code, so the ingest must seat Hong Kong as the country.
	expect((hk.prepare("SELECT name FROM spr WHERE placetype='country' AND country='HK'").get() as Row)?.name).toBe(
		"Hong Kong"
	)
})
