// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { AtlasSearchableStatus, CorrectionCategory } from "#tools/eval-harness/correction/schema"
import {
	HardNegativeArchetype,
	loadVerifiedAbsentHardNegatives,
} from "#tools/eval-harness/correction/sources/hard-negatives"

function createMockAddressRegionDBs(
	lookupPath: string,
	detailPath: string,
	rows: Array<{
		id: number
		sourceID: number
		number: string
		streetRaw: string
		streetKey: string
		postcode: string
		locality: string
		localityKey: string
		region: string
	}>
): void {
	using lookupDB = new DatabaseClient<Record<string, never>>(lookupPath)

	lookupDB.exec(`
		CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL, has_external_ids INTEGER);
		CREATE TABLE street_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, lat REAL, lon REAL, min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL, points INTEGER, PRIMARY KEY (scope, street));
		CREATE TABLE street_locality (scope TEXT NOT NULL, street TEXT NOT NULL, lat REAL, lon REAL, min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL, points INTEGER, PRIMARY KEY (scope, street));
		CREATE TABLE street_alias_postcode (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));
		CREATE TABLE street_alias_locality (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));
		CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
		CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
		CREATE TABLE key_region (street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (street, number, address_id));
	`)

	lookupDB.prepare("INSERT INTO source VALUES (1, 'usgov-nad', 'public-domain', 'DOT', 100, 0)").run()

	lookupDB.prepare("INSERT INTO source VALUES (2, 'openstreetmap:us', 'ODbL-1.0', 'OSM', 50, 0)").run()

	using detailDB = new DatabaseClient<Record<string, never>>(detailPath)

	detailDB.exec(`
		CREATE TABLE address (
			address_id INTEGER PRIMARY KEY,
			source_id INTEGER NOT NULL,
			source_record_id TEXT NOT NULL,
			country TEXT NOT NULL,
			number TEXT NOT NULL,
			unit TEXT,
			street_raw TEXT NOT NULL,
			postcode TEXT,
			names TEXT NOT NULL,
			admin_code TEXT,
			lat REAL NOT NULL,
			lon REAL NOT NULL,
			placement TEXT,
			authority TEXT,
			status TEXT,
			superseded_by TEXT,
			external_ids TEXT,
			certified INTEGER
		);
	`)

	for (const r of rows) {
		lookupDB
			.prepare("INSERT OR IGNORE INTO street_postcode VALUES (?, ?, 47.6, -122.1, 47.6, 47.6, -122.1, -122.1, 1)")
			.run(r.postcode, r.streetKey)

		lookupDB
			.prepare("INSERT OR IGNORE INTO street_locality VALUES (?, ?, 47.6, -122.1, 47.6, 47.6, -122.1, -122.1, 1)")
			.run(r.localityKey, r.streetKey)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_postcode VALUES (?, ?, ?, ?, 47.6, -122.1, ?)")
			.run(r.postcode, r.streetKey, r.number, r.id, r.sourceID)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_locality VALUES (?, ?, ?, ?, 47.6, -122.1, ?)")
			.run(r.localityKey, r.streetKey, r.number, r.id, r.sourceID)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_region VALUES (?, ?, ?, 47.6, -122.1, ?)")
			.run(r.streetKey, r.number, r.id, r.sourceID)

		detailDB
			.prepare(
				"INSERT INTO address VALUES (?, ?, ?, 'US', ?, NULL, ?, ?, ?, NULL, 47.6, -122.1, NULL, NULL, NULL, NULL, NULL, 1)"
			)
			.run(
				r.id,
				r.sourceID,
				`rec-${r.id}`,
				r.number,
				r.streetRaw,
				r.postcode,
				stringifyJSON([
					{ level: "locality", form: "postal", value: r.locality },
					{ level: "region", form: "written", value: r.region },
				])
			)
	}
}

describe("correction/sources/hard-negatives", () => {
	it("constructs verifiable absent_from_register cases across all three archetypes and excludes ODbL sources", async () => {
		await using temp = await temporaryDirectory("correction-hard-neg-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "addresses", "us", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "us-wa", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "us-or", "2026-12-21"))

		createMockAddressRegionDBs(
			dataRoot("db", "addresses", "us-wa", "2026-12-21", "lookup.db").toString(),
			dataRoot("db", "addresses", "us-wa", "2026-12-21", "detail.db").toString(),
			[
				{
					id: 1,
					sourceID: 1,
					number: "100",
					streetRaw: "Cedar Avenue",
					streetKey: "cedar avenue",
					postcode: "98052",
					locality: "Redmond",
					localityKey: "redmond",
					region: "WA",
				},
				{
					id: 2,
					sourceID: 1,
					number: "200",
					streetRaw: "Maple Boulevard",
					streetKey: "maple boulevard",
					postcode: "98004",
					locality: "Bellevue",
					localityKey: "bellevue",
					region: "WA",
				},
				{
					id: 3,
					sourceID: 2, // OSM ODbL row must be ignored
					number: "300",
					streetRaw: "Forbidden OSM Lane",
					streetKey: "forbidden osm lane",
					postcode: "98101",
					locality: "Seattle",
					localityKey: "seattle",
					region: "WA",
				},
			]
		)

		createMockAddressRegionDBs(
			dataRoot("db", "addresses", "us-or", "2026-12-21", "lookup.db").toString(),
			dataRoot("db", "addresses", "us-or", "2026-12-21", "detail.db").toString(),
			[
				{
					id: 10,
					sourceID: 1,
					number: "400",
					streetRaw: "Hawthorne Street",
					streetKey: "hawthorne street",
					postcode: "97214",
					locality: "Portland",
					localityKey: "portland",
					region: "OR",
				},
				{
					id: 11,
					sourceID: 1,
					number: "500",
					streetRaw: "Willamette Road",
					streetKey: "willamette road",
					postcode: "97401",
					locality: "Eugene",
					localityKey: "eugene",
					region: "OR",
				},
			]
		)

		await writeLocalJSONFileAtomically(
			{
				country: "US",
				version: "2026-12-21",
				regions: [
					{
						region: "us-wa",
						subdivision: "US-WA",
						lookup: { path: "addresses/us-wa/2026-12-21/lookup.db" },
						detail: { path: "addresses/us-wa/2026-12-21/detail.db" },
					},
					{
						region: "us-or",
						subdivision: "US-OR",
						lookup: { path: "addresses/us-or/2026-12-21/lookup.db" },
						detail: { path: "addresses/us-or/2026-12-21/detail.db" },
					},
				],
			},
			dataRoot("db", "addresses", "us", "2026-12-21", "manifest.json")
		)

		await writeLocalJSONFileAtomically(
			{
				schemaVersion: 1,
				countries: {
					US: { version: "2026-12-21", manifest: "addresses/us/2026-12-21/manifest.json" },
				},
			},
			dataRoot("db", "addresses", "index.json")
		)

		const result = await loadVerifiedAbsentHardNegatives({ dataRoot, targetCount: 12 })

		expect(result.summary.loaded).toBe(true)
		expect(result.cases.length).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.AbsentHouseNumber]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.AbsentStreetInPostcode]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.CrossCityMismatch]).toBeGreaterThan(0)

		for (const item of result.cases) {
			expect(item.category).toBe(CorrectionCategory.AbsentFromRegister)
			expect(item.expectAbstain).toBe(true)
			expect(item.atlas_searchable).toBe(AtlasSearchableStatus.Absent)
			expect(item.input).not.toContain("Forbidden OSM Lane")
		}
	})
})
