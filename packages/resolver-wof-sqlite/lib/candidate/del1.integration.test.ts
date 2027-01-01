// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { copyFileTo } from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import { CANDIDATE_DEL1_TABLE } from "#candidate/del1/keys"
import { CANDIDATE_FTS_TABLE } from "#candidate/fts"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import type { CandidateDatabase } from "#candidate/schema"
import type { WOFDatabase } from "#schema"

function buildAdminFixture(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
		CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

		-- Countries and regions (indexed unconditionally in candidate_del1)
		INSERT INTO spr VALUES (1, 'France', 'country', 'FR', 46.2, 2.2, 41.3, -5.1, 51.1, 9.6, 1, 0);
		INSERT INTO spr VALUES (2, 'California', 'region', 'US', 36.7, -119.4, 32.5, -124.4, 42.0, -114.1, 1, 0);
		INSERT INTO spr VALUES (3, 'Nopopregion', 'region', 'FR', 45.0, 3.0, 44.5, 2.5, 45.5, 3.5, 1, 0);

		-- Prominent localities and boroughs (population >= 5,000)
		INSERT INTO spr VALUES (10, 'Lyon', 'locality', 'FR', 45.76, 4.84, 45.7, 4.77, 45.8, 4.9, 1, 0);
		INSERT INTO spr VALUES (11, 'Rome', 'locality', 'IT', 41.9, 12.5, 41.8, 12.4, 42.0, 12.6, 1, 0);
		INSERT INTO spr VALUES (12, 'Paris', 'locality', 'FR', 48.85, 2.35, 48.8, 2.25, 48.9, 2.45, 1, 0);
		INSERT INTO spr VALUES (13, 'Auckland', 'locality', 'NZ', -36.85, 174.76, -37.0, 174.6, -36.7, 174.9, 1, 0);
		INSERT INTO spr VALUES (14, 'Sacramento', 'locality', 'US', 38.58, -121.49, 38.4, -121.6, 38.7, -121.3, 1, 0);
		INSERT INTO spr VALUES (15, 'Bari', 'locality', 'IT', 41.12, 16.87, 41.05, 16.8, 41.18, 16.95, 1, 0);
		INSERT INTO spr VALUES (16, 'Albuquerque', 'locality', 'US', 35.08, -106.65, 35.0, -106.8, 35.2, -106.5, 1, 0);
		INSERT INTO spr VALUES (17, 'Chicago', 'locality', 'US', 41.88, -87.63, 41.6, -87.9, 42.0, -87.5, 1, 0);
		INSERT INTO spr VALUES (18, 'Manhattan', 'borough', 'US', 40.78, -73.97, 40.7, -74.02, 40.88, -73.91, 1, 0);

		-- #1585 guard pair: Exactville exists in JP; Exactvilla exists in US.
		-- Querying Exactville in US must not fuzzily match Exactvilla.
		INSERT INTO spr VALUES (20, 'Exactville', 'locality', 'JP', 35.68, 139.69, 35.6, 139.6, 35.7, 139.8, 1, 0);
		INSERT INTO spr VALUES (21, 'Exactvilla', 'locality', 'US', 40.0, -80.0, 39.9, -80.1, 40.1, -79.9, 1, 0);

		-- Small village below 5,000 population: absent from candidate_del1, recovered via candidate_fts fallback.
		INSERT INTO spr VALUES (30, 'Smallville', 'locality', 'US', 39.0, -95.0, 38.9, -95.1, 39.1, -94.9, 1, 0);
		INSERT INTO spr VALUES (31, 'Philadelphia', 'locality', 'US', 39.95, -75.16, 39.85, -75.28, 40.14, -74.95, 1, 0);

		-- Fuzzy-guard fixtures: a 3-char alias ('zxc') must not fuzzy-match a 7-char keyboard mash ('zxcvbnm'),
		-- an unpopulated hamlet ('Alpfahrt') must not fuzzy-match an unscoped non-place token ('Ausfahrt'),
		-- a 4-char alias ('Tota') must not fuzzy-match a 6-char English word ('totals'),
		-- and a 3-syllable Korean exonym ('소하그') must not fuzzy-match a multi-word Korean phrase ('소하고 싶습니다').
		INSERT INTO spr VALUES (32, 'Bangsund', 'locality', 'NO', 64.39, 11.39, 64.38, 11.38, 64.4, 11.4, 1, 0);
		INSERT INTO spr VALUES (33, 'Alpfahrt', 'locality', 'AT', 47.2, 11.4, 47.19, 11.39, 47.21, 11.41, 1, 0);
		INSERT INTO spr VALUES (34, 'Farmington', 'locality', 'US', 36.73, -108.21, 36.7, -108.25, 36.76, -108.16, 1, 0);
		INSERT INTO spr VALUES (35, 'Sohag', 'locality', 'EG', 26.56, 31.69, 26.52, 31.65, 26.6, 31.73, 1, 0);

		INSERT INTO place_search VALUES (16, 'Yuzivka');
		INSERT INTO place_search VALUES (32, 'zxc');
		INSERT INTO place_search VALUES (34, 'Tota');
		INSERT INTO place_search VALUES (35, '소하그');

		INSERT INTO place_population VALUES (1, 67871925);
		INSERT INTO place_population VALUES (2, 38965193);
		INSERT INTO place_population VALUES (3, 0);
		INSERT INTO place_population VALUES (10, 472317);
		INSERT INTO place_population VALUES (11, 2837332);
		INSERT INTO place_population VALUES (12, 2138551);
		INSERT INTO place_population VALUES (13, 1497977);
		INSERT INTO place_population VALUES (14, 526384);
		INSERT INTO place_population VALUES (15, 320000);
		INSERT INTO place_population VALUES (16, 560000);
		INSERT INTO place_population VALUES (17, 2700000);
		INSERT INTO place_population VALUES (18, 1585873);
		INSERT INTO place_population VALUES (20, 10000);
		INSERT INTO place_population VALUES (21, 50000);
		INSERT INTO place_population VALUES (30, 250);
		INSERT INTO place_population VALUES (31, 400);
		INSERT INTO place_population VALUES (32, 850);
		INSERT INTO place_population VALUES (33, 0);
		INSERT INTO place_population VALUES (34, 46237);
		INSERT INTO place_population VALUES (35, 209419);
	`)
}

function buildPostcodesFixture(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		INSERT INTO spr VALUES (421010001, '10001', 'postalcode', 'US', 40.75, -73.99, 40.74, -74.0, 40.76, -73.98, 1, 0);
	`)
}

describe("candidate_del1 prominent-place SymSpell 1-delete index", () => {
	let scratch: TemporaryDirectory
	let candidatePath: PathBuilder
	let del1OnlyPath: PathBuilder
	let legacyNoDel1Path: PathBuilder
	let builtCounts: { del1Keys: number; del1Rows: number }

	beforeAll(async () => {
		scratch = await temporaryDirectory("mailwoman-candidate-del1-")
		const adminPath = scratch.path("admin.db")
		const postcodesPath = scratch.path("postcodes.db")
		candidatePath = scratch.path("candidate.db")
		del1OnlyPath = scratch.path("candidate-del1-only.db")
		legacyNoDel1Path = scratch.path("candidate-legacy.db")

		buildAdminFixture(adminPath)
		buildPostcodesFixture(postcodesPath)

		const built = await buildCandidateTable({
			input: adminPath,
			output: candidatePath,
			postcodes: [postcodesPath],
		})

		builtCounts = { del1Keys: built.del1Keys, del1Rows: built.del1Rows }

		// Drop candidate_fts so 1-edit prominent lookups are served strictly by candidate_del1.
		await copyFileTo(candidatePath, del1OnlyPath)

		{
			using db = new DatabaseClient<CandidateDatabase>(del1OnlyPath)
			db.exec(`DROP TABLE ${CANDIDATE_FTS_TABLE}`)
		}

		// Copy without candidate_del1 to verify legacy candidate.db fallback to candidate_fts.
		await copyFileTo(candidatePath, legacyNoDel1Path)

		{
			using db = new DatabaseClient<CandidateDatabase>(legacyNoDel1Path)
			db.exec(`DROP TABLE ${CANDIDATE_DEL1_TABLE}`)
		}
	})

	afterAll(async () => {
		await scratch[Symbol.asyncDispose]()
	})

	test("indexes prominent primary places including zero-population regions, and excludes small villages and postcodes", () => {
		expect(builtCounts.del1Keys).toBeGreaterThan(0)
		expect(builtCounts.del1Rows).toBeGreaterThan(builtCounts.del1Keys)

		using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })

		const indexed = new Set(
			(db.prepare(`SELECT DISTINCT name_key FROM ${CANDIDATE_DEL1_TABLE}`).all() as { name_key: string }[]).map(
				(r) => r.name_key
			)
		)

		expect(indexed.has("lyon")).toBe(true)
		expect(indexed.has("rome")).toBe(true)
		expect(indexed.has("paris")).toBe(true)
		expect(indexed.has("auckland")).toBe(true)
		expect(indexed.has("sacramento")).toBe(true)
		expect(indexed.has("manhattan")).toBe(true)
		expect(indexed.has("france")).toBe(true)
		expect(indexed.has("california")).toBe(true)
		expect(indexed.has("nopopregion")).toBe(true)
		expect(indexed.has("smallville")).toBe(false)
		expect(indexed.has("10001")).toBe(false)
	})

	test("recovers 4-char transpositions (Loyn -> Lyon, Rmoe -> Rome) where trigram FTS shares 0 trigrams", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: del1OnlyPath })

		const lyon = await lk.findPlace({ text: "Loyn", placetype: "locality" })
		expect(lyon[0]?.name).toBe("Lyon")
		expect(lyon[0]?.country).toBe("FR")
		expect(lyon[0]?.exactMatch).toBe(false)

		const rome = await lk.findPlace({ text: "Rmoe", placetype: "locality" })
		expect(rome[0]?.name).toBe("Rome")
		expect(rome[0]?.country).toBe("IT")
		expect(rome[0]?.exactMatch).toBe(false)
	})

	test("recovers 5-char deletion, insertion, substitution, and transposition for Paris", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: del1OnlyPath })

		for (const typo of ["Pari", "Pariss", "Paxis", "Parsi"]) {
			const hits = await lk.findPlace({ text: typo, placetype: "locality" })
			expect(hits[0]?.name, typo).toBe("Paris")
			expect(hits[0]?.country, typo).toBe("FR")
			expect(hits[0]?.exactMatch, typo).toBe(false)
		}
	})

	test("recovers longer transposition (Aucklnad -> Auckland) and 1-char substitution for Sacramento", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: del1OnlyPath })

		const auckland = await lk.findPlace({ text: "Aucklnad", placetype: "locality" })
		expect(auckland[0]?.name).toBe("Auckland")
		expect(auckland[0]?.exactMatch).toBe(false)

		const sacramento = await lk.findPlace({ text: `Sacr${"emento"}`, placetype: "locality" })
		expect(sacramento[0]?.name).toBe("Sacramento")
		expect(sacramento[0]?.exactMatch).toBe(false)
	})

	test("preserves #1585 exact-existence guard and unscoped first-letter guard", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// Exactville exists in JP, so querying it in US skips candidate_del1 instead of matching Exactvilla.
		await expect(lk.findPlace({ text: "Exactville", placetype: "locality", country: "US" })).resolves.toHaveLength(0)

		// Unscoped first-letter substitution Xome -> Rome is blocked without country evidence.
		await expect(lk.findPlace({ text: "Xome", placetype: "locality" })).resolves.toHaveLength(0)

		// With country evidence, Xome -> Rome succeeds.
		const scopedRome = await lk.findPlace({ text: "Xome", placetype: "locality", country: "IT" })
		expect(scopedRome[0]?.name).toBe("Rome")
		expect(scopedRome[0]?.exactMatch).toBe(false)

		// Unscoped Pari keeps its first letter: matches Paris (FR), never Bari (IT).
		const unscopedPari = await lk.findPlace({ text: "Pari", placetype: "locality" })
		expect(unscopedPari.map((c) => c.name)).toEqual(["Paris"])

		// Postcodes never trigger candidate_del1.
		await expect(lk.findPlace({ text: "10002", placetype: "postalcode" })).resolves.toHaveLength(0)
	})

	test("falls through to candidate_fts for 2-edit long names and sub-threshold villages", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// Two-edit miss ("Albuqerqe" omits 'u' and 'u') misses candidate_del1 and resolves via candidate_fts.
		const abq = await lk.findPlace({ text: "Albuqerqe", placetype: "locality", country: "US" })
		expect(abq[0]?.name).toBe("Albuquerque")
		expect(abq[0]?.exactMatch).toBe(false)

		// Smallville has population 250 (< 5,000), so it is absent from candidate_del1 and resolves via candidate_fts.
		const village = await lk.findPlace({ text: "Smallvile", placetype: "locality", country: "US" })
		expect(village[0]?.name).toBe("Smallville")
		expect(village[0]?.exactMatch).toBe(false)
	})

	test("falls through cleanly to candidate_fts on a legacy candidate.db lacking candidate_del1", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: legacyNoDel1Path })

		const chicago = await lk.findPlace({ text: "Chicgo", placetype: "locality", country: "US" })
		expect(chicago[0]?.name).toBe("Chicago")
		expect(chicago[0]?.exactMatch).toBe(false)

		// Without candidate_del1, trigram FTS shares 0 trigrams on a 4-char transposition.
		await expect(lk.findPlace({ text: "Loyn", placetype: "locality", country: "FR" })).resolves.toHaveLength(0)
	})

	test("skips both candidate_del1 and candidate_fts when exactOnly is set while preserving exact and default fuzzy matches", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// exactOnly skips candidate_del1 (1-edit typo) and candidate_fts (2-edit / sub-threshold typo).
		await expect(lk.findPlace({ text: "Aucklnad", placetype: "locality", exactOnly: true })).resolves.toHaveLength(0)

		await expect(
			lk.findPlace({ text: "Smallvile", placetype: "locality", country: "US", exactOnly: true })
		).resolves.toHaveLength(0)

		// Exact lookups keep answering under exactOnly.
		const exact = await lk.findPlace({ text: "Auckland", placetype: "locality", exactOnly: true })
		expect(exact[0]?.name).toBe("Auckland")
		expect(exact[0]?.exactMatch).toBe(true)

		// Default lookups (without exactOnly) still recover sub-threshold typos through candidate_fts.
		const longTypo = await lk.findPlace({ text: "Philidelphia", placetype: "locality", country: "US" })
		expect(longTypo[0]?.name).toBe("Philadelphia")
		expect(longTypo[0]?.exactMatch).toBe(false)
	})

	test("blocks short-alias FTS fuzzy hijacks and unscoped unpopulated fuzzy hamlets", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// 3-char alias 'zxc' must not fuzzy-match 7-char 'zxcvbnm' (neither unscoped nor scoped).
		await expect(lk.findPlace({ text: "zxcvbnm", placetype: "locality" })).resolves.toHaveLength(0)
		await expect(lk.findPlace({ text: "zxcvbnm", placetype: "locality", country: "NO" })).resolves.toHaveLength(0)

		// Unscoped fuzzy lookup doesn't match an unpopulated hamlet ('Alpfahrt', pop 0) from 'Ausfahrt'.
		await expect(lk.findPlace({ text: "Ausfahrt", placetype: "locality" })).resolves.toHaveLength(0)

		// Exact lookup for an unpopulated hamlet still resolves when queried directly.
		const exactHamlet = await lk.findPlace({ text: "Alpfahrt", placetype: "locality" })
		expect(exactHamlet[0]?.name).toBe("Alpfahrt")
		expect(exactHamlet[0]?.exactMatch).toBe(true)

		// Unscoped fuzzy lookup still recovers prominent aliases (population >= 5,000) through candidate_fts.
		const prominentAlias = await lk.findPlace({ text: "Yuziv", placetype: "locality" })
		expect(prominentAlias[0]?.name).toBe("Albuquerque")
		expect(prominentAlias[0]?.exactMatch).toBe(false)

		// Jaro-Winkler prefix inflation must not match a 6-char word to a 4-char alias
		// (levenshtein 0.667 < 0.70) or a multi-word Korean phrase to a 3-syllable
		// exonym (levenshtein 0.353 < 0.70).
		await expect(lk.findPlace({ text: "totals", placetype: "locality" })).resolves.toHaveLength(0)
		await expect(lk.findPlace({ text: "소하고 싶습니다", placetype: "locality" })).resolves.toHaveLength(0)
	})
})
