// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { walkNodes } from "@mailwoman/core/decoder"
import { NI_OSM_ID_BASE, OVERTURE_POSTAL_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { copyFileTo } from "@mailwoman/platform-node/fs/writers"
import { createWOFResolver } from "@mailwoman/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import type { CandidateDatabase } from "#candidate/schema"
import { ALIAS_SEPARATOR } from "#fts"
import { rankByPrimaryPreference } from "#ranking/primary-preference"
import type { WOFDatabase } from "#schema"

let scratch: TemporaryDirectory
let candidatePath: PathBuilder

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

		-- The homonym: Moscow RU (megacity) vs Moscow, Idaho (small US town).
		INSERT INTO spr VALUES (300, 'Moscow', 'locality', 'RU', 55.75, 37.62, 55.5, 37.3, 56.0, 37.9, -1, 0);
		INSERT INTO spr VALUES (301, 'Moscow', 'locality', 'US', 46.73, -117.00, 46.6, -117.2, 46.8, -116.8, -1, 0);
		INSERT INTO spr VALUES (200, 'Chicago', 'locality', 'US', 41.88, -87.63, 41.6, -87.9, 42.0, -87.5, -1, 0);
		-- Qualifier case: the gazetteer name is bare "Lenk"; the query "Lenk im Simmental" strips to it.
		INSERT INTO spr VALUES (302, 'Lenk', 'locality', 'CH', 46.46, 7.44, 46.4, 7.4, 46.5, 7.5, -1, 0);
		-- Region-scope case (parentID → region_id): two same-name US localities under DIFFERENT regions.
		-- Springfield, MO is the more populous, so population-first (no parentID) picks it; Springfield, IL
		-- is the in-region answer when the walk passes parentID = Illinois (400).
		INSERT INTO spr VALUES (400, 'Illinois', 'region', 'US', 40.0, -89.0, 37.0, -91.5, 42.5, -87.0, -1, 0);
		INSERT INTO spr VALUES (401, 'Missouri', 'region', 'US', 38.3, -92.4, 36.0, -95.8, 40.6, -89.1, -1, 0);
		INSERT INTO spr VALUES (310, 'Springfield', 'locality', 'US', 39.78, -89.65, 39.7, -89.75, 39.85, -89.55, -1, 0);
		INSERT INTO spr VALUES (311, 'Springfield', 'locality', 'US', 37.19, -93.29, 37.1, -93.4, 37.3, -93.2, -1, 0);

		-- Cross-country COLLISION (the Cancún/Changchun class): "Zedton" is a MX primary (0.89 M); a more-populous
		-- foreign place "Farland" CN (4.19 M) carries an exonym alias that normalizes to the SAME key "zedton".
		-- The population gap (0.67 log10) is under the 1.0 preference margin → the primary must win and the alias
		-- is demoted out of the exact tier (so a country posterior can't cross back).
		INSERT INTO spr VALUES (600, 'Zedton', 'locality', 'MX', 21.15, -86.84, 21.0, -87.0, 21.3, -86.7, -1, 0);
		INSERT INTO spr VALUES (601, 'Farland', 'locality', 'CN', 43.86, 125.28, 43.6, 125.0, 44.1, 125.6, -1, 0);
		-- DOMINANT alt-name (the LA/Los Angeles class): "Wyeburg" is a tiny GH primary (98 k); a huge foreign
		-- place "Wyemetro" US (3.8 M) is aliased to "wyeburg". Gap 1.6 log10 > 1.0 margin → the alias still wins
		-- and stays in the exact tier.
		INSERT INTO spr VALUES (602, 'Wyeburg', 'locality', 'GH', 5.55, -0.2, 5.5, -0.3, 5.6, -0.1, -1, 0);
		INSERT INTO spr VALUES (603, 'Wyemetro', 'locality', 'US', 34.05, -118.24, 33.9, -118.5, 34.2, -118.0, -1, 0);

		-- The postcode-containment board (#31, B2-2): three same-name US localities whose POPULATION
		-- order disagrees with their distance from postcode 94101's centroid (37.75, -122.42).
		-- big (1.0 M) sits ~550 km away, mid (100 k) ~4,000 km, small (10 k) ~2 km. Population-first
		-- answers big; the containment rung must answer small.
		INSERT INTO spr VALUES (720, 'Sansome', 'locality', 'US', 34.05, -118.24, 34.0, -118.4, 34.1, -118.1, -1, 0);
		INSERT INTO spr VALUES (721, 'Sansome', 'locality', 'US', 38.90, -77.04, 38.8, -77.2, 39.0, -76.9, -1, 0);
		INSERT INTO spr VALUES (722, 'Sansome', 'locality', 'US', 37.76, -122.44, 37.7, -122.5, 37.8, -122.4, -1, 0);

		-- The #1729 seat corridor: a locality/LOCALADMIN duplicate at the same population — the pair that
		-- shares the locality filter group, so BOTH rows enter one locality probe. The localadmin is
		-- stamped the LOWER region id (ancestors below) so the B-tree scan hands the district first and
		-- the seat tiebreak has to hand back the town.
		INSERT INTO spr VALUES (810, 'Seatley', 'locality', 'TR', 40.94, 40.26, 40.9, 40.2, 41.0, 40.3, -1, 0);
		INSERT INTO spr VALUES (811, 'Seatley', 'localadmin', 'TR', 40.88, 40.27, 40.8, 40.2, 41.0, 40.3, -1, 0);
		-- The Of-shape partition case: a locality/COUNTY duplicate at the same population. County is not a
		-- locality-group peer, so a locality probe fetches exactly one row — the seat, by construction.
		INSERT INTO spr VALUES (820, 'Ofton', 'locality', 'TR', 40.94, 40.26, 40.9, 40.2, 41.0, 40.3, -1, 0);
		INSERT INTO spr VALUES (821, 'Ofton', 'county', 'TR', 40.88, 40.34, 40.8, 40.2, 41.0, 40.4, -1, 0);

		-- The #1717 stage-2 containment board, the Weimar shape: 'Marwei' DE (60 k, under region Thuria)
		-- vs a MORE-populous US namesake (2.0 M, under region Texia). Population-first answers the US one
		-- and a hard country=US filter hides the DE one entirely; the containment setting must answer the
		-- DE one in BOTH postures (reorder worldwide, inject under the scope).
		INSERT INTO spr VALUES (900, 'Thuria', 'region', 'DE', 50.9, 11.0, 50.0, 10.0, 51.5, 12.0, -1, 0);
		INSERT INTO spr VALUES (901, 'Marwei', 'locality', 'DE', 50.98, 11.32, 50.9, 11.2, 51.1, 11.4, -1, 0);
		INSERT INTO spr VALUES (902, 'Marwei', 'locality', 'US', 29.70, -96.77, 29.6, -96.9, 29.8, -96.6, -1, 0);
		INSERT INTO spr VALUES (903, 'Texia', 'region', 'US', 31.0, -99.0, 25.8, -106.6, 36.5, -93.5, -1, 0);
		-- The DAG-degraded leg: 'Deggton' DE's CANONICAL (finest) parent is county 906, which carries no
		-- ancestry of its own . Therefore, the interval forest roots at 906 and cannot see Thuria above it. The
		-- region edge lives only in the closure rows; containment must fall through to the chain probe.
		INSERT INTO spr VALUES (905, 'Deggton', 'locality', 'DE', 50.99, 11.30, 50.9, 11.2, 51.1, 11.4, -1, 0);
		INSERT INTO spr VALUES (906, 'Countia', 'county', 'DE', 50.95, 11.25, 50.9, 11.2, 51.0, 11.3, -1, 0);
		INSERT INTO spr VALUES (907, 'Deggton', 'locality', 'US', 40.0, -100.0, 39.9, -100.1, 40.1, -99.9, -1, 0);
		-- The country-in-region-slot leg ('Moscow, Russia' parses region="Russia"): a COUNTRY bearer of
		-- the qualifier plus a contained namesake — the qualifier band includes the country placetype.
		INSERT INTO spr VALUES (950, 'Ruslandia', 'country', 'RU', 55.0, 37.0, 41.0, 19.0, 82.0, 179.0, -1, 0);
		INSERT INTO spr VALUES (951, 'Mosgrad', 'locality', 'RU', 55.75, 37.62, 55.5, 37.3, 56.0, 37.9, -1, 0);
		INSERT INTO spr VALUES (952, 'Mosgrad', 'locality', 'US', 46.73, -117.0, 46.6, -117.2, 46.8, -116.8, -1, 0);
		INSERT INTO spr VALUES (990, 'Toledano', 'region', 'ES', 39.8, -4.0, 39.0, -5.0, 40.5, -3.0, -1, 0);
		-- The Donegal-class stored form: an Irish county stored 'County Dundo' (name_key 'county dundo',
		-- no bare 'dundo' key), addressed as 'Co. Dundo' — the probe-side county-prefix variant's board.
		INSERT INTO spr VALUES (960, 'County Dundo', 'region', 'IE', 54.9, -8.0, 54.0, -8.9, 55.4, -7.2, -1, 0);
		INSERT INTO spr VALUES (961, 'Kennytown', 'locality', 'IE', 54.95, -7.72, 54.9, -7.8, 55.0, -7.6, -1, 0);
		INSERT INTO spr VALUES (962, 'Kennytown', 'locality', 'US', 40.0, -77.7, 39.9, -77.8, 40.1, -77.6, -1, 0);
		-- The #1731 Astoria shape: the qualifier's TRUE instance is a NEIGHBORHOOD — outside the locality
		-- filter group, so no reorder can reach it — while a same-name wrong-instance LOCALITY sits under a
		-- different region. The dependent-band injection must surface the contained neighborhood.
		INSERT INTO spr VALUES (970, 'Yorkia', 'region', 'US', 42.9, -75.6, 40.5, -79.8, 45.0, -71.8, -1, 0);
		INSERT INTO spr VALUES (971, 'Astorington', 'neighbourhood', 'US', 40.77, -73.92, 40.75, -73.94, 40.79, -73.90, -1, 0);
		INSERT INTO spr VALUES (972, 'Astorington', 'locality', 'US', 46.19, -123.81, 46.1, -123.9, 46.3, -123.7, -1, 0);
		-- The Junction, IL shape: inside one region, a town whose own name is 'Jundale' (53 people)
		-- and a town 470 times larger that carries 'Jundale' as a former name.
		INSERT INTO spr VALUES (980, 'Jundale', 'locality', 'US', 37.72, -88.24, 37.7, -88.3, 37.8, -88.2, -1, 0);
		INSERT INTO spr VALUES (981, 'Westcago', 'locality', 'US', 41.89, -88.24, 41.8, -88.3, 42.0, -88.2, -1, 0);
		-- The Setauket, NY shape: a populated census place 'Setaukton-East' carries 'Setaukton' as an alias,
		-- and an unpopulated hamlet row named 'Setaukton' sits inside its extent. Both rows describe one place.
		INSERT INTO spr VALUES (982, 'Setaukton-East', 'locality', 'US', 40.94, -73.11, 40.90, -73.16, 40.98, -73.06, -1, 0);
		INSERT INTO spr VALUES (983, 'Setaukton', 'locality', 'US', 40.935, -73.118, 40.935, -73.118, 40.935, -73.118, -1, 0);
		-- Subregion containment inside a region (#3491): region Harvia (910) holds two counties, Jindia (911)
		-- and Gurvia (912). Ramton in Gurvia (914) is larger than Ramton in Jindia (913), and an unpopulated
		-- Ramton neighborhood (915) also sits in Gurvia. Skippia (916) links directly to Harvia without a county
		-- ancestor, beside a larger Skippia (917) outside Harvia.
		INSERT INTO spr VALUES (910, 'Harvia', 'region', 'IN', 29.1, 76.3, 28.0, 75.0, 30.0, 77.5, -1, 0);
		INSERT INTO spr VALUES (911, 'Jindia', 'county', 'IN', 29.4, 76.3, 29.1, 76.0, 29.7, 76.7, -1, 0);
		INSERT INTO spr VALUES (912, 'Gurvia', 'county', 'IN', 28.4, 77.0, 28.2, 76.5, 28.6, 77.3, -1, 0);
		INSERT INTO spr VALUES (913, 'Ramton', 'locality', 'IN', 29.32, 76.59, 29.30, 76.57, 29.34, 76.61, -1, 0);
		INSERT INTO spr VALUES (914, 'Ramton', 'locality', 'IN', 28.42, 76.95, 28.40, 76.93, 28.44, 76.97, -1, 0);
		INSERT INTO spr VALUES (915, 'Ramton', 'neighbourhood', 'IN', 28.37, 76.67, 28.36, 76.66, 28.38, 76.68, -1, 0);
		INSERT INTO spr VALUES (916, 'Skippia', 'locality', 'IN', 29.20, 76.40, 29.18, 76.38, 29.22, 76.42, -1, 0);
		INSERT INTO spr VALUES (917, 'Skippia', 'locality', 'IN', 25.27, 83.03, 25.25, 83.01, 25.29, 83.05, -1, 0);

		INSERT INTO place_population VALUES (300, 10400000);
		INSERT INTO place_population VALUES (301, 26000);
		INSERT INTO place_population VALUES (200, 2700000);
		INSERT INTO place_population VALUES (302, 2400);
		INSERT INTO place_population VALUES (310, 114000);
		INSERT INTO place_population VALUES (311, 169000);
		INSERT INTO place_population VALUES (600, 888797);
		INSERT INTO place_population VALUES (601, 4193073);
		INSERT INTO place_population VALUES (602, 98000);
		INSERT INTO place_population VALUES (603, 3800000);
		INSERT INTO place_population VALUES (720, 1000000);
		INSERT INTO place_population VALUES (721, 100000);
		INSERT INTO place_population VALUES (722, 10000);
		INSERT INTO place_population VALUES (810, 44212);
		INSERT INTO place_population VALUES (811, 44212);
		INSERT INTO place_population VALUES (820, 44212);
		INSERT INTO place_population VALUES (821, 44212);
		INSERT INTO place_population VALUES (901, 60000);
		INSERT INTO place_population VALUES (902, 2000000);
		INSERT INTO place_population VALUES (905, 5000);
		INSERT INTO place_population VALUES (906, 5000);
		INSERT INTO place_population VALUES (907, 800000);
		INSERT INTO place_population VALUES (950, 140000000);
		INSERT INTO place_population VALUES (951, 1000000);
		INSERT INTO place_population VALUES (952, 25000);
		INSERT INTO place_population VALUES (961, 22000);
		INSERT INTO place_population VALUES (962, 250000);
		INSERT INTO place_population VALUES (971, 78000);
		INSERT INTO place_population VALUES (972, 10000);
		INSERT INTO place_population VALUES (980, 53);
		INSERT INTO place_population VALUES (981, 25116);
		INSERT INTO place_population VALUES (982, 8998);
		INSERT INTO place_population VALUES (910, 25000000);
		INSERT INTO place_population VALUES (911, 1334000);
		INSERT INTO place_population VALUES (912, 1514000);
		INSERT INTO place_population VALUES (913, 2837);
		INSERT INTO place_population VALUES (914, 40000);
		INSERT INTO place_population VALUES (916, 3000);
		INSERT INTO place_population VALUES (917, 50000);

		-- Region ancestry: build-candidate reads WHERE ancestor_placetype='region' to stamp region_id.
		INSERT INTO ancestors VALUES (310, 400, 'region');
		INSERT INTO ancestors VALUES (311, 401, 'region');
		-- The seat pair's scan order: the localadmin under the lower region id, so it is fetched first.
		INSERT INTO ancestors VALUES (811, 400, 'region');
		INSERT INTO ancestors VALUES (810, 401, 'region');

		-- The containment board's ancestry (the sidecar source). Deggton's TWO parents make the DAG
		-- case: canonical = county 906 (finest tier), region 900 reachable only via the closure rows.
		INSERT INTO ancestors VALUES (901, 900, 'region');
		INSERT INTO ancestors VALUES (902, 903, 'region');
		INSERT INTO ancestors VALUES (905, 906, 'county');
		INSERT INTO ancestors VALUES (905, 900, 'region');
		INSERT INTO ancestors VALUES (951, 950, 'country');
		INSERT INTO ancestors VALUES (961, 960, 'region');
		INSERT INTO ancestors VALUES (971, 970, 'region');
		INSERT INTO ancestors VALUES (980, 400, 'region');
		INSERT INTO ancestors VALUES (981, 400, 'region');
		INSERT INTO ancestors VALUES (982, 400, 'region');
		INSERT INTO ancestors VALUES (983, 400, 'region');
		INSERT INTO ancestors VALUES (911, 910, 'region');
		INSERT INTO ancestors VALUES (912, 910, 'region');
		INSERT INTO ancestors VALUES (913, 911, 'county');
		INSERT INTO ancestors VALUES (913, 910, 'region');
		INSERT INTO ancestors VALUES (914, 912, 'county');
		INSERT INTO ancestors VALUES (914, 910, 'region');
		INSERT INTO ancestors VALUES (915, 912, 'county');
		INSERT INTO ancestors VALUES (915, 910, 'region');
		INSERT INTO ancestors VALUES (916, 910, 'region');

		-- Alias bag: the Russian city's transliteration, so "Moskva" resolves to it.
		INSERT INTO place_search VALUES (300, 'Moskva${ALIAS_SEPARATOR}Moscow City');
		-- The #1730 role shape (the Toledo 'TO' class): a region whose alias bag carries an ABBREVIATION,
		-- marked by the names table's abbreviation KIND (language='abbr', empty privateuse).
		INSERT INTO place_search VALUES (990, 'TD');
		-- The colliding exonym: Farland CN carries an alt-name that normalizes to "zedton" (the Çançun→cancun class).
		INSERT INTO place_search VALUES (601, 'Zedton');
		-- The dominant alt-name: Wyemetro US is aliased to "Wyeburg" (the LA→Los Angeles class).
		INSERT INTO place_search VALUES (603, 'Wyeburg');
		-- The variant-form bridge: the Thuria row also answers the alias key 'Thueria' — the
		-- Thüringen→Thuringia class the fold-equality verdicts declare out of scope, bridged here by
		-- the artifact's own alias keying.
		INSERT INTO place_search VALUES (900, 'Thueria');
		INSERT INTO place_search VALUES (981, 'Jundale');
		INSERT INTO place_search VALUES (982, 'Setaukton');
	`)

	db.exec(`
		CREATE TABLE names (
			id INTEGER NOT NULL, name TEXT NOT NULL, placetype TEXT NOT NULL DEFAULT '',
			country TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
			privateuse TEXT NOT NULL DEFAULT '', official INTEGER NOT NULL DEFAULT 0,
			lastmodified INTEGER NOT NULL DEFAULT 0
		);
		INSERT INTO names VALUES (990, 'TD', 'region', 'ES', 'abbr', '', 0, 0);
	`)
}

function buildFixturePostcodes(path: PathBuilderLike): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		INSERT INTO spr VALUES (421060601, '60601', 'postalcode', 'US', 41.885, -87.62, 41.88, -87.63, 41.89, -87.61, -1, 0);
		INSERT INTO spr VALUES (421020500, '20500', 'postalcode', 'US', 0, 0, 0, 0, 0, 0, -1, 0);
		-- The B2-2 containment anchor: the Sansome cluster's postcode.
		INSERT INTO spr VALUES (421094101, '94101', 'postalcode', 'US', 37.75, -122.42, 37.74, -122.43, 37.76, -122.41, -1, 0);
	`)
}

// The lookups only read the built artifact, and a test that needs a variant copies
// it under another name, so one build serves the whole file.
beforeAll(async () => {
	scratch = await temporaryDirectory("mailwoman-candidate-lookup-")
	const input = scratch.path("admin.db")
	const pc = scratch.path("postcodes.db")
	candidatePath = scratch.path("candidate.db")
	buildFixtureAdmin(input)
	buildFixturePostcodes(pc)
	await buildCandidateTable({ input, output: candidatePath, postcodes: [pc] })
}, 40_000)

afterAll(async () => {
	await scratch[Symbol.asyncDispose]()
})

describe("WOFCandidateTableLookup", () => {
	test("Ranks homonyms population-first + country-agnostic (Moscow → RU rather than Idaho)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Moscow", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(2)

		expect(hits[0]!.country).toBe("RU")
		expect(hits[0]!.lat).toBeCloseTo(55.75, 2)
		expect(hits[1]!.country).toBe("US")

		expect(hits[0]!.score).toBeGreaterThanOrEqual(hits[1]!.score)
	})

	test("Proximity bias re-ranks the exact tier by nearness without a hard filter", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const plain = await lk.findPlace({ text: "Moscow", placetype: "locality", limit: 5 })
		expect(plain[0]!.country).toBe("RU")

		const idahoView = await lk.findPlace({
			text: "Moscow",
			placetype: "locality",
			limit: 5,
			bias: [{ lat: 46.73, lon: -117, weight: 1 }],
		})

		expect(idahoView[0]!.country).toBe("US")
		expect(idahoView[0]!.lat).toBeCloseTo(46.73, 1)

		const chicagoView = await lk.findPlace({
			text: "Moscow",
			placetype: "locality",
			limit: 5,
			bias: [{ lat: 41.88, lon: -87.63, weight: 1 }],
		})

		expect(chicagoView[0]!.country).toBe("RU")
	})

	test("country filter narrows to the requested country", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Moscow", placetype: "locality", country: "US" })
		expect(hits).toHaveLength(1)
		expect(hits[0]!.country).toBe("US")
		expect(hits[0]!.lat).toBeCloseTo(46.73, 2)
	})

	test("an unknown country (not in the table) returns no candidates", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		await expect(lk.findPlace({ text: "Moscow", placetype: "locality", country: "ZZ" })).resolves.toHaveLength(0)
	})

	test("inside a stated region, the town named by its own name outranks a larger town that carries it as an alias", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [scoped] = await lk.findPlace({ text: "Jundale", placetype: "locality", parentID: 400 })
		expect(scoped?.name).toBe("Jundale")

		// Without a region, the alias still wins on population, as `LA` answers Los Angeles.
		const [unscoped] = await lk.findPlace({ text: "Jundale", placetype: "locality" })
		expect(unscoped?.name).toBe("Westcago")
	})

	test("inside a stated region, an alias keeps its population rank over a primary row inside its own extent", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [scoped] = await lk.findPlace({ text: "Setaukton", placetype: "locality", parentID: 400 })
		expect(scoped?.name).toBe("Setaukton-East")
	})

	test("resolves an alias row to the primary place", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [hit] = await lk.findPlace({ text: "Moskva", placetype: "locality" })
		expect(hit?.name).toBe("Moscow")
		expect(hit?.country).toBe("RU")
		expect(hit?.exactMatch).toBe(true)
	})

	test("ExcludeNameRoles refuses the abbreviation alias while the role-NULL alias tier stays open", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [open] = await lk.findPlace({ text: "TD", placetype: "region" })
		expect(open?.name).toBe("Toledano")

		const refused = await lk.findPlace({ text: "TD", placetype: "region", excludeNameRoles: ["abbr", "gloss"] })
		expect(refused).toHaveLength(0)

		const [exonym] = await lk.findPlace({
			text: "Moskva",
			placetype: "locality",
			excludeNameRoles: ["abbr", "gloss"],
		})

		expect(exonym?.name).toBe("Moscow")
	})

	test("excludeNameRoles degrades to a no-op on an artifact without the role column", async () => {
		const legacyPath = scratch.path("legacy-candidate.db")
		using legacy = new DatabaseClient<WOFDatabase>(legacyPath)

		legacy.exec(`
			CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE);
			CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT UNIQUE);
			INSERT INTO country_codes VALUES (0, 'ES');
			INSERT INTO placetype_codes VALUES (0, 'region');
			CREATE TABLE candidate (
				name_key TEXT NOT NULL, country_id INTEGER NOT NULL, region_id INTEGER NOT NULL,
				placetype_id INTEGER NOT NULL, neg_rank REAL NOT NULL, spr_id INTEGER NOT NULL,
				name TEXT, latitude REAL, longitude REAL, min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
				population INTEGER, is_primary INTEGER, importance REAL,
				PRIMARY KEY (name_key, country_id, region_id, placetype_id, neg_rank, spr_id)
			) WITHOUT ROWID;
			INSERT INTO candidate VALUES ('td', 0, 0, 0, -5.0, 970, 'Toledano', 39.8, -4.0, 39.0, -5.0, 40.5, -3.0, 700000, 0, NULL);
		`)

		using lk = new WOFCandidateTableLookup({ databasePath: legacyPath })

		const [hit] = await lk.findPlace({ text: "TD", placetype: "region", excludeNameRoles: ["abbr", "gloss"] })
		expect(hit?.name).toBe("Toledano")
	})

	test("returns the denormalized PlaceCandidate shape (exactMatch + bbox + coords)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [chi] = await lk.findPlace({ text: "Chicago", placetype: "locality" })
		expect(chi).toMatchObject({ name: "Chicago", placetype: "locality", country: "US", exactMatch: true })
		expect(chi!.lat).toBeCloseTo(41.88, 2)
		expect(chi!.bbox?.minLat).toBeCloseTo(41.6, 2)
		expect(chi!.bbox?.maxLon).toBeCloseTo(-87.5, 2)
	})

	test("bbox filter keeps only candidates whose centroid falls inside (the region-disambiguation path)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Moscow",
			placetype: "locality",
			bbox: { minLat: 50, maxLat: 60, minLon: 30, maxLon: 45 },
		})

		expect(hits).toHaveLength(1)
		expect(hits[0]!.country).toBe("RU")
	})

	test("Qualifier-strip fallback resolves 'Lenk im Simmental' → 'Lenk'", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [hit] = await lk.findPlace({ text: "Lenk im Simmental", placetype: "locality" })
		expect(hit?.name).toBe("Lenk")
		expect(hit?.country).toBe("CH")
	})

	test("adds postcode rows; resolves a real ZIP, drops the placeholder 0,0 row", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const [zip] = await lk.findPlace({ text: "60601", placetype: "postalcode" })
		expect(zip?.placetype).toBe("postalcode")
		expect(zip?.lat).toBeCloseTo(41.885, 3)

		await expect(lk.findPlace({ text: "20500", placetype: "postalcode" })).resolves.toHaveLength(0)
	})

	test("a placetype that doesn't match the row's type yields nothing (Moscow is not a postalcode)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		await expect(lk.findPlace({ text: "Moscow", placetype: "postalcode" })).resolves.toHaveLength(0)
	})

	test("an unknown name + an empty query return no candidates", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		await expect(lk.findPlace({ text: "Nowhereville" })).resolves.toHaveLength(0)
		await expect(lk.findPlace({ text: "   " })).resolves.toHaveLength(0)
	})

	test("FTS5-trigram fuzzy fallback recovers a misspelled locality on an exact miss", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		expect((await lk.findPlace({ text: "Chicgo", placetype: "locality", country: "US" }))[0]?.name).toBe("Chicago")
		expect((await lk.findPlace({ text: "Moscw", placetype: "locality", country: "RU" }))[0]?.name).toBe("Moscow")

		await expect(lk.findPlace({ text: "Zzzqqx", placetype: "locality", country: "US" })).resolves.toHaveLength(0)
	})

	test("with no country to search within, a correction keeps its first letter", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		expect((await lk.findPlace({ text: "Chicgo", placetype: "locality" }))[0]?.name).toBe("Chicago")
		await expect(lk.findPlace({ text: "Xhicago", placetype: "locality" })).resolves.toHaveLength(0)

		expect((await lk.findPlace({ text: "Xhicago", placetype: "locality", country: "US" }))[0]?.name).toBe("Chicago")
	})

	test("A typo-corrected row is NOT an exact match", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const exact = await lk.findPlace({ text: "Chicago", placetype: "locality", country: "US" })
		expect(exact[0]?.name).toBe("Chicago")
		expect(exact[0]?.exactMatch).toBe(true)

		const fuzzy = await lk.findPlace({ text: "Chicgo", placetype: "locality", country: "US" })

		expect(fuzzy[0]?.name).toBe("Chicago")
		expect(fuzzy[0]?.exactMatch).toBe(false)
	})

	test("the qualifier-strip fallback KEEPS its exact claim — it is a name-key normalization rather than a guess", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const stripped = await lk.findPlace({ text: "Lenk im Simmental", placetype: "locality", country: "CH" })
		expect(stripped[0]?.name).toBe("Lenk")
		expect(stripped[0]?.exactMatch).toBe(true)
	})

	test("the fuzzy fallback NEVER fires for postcodes — an unknown code abstains, it does not become a different code", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		await expect(lk.findPlace({ text: "B0601", placetype: "postalcode" })).resolves.toHaveLength(0)

		expect((await lk.findPlace({ text: "Chicgo", placetype: "locality", country: "US" }))[0]?.name).toBe("Chicago")
	})

	test("ParentID scopes the probe to the in-region place (Springfield → IL under Illinois rather than the larger MO)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const bare = await lk.findPlace({ text: "Springfield", placetype: "locality", country: "US", limit: 5 })
		expect(bare.map((c) => c.id)).toContain(310)
		expect(bare.map((c) => c.id)).toContain(311)
		expect(bare[0]!.id).toBe(311)
		expect(bare[0]!.lat).toBeCloseTo(37.19, 2)

		const scoped = await lk.findPlace({
			text: "Springfield",
			placetype: "locality",
			country: "US",
			parentID: 400,
			limit: 5,
		})

		expect(scoped).toHaveLength(1)
		expect(scoped[0]!.id).toBe(310)
		expect(scoped[0]!.lat).toBeCloseTo(39.78, 2)
	})

	test("parentID falls back to the unscoped probe when the region has no in-region match", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const scoped = await lk.findPlace({
			text: "Springfield",
			placetype: "locality",
			country: "US",
			parentID: 999,
			limit: 5,
		})

		expect(scoped.length).toBeGreaterThan(0)
		expect(scoped[0]!.id).toBe(311)
		expect(scoped[0]!.lat).toBeCloseTo(37.19, 2)
	})

	test("bounded primary preference: a same-key foreign primary beats a more-populous colliding alias (Cancún/Changchun)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Zedton", placetype: "locality", limit: 5 })
		expect(hits[0]!.name).toBe("Zedton")
		expect(hits[0]!.country).toBe("MX")
		expect(hits[0]!.exactMatch).toBe(true)

		const alias = hits.find((h) => h.country === "CN")
		expect(alias).toBeDefined()
		expect(alias!.exactMatch).toBe(false)

		expect(hits[0]!.score).toBeLessThan(alias!.score)
		expect(hits[0]!.prominence!).toBeGreaterThan(alias!.prominence!)
	})

	test("bounded primary preference: a dominant alt-name still wins over an obscure same-key foreign primary (LA/Los Angeles)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Wyeburg", placetype: "locality", limit: 5 })
		expect(hits[0]!.name).toBe("Wyemetro")
		expect(hits[0]!.country).toBe("US")
		expect(hits[0]!.exactMatch).toBe(true)
	})
})

describe("RankByPrimaryPreference firing mark (variantExempted)", () => {
	const row = (neg_rank: number, is_primary: number, country_id: number, name_role?: string) => ({
		neg_rank,
		is_primary,
		country_id,
		...(name_role ? { name_role } : {}),
	})

	test("a cross-country variant the exemption spares carries the mark and no penalty", () => {
		const ranked = rankByPrimaryPreference(
			[row(-6.1, 0, 2, "variant"), row(-5.53, 1, 1)],
			5,
			undefined,
			undefined,
			true
		)

		const variant = ranked.find((r) => r.country_id === 2)!

		expect(variant.variantExempted).toBe(true)
		expect(variant.effectiveNegRank).toBeCloseTo(-6.1, 5)
		expect(ranked[0]!.country_id).toBe(2)
	})

	test("the same rows with the exemption OFF carry no mark and take the penalty", () => {
		const ranked = rankByPrimaryPreference([row(-6.1, 0, 2, "variant"), row(-5.53, 1, 1)], 5)

		const variant = ranked.find((r) => r.country_id === 2)!

		expect("variantExempted" in variant).toBe(false)
		expect(variant.effectiveNegRank).toBeCloseTo(-5.1, 5)
	})

	test("an in-country variant takes the same exemption", () => {
		const ranked = rankByPrimaryPreference(
			[row(-6.1, 0, 1, "variant"), row(-5.53, 1, 1)],
			5,
			undefined,
			undefined,
			true
		)

		const variant = ranked.find((r) => r.is_primary === 0)!

		expect(variant.variantExempted).toBe(true)
	})

	test("an exempted variant that still loses keeps its candidate-level mark below the winner", () => {
		const ranked = rankByPrimaryPreference([row(-6.4, 1, 1), row(-4.9, 0, 2, "variant")], 5, undefined, undefined, true)

		expect(ranked[0]!.is_primary).toBe(1)
		expect(ranked[0]!.country_id).toBe(1)

		const variant = ranked.find((r) => r.country_id === 2)!

		expect(variant.variantExempted).toBe(true)
		expect(variant.effectiveNegRank).toBeCloseTo(-4.9, 5)
	})
})

describe("rankByPrimaryPreference (bounded cross-country primary preference)", () => {
	const row = (neg_rank: number, is_primary: number, country_id: number) => ({ neg_rank, is_primary, country_id })

	test("a colliding foreign alias within the margin loses to the primary and is demoted", () => {
		const ranked = rankByPrimaryPreference([row(-6.62, 0, 2), row(-5.95, 1, 1)], 5)
		expect(ranked[0]!.is_primary).toBe(1)
		expect(ranked[0]!.country_id).toBe(1)
		expect(ranked[0]!.demoted).toBe(false)
		const alias = ranked.find((r) => r.country_id === 2)!
		expect(alias.demoted).toBe(true)
		expect(alias.effectiveNegRank).toBeCloseTo(-5.62, 5)
	})

	test("a dominant foreign alias over the margin still wins and is NOT demoted", () => {
		const ranked = rankByPrimaryPreference([row(-6.58, 0, 1), row(-4.99, 1, 3)], 5)
		expect(ranked[0]!.is_primary).toBe(0)
		expect(ranked[0]!.country_id).toBe(1)
		expect(ranked[0]!.demoted).toBe(false)
	})

	test("a same-country alias under 10x loses to the primary (Frisco answers Frisco, Texas)", () => {
		const ranked = rankByPrimaryPreference([row(-5.91, 0, 1), row(-5.34, 1, 1)], 5)
		expect(ranked[0]!.is_primary).toBe(1)
		expect(ranked[1]!.demoted).toBe(true)
		expect(ranked[1]!.effectiveNegRank).toBeCloseTo(-4.91, 5)
	})

	test("a same-country alias over 10x keeps the name (Dehli answers Delhi)", () => {
		const ranked = rankByPrimaryPreference([row(-7.21, 0, 1), row(-3.1, 1, 1)], 5)
		expect(ranked[0]!.is_primary).toBe(0)
		expect(ranked[0]!.demoted).toBe(false)
	})

	test("with no primary in the set, population order is untouched", () => {
		const ranked = rankByPrimaryPreference([row(-6, 0, 1), row(-4, 0, 2)], 5)
		expect(ranked.map((r) => r.neg_rank)).toEqual([-6, -4])
		expect(ranked.every((r) => !r.demoted)).toBe(true)
		expect(ranked.every((r) => r.effectiveNegRank === r.neg_rank)).toBe(true)
	})

	test("two unmeasured same-country rows tied on rank: the row named X outranks the row also-known-as X", () => {
		const alias = { neg_rank: 0, is_primary: 0, country_id: 1, population: 0, name_role: "abbr" }
		const primary = { neg_rank: 0, is_primary: 1, country_id: 1, population: 0 }
		const ranked = rankByPrimaryPreference([alias, primary], 5)

		expect(ranked[0]!.is_primary).toBe(1)
	})

	test("a populated tie keeps scan order — the unmeasured-primary term never reaches a measured row", () => {
		const first = { neg_rank: -5, is_primary: 1, country_id: 1, population: 100_000, name_role: "a" }
		const second = { neg_rank: -5, is_primary: 1, country_id: 1, population: 100_000, name_role: "b" }
		const ranked = rankByPrimaryPreference([first, second], 5)

		expect(ranked[0]!.name_role).toBe("a")
	})
})

describe("RankByPrimaryPreference — exonym-collision band (δ=1.0 population-ratio setting, check)", () => {
	const US = 2
	const IT = 3
	const AT = 4

	const pop = (population: number, is_primary: number, country_id: number) => ({
		neg_rank: -Math.log10(population + 1),
		is_primary,
		country_id,
	})

	test("Cross-country alias JUST UNDER 10x loses to the foreign primary (Florence → Florence US)", () => {
		const ranked = rankByPrimaryPreference([pop(950_000, 0, IT), pop(100_000, 1, US)], 5)
		expect(ranked[0]!.is_primary).toBe(1)
		expect(ranked[0]!.country_id).toBe(US)
		expect(ranked.find((r) => r.country_id === IT)!.demoted).toBe(true)
	})

	test("Cross-country alias WELL OVER 10x still wins (Naples → Napoli / Vienna → Wien class)", () => {
		const ranked = rankByPrimaryPreference([pop(1_900_000, 0, AT), pop(20_000, 1, US)], 5)
		expect(ranked[0]!.is_primary).toBe(0)
		expect(ranked[0]!.country_id).toBe(AT)
		expect(ranked[0]!.demoted).toBe(false)
	})

	test("The 10x threshold is tight: 10.5x → alias wins, 9.5x → foreign primary wins", () => {
		const over = rankByPrimaryPreference([pop(1_050_000, 0, IT), pop(100_000, 1, US)], 5)
		expect(over[0]!.country_id).toBe(IT)
		expect(over[0]!.is_primary).toBe(0)

		const under = rankByPrimaryPreference([pop(950_000, 0, IT), pop(100_000, 1, US)], 5)
		expect(under[0]!.country_id).toBe(US)
		expect(under[0]!.is_primary).toBe(1)
	})

	test("a same-country collision reads the same ratio as a cross-country one", () => {
		const under = rankByPrimaryPreference([pop(950_000, 0, US), pop(100_000, 1, US)], 5)
		const over = rankByPrimaryPreference([pop(1_050_000, 0, US), pop(100_000, 1, US)], 5)

		expect(under[0]!.is_primary).toBe(1)
		expect(over[0]!.is_primary).toBe(0)
	})
})

describe("RankByPrimaryPreference — variant-alias exemption (opt-in)", () => {
	const IT = 3
	const BY = 5
	const FR = 6
	const MX = 7
	const CN = 8

	const pop = (population: number, is_primary: number, country_id: number, name_role: string | null = null) => ({
		neg_rank: -Math.log10(population + 1),
		is_primary,
		country_id,
		population,
		name_role,
	})

	test("An own-name variant alias escapes the penalty when the exemption is ON (Brest → Belarus)", () => {
		const rows = [pop(340_521, 0, BY, "variant"), pop(144_899, 1, FR)]

		const off = rankByPrimaryPreference(rows, 5)
		expect(off[0]!.country_id).toBe(FR)
		expect(off.find((r) => r.country_id === BY)!.demoted).toBe(true)

		const on = rankByPrimaryPreference(rows, 5, undefined, undefined, true)
		expect(on[0]!.country_id).toBe(BY)
		expect(on[0]!.demoted).toBe(false)
	})

	test("an UN-stamped alias keeps the penalty even with the exemption ON (Cancún stays protected)", () => {
		const rows = [pop(4_190_000, 0, CN), pop(890_000, 1, MX)]
		const on = rankByPrimaryPreference(rows, 5, undefined, undefined, true)

		expect(on[0]!.country_id).toBe(MX)
		expect(on.find((r) => r.country_id === CN)!.demoted).toBe(true)
	})

	test("a pre-role artifact no-ops by construction — no name_role on any row, ON output equals OFF", () => {
		const rows = [pop(340_521, 0, BY), pop(144_899, 1, FR), pop(20_000, 1, IT)]
		const off = rankByPrimaryPreference(rows, 5)
		const on = rankByPrimaryPreference(rows, 5, undefined, undefined, true)

		expect(on.map((r) => [r.country_id, r.effectiveNegRank, r.demoted])).toEqual(
			off.map((r) => [r.country_id, r.effectiveNegRank, r.demoted])
		)
	})
})

describe("Postal-city candidate short-circuit", () => {
	const SANSOME_SMALL = 722

	test("an exact (name, postcode) hit in postal_city_candidate wins", async () => {
		const postalCityPath = scratch.path("candidate-postal-city.db")
		await copyFileTo(candidatePath, postalCityPath)

		using db = new DatabaseClient<WOFDatabase>(postalCityPath)

		db.exec(
			"CREATE TABLE postal_city_candidate (name_key TEXT, postcode TEXT, spr_id INTEGER, name TEXT, latitude REAL, longitude REAL)"
		)

		db.prepare("INSERT INTO postal_city_candidate VALUES (?, ?, ?, ?, ?, ?)").run(
			"sansome",
			"94101",
			SANSOME_SMALL,
			"Sansome",
			37.76,
			-122.44
		)

		using lk = new WOFCandidateTableLookup({ databasePath: postalCityPath })

		const hits = await lk.findPlace({
			text: "Sansome",
			placetype: "locality",
			country: "US",
			postcode: "94101",
			limit: 5,
		})

		expect(hits).toHaveLength(1)
		expect(hits[0]!.id).toBe(SANSOME_SMALL)
	})
})

describe("WOFCandidateTableLookup — importance", () => {
	let scoredPath: PathBuilder

	function buildFixtureImportance(path: PathBuilderLike): void {
		using db = new DatabaseClient<WOFDatabase>(path)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL, is_current INTEGER, is_deprecated INTEGER
			);
			CREATE TABLE place_importance (id INTEGER PRIMARY KEY, importance REAL NOT NULL);

			INSERT INTO spr VALUES (7000000000300, 'Moscow', 'locality', 'RU', 55.75, 37.62, -1, 0);
			INSERT INTO spr VALUES (7000000000301, 'Moscow', 'locality', 'US', 46.73, -117.00, -1, 0);
			INSERT INTO spr VALUES (7000000000200, 'Chicago', 'locality', 'US', 41.88, -87.63, -1, 0);

			INSERT INTO place_importance VALUES (7000000000300, 0.9530);
			INSERT INTO place_importance VALUES (7000000000301, 0.5465);
			INSERT INTO place_importance VALUES (7000000000200, 0.8125);
		`)
	}

	beforeAll(async () => {
		const input = scratch.path("admin-scored.db")
		const importance = scratch.path("importance.db")
		scoredPath = scratch.path("candidate-scored.db")
		buildFixtureAdmin(input)
		buildFixtureImportance(importance)
		await buildCandidateTable({ input, output: scoredPath, importance })
	})

	test("surfaces a measured score as `importance`", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: scoredPath })

		const hits = await lk.findPlace({ text: "Moscow", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(2)
		expect(hits[0]!.country).toBe("RU")
		expect(hits[0]!.importance).toBeCloseTo(0.953, 4)
		expect(hits[1]!.importance).toBeCloseTo(0.5465, 4)
	})

	test("An ALIAS row carries the place's score (the Москва → 'moscow' path)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: scoredPath })

		const hits = await lk.findPlace({ text: "Moskva", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(1)
		expect(hits[0]!.country).toBe("RU")
		expect(hits[0]!.importance).toBeCloseTo(0.953, 4)
	})

	test("an unmeasured place omits the field entirely — absent rather than zero", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: scoredPath })

		const hits = await lk.findPlace({ text: "Lenk", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(1)

		expect(hits[0]!.importance).toBeNull()
	})

	test("an artifact built WITHOUT a score source reports no fame anywhere", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Moscow", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(2)
		expect(hits.every((h) => h.importance === null)).toBe(true)
	})

	test("an artifact PREDATING the column still resolves — the probe is existence-restricted", async () => {
		const legacyPath = scratch.path("candidate-legacy.db")
		await copyFileTo(scoredPath, legacyPath)
		using rw = new DatabaseClient<WOFDatabase>(legacyPath)
		rw.exec("ALTER TABLE candidate DROP COLUMN importance")

		using lk = new WOFCandidateTableLookup({ databasePath: legacyPath })

		const hits = await lk.findPlace({ text: "Moscow", placetype: "locality", limit: 5 })
		expect(hits).toHaveLength(2)
		expect(hits[0]!.country).toBe("RU")
		expect(hits.every((h) => h.importance === null)).toBe(true)
	})
})

describe("rankByPrimaryPreference — seat preference on a coincident same-name duplicate", () => {
	const PLACETYPES: ReadonlyMap<number, string> = new Map([
		[3, "region"],
		[5, "county"],
		[7, "locality"],
		[10, "neighbourhood"],
		[12, "postalcode"],
	])

	const POPULATION = 44_212
	const NEG_RANK = -Math.log10(POPULATION + 1)

	const at = (placetype_id: number, population = POPULATION) => ({
		neg_rank: NEG_RANK,
		is_primary: 1,
		country_id: 1,
		placetype_id,
		population,
	})

	const county = at(5)
	const locality = at(7)

	test("the seat wins its district regardless of scan order (Of TR: the town rather than the district)", () => {
		expect(rankByPrimaryPreference([county, locality], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(7)
		expect(rankByPrimaryPreference([locality, county], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(7)
	})

	test("without the placetype map the term is inert — scan order is preserved", () => {
		expect(rankByPrimaryPreference([county, locality], 5)[0]!.placetype_id).toBe(5)
		expect(rankByPrimaryPreference([locality, county], 5)[0]!.placetype_id).toBe(7)
	})

	test("population still outranks the seat preference — the term only fires on an exact tie", () => {
		const biggerCounty = { ...county, neg_rank: NEG_RANK - 1 }
		expect(rankByPrimaryPreference([locality, biggerCounty], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(5)
	})

	test("a population-0 tie is NO EVIDENCE rather than equal evidence — the term stays off it", () => {
		const zeroCounty = at(5, 0)
		const zeroLocality = at(7, 0)
		expect(rankByPrimaryPreference([zeroCounty, zeroLocality], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(5)
	})

	test("a contest between distinct places is left alone — only the seat tier is promoted", () => {
		expect(rankByPrimaryPreference([at(3), at(5)], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(3)
		expect(rankByPrimaryPreference([at(7), at(10)], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(7)
		expect(rankByPrimaryPreference([at(10), at(7)], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(7)
	})

	test("an unknown placetype id sorts behind the seat rather than throwing", () => {
		expect(rankByPrimaryPreference([at(99), locality], 5, undefined, PLACETYPES)[0]!.placetype_id).toBe(7)
	})
})

describe("Seat preference through findPlace — where the term can and cannot reach", () => {
	test("a locality/localadmin duplicate enters ONE locality probe and the seat wins it", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Seatley", placetype: "locality", limit: 5 })

		expect(hits.map((h) => h.placetype).toSorted()).toEqual(["localadmin", "locality"])

		expect(hits[0]!.placetype).toBe("locality")
		expect(hits[0]!.id).toBe(810)
	})

	test("a locality/county duplicate is PARTITIONED before ranking — the locality probe fetches one row", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Ofton", placetype: "locality", limit: 5 })

		expect(hits).toHaveLength(1)
		expect(hits[0]!.id).toBe(820)
		expect(hits[0]!.placetype).toBe("locality")
	})
})

describe("Admin-containment re-rank through findPlace ( stage 2)", () => {
	test(": a contained NEIGHBORHOOD is injected past the locality filter group", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Astorington",
			placetype: "locality",
			regionQualifier: "Yorkia",
			limit: 5,
		})

		expect(hits[0]!.id).toBe(971)
		expect(hits[0]!.placetype).toBe("neighbourhood")
		expect(hits[0]!.containedByQualifier).toBe(true)
		expect(hits.map((h) => h.id)).toContain(972)
	})

	test("REORDERS the worldwide set: the contained namesake beats the more-populous one", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Marwei", placetype: "locality", regionQualifier: "Thuria", limit: 5 })

		expect(hits.map((h) => h.id)).toEqual([901, 902])
		expect(hits[0]!.country).toBe("DE")
		expect(hits[0]!.containedByQualifier).toBe(true)
		expect(hits[1]!.containedByQualifier).toBe(false)
	})

	test("INJECTS past a country scope: the contained instance the hard filter hid re-enters the list", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const scoped = await lk.findPlace({ text: "Marwei", placetype: "locality", country: "US", limit: 5 })

		expect(scoped.map((h) => h.id)).toEqual([902])

		const hits = await lk.findPlace({
			text: "Marwei",
			placetype: "locality",
			country: "US",
			regionQualifier: "Thuria",
			limit: 5,
		})

		expect(hits.map((h) => h.id)).toEqual([901, 902])
		expect(hits[0]!.country).toBe("DE")
		expect(hits[0]!.exactMatch).toBe(true)
	})

	test("bridges a variant-form qualifier through the artifact's own alias keys", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Marwei",
			placetype: "locality",
			country: "US",
			regionQualifier: "Thueria",
			limit: 5,
		})

		expect(hits[0]!.id).toBe(901)
	})

	test("a resolved parent qualifies by id: the contained neighborhood re-enters past the locality band (#2804)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// Yorkia (970) is Astorington's ancestor, so the parent id stands in for a dependent locality's resolved parent.
		const hits = await lk.findPlace({ text: "Astorington", placetype: "locality", parentQualifierID: 970, limit: 5 })

		expect(hits[0]!.id).toBe(971)
		expect(hits[0]!.placetype).toBe("neighbourhood")
		expect(hits[0]!.containedByQualifier).toBe(true)
	})

	test("a parent id that contains no row leaves the list as the band returned it", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const plain = await lk.findPlace({ text: "Marwei", placetype: "locality", limit: 5 })
		const qualified = await lk.findPlace({ text: "Marwei", placetype: "locality", parentQualifierID: 400, limit: 5 })

		expect(qualified.map((h) => h.id)).toEqual(plain.map((h) => h.id))
		expect(qualified.every((h) => h.containedByQualifier === false)).toBe(true)
	})

	test("tests parentQualifierID before regionQualifier when both are set (#3491)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Ramton",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 911,
			regionQualifier: "Harvia",
			limit: 5,
		})

		expect(hits[0]!.id).toBe(913)
		expect(hits[0]!.containedByQualifier).toBe(true)
		expect(hits.find((h) => h.id === 914)?.containedByQualifier).toBe(false)
		expect(hits.find((h) => h.id === 915)).toBeUndefined()
	})

	test("falls back to regionQualifier when parentQualifierID contains zero candidates (#3491)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		// Skippia (916) links directly to region Harvia (910) without a county ancestor.
		// County Jindia (911) matches zero rows, so containment falls back to regionQualifier "Harvia".
		const hits = await lk.findPlace({
			text: "Skippia",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 911,
			regionQualifier: "Harvia",
			limit: 5,
		})

		expect(hits.map((h) => h.id)).toEqual([916, 917])
		expect(hits[0]!.containedByQualifier).toBe(true)
		expect(hits[1]!.containedByQualifier).toBe(false)
	})

	test("resolves region -> subregion -> locality to the subregion's namesake end to end (#3491)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })
		const resolver = createWOFResolver(lk)

		const tree: AddressTree = {
			raw: "Ramton, Jindia, Harvia",
			roots: [
				{
					tag: "region",
					value: "Harvia",
					start: 16,
					end: 22,
					confidence: 0.9,
					children: [
						{
							tag: "subregion",
							value: "Jindia",
							start: 8,
							end: 14,
							confidence: 0.9,
							children: [
								{
									tag: "locality",
									value: "Ramton",
									start: 0,
									end: 6,
									confidence: 0.9,
									children: [],
								},
							],
						},
					],
				},
			],
		}

		const resolved = await resolver.resolveTree(tree, {
			defaultCountry: { country: "IN", source: "inferred" },
		})

		const locality = [...walkNodes(resolved.roots)].find((n) => n.tag === "locality")

		expect(locality?.placeID).toBe("wof:913")
	})

	test("falls through to the CLOSURE rows where the interval forest cannot see the qualifier (DAG)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Deggton", placetype: "locality", regionQualifier: "Thuria", limit: 5 })

		expect(hits.map((h) => h.id)).toEqual([905, 907])
		expect(hits[0]!.country).toBe("DE")
	})

	test("meets a 'County X' stored form addressed as 'Co. X' — the probe-side prefix variant", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Kennytown",
			placetype: "locality",
			regionQualifier: "Co. Dundo",
			limit: 5,
		})

		expect(hits.map((h) => h.id)).toEqual([961, 962])
		expect(hits[0]!.country).toBe("IE")
	})

	test("answers a COUNTRY name in the region slot — the parse-mislabel class ('Moscow, Russia')", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({
			text: "Mosgrad",
			placetype: "locality",
			country: "US",
			regionQualifier: "Ruslandia",
			limit: 5,
		})

		expect(hits.map((h) => h.id)).toEqual([951, 952])
		expect(hits[0]!.country).toBe("RU")
	})

	test("SOFT, never a filter: a qualifier that matches nothing changes nothing (and says it was asked)", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const plain = await lk.findPlace({ text: "Marwei", placetype: "locality", limit: 5 })

		const hits = await lk.findPlace({
			text: "Marwei",
			placetype: "locality",
			regionQualifier: "Nowhereshire",
			limit: 5,
		})

		expect(hits.map((h) => h.id)).toEqual(plain.map((h) => h.id))

		expect(hits.every((h) => h.containedByQualifier === false)).toBe(true)
	})

	test("an uncontained qualifier (wrong region) leaves the population order untouched", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Marwei", placetype: "locality", regionQualifier: "Texia", limit: 5 })

		expect(hits.map((h) => h.id)).toEqual([902, 901])
		expect(hits[0]!.containedByQualifier).toBe(true)
		expect(hits[1]!.containedByQualifier).toBe(false)
	})

	test("CAPABILITY-RESTRICTED: a pre-sidecar artifact ignores the qualifier and stamps nothing", async () => {
		const preSidecarPath = scratch.path("candidate-pre-sidecar.db")
		await copyFileTo(candidatePath, preSidecarPath)
		using rw = new DatabaseClient<WOFDatabase>(preSidecarPath)
		rw.exec("DROP TABLE candidate_ancestor; DROP TABLE candidate_interval;")

		using lk = new WOFCandidateTableLookup({ databasePath: preSidecarPath })

		const hits = await lk.findPlace({ text: "Marwei", placetype: "locality", regionQualifier: "Thuria", limit: 5 })

		expect(hits.map((h) => h.id)).toEqual([902, 901])
		expect(hits.every((h) => h.containedByQualifier === null)).toBe(true)
	})

	test("No qualifier on the query → no stamps, byte-identical to the incumbent path", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Marwei", placetype: "locality", limit: 5 })

		expect(hits.map((h) => h.id)).toEqual([902, 901])
		expect(hits.every((h) => h.containedByQualifier === null)).toBe(true)
	})
})

describe("foreign-script ranking and containment through buildCandidateTable + findPlace (#3565)", () => {
	test("propagates nameRole, ranks PS home-script ahead of PA foreign-script on bare query, and lets qualifier reach PA", async () => {
		const adminPath = scratch.path("admin-foreign-script.db")
		const outPath = scratch.path("candidate-foreign-script.db")

		using db = new DatabaseClient<WOFDatabase>(adminPath)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER,
				lastmodified INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
			CREATE TABLE names (id INTEGER, name TEXT, language TEXT, privateuse TEXT, official INTEGER);

			INSERT INTO spr VALUES (10, 0, 'Pennsylvania', 'region', 'US', 40.9, -77.8, 39.7, -80.5, 42.3, -74.7, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101717907, 10, 'Bethlehem', 'locality', 'US', 40.626, -75.369, 40.58, -75.43, 40.67, -75.31, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101922341, 0, 'Bethlehem (Beit Lahm)', 'locality', 'PS', 31.706, 35.204, 31.69, 35.18, 31.72, 35.22, 1, 0, 0, 0, 0, 0);

			INSERT INTO place_population VALUES (10, 12800000);
			INSERT INTO place_population VALUES (101717907, 76251);

			INSERT INTO place_search VALUES (10, 'Pennsylvania${ALIAS_SEPARATOR}פנסילבניה');
			INSERT INTO place_search VALUES (101717907, 'Bethlehem${ALIAS_SEPARATOR}בית לחם');
			INSERT INTO place_search VALUES (101922341, 'Bethlehem (Beit Lahm)${ALIAS_SEPARATOR}בית לחם');

			INSERT INTO ancestors VALUES (101717907, 10, 'region');
		`)

		const built = await buildCandidateTable({ input: adminPath, output: outPath })

		expect(built.roleForeignScript).toBeGreaterThanOrEqual(2)

		using lk = new WOFCandidateTableLookup({ databasePath: outPath })

		const bare = await lk.findPlace({ text: "בית לחם", placetype: "locality", limit: 5 })

		expect(bare.map((h) => h.id)).toEqual([101_922_341, 101_717_907])
		expect(bare[0]!.nameRole).toBeNull()
		expect(bare[0]!.exactMatch).toBe(true)
		expect(bare[1]!.nameRole).toBe("foreign-script")
		expect(bare[1]!.exactMatch).toBe(false)

		const qualified = await lk.findPlace({
			text: "בית לחם",
			placetype: "locality",
			regionQualifier: "פנסילבניה",
			limit: 5,
		})

		expect(qualified.map((h) => h.id)).toEqual([101_717_907, 101_922_341])
		expect(qualified[0]!.containedByQualifier).toBe(true)
		expect(qualified[0]!.nameRole).toBe("foreign-script")
		expect(qualified[0]!.exactMatch).toBe(true)
	})

	test("countriesForName returns distinct ISO alpha-2 country codes without population truncation", async () => {
		const adminPath = scratch.path("admin-countries-for-name.db")
		const outPath = scratch.path("candidate-countries-for-name.db")

		using db = new DatabaseClient<WOFDatabase>(adminPath)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER,
				lastmodified INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
			CREATE TABLE names (id INTEGER, name TEXT, language TEXT, privateuse TEXT, official INTEGER);

			INSERT INTO spr VALUES (1, 0, 'Miramar', 'locality', 'US', 25.97, -80.33, 25.95, -80.40, 26.00, -80.20, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (2, 0, 'Miramar', 'locality', 'MX', 22.28, -97.86, 22.25, -97.90, 22.30, -97.80, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (3, 0, 'Miramar', 'locality', 'NZ', -41.31, 174.82, -41.33, 174.80, -41.29, 174.84, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (4, 0, 'Miramar', 'locality', 'XX', 0.0, 0.0, -0.1, -0.1, 0.1, 0.1, 1, 0, 0, 0, 0, 0);

			INSERT INTO place_population VALUES (1, 134721);
			INSERT INTO place_population VALUES (2, 118614);
		`)

		await buildCandidateTable({ input: adminPath, output: outPath })

		using lk = new WOFCandidateTableLookup({ databasePath: outPath })

		expect(lk.countriesForName("Miramar").toSorted()).toEqual(["MX", "NZ", "US"])
		expect(lk.countriesForName("  miramar  ").toSorted()).toEqual(["MX", "NZ", "US"])
		expect(lk.countriesForName("Miramar im Tal").toSorted()).toEqual(["MX", "NZ", "US"])
		expect(lk.countriesForName("Nowhereville")).toEqual([])
		expect(lk.countriesForName("   ")).toEqual([])
	})
})

describe("scoped locality qualifier recovery (#4050 / #4079)", () => {
	let qualifierScratch: TemporaryDirectory
	let qualifierCandidatePath: PathBuilder

	beforeAll(async () => {
		qualifierScratch = await temporaryDirectory("mailwoman-qualifier-recovery-")
		const adminPath = qualifierScratch.path("admin.db")
		qualifierCandidatePath = qualifierScratch.path("candidate.db")

		using db = new DatabaseClient<WOFDatabase>(adminPath)

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL, min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER, is_ceased INTEGER, is_superseded INTEGER, is_superseding INTEGER,
				lastmodified INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
			CREATE TABLE names (id INTEGER, name TEXT, language TEXT, privateuse TEXT, official INTEGER);

			-- Spain: Navarra (85682795) and Gipuzkoa (85682741)
			INSERT INTO spr VALUES (85633129, 0, 'Spain', 'country', 'ES', 40.4, -3.7, 36.0, -9.3, 43.8, 4.3, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85682795, 85633129, 'Navarre', 'region', 'ES', 42.72, -1.71, 41.9, -2.5, 43.3, -0.7, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85682741, 85633129, 'Gipuzkoa', 'region', 'ES', 43.14, -2.16, 42.9, -2.6, 43.4, -1.7, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101850485, 85682795, 'Sarriguren', 'locality', 'ES', 42.81, -1.60, 42.8, -1.62, 42.82, -1.58, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101774713, 85682795, 'Noáin', 'locality', 'ES', 42.77, -1.64, 42.75, -1.66, 42.79, -1.62, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (404339489, 85682795, 'Aranguren', 'localadmin', 'ES', 42.77, -1.55, 42.74, -1.62, 42.80, -1.50, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1310630579, 85682741, 'Mutiloa', 'locality', 'ES', 43.02, -2.27, 43.0, -2.29, 43.04, -2.25, 1, 0, 0, 0, 0, 0);

			INSERT INTO place_search VALUES (85682795, 'Navarre${ALIAS_SEPARATOR}Navarra');
			INSERT INTO place_search VALUES (101850485, 'Sarriguren${ALIAS_SEPARATOR}Valle de Egüés${ALIAS_SEPARATOR}Eguesibar');
			INSERT INTO place_search VALUES (101774713, 'Noáin${ALIAS_SEPARATOR}Elortzibar');

			INSERT INTO ancestors VALUES (85682795, 85633129, 'country');
			INSERT INTO ancestors VALUES (85682741, 85633129, 'country');
			INSERT INTO ancestors VALUES (101850485, 85682795, 'region');
			INSERT INTO ancestors VALUES (101850485, 85633129, 'country');
			INSERT INTO ancestors VALUES (101774713, 85682795, 'region');
			INSERT INTO ancestors VALUES (101774713, 85633129, 'country');
			INSERT INTO ancestors VALUES (404339489, 85682795, 'region');
			INSERT INTO ancestors VALUES (404339489, 85633129, 'country');
			INSERT INTO ancestors VALUES (1310630579, 85682741, 'region');
			INSERT INTO ancestors VALUES (1310630579, 85633129, 'country');

			-- Germany: Saxony (85682523) and NRW (85682513), Borna multi-record, Bernsdorf proximity, Lichtenau state disambiguation
			INSERT INTO spr VALUES (85633111, 0, 'Germany', 'country', 'DE', 51.1, 10.4, 47.2, 5.8, 55.1, 15.1, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85682523, 85633111, 'Saxony', 'region', 'DE', 51.0, 13.3, 50.1, 11.8, 51.7, 15.1, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85682513, 85633111, 'North Rhine-Westphalia', 'region', 'DE', 51.5, 7.6, 50.3, 5.8, 52.5, 9.5, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (102064227, 85682523, 'Leipzig', 'county', 'DE', 51.2, 12.6, 51.0, 12.1, 51.5, 13.0, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101748601, 85682523, 'Chemnitz', 'locality', 'DE', 50.83, 12.92, 50.75, 12.80, 50.90, 13.05, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101841305, 102064227, 'Borna', 'locality', 'DE', 51.12, 12.50, 51.10, 12.46, 51.15, 12.54, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1377687705, 102064227, 'Borna', 'localadmin', 'DE', 51.11, 12.50, 51.08, 12.44, 51.16, 12.56, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85899025, 85682523, 'Borna', 'neighbourhood', 'DE', 51.12, 12.51, 51.11, 12.50, 51.13, 12.52, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1393573573, 85682523, 'Borna', 'neighbourhood', 'DE', 51.30, 13.20, 51.29, 13.19, 51.31, 13.21, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1393583549, 85682523, 'Borna', 'neighbourhood', 'DE', 50.90, 13.90, 50.89, 13.89, 50.91, 13.91, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101822023, 85682523, 'Borsdorf', 'locality', 'DE', 51.35, 12.53, 51.33, 12.51, 51.37, 12.56, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101822143, 85682523, 'Bernsdorf', 'locality', 'DE', 51.38, 14.07, 51.36, 14.04, 51.40, 14.10, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101874363, 85682523, 'Bernsdorf', 'locality', 'DE', 50.77, 12.66, 50.75, 12.64, 50.79, 12.68, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101874999, 85682523, 'Hohenstein-Ernstthal', 'locality', 'DE', 50.80, 12.71, 50.78, 12.69, 50.82, 12.74, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101808939, 85682513, 'Lichtenau', 'locality', 'DE', 51.62, 8.90, 51.58, 8.85, 51.66, 8.96, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (101823437, 85682523, 'Lichtenau', 'locality', 'DE', 50.91, 12.96, 50.89, 12.93, 50.94, 13.00, 1, 0, 0, 0, 0, 0);

			INSERT INTO place_search VALUES (85682523, 'Saxony${ALIAS_SEPARATOR}Sachsen');
			INSERT INTO place_search VALUES (85682513, 'North Rhine-Westphalia${ALIAS_SEPARATOR}Nordrhein-Westfalen');

			INSERT INTO ancestors VALUES (85682523, 85633111, 'country');
			INSERT INTO ancestors VALUES (85682513, 85633111, 'country');
			INSERT INTO ancestors VALUES (102064227, 85682523, 'region');
			INSERT INTO ancestors VALUES (101748601, 85682523, 'region');
			INSERT INTO ancestors VALUES (101841305, 102064227, 'county');
			INSERT INTO ancestors VALUES (101841305, 85682523, 'region');
			INSERT INTO ancestors VALUES (1377687705, 102064227, 'county');
			INSERT INTO ancestors VALUES (1377687705, 85682523, 'region');
			INSERT INTO ancestors VALUES (85899025, 85682523, 'region');
			INSERT INTO ancestors VALUES (1393573573, 85682523, 'region');
			INSERT INTO ancestors VALUES (1393583549, 85682523, 'region');
			INSERT INTO ancestors VALUES (101822023, 85682523, 'region');
			INSERT INTO ancestors VALUES (101822143, 85682523, 'region');
			INSERT INTO ancestors VALUES (101874363, 85682523, 'region');
			INSERT INTO ancestors VALUES (101874999, 85682523, 'region');
			INSERT INTO ancestors VALUES (101808939, 85682513, 'region');
			INSERT INTO ancestors VALUES (101823437, 85682523, 'region');

			-- India: Haryana (85672133), Tamil Nadu (85672245), Kerala (85672149), Jharkhand (85672213), Delhi (85672123)
			INSERT INTO spr VALUES (85632469, 0, 'India', 'country', 'IN', 20.5, 78.9, 6.7, 68.1, 35.5, 97.4, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85672133, 85632469, 'Haryana', 'region', 'IN', 29.0, 76.0, 27.6, 74.4, 30.9, 77.6, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85672245, 85632469, 'Tamil Nadu', 'region', 'IN', 11.1, 78.6, 8.0, 76.2, 13.6, 80.3, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85672149, 85632469, 'Kerala', 'region', 'IN', 10.8, 76.2, 8.2, 74.8, 12.8, 77.4, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85672213, 85632469, 'Jharkhand', 'region', 'IN', 23.6, 85.2, 21.9, 83.3, 25.3, 87.9, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85672123, 85632469, 'Delhi', 'region', 'IN', 28.6, 77.2, 28.4, 76.8, 28.9, 77.3, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (890501451, 85672133, 'Palwal', 'locality', 'IN', 28.14, 77.33, 28.10, 77.30, 28.18, 77.36, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (102028433, 85672245, 'Tirunelveli', 'locality', 'IN', 8.71, 77.75, 8.68, 77.70, 8.76, 77.80, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (102029537, 85672245, 'Chennai', 'locality', 'IN', 13.08, 80.27, 12.90, 80.10, 13.25, 80.35, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85931769, 102029537, 'Kilpauk', 'neighbourhood', 'IN', 13.08, 80.24, 13.07, 80.23, 13.09, 80.25, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (102028409, 85672149, 'Thrissur', 'locality', 'IN', 10.52, 76.21, 10.48, 76.17, 10.56, 76.25, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1779878307, 102028409, 'Viyyur', 'neighbourhood', 'IN', 10.55, 76.22, 10.54, 76.21, 10.56, 76.23, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (1830746099, 85672149, 'Viyyur', 'locality', 'IN', 11.45, 75.70, 11.44, 75.69, 11.46, 75.71, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (102028861, 85672213, 'Ranchi', 'locality', 'IN', 23.34, 85.31, 23.28, 85.25, 23.40, 85.37, 1, 0, 0, 0, 0, 0);
			INSERT INTO spr VALUES (85928099, 85672123, 'Chandni Chowk', 'neighbourhood', 'IN', 28.65, 77.23, 28.64, 77.22, 28.66, 77.24, 1, 0, 0, 0, 0, 0);

			INSERT INTO ancestors VALUES (890501451, 85672133, 'region');
			INSERT INTO ancestors VALUES (102028433, 85672245, 'region');
			INSERT INTO ancestors VALUES (102029537, 85672245, 'region');
			INSERT INTO ancestors VALUES (85931769, 102029537, 'locality');
			INSERT INTO ancestors VALUES (85931769, 85672245, 'region');
			INSERT INTO ancestors VALUES (102028409, 85672149, 'region');
			INSERT INTO ancestors VALUES (1779878307, 102028409, 'locality');
			INSERT INTO ancestors VALUES (1779878307, 85672149, 'region');
			INSERT INTO ancestors VALUES (1830746099, 85672149, 'region');
			INSERT INTO ancestors VALUES (102028861, 85672213, 'region');
			INSERT INTO ancestors VALUES (85928099, 85672123, 'region');

			INSERT INTO place_population VALUES (101850485, 14779);
			INSERT INTO place_population VALUES (1310630579, 154);
			INSERT INTO place_population VALUES (101748601, 246334);
			INSERT INTO place_population VALUES (101841305, 19118);
			INSERT INTO place_population VALUES (101822023, 8230);
			INSERT INTO place_population VALUES (101822143, 6422);
			INSERT INTO place_population VALUES (101874363, 2208);
			INSERT INTO place_population VALUES (101874999, 14500);
			INSERT INTO place_population VALUES (101808939, 10570);
			INSERT INTO place_population VALUES (101823437, 7076);
			INSERT INTO place_population VALUES (890501451, 404136);
			INSERT INTO place_population VALUES (102028433, 411831);
		`)

		await buildCandidateTable({ input: adminPath, output: qualifierCandidatePath })
	})

	afterAll(async () => {
		await qualifierScratch[Symbol.asyncDispose]()
	})

	test("bilingual slash probes recover corroborated Navarra aliases while rejecting conflicting parents on unscoped retries", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: qualifierCandidatePath })

		const egues = await lk.findPlace({
			text: "Valle de Egüés / Eguesibar",
			placetype: "locality",
			country: "ES",
			parentID: 85_682_795,
		})

		expect(egues[0]?.id).toBe(101_850_485)
		expect(egues[0]?.name).toBe("Sarriguren")

		// primaryOnly prevents alias-only corroborated matches.
		await expect(
			lk.findPlace({
				text: "Valle de Egüés / Eguesibar",
				placetype: "locality",
				country: "ES",
				parentID: 85_682_795,
				primaryOnly: true,
			})
		).resolves.toHaveLength(0)

		// Segment-1 alias resolves under country evidence when aliases are allowed.
		const elorz = await lk.findPlace({
			text: "Valle de Elorz / Elortzibar",
			placetype: "locality",
			country: "ES",
			parentID: 85_682_795,
		})

		expect(elorz[0]?.id).toBe(101_774_713)

		// Mutiloa lies in Gipuzkoa (85682741), outside Navarra (85682795).
		// Reject it under parentID (even on unscoped retry), regionQualifier, and parentQualifierID.
		await expect(
			lk.findPlace({
				text: "Mutilva / Mutiloa",
				placetype: "locality",
				country: "ES",
				parentID: 85_682_795,
			})
		).resolves.toHaveLength(0)

		await expect(
			lk.findPlace({
				text: "Mutilva / Mutiloa",
				placetype: "locality",
				country: "ES",
				regionQualifier: "Navarra",
			})
		).resolves.toHaveLength(0)

		await expect(
			lk.findPlace({
				text: "Mutilva / Mutiloa",
				placetype: "locality",
				country: "ES",
				parentQualifierID: 404_339_489,
			})
		).resolves.toHaveLength(0)
	})

	test("German postal disambiguators retain place and region context across multi-record namesakes", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: qualifierCandidatePath })

		// Borna has 5 primary records in Saxony (1 locality, 1 localadmin, 3 neighborhoods).
		// Locality Borna inside county Leipzig wins.
		const borna = await lk.findPlace({ text: "Borna b Leipzig", placetype: "locality", country: "DE", limit: 5 })
		expect(borna[0]?.id).toBe(101_841_305)
		expect(borna[0]?.placetype).toBe("locality")

		// Proximity to Hohenstein-Ernstthal selects Bernsdorf (101874363) over higher-population Bernsdorf (101822143).
		const bernsdorf = await lk.findPlace({
			text: "Bernsdorf b Hohenstein-Ernstthal",
			placetype: "locality",
			country: "DE",
			limit: 5,
		})

		expect(bernsdorf[0]?.id).toBe(101_874_363)

		// Extracted `Sachs` selects Saxony Lichtenau (101823437) over higher-population NRW.
		const lichtenau = await lk.findPlace({
			text: "Lichtenau b Chemnitz, Sachs",
			placetype: "locality",
			country: "DE",
			limit: 5,
		})

		expect(lichtenau[0]?.id).toBe(101_823_437)

		const chemnitz = await lk.findPlace({ text: "Chemnitz Sachs", placetype: "locality", country: "DE" })
		expect(chemnitz[0]?.id).toBe(101_748_601)

		const borsdorf = await lk.findPlace({ text: "Borsdorf a d Parthe", placetype: "locality", country: "DE" })
		expect(borsdorf[0]?.id).toBe(101_822_023)

		// Country discovery stays consistent with structured qualifier recovery.
		expect(lk.countriesForName("Chemnitz Sachs")).toEqual(["DE"])
		expect(lk.countriesForName("Borna b Leipzig")).toEqual(["DE"])
		expect(lk.countriesForName("Valle de Egüés / Eguesibar")).toEqual(["ES"])
		expect(lk.countriesForName("Valle de Elorz / Elortzibar")).toEqual(["ES"])
	})

	test("country-scoped IN comma clauses and sublocality suffixes require parent evidence and reject cross-state conflicts", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: qualifierCandidatePath })

		// Without dependent-locality parent evidence, IN suffixes do not substitute the parent city.
		await expect(lk.findPlace({ text: "Palwal H O", placetype: "locality", country: "IN" })).resolves.toHaveLength(0)

		await expect(
			lk.findPlace({ text: "Tirunelveli Junction", placetype: "locality", country: "IN" })
		).resolves.toHaveLength(0)

		// With matching parentQualifierID, Palwal H O and Tirunelveli Junction resolve to their parent cities.
		const palwal = await lk.findPlace({
			text: "Palwal H O",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 890_501_451,
		})

		expect(palwal[0]?.id).toBe(890_501_451)

		const tirunelveli = await lk.findPlace({
			text: "Tirunelveli Junction",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 102_028_433,
		})

		expect(tirunelveli[0]?.id).toBe(102_028_433)

		// Cross-state parentQualifierID rejects Palwal (Haryana) when Chennai (Tamil Nadu) is the parent.
		await expect(
			lk.findPlace({
				text: "Palwal H O",
				placetype: "locality",
				country: "IN",
				parentQualifierID: 102_029_537,
			})
		).resolves.toHaveLength(0)

		// Contained neighborhood beats distant namesake locality (`Viyyur Bridge` under Thrissur).
		const viyyur = await lk.findPlace({
			text: "Viyyur Bridge",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 102_028_409,
		})

		expect(viyyur[0]?.id).toBe(1_779_878_307)
		expect(viyyur[0]?.containedByQualifier).toBe(true)

		// Country-scoped comma clause injects contained neighborhood (`Kilpauk, Kilpauk` under Chennai).
		const kilpauk = await lk.findPlace({
			text: "Kilpauk, Kilpauk",
			placetype: "locality",
			country: "IN",
			parentQualifierID: 102_029_537,
		})

		expect(kilpauk[0]?.id).toBe(85_931_769)
		expect(kilpauk[0]?.containedByQualifier).toBe(true)

		// Cross-state comma clause (`Chandni Chowk` in Delhi under Ranchi, Jharkhand) is rejected.
		await expect(
			lk.findPlace({
				text: "Chandni Chowk, Kankhe Road",
				placetype: "locality",
				country: "IN",
				parentQualifierID: 102_028_861,
				regionQualifier: "Jharkhand",
			})
		).resolves.toHaveLength(0)

		// Unscoped comma clause without country evidence stays empty.
		await expect(lk.findPlace({ text: "Unknown, Palwal", placetype: "locality" })).resolves.toHaveLength(0)
	})
})

describe("WOFCandidateTableLookup excludeOSMSources ODbL suppression", () => {
	test("excludes Overture division, Overture postal, and NI-OSM rows when excludeOSMSources is true while preserving default results", async () => {
		await using dir = await temporaryDirectory("mw-candidate-odbl-")
		const dbPath = dir.path("candidate.db")
		const overtureHuamboID = 8_827_432_997_701
		const overturePostalID = OVERTURE_POSTAL_ID_BASE + 12_345
		const niOSMPostalID = NI_OSM_ID_BASE + 6789

		using db = new DatabaseClient<CandidateDatabase>(dbPath)

		db.exec(`
			CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE);
			CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT NOT NULL UNIQUE);
			CREATE TABLE candidate (
				name_key TEXT NOT NULL,
				country_id INTEGER NOT NULL,
				region_id INTEGER NOT NULL,
				placetype_id INTEGER NOT NULL,
				neg_rank REAL NOT NULL,
				spr_id INTEGER NOT NULL,
				name TEXT NOT NULL,
				latitude REAL NOT NULL,
				longitude REAL NOT NULL,
				min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
				population INTEGER,
				is_primary INTEGER NOT NULL DEFAULT 1,
				PRIMARY KEY (name_key, country_id, region_id, placetype_id, neg_rank, spr_id)
			) WITHOUT ROWID;
			INSERT INTO country_codes VALUES (1, 'AO'), (2, 'PE'), (3, 'GB');
			INSERT INTO placetype_codes VALUES (1, 'locality'), (2, 'postalcode');
			INSERT INTO candidate VALUES
				('huambo', 1, 0, 1, -6.10, 421188309, 'Huambo', -12.7761, 15.7392, NULL, NULL, NULL, NULL, 1269542, 1),
				('huambo', 2, 0, 1, -3.50, ${overtureHuamboID}, 'Huambo', -15.7310, -72.1060, NULL, NULL, NULL, NULL, 3162, 1),
				('15001', 2, 0, 2, -2.00, ${overturePostalID}, '15001', -12.0464, -77.0428, NULL, NULL, NULL, NULL, NULL, 1),
				('bt11aa', 3, 0, 2, -2.00, ${niOSMPostalID}, 'BT1 1AA', 54.5973, -5.9301, NULL, NULL, NULL, NULL, NULL, 1);
		`)

		db[Symbol.dispose]()

		using lk = new WOFCandidateTableLookup({ databasePath: dbPath })

		// Default (excludeOSMSources omitted or false) keeps Overture and NI-OSM rows unchanged.
		const defaultHuambo = await lk.findPlace({ text: "Huambo", placetype: "locality" })

		expect(defaultHuambo.map((row) => row.id)).toEqual([421_188_309, overtureHuamboID])

		const defaultPostal = await lk.findPlace({ text: "15001", placetype: "postalcode", country: "PE" })

		expect(defaultPostal.map((row) => row.id)).toEqual([overturePostalID])

		const defaultNI = await lk.findPlace({ text: "BT1 1AA", placetype: "postalcode", country: "GB" })

		expect(defaultNI.map((row) => row.id)).toEqual([niOSMPostalID])

		// excludeOSMSources: true excludes Overture divisions, Overture postcodes, and NI-OSM postcodes.
		const filteredHuambo = await lk.findPlace({
			text: "Huambo",
			placetype: "locality",
			excludeOSMSources: true,
		})

		expect(filteredHuambo.map((row) => row.id)).toEqual([421_188_309])

		await expect(
			lk.findPlace({ text: "15001", placetype: "postalcode", country: "PE", excludeOSMSources: true })
		).resolves.toEqual([])

		await expect(
			lk.findPlace({ text: "BT1 1AA", placetype: "postalcode", country: "GB", excludeOSMSources: true })
		).resolves.toEqual([])

		// WOFResolver memoizes default and excludeOSMSources queries under distinct cache keys.
		const resolver = createWOFResolver(lk, { cache: true })

		const makeTree = (): AddressTree => ({
			raw: "Huambo",
			roots: [{ tag: "locality", value: "Huambo", start: 0, end: 6, confidence: 1, children: [] }],
		})

		const resolvedDefault = await resolver.resolveTree(makeTree(), {})

		const defaultAltIDs = (resolvedDefault.roots[0]?.alternatives ?? []).map((alt) => (alt as { id?: number }).id)

		expect(resolvedDefault.roots[0]?.placeID).toBe("wof:421188309")
		expect(defaultAltIDs).toContain(overtureHuamboID)

		const resolvedFiltered = await resolver.resolveTree(makeTree(), { excludeOSMSources: true })

		const filteredAltIDs = (resolvedFiltered.roots[0]?.alternatives ?? []).map((alt) => (alt as { id?: number }).id)

		expect(resolvedFiltered.roots[0]?.placeID).toBe("wof:421188309")
		expect(filteredAltIDs).not.toContain(overtureHuamboID)
	})
})
