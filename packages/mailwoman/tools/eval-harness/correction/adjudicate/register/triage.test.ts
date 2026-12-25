// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { workspacePath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { repairUTF8Mojibake } from "#tools/eval-harness/correction/adjudicate/register/queries"
import {
	runRegisterTriagePipeline,
	triageBlindedAdjudicationRows,
} from "#tools/eval-harness/correction/adjudicate/register/triage"
import { RegisterTriageBucket } from "#tools/eval-harness/correction/adjudicate/register/types"

async function buildSyntheticTriageFixture(dataRoot: PathBuilder): Promise<void> {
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
		CREATE TABLE street_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, lat REAL, lon REAL, min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL, points INTEGER, PRIMARY KEY (scope, street));
		CREATE TABLE street_alias_postcode (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));
		CREATE TABLE street_alias_locality (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));

		INSERT INTO source VALUES (1, 'usgov-nad', 'public-domain', 'DOT', 20, 0);

		-- 1. Exact clean & unique edit-1 street typo target: 100 Redmond Way, Redmond WA 98052
		INSERT INTO key_postcode VALUES ('98052', 'redmond way', '100', 1, 47.674, -122.121, 1);
		INSERT INTO key_locality VALUES ('redmond', 'redmond way', '100', 1, 47.674, -122.121, 1);
		INSERT INTO street_postcode VALUES ('98052', 'redmond way', 47.674, -122.121, 47.674, 47.674, -122.121, -122.121, 1);
		INSERT INTO street_alias_postcode VALUES ('98052', 'way redmond', 'redmond way', NULL, NULL);
		INSERT INTO street_alias_locality VALUES ('redmond', 'way redmond', 'redmond way', NULL, NULL);

		-- 2. Omitted thoroughfare class competing pair: 100 Main St + 100 Main Ave in 98052
		INSERT INTO key_postcode VALUES ('98052', 'main street', '100', 2, 47.675, -122.122, 1);
		INSERT INTO key_postcode VALUES ('98052', 'main avenue', '100', 3, 47.676, -122.123, 1);
		INSERT INTO street_postcode VALUES ('98052', 'main street', 47.675, -122.122, 47.675, 47.675, -122.122, -122.122, 1);
		INSERT INTO street_postcode VALUES ('98052', 'main avenue', 47.676, -122.123, 47.676, 47.676, -122.123, -122.123, 1);

		-- 3. Ambiguous 2-candidate edit-1 scope: 200 Linden Street + 200 Lindon Street in 98053
		INSERT INTO key_postcode VALUES ('98053', 'linden street', '200', 4, 47.680, -122.050, 1);
		INSERT INTO key_postcode VALUES ('98053', 'lindon street', '200', 5, 47.681, -122.051, 1);
		INSERT INTO street_postcode VALUES ('98053', 'linden street', 47.680, -122.050, 47.680, 47.680, -122.050, -122.050, 1);
		INSERT INTO street_postcode VALUES ('98053', 'lindon street', 47.681, -122.051, 47.681, 47.681, -122.051, -122.051, 1);

		-- 4. Valid postcode conflict test: 05827 (existing valid postcode) vs 05826 (actual postcode of 50 Birch Street)
		INSERT INTO key_postcode VALUES ('05826', 'birch street', '50', 6, 44.50, -72.10, 1);
		INSERT INTO key_locality VALUES ('barton', 'birch street', '50', 6, 44.50, -72.10, 1);
		INSERT INTO street_postcode VALUES ('05826', 'birch street', 44.50, -72.10, 44.50, 44.50, -72.10, -72.10, 1);
		INSERT INTO key_postcode VALUES ('05827', 'cedar lane', '10', 7, 44.52, -72.12, 1);
		INSERT INTO key_locality VALUES ('concord', 'cedar lane', '10', 7, 44.52, -72.12, 1);
		INSERT INTO street_postcode VALUES ('05827', 'cedar lane', 44.52, -72.12, 44.52, 44.52, -72.12, -72.12, 1);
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

	const redmondNames = stringifyJSON([
		{ level: "locality", form: "postal", value: "Redmond" },
		{ level: "region", form: "written", value: "WA" },
	])

	const bartonNames = stringifyJSON([
		{ level: "locality", form: "postal", value: "Barton" },
		{ level: "region", form: "written", value: "WA" },
	])

	const concordNames = stringifyJSON([
		{ level: "locality", form: "postal", value: "Concord" },
		{ level: "region", form: "written", value: "WA" },
	])

	const insert = detailDB.prepare("INSERT INTO address VALUES (?, 1, ?, 'US', ?, NULL, ?, ?, ?, 47.674, -122.121)")

	insert.run(1, "NAD-1", "100", "Redmond Way", "98052", redmondNames)
	insert.run(2, "NAD-2", "100", "Main Street", "98052", redmondNames)
	insert.run(3, "NAD-3", "100", "Main Avenue", "98052", redmondNames)
	insert.run(4, "NAD-4", "200", "Linden Street", "98053", redmondNames)
	insert.run(5, "NAD-5", "200", "Lindon Street", "98053", redmondNames)
	insert.run(6, "NAD-6", "50", "Birch Street", "05826", bartonNames)
	insert.run(7, "NAD-7", "10", "Cedar Lane", "05827", concordNames)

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
		INSERT INTO country_codes VALUES (1, 'US'), (2, 'JP');
		INSERT INTO placetype_codes VALUES (1, 'region'), (4, 'locality');
		INSERT INTO candidate VALUES ('redmond', 1, 85688623, 4, -5.0, 101729803, 'Redmond', 47.674, -122.121, 76354);
		INSERT INTO candidate_ancestor VALUES (101729803, 1, 85688623, 1, 'Washington', 'washington', 1);
	`)
}

describe("correction/adjudicate/register/triage", () => {
	it("classifies exact clean, unique edit-1 typos, omitted thoroughfare class, ambiguous scopes, valid postcode conflicts, and absent rows", async () => {
		await using temp = await temporaryDirectory("adjudicate-register-triage-")
		const dataRoot = temp.path("data-root")

		await buildSyntheticTriageFixture(dataRoot)

		const { results, spotCheck, summary } = await triageBlindedAdjudicationRows(
			[
				{
					caseID: "case:exact-clean",
					country: "US",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "100 Redmond Wy, Redmond, WA 98052",
					expectedComponents: {
						house_number: "100",
						street: "Redmond Wy",
						locality: "Redmond",
						region: "WA",
						postcode: "98052",
					},
				},
				{
					caseID: "case:street-typo-edit1",
					country: "US",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "100 Redmon Way, Redmond, WA 98052",
					expectedComponents: {
						house_number: "100",
						street: "Redmon Way",
						locality: "Redmond",
						region: "WA",
						postcode: "98052",
					},
				},
				{
					caseID: "case:omitted-thoroughfare",
					country: "US",
					stratum: "other_clean_latin",
					currentCategory: "clean",
					input: "100 Main, Redmond, WA 98052",
					expectedComponents: {
						house_number: "100",
						street: "Main",
						locality: "Redmond",
						region: "WA",
						postcode: "98052",
					},
				},
				{
					caseID: "case:ambiguous-two-edit1",
					country: "US",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "200 Lindan Street, Redmond, WA 98053",
					expectedComponents: {
						house_number: "200",
						street: "Lindan Street",
						locality: "Redmond",
						region: "WA",
						postcode: "98053",
					},
				},
				{
					caseID: "case:valid-postcode-conflict",
					country: "US",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "50 Birch Street, Barton, WA 05827",
					expectedComponents: {
						house_number: "50",
						street: "Birch Street",
						locality: "Barton",
						region: "WA",
						postcode: "05827",
					},
				},
				{
					caseID: "case:absent-confirmed",
					country: "US",
					stratum: "verified_absent_from_register",
					currentCategory: "absent_from_register",
					input: "99999 Redmond Way, Redmond, WA 98052",
					expectedComponents: {
						house_number: "99999",
						street: "Redmond Way",
						locality: "Redmond",
						region: "WA",
						postcode: "98052",
					},
				},
				{
					caseID: "case:messy-raw",
					country: "US",
					stratum: "messy_streets_all",
					currentCategory: "mixed_error",
					input: "100 redmnd way redmond",
					expectedComponents: {},
				},
			],
			{ dataRoot, auditCleanSampleSize: 1 }
		)

		const byID = new Map(results.map((item) => [item.caseID, item] as const))

		expect(byID.get("case:exact-clean")?.triageBucket).toBe(RegisterTriageBucket.ExactClean)

		expect(byID.get("case:street-typo-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)

		expect(byID.get("case:street-typo-edit1")?.candidateRepair).toMatchObject({
			field: "street",
			from: "Redmon Way",
			to: "Redmond Way",
		})

		expect(byID.get("case:omitted-thoroughfare")?.triageBucket).toBe(RegisterTriageBucket.AmbiguousOrConflict)
		expect(byID.get("case:omitted-thoroughfare")?.triageReason).toBe("omitted_thoroughfare_class")

		expect(byID.get("case:ambiguous-two-edit1")?.triageBucket).toBe(RegisterTriageBucket.AmbiguousOrConflict)
		expect(byID.get("case:ambiguous-two-edit1")?.triageReason).toBe("multiple_competing_streets")

		expect(byID.get("case:valid-postcode-conflict")?.triageBucket).toBe(RegisterTriageBucket.AmbiguousOrConflict)
		expect(byID.get("case:valid-postcode-conflict")?.triageReason).toBe("valid_postcode_conflict")

		expect(byID.get("case:absent-confirmed")?.triageBucket).toBe(RegisterTriageBucket.AbsentConfirmed)
		expect(byID.get("case:messy-raw")?.triageBucket).toBe(RegisterTriageBucket.UnverifiedNoLayer)

		expect(summary.totalRows).toBe(7)
		expect(summary.spotCheckAuditCleanCount).toBe(1)
		// 1 single typo + 3 ambiguous/conflict + 1 clean audit = 5 spot-check rows.
		expect(spotCheck).toHaveLength(5)
	})

	it("writes triage JSONL, summary JSON, spot-check CSV/JSONL, and markdown review file", async () => {
		await using temp = await temporaryDirectory("adjudicate-register-triage-io-")
		const dataRoot = temp.path("data-root")

		await buildSyntheticTriageFixture(dataRoot)

		const inputPath = temp.path("sample.jsonl")

		await writeLocalTextFile(
			`${stringifyJSON({
				caseID: "case:1",
				country: "US",
				stratum: "gleif_clean",
				currentCategory: "clean",
				input: "100 Redmon Way, Redmond, WA 98052",
				expectedComponents: {
					house_number: "100",
					street: "Redmon Way",
					locality: "Redmond",
					region: "WA",
					postcode: "98052",
				},
			})}\n`,
			inputPath
		)

		const outDir = temp.path("out")
		const reviewMD = temp.path("review", "spot-check.md")

		const run = await runRegisterTriagePipeline({
			inputPath,
			outDir,
			reviewMarkdownPath: reviewMD,
			dataRoot,
			auditCleanSampleSize: 5,
		})

		expect(run.summary.byBucket.register_single_typo_candidate).toBe(1)

		const csvText = await readLocalTextFile(run.spotCheckCSVPath)
		const mdText = await readLocalTextFile(reviewMD)

		expect(csvText).toContain("case:1")
		expect(csvText).toContain("register_single_typo_candidate")
		expect(mdText).toContain("Redmond Way")
	})

	it("triages FI-FI doubled prefixes, LV-prefixed register scopes, and FL prefixes in LI as register_exact_clean", async () => {
		await using temp = await temporaryDirectory("adjudicate-register-triage-upu-")
		const dataRoot = temp.path("data-root")

		const countries: Array<{
			cc: string
			region: string
			scope: string
			streetNorm: string
			streetRaw: string
			number: string
			postcodeRaw: string
			locality: string
		}> = [
			{
				cc: "FI",
				region: "fi",
				scope: "62200",
				streetNorm: "paljekuja",
				streetRaw: "Paljekuja",
				number: "2",
				postcodeRaw: "62200",
				locality: "Kauhava",
			},
			{
				cc: "LV",
				region: "lv",
				scope: "LV-3007",
				streetNorm: "pulkveza brieza iela",
				streetRaw: "Pulkveža Brieža iela",
				number: "29",
				postcodeRaw: "LV-3007",
				locality: "Jelgava",
			},
			{
				cc: "LI",
				region: "li",
				scope: "9490",
				streetNorm: "herrengasse",
				streetRaw: "Herrengasse",
				number: "21",
				postcodeRaw: "9490",
				locality: "Vaduz",
			},
		]

		const indexCountries: Record<string, { version: string; manifest: string }> = {}

		for (const item of countries) {
			await makeDirectories(dataRoot("db", "addresses", item.region, "2026-12-21"))

			const lookupPath = dataRoot("db", "addresses", item.region, "2026-12-21", "lookup.db")
			const detailPath = dataRoot("db", "addresses", item.region, "2026-12-21", "detail.db")

			using lookupDB = new DatabaseClient<Record<string, never>>(lookupPath)

			lookupDB.exec(`
				CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL, has_external_ids INTEGER);
				CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
				CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
				INSERT INTO source VALUES (1, 'overture:${item.region}', 'CC0-1.0', 'NAT', 1, 0);
			`)

			lookupDB
				.prepare("INSERT INTO key_postcode VALUES (?, ?, ?, 1, 60.0, 20.0, 1)")
				.run(item.scope, item.streetNorm, item.number)

			lookupDB
				.prepare("INSERT INTO key_locality VALUES (?, ?, ?, 1, 60.0, 20.0, 1)")
				.run(item.locality.toLowerCase(), item.streetNorm, item.number)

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

			detailDB
				.prepare("INSERT INTO address VALUES (1, 1, 'REC-1', ?, ?, NULL, ?, ?, ?, 60.0, 20.0)")
				.run(
					item.cc,
					item.number,
					item.streetRaw,
					item.postcodeRaw,
					stringifyJSON([{ level: "locality", form: "postal", value: item.locality }])
				)

			await writeLocalJSONFileAtomically(
				{
					country: item.cc,
					version: "2026-12-21",
					regions: [
						{
							region: item.region,
							subdivision: null,
							lookup: { path: `addresses/${item.region}/2026-12-21/lookup.db` },
							detail: { path: `addresses/${item.region}/2026-12-21/detail.db` },
						},
					],
				},
				dataRoot("db", "addresses", item.region, "2026-12-21", "manifest.json")
			)

			indexCountries[item.cc] = {
				version: "2026-12-21",
				manifest: `addresses/${item.region}/2026-12-21/manifest.json`,
			}
		}

		await writeLocalJSONFileAtomically(
			{ schemaVersion: 1, countries: indexCountries },
			dataRoot("db", "addresses", "index.json")
		)

		const { results } = await triageBlindedAdjudicationRows(
			[
				{
					caseID: "case:fi-doubled",
					country: "FI",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "MARKKINOINTI OY, PALJEKUJA 2, FI-FI-62200 KAUHAVA",
					expectedComponents: {
						house_number: "2",
						street: "PALJEKUJA",
						locality: "KAUHAVA",
						postcode: "FI-FI-62200",
					},
				},
				{
					caseID: "case:lv-prefix",
					country: "LV",
					stratum: "other_clean_latin",
					currentCategory: "clean",
					input: "Pulkveža Brieža iela 29, Jelgava, LV-3007",
					expectedComponents: {
						house_number: "29",
						street: "Pulkveža Brieža iela",
						locality: "Jelgava",
						postcode: "LV-3007",
					},
				},
				{
					caseID: "case:li-fl-prefix",
					country: "LI",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Fondation RCW, Herrengasse 21, FL-9490 Vaduz",
					expectedComponents: {
						house_number: "21",
						street: "Herrengasse",
						locality: "Vaduz",
						postcode: "FL-9490",
					},
				},
			],
			{ dataRoot, auditCleanSampleSize: 0 }
		)

		const byID = new Map(results.map((item) => [item.caseID, item] as const))

		expect(byID.get("case:fi-doubled")?.triageBucket).toBe(RegisterTriageBucket.ExactClean)
		expect(byID.get("case:lv-prefix")?.triageBucket).toBe(RegisterTriageBucket.ExactClean)
		expect(byID.get("case:li-fl-prefix")?.triageBucket).toBe(RegisterTriageBucket.ExactClean)
	})

	it("falls back to key_locality for postcode-less IT/NZ registers, handles thoroughfare-less compound/leading streets, and detects UTF-8 mojibake", async () => {
		expect(repairUTF8Mojibake("MONDOVÃŒ")).toBe("MONDOVÌ")
		expect(repairUTF8Mojibake("FORLÃŒ")).toBe("FORLÌ")
		expect(repairUTF8Mojibake("Via ValÃ©rie")).toBe("Via Valérie")
		expect(repairUTF8Mojibake("CittÃ ")).toBe("Città")
		expect(repairUTF8Mojibake("RĪGA")).toBeNull()
		expect(repairUTF8Mojibake("SÃO PAULO")).toBeNull()
		expect(repairUTF8Mojibake("MÜNCHEN")).toBeNull()

		await using temp = await temporaryDirectory("adjudicate-register-triage-blindspots-")
		const dataRoot = temp.path("data-root")

		interface RegionSeed {
			cc: string
			region: string
			rows: Array<{
				id: number
				postcodeScope: string | null
				localityScope: string
				streetNorm: string
				streetRaw: string
				number: string
				postcodeRaw: string | null
				localityRaw: string
			}>
		}

		const seeds: RegionSeed[] = [
			{
				cc: "IT",
				region: "it",
				rows: [
					{
						id: 1,
						postcodeScope: null,
						localityScope: "ivrea",
						streetNorm: "via giovanni battista periatti",
						streetRaw: "Via Giovanni Battista Periatti",
						number: "10",
						postcodeRaw: null,
						localityRaw: "Ivrea",
					},
					{
						id: 2,
						postcodeScope: "12084",
						localityScope: "mondovi",
						streetNorm: "via roma",
						streetRaw: "Via Roma",
						number: "5",
						postcodeRaw: "12084",
						localityRaw: "Mondovì",
					},
					{
						id: 3,
						postcodeScope: null,
						localityScope: "citta della pieve",
						streetNorm: "via emilia",
						streetRaw: "Via Emilia",
						number: "20",
						postcodeRaw: null,
						localityRaw: "Città della Pieve",
					},
					{
						id: 4,
						postcodeScope: null,
						localityScope: "forli",
						streetNorm: "via sillaro",
						streetRaw: "Via Sillaro",
						number: "3",
						postcodeRaw: null,
						localityRaw: "Forlì",
					},
					{
						id: 5,
						postcodeScope: null,
						localityScope: "citta di castello",
						streetNorm: "via san giuliano",
						streetRaw: "Via San Giuliano",
						number: "3",
						postcodeRaw: null,
						localityRaw: "Città di Castello",
					},
				],
			},
			{
				cc: "NZ",
				region: "nz",
				rows: [
					{
						id: 1,
						postcodeScope: null,
						localityScope: "auckland",
						streetNorm: "greys avenue",
						streetRaw: "Greys Avenue",
						number: "48",
						postcodeRaw: null,
						localityRaw: "Auckland",
					},
					{
						id: 2,
						postcodeScope: null,
						localityScope: "opotiki",
						streetNorm: "waioweka road",
						streetRaw: "Waioweka Road",
						number: "2553",
						postcodeRaw: null,
						localityRaw: "Opotiki",
					},
				],
			},
			{
				cc: "FI",
				region: "fi",
				rows: [
					{
						id: 1,
						postcodeScope: "92100",
						localityScope: "raahe",
						streetNorm: "rautaruukintie",
						streetRaw: "Rautaruukintie",
						number: "155",
						postcodeRaw: "92100",
						localityRaw: "Raahe",
					},
				],
			},
			{
				cc: "DK",
				region: "dk",
				rows: [
					{
						id: 1,
						postcodeScope: "4000",
						localityScope: "roskilde",
						streetNorm: "rævevej",
						streetRaw: "Rævevej",
						number: "12",
						postcodeRaw: "4000",
						localityRaw: "Roskilde",
					},
				],
			},
			{
				cc: "AT",
				region: "at",
				rows: [
					{
						id: 1,
						postcodeScope: "5020",
						localityScope: "salzburg",
						streetNorm: "im grenzwinkel",
						streetRaw: "Im Grenzwinkel",
						number: "4",
						postcodeRaw: "5020",
						localityRaw: "Salzburg",
					},
				],
			},
			{
				cc: "US",
				region: "us-ny",
				rows: [
					{
						id: 1,
						postcodeScope: "10036",
						localityScope: "new york",
						streetNorm: "ave of the americas",
						streetRaw: "AVE OF THE AMERICAS",
						number: "1211",
						postcodeRaw: "10036",
						localityRaw: "NEW YORK",
					},
				],
			},
		]

		const indexCountries: Record<string, { version: string; manifest: string }> = {}

		for (const seed of seeds) {
			await makeDirectories(dataRoot("db", "addresses", seed.region, "2026-12-21"))

			const lookupPath = dataRoot("db", "addresses", seed.region, "2026-12-21", "lookup.db")
			const detailPath = dataRoot("db", "addresses", seed.region, "2026-12-21", "detail.db")

			using lookupDB = new DatabaseClient<Record<string, never>>(lookupPath)

			lookupDB.exec(`
				CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL, has_external_ids INTEGER);
				CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
				CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
				INSERT INTO source VALUES (1, 'overture:${seed.region}', 'CC0-1.0', 'NAT', ${seed.rows.length}, 0);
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

			for (const row of seed.rows) {
				if (row.postcodeScope != null) {
					lookupDB
						.prepare("INSERT INTO key_postcode VALUES (?, ?, ?, ?, 45.0, 10.0, 1)")
						.run(row.postcodeScope, row.streetNorm, row.number, row.id)
				}

				lookupDB
					.prepare("INSERT INTO key_locality VALUES (?, ?, ?, ?, 45.0, 10.0, 1)")
					.run(row.localityScope, row.streetNorm, row.number, row.id)

				detailDB
					.prepare("INSERT INTO address VALUES (?, 1, ?, ?, ?, NULL, ?, ?, ?, 45.0, 10.0)")
					.run(
						row.id,
						`REC-${row.id}`,
						seed.cc,
						row.number,
						row.streetRaw,
						row.postcodeRaw,
						stringifyJSON([{ level: "locality", form: "postal", value: row.localityRaw }])
					)
			}

			await writeLocalJSONFileAtomically(
				{
					country: seed.cc,
					version: "2026-12-21",
					regions: [
						{
							region: seed.region,
							subdivision: null,
							lookup: { path: `addresses/${seed.region}/2026-12-21/lookup.db` },
							detail: { path: `addresses/${seed.region}/2026-12-21/detail.db` },
						},
					],
				},
				dataRoot("db", "addresses", seed.region, "2026-12-21", "manifest.json")
			)

			indexCountries[seed.cc] = {
				version: "2026-12-21",
				manifest: `addresses/${seed.region}/2026-12-21/manifest.json`,
			}
		}

		await writeLocalJSONFileAtomically(
			{ schemaVersion: 1, countries: indexCountries },
			dataRoot("db", "addresses", "index.json")
		)

		const { results } = await triageBlindedAdjudicationRows(
			[
				{
					caseID: "case:it-null-pc-edit1",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via Giovannni Battista Periatti 10, 10015 Ivrea",
					expectedComponents: {
						house_number: "10",
						street: "Via Giovannni Battista Periatti",
						locality: "Ivrea",
						postcode: "10015",
					},
				},
				{
					caseID: "case:nz-null-pc-edit1-grays",
					country: "NZ",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "48 Grays Ave, Auckland 1010",
					expectedComponents: {
						house_number: "48",
						street: "Grays Ave",
						locality: "Auckland",
						postcode: "1010",
					},
				},
				{
					caseID: "case:nz-null-pc-edit1-waioeka",
					country: "NZ",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "2553 Waioeka Road, Opotiki",
					expectedComponents: {
						house_number: "2553",
						street: "Waioeka Road",
						locality: "Opotiki",
					},
				},
				{
					caseID: "case:fi-compound-edit1",
					country: "FI",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "RAUTAURUUKINTIE 155, 92100 Raahe",
					expectedComponents: {
						house_number: "155",
						street: "RAUTAURUUKINTIE",
						locality: "Raahe",
						postcode: "92100",
					},
				},
				{
					caseID: "case:dk-compound-edit1",
					country: "DK",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "revevej 12, 4000 Roskilde",
					expectedComponents: {
						house_number: "12",
						street: "revevej",
						locality: "Roskilde",
						postcode: "4000",
					},
				},
				{
					caseID: "case:at-notype-edit1",
					country: "AT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Im Grenzwinkl 4, 5020 Salzburg",
					expectedComponents: {
						house_number: "4",
						street: "Im Grenzwinkl",
						locality: "Salzburg",
						postcode: "5020",
					},
				},
				{
					caseID: "case:us-leading-ave-edit1",
					country: "US",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "1211 Ave of the America, New York, NY 10036",
					expectedComponents: {
						house_number: "1211",
						street: "Ave of the America",
						locality: "New York",
						postcode: "10036",
					},
				},
				{
					caseID: "case:it-mojibake-mondovi",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via Roma 5, 12084 MONDOVÃŒ",
					expectedComponents: {
						house_number: "5",
						street: "Via Roma",
						locality: "MONDOVÃŒ",
						postcode: "12084",
					},
				},
				{
					caseID: "case:it-mojibake-null-pc-citta-della-pieve",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via Emilia 20, 06062 CITTÃ€ DELLA PIEVE",
					expectedComponents: {
						house_number: "20",
						street: "Via Emilia",
						locality: "CITTÃ€ DELLA PIEVE",
						postcode: "06062",
					},
				},
				{
					caseID: "case:it-mojibake-null-pc-forli",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via Sillaro 3, 47121 FORLÃŒ",
					expectedComponents: {
						house_number: "3",
						street: "Via Sillaro",
						locality: "FORLÃŒ",
						postcode: "47121",
					},
				},
				{
					caseID: "case:it-mojibake-null-pc-citta-di-castello",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via San Giuliano 3, 06012 CITTÃ€ DI CASTELLO",
					expectedComponents: {
						house_number: "3",
						street: "Via San Giuliano",
						locality: "CITTÃ€ DI CASTELLO",
						postcode: "06012",
					},
				},
				{
					caseID: "case:it-mojibake-conflicting-non-null-pc",
					country: "IT",
					stratum: "gleif_clean",
					currentCategory: "clean",
					input: "Via Roma 5, 99999 MONDOVÃŒ",
					expectedComponents: {
						house_number: "5",
						street: "Via Roma",
						locality: "MONDOVÃŒ",
						postcode: "99999",
					},
				},
			],
			{ dataRoot, auditCleanSampleSize: 0 }
		)

		const byID = new Map(results.map((item) => [item.caseID, item] as const))

		expect(byID.get("case:it-null-pc-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:it-null-pc-edit1")?.candidateRepair?.to).toBe("Via Giovanni Battista Periatti")

		expect(byID.get("case:nz-null-pc-edit1-grays")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:nz-null-pc-edit1-grays")?.candidateRepair?.to).toBe("Greys Avenue")

		expect(byID.get("case:nz-null-pc-edit1-waioeka")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:nz-null-pc-edit1-waioeka")?.candidateRepair?.to).toBe("Waioweka Road")

		expect(byID.get("case:fi-compound-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:fi-compound-edit1")?.candidateRepair?.to).toBe("Rautaruukintie")

		expect(byID.get("case:dk-compound-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:dk-compound-edit1")?.candidateRepair?.to).toBe("Rævevej")

		expect(byID.get("case:at-notype-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:at-notype-edit1")?.candidateRepair?.to).toBe("Im Grenzwinkel")

		expect(byID.get("case:us-leading-ave-edit1")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:us-leading-ave-edit1")?.candidateRepair?.to).toBe("AVE OF THE AMERICAS")

		expect(byID.get("case:it-mojibake-mondovi")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:it-mojibake-mondovi")?.triageReason).toBe("utf8_mojibake")

		expect(byID.get("case:it-mojibake-mondovi")?.candidateRepair).toMatchObject({
			field: "locality",
			from: "MONDOVÃŒ",
			to: "MONDOVÌ",
		})

		expect(byID.get("case:it-mojibake-null-pc-citta-della-pieve")?.triageBucket).toBe(
			RegisterTriageBucket.SingleTypoCandidate
		)

		expect(byID.get("case:it-mojibake-null-pc-citta-della-pieve")?.triageReason).toBe("utf8_mojibake")

		expect(byID.get("case:it-mojibake-null-pc-citta-della-pieve")?.candidateRepair).toMatchObject({
			field: "locality",
			from: "CITTÃ€ DELLA PIEVE",
			to: "CITTÀ DELLA PIEVE",
		})

		expect(byID.get("case:it-mojibake-null-pc-forli")?.triageBucket).toBe(RegisterTriageBucket.SingleTypoCandidate)
		expect(byID.get("case:it-mojibake-null-pc-forli")?.triageReason).toBe("utf8_mojibake")

		expect(byID.get("case:it-mojibake-null-pc-forli")?.candidateRepair).toMatchObject({
			field: "locality",
			from: "FORLÃŒ",
			to: "FORLÌ",
		})

		expect(byID.get("case:it-mojibake-null-pc-citta-di-castello")?.triageBucket).toBe(
			RegisterTriageBucket.SingleTypoCandidate
		)

		expect(byID.get("case:it-mojibake-null-pc-citta-di-castello")?.triageReason).toBe("utf8_mojibake")

		expect(byID.get("case:it-mojibake-null-pc-citta-di-castello")?.candidateRepair).toMatchObject({
			field: "locality",
			from: "CITTÃ€ DI CASTELLO",
			to: "CITTÀ DI CASTELLO",
		})

		// A postcode conflict against a non-null register postcode mustn't emit `utf8_mojibake`.
		expect(byID.get("case:it-mojibake-conflicting-non-null-pc")?.triageReason).not.toBe("utf8_mojibake")

		expect(byID.get("case:it-mojibake-conflicting-non-null-pc")?.triageBucket).not.toBe(
			RegisterTriageBucket.SingleTypoCandidate
		)
	})

	it("never imports Mailwoman parser, geocoder, or ranker modules", async () => {
		const sourcePath = workspacePath(
			"mailwoman",
			"tools",
			"eval-harness",
			"correction",
			"adjudicate",
			"register",
			"triage.ts"
		)

		const sourceText = await readLocalTextFile(sourcePath)

		expect(sourceText).not.toMatch(/from\s+["']#geocode\//u)
		expect(sourceText).not.toMatch(/from\s+["']#parse\//u)
		expect(sourceText).not.toMatch(/from\s+["']#engine\//u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/neural/u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/resolver\/ranking/u)
	})
})
