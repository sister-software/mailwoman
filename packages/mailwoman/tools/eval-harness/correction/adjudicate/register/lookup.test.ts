// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { workspacePath } from "@mailwoman/core/paths"
import {
	GEONAMES_POSTAL_ID_BASE,
	OVERTURE_ID_BASE,
	OVERTURE_POSTAL_ID_BASE,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import {
	BlindedAddressMatchBasis,
	canonicalAddressRegisterRecordID,
	isAddressRegisterSourceZeroODbL,
	lookupBlindedAdjudicationRow,
	openBlindedRegisterLookup,
} from "#tools/eval-harness/correction/adjudicate/register/lookup"
import {
	postcodeComparisonCore,
	hasDoubledCountryPostcodePrefix,
	normalizeAddressRegisterPostcodeScope,
	stripCountryPostcodePrefix,
} from "#tools/eval-harness/correction/adjudicate/register/postcode"

describe("correction/adjudicate/register/lookup", () => {
	it("surfaces dated zero-ODbL address-layer and WOF candidate records while excluding OSM and Overture rows", async () => {
		await using temp = await temporaryDirectory("adjudicate-register-lookup-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "addresses", "us", "2026-12-21"))
		await makeDirectories(dataRoot("db", "addresses", "us-wa", "2026-12-21"))
		await makeDirectories(dataRoot("db", "wof"))

		const lookupPath = dataRoot("db", "addresses", "us-wa", "2026-12-21", "lookup.db")
		const detailPath = dataRoot("db", "addresses", "us-wa", "2026-12-21", "detail.db")

		using lookupDB = new DatabaseClient<Record<string, never>>(lookupPath)

		lookupDB.exec(`
			CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL, has_external_ids INTEGER);
			CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
			CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
			CREATE TABLE key_region (street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (street, number, address_id));
			INSERT INTO source VALUES (1, 'usgov-nad', 'public-domain', 'DOT', 10, 0);
			INSERT INTO source VALUES (2, 'openstreetmap:us', 'ODbL-1.0', 'OSM', 10, 0);
			INSERT INTO key_postcode VALUES ('98052', 'main street', '100', 1, 47.674, -122.1215, 1);
			INSERT INTO key_postcode VALUES ('98052', 'main street', '100', 2, 47.674, -122.1215, 2);
		`)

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
				lat REAL NOT NULL,
				lon REAL NOT NULL
			);
		`)

		const namesJSON = stringifyJSON([
			{ level: "locality", form: "postal", value: "Redmond" },
			{ level: "region", form: "written", value: "WA" },
		])

		detailDB
			.prepare(
				"INSERT INTO address VALUES (1, 1, 'NAD-100', 'US', '100', NULL, 'Main Street', '98052', ?, 47.674, -122.1215)"
			)
			.run(namesJSON)

		detailDB
			.prepare(
				"INSERT INTO address VALUES (2, 2, 'OSM-100', 'US', '100', NULL, 'Main Street', '98052', ?, 47.674, -122.1215)"
			)
			.run(namesJSON)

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

		const candidateDBPath = dataRoot("db", "wof", "candidate.db")

		using candidateDB = new DatabaseClient<Record<string, never>>(candidateDBPath)

		candidateDB.exec(`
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
				latitude REAL,
				longitude REAL,
				population INTEGER
			);
			INSERT INTO country_codes VALUES (1, 'US');
			INSERT INTO placetype_codes VALUES (1, 'region'), (4, 'locality');
			INSERT INTO candidate VALUES ('redmond', 1, 85688623, 4, -5.0, 101729803, 'Redmond', 47.674, -122.1215, 76354);
			INSERT INTO candidate VALUES ('redmond', 1, 85688623, 4, -9.0, ${OVERTURE_ID_BASE + 77}, 'Redmond Overture', 47.674, -122.1215, 76354);
			INSERT INTO candidate_ancestor VALUES (101729803, 1, 85688623, 1, 'Washington', 'washington', 1);
		`)

		const single = await lookupBlindedAdjudicationRow(
			{
				caseID: "blind:1",
				input: "100 Main St, Redmond, WA 98052",
				country: "US",
				expectedComponents: {
					house_number: "100",
					street: "Main St",
					locality: "Redmond",
					region: "WA",
					postcode: "98052",
				},
			},
			{ dataRoot }
		)

		expect(single.addressCandidates).toHaveLength(1)

		expect(single.addressCandidates[0]).toMatchObject({
			register: "address_layer",
			recordID: "usgov-nad:NAD-100",
			source: "usgov-nad",
			releaseDate: "2026-12-21",
			streetRaw: "Main Street",
			locality: "Redmond",
			postcode: "98052",
			matchBasis: BlindedAddressMatchBasis.KeyPostcode,
		})

		expect(single.wofCandidates).toHaveLength(1)

		expect(single.wofCandidates[0]).toMatchObject({
			register: "wof_candidate",
			recordID: "wof:101729803",
			name: "Redmond",
			placetype: "locality",
			parentNames: ["Washington"],
		})

		expect(single.consultedRegisters).toEqual(["addresses:us-wa:2026-12-21", "wof:candidate.db"])

		// Reusable session also handles inputs without expectedComponents via raw segment lookup in WOF.
		using reusable = await openBlindedRegisterLookup({ dataRoot })

		const rawOnly = reusable.lookup({
			caseID: "blind:2",
			input: "Redmond, WA",
			country: "US",
			expectedComponents: null,
		})

		expect(rawOnly.wofCandidates).toHaveLength(1)
		expect(rawOnly.wofCandidates[0]?.recordID).toBe("wof:101729803")
	})

	it("admits permissive national overture address extracts while refusing ODbL, OSM, and unlicensed overture sources", () => {
		expect(isAddressRegisterSourceZeroODbL("usgov-nad", "public-domain")).toBe(true)
		expect(isAddressRegisterSourceZeroODbL("overture:OpenAddresses/NGR", "CC0-1.0")).toBe(true)
		expect(isAddressRegisterSourceZeroODbL("overture:at/countrywide", "CC-BY-4.0")).toBe(true)
		expect(isAddressRegisterSourceZeroODbL("overture:unlicensed", null)).toBe(false)
		expect(isAddressRegisterSourceZeroODbL("overture-divisions:fr", "CC-BY-4.0")).toBe(false)
		expect(isAddressRegisterSourceZeroODbL("openstreetmap:us", "ODbL-1.0")).toBe(false)
		expect(canonicalAddressRegisterRecordID("nl", "overture:OpenAddresses/NGR", "NGR-1")).toBe("addresses:nl:NGR-1")
		expect(canonicalAddressRegisterRecordID("fr", "ban:fr", "BAN-1")).toBe("ban:fr:BAN-1")
	})

	it("normalizes hyphenated, doubled, and unhyphenated UPU postcode prefixes and queries zero-ODbL WOF aliases and postcodes", async () => {
		expect(stripCountryPostcodePrefix("FI", "FI-FI-62200")).toBe("62200")
		expect(stripCountryPostcodePrefix("LU", "L-L-8301")).toBe("8301")
		expect(stripCountryPostcodePrefix("LI", "FL-9490")).toBe("9490")
		expect(stripCountryPostcodePrefix("BE", "B-3001")).toBe("3001")
		expect(stripCountryPostcodePrefix("BE", "B3001")).toBe("3001")
		expect(stripCountryPostcodePrefix("NO", "N7014")).toBe("7014")
		expect(stripCountryPostcodePrefix("LU", "L8301")).toBe("8301")
		expect(stripCountryPostcodePrefix("AT", "A4020")).toBe("4020")
		expect(stripCountryPostcodePrefix("DE", "D10115")).toBe("10115")
		expect(stripCountryPostcodePrefix("FR", "F75008")).toBe("75008")
		expect(stripCountryPostcodePrefix("SE", "S11122")).toBe("11122")
		expect(stripCountryPostcodePrefix("CH", "CH1202")).toBe("1202")
		expect(stripCountryPostcodePrefix("DK", "DK6700")).toBe("6700")
		expect(stripCountryPostcodePrefix("FI", "FI00120")).toBe("00120")
		expect(stripCountryPostcodePrefix("SI", "SI2000")).toBe("2000")
		expect(stripCountryPostcodePrefix("LV", "LV3007")).toBe("3007")
		expect(stripCountryPostcodePrefix("LI", "FL9490")).toBe("9490")
		expect(stripCountryPostcodePrefix("CA", "L8R 3M8")).toBe("L8R3M8")

		expect(normalizeAddressRegisterPostcodeScope("FI", "FI-FI-62200")).toBe("62200")
		expect(normalizeAddressRegisterPostcodeScope("LI", "FL-9490")).toBe("9490")
		expect(normalizeAddressRegisterPostcodeScope("LV", "LV-3007")).toBe("LV-3007")
		expect(normalizeAddressRegisterPostcodeScope("LV", "LV3007")).toBe("LV-3007")
		expect(normalizeAddressRegisterPostcodeScope("PL", "44 101")).toBe("44-101")
		expect(normalizeAddressRegisterPostcodeScope("PT", "1100 441")).toBe("1100-441")
		expect(postcodeComparisonCore("LV", "LV-4200")).toBe("4200")
		expect(postcodeComparisonCore("BE", "B3001")).toBe("3001")

		expect(hasDoubledCountryPostcodePrefix("LU", "FONDATION LIGUE, 82 ROUTE D'ARLON, L-L-8301 CAPELLEN")).toBe(true)
		expect(hasDoubledCountryPostcodePrefix("FI", "PALJEKUJA 2, FI-FI-62200 KAUHAVA")).toBe(true)
		expect(hasDoubledCountryPostcodePrefix("SI", "OB MEZI 11, SI-2932 MEZICA")).toBe(false)

		await using temp = await temporaryDirectory("adjudicate-wof-alias-pc-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "wof"))

		using candidateDB = new DatabaseClient<Record<string, never>>(dataRoot("db", "wof", "candidate.db"))

		candidateDB.exec(`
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
				latitude REAL,
				longitude REAL,
				population INTEGER
			);
			INSERT INTO country_codes VALUES (1, 'CH'), (2, 'FR'), (3, 'SI');
			INSERT INTO placetype_codes VALUES (4, 'locality'), (11, 'postalcode');
			INSERT INTO candidate VALUES ('geneva', 1, 85682291, 4, -8.0, 101748445, 'Geneva', 46.204, 6.143, 200000);
			INSERT INTO candidate VALUES ('geneve', 1, 85682291, 4, -8.0, 101748445, 'Genève', 46.204, 6.143, 200000);
			INSERT INTO candidate VALUES ('odbl_a', 1, 85682291, 4, -8.0, ${OVERTURE_ID_BASE + 1}, 'ODbL A', 46.2, 6.1, 100);
			INSERT INTO candidate VALUES ('odbl_b', 1, 85682291, 4, -8.0, ${OVERTURE_ID_BASE + 1}, 'ODbL B', 46.2, 6.1, 100);
			INSERT INTO candidate VALUES ('21006', 2, 0, 11, -1.0, 421316095, '21006', 47.32, 5.04, 0);
			INSERT INTO candidate VALUES ('00121', 2, 0, 11, -1.0, ${GEONAMES_POSTAL_ID_BASE + 3}, '00121', 47.32, 5.04, 0);
			INSERT INTO candidate VALUES ('2932', 3, 0, 11, -1.0, ${OVERTURE_POSTAL_ID_BASE + 9}, '2932', 46.52, 14.85, 0);
		`)

		using session = await openBlindedRegisterLookup({ dataRoot })

		expect(session.areZeroODbLPlaceAliases("CH", "GENEVA", "geneve")).toBe(true)
		expect(session.areZeroODbLPlaceAliases("CH", "odbl_a", "odbl_b")).toBe(false)
		expect(session.areZeroODbLPlaceAliases("CH", "GENEVA", "Zurich")).toBe(false)

		expect(session.hasZeroODbLPostcode("FR", "21006")).toBe(true)
		expect(session.hasZeroODbLPostcode("FR", "F21006")).toBe(true)
		expect(session.hasZeroODbLPostcode("FR", "00121")).toBe(true)
		expect(session.hasZeroODbLPostcode("SI", "2932")).toBe(false)
	})

	it("never imports Mailwoman parser, geocoder, or ranker modules", async () => {
		const sourcePath = workspacePath(
			"mailwoman",
			"tools",
			"eval-harness",
			"correction",
			"adjudicate",
			"register",
			"lookup.ts"
		)

		const sourceText = await readLocalTextFile(sourcePath)

		expect(sourceText).not.toMatch(/from\s+["']#geocode\//u)
		expect(sourceText).not.toMatch(/from\s+["']#parse\//u)
		expect(sourceText).not.toMatch(/from\s+["']#engine\//u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/neural/u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/resolver\/ranking/u)
	})
})
