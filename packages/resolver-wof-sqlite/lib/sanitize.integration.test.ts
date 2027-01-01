// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for the FTS5 sanitizer, driven directly against an in-memory `place_search` FTS5 index.
 */

import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { buildPlaceSearchFTS } from "#fts"
import { sanitizeFTSQuery } from "#fts/query"
import type { WOFPlacetype } from "#lookup/types"
import type { WOFDatabase } from "#schema"

function buildFixtureDB(): DatabaseClient<WOFDatabase> {
	const db = DatabaseClient.temp<WOFDatabase>()

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE names (rowid INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER, language TEXT, name TEXT);
		CREATE TABLE ancestors (rowid INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
		INSERT INTO spr VALUES (1, NULL, '62701', 'postalcode', 'US', 39.80, -89.65, 39.78, 39.82, -89.67, -89.63, -1, 0);
		INSERT INTO spr VALUES (2, NULL, '62702', 'postalcode', 'US', 39.82, -89.63, 39.80, 39.84, -89.65, -89.61, -1, 0);
		INSERT INTO spr VALUES (3, NULL, '62721', 'postalcode', 'US', 39.78, -89.66, 39.76, 39.80, -89.68, -89.64, -1, 0);
		INSERT INTO spr VALUES (4, NULL, '90210', 'postalcode', 'US', 34.07, -118.41, 34.05, 34.09, -118.43, -118.39, -1, 0);
		INSERT INTO spr VALUES (5, NULL, 'Paris', 'locality', 'FR', 48.85, 2.34, 48.81, 48.90, 2.22, 2.46, -1, 0);
		INSERT INTO spr VALUES (6, NULL, 'St. Petersburg', 'locality', 'US', 27.77, -82.64, 27.66, 27.85, -82.78, -82.51, -1, 0);
		INSERT INTO spr VALUES (7, NULL, 'Thiron-Gardais', 'locality', 'FR', 48.32, 0.99, 48.30, 48.34, 0.97, 1.01, -1, 0);
		INSERT INTO spr VALUES (8, NULL, 'Penne-d''Agenais', 'locality', 'FR', 44.39, 0.87, 44.37, 44.41, 0.85, 0.89, -1, 0);
	`)

	buildPlaceSearchFTS(db)

	return db
}

let db: DatabaseClient<WOFDatabase>

function search(text: string, placetype: WOFPlacetype): Array<{ name: string }> {
	const ftsQuery = sanitizeFTSQuery(text, { fuseTokens: placetype === "postalcode" })

	if (!ftsQuery) return []

	return allRows<{ name: string }>(
		db.prepare(`
			SELECT spr.name
			FROM place_search
			JOIN spr ON spr.id = place_search.wof_id
			WHERE place_search MATCH ? AND spr.placetype = ?
		`),
		ftsQuery,
		placetype
	)
}

beforeEach(() => {
	db = buildFixtureDB()
})

afterEach(() => {
	db.destroy()
})

describe("sanitizeFTSQuery — trailing-* prefix support", () => {
	test("exact-match (no trailing *) still works (phrase)", () => {
		const r = search("62701", "postalcode")
		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("62701")
	})

	test("trailing * returns all postcodes starting with the prefix", () => {
		const r = search("627*", "postalcode")
		const names = new Set(r.map((c) => c.name))
		expect(names).toContain("62701")
		expect(names).toContain("62702")
		expect(names).toContain("62721")
		expect(names).not.toContain("90210")
	})

	test("longer prefix narrows the result set", () => {
		const r627 = search("627*", "postalcode")
		const r6270 = search("6270*", "postalcode")
		expect(r627.length).toBeGreaterThan(r6270.length)
		expect(r6270.length).toBeGreaterThan(0)
	})

	test("prefix that matches nothing returns empty", () => {
		expect(search("999*", "postalcode")).toEqual([])
	})

	test('phrase + prefix in one query (mixed): `Pari* TX` is `Pari* AND "TX"`', () => {
		const r = search("Pari* TX", "locality")
		expect(r).toEqual([])
		const justPrefix = search("Pari*", "locality")
		expect(justPrefix).toHaveLength(1)
		expect(justPrefix[0]?.name).toBe("Paris")
	})
})

describe("sanitizeFTSQuery — punctuation stripping (existing behavior, regression backstop)", () => {
	test("apostrophes are stripped — `St. (Petersburg)` becomes two phrases AND-joined", () => {
		const r = search("St. (Petersburg)", "locality")
		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("St. Petersburg")
	})

	test("lone `*` is dropped (no body — no tokens emitted)", () => {
		expect(search("*", "postalcode")).toEqual([])
	})

	test("`62*70*` strips embedded * and keeps trailing → prefix `6270*`", () => {
		const r = search("62*70*", "postalcode")
		expect(r.map((c) => c.name).toSorted()).toEqual(["62701", "62702"])
	})
})

describe("sanitizeFTSQuery — intra-token punctuation SPLITS for non-postcode queries (#945)", () => {
	test("hyphenated locality resolves — `Thiron-Gardais` reaches the FTS as two terms", () => {
		const r = search("Thiron-Gardais", "locality")

		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("Thiron-Gardais")
	})

	test("apostrophe + hyphen combined — `Penne-d'Agenais` resolves", () => {
		const r = search("Penne-d'Agenais", "locality")

		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("Penne-d'Agenais")
	})

	test("trailing `*` applies to the final split part — `Thiron-Gard*` prefix-matches", () => {
		const r = search("Thiron-Gard*", "locality")

		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("Thiron-Gardais")
	})

	test("postcode-typed queries KEEP the #920 fused name-law shape", () => {
		const r = search("62-701", "postalcode")

		expect(r).toHaveLength(1)
		expect(r[0]?.name).toBe("62701")
	})
})
