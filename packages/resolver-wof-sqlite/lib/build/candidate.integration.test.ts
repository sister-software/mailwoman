// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	assignSyntheticPostcodeIDs,
	FR_BAN_LOCALITY_ID_BASE,
	GEONAMES_ID_BASE,
	GEONAMES_INTL_POSTAL_ID_BASE,
	isOverturePostalID,
	isSyntheticPostcodeID,
	LEGACY_GEONAMES_INTL_ID_BASE,
	NZ_LOCALITY_ID_BASE,
	OVERTURE_ID_BASE,
	OVERTURE_POSTAL_ID_BASE,
	WOF_ID_CEILING,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { allRows, getRow } from "@mailwoman/platform-node/utils/sqlite-rows"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest"

import { type BuildCandidateResult, buildCandidateTable } from "#build/candidate"
import { populateCountryNames } from "#candidate/country-display-names"
import type { PlaceAttrs } from "#candidate/place-attrs"
import type { CandidateDatabase } from "#candidate/schema"
import { ALIAS_SEPARATOR } from "#fts"
import { normalizeLocalityForKey } from "#labels/street"
import type { WOFDatabase } from "#schema"

let scratch: TemporaryDirectory

function buildFixtureAdmin(path: PathBuilderLike): void {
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

		-- ancestors (kept; region tier drives same-name disambiguation)
		INSERT INTO spr VALUES (100, 'United States', 'country', 'US', 39.0, -97.0, 24.5, -125.0, 49.4, -66.9, -1, 0);
		INSERT INTO spr VALUES (101, 'Illinois', 'region', 'US', 40.0, -89.0, 37.0, -91.5, 42.5, -87.0, -1, 0);

		-- localities (varying population → neg_rank order)
		INSERT INTO spr VALUES (200, 'Chicago', 'locality', 'US', 41.88, -87.63, 41.6, -87.9, 42.0, -87.5, -1, 0);
		INSERT INTO spr VALUES (201, 'Springfield', 'locality', 'US', 39.80, -89.65, 39.7, -89.8, 39.9, -89.5, -1, 0);
		-- diacritic locality — exercises shared-normalizer parity (Saint-Étienne → saint-etienne)
		INSERT INTO spr VALUES (202, 'Saint-Étienne', 'locality', 'FR', 45.43, 4.39, 45.40, 4.35, 45.47, 4.43, -1, 0);

		-- deprecated row — must be excluded by is_current!=0 AND is_deprecated=0
		INSERT INTO spr VALUES (500, 'Old Town', 'locality', 'US', 40.0, -89.0, 40.0, -89.0, 40.0, -89.0, 1, 1);

		INSERT INTO place_population VALUES (100, 331000000);
		INSERT INTO place_population VALUES (101, 12700000);
		INSERT INTO place_population VALUES (200, 2700000);
		INSERT INTO place_population VALUES (201, 114000);
		INSERT INTO place_population VALUES (202, 170000);

		-- alt-name bags (U+E000-separated); Chicago carries a colloquial alias
		INSERT INTO place_search VALUES (200, 'Chi-Town${ALIAS_SEPARATOR}Windy City');
		INSERT INTO place_search VALUES (202, 'St Etienne');

		-- region abbreviation
		INSERT INTO place_abbr VALUES (101, 'IL');

		-- region-tier ancestry (Chicago + Springfield ⊂ Illinois)
		INSERT INTO ancestors VALUES (200, 101, 'region');
		INSERT INTO ancestors VALUES (201, 101, 'region');
		INSERT INTO ancestors VALUES (202, 101, 'region');
		-- the region's own chain, which a scoped extract row inherits
		INSERT INTO ancestors VALUES (101, 100, 'country');
	`)
}

function buildFixturePostcodes(path: PathBuilderLike, withNames = true): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		-- real coords → kept
		INSERT INTO spr VALUES (421060601, '60601', 'postalcode', 'US', 41.885, -87.62, 41.88, -87.63, 41.89, -87.61, -1, 0);
		-- placeholder 0,0 coords → dropped by the latitude!=0 AND longitude!=0 filter (the White House 20500 case)
		INSERT INTO spr VALUES (421020500, '20500', 'postalcode', 'US', 0, 0, 0, 0, 0, 0, -1, 0);
		-- 11201 is the canonical delivery-city case: USPS calls it Brooklyn, WOF files it under locality New York
		INSERT INTO spr VALUES (421011201, '11201', 'postalcode', 'US', 40.694, -73.99, 40.68, -74.01, 40.70, -73.97, -1, 0);
	`)

	if (withNames) {
		db.exec(`
			CREATE TABLE names (
				id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
				country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
				privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
				lastmodified INTEGER NOT NULL DEFAULT 0
			);
			-- what geonamesNameFill() writes: official = 0, because a delivery city is what the postal
			-- system calls the place, not an official name OF it
			INSERT INTO names VALUES (421011201, 'Brooklyn', 'postalcode', 'US', '', '', 0, 0);
			-- the extract's own display form for the same id — must not become a second alias row
			INSERT INTO names VALUES (421011201, '11201', 'postalcode', 'US', '', '', 0, 0);
			-- an alias on a row the coord filter dropped: no primary was staged, so it has nothing to hang on
			INSERT INTO names VALUES (421020500, 'The White House', 'postalcode', 'US', '', '', 0, 0);
		`)
	}
}

function buildFixtureAdminWithVariantRegion(path: PathBuilderLike): void {
	buildFixtureAdmin(path)

	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		INSERT INTO spr VALUES (103, 'Indiana', 'region', 'US', 40.0, -86.0, 37.8, -88.1, 41.8, -84.8, -1, 0);
		INSERT INTO place_population VALUES (103, 6800000);
		INSERT INTO place_search VALUES (103, 'Illinois${ALIAS_SEPARATOR}Hoosier State');
		CREATE TABLE names (
			id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
			country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
			privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
			lastmodified INTEGER NOT NULL DEFAULT 0
		);
		INSERT INTO names VALUES (101, 'Illinois', 'region', 'US', 'eng', '', 1, 0);
		INSERT INTO names VALUES (103, 'Indiana', 'region', 'US', 'eng', '', 1, 0);
		INSERT INTO names VALUES (103, 'Illinois', 'region', 'US', 'eng', '', 0, 0);
	`)
}

/**
 * A `names` table for the admin fixture: Illinois's official name, Chicago's colloquial
 * `Windy City`, and Illinois's alias bag `Land of Lincoln`.
 */
function addFixtureNames(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE names (
			id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
			country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
			privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
			lastmodified INTEGER NOT NULL DEFAULT 0
		);
		INSERT INTO names VALUES (101, 'Illinois', 'region', 'US', 'eng', '', 1, 0);
		INSERT INTO names VALUES (200, 'Windy City', 'locality', 'US', 'eng', 'colloquial', 0, 0);
		INSERT INTO place_search VALUES (101, 'Land of Lincoln');
	`)
}

/**
 * The rows an Overture Divisions part adds to the admin fixture, each placed
 * where an unguarded cross-row pass would let it change a WOF row.
 */
function addFixtureOverturePart(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)
	const twin = OVERTURE_ID_BASE + 1
	const region = OVERTURE_ID_BASE + 2
	const namesake = OVERTURE_ID_BASE + 3
	const child = OVERTURE_ID_BASE + 4

	db.exec(`
		-- Chicago's twin: the Overture step matched it to WOF 200 and kept its own row.
		INSERT INTO spr VALUES (${twin}, 'Chicago', 'locality', 'US', 41.881, -87.631, 41.6, -87.9, 42.0, -87.5, -1, 0);
		INSERT INTO place_population VALUES (${twin}, 2800000);
		INSERT INTO place_search VALUES (${twin}, 'Chicagoland');
		INSERT INTO ancestors VALUES (${twin}, 101, 'region');
		CREATE TABLE overture_wof_match (overture_id INTEGER PRIMARY KEY, wof_id INTEGER NOT NULL, match_by TEXT NOT NULL);
		INSERT INTO overture_wof_match VALUES (${twin}, 200, 'wikidata');

		-- A region whose official name is Illinois's alias.
		INSERT INTO spr VALUES (${region}, 'Land of Lincoln', 'region', 'US', 40.0, -89.0, 37.0, -91.5, 42.5, -87.0, -1, 0);
		INSERT INTO names VALUES (${region}, 'Land of Lincoln', 'region', 'US', 'eng', '', 1, 0);

		-- A populated place spelled like Chicago's nickname.
		INSERT INTO spr VALUES (${namesake}, 'Windy City', 'locality', 'US', 41.0, -88.0, 41.0, -88.0, 41.0, -88.0, -1, 0);
		INSERT INTO place_population VALUES (${namesake}, 1000);

		-- A division whose parent is the WOF region.
		INSERT INTO spr VALUES (${child}, 'Oak Park', 'locality', 'US', 41.885, -87.78, 41.86, -87.81, 41.91, -87.76, -1, 0);
		INSERT INTO ancestors VALUES (${child}, 101, 'region');
	`)
}

/**
 * An importance source for the fixture, holding the Overture twin's score when `withOverture` is set.
 */
function buildFixtureOvertureImportance(path: PathBuilderLike, withOverture: boolean): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL, is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE place_importance (id INTEGER PRIMARY KEY, importance REAL NOT NULL);
	`)

	if (withOverture) {
		db.exec(`
			INSERT INTO spr VALUES (${OVERTURE_ID_BASE + 1}, 'Chicago', 'locality', 'US', 41.881, -87.631, -1, 0);
			INSERT INTO place_importance VALUES (${OVERTURE_ID_BASE + 1}, 0.9);
		`)
	}
}

function buildFixtureLocalities(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		INSERT INTO spr VALUES (9900000000001, '林口區', 'locality', 'US', 41.7, -87.7, 41.65, -87.75, 41.75, -87.65, 1, 0);
		INSERT INTO spr VALUES (9900000000002, 'Stanmore Bay', 'locality', 'US', 41.9, -87.9, 41.9, -87.9, 41.9, -87.9, 1, 0);
		CREATE TABLE names (
			id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
			country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
			privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
			lastmodified INTEGER NOT NULL DEFAULT 0
		);
		INSERT INTO names VALUES (9900000000001, '林口區', 'locality', 'US', '', '', 0, 0);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
		INSERT INTO ancestors VALUES (9900000000001, 101, 'region');
		INSERT INTO ancestors VALUES (9900000000001, 100, 'country');
	`)
}

interface CandRow {
	name_key: string
	name: string
	country: string
	placetype: string
	latitude: number
	longitude: number
	min_lat: number
	is_primary: number
	population: number
}

function probe(db: DatabaseClient<WOFDatabase>, key: string): CandRow[] {
	return allRows<CandRow>(
		db.prepare(
			`SELECT c.name_key, c.name, cc.code AS country, pc.placetype AS placetype,
				c.latitude, c.longitude, c.min_lat, c.is_primary, c.population
			 FROM candidate c
			 JOIN country_codes cc ON cc.id = c.country_id
			 JOIN placetype_codes pc ON pc.id = c.placetype_id
			 WHERE c.name_key = ? ORDER BY c.neg_rank ASC`
		),
		key
	)
}

beforeEach(async () => {
	scratch = await temporaryDirectory("mailwoman-candidate-")
})

afterEach(async () => {
	await scratch[Symbol.asyncDispose]()
})

let adminOnlyScratch: TemporaryDirectory | null = null
let adminOnlyBuild: Promise<{ output: PathBuilder; result: BuildCandidateResult }> | null = null

/**
 * The candidate table built from the unmodified admin fixture with no other source.
 *
 * Several tests assert on this same build: each opens the output read-only and reads
 * the result's counts, so one build in its own directory serves all of them.
 * A test that changes the fixture or adds a source builds its own table in the per-test directory.
 */
function adminOnlyCandidate(): Promise<{ output: PathBuilder; result: BuildCandidateResult }> {
	adminOnlyBuild ??= (async () => {
		adminOnlyScratch = await temporaryDirectory("mailwoman-candidate-admin-only-")
		const input = adminOnlyScratch.path("admin.db")
		const output = adminOnlyScratch.path("candidate.db")
		buildFixtureAdmin(input)

		return { output, result: await buildCandidateTable({ input, output }) }
	})()

	return adminOnlyBuild
}

afterAll(async () => {
	await adminOnlyScratch?.[Symbol.asyncDispose]()
})

describe("buildCandidateTable", () => {
	test("builds a denormalized single-probe row for each primary, keyed by the shared normalizer", async () => {
		const { output, result } = await adminOnlyCandidate()

		expect(result.primaries).toBe(5)
		expect(result.places).toBe(5)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const [chi] = probe(db, normalizeLocalityForKey("Chicago"))
		expect(chi).toBeDefined()

		expect(chi!.name).toBe("Chicago")
		expect(chi!.country).toBe("US")
		expect(chi!.placetype).toBe("locality")
		expect(chi!.latitude).toBeCloseTo(41.88, 2)
		expect(chi!.min_lat).toBeCloseTo(41.6, 2)
		expect(chi!.is_primary).toBe(1)

		expect(probe(db, normalizeLocalityForKey("Old Town"))).toHaveLength(0)
	})

	test("Falls back to the codex population for a COUNTRY row WOF carries none for", async () => {
		const input = scratch.path("admin.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)

		using src = new DatabaseClient<WOFDatabase>(input)
		src.exec(`INSERT INTO spr VALUES (300, 'Georgia', 'country', 'GE', 42.0, 43.5, 41.0, 40.0, 43.6, 46.7, -1, 0)`)

		await buildCandidateTable({ input, output })

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const rows = probe(db, normalizeLocalityForKey("Georgia"))
		const country = rows.find((r) => r.placetype === "country")

		expect(country?.population).toBe(3_704_500)

		const [springfield] = probe(db, normalizeLocalityForKey("Springfield"))
		expect(springfield?.population).toBe(114_000)
	})

	test("Stamps name roles: the gloss anomaly core, prominence-rescued fame, and the abbr provenance signal", async () => {
		const input = scratch.path("admin.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)

		using src = new DatabaseClient<WOFDatabase>(input)

		src.exec(`
			-- The gloss shape: a common-noun-named locality, NO population, NO importance, key volume over threshold.
			INSERT INTO spr VALUES (300, 'Poisson', 'locality', 'FR', 46.0, 4.0, 45.9, 3.9, 46.1, 4.1, -1, 0);
			INSERT INTO place_search VALUES (300, 'Fish${ALIAS_SEPARATOR}Fisch${ALIAS_SEPARATOR}Pesce${ALIAS_SEPARATOR}Vis');
			-- The rescue: same key volume, but MEASURED prominence (population) — a famous place's exonym set.
			INSERT INTO spr VALUES (301, 'Grandville', 'locality', 'FR', 47.0, 5.0, 46.9, 4.9, 47.1, 5.1, -1, 0);
			INSERT INTO place_population VALUES (301, 2100000);
			INSERT INTO place_search VALUES (301, 'Bigtown${ALIAS_SEPARATOR}Grossstadt${ALIAS_SEPARATOR}Grancitta${ALIAS_SEPARATOR}Grootstad');
			INSERT INTO place_search VALUES (201, 'SPR');
			-- The abbr provenance signal: a variant name in the country's official language.
			CREATE TABLE names (
				id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
				country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
				privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
				lastmodified INTEGER NOT NULL DEFAULT 0
			);
			-- Chicago's variant in English (US official) — the stampable signal…
			INSERT INTO names VALUES (200, 'Chi-Town', 'locality', 'US', 'eng', 'variant', 0, 0);
			-- …a variant in a NON-official language stays unstamped…
			INSERT INTO names VALUES (200, 'Windy City', 'locality', 'US', 'jpn', 'variant', 0, 0);
			-- …and a preferred name never stamps, whatever its language…
			INSERT INTO names VALUES (202, 'St Etienne', 'locality', 'FR', 'fra', 'preferred', 0, 0);
			-- …while WOF's abbreviation KIND (language='abbr', empty privateuse — the Toledo 'TO' shape)
			-- qualifies by kind alone. Staged via the alias bag below.
			INSERT INTO names VALUES (201, 'SPR', 'locality', 'US', 'abbr', '', 0, 0);
		`)

		await buildCandidateTable({ input, output, glossKeyThreshold: 5 })

		const db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const role = (key: string): Array<{ name: string; role: string | null; primary: number }> =>
			allRows<{ name: string; role: string | null; primary: number }>(
				db.prepare(`SELECT name, name_role AS role, is_primary AS "primary" FROM candidate WHERE name_key = ?`),
				key
			)

		try {
			expect(role("fish")[0]).toMatchObject({ role: "gloss" })
			expect(role("vis")[0]).toMatchObject({ role: "gloss" })
			expect(role("poisson")[0]).toMatchObject({ role: null, primary: 1 })

			expect(role("bigtown")[0]).toMatchObject({ role: null })

			expect(role(normalizeLocalityForKey("Chi-Town"))[0]).toMatchObject({ role: "abbr", primary: 0 })
			expect(role(normalizeLocalityForKey("Windy City"))[0]).toMatchObject({ role: null })
			expect(role(normalizeLocalityForKey("St Etienne"))[0]).toMatchObject({ role: null })

			expect(role("spr")[0]).toMatchObject({ role: "abbr", primary: 0 })
		} finally {
			await db.destroy()
		}
	})

	test("keys diacritic names by their folded form — build/query parity by construction", async () => {
		const { output } = await adminOnlyCandidate()

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const key = normalizeLocalityForKey("Saint-Étienne")
		expect(key).toBe("saint-etienne")
		const [hit] = probe(db, key)
		expect(hit?.name).toBe("Saint-Étienne")
		expect(hit?.country).toBe("FR")
	})

	test("explodes alt-name bags into resolvable alias rows pointing at the primary", async () => {
		const { output, result } = await adminOnlyCandidate()

		expect(result.aliases).toBe(3)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const [windy] = probe(db, normalizeLocalityForKey("Windy City"))
		expect(windy?.name).toBe("Chicago")
		expect(windy?.is_primary).toBe(0)
		expect(windy?.latitude).toBeCloseTo(41.88, 2)
	})

	test("carries region abbreviations from place_abbr", async () => {
		const { output, result } = await adminOnlyCandidate()
		expect(result.abbrevs).toBe(1)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const [il] = probe(db, normalizeLocalityForKey("IL"))
		expect(il?.name).toBe("Illinois")
		expect(il?.placetype).toBe("region")
	})

	test("Adds postcode extracts' rows, dropping placeholder 0,0-coord rows", async () => {
		const input = scratch.path("admin.db")
		const pc = scratch.path("postcodes.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)
		buildFixturePostcodes(pc)

		const result = await buildCandidateTable({ input, output, postcodes: [pc] })

		expect(result.postcodes).toBe(2)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const [zip] = probe(db, normalizeLocalityForKey("60601"))
		expect(zip?.placetype).toBe("postalcode")
		expect(zip?.latitude).toBeCloseTo(41.885, 3)
		expect(probe(db, normalizeLocalityForKey("20500"))).toHaveLength(0)
	})

	test("leaves out a deprecated postcode that holds a point and keeps one that only ceased", async () => {
		const input = scratch.path("admin-lifecycle.db")
		const pc = scratch.path("postcodes-lifecycle.db")
		const output = scratch.path("candidate-lifecycle.db")
		buildFixtureAdmin(input)
		buildFixturePostcodes(pc)

		{
			using extract = new DatabaseClient<WOFDatabase>(pc)

			extract.exec(`
				INSERT INTO spr VALUES (421075008, '75008', 'postalcode', 'US', 32.988, -96.9, 32.98, -96.91, 32.99, -96.89, 0, 1);
				INSERT INTO spr VALUES (421060699, '60699', 'postalcode', 'US', 41.88, -87.63, 41.87, -87.64, 41.89, -87.62, 0, 0);
			`)
		}

		await buildCandidateTable({ input, output, postcodes: [pc] })

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		expect(probe(db, normalizeLocalityForKey("75008"))).toHaveLength(0)
		expect(probe(db, normalizeLocalityForKey("60699"))).toHaveLength(1)
	})

	// The Collective Database reading of an ODbL postcode database in the candidate
	// (issue #2618) rests on this invariant.
	// The build appends that database's own rows and reads or changes no other row.
	test("a postcode extract adds only its own rows and leaves every other row and sidecar unchanged", async () => {
		const { output: baselinePath } = await adminOnlyCandidate()
		const input = scratch.path("admin.db")
		const pc = scratch.path("postcodes.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)
		buildFixturePostcodes(pc)

		await buildCandidateTable({ input, output, postcodes: [pc] })

		using baseline = new DatabaseClient<WOFDatabase>(baselinePath, { readOnly: true })
		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const extractIDs = [421_060_601, 421_011_201]
		const inExtract = `spr_id IN (${extractIDs.join(", ")})`

		const otherRows = (handle: DatabaseClient<WOFDatabase>) =>
			allRows<Record<string, unknown>>(
				handle.prepare(
					`SELECT c.*, cc.code, pt.placetype FROM candidate c
					 JOIN country_codes cc ON cc.id = c.country_id JOIN placetype_codes pt ON pt.id = c.placetype_id
					 WHERE NOT c.${inExtract} ORDER BY c.spr_id, c.name_key`
				)
			).map(({ country_id: _country, placetype_id: _placetype, ...row }) => row)

		expect(otherRows(db)).toEqual(otherRows(baseline))

		for (const table of ["candidate_ancestor", "candidate_interval"]) {
			const all = `SELECT * FROM ${table} ORDER BY 1, 2`
			expect(allRows(db.prepare(all))).toEqual(allRows(baseline.prepare(all)))
		}

		const added = allRows<{
			spr_id: number
			region_id: number
			neg_rank: number
			population: number
			importance: number | null
			name_role: string | null
		}>(
			db.prepare(
				`SELECT spr_id, region_id, neg_rank, population, importance, name_role FROM candidate WHERE ${inExtract}`
			)
		)

		expect(new Set(added.map((row) => row.spr_id))).toEqual(new Set(extractIDs))

		for (const row of added) {
			expect(row).toMatchObject({ region_id: 0, neg_rank: 0, population: 0, importance: null, name_role: null })
		}
	})

	// The Collective Database reading of the Overture Divisions part rests on this invariant:
	// every cross-row pass reads an Overture row only to change another Overture row.
	test("an Overture part leaves every other row, closure row and interval label as a build without it", async () => {
		const baselineAdmin = scratch.path("baseline-admin.db")
		const baselineImportance = scratch.path("baseline-importance.db")
		const baselinePath = scratch.path("baseline.db")
		const input = scratch.path("admin.db")
		const importance = scratch.path("importance.db")
		const output = scratch.path("candidate.db")

		for (const path of [baselineAdmin, input]) {
			buildFixtureAdmin(path)
			addFixtureNames(path)
		}

		addFixtureOverturePart(input)
		buildFixtureOvertureImportance(baselineImportance, false)
		buildFixtureOvertureImportance(importance, true)

		const baselineBuild = await buildCandidateTable({
			input: baselineAdmin,
			output: baselinePath,
			importance: baselineImportance,
		})

		const result = await buildCandidateTable({ input, output, importance })

		expect(baselineBuild.overtureMatches).toBeNull()
		expect(result.overtureMatches).toBe(1)

		using baseline = new DatabaseClient<WOFDatabase>(baselinePath, { readOnly: true })
		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const outsidePart = `NOT (spr_id >= ${OVERTURE_ID_BASE} AND spr_id < ${GEONAMES_ID_BASE})`

		const otherRows = (handle: DatabaseClient<WOFDatabase>) =>
			allRows<Record<string, unknown>>(
				handle.prepare(
					`SELECT c.*, cc.code, pt.placetype FROM candidate c
					 JOIN country_codes cc ON cc.id = c.country_id JOIN placetype_codes pt ON pt.id = c.placetype_id
					 WHERE NOT (c.spr_id >= ${OVERTURE_ID_BASE} AND c.spr_id < ${GEONAMES_ID_BASE}) ORDER BY c.spr_id, c.name_key`
				)
			).map(({ country_id: _country, placetype_id: _placetype, ...row }) => row)

		expect(otherRows(db)).toEqual(otherRows(baseline))

		// Each guarded pass would have changed a WOF row.
		// A populated division whose primary name is Windy City would refuse Chicago's `windy city` alias.
		// A division region's official name would refuse Illinois's `land of lincoln`.
		// Chicago would read the score of the division beside it.
		// A division under Illinois would widen Illinois's interval.
		const holders = (name: string) =>
			allRows<{ spr_id: number }>(
				db.prepare("SELECT spr_id FROM candidate WHERE name_key = ?"),
				normalizeLocalityForKey(name)
			).map((row) => row.spr_id)

		expect(holders("Windy City")).toContain(200)
		expect(holders("Land of Lincoln")).toContain(101)

		const chicago = getRow<{ importance: number | null }>(
			db.prepare("SELECT importance FROM candidate WHERE spr_id = 200 AND is_primary = 1")
		)

		expect(chicago?.importance).toBeNull()

		for (const table of ["candidate_ancestor", "candidate_interval"]) {
			const rows = `SELECT * FROM ${table} WHERE ${outsidePart} ORDER BY 1, 2`
			expect(allRows(db.prepare(rows))).toEqual(allRows(baseline.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`)))
		}

		// The twin answers only on the name WOF's Chicago lacks, and the pair travels in the artifact.
		const twinKeys = allRows<{ name_key: string }>(
			db.prepare("SELECT name_key FROM candidate WHERE spr_id = ? ORDER BY name_key"),
			OVERTURE_ID_BASE + 1
		).map((row) => row.name_key)

		expect(twinKeys).toEqual([normalizeLocalityForKey("Chicagoland")])
		expect(result.overtureTwinRowsDropped).toBe(1)

		expect(allRows(db.prepare("SELECT overture_id, wof_id, match_by FROM overture_wof_match"))).toEqual([
			{ overture_id: OVERTURE_ID_BASE + 1, wof_id: 200, match_by: "wikidata" },
		])

		// A division under a WOF record is contained through its closure rows rather than an interval label.
		expect(
			allRows(db.prepare("SELECT parent_spr_id FROM candidate_ancestor WHERE spr_id = ?"), OVERTURE_ID_BASE + 4)
		).toEqual([{ parent_spr_id: 101 }])

		expect(getRow(db.prepare("SELECT 1 FROM candidate_interval WHERE spr_id = ?"), OVERTURE_ID_BASE + 4)).toBeNull()
	})

	test("a region's alias that is another same-country region's official name is refused, not staged", async () => {
		const input = scratch.path("admin.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdminWithVariantRegion(input)

		const result = await buildCandidateTable({ input, output })

		expect(result.regionOfficialRefused).toBe(1)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const rows = probe(db, normalizeLocalityForKey("Illinois")).filter((r) => r.placetype === "region")

		expect(rows.map((r) => r.name)).toEqual(["Illinois"])

		expect(probe(db, normalizeLocalityForKey("Hoosier State")).map((r) => r.name)).toEqual(["Indiana"])
	})

	test("without a names table the alias pass has no official evidence and refuses nothing", async () => {
		const { result } = await adminOnlyCandidate()

		expect(result.regionOfficialRefused).toBe(0)
		expect(result.nicknameRefused).toBe(0)
	})

	test("a colloquial or unclassified name is refused where a populated place holds its key by a real name", async () => {
		const input = scratch.path("admin.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)

		const names: Array<[id: number, name: string, language: string, privateuse: string]> = [
			// Toronto's colloquial T.O. folds to Tó's own name.
			// The Big Smoke spells no other place.
			[101_735_835, "T.O.", "eng", "colloquial"],
			[101_735_835, "The Big Smoke", "eng", "colloquial"],
			// Motor City, California has no population, so Detroit keeps its nickname.
			[101_718_083, "Motor City", "eng", "colloquial"],
			// Two places sharing a nickname both keep it.
			[200, "The Windy City", "eng", "colloquial"],
			[101_915_529, "The Windy City", "eng", "colloquial"],
			// Germany's ISO code spells Delaware's abbreviation.
			[85_633_111, "DE", "eng", "unknown"],
			// A key the place also holds by a variant stays: the variant row is a real name.
			[101_718_095, "Philly", "eng", "colloquial"],
			[101_718_095, "Philly", "eng", "variant"],
		]

		{
			using src = new DatabaseClient<WOFDatabase>(input)

			src.exec(`
				INSERT INTO spr VALUES (101735835, 'Toronto', 'locality', 'CA', 43.65, -79.38, 43.58, -79.64, 43.86, -79.12, -1, 0);
				INSERT INTO spr VALUES (1511683519, 'Tó', 'localadmin', 'PT', 41.33, -6.64, 41.30, -6.70, 41.36, -6.60, -1, 0);
				INSERT INTO spr VALUES (101718083, 'Detroit', 'locality', 'US', 42.33, -83.05, 42.25, -83.29, 42.45, -82.91, -1, 0);
				INSERT INTO spr VALUES (1209122291, 'Motor City', 'locality', 'US', 38.73, -120.74, 38.73, -120.74, 38.73, -120.74, -1, 0);
				INSERT INTO spr VALUES (101915529, 'Wellington', 'locality', 'AU', -32.56, 148.94, -32.6, 148.9, -32.5, 149.0, -1, 0);
				INSERT INTO spr VALUES (85633111, 'Germany', 'country', 'DE', 51.1, 10.4, 47.3, 5.9, 55.1, 15.0, -1, 0);
				INSERT INTO spr VALUES (85688671, 'Delaware', 'region', 'US', 39.0, -75.5, 38.45, -75.79, 39.84, -75.05, -1, 0);
				INSERT INTO spr VALUES (101718095, 'Philadelphia', 'locality', 'US', 39.95, -75.16, 39.87, -75.28, 40.14, -74.96, -1, 0);
				INSERT INTO spr VALUES (1360000001, 'Philly', 'locality', 'US', 37.0, -90.0, 37.0, -90.0, 37.0, -90.0, -1, 0);
				INSERT INTO place_population VALUES (101735835, 2600000);
				INSERT INTO place_population VALUES (1511683519, 154);
				INSERT INTO place_population VALUES (101718083, 633218);
				INSERT INTO place_population VALUES (101915529, 4581);
				INSERT INTO place_population VALUES (85633111, 83237124);
				INSERT INTO place_population VALUES (85688671, 1031890);
				INSERT INTO place_population VALUES (101718095, 1550542);
				INSERT INTO place_population VALUES (1360000001, 50);
				INSERT INTO place_abbr VALUES (85688671, 'DE');
				CREATE TABLE names (
					id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
					country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
					privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
					lastmodified INTEGER NOT NULL DEFAULT 0
				);
			`)

			const insertName = src.prepare("INSERT INTO names (id, name, language, privateuse) VALUES (?, ?, ?, ?)")

			for (const row of names) {
				insertName.run(...row)
			}

			// The admin build writes each place's names into its alias bag.
			const insertBag = src.prepare("INSERT OR REPLACE INTO place_search VALUES (?, ?)")

			for (const placeID of new Set(names.map(([id]) => id))) {
				insertBag.run(
					placeID,
					[...new Set(names.filter((n) => n[0] === placeID).map((n) => n[1]))].join(ALIAS_SEPARATOR)
				)
			}
		}

		const result = await buildCandidateTable({ input, output })

		expect(result.nicknameRefused).toBe(2)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })
		const answers = (name: string) => probe(db, normalizeLocalityForKey(name)).map((r) => r.name)

		expect(answers("T.O.")).toEqual(["Tó"])
		expect(answers("DE")).toEqual(["Delaware"])
		expect(answers("The Big Smoke")).toEqual(["Toronto"])
		expect(answers("Motor City")).toEqual(["Detroit", "Motor City"])
		expect(answers("The Windy City")).toEqual(["Chicago", "Wellington"])
		expect(answers("Philly")).toEqual(["Philadelphia", "Philly"])
	})

	test("a locality extract that names its region adds its rows with that region's scope and a closure row", async () => {
		const input = scratch.path("admin.db")
		const localities = scratch.path("localities.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)
		buildFixtureLocalities(localities)

		const { result: baseline } = await adminOnlyCandidate()
		const result = await buildCandidateTable({ input, output, localities: [localities] })

		expect(result.ancestorRows).toBe(baseline.ancestorRows + 2)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const scoped = getRow<{ region_id: number }>(
			db.prepare("SELECT region_id FROM candidate WHERE spr_id = 9900000000001 AND is_primary = 1")
		)

		expect(scoped?.region_id).toBe(101)

		const unscoped = getRow<{ region_id: number }>(
			db.prepare("SELECT region_id FROM candidate WHERE spr_id = 9900000000002 AND is_primary = 1")
		)

		expect(unscoped?.region_id).toBe(0)

		const closure = allRows<{ depth: number; parent_spr_id: number; parent_name: string }>(
			db.prepare("SELECT depth, parent_spr_id, parent_name FROM candidate_ancestor WHERE spr_id = 9900000000001")
		)

		expect(closure).toEqual([
			{ depth: 1, parent_spr_id: 101, parent_name: "Illinois" },
			{ depth: 2, parent_spr_id: 100, parent_name: "United States" },
		])
	})

	test("Adds postcode delivery-city aliases to the exact tier", async () => {
		const input = scratch.path("admin.db")
		const pc = scratch.path("postcodes.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)
		buildFixturePostcodes(pc)

		const result = await buildCandidateTable({ input, output, postcodes: [pc] })

		expect(result.postcodeAliases).toBe(1)

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const [brooklyn] = probe(db, normalizeLocalityForKey("Brooklyn"))
		expect(brooklyn).toBeDefined()
		expect(brooklyn!.placetype).toBe("postalcode")

		expect(brooklyn!.name).toBe("11201")
		expect(brooklyn!.country).toBe("US")
		expect(brooklyn!.latitude).toBeCloseTo(40.694, 3)
		expect(brooklyn!.min_lat).toBeCloseTo(40.68, 2)

		expect(brooklyn!.is_primary).toBe(0)

		const [zip] = probe(db, normalizeLocalityForKey("11201"))
		expect(zip?.is_primary).toBe(1)
		expect(zip?.name).toBe("11201")

		expect(probe(db, normalizeLocalityForKey("The White House"))).toHaveLength(0)
	})

	test("an extract with no `names` table reports the absence instead of a silent zero", async () => {
		const input = scratch.path("admin.db")
		const pc = scratch.path("postcodes.db")
		const output = scratch.path("candidate.db")
		buildFixtureAdmin(input)
		buildFixturePostcodes(pc, false)

		const phases: string[] = []

		const result = await buildCandidateTable({
			input,
			output,
			postcodes: [pc],
			onProgress: (phase, message) => phases.push(`${phase}: ${message}`),
		})

		expect(result.postcodes).toBe(2)
		expect(result.postcodeAliases).toBe(0)

		expect(phases.some((p) => p.startsWith("postcode-aliases:") && p.includes("no `names` table"))).toBe(true)
	})

	test("materializes the output at page_size 8192 (the httpvfs chunk alignment)", async () => {
		const { output } = await adminOnlyCandidate()

		using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		const { page_size } = db.prepare("PRAGMA page_size").get() as { page_size: number }
		expect(page_size).toBe(8192)

		const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name='candidate'").get() as { sql: string }).sql
		expect(sql).toMatch(/WITHOUT ROWID/i)
	})

	describe("The importance column", () => {
		function buildFixtureImportance(path: PathBuilderLike): void {
			using db = new DatabaseClient<WOFDatabase>(path)

			db.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
					latitude REAL, longitude REAL, is_current INTEGER, is_deprecated INTEGER
				);
				CREATE TABLE place_importance (id INTEGER PRIMARY KEY, importance REAL NOT NULL);

				INSERT INTO spr VALUES (7000000000200, 'Chicago', 'locality', 'US', 41.88, -87.63, -1, 0);
				INSERT INTO spr VALUES (7000000000202, 'Saint-Étienne', 'locality', 'FR', 45.43, 4.39, -1, 0);
				-- Same name + country + placetype as the admin fixture's Springfield, but 1,500 km away:
				-- a DIFFERENT town, so the check must refuse it rather than lend it the score.
				INSERT INTO spr VALUES (7000000000201, 'Springfield', 'locality', 'US', 42.10, -72.59, -1, 0);
				-- A postcode-shaped row: reading the extract must not pick it up either way.
				INSERT INTO spr VALUES (7000000060601, '60601', 'postalcode', 'US', 41.885, -87.62, -1, 0);

				INSERT INTO place_importance VALUES (7000000000200, 0.8125);
				INSERT INTO place_importance VALUES (7000000000202, 0.4400);
				INSERT INTO place_importance VALUES (7000000000201, 0.6126);
				INSERT INTO place_importance VALUES (7000000060601, 0.1000);
			`)
		}

		function importanceOf(db: DatabaseClient<WOFDatabase>, key: string): Array<number | null> {
			return allRows<{ importance: number | null }>(
				db.prepare("SELECT importance FROM candidate WHERE name_key = ? ORDER BY neg_rank ASC"),
				key
			).map((r) => r.importance)
		}

		test("joins the score onto the place, and onto its ALIAS rows too", async () => {
			const input = scratch.path("admin.db")
			const importance = scratch.path("importance.db")
			const output = scratch.path("candidate.db")
			buildFixtureAdmin(input)
			buildFixtureImportance(importance)

			const result = await buildCandidateTable({ input, output, importance })
			expect(result.importanceScored).toBe(2)
			expect(result.importanceFiltered).toBe(1)

			using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

			expect(importanceOf(db, normalizeLocalityForKey("Chicago"))).toEqual([0.8125])

			expect(importanceOf(db, normalizeLocalityForKey("Chi-Town"))).toEqual([0.8125])
			expect(importanceOf(db, normalizeLocalityForKey("Windy City"))).toEqual([0.8125])

			expect(importanceOf(db, normalizeLocalityForKey("Saint-Étienne"))).toEqual([0.44])
			expect(importanceOf(db, normalizeLocalityForKey("St Etienne"))).toEqual([0.44])
		})

		test("an unmatched place is NULL — unmeasured, never 0", async () => {
			const input = scratch.path("admin.db")
			const importance = scratch.path("importance.db")
			const output = scratch.path("candidate.db")
			buildFixtureAdmin(input)
			buildFixtureImportance(importance)
			await buildCandidateTable({ input, output, importance })

			using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

			expect(importanceOf(db, normalizeLocalityForKey("Springfield"))).toEqual([null])

			expect(importanceOf(db, normalizeLocalityForKey("Illinois"))).toEqual([null])
			expect(importanceOf(db, normalizeLocalityForKey("IL"))).toEqual([null])
		})

		test("postcode rows are NULL even when the source carries a same-named row", async () => {
			const input = scratch.path("admin.db")
			const pc = scratch.path("postcodes.db")
			const importance = scratch.path("importance.db")
			const output = scratch.path("candidate.db")
			buildFixtureAdmin(input)
			buildFixturePostcodes(pc)
			buildFixtureImportance(importance)
			await buildCandidateTable({ input, output, postcodes: [pc], importance })

			using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

			expect(importanceOf(db, "60601")).toEqual([null])

			expect(importanceOf(db, normalizeLocalityForKey("Brooklyn"))).toEqual([null])
		})

		test("without a score source the column exists and is empty — and the result says so", async () => {
			const { output, result } = await adminOnlyCandidate()

			expect(result.importanceScored).toBeNull()
			expect(result.importanceFiltered).toBeNull()

			using db = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

			const { n } = db.prepare("SELECT COUNT(*) AS n FROM candidate WHERE importance IS NOT NULL").get() as {
				n: number
			}

			expect(n).toBe(0)
		})
	})
})

describe("StageCountryDisplayNames ( thread 1)", () => {
	const GEORGIA_SID = 9_000_000_249_733
	const GE_CID = 7

	function attrsFor(overrides: Partial<PlaceAttrs> = {}): PlaceAttrs {
		return {
			cid: GE_CID,
			rid: 0,
			ptid: 1,
			name: "Georgia",
			lat: 42,
			lon: 43.5,
			mnLat: 41,
			mnLon: 40,
			mxLat: 43.6,
			mxLon: 46.7,
			pop: 3_700_000,
			neg: -Math.log10(3_700_001),
			pkey: "georgia",
			imp: null,
			...overrides,
		} as PlaceAttrs
	}

	function run(attrs: Map<number, PlaceAttrs>) {
		const staged: Array<{ key: string; sid: number; isPrimary: number; name: string }> = []

		const count = populateCountryNames({
			attrs,
			iso2ByID: new Map([[GE_CID, "GE"]]),
			countryPtID: 1,
			stageRow: (key, a, sid, isPrimary) => staged.push({ key, sid, isPrimary, name: a.name }),
			tx: { exec: () => {} },
		})

		return { count, staged }
	}

	test("stages the non-Latin surfaces the bare-toponym probe could not resolve", () => {
		const { staged } = run(new Map([[GEORGIA_SID, attrsFor()]]))
		const keys = staged.map((r) => r.key)

		expect(keys).toContain("格鲁吉亚")
		expect(keys).toContain("喬治亞")
	})

	test("keeps the country's display name — a surface resolves TO Georgia, it does not rename it", () => {
		const { staged } = run(new Map([[GEORGIA_SID, attrsFor()]]))

		expect(staged.every((r) => r.name === "Georgia")).toBe(true)
		expect(staged.every((r) => r.sid === GEORGIA_SID)).toBe(true)
	})

	test("stages every surface as an alias, never a primary", () => {
		const { staged } = run(new Map([[GEORGIA_SID, attrsFor()]]))

		expect(staged.every((r) => r.isPrimary === 0)).toBe(true)
	})

	test("skips the self-alias so the primary key is not restaged", () => {
		const { staged } = run(new Map([[GEORGIA_SID, attrsFor()]]))

		expect(staged.map((r) => r.key)).not.toContain("georgia")
	})

	test("ignores non-country rows — a region carrying the same country code is not a target", () => {
		const { count } = run(new Map([[1, attrsFor({ ptid: 99, name: "Tbilisi" })]]))

		expect(count).toBe(0)
	})

	test("prefers the most populous row when a code has several", () => {
		const { staged } = run(
			new Map([
				[GEORGIA_SID, attrsFor({ pop: 3_700_000 })],
				[1, attrsFor({ pop: 12, name: "Georgia (historic)" })],
			])
		)

		expect(staged.every((r) => r.sid === GEORGIA_SID)).toBe(true)
	})
})

describe("deprecated WOF records", () => {
	function buildFixtureCurrency(path: PathBuilderLike): void {
		using db = new DatabaseClient<WOFDatabase>(path)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER, is_superseded INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

			-- the Rochester class: dead Kent record + a LIVE namesake 474 km away that must not block
			INSERT INTO spr VALUES (300, 'Rochester', 'locality', 'GB', 51.3668, 0.5060, 51.34, 0.48, 51.39, 0.52, 0, 1, 0);
			INSERT INTO spr VALUES (301, 'Rochester', 'locality', 'GB', 55.3037, -2.3407, 55.29, -2.35, 55.31, -2.33, -1, 0, 0);

			-- an unattested blob: dead, and GeoNames knows no such place
			INSERT INTO spr VALUES (302, 'Oldblob', 'locality', 'GB', 52.0, -1.0, 51.9, -1.1, 52.1, -0.9, 0, 1, 0);

			-- near-live block: the place is alive under another row 1 km away
			INSERT INTO spr VALUES (303, 'Nearlive', 'locality', 'GB', 53.0, -1.5, 52.9, -1.6, 53.1, -1.4, 0, 1, 0);
			INSERT INTO spr VALUES (304, 'Nearlive', 'localadmin', 'GB', 53.009, -1.5, 52.9, -1.6, 53.1, -1.4, -1, 0, 0);

			-- attested but under the population floor
			INSERT INTO spr VALUES (305, 'Tinyham', 'locality', 'GB', 54.0, -1.0, 53.9, -1.1, 54.1, -0.9, 0, 1, 0);

			-- superseded: a successor exists, so the pass must never judge this one
			INSERT INTO spr VALUES (306, 'Ghosttown', 'locality', 'GB', 55.0, -1.2, 54.9, -1.3, 55.1, -1.1, 0, 1, 1);

			INSERT INTO place_population VALUES (301, 318);
		`)
	}

	test("keeps every deprecated and superseded record out of the candidate table, and keeps live namesakes", async () => {
		const input = scratch.path("admin-currency.db")
		const output = scratch.path("candidate-currency.db")

		buildFixtureCurrency(input)

		await buildCandidateTable({ input, output })

		using db = new DatabaseClient<CandidateDatabase>(output, { readOnly: true })

		const ids = (db.prepare(`SELECT DISTINCT spr_id FROM candidate ORDER BY spr_id`).all() as { spr_id: number }[]).map(
			(row) => row.spr_id
		)

		// Records 300, 302, 303, 305 and 306 are deprecated.
		// Records 301 and 304 are live.
		expect(ids).toEqual([301, 304])
	})
})

describe("synthetic postcode id assignment and build-time collision invariant (#3248)", () => {
	function writeOverturePostcodeExtract(
		path: PathBuilderLike,
		rows: ReadonlyArray<{ id: number; name: string; country: string; lat: number; lon: number; source: string }>,
		aliases: ReadonlyArray<{ id: number; name: string }> = []
	): void {
		using db = new DatabaseClient<WOFDatabase>(path)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER, source TEXT
			);
		`)

		const ins = db.prepare(`INSERT INTO spr VALUES (?, ?, 'postalcode', ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`)

		for (const row of rows) {
			ins.run(row.id, row.name, row.country, row.lat, row.lon, row.lat, row.lon, row.lat, row.lon, row.source)
		}

		if (aliases.length) {
			db.exec(`
				CREATE TABLE names (
					id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
					country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
					privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
					lastmodified INTEGER NOT NULL DEFAULT 0
				);
			`)

			const insName = db.prepare(`INSERT INTO names VALUES (?, ?, 'postalcode', '', '', '', 0, 0)`)

			for (const alias of aliases) {
				insName.run(alias.id, alias.name)
			}
		}
	}

	test("remaps legacy 1..N Overture postcode extracts deterministically into OVERTURE_POSTAL_ID_BASE with zero collisions", async () => {
		const input = scratch.path("admin-overture-pc.db")
		const caPC = scratch.path("postalcode-ca-overture.db")
		const esPC = scratch.path("postalcode-es-overture.db")
		const outputA = scratch.path("candidate-overture-a.db")
		const outputB = scratch.path("candidate-overture-b.db")

		buildFixtureAdmin(input)

		// Add Null Island (id 1) to admin to verify legacy 1..N Overture rows never collide with it.
		{
			using admin = new DatabaseClient<WOFDatabase>(input)

			admin.exec(`INSERT INTO spr VALUES (1, 'Null Island', 'country', 'XN', 0.01, 0.01, 0.0, 0.0, 0.02, 0.02, -1, 0);`)
		}

		writeOverturePostcodeExtract(
			caPC,
			[
				{ id: 1, name: "K1A 0B1", country: "CA", lat: 45.4215, lon: -75.6972, source: "overture:2026-05-20.0" },
				{ id: 2, name: "M5V 3L9", country: "CA", lat: 43.6426, lon: -79.3871, source: "overture:2026-05-20.0" },
			],
			[{ id: 1, name: "Ottawa" }]
		)

		// Second country also starts at id 1, as all 18 legacy overture extracts did on disk.
		writeOverturePostcodeExtract(esPC, [
			{ id: 1, name: "28001", country: "ES", lat: 40.4234, lon: -3.6884, source: "overture:2026-05-20.0" },
		])

		const phases: string[] = []

		await buildCandidateTable({
			input,
			output: outputA,
			postcodes: [caPC, esPC],
			onProgress: (phase, message) => phases.push(`${phase}: ${message}`),
		})

		await buildCandidateTable({
			input,
			output: outputB,
			postcodes: [esPC, caPC],
		})

		expect(phases.some((line) => line.includes("remapped 2 legacy Overture postcode ids"))).toBe(true)

		using dbA = new DatabaseClient<CandidateDatabase>(outputA, { readOnly: true })
		using dbB = new DatabaseClient<CandidateDatabase>(outputB, { readOnly: true })

		const pcRowsA = allRows<{ spr_id: number; name: string; name_key: string; is_primary: number }>(
			dbA.prepare(
				`SELECT c.spr_id, c.name, c.name_key, c.is_primary FROM candidate c
				 JOIN placetype_codes pt ON pt.id = c.placetype_id
				 WHERE pt.placetype = 'postalcode' ORDER BY c.name, c.is_primary DESC`
			)
		)

		const pcRowsB = allRows<{ spr_id: number; name: string; name_key: string; is_primary: number }>(
			dbB.prepare(
				`SELECT c.spr_id, c.name, c.name_key, c.is_primary FROM candidate c
				 JOIN placetype_codes pt ON pt.id = c.placetype_id
				 WHERE pt.placetype = 'postalcode' ORDER BY c.name, c.is_primary DESC`
			)
		)

		// Build order doesn't change any assigned postcode id.
		expect(pcRowsA).toEqual(pcRowsB)

		const expectedCA = assignSyntheticPostcodeIDs("CA", ["K1A 0B1", "M5V 3L9"], OVERTURE_POSTAL_ID_BASE)
		const expectedES = assignSyntheticPostcodeIDs("ES", ["28001"], OVERTURE_POSTAL_ID_BASE)

		const byName = new Map(pcRowsA.filter((row) => row.is_primary === 1).map((row) => [row.name, row.spr_id]))

		expect(byName.get("K1A 0B1")).toBe(expectedCA.get("K1A 0B1"))
		expect(byName.get("M5V 3L9")).toBe(expectedCA.get("M5V 3L9"))
		expect(byName.get("28001")).toBe(expectedES.get("28001"))

		// The alias follows its primary's remapped synthetic id.
		const ottawaAlias = pcRowsA.find((row) => row.is_primary === 0 && row.name_key === "ottawa")
		expect(ottawaAlias?.spr_id).toBe(expectedCA.get("K1A 0B1"))

		// Every postcode id sits inside OVERTURE_POSTAL_ID_BASE and never collides with any admin id.
		const adminIDs = new Set(
			allRows<{ spr_id: number }>(
				dbA.prepare(
					`SELECT DISTINCT c.spr_id FROM candidate c
					 JOIN placetype_codes pt ON pt.id = c.placetype_id
					 WHERE pt.placetype != 'postalcode'`
				)
			).map((r) => r.spr_id)
		)

		expect(adminIDs.has(1)).toBe(true)

		for (const id of byName.values()) {
			expect(isOverturePostalID(id)).toBe(true)
			expect(isSyntheticPostcodeID(id)).toBe(true)
			expect(adminIDs.has(id)).toBe(false)
		}

		expect(new Set(byName.values()).size).toBe(3)
	})

	test("remaps legacy 8e9-range GeoNames-intl postcode extracts into GEONAMES_INTL_POSTAL_ID_BASE", async () => {
		const input = scratch.path("admin-gn-intl.db")
		const gnIntl = scratch.path("postalcode-geonames-intl.db")
		const output = scratch.path("candidate-gn-intl.db")

		buildFixtureAdmin(input)

		{
			using db = new DatabaseClient<WOFDatabase>(gnIntl)

			db.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
					latitude REAL, longitude REAL,
					min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
					is_current INTEGER, is_deprecated INTEGER
				);
				INSERT INTO spr VALUES (${LEGACY_GEONAMES_INTL_ID_BASE + 1}, '26-300', 'postalcode', 'PL', 51.37, 20.28, 51.36, 20.27, 51.38, 20.29, 1, 0);
			`)
		}

		await buildCandidateTable({ input, output, postcodes: [gnIntl] })

		using db = new DatabaseClient<CandidateDatabase>(output, { readOnly: true })

		const [row] = allRows<{ spr_id: number }>(db.prepare("SELECT spr_id FROM candidate WHERE name = '26-300'"))

		const expected = assignSyntheticPostcodeIDs("PL", ["26-300"], GEONAMES_INTL_POSTAL_ID_BASE).get("26-300")
		expect(row?.spr_id).toBe(expected)
		expect(isSyntheticPostcodeID(row!.spr_id)).toBe(true)
	})

	test("refuses postcode rows with low sequential ids (1..843,739), non-postcode synthetic ranges, or collisions", async () => {
		const input = scratch.path("admin-invariant.db")
		buildFixtureAdmin(input)

		const makeExtract = (file: string, id: number, name: string, country = "US") => {
			const path = scratch.path(file)
			using db = new DatabaseClient<WOFDatabase>(path)

			db.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
					latitude REAL, longitude REAL,
					min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
					is_current INTEGER, is_deprecated INTEGER
				);
				INSERT INTO spr VALUES (${id}, '${name}', 'postalcode', '${country}', 41.88, -87.62, 41.88, -87.62, 41.88, -87.62, 1, 0);
			`)

			return path
		}

		// 1. Sequential id 1 (Null Island) without Overture source is refused.
		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-low-1.db"),
				postcodes: [makeExtract("pc-low-1.db", 1, "K1A 0B1", "CA")],
			})
		).rejects.toThrow(/invalid spr_id 1/)

		// 2. Sequential id 843,739 (below WOF_POSTAL_ID_FLOOR) is refused.
		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-low-843739.db"),
				postcodes: [makeExtract("pc-low-843739.db", 843_739, "Y1A 1A1", "CA")],
			})
		).rejects.toThrow(/invalid spr_id 843739/)

		// 3. Non-postcode synthetic ranges (NZ_LOCALITY_ID_BASE, FR_BAN_LOCALITY_ID_BASE)
		//    are refused as postcodes.
		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-bad-range.db"),
				postcodes: [makeExtract("pc-bad-range.db", NZ_LOCALITY_ID_BASE + 5, "1010", "NZ")],
			})
		).rejects.toThrow(/invalid spr_id/)

		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-bad-fr-ban-range.db"),
				postcodes: [makeExtract("pc-bad-fr-ban-range.db", FR_BAN_LOCALITY_ID_BASE + 91_228, "91000", "FR")],
			})
		).rejects.toThrow(/invalid spr_id/)

		// 4. Unregistered gap above WOF_ID_CEILING is refused.
		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-gap.db"),
				postcodes: [makeExtract("pc-gap.db", WOF_ID_CEILING + 7, "90210", "US")],
			})
		).rejects.toThrow(/invalid spr_id/)

		// 5. Collision with an admin WOF id is refused.
		{
			using admin = new DatabaseClient<WOFDatabase>(input)

			admin.exec(
				`INSERT INTO spr VALUES (421099999, 'Colliding Town', 'locality', 'US', 41.0, -87.0, 41.0, -87.0, 41.0, -87.0, -1, 0);`
			)
		}

		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-admin-collision.db"),
				postcodes: [makeExtract("pc-admin-collision.db", 421_099_999, "99999", "US")],
			})
		).rejects.toThrow(/collides with admin place/)

		// 6. Cross-extract collision between two postcode extracts is refused.
		const pcDupA = makeExtract("pc-dup-a.db", OVERTURE_POSTAL_ID_BASE + 42, "10001", "US")
		const pcDupB = makeExtract("pc-dup-b.db", OVERTURE_POSTAL_ID_BASE + 42, "28001", "ES")

		await expect(
			buildCandidateTable({
				input,
				output: scratch.path("out-pc-collision.db"),
				postcodes: [pcDupA, pcDupB],
			})
		).rejects.toThrow(/collides with an earlier postcode row/)
	})
})
