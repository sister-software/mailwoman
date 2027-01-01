// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GEONAMES_POSTAL_ID_BASE, indiaPostPINID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import type { CandidateDatabase } from "#candidate/schema"
import type { WOFDatabase } from "#schema"

function createMinimalAdminDB(path: PathBuilder): void {
	using db = new DatabaseClient<WOFDatabase>(path)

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
			min_longitude REAL,
			max_latitude REAL,
			max_longitude REAL,
			is_current INTEGER,
			is_deprecated INTEGER,
			is_ceased INTEGER,
			is_superseded INTEGER,
			is_superseding INTEGER,
			lastmodified INTEGER
		);
		CREATE TABLE names (
			id INTEGER,
			name TEXT,
			placetype TEXT,
			country TEXT,
			language TEXT,
			privateuse TEXT,
			official INTEGER,
			lastmodified INTEGER
		);
		CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER);
		CREATE TABLE place_abbr (id INTEGER, abbr TEXT);
		CREATE TABLE place_search (wof_id INTEGER, name TEXT, alt_names TEXT);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT, lastmodified INTEGER);
		INSERT INTO spr VALUES
			(85632469, -1, 'India', 'country', 'IN', 20.59, 78.96, 6.75, 68.16, 35.51, 97.4, 1, 0, 0, 0, 0, 0),
			(85632379, -1, 'Singapore', 'country', 'SG', 1.35, 103.82, 1.15, 103.6, 1.47, 104.09, 1, 0, 0, 0, 0, 0);
	`)
}

function createPostcodeExtract(
	path: PathBuilder,
	rows: Array<{
		id: number
		name: string
		country: string
		lat: number
		lon: number
		minLat?: number
		maxLat?: number
		minLon?: number
		maxLon?: number
	}>
): void {
	using db = new DatabaseClient<WOFDatabase>(path)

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
			min_longitude REAL,
			max_latitude REAL,
			max_longitude REAL,
			is_current INTEGER,
			is_deprecated INTEGER
		);
		CREATE TABLE names (id INTEGER, name TEXT);
	`)

	const ins = db.prepare("INSERT INTO spr VALUES (?, -1, ?, 'postalcode', ?, ?, ?, ?, ?, ?, ?, 1, 0)")

	for (const r of rows) {
		ins.run(
			r.id,
			r.name,
			r.country,
			r.lat,
			r.lon,
			r.minLat ?? r.lat,
			r.minLon ?? r.lon,
			r.maxLat ?? r.lat,
			r.maxLon ?? r.lon
		)
	}
}

describe("country-superseding postcode staging in buildCandidateTable", () => {
	it("supersedes IN rows from postalcode-geonames-tail.db when postalcode-in-indiapost.db is present while preserving other countries' IDs", async () => {
		await using dir = await temporaryDirectory("candidate-postcode-supersede-")
		const adminPath = dir.path("admin.db")
		const indiaPostPath = dir.path("postalcode-in-indiapost.db")
		const geonamesTailPath = dir.path("postalcode-geonames-tail.db")
		const candidatePath = dir.path("candidate.db")

		createMinimalAdminDB(adminPath)

		const indiaPostID = indiaPostPINID("560092")
		const geoNamesINID = GEONAMES_POSTAL_ID_BASE + 100
		const geoNamesSGID = GEONAMES_POSTAL_ID_BASE + 200

		createPostcodeExtract(indiaPostPath, [
			{
				id: indiaPostID,
				name: "560092",
				country: "IN",
				lat: 13.0521,
				lon: 77.5991,
				minLat: 12.9498,
				maxLat: 13.0569,
				minLon: 77.4673,
				maxLon: 77.5991,
			},
		])

		createPostcodeExtract(geonamesTailPath, [
			{
				id: geoNamesINID,
				name: "560092",
				country: "IN",
				lat: 13.2257,
				lon: 77.575,
			},
			{
				id: geoNamesINID + 1,
				name: "201301",
				country: "IN",
				lat: 28.57,
				lon: 77.32,
			},
			{
				id: geoNamesSGID,
				name: "018956",
				country: "SG",
				lat: 1.2834,
				lon: 103.8607,
			},
		])

		await buildCandidateTable({
			input: adminPath,
			output: candidatePath,
			postcodes: [indiaPostPath, geonamesTailPath],
		})

		using out = new DatabaseClient<CandidateDatabase>(candidatePath, {
			readOnly: true,
		})

		const inRows = out
			.prepare(
				"SELECT c.spr_id, c.latitude, c.longitude, c.min_lat, c.max_lat FROM candidate c JOIN country_codes cc ON cc.id = c.country_id WHERE c.name_key = '560092' AND cc.code = 'IN'"
			)
			.all() as Array<{
			spr_id: number
			latitude: number
			longitude: number
			min_lat: number
			max_lat: number
		}>

		expect(inRows).toHaveLength(1)
		expect(inRows[0]!.spr_id).toBe(indiaPostID)
		expect(inRows[0]!.latitude).toBeCloseTo(13.0521, 4)
		expect(inRows[0]!.min_lat).toBeCloseTo(12.9498, 4)
		expect(inRows[0]!.max_lat).toBeCloseTo(13.0569, 4)

		// Codes omitted by postalcode-in-indiapost.db (e.g. rejected corrupted offices) still fall back to GeoNames.
		const fallbackRows = out
			.prepare(
				"SELECT c.spr_id, c.latitude, c.longitude FROM candidate c JOIN country_codes cc ON cc.id = c.country_id WHERE c.name_key = '201301' AND cc.code = 'IN'"
			)
			.all() as Array<{ spr_id: number; latitude: number; longitude: number }>

		expect(fallbackRows).toHaveLength(1)
		expect(fallbackRows[0]!.spr_id).toBe(geoNamesINID + 1)
		expect(fallbackRows[0]!.latitude).toBeCloseTo(28.57, 4)

		const sgRows = out
			.prepare(
				"SELECT c.spr_id FROM candidate c JOIN country_codes cc ON cc.id = c.country_id WHERE c.name_key = '018956' AND cc.code = 'SG'"
			)
			.all() as Array<{ spr_id: number }>

		expect(sgRows).toHaveLength(1)
		expect(sgRows[0]!.spr_id).toBe(geoNamesSGID)
	})
})
