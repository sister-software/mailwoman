// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { copyFileTo } from "@mailwoman/platform-node/fs/writers"
import { allRows, getRow } from "@mailwoman/platform-node/utils/sqlite-rows"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { rectanglePolygon } from "@mailwoman/spatial/geometries/shapes"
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
import { createPolygonsTable, type PolygonDatabase } from "#schema/polygon"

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

	test("discovers secondary counties from polygon overlaps while keeping primary county first (#2128)", async () => {
		const input = scratch.path("multi-county-admin.db")
		const boundaries = scratch.path("multi-county-polygons.db")
		const outputWithBounds = scratch.path("multi-county-candidate.db")
		const outputWithoutBounds = scratch.path("multi-county-candidate-nobounds.db")

		// Real WOF IDs for White House, TN: Sumner (102086357) has a LOWER id than primary Robertson (102086381).
		const US_COUNTRY = 85_633_793
		const TENNESSEE = 85_688_701
		const KENTUCKY = 85_688_645
		const ROBERTSON = 102_086_381
		const SUMNER = 102_086_357
		const SIMPSON_KY = 102_087_101
		const WHITE_HOUSE = 101_722_987
		const BORDER_SLIVER_TOWN = 101_722_999

		using admin = new DatabaseClient<WOFDatabase>(input)

		admin.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

			INSERT INTO spr VALUES (${US_COUNTRY}, -1, 'United States', 'country', 'US', 39.0, -97.0, 24.5, -125.0, 49.4, -66.9, 1, 0);
			INSERT INTO spr VALUES (${TENNESSEE}, ${US_COUNTRY}, 'Tennessee', 'region', 'US', 35.8, -86.3, 34.9, -90.3, 36.7, -81.6, 1, 0);
			INSERT INTO spr VALUES (${KENTUCKY}, ${US_COUNTRY}, 'Kentucky', 'region', 'US', 37.5, -85.3, 36.4, -89.6, 39.2, -81.9, 1, 0);

			INSERT INTO spr VALUES (${ROBERTSON}, ${TENNESSEE}, 'Robertson', 'county', 'US', 36.5, -86.85, 36.3, -87.1, 36.7, -86.65, 1, 0);
			INSERT INTO spr VALUES (${SUMNER}, ${TENNESSEE}, 'Sumner', 'county', 'US', 36.47, -86.46, 36.3, -86.65, 36.7, -86.2, 1, 0);
			INSERT INTO spr VALUES (${SIMPSON_KY}, ${KENTUCKY}, 'Simpson', 'county', 'US', 36.74, -86.58, 36.65, -86.8, 36.9, -86.4, 1, 0);

			-- White House straddles Robertson (58%) and Sumner (42%), with WOF parent_id = Robertson.
			INSERT INTO spr VALUES (${WHITE_HOUSE}, ${ROBERTSON}, 'White House', 'locality', 'US', 36.47, -86.66, 36.43, -86.71, 36.51, -86.608, 1, 0);
			-- A single-county town completely inside Robertson whose bbox also crosses into a simplified Sumner overlap and KY border.
			INSERT INTO spr VALUES (${BORDER_SLIVER_TOWN}, ${ROBERTSON}, 'Orlinda', 'locality', 'US', 36.60, -86.68, 36.58, -86.70, 36.66, -86.65, 1, 0);

			INSERT INTO place_population VALUES (${WHITE_HOUSE}, 12982);
			INSERT INTO place_population VALUES (${BORDER_SLIVER_TOWN}, 947);

			INSERT INTO ancestors VALUES (${TENNESSEE}, ${US_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${KENTUCKY}, ${US_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${ROBERTSON}, ${TENNESSEE}, 'region');
			INSERT INTO ancestors VALUES (${ROBERTSON}, ${US_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${SUMNER}, ${TENNESSEE}, 'region');
			INSERT INTO ancestors VALUES (${SUMNER}, ${US_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${SIMPSON_KY}, ${KENTUCKY}, 'region');
			INSERT INTO ancestors VALUES (${SIMPSON_KY}, ${US_COUNTRY}, 'country');

			-- Upstream WOF records only Robertson for White House.
			INSERT INTO ancestors VALUES (${WHITE_HOUSE}, ${ROBERTSON}, 'county');
			INSERT INTO ancestors VALUES (${WHITE_HOUSE}, ${TENNESSEE}, 'region');
			INSERT INTO ancestors VALUES (${WHITE_HOUSE}, ${US_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${BORDER_SLIVER_TOWN}, ${ROBERTSON}, 'county');
			INSERT INTO ancestors VALUES (${BORDER_SLIVER_TOWN}, ${TENNESSEE}, 'region');
			INSERT INTO ancestors VALUES (${BORDER_SLIVER_TOWN}, ${US_COUNTRY}, 'country');
		`)

		const polyJSON = (minLon: number, minLat: number, maxLon: number, maxLat: number) =>
			stringifyJSON(rectanglePolygon(minLon, minLat, maxLon, maxLat))

		using poly = new DatabaseClient<PolygonDatabase>(boundaries)
		await createPolygonsTable(poly)
		const insPoly = poly.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)")

		// Robertson spans [-87.1, -86.65] and Sumner spans [-86.66, -86.2] with a 0.01-degree border overlap.
		// Simpson (KY) overlaps Robertson along the state line [36.65, 36.70].
		insPoly.run(ROBERTSON, polyJSON(-87.1, 36.3, -86.65, 36.7))
		insPoly.run(SUMNER, polyJSON(-86.66, 36.3, -86.2, 36.7))
		insPoly.run(SIMPSON_KY, polyJSON(-86.8, 36.65, -86.4, 36.9))
		// White House spans 58.8% in Robertson and 41.2% exclusively in Sumner.
		insPoly.run(WHITE_HOUSE, polyJSON(-86.71, 36.43, -86.608, 36.51))
		// Orlinda lies inside Robertson despite raw overlap with Sumner and Simpson (KY).
		insPoly.run(BORDER_SLIVER_TOWN, polyJSON(-86.7, 36.58, -86.65, 36.66))

		const withoutBounds = await buildCandidateTable({ input, output: outputWithoutBounds })
		expect(withoutBounds.secondaryCountyPlaces).toBeNull()
		expect(withoutBounds.secondaryCountyRows).toBeNull()

		const withBounds = await buildCandidateTable({ input, output: outputWithBounds, boundaries })
		expect(withBounds.secondaryCountyPlaces).toBe(1)
		expect(withBounds.secondaryCountyRows).toBe(1)

		using built = new DatabaseClient<WOFDatabase>(outputWithBounds, { readOnly: true })
		using lk = new WOFCandidateTableLookup({ databasePath: outputWithBounds })

		// White House keeps Robertson first (depth=1, is_primary=1) despite Sumner's lower id.
		// Sumner appears second at depth=2 with is_primary=0.
		const rawRows = allRows<{ depth: number; parent_spr_id: number; is_primary: number }>(
			built.prepare(
				`SELECT depth, parent_spr_id, is_primary FROM ${CANDIDATE_ANCESTOR_TABLE} WHERE spr_id = ? ORDER BY depth ASC`
			),
			WHITE_HOUSE
		)

		expect(rawRows).toEqual([
			{ depth: 1, parent_spr_id: ROBERTSON, is_primary: 1 },
			{ depth: 2, parent_spr_id: SUMNER, is_primary: 0 },
			{ depth: 3, parent_spr_id: TENNESSEE, is_primary: 1 },
			{ depth: 4, parent_spr_id: US_COUNTRY, is_primary: 1 },
		])

		expect(lk.ancestors!(WHITE_HOUSE)).toEqual([
			{ id: ROBERTSON, placetype: "county", name: "Robertson", isPrimary: true },
			{ id: SUMNER, placetype: "county", name: "Sumner", isPrimary: false },
			{ id: TENNESSEE, placetype: "region", name: "Tennessee" },
			{ id: US_COUNTRY, placetype: "country", name: "United States" },
		])

		// Border sliver and cross-state overlap stay strictly single-county with no isPrimary clutter.
		expect(lk.ancestors!(BORDER_SLIVER_TOWN)).toEqual([
			{ id: ROBERTSON, placetype: "county", name: "Robertson" },
			{ id: TENNESSEE, placetype: "region", name: "Tennessee" },
			{ id: US_COUNTRY, placetype: "country", name: "United States" },
		])

		// findPlace preserves primary county as parent_id and accepts containment under the secondary county.
		const unqualified = await lk.findPlace({ text: "White House", placetype: "locality", country: "US" })
		expect(unqualified[0]?.id).toBe(WHITE_HOUSE)
		expect(unqualified[0]?.parent_id).toBe(ROBERTSON)

		const qualifiedBySumner = await lk.findPlace({
			text: "White House",
			placetype: "locality",
			country: "US",
			parentQualifierID: SUMNER,
		})

		expect(qualifiedBySumner[0]?.id).toBe(WHITE_HOUSE)
		expect(qualifiedBySumner[0]?.containedByQualifier).toBe(true)

		// Interval tree still anchors on the primary county (Robertson), while closure rows cover Sumner.
		expect(intervalContains(intervalOf(built, ROBERTSON)!, intervalOf(built, WHITE_HOUSE)!)).toBe(true)
		expect(intervalContains(intervalOf(built, SUMNER)!, intervalOf(built, WHITE_HOUSE)!)).toBe(false)

		// Reproduces #2128: Portland Rd lives in Sumner County 47165 while Robertson omits it.
		const streetsByCounty = new Map<number, ReadonlySet<string>>([
			[ROBERTSON, new Set(["highway 76", "wilkinson lane"])],
			[SUMNER, new Set(["portland road", "tyree springs road"])],
		])

		const countyIDs = lk.ancestors!(WHITE_HOUSE)
			.filter((a) => a.placetype === "county")
			.map((a) => Number(a.id))

		expect(countyIDs).toEqual([ROBERTSON, SUMNER])
		expect(countyIDs.some((cid) => streetsByCounty.get(cid)?.has("portland road"))).toBe(true)

		// A legacy candidate_ancestor table lacking `is_primary` returns ancestors without it.
		const legacyPath = scratch.path("multi-county-legacy.db")
		await copyFileTo(outputWithBounds, legacyPath)
		using legacyPatch = new DatabaseClient<WOFDatabase>(legacyPath)

		legacyPatch.exec(`
			CREATE TABLE candidate_ancestor_legacy (
				spr_id INTEGER NOT NULL,
				depth INTEGER NOT NULL,
				parent_spr_id INTEGER NOT NULL,
				parent_placetype_id INTEGER NOT NULL,
				parent_name TEXT NOT NULL,
				parent_name_key TEXT NOT NULL,
				PRIMARY KEY (spr_id, depth)
			) WITHOUT ROWID;
			INSERT INTO candidate_ancestor_legacy
				SELECT spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key
				FROM ${CANDIDATE_ANCESTOR_TABLE};
			DROP TABLE ${CANDIDATE_ANCESTOR_TABLE};
			ALTER TABLE candidate_ancestor_legacy RENAME TO ${CANDIDATE_ANCESTOR_TABLE};
		`)

		legacyPatch.destroy()

		using legacyLookup = new WOFCandidateTableLookup({ databasePath: legacyPath })

		expect(legacyLookup.ancestors!(WHITE_HOUSE)).toEqual([
			{ id: ROBERTSON, placetype: "county", name: "Robertson" },
			{ id: SUMNER, placetype: "county", name: "Sumner" },
			{ id: TENNESSEE, placetype: "region", name: "Tennessee" },
			{ id: US_COUNTRY, placetype: "country", name: "United States" },
		])

		// A boundaries database missing the `polygons` table fails explicitly rather than reading as zero overlaps.
		const badBounds = scratch.path("bad-polygons.db")
		using badDB = new DatabaseClient<WOFDatabase>(badBounds)
		badDB.exec("CREATE TABLE other (id INTEGER PRIMARY KEY)")
		badDB.destroy()

		await expect(
			buildCandidateTable({ input, output: scratch.path("bad-out.db"), boundaries: badBounds })
		).rejects.toThrow(/has no `polygons` table/u)
	})

	test("preserves region and country ancestors when a metropolis overlaps more than MAX_ANCESTOR_DEPTH counties", async () => {
		const input = scratch.path("megacity-admin.db")
		const boundaries = scratch.path("megacity-polygons.db")
		const output = scratch.path("megacity-candidate.db")

		const KR_COUNTRY = 85_632_231
		const SEOUL_REGION = 85_673_185
		const SEOUL_LOCALITY = 102_026_327
		const FIRST_COUNTY = 890_470_000
		const COUNTY_COUNT = 20

		using admin = new DatabaseClient<WOFDatabase>(input)

		admin.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

			INSERT INTO spr VALUES (${KR_COUNTRY}, -1, 'South Korea', 'country', 'KR', 36.5, 127.8, 33.0, 124.5, 38.6, 130.9, 1, 0);
			INSERT INTO spr VALUES (${SEOUL_REGION}, ${KR_COUNTRY}, 'Seoul', 'region', 'KR', 37.56, 126.98, 37.4, 126.7, 37.7, 127.2, 1, 0);
			INSERT INTO spr VALUES (${SEOUL_LOCALITY}, ${FIRST_COUNTY}, 'Seoul', 'locality', 'KR', 37.56, 126.98, 37.45, 126.8, 37.65, 127.2, 1, 0);
			INSERT INTO place_population VALUES (${SEOUL_LOCALITY}, 10349312);

			INSERT INTO ancestors VALUES (${SEOUL_REGION}, ${KR_COUNTRY}, 'country');
			INSERT INTO ancestors VALUES (${SEOUL_LOCALITY}, ${FIRST_COUNTY}, 'county');
			INSERT INTO ancestors VALUES (${SEOUL_LOCALITY}, ${SEOUL_REGION}, 'region');
			INSERT INTO ancestors VALUES (${SEOUL_LOCALITY}, ${KR_COUNTRY}, 'country');
		`)

		const insSPR = admin.prepare("INSERT INTO spr VALUES (?, ?, ?, 'county', 'KR', 37.55, ?, 37.45, ?, 37.65, ?, 1, 0)")

		const insAnc = admin.prepare("INSERT INTO ancestors VALUES (?, ?, ?)")

		using poly = new DatabaseClient<PolygonDatabase>(boundaries)
		await createPolygonsTable(poly)
		const insPoly = poly.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)")

		insPoly.run(SEOUL_LOCALITY, stringifyJSON(rectanglePolygon(126.8, 37.45, 127.2, 37.65)))

		const sliceWidth = 0.4 / COUNTY_COUNT

		for (let i = 0; i < COUNTY_COUNT; i++) {
			const cid = FIRST_COUNTY + i
			const minLon = 126.8 + i * sliceWidth
			const maxLon = minLon + sliceWidth
			const midLon = (minLon + maxLon) / 2

			insSPR.run(cid, SEOUL_REGION, `Gu-${i}`, midLon, minLon, maxLon)
			insAnc.run(cid, SEOUL_REGION, "region")
			insAnc.run(cid, KR_COUNTRY, "country")
			insPoly.run(cid, stringifyJSON(rectanglePolygon(minLon, 37.45, maxLon, 37.65)))
		}

		await buildCandidateTable({ input, output, boundaries })

		using lk = new WOFCandidateTableLookup({ databasePath: output })
		const chain = lk.ancestors!(SEOUL_LOCALITY)

		expect(chain).toHaveLength(16)
		expect(chain[0]).toEqual({ id: FIRST_COUNTY, placetype: "county", name: "Gu-0", isPrimary: true })
		expect(chain.some((a) => a.id === SEOUL_REGION && a.placetype === "region")).toBe(true)
		expect(chain.at(-1)).toEqual({ id: KR_COUNTRY, placetype: "country", name: "South Korea" })
	})

	test("repairs mojibake, conflated parents, country-less localities, MN kh variants, KY postal islands, and CL populations end to end", async () => {
		const input = scratch.path("s42-fixes-admin.db")
		const output = scratch.path("s42-fixes-candidate.db")

		using admin = new DatabaseClient<WOFDatabase>(input)

		admin.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
			CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);

			-- RS: Niµ mojibake + conflated Palilula (1108810015) under Grad Beograd (85688279)
			INSERT INTO spr VALUES (85633755, -1, 'Serbia', 'country', 'RS', 44.0, 21.0, 42.2, 18.8, 46.2, 23.0, 1, 0);
			INSERT INTO spr VALUES (85688279, 85633755, 'Grad Beograd', 'region', 'RS', 44.67, 20.41, 44.26, 19.98, 45.10, 20.85, 1, 0);
			INSERT INTO spr VALUES (85688285, 85633755, 'Nišavski upravni okrug', 'region', 'RS', 43.34, 21.94, 43.06, 21.46, 43.82, 22.35, 1, 0);
			INSERT INTO spr VALUES (1108810015, 85688279, 'Palilula', 'localadmin', 'RS', 44.92, 20.45, 43.23, 20.29, 45.10, 21.98, 1, 0);
			INSERT INTO spr VALUES (101911139, 1108810015, 'Ni\u00B5', 'locality', 'RS', 43.31274, 21.875424, 43.28, 21.85, 43.33, 21.96, 1, 0);
			INSERT INTO place_population VALUES (101911139, 250000);
			INSERT INTO ancestors VALUES (85688279, 85633755, 'country');
			INSERT INTO ancestors VALUES (85688285, 85633755, 'country');
			INSERT INTO ancestors VALUES (1108810015, 85688279, 'region');
			INSERT INTO ancestors VALUES (1108810015, 85633755, 'country');
			INSERT INTO ancestors VALUES (101911139, 1108810015, 'localadmin');
			INSERT INTO ancestors VALUES (101911139, 85688279, 'region');
			INSERT INTO ancestors VALUES (101911139, 85633755, 'country');

			-- UG: Wakiso (890433275) misparented under Busiro (1092074461) -> Bugiri (85679975) -> Eastern Region
			INSERT INTO spr VALUES (85632625, -1, 'Uganda', 'country', 'UG', 1.37, 32.29, -1.48, 29.57, 4.23, 35.04, 1, 0);
			INSERT INTO spr VALUES (9895094866, 85632625, 'Central Region', 'macroregion', 'UG', 0.5, 32.5, -1.0, 31.0, 1.5, 33.5, 1, 0);
			INSERT INTO spr VALUES (9895094867, 85632625, 'Eastern Region', 'macroregion', 'UG', 0.5, 33.8, -1.0, 33.0, 2.0, 35.0, 1, 0);
			INSERT INTO spr VALUES (85679879, 9895094866, 'Wakiso', 'region', 'UG', 0.48, 32.57, -0.15, 32.19, 0.59, 32.69, 1, 0);
			INSERT INTO spr VALUES (85679975, 9895094867, 'Bugiri', 'region', 'UG', -0.17, 33.82, -1.0, 33.61, 0.73, 33.98, 1, 0);
			INSERT INTO spr VALUES (1092074461, 85679975, 'Busiro', 'county', 'UG', -0.17, 33.82, -1.0, 32.19, 0.73, 33.98, 1, 0);
			INSERT INTO spr VALUES (890433275, 1092074461, 'Wakiso', 'locality', 'UG', 0.40444, 32.45944, 0.40444, 32.45944, 0.40444, 32.45944, 1, 0);
			INSERT INTO place_population VALUES (890433275, 20530);
			INSERT INTO ancestors VALUES (85679879, 9895094866, 'macroregion');
			INSERT INTO ancestors VALUES (85679879, 85632625, 'country');
			INSERT INTO ancestors VALUES (85679975, 9895094867, 'macroregion');
			INSERT INTO ancestors VALUES (85679975, 85632625, 'country');
			INSERT INTO ancestors VALUES (890433275, 1092074461, 'county');
			INSERT INTO ancestors VALUES (890433275, 85679975, 'region');
			INSERT INTO ancestors VALUES (890433275, 9895094867, 'macroregion');
			INSERT INTO ancestors VALUES (890433275, 85632625, 'country');

			-- KY: country present, West Bay (421173021) has only self row in ancestors, islands absent
			INSERT INTO spr VALUES (9000003580718, -1, 'Cayman Islands', 'country', 'KY', 19.5, -80.67, 19.26, -81.43, 19.76, -79.72, 1, 0);
			INSERT INTO spr VALUES (421173021, -1, 'West Bay', 'locality', 'KY', 19.38, -81.39, 19.37, -81.40, 19.39, -81.38, 1, 0);
			INSERT INTO place_population VALUES (421173021, 10768);
			INSERT INTO ancestors VALUES (421173021, 421173021, 'locality');

			-- MN: Ulaanbaatar Bayanzu'rx (1092034375) vs Hövsgöl Bayanzu'rx (1092034423)
			INSERT INTO spr VALUES (85632439, -1, 'Mongolia', 'country', 'MN', 46.8, 103.8, 41.5, 87.7, 52.2, 119.9, 1, 0);
			INSERT INTO spr VALUES (85674783, 85632439, 'Ulaanbaatar', 'region', 'MN', 47.97, 106.98, 47.3, 106.3, 48.3, 108.5, 1, 0);
			INSERT INTO spr VALUES (85674741, 85632439, 'Hövsgöl', 'region', 'MN', 50.3, 100.1, 48.2, 96.8, 52.1, 102.8, 1, 0);
			INSERT INTO spr VALUES (1092034375, 85674783, 'Bayanzu''rx', 'county', 'MN', 47.95, 107.17, 47.8, 106.9, 48.1, 107.4, 1, 0);
			INSERT INTO spr VALUES (1092034423, 85674741, 'Bayanzu''rx', 'county', 'MN', 50.26, 98.67, 50.0, 98.2, 50.6, 99.1, 1, 0);
			INSERT INTO ancestors VALUES (85674783, 85632439, 'country');
			INSERT INTO ancestors VALUES (85674741, 85632439, 'country');
			INSERT INTO ancestors VALUES (1092034375, 85674783, 'region');
			INSERT INTO ancestors VALUES (1092034375, 85632439, 'country');
			INSERT INTO ancestors VALUES (1092034423, 85674741, 'region');
			INSERT INTO ancestors VALUES (1092034423, 85632439, 'country');

			-- CL: Santiago Providencia (102017173, null pop) vs rural hamlet (8302626772440, pop 123)
			INSERT INTO spr VALUES (85633057, -1, 'Chile', 'country', 'CL', -35.7, -71.5, -56.0, -76.0, -17.5, -66.4, 1, 0);
			INSERT INTO spr VALUES (102017173, 85633057, 'Providencia', 'locality', 'CL', -33.43, -70.60, -33.44, -70.62, -33.42, -70.59, 1, 0);
			INSERT INTO spr VALUES (8302626772440, 85633057, 'Providencia', 'locality', 'CL', -35.40, -71.58, -35.41, -71.59, -35.39, -71.57, 1, 0);
			INSERT INTO place_population VALUES (8302626772440, 123);
			INSERT INTO ancestors VALUES (102017173, 85633057, 'country');
			INSERT INTO ancestors VALUES (8302626772440, 85633057, 'country');
		`)

		await buildCandidateTable({ input, output })

		using built = new DatabaseClient<WOFDatabase>(output, { readOnly: true })
		using lk = new WOFCandidateTableLookup({ databasePath: output })

		// RS Niš repaired from Niµ and reparented to Nišavski upravni okrug (not Grad Beograd)
		const nisHits = await lk.findPlace({ text: "Nis", country: "RS", placetype: "locality", limit: 5 })
		expect(nisHits[0]?.id).toBe(101_911_139)
		expect(nisHits[0]?.name).toBe("Niš")
		expect(lk.ancestors!(101_911_139).map((a) => a.id)).toEqual([85_688_285, 85_633_755])

		const nisRegion = getRow<{ region_id: number }>(
			built.prepare("SELECT region_id FROM candidate WHERE spr_id = 101911139 AND is_primary = 1")
		)

		expect(nisRegion?.region_id).toBe(85_688_285)

		// UG Wakiso reparented to region Wakiso -> Central Region -> Uganda
		expect(lk.ancestors!(890_433_275).map((a) => a.id)).toEqual([85_679_879, 9_895_094_866, 85_632_625])

		const wakisoRegion = getRow<{ region_id: number }>(
			built.prepare("SELECT region_id FROM candidate WHERE spr_id = 890433275 AND is_primary = 1")
		)

		expect(wakisoRegion?.region_id).toBe(85_679_879)

		// KY West Bay receives country fallback and Grand Cayman / Cayman Brac resolve under KY
		expect(lk.ancestors!(421_173_021)).toEqual([
			{ id: 9_000_003_580_718, placetype: "country", name: "Cayman Islands" },
		])

		const grandCayman = await lk.findPlace({ text: "Grand Cayman", country: "KY", placetype: "region", limit: 5 })
		expect(grandCayman[0]?.name).toBe("Grand Cayman")

		expect(lk.ancestors!(Number(grandCayman[0]!.id))).toEqual([
			{ id: 9_000_003_580_718, placetype: "country", name: "Cayman Islands" },
		])

		const caymanBrac = await lk.findPlace({ text: "Cayman Brac", country: "KY", placetype: "region", limit: 5 })
		expect(caymanBrac[0]?.name).toBe("Cayman Brac")

		// MN Bayanzurkh matches Ulaanbaatar duureg (1092034375) ahead of Hövsgöl (1092034423)
		const mnHits = await lk.findPlace({ text: "Bayanzurkh", country: "MN", placetype: "county", limit: 5 })
		expect(mnHits[0]?.id).toBe(1_092_034_375)
		expect(lk.ancestors!(1_092_034_375).map((a) => a.id)).toEqual([85_674_783, 85_632_439])

		// CL Providencia Santiago (102017173) outranks rural hamlet (8302626772440)
		const clHits = await lk.findPlace({ text: "Providencia", country: "CL", placetype: "locality", limit: 5 })
		expect(clHits[0]?.id).toBe(102_017_173)
	})
})
