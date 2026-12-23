// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { AtlasSearchableStatus, CorrectionCategory } from "#tools/eval-harness/correction/schema"
import { loadVerifiedAbsentHardNegatives } from "#tools/eval-harness/correction/sources/hard-negatives"
import { HardNegativeArchetype } from "#tools/eval-harness/correction/sources/hard-negatives/tables"
import { loadWOFAdminHardNegatives } from "#tools/eval-harness/correction/sources/hard-negatives/wof-admin"

function createMockAddressRegionDBs(
	lookupPath: string,
	detailPath: string,
	country: string,
	rows: Array<{
		id: number
		sourceID: number
		number: string
		streetRaw: string
		streetKey: string
		postcode: string
		postcodeScope?: string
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

	lookupDB.prepare("INSERT INTO source VALUES (1, 'national-open-register', 'CC0-1.0', 'GOV', 100, 0)").run()

	lookupDB.prepare("INSERT INTO source VALUES (2, 'openstreetmap:contrib', 'ODbL-1.0', 'OSM', 50, 0)").run()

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
		const pcScope = r.postcodeScope ?? r.postcode

		lookupDB
			.prepare("INSERT OR IGNORE INTO street_postcode VALUES (?, ?, 47.6, -122.1, 47.6, 47.6, -122.1, -122.1, 1)")
			.run(pcScope, r.streetKey)

		lookupDB
			.prepare("INSERT OR IGNORE INTO street_locality VALUES (?, ?, 47.6, -122.1, 47.6, 47.6, -122.1, -122.1, 1)")
			.run(r.localityKey, r.streetKey)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_postcode VALUES (?, ?, ?, ?, 47.6, -122.1, ?)")
			.run(pcScope, r.streetKey, r.number, r.id, r.sourceID)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_locality VALUES (?, ?, ?, ?, 47.6, -122.1, ?)")
			.run(r.localityKey, r.streetKey, r.number, r.id, r.sourceID)

		lookupDB
			.prepare("INSERT OR IGNORE INTO key_region VALUES (?, ?, ?, 47.6, -122.1, ?)")
			.run(r.streetKey, r.number, r.id, r.sourceID)

		detailDB
			.prepare(
				"INSERT INTO address VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, 47.6, -122.1, NULL, NULL, NULL, NULL, NULL, 1)"
			)
			.run(
				r.id,
				r.sourceID,
				`rec-${r.id}`,
				country,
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
	it("constructs verifiable cases across all five archetypes and excludes ODbL sources", async () => {
		await using temp = await temporaryDirectory("correction-hard-neg-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "addresses", "us", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "us-wa", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "us-or", "2026-12-21"))

		createMockAddressRegionDBs(
			dataRoot("db", "addresses", "us-wa", "2026-12-21", "lookup.db").toString(),
			dataRoot("db", "addresses", "us-wa", "2026-12-21", "detail.db").toString(),
			"US",
			[
				{
					id: 1,
					sourceID: 1,
					number: "100",
					streetRaw: "Oak Street",
					streetKey: "oak street",
					postcode: "98052",
					locality: "Redmond",
					localityKey: "redmond",
					region: "WA",
				},
				{
					id: 2,
					sourceID: 1,
					number: "120",
					streetRaw: "Oak Avenue",
					streetKey: "oak avenue",
					postcode: "98052",
					locality: "Redmond",
					localityKey: "redmond",
					region: "WA",
				},
				{
					id: 3,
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
					id: 4,
					sourceID: 2, // OSM ODbL row must be ignored across all archetypes.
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
			"US",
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

		const result = await loadVerifiedAbsentHardNegatives({ dataRoot, targetCount: 25 })

		expect(result.summary.loaded).toBe(true)
		expect(result.cases.length).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.AbsentHouseNumber]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.AbsentStreetInPostcode]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.CrossCityMismatch]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.OmittedThoroughfareClass]).toBeGreaterThan(0)
		expect(result.countsByArchetype[HardNegativeArchetype.ConflictingPostcodeCity]).toBeGreaterThan(0)

		const omittedCases = result.cases.filter((item) => item.caseID.includes("omitted_thoroughfare_class"))

		expect(omittedCases.length).toBeGreaterThan(0)

		for (const item of omittedCases) {
			expect(item.category).toBe(CorrectionCategory.Ambiguous)
			expect(item.expectAbstain).toBe(false)
			expect(item.acceptableFieldChanges).toEqual([])
			expect(item.input).toContain("Oak,")
		}

		const conflictingCases = result.cases.filter((item) => item.caseID.includes("conflicting_postcode_city"))

		expect(conflictingCases.length).toBeGreaterThan(0)

		for (const item of conflictingCases) {
			expect(item.category).toBe(CorrectionCategory.AbsentFromRegister)
			expect(item.expectAbstain).toBe(true)
			expect(item.atlas_searchable).toBe(AtlasSearchableStatus.Absent)
		}

		for (const item of result.cases) {
			expect(item.input).not.toContain("Forbidden OSM Lane")
		}
	})

	it("generates native Japanese (JP) and Han (TW) hard negatives over keyed zero-ODbL registers", async () => {
		await using temp = await temporaryDirectory("correction-hard-neg-jptw-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "addresses", "jp", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "tw", "2026-12-21"))

		createMockAddressRegionDBs(
			dataRoot("db", "addresses", "jp", "2026-12-21", "lookup.db").toString(),
			dataRoot("db", "addresses", "jp", "2026-12-21", "detail.db").toString(),
			"JP",
			[
				{
					id: 1,
					sourceID: 1,
					number: "1-2",
					streetRaw: "さくら丘",
					streetKey: "さくら丘",
					postcode: "150-0001",
					postcodeScope: "150-0001",
					locality: "渋谷区",
					localityKey: "渋谷区",
					region: "東京都",
				},
				{
					id: 2,
					sourceID: 1,
					number: "3-4",
					streetRaw: "みどり町",
					streetKey: "みどり町",
					postcode: "530-0001",
					postcodeScope: "530-0001",
					locality: "北区",
					localityKey: "北区",
					region: "大阪府",
				},
			]
		)

		createMockAddressRegionDBs(
			dataRoot("db", "addresses", "tw", "2026-12-21", "lookup.db").toString(),
			dataRoot("db", "addresses", "tw", "2026-12-21", "detail.db").toString(),
			"TW",
			[
				{
					id: 1,
					sourceID: 1,
					number: "12",
					streetRaw: "中山南路",
					streetKey: "中山南路",
					postcode: "100",
					postcodeScope: "100",
					locality: "中正區",
					localityKey: "中正區",
					region: "台北市",
				},
				{
					id: 2,
					sourceID: 1,
					number: "88",
					streetRaw: "博愛二路",
					streetKey: "博愛二路",
					postcode: "813",
					postcodeScope: "813",
					locality: "左營區",
					localityKey: "左營區",
					region: "高雄市",
				},
			]
		)

		await writeLocalJSONFileAtomically(
			{
				country: "JP",
				version: "2026-12-21",
				regions: [
					{
						region: "jp",
						subdivision: "JP",
						lookup: { path: "addresses/jp/2026-12-21/lookup.db" },
						detail: { path: "addresses/jp/2026-12-21/detail.db" },
					},
				],
			},
			dataRoot("db", "addresses", "jp", "2026-12-21", "manifest.json")
		)

		await writeLocalJSONFileAtomically(
			{
				country: "TW",
				version: "2026-12-21",
				regions: [
					{
						region: "tw",
						subdivision: "TW",
						lookup: { path: "addresses/tw/2026-12-21/lookup.db" },
						detail: { path: "addresses/tw/2026-12-21/detail.db" },
					},
				],
			},
			dataRoot("db", "addresses", "tw", "2026-12-21", "manifest.json")
		)

		await writeLocalJSONFileAtomically(
			{
				schemaVersion: 1,
				countries: {
					JP: { version: "2026-12-21", manifest: "addresses/jp/2026-12-21/manifest.json" },
					TW: { version: "2026-12-21", manifest: "addresses/tw/2026-12-21/manifest.json" },
				},
			},
			dataRoot("db", "addresses", "index.json")
		)

		const result = await loadVerifiedAbsentHardNegatives({ dataRoot, targetCount: 30 })

		const jpCases = result.cases.filter((item) => item.country === "JP")
		const twCases = result.cases.filter((item) => item.country === "TW")

		expect(jpCases.some((item) => item.script === "Japanese" && item.input.startsWith("〒"))).toBe(true)
		expect(twCases.some((item) => item.script === "Han" && item.input.includes("號"))).toBe(true)
		expect(twCases.some((item) => item.caseID.includes("conflicting_postcode_city"))).toBe(true)
	})

	it("generates zero-ODbL WOF admin hard negatives for Hangul, Arabic, Devanagari, and Cyrillic", async () => {
		await using temp = await temporaryDirectory("correction-wof-admin-hn-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "wof"))
		const candidateDBPath = dataRoot("db", "wof", "candidate.db")

		using db = new DatabaseClient<Record<string, never>>(candidateDBPath)

		db.exec(`
			CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE);
			CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT UNIQUE);
			CREATE TABLE candidate_ancestor (spr_id INTEGER NOT NULL, depth INTEGER NOT NULL, parent_spr_id INTEGER NOT NULL, parent_placetype_id INTEGER NOT NULL, parent_name TEXT NOT NULL, parent_name_key TEXT NOT NULL, is_primary INTEGER NOT NULL);
			CREATE TABLE candidate (
				name_key TEXT NOT NULL,
				country_id INTEGER NOT NULL,
				region_id INTEGER NOT NULL,
				placetype_id INTEGER NOT NULL,
				neg_rank REAL NOT NULL,
				spr_id INTEGER NOT NULL,
				name TEXT,
				name_kind TEXT
			);
			INSERT INTO country_codes VALUES (1, 'KR'), (2, 'SA'), (3, 'IN'), (4, 'RU');
			INSERT INTO placetype_codes VALUES (1, 'region'), (4, 'locality');
		`)

		const insertRow = (
			sprID: number,
			countryID: number,
			regionID: number,
			placetypeID: number,
			nameKey: string,
			name: string
		) => {
			db.prepare("INSERT INTO candidate VALUES (?, ?, ?, ?, -1.0, ?, ?, 'preferred')").run(
				nameKey,
				countryID,
				regionID,
				placetypeID,
				sprID,
				name
			)
		}

		// Hangul (KR): 2 regions + 2 localities with ancestor links + 1 forbidden Overture row.
		insertRow(1001, 1, 0, 1, "경기도", "경기도")
		insertRow(1002, 1, 0, 1, "강원도", "강원도")
		insertRow(1101, 1, 1001, 4, "수원시", "수원시")
		insertRow(1102, 1, 1002, 4, "춘천시", "춘천시")
		insertRow(OVERTURE_ID_BASE + 1, 1, 0, 1, "제주도", "제주도")
		db.prepare("INSERT INTO candidate_ancestor VALUES (1101, 1, 1001, 1, '경기도', '경기도', 1)").run()
		db.prepare("INSERT INTO candidate_ancestor VALUES (1102, 1, 1002, 1, '강원도', '강원도', 1)").run()

		// Arabic (SA): 2 regions + 2 localities.
		insertRow(2001, 2, 0, 1, "الرياض", "الرياض")
		insertRow(2002, 2, 0, 1, "مكة", "مكة")
		insertRow(2101, 2, 2001, 4, "الخرج", "الخرج")
		insertRow(2102, 2, 2002, 4, "جدة", "جدة")
		db.prepare("INSERT INTO candidate_ancestor VALUES (2101, 1, 2001, 1, 'الرياض', 'الرياض', 1)").run()
		db.prepare("INSERT INTO candidate_ancestor VALUES (2102, 1, 2002, 1, 'مكة', 'مكة', 1)").run()

		// Devanagari (IN): 2 regions + 2 localities.
		insertRow(3001, 3, 0, 1, "महाराष्ट्र", "महाराष्ट्र")
		insertRow(3002, 3, 0, 1, "राजस्थान", "राजस्थान")
		insertRow(3101, 3, 3001, 4, "पुणे", "पुणे")
		insertRow(3102, 3, 3002, 4, "जयपुर", "जयपुर")
		db.prepare("INSERT INTO candidate_ancestor VALUES (3101, 1, 3001, 1, 'महाराष्ट्र', 'महाराष्ट्र', 1)").run()
		db.prepare("INSERT INTO candidate_ancestor VALUES (3102, 1, 3002, 1, 'राजस्थान', 'राजस्थान', 1)").run()

		// Cyrillic (RU): 2 regions + 2 localities.
		insertRow(4001, 4, 0, 1, "московская область", "Московская область")
		insertRow(4002, 4, 0, 1, "ленинградская область", "Ленинградская область")
		insertRow(4101, 4, 4001, 4, "химки", "Химки")
		insertRow(4102, 4, 4002, 4, "выборг", "Выборг")

		db.prepare(
			"INSERT INTO candidate_ancestor VALUES (4101, 1, 4001, 1, 'Московская область', 'московская область', 1)"
		).run()

		db.prepare(
			"INSERT INTO candidate_ancestor VALUES (4102, 1, 4002, 1, 'Ленинградская область', 'ленинградская область', 1)"
		).run()

		const result = await loadWOFAdminHardNegatives({ dataRoot, targetPerScript: 4 })

		expect(result.countsByScript["Hangul"]).toBeGreaterThanOrEqual(2)
		expect(result.countsByScript["Arabic"]).toBeGreaterThanOrEqual(2)
		expect(result.countsByScript["Devanagari"]).toBeGreaterThanOrEqual(2)
		expect(result.countsByScript["Cyrillic"]).toBeGreaterThanOrEqual(2)
		expect(result.countsByKind.nonexistent_place).toBeGreaterThanOrEqual(4)
		expect(result.countsByKind.conflicting_locality_region).toBeGreaterThanOrEqual(4)

		for (const item of result.cases) {
			expect(item.category).toBe(CorrectionCategory.AbsentFromRegister)
			expect(item.expectAbstain).toBe(true)
			expect(item.atlas_searchable).toBe(AtlasSearchableStatus.Absent)
			// Overture synthetic region must never appear.
			expect(item.input).not.toContain("제주도")
		}

		// Verify conflicting pairs never emit a true ancestor pair (e.g., 경기도 수원시).
		expect(result.cases.some((item) => item.input === "경기도 수원시")).toBe(false)
		expect(result.cases.some((item) => item.input === "강원도 춘천시")).toBe(false)
	})
})
