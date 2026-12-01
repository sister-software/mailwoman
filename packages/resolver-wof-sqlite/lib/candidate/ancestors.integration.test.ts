// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/core/fs/temporary"
import { copyFileTo } from "@mailwoman/core/fs/writers"
import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { allRows, getRow } from "@mailwoman/core/utils"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import {
	CANDIDATE_ANCESTOR_TABLE,
	CANDIDATE_INTERVAL_TABLE,
	intervalContains,
	type IntervalLabel,
} from "#candidate/ancestors/schema"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import { normalizeLocalityForKey } from "#labels/street"
import type { WOFDatabase } from "#schema"

const GERMANY = 100
const THURINGEN = 101
const WEIMAR_DE = 102
const ERFURT = 103
const WEIMARER_LAND = 105
const USA = 200
const TEXAS = 201
const WEIMAR_US = 202
const LOUISIANA = 301
const AMBIVILLE = 300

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

		INSERT INTO spr VALUES (${GERMANY}, 'Germany', 'country', 'DE', 51.1, 10.4, 47.3, 5.9, 55.1, 15.0, -1, 0);
		INSERT INTO spr VALUES (${THURINGEN}, 'Thüringen', 'region', 'DE', 50.9, 11.0, 50.2, 9.9, 51.6, 12.7, -1, 0);
		INSERT INTO spr VALUES (${WEIMARER_LAND}, 'Weimarer Land', 'county', 'DE', 50.98, 11.3, 50.8, 11.1, 51.1, 11.5, -1, 0);
		INSERT INTO spr VALUES (${WEIMAR_DE}, 'Weimar', 'locality', 'DE', 50.98, 11.33, 50.9, 11.2, 51.05, 11.4, -1, 0);
		INSERT INTO spr VALUES (${ERFURT}, 'Erfurt', 'locality', 'DE', 50.97, 11.03, 50.9, 10.9, 51.05, 11.1, -1, 0);

		INSERT INTO spr VALUES (${USA}, 'United States', 'country', 'US', 39.0, -97.0, 24.5, -125.0, 49.4, -66.9, -1, 0);
		INSERT INTO spr VALUES (${TEXAS}, 'Texas', 'region', 'US', 31.0, -99.0, 25.8, -106.6, 36.5, -93.5, -1, 0);
		INSERT INTO spr VALUES (${WEIMAR_US}, 'Weimar', 'locality', 'US', 29.7, -96.78, 29.6, -96.9, 29.8, -96.7, -1, 0);
		INSERT INTO spr VALUES (${LOUISIANA}, 'Louisiana', 'region', 'US', 31.0, -92.0, 28.9, -94.0, 33.0, -89.0, -1, 0);
		-- The DAG case: a locality WOF files under two regions at once.
		INSERT INTO spr VALUES (${AMBIVILLE}, 'Ambiville', 'locality', 'US', 31.0, -93.7, 30.9, -93.8, 31.1, -93.6, -1, 0);

		-- The defect's population order: the US namesake outranks the DE original, so a bare
		-- population-first "Weimar" answers Texas — which is what makes the ancestry checkable.
		INSERT INTO place_population VALUES (${WEIMAR_DE}, 65000);
		INSERT INTO place_population VALUES (${WEIMAR_US}, 2000000);
		INSERT INTO place_population VALUES (${ERFURT}, 214000);
		INSERT INTO place_population VALUES (${THURINGEN}, 2100000);
		INSERT INTO place_population VALUES (${TEXAS}, 29000000);

		-- Chains. Weimar DE carries county + region + country; Erfurt goes straight to the region.
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, ${WEIMARER_LAND}, 'county');
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, ${THURINGEN}, 'region');
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, ${GERMANY}, 'country');
		INSERT INTO ancestors VALUES (${WEIMARER_LAND}, ${THURINGEN}, 'region');
		INSERT INTO ancestors VALUES (${WEIMARER_LAND}, ${GERMANY}, 'country');
		INSERT INTO ancestors VALUES (${THURINGEN}, ${GERMANY}, 'country');
		INSERT INTO ancestors VALUES (${ERFURT}, ${THURINGEN}, 'region');
		INSERT INTO ancestors VALUES (${ERFURT}, ${GERMANY}, 'country');
		INSERT INTO ancestors VALUES (${WEIMAR_US}, ${TEXAS}, 'region');
		INSERT INTO ancestors VALUES (${WEIMAR_US}, ${USA}, 'country');
		INSERT INTO ancestors VALUES (${TEXAS}, ${USA}, 'country');
		INSERT INTO ancestors VALUES (${LOUISIANA}, ${USA}, 'country');
		-- The DAG rows: Ambiville under BOTH regions (Texas is the lower id → the canonical pick).
		INSERT INTO ancestors VALUES (${AMBIVILLE}, ${TEXAS}, 'region');
		INSERT INTO ancestors VALUES (${AMBIVILLE}, ${LOUISIANA}, 'region');
		INSERT INTO ancestors VALUES (${AMBIVILLE}, ${USA}, 'country');

		-- Noise the build must exclude: a self row, a continent row (placetypeDepth 0), and an edge
		-- to id 999, which has no current spr row (nothing to denormalize).
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, ${WEIMAR_DE}, 'locality');
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, 998, 'continent');
		INSERT INTO ancestors VALUES (${WEIMAR_DE}, 999, 'region');
	`)
}

let scratch: TemporaryDirectory
let candidatePath: PathBuilder

// The readers open the artifact read-only, and the two tests that drop the sidecar
// tables work on their own copies, so one build serves the whole file.
beforeAll(async () => {
	scratch = await temporaryDirectory("mailwoman-candidate-ancestors-")
	const input = scratch.path("admin.db")
	candidatePath = scratch.path("candidate.db")
	buildFixtureAdmin(input)
	await buildCandidateTable({ input, output: candidatePath })
})

afterAll(async () => {
	await scratch[Symbol.asyncDispose]()
})

function intervalOf(db: DatabaseClient<WOFDatabase>, id: number): IntervalLabel | null {
	return getRow<IntervalLabel>(db.prepare(`SELECT pre, post FROM ${CANDIDATE_INTERVAL_TABLE} WHERE spr_id = ?`), id)
}

describe("the candidate ancestors sidecar", () => {
	test("closure rows round-trip denormalized, nearest-first, under the shared fold", () => {
		using db = new DatabaseClient<WOFDatabase>(candidatePath, { readOnly: true })

		const rows = allRows<{
			depth: number
			parent_spr_id: number
			placetype: string
			parent_name: string
			parent_name_key: string
		}>(
			db.prepare(
				`SELECT a.depth, a.parent_spr_id, pc.placetype AS placetype, a.parent_name, a.parent_name_key
				 FROM ${CANDIDATE_ANCESTOR_TABLE} a JOIN placetype_codes pc ON pc.id = a.parent_placetype_id
				 WHERE a.spr_id = ? ORDER BY a.depth ASC`
			),
			WEIMAR_DE
		)

		expect(rows.map((r) => r.parent_spr_id)).toEqual([WEIMARER_LAND, THURINGEN, GERMANY])
		expect(rows.map((r) => r.placetype)).toEqual(["county", "region", "country"])
		expect(rows.map((r) => r.depth)).toEqual([1, 2, 3])

		expect(rows[1]!.parent_name).toBe("Thüringen")
		expect(rows[1]!.parent_name_key).toBe(normalizeLocalityForKey("Thüringen"))
	})

	test("the reader serves the chain as Ancestor rows, nearest-first and memo-stable", () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const chain = lk.ancestors!(WEIMAR_DE)

		expect(chain).toEqual([
			{ id: WEIMARER_LAND, placetype: "county", name: "Weimarer Land" },
			{ id: THURINGEN, placetype: "region", name: "Thüringen" },
			{ id: GERMANY, placetype: "country", name: "Germany" },
		])

		expect(lk.ancestors!(WEIMAR_DE)).toBe(chain)
		expect(lk.ancestors!(String(WEIMAR_US)).map((a) => a.name)).toEqual(["Texas", "United States"])

		expect(lk.ancestors!(GERMANY)).toEqual([])
		expect(lk.ancestors!(424_242)).toEqual([])
	})

	test(": findPlace carries the depth-1 ancestor, so a same-settlement pair is legible in one answer", async () => {
		using lk = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const hits = await lk.findPlace({ text: "Weimar", placetype: ["locality", "localadmin"], limit: 5 })
		const byID = new Map(hits.map((hit) => [hit.id, hit]))

		expect(byID.get(WEIMAR_DE)?.parent_id).toBe(WEIMARER_LAND)
		expect(byID.get(WEIMAR_US)?.parent_id).toBe(TEXAS)
	})

	test(": an artifact without the sidecar emits NO parent_id — absence is the artifact's, not a root claim", async () => {
		const sansSidecarPath = scratch.path("candidate-sans-sidecar-find.db")
		await copyFileTo(candidatePath, sansSidecarPath)

		using patch = new DatabaseClient<WOFDatabase>(sansSidecarPath)

		patch.exec(`DROP TABLE ${CANDIDATE_ANCESTOR_TABLE}; DROP TABLE ${CANDIDATE_INTERVAL_TABLE};`)
		patch.destroy()

		using lk = new WOFCandidateTableLookup({ databasePath: sansSidecarPath })

		const hits = await lk.findPlace({ text: "Weimar", placetype: ["locality", "localadmin"], limit: 5 })

		expect(hits.length).toBeGreaterThan(0)

		for (const hit of hits) {
			expect(hit.parent_id).toBeNull()
		}
	})

	test("interval containment truth table: ancestor, descendant, sibling, self, disjoint", () => {
		using db = new DatabaseClient<WOFDatabase>(candidatePath, { readOnly: true })

		const germany = intervalOf(db, GERMANY)!
		const thuringen = intervalOf(db, THURINGEN)!
		const weimarDE = intervalOf(db, WEIMAR_DE)!
		const erfurt = intervalOf(db, ERFURT)!
		const texas = intervalOf(db, TEXAS)!
		const weimarUS = intervalOf(db, WEIMAR_US)!

		expect(intervalContains(thuringen, weimarDE)).toBe(true)
		expect(intervalContains(germany, weimarDE)).toBe(true)
		expect(intervalContains(texas, weimarUS)).toBe(true)

		expect(intervalContains(weimarDE, thuringen)).toBe(false)

		expect(intervalContains(weimarDE, erfurt)).toBe(false)
		expect(intervalContains(erfurt, weimarDE)).toBe(false)

		expect(intervalContains(weimarDE, weimarDE)).toBe(true)

		expect(intervalContains(thuringen, weimarUS)).toBe(false)
		expect(intervalContains(texas, weimarDE)).toBe(false)

		const descendants = allRows<{ spr_id: number }>(
			db.prepare(`SELECT spr_id FROM ${CANDIDATE_INTERVAL_TABLE} WHERE pre > ? AND post < ? ORDER BY spr_id`),
			thuringen.pre,
			thuringen.post
		)

		expect(descendants.map((d) => d.spr_id)).toEqual([WEIMAR_DE, ERFURT, WEIMARER_LAND])
	})

	test("Every candidate under one name_key enumerates WITH its chain from the one artifact", () => {
		using db = new DatabaseClient<WOFDatabase>(candidatePath, { readOnly: true })

		const rows = allRows<{
			spr_id: number
			country: string
			parent_name_key: string | null
			parent_placetype: string | null
		}>(
			db.prepare(
				`SELECT c.spr_id, cc.code AS country, a.parent_name_key, pc.placetype AS parent_placetype
				 FROM candidate c
				 JOIN country_codes cc ON cc.id = c.country_id
				 LEFT JOIN ${CANDIDATE_ANCESTOR_TABLE} a ON a.spr_id = c.spr_id
				 LEFT JOIN placetype_codes pc ON pc.id = a.parent_placetype_id
				 WHERE c.name_key = ?
				 ORDER BY c.neg_rank ASC, a.depth ASC`
			),
			normalizeLocalityForKey("Weimar")
		)

		const regionKeyOf = (sprID: number): string | undefined =>
			rows.find((r) => r.spr_id === sprID && r.parent_placetype === "region")?.parent_name_key ?? undefined

		expect(new Set(rows.map((r) => r.spr_id))).toEqual(new Set([WEIMAR_DE, WEIMAR_US]))
		expect(regionKeyOf(WEIMAR_DE)).toBe(normalizeLocalityForKey("Thüringen"))
		expect(regionKeyOf(WEIMAR_US)).toBe(normalizeLocalityForKey("Texas"))
	})

	test("a multi-parent place keeps EVERY parent in the closure rows; the interval forest commits to one", () => {
		using db = new DatabaseClient<WOFDatabase>(candidatePath, { readOnly: true })

		const parents = allRows<{ parent_spr_id: number }>(
			db.prepare(`SELECT parent_spr_id FROM ${CANDIDATE_ANCESTOR_TABLE} WHERE spr_id = ? ORDER BY depth ASC`),
			AMBIVILLE
		)

		expect(parents.map((p) => p.parent_spr_id)).toEqual([TEXAS, LOUISIANA, USA])

		const ambiville = intervalOf(db, AMBIVILLE)!
		const texas = intervalOf(db, TEXAS)!
		const louisiana = intervalOf(db, LOUISIANA)!

		expect(intervalContains(texas, ambiville)).toBe(true)
		expect(intervalContains(louisiana, ambiville)).toBe(false)

		const { n } = getRow<{ n: number }>(
			db.prepare(`SELECT COUNT(*) AS n FROM ${CANDIDATE_INTERVAL_TABLE} WHERE spr_id = ?`),
			AMBIVILLE
		)!

		expect(n).toBe(1)
	})

	test("an artifact without the sidecar reports the capability ABSENT — never [] dressed as an answer", async () => {
		const sansSidecarPath = scratch.path("candidate-sans-sidecar-capability.db")
		await copyFileTo(candidatePath, sansSidecarPath)

		using db = new DatabaseClient<WOFDatabase>(sansSidecarPath)
		db.exec(`DROP TABLE ${CANDIDATE_ANCESTOR_TABLE}; DROP TABLE ${CANDIDATE_INTERVAL_TABLE};`)

		using lk = new WOFCandidateTableLookup({ databasePath: sansSidecarPath })

		expect(lk.ancestors).toBeUndefined()
	})

	test("A canonical-parent cycle degrades to unlabeled places — closure rows kept, neither hang nor labels", async () => {
		const input = scratch.path("cycle-admin.db")
		const output = scratch.path("cycle-candidate.db")
		using db = new DatabaseClient<WOFDatabase>(input)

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

			INSERT INTO spr VALUES (1, 'Loopton', 'locality', 'US', 40.0, -90.0, 39.9, -90.1, 40.1, -89.9, -1, 0);
			INSERT INTO spr VALUES (2, 'Cycleburg', 'locality', 'US', 41.0, -91.0, 40.9, -91.1, 41.1, -90.9, -1, 0);
			INSERT INTO spr VALUES (10, 'Healthy', 'locality', 'US', 42.0, -92.0, 41.9, -92.1, 42.1, -91.9, -1, 0);
			INSERT INTO spr VALUES (11, 'Sane State', 'region', 'US', 42.0, -92.0, 41.0, -93.0, 43.0, -91.0, -1, 0);

			INSERT INTO ancestors VALUES (1, 2, 'locality');
			INSERT INTO ancestors VALUES (2, 1, 'locality');
			INSERT INTO ancestors VALUES (10, 11, 'region');
		`)

		const result = await buildCandidateTable({ input, output })

		expect(result.ancestorPlaces).toBe(3)
		expect(result.intervalPlaces).toBe(2)

		using built = new DatabaseClient<WOFDatabase>(output, { readOnly: true })

		expect(intervalOf(built, 1)).toBeNull()
		expect(intervalOf(built, 2)).toBeNull()
		expect(intervalContains(intervalOf(built, 11)!, intervalOf(built, 10)!)).toBe(true)
	})

	test("resolves a missing dependency ancestor to the territory country row for closure, intervals, and qualifier lookup", async () => {
		const input = scratch.path("dependency-admin.db")
		const output = scratch.path("dependency-candidate.db")

		const PUERTO_RICO_COUNTRY = 9_000_004_566_966
		const PUERTO_RICO_DEP = 85_633_729
		const SAN_JUAN_COUNTY = 102_080_441
		const SAN_JUAN_PR = 101_919_427
		const SAN_JUAN_TX = 101_723_479

		const CYPRUS_COUNTRY = 85_632_437
		const CYPRUS_DEP = 85_632_387
		const ORMIDIA_CY = 101_803_543

		const DISPUTED_A = 1_729_945_891
		const DISPUTED_B = 1_729_945_893
		const DISPUTED_DEP = 136_251_281
		const DISPUTED_TOWN = 500_001

		const OVERTURE_TERRITORY = OVERTURE_ID_BASE + 10
		const OVERTURE_DEP = 85_632_697
		const WOF_UNDER_OVERTURE_ONLY = 500_002

		using db = new DatabaseClient<WOFDatabase>(input)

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

			INSERT INTO spr VALUES (${USA}, 'United States', 'country', 'US', 39.0, -97.0, 24.5, -125.0, 49.4, -66.9, -1, 0);
			INSERT INTO spr VALUES (${TEXAS}, 'Texas', 'region', 'US', 31.0, -99.0, 25.8, -106.6, 36.5, -93.5, -1, 0);
			INSERT INTO spr VALUES (${SAN_JUAN_TX}, 'San Juan', 'locality', 'US', 26.19, -98.15, 26.1, -98.2, 26.3, -98.1, -1, 0);

			INSERT INTO spr VALUES (${PUERTO_RICO_COUNTRY}, 'Puerto Rico', 'country', 'PR', 18.22, -66.59, 17.9, -67.3, 18.5, -65.2, -1, 0);
			INSERT INTO spr VALUES (${SAN_JUAN_COUNTY}, 'San Juan', 'county', 'PR', 18.41, -66.06, 18.3, -66.15, 18.47, -65.98, -1, 0);
			INSERT INTO spr VALUES (${SAN_JUAN_PR}, 'San Juan', 'locality', 'PR', 18.46, -66.11, 18.4, -66.15, 18.47, -66.05, -1, 0);

			INSERT INTO spr VALUES (${CYPRUS_COUNTRY}, 'Cyprus', 'country', 'CY', 35.1, 33.4, 34.6, 32.2, 35.7, 34.6, -1, 0);
			INSERT INTO spr VALUES (${ORMIDIA_CY}, 'Ormidia', 'locality', 'CY', 34.99, 33.77, 34.95, 33.75, 35.02, 33.8, -1, 0);

			INSERT INTO spr VALUES (${DISPUTED_A}, 'Northern Cyprus', 'country', 'XX', 35.2, 33.4, 35.0, 32.9, 35.7, 34.6, -1, 0);
			INSERT INTO spr VALUES (${DISPUTED_B}, 'Spratly Islands', 'country', 'XX', 10.0, 114.0, 8.0, 111.0, 12.0, 116.0, -1, 0);
			INSERT INTO spr VALUES (${DISPUTED_TOWN}, 'Border Town', 'locality', 'XX', 35.2, 33.4, 35.1, 33.3, 35.3, 33.5, -1, 0);

			INSERT INTO spr VALUES (${OVERTURE_TERRITORY}, 'American Samoa', 'country', 'AS', -14.3, -170.7, -14.4, -170.9, -14.2, -170.5, -1, 0);
			INSERT INTO spr VALUES (${WOF_UNDER_OVERTURE_ONLY}, 'Pago Pago', 'locality', 'AS', -14.27, -170.7, -14.3, -170.75, -14.25, -170.65, -1, 0);

			INSERT INTO place_population VALUES (${SAN_JUAN_TX}, 500000);
			INSERT INTO place_population VALUES (${SAN_JUAN_PR}, 418140);
			INSERT INTO place_population VALUES (${PUERTO_RICO_COUNTRY}, 3200000);

			INSERT INTO ancestors VALUES (${SAN_JUAN_TX}, ${TEXAS}, 'region');
			INSERT INTO ancestors VALUES (${SAN_JUAN_TX}, ${USA}, 'country');
			INSERT INTO ancestors VALUES (${TEXAS}, ${USA}, 'country');

			-- WOF files Puerto Rico under dependency 85633729, which has no spr row.
			INSERT INTO ancestors VALUES (${SAN_JUAN_COUNTY}, ${PUERTO_RICO_DEP}, 'dependency');
			INSERT INTO ancestors VALUES (${SAN_JUAN_PR}, ${SAN_JUAN_COUNTY}, 'county');
			INSERT INTO ancestors VALUES (${SAN_JUAN_PR}, ${PUERTO_RICO_DEP}, 'dependency');

			-- Cyprus place already carries its country edge beside the dependency edge.
			INSERT INTO ancestors VALUES (${ORMIDIA_CY}, ${CYPRUS_DEP}, 'dependency');
			INSERT INTO ancestors VALUES (${ORMIDIA_CY}, ${CYPRUS_COUNTRY}, 'country');

			-- Disputed XX has two country rows, so dependency fallback refuses to guess.
			INSERT INTO ancestors VALUES (${DISPUTED_TOWN}, ${DISPUTED_DEP}, 'dependency');

			-- Collective Database boundary: WOF row must not link to an Overture country row.
			INSERT INTO ancestors VALUES (${WOF_UNDER_OVERTURE_ONLY}, ${OVERTURE_DEP}, 'dependency');
		`)

		await buildCandidateTable({ input, output })

		using built = new DatabaseClient<WOFDatabase>(output, { readOnly: true })
		using lk = new WOFCandidateTableLookup({ databasePath: output })

		expect(lk.ancestors!(SAN_JUAN_COUNTY)).toEqual([
			{ id: PUERTO_RICO_COUNTRY, placetype: "country", name: "Puerto Rico" },
		])

		expect(lk.ancestors!(SAN_JUAN_PR)).toEqual([
			{ id: SAN_JUAN_COUNTY, placetype: "county", name: "San Juan" },
			{ id: PUERTO_RICO_COUNTRY, placetype: "country", name: "Puerto Rico" },
		])

		const prInterval = intervalOf(built, PUERTO_RICO_COUNTRY)!
		const sjCountyInterval = intervalOf(built, SAN_JUAN_COUNTY)!
		const sjLocalityInterval = intervalOf(built, SAN_JUAN_PR)!

		expect(intervalContains(prInterval, sjCountyInterval)).toBe(true)
		expect(intervalContains(prInterval, sjLocalityInterval)).toBe(true)

		// Admin-containment injects San Juan (PR) ahead of the larger US namesake.
		const hits = await lk.findPlace({
			text: "San Juan",
			placetype: "locality",
			country: "US",
			regionQualifier: "PR",
			limit: 5,
		})

		expect(hits[0]?.id).toBe(SAN_JUAN_PR)
		expect(hits[0]?.containedByQualifier).toBe(true)

		// The recorded country edge stays unique.
		expect(lk.ancestors!(ORMIDIA_CY)).toEqual([{ id: CYPRUS_COUNTRY, placetype: "country", name: "Cyprus" }])

		// Ambiguous XX country code receives no synthesized ancestor.
		expect(lk.ancestors!(DISPUTED_TOWN)).toEqual([])

		// WOF record stays isolated from the Overture country row.
		expect(lk.ancestors!(WOF_UNDER_OVERTURE_ONLY)).toEqual([])
		expect(intervalOf(built, WOF_UNDER_OVERTURE_ONLY)).toBeNull()
	})
})
