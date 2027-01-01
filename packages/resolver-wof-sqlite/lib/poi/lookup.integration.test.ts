// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for {@link POILookup} — the Node reader over `poi.db` (spec §3.4).
 *
 *   Builds a tiny fixture straight against the layer schema
 *   (`poi` + `poi_category_codes` + the `poi_search` FTS5 table): 3 cafes at increasing
 *   distance from a Springfield, IL center, one branded McDonald's (`Q38076`),
 *   seven rows clustered ~280 km away in Chicago (a distinct res-9 cell far outside the
 *   default ring budget, including the only `museum`-category rows in the fixture),
 *   and one uncategorized row with the name "Pier 39" for the FTS name path.
 *   All twelve rows land in the final `poi` table via typed Kysely inserts.
 *
 *   The builder owns the `poi_stage` mirror.
 *   This test exercises the reader's table.
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { haversine, shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToLatLng, gridRingUnsafe, latLngToCell } from "@sister.software/h3"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { normalizeLocalityForKey } from "#labels/street"
import {
	POI_H3_RESOLUTION,
	POILookup,
	createPOIBrandIndex,
	createPOINameKeyIndex,
	createPOISearchFTS,
	createPOIStagingTables,
	createPOITable,
	type POIDatabase,
} from "#poi"

const SPRINGFIELD = { latitude: 39.7817, longitude: -89.6501 }

/**
 * Every fixture row's h3_cell is computed here, with the H3 library, from its own lat/lon — never hardcoded.
 */
function cellFor(latitude: number, longitude: number): number {
	const full = latLngToCell(latitude, longitude, POI_H3_RESOLUTION)

	return shortCellToInt(full)
}

interface FixtureRow {
	name: string
	/**
	 * Poi-taxonomy category string, or `null` for an uncategorized row (category_id 0).
	 */
	category: string | null
	brandWikidata: string | null
	latitude: number
	longitude: number
	country?: string
	confidence?: number
	gersID?: string | null
	street?: string | null
}

const CATEGORY_IDS: Record<string, number> = { cafe: 1, fast_food: 2, museum: 3, supermarket: 4, trail: 5 }

// A sparse-category instance placed at exactly gridDistance 13 from the Springfield
// origin cell — the nm-04 boundary.
// A res-9 disk of radius r covers gridDistance ≤ r.
// The reader's loop over `maxRings` rings covers gridDistance ≤ `maxRings - 1`, so this
// cell first appears at maxRings 14 and is missed by the old 12-ring default (covers ≤ 11).
// The coordinate is derived from H3 (a real ring-13 cell's center), never hardcoded —
// same discipline as `cellFor`.
// This mirrors "hiking trail near Marseille", whose nearest `trail` sits at
// gridDistance 13 (~3.9 km) in the real poi.db.
const TRAIL_GRID_DISTANCE = 13
const SPRINGFIELD_ORIGIN = latLngToCell(SPRINGFIELD.latitude, SPRINGFIELD.longitude, POI_H3_RESOLUTION)
const [TRAIL_LAT, TRAIL_LNG] = cellToLatLng(gridRingUnsafe(SPRINGFIELD_ORIGIN, TRAIL_GRID_DISTANCE)[0]!)

const TRAIL_SPARSE: FixtureRow = {
	name: "Ridge Trail",
	category: "trail",
	brandWikidata: null,
	latitude: TRAIL_LAT,
	longitude: TRAIL_LNG,
}

// 3 cafes near Springfield, increasing distance.
const CAFE_ALPHA: FixtureRow = {
	name: "Cafe Alpha",
	category: "cafe",
	brandWikidata: null,
	latitude: 39.782,
	longitude: -89.6501,
	gersID: "08f2836a5411a2ff0300b0a0a0a0a0a0",
}

const CAFE_BETA: FixtureRow = {
	name: "Cafe Beta",
	category: "cafe",
	brandWikidata: null,
	latitude: 39.785,
	longitude: -89.6501,
}

const CAFE_GAMMA: FixtureRow = {
	name: "Cafe Gamma",
	category: "cafe",
	brandWikidata: null,
	latitude: 39.79,
	longitude: -89.6501,
}

// 1 branded fast-food row, near Springfield (McDonald's, Q38076).
const MCDONALDS: FixtureRow = {
	name: "McDonald's",
	category: "fast_food",
	brandWikidata: "Q38076",
	latitude: 39.781,
	longitude: -89.651,
}

// A second McDonald's (same Q38076) ~280 km away in Chicago — far outside the default ~4 km ring budget.
// The brand path is a brand-wide fetch (no k-ring), so both must surface,
// distance-sorted (Springfield one first).
const MCDONALDS_CHICAGO: FixtureRow = {
	name: "McDonald's (Loop)",
	category: "fast_food",
	brandWikidata: "Q38076",
	latitude: 41.8805,
	longitude: -87.6299,
}

// Costco (Q715583): one near Springfield, one ~2,800 km away in San Francisco.
// The SF one is past the 500 km sanity radius, so a Costco brand search from
// Springfield returns only the near one.
const COSTCO_NEAR: FixtureRow = {
	name: "Costco Springfield",
	category: "supermarket",
	brandWikidata: "Q715583",
	latitude: 39.783,
	longitude: -89.652,
}

const COSTCO_FAR: FixtureRow = {
	name: "Costco SF",
	category: "supermarket",
	brandWikidata: "Q715583",
	latitude: 37.7749,
	longitude: -122.4194,
}

// 7 rows ~280 km away in Chicago — a distinct res-9 cell, well outside the default ~4 km ring budget.
// Includes the fixture's only `museum` rows, so a museum search from Springfield must come back empty.
const CHICAGO_ROWS: FixtureRow[] = [
	{ name: "Windy City Cafe", category: "cafe", brandWikidata: null, latitude: 41.8781, longitude: -87.6298 },
	{ name: "Loop Cafe", category: "cafe", brandWikidata: null, latitude: 41.88, longitude: -87.63 },
	{ name: "Chicago Burger Co", category: "fast_food", brandWikidata: null, latitude: 41.879, longitude: -87.628 },
	{ name: "Speedy Fries", category: "fast_food", brandWikidata: null, latitude: 41.877, longitude: -87.632 },
	{ name: "Art Institute", category: "museum", brandWikidata: null, latitude: 41.8796, longitude: -87.6237 },
	{ name: "Field Museum", category: "museum", brandWikidata: null, latitude: 41.8663, longitude: -87.6169 },
	{ name: "Shedd Wing", category: "museum", brandWikidata: null, latitude: 41.8676, longitude: -87.6153 },
]

// 1 uncategorized row with a name, unrelated location — the FTS name-path fixture.
const PIER_39: FixtureRow = {
	name: "Pier 39",
	category: null,
	brandWikidata: null,
	latitude: 37.8087,
	longitude: -122.4098,
	street: "Beach Street",
}

// A 35-row chain exceeds the default limit of 20 or 24.
// This exercises exact `name_key` hydration plus distance sorting before slicing.
const BRISTOL_CENTER = { latitude: 36.6003, longitude: -82.1938 }

const FOOD_CITY_ROWS: FixtureRow[] = [
	...Array.from({ length: 34 }, (_, index) => ({
		name: "Food City",
		category: "supermarket",
		brandWikidata: null,
		latitude: 35.1 + index * 0.05,
		longitude: -84 - index * 0.05,
		country: "US",
		confidence: 0.99,
	})),
	{
		name: "Food City",
		category: "supermarket",
		brandWikidata: null,
		latitude: 36.6003,
		longitude: -82.19377,
		country: "US",
		confidence: 0.95,
		street: "1320 Euclid Avenue",
	},
]

// Cross-country exact twins: country pushdown must select the GB row without truncation.
const GREEK_TWINS: FixtureRow[] = [
	...Array.from({ length: 12 }, (_, index) => ({
		name: "It's All Greek to Me",
		category: "cafe",
		brandWikidata: null,
		latitude: 33.4 + index * 0.1,
		longitude: -111.9 + index * 0.1,
		country: "US",
		confidence: 0.99,
	})),
	{
		name: "It's All Greek To Me",
		category: "cafe",
		brandWikidata: null,
		latitude: 52.2577,
		longitude: -113.8133,
		country: "CA",
		confidence: 0.99,
	},
	{
		name: "It's All Greek to Me",
		category: "cafe",
		brandWikidata: null,
		latitude: 51.5172,
		longitude: -0.1726,
		country: "GB",
		confidence: 0.98,
		street: "110 Paddington Street",
	},
]

const ALL_ROWS = [
	CAFE_ALPHA,
	CAFE_BETA,
	CAFE_GAMMA,
	MCDONALDS,
	MCDONALDS_CHICAGO,
	COSTCO_NEAR,
	COSTCO_FAR,
	...CHICAGO_ROWS,
	TRAIL_SPARSE,
	PIER_39,
	...FOOD_CITY_ROWS,
	...GREEK_TWINS,
]

async function buildFixture(path: PathBuilderLike): Promise<void> {
	using kdb = new DatabaseClient<POIDatabase>(path)

	await createPOITable(kdb)
	// `createPOIStagingTables` also creates `poi_stage` — unused here, but the category-codes
	// dictionary lives alongside it and there's no builder that creates only that table.
	await createPOIStagingTables(kdb)
	createPOISearchFTS(kdb)

	for (const [category, id] of Object.entries(CATEGORY_IDS)) {
		await kdb.insertInto("poi_category_codes").values({ id, category }).execute()
	}

	let rowidKey = 1

	for (const row of ALL_ROWS) {
		const categoryID = row.category ? (CATEGORY_IDS[row.category] ?? 0) : 0
		const confidence = row.confidence ?? 0.9
		const nameKey = normalizeLocalityForKey(row.name)
		const h3Cell = cellFor(row.latitude, row.longitude)

		await kdb
			.insertInto("poi")
			.values({
				h3_cell: h3Cell,
				category_id: categoryID,
				neg_rank: 1 - confidence,
				rowid_key: rowidKey++,
				name: row.name,
				name_key: nameKey,
				brand_wikidata: row.brandWikidata,
				latitude: row.latitude,
				longitude: row.longitude,
				country: row.country ?? "US",
				confidence,
				gers_id: row.gersID ?? null,
				street: row.street ?? null,
			})
			.execute()

		kdb.prepare(`INSERT INTO poi_search (name, name_key, h3_cell) VALUES (?, ?, ?)`).run(row.name, nameKey, h3Cell)
	}

	// Index-after-load: builders create the name_key + brand_wikidata indexes after the bulk materialize.
	await createPOINameKeyIndex(kdb)
	await createPOIBrandIndex(kdb)
}

let scratch: TemporaryDirectory
let dbPath: PathBuilder

// Every test reads the fixture: `POILookup` opens it read-only through `SQLiteLookup`,
// and the index checks open their own read-only client, so one build serves the file.
beforeAll(async () => {
	scratch = await temporaryDirectory("mailwoman-poi-lookup-")
	dbPath = scratch.path("poi.db")
	await buildFixture(dbPath)
})

afterAll(async () => {
	await scratch[Symbol.asyncDispose]()
})

describe("POILookup", () => {
	test("category search returns cafes nearest-first with distanceM ascending", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ categoryIDs: ["cafe"], center: SPRINGFIELD, limit: 10 })
		expect(hits.map((h) => h.name)).toEqual(["Cafe Alpha", "Cafe Beta", "Cafe Gamma"])
		expect(hits[0]!.distanceM).toBeLessThan(hits[1]!.distanceM!)
		expect(hits[1]!.distanceM).toBeLessThan(hits[2]!.distanceM!)
		// gers_id round-trips: Cafe Alpha was seeded with one, the others with null.
		expect(hits[0]!.gersID).toBe(CAFE_ALPHA.gersID)
		expect(hits[1]!.gersID).toBeNull()

		// Sanity: the app-level distance matches a plain haversine of the same pair.
		expect(hits[0]!.distanceM).toBeCloseTo(
			haversine(SPRINGFIELD.latitude, SPRINGFIELD.longitude, CAFE_ALPHA.latitude, CAFE_ALPHA.longitude) * 1000,
			0
		)
	})

	test("brand search finds the QID rows (category unconstrained), nearest-first", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ brandWikidata: "Q38076", center: SPRINGFIELD })
		// Both Q38076 rows surface: the near Springfield one and the ~280 km Chicago one.
		// The brand path is a brand-wide fetch rather than a k-ring walk, so the Chicago
		// row (far outside the ~4 km ring budget) is reached.
		expect(hits.map((h) => h.name)).toEqual(["McDonald's", "McDonald's (Loop)"])
		expect(hits.every((h) => h.brandWikidata === "Q38076")).toBe(true)
		expect(hits[0]!.categoryID).toBe("fast_food")
		expect(hits[0]!.distanceM).toBeLessThan(hits[1]!.distanceM!)
	})

	test("brand search drops instances past the 500 km sanity radius", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ brandWikidata: "Q715583", center: SPRINGFIELD })
		expect(hits.map((h) => h.name)).toEqual(["Costco Springfield"])
	})

	test("a brand QID with no rows returns [] cleanly", () => {
		using lk = new POILookup({ databasePath: dbPath })

		expect(lk.search({ brandWikidata: "Q00000000", center: SPRINGFIELD })).toEqual([])
	})

	test("name FTS finds 'Pier 39' with no center required", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ name: "Pier 39" })
		expect(hits.some((h) => h.name === "Pier 39")).toBe(true)
		const pier = hits.find((h) => h.name === "Pier 39")!
		expect(pier.categoryID).toBeNull()
		expect(pier.distanceM).toBeNull()
	})

	test("name FTS still sorts by distance when a center is given", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ name: "Cafe", center: SPRINGFIELD })
		// Every row labeled "Cafe" matches (Alpha/Beta/Gamma near, Windy City/Loop Cafe far) — near ones first.
		expect(hits[0]!.distanceM).toBeLessThanOrEqual(hits.at(-1)!.distanceM!)
	})

	test("category/brand search without a center throws", () => {
		using lk = new POILookup({ databasePath: dbPath })

		expect(() => lk.search({ categoryIDs: ["cafe"] })).toThrow(/center/)
		expect(() => lk.search({ brandWikidata: "Q38076" })).toThrow(/center/)
	})

	test("limit is respected", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ categoryIDs: ["cafe"], center: SPRINGFIELD, limit: 2 })
		expect(hits).toHaveLength(2)
		expect(hits.map((h) => h.name)).toEqual(["Cafe Alpha", "Cafe Beta"])
	})

	test("a category with no rows within maxRings returns []", () => {
		using lk = new POILookup({ databasePath: dbPath })

		expect(lk.search({ categoryIDs: ["museum"], center: SPRINGFIELD })).toEqual([])
	})

	test("sparse category: the default budget reaches a gridDistance-13 instance the old 12-ring budget missed (nm-04)", () => {
		using lk = new POILookup({ databasePath: dbPath })

		expect(lk.search({ categoryIDs: ["trail"], center: SPRINGFIELD }).map((h) => h.name)).toEqual(["Ridge Trail"])
		// The old 12-ring budget (covers gridDistance ≤ 11) doesn't.
		// This is the exact boundary miss nm-04 exposed.
		expect(lk.search({ categoryIDs: ["trail"], center: SPRINGFIELD, maxRings: 12 })).toEqual([])
		// It first appears at maxRings 14 (disk radius 13) — the bare threshold the default clears with 2 rings of margin.
		expect(lk.search({ categoryIDs: ["trail"], center: SPRINGFIELD, maxRings: 13 })).toEqual([])

		expect(lk.search({ categoryIDs: ["trail"], center: SPRINGFIELD, maxRings: 14 }).map((h) => h.name)).toEqual([
			"Ridge Trail",
		])
	})

	test("categoryIDs fan-out unions rows across every resolved leaf, nearest-first", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ categoryIDs: ["cafe", "fast_food"], center: SPRINGFIELD, limit: 10 })
		expect(new Set(hits.map((h) => h.name))).toEqual(new Set(["Cafe Alpha", "Cafe Beta", "Cafe Gamma", "McDonald's"]))

		for (let i = 1; i < hits.length; i++) {
			expect(hits[i]!.distanceM).toBeGreaterThanOrEqual(hits[i - 1]!.distanceM!)
		}
	})

	test("categoryIDs skips leaves the dictionary doesn't carry, keeping the resolvable ones", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ categoryIDs: ["cafe", "zoo"], center: SPRINGFIELD, limit: 10 })
		expect(hits.map((h) => h.name)).toEqual(["Cafe Alpha", "Cafe Beta", "Cafe Gamma"])
	})

	test("categoryIDs with no resolvable leaf is a clean miss, not a throw", () => {
		using lk = new POILookup({ databasePath: dbPath })

		expect(lk.search({ categoryIDs: ["zoo", "aquarium"], center: SPRINGFIELD })).toEqual([])
	})

	test("the name_key index exists (FTS-hydration path, not a full table scan)", () => {
		using raw = new DatabaseClient<POIDatabase>(dbPath, { readOnly: true })

		const found = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get("poi_name_key")
		expect(found).toBeDefined()
	})

	test("the brand_wikidata partial index exists (brand-wide fetch, not a full table scan)", () => {
		using raw = new DatabaseClient<POIDatabase>(dbPath, { readOnly: true })

		const found = raw
			.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
			.get("poi_brand_wikidata") as { sql: string } | undefined

		expect(found).toBeDefined()
		// partial: the DDL includes the `where brand_wikidata is not NULL` predicate.
		expect(found!.sql.toLowerCase()).toContain("where")
		expect(found!.sql.toLowerCase()).toContain("brand_wikidata")
	})

	test("name search hydrates exact name_key rows before distance sorting on >24-row chains", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ name: "Food City", center: BRISTOL_CENTER, country: "US", limit: 5 })

		expect(hits).toHaveLength(5)
		expect(hits[0]!.latitude).toBeCloseTo(36.6003, 4)
		expect(hits[0]!.longitude).toBeCloseTo(-82.19377, 4)
		expect(hits[0]!.street).toBe("1320 Euclid Avenue")
		expect(hits[0]!.distanceM!).toBeLessThan(20)
	})

	test("name search filters by country before slicing across cross-country twins", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const hits = lk.search({ name: "It's all greek to me", country: "gb", limit: 5 })

		expect(hits).toHaveLength(1)
		expect(hits[0]!.country).toBe("GB")
		expect(hits[0]!.latitude).toBeCloseTo(51.5172, 4)
		expect(hits[0]!.street).toBe("110 Paddington Street")
	})

	test("reads street when present and stays backward-compatible with legacy poi.db files lacking street", async () => {
		using current = new POILookup({ databasePath: dbPath })
		const pier = current.search({ name: "Pier 39" }).find((h) => h.name === "Pier 39")

		expect(pier?.street).toBe("Beach Street")

		const legacyPath = scratch.path("poi-legacy.db")

		{
			using kdb = new DatabaseClient<POIDatabase>(legacyPath)

			kdb.exec(`
				CREATE TABLE poi_category_codes (id INTEGER PRIMARY KEY, category TEXT UNIQUE);
				CREATE TABLE poi (
					h3_cell INTEGER NOT NULL,
					category_id INTEGER NOT NULL,
					neg_rank REAL NOT NULL,
					rowid_key INTEGER NOT NULL,
					name TEXT,
					name_key TEXT,
					brand_wikidata TEXT,
					latitude REAL NOT NULL,
					longitude REAL NOT NULL,
					country TEXT NOT NULL,
					confidence REAL NOT NULL,
					gers_id TEXT,
					PRIMARY KEY (h3_cell, category_id, neg_rank, rowid_key)
				) WITHOUT ROWID;
				CREATE INDEX poi_name_key ON poi (name_key);
				CREATE VIRTUAL TABLE poi_search USING fts5(name, name_key UNINDEXED, h3_cell UNINDEXED, tokenize = 'unicode61');
			`)

			const h3Cell = cellFor(PIER_39.latitude, PIER_39.longitude)
			const nameKey = normalizeLocalityForKey(PIER_39.name)

			kdb
				.prepare(
					"INSERT INTO poi (h3_cell, category_id, neg_rank, rowid_key, name, name_key, brand_wikidata, latitude, longitude, country, confidence, gers_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
				)
				.run(h3Cell, 0, 0.1, 1, PIER_39.name, nameKey, null, PIER_39.latitude, PIER_39.longitude, "US", 0.9, null)

			kdb
				.prepare("INSERT INTO poi_search (name, name_key, h3_cell) VALUES (?, ?, ?)")
				.run(PIER_39.name, nameKey, h3Cell)
		}

		using legacy = new POILookup({ databasePath: legacyPath })
		const hits = legacy.search({ name: "Pier 39" })

		expect(hits).toHaveLength(1)
		expect(hits[0]!.name).toBe("Pier 39")
		expect(hits[0]!.street).toBeUndefined()
	})

	test("exactOnly skips FTS5 partial matches and repeated center-varying searches re-sort cached rows accurately", () => {
		using lk = new POILookup({ databasePath: dbPath })

		// "Cafe" has no exact name_key row, so exactOnly returns empty while the full search finds Cafe Alpha/Beta/Gamma.
		expect(lk.search({ name: "Cafe", exactOnly: true })).toHaveLength(0)
		expect(lk.search({ name: "Cafe" }).length).toBeGreaterThanOrEqual(3)

		// Exact matches still return under exactOnly.
		const exactPier = lk.search({ name: "Pier 39", exactOnly: true })
		expect(exactPier.map((h) => h.name)).toEqual(["Pier 39"])

		// Repeated name searches with different centers return the nearest row for each center.
		const nearAlpha = lk.search({
			name: "Cafe",
			center: { latitude: CAFE_ALPHA.latitude, longitude: CAFE_ALPHA.longitude },
			limit: 1,
		})

		const nearBeta = lk.search({
			name: "Cafe",
			center: { latitude: CAFE_BETA.latitude, longitude: CAFE_BETA.longitude },
			limit: 1,
		})

		expect(nearAlpha[0]?.name).toBe("Cafe Alpha")
		expect(nearBeta[0]?.name).toBe("Cafe Beta")
	})

	test("searchDetailed scans bbox areas with exact pagination and totalMatched", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const page1 = lk.searchDetailed({
			categoryIDs: ["cafe"],
			center: SPRINGFIELD,
			bbox: { minLat: 39.77, maxLat: 39.8, minLon: -89.67, maxLon: -89.63 },
			limit: 2,
			offset: 0,
		})

		expect(page1.scope).toBe("bbox")
		expect(page1.totalMatched).toBe(3)
		expect(page1.truncated).toBe(true)
		expect(page1.hits.map((h) => h.name)).toEqual(["Cafe Alpha", "Cafe Beta"])

		const page2 = lk.searchDetailed({
			categoryIDs: ["cafe"],
			center: SPRINGFIELD,
			bbox: { minLat: 39.77, maxLat: 39.8, minLon: -89.67, maxLon: -89.63 },
			limit: 2,
			offset: 2,
		})

		expect(page2.scope).toBe("bbox")
		expect(page2.totalMatched).toBe(3)
		expect(page2.truncated).toBe(false)
		expect(page2.hits.map((h) => h.name)).toEqual(["Cafe Gamma"])
	})

	test("searchDetailed respects explicit radiusM filtering", () => {
		using lk = new POILookup({ databasePath: dbPath })

		const close = lk.searchDetailed({
			categoryIDs: ["cafe"],
			center: SPRINGFIELD,
			radiusM: 500,
			limit: 10,
		})

		expect(close.scope).toBe("radius")
		expect(close.hits.map((h) => h.name)).toEqual(["Cafe Alpha", "Cafe Beta"])
		expect(close.truncated).toBe(false)
	})

	test("Disposable: Symbol.dispose closes the lookup", () => {
		const lk = new POILookup({ databasePath: dbPath })
		lk[Symbol.dispose]()
		expect(() => lk.search({ name: "Pier 39" })).toThrow(/statement has been finalized/)
	})
})
