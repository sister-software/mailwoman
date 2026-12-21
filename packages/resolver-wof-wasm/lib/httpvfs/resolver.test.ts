// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Unit tests for the `WOFCandidateTableLookup` postal-city side-index probe in the browser
 *   candidate lookup, against a node:sqlite-backed stub of the range-read database handle.
 */

import { OVERTURE_POSTAL_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { createCandidateDel1 } from "@mailwoman/resolver-wof-sqlite/candidate/del1"
import { applyCandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold"
import { CandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { createCandidateSkel } from "@mailwoman/resolver-wof-sqlite/candidate/skel"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test, vi } from "vitest"

import { makeRangePolygonLookup, WOFCandidateTableLookup } from "#httpvfs/resolver"
import { registerOpenDatabases, stubRangeDatabase, trackDatabase } from "#test/range-database-stub"

registerOpenDatabases()

function makeDB(withSideIndex: boolean): DatabaseClient<CandidateDatabase> {
	const d = DatabaseClient.temp<CandidateDatabase>()

	d.exec(`
		CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT);
		INSERT INTO country_codes VALUES (1, 'US');
		CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT);
		INSERT INTO placetype_codes VALUES (1, 'locality');
		CREATE TABLE candidate (
			name_key TEXT, country_id INTEGER, region_id INTEGER, placetype_id INTEGER, neg_rank REAL, spr_id INTEGER,
			name TEXT, latitude REAL, longitude REAL, min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
			population INTEGER, is_primary INTEGER
		);
		-- Nashville (geographic locality 37013 sits in) + a far Antioch, CA distractor.
		INSERT INTO candidate VALUES ('nashville', 1, 0, 1, -5.84, 1, 'Nashville', 36.17, -86.78, 36.0, -87.0, 36.4, -86.5, 700000, 1);
		INSERT INTO candidate VALUES ('antioch', 1, 0, 1, -5.07, 2, 'Antioch', 38.0, -121.8, 37.9, -121.9, 38.1, -121.7, 117000, 1);
	`)

	if (withSideIndex) {
		d.exec(`
			CREATE TABLE postal_city_candidate (
				name_key TEXT NOT NULL, postcode TEXT NOT NULL, spr_id INTEGER NOT NULL,
				name TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
				PRIMARY KEY (name_key, postcode)
			) WITHOUT ROWID;
			INSERT INTO postal_city_candidate VALUES ('antioch', '37013', 1, 'Nashville', 36.17, -86.78);
		`)
	}

	return trackDatabase(d)
}

describe("browser WOFCandidateTableLookup postal-city side-index (#741)", () => {
	test("WITH the side-index, a postal-city + postcode resolves to the geographic locality", async () => {
		const lk = new WOFCandidateTableLookup(stubRangeDatabase(makeDB(true)))
		const hits = await lk.findPlace({ text: "Antioch", placetype: "locality", postcode: "37013", country: "US" })
		expect(hits).toHaveLength(1)
		expect(hits[0]!.name).toBe("Nashville")
		expect(hits[0]!.lat).toBeCloseTo(36.17, 1)
		expect(hits[0]!.exactMatch).toBe(true)
	})

	test("a BARE query (no postcode) is untouched — bare 'Antioch' resolves to the CA distractor", async () => {
		const lk = new WOFCandidateTableLookup(stubRangeDatabase(makeDB(true)))
		const hits = await lk.findPlace({ text: "Antioch", placetype: "locality", country: "US" })
		expect(hits[0]!.name).toBe("Antioch")
		expect(hits[0]!.lat).toBeCloseTo(38, 1)
	})

	test("a postcode NOT in the side-index falls through to the normal probe", async () => {
		const lk = new WOFCandidateTableLookup(stubRangeDatabase(makeDB(true)))
		const hits = await lk.findPlace({ text: "Antioch", placetype: "locality", postcode: "99999", country: "US" })
		expect(hits[0]!.name).toBe("Antioch")
	})

	test("a candidate.db WITHOUT the side-index is byte-stable (today's production demo)", async () => {
		const lk = new WOFCandidateTableLookup(stubRangeDatabase(makeDB(false)))
		const hits = await lk.findPlace({ text: "Antioch", placetype: "locality", postcode: "37013", country: "US" })
		expect(hits[0]!.name).toBe("Antioch")
	})

	test("close() leaves the underlying RangeDatabase open when ownsDatabase is false", () => {
		const closeSpy = vi.fn()
		const shared = { ...stubRangeDatabase(makeDB(false)), close: closeSpy }

		const nonOwning = new WOFCandidateTableLookup(shared, { ownsDatabase: false })

		nonOwning.close()
		expect(closeSpy).not.toHaveBeenCalled()

		const owning = new WOFCandidateTableLookup(shared)

		owning.close()
		expect(closeSpy).toHaveBeenCalledTimes(1)
	})

	test("regionNameForPlace returns the region ancestor name when candidate_ancestor is present", async () => {
		const db = makeDB(false)

		db.exec(
			`INSERT INTO placetype_codes (id, placetype) VALUES (2, 'region');
			 CREATE TABLE candidate_ancestor (
			   spr_id INTEGER NOT NULL,
			   depth INTEGER NOT NULL,
			   parent_spr_id INTEGER NOT NULL,
			   parent_placetype_id INTEGER NOT NULL,
			   parent_name TEXT NOT NULL,
			   parent_name_key TEXT NOT NULL,
			   PRIMARY KEY (spr_id, depth)
			 );
			 INSERT INTO candidate_ancestor (spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key)
			 VALUES (85977539, 1, 85688543, 2, 'New York', 'new york');`
		)

		const lk = new WOFCandidateTableLookup(stubRangeDatabase(db))

		expect(await lk.regionNameForPlace(85_977_539)).toBe("New York")
		expect(await lk.regionNameForPlace(99_999_999)).toBeNull()

		const withoutAncestors = new WOFCandidateTableLookup(stubRangeDatabase(makeDB(false)))

		expect(await withoutAncestors.regionNameForPlace(85_977_539)).toBeNull()
	})
})

describe("makeRangePolygonLookup", () => {
	test("skips polygon database queries for synthetic postcode ids", async () => {
		const query = vi.fn(async () => [])
		const lookup = makeRangePolygonLookup({ query, bytesRead: async () => 0 })

		expect(await lookup.get(OVERTURE_POSTAL_ID_BASE + 1)).toBeNull()
		expect(query).not.toHaveBeenCalled()
	})
})

describe("browser/Worker WOFCandidateTableLookup key folds, del1, and skeleton parity", () => {
	test("recovers Redmund WA, Arabic/Persian folds, prominent exonyms, and multilingual skeletons identically to Node", async () => {
		const db = trackDatabase(DatabaseClient.temp<CandidateDatabase>())

		db.exec(`
			CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT);
			INSERT INTO country_codes VALUES (1, 'US'), (2, 'DE'), (3, 'DK'), (4, 'EG'), (5, 'JP'), (6, 'AF');
			CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT);
			INSERT INTO placetype_codes VALUES (1, 'locality');
			CREATE TABLE candidate (
				name_key TEXT NOT NULL, country_id INTEGER NOT NULL, region_id INTEGER NOT NULL,
				placetype_id INTEGER NOT NULL, neg_rank REAL NOT NULL, spr_id INTEGER NOT NULL,
				name TEXT, latitude REAL, longitude REAL, min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
				population INTEGER, is_primary INTEGER,
				PRIMARY KEY (name_key, country_id, region_id, placetype_id, neg_rank, spr_id)
			) WITHOUT ROWID;
		`)

		const insert = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) " +
				"VALUES (?, ?, 0, 1, ?, ?, ?, ?, ?, ?, ?)"
		)

		insert.run(normalizeLocalityForKey("Redmond"), 1, -4.86, 101_729_803, "Redmond", 47.674, -122.1215, 73_256, 1)
		insert.run(normalizeLocalityForKey("Munich"), 2, -6.17, 101_748_779, "Munich", 48.1351, 11.582, 1_488_202, 1)
		insert.run(normalizeLocalityForKey("München"), 2, -6.17, 101_748_779, "Munich", 48.1351, 11.582, 1_488_202, 0)
		insert.run(normalizeLocalityForKey("København"), 3, -5.8, 101_748_001, "København", 55.6761, 12.5683, 638_117, 1)
		insert.run(normalizeLocalityForKey("الإسماعيلية"), 4, -5.6, 101_800_001, "الإسماعيلية", 30.5965, 32.2715, 400_000, 1)
		insert.run(normalizeLocalityForKey("霞が関"), 5, -5, 101_900_001, "霞が関", 35.675, 139.751, 100_000, 1)
		insert.run(normalizeLocalityForKey("کابل"), 6, -6.6, 101_910_001, "کابل", 34.5553, 69.2075, 4_000_000, 1)

		await applyCandidateKeyFold(db, CandidateKeyFold.ArabicLetterVariants)
		await createCandidateDel1(db)
		await createCandidateSkel(db)

		const lk = new WOFCandidateTableLookup(stubRangeDatabase(db))

		const redmund = await lk.findPlace({
			text: "Redmund",
			placetype: "locality",
			country: "US",
			bbox: { minLat: 45.54, maxLat: 49, minLon: -124.85, maxLon: -116.91 },
		})

		expect(redmund[0]?.name).toBe("Redmond")
		expect(redmund[0]?.exactMatch).toBe(false)

		const ismailia = await lk.findPlace({ text: "الاسماعيليه", placetype: "locality", country: "EG" })
		expect(ismailia[0]?.name).toBe("الإسماعيلية")
		expect(ismailia[0]?.exactMatch).toBe(true)

		const kabul = await lk.findPlace({ text: "كابل", placetype: "locality", country: "AF" })
		expect(kabul[0]?.name).toBe("کابل")
		expect(kabul[0]?.exactMatch).toBe(true)

		const muenchen = await lk.findPlace({ text: "Muenchen", placetype: "locality", country: "DE" })
		expect(muenchen[0]?.name).toBe("Munich")
		expect(muenchen[0]?.exactMatch).toBe(false)

		const koebenhavn = await lk.findPlace({ text: "Koebenhavn", placetype: "locality", country: "DK" })
		expect(koebenhavn[0]?.name).toBe("København")
		expect(koebenhavn[0]?.exactMatch).toBe(false)

		const kasumi = await lk.findPlace({ text: "霞ヶ関", placetype: "locality", country: "JP" })
		expect(kasumi[0]?.name).toBe("霞が関")
		expect(kasumi[0]?.exactMatch).toBe(false)
	})
})
