// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Synthetic Overture ids must derive from the place rather than the build, so a stored
 *   id never starts naming a different place across artifacts without an error.
 */

import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import type { OvertureWOFMatchDatabase } from "@mailwoman/resolver-wof-sqlite/schema/overture-match"
import { createUnifiedSchema } from "@mailwoman/resolver-wof-sqlite/schema/unified"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import {
	assignSyntheticIDs,
	placetypeForSubtype,
	prepareInserts,
	writeOvertureDivisions,
} from "#tools/pipeline/admin/sources/overture"
import { buildWOFPlaceIndex, type UnmatchedPlace } from "#tools/pipeline/admin/sources/wof-match"

/**
 * Real GERS ids are opaque 32-char hex strings.
 *
 * The shape matters only in that the hash sees the whole string.
 */
const GERS = [
	"08f2ab12c4d5e6f708192a3b4c5d6e7f",
	"08f3bc23d5e6f7a819203b4c5d6e7f80",
	"08f4cd34e6f7a8b91a2b3c4d5e6f8091",
	"08f5de45f7a8b9ca2b3c4d5e6f7a8192",
]

describe("assignSyntheticIDs", () => {
	test("the same GERS id gets the same synthetic id across independent runs", () => {
		expect(assignSyntheticIDs(GERS)).toEqual(assignSyntheticIDs(GERS))
	})

	test("a place's id does not move when the scan returns the rows in another order", () => {
		const forward = assignSyntheticIDs(GERS)
		const reversed = assignSyntheticIDs(GERS.toReversed())

		for (const gers of GERS) {
			expect(reversed.get(gers), gers).toBe(forward.get(gers))
		}
	})

	test("a place's id does not move when OTHER places join or leave the build", () => {
		// An Overture release that adds divisions must preserve shipped IDs.
		// A collision can move an existing ID only when the colliding entries are immediate neighbors.
		const before = assignSyntheticIDs(GERS)
		const after = assignSyntheticIDs([...GERS, "08f6ef56a8b9cadb3c4d5e6f7a819203", "08f70f67b9cadbec4d5e6f7a81920314"])

		for (const gers of GERS) {
			expect(after.get(gers), gers).toBe(before.get(gers))
		}
	})

	test("ids are unique and land inside the reserved Overture range", () => {
		const idmap = assignSyntheticIDs(GERS)
		const ids = [...idmap.values()]

		expect(new Set(ids).size).toBe(ids.length)

		for (const id of ids) {
			expect(id).toBeGreaterThanOrEqual(OVERTURE_ID_BASE)
			// The GeoNames places own IDs from 9e12 upward.
			// An overlap would make one source's rows readable as the other's without an error.
			expect(id).toBeLessThan(9_000_000_000_000)
		}
	})

	test("a duplicate GERS id in the input maps to one id, not two", () => {
		const idmap = assignSyntheticIDs([...GERS, GERS[0]!])

		expect(idmap.size).toBe(GERS.length)
	})

	test("colliding ids are resolved without either place losing its row", () => {
		const many = Array.from({ length: 50 }, (_, i) => `gers-${i}`)
		const idmap = assignSyntheticIDs(many)

		expect(idmap.size).toBe(many.length)
		expect(new Set(idmap.values()).size).toBe(many.length)
		expect(assignSyntheticIDs(many)).toEqual(idmap)
	})
})

describe("the bulk-write statements bind against the real unified schema", () => {
	// A column renamed in the `WOFDatabase` interface but not in `createUnifiedSchema`'s DDL type-checks,
	// so binding a row against the real schema is what catches the mismatch before a multi-hour build.
	async function openUnified(): Promise<DatabaseClient<WOFDatabase>> {
		const db = DatabaseClient.temp<WOFDatabase>()

		await createUnifiedSchema(db)

		return db
	}

	test("every prepared insert accepts a row", async () => {
		using db = await openUnified()
		const { spr, names, population, concordances } = prepareInserts(db)
		const id = OVERTURE_ID_BASE + 1

		spr.run(id, -1, "Testville", "locality", "US", 1.5, 2.5, 1, 2, 1.9, 2.9, 1, 0, 0, 0, 0, 0)
		names.run(id, "Testville", "locality", "US", "", 0, 0, "overture", "Latn", "preferred", "observed")
		population.run(id, 1234)
		concordances.run(id, "Q140147", "wd:id", 0, "overture")

		expect(db.prepare("SELECT name, placetype, country FROM spr WHERE id = ?").get(id)).toEqual({
			name: "Testville",
			placetype: "locality",
			country: "US",
		})

		expect(db.prepare("SELECT population FROM place_population WHERE id = ?").get(id)).toEqual({ population: 1234 })
		expect(db.prepare("SELECT name FROM names WHERE id = ?").get(id)).toEqual({ name: "Testville" })

		// The Wikidata concordance must ride the same `wd:id` source the WOF ingest writes
		// and the `gazetteer importance` join reads, so the predicate is asserted literally.
		expect(db.prepare("SELECT other_id FROM concordances WHERE id = ? AND other_source = 'wd:id'").get(id)).toEqual({
			other_id: "Q140147",
		})
	})

	test("spr uses OR REPLACE so a re-ingest updates the row rather than throwing on its primary key", async () => {
		// Content-derived ids make a re-ingest recompute the same id, so this is the path a second run takes.
		using db = await openUnified()
		const { spr } = prepareInserts(db)
		const id = OVERTURE_ID_BASE + 2

		spr.run(id, -1, "Before", "locality", "US", 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0)
		spr.run(id, -1, "After", "locality", "US", 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0)

		expect(db.prepare("SELECT COUNT(*) AS n FROM spr WHERE id = ?").get(id)).toEqual({ n: 1 })
		expect(db.prepare("SELECT name FROM spr WHERE id = ?").get(id)).toEqual({ name: "After" })
	})
})

describe("writeOvertureDivisions keeps the Overture part apart from the WOF rows", () => {
	/**
	 * Harare as WOF holds it, with one name and no Wikidata id, then two divisions:
	 * Harare itself, with its Overture aliases and a Wikidata id, and a suburb under it.
	 */
	async function addDivisions(): Promise<{
		db: DatabaseClient<WOFDatabase & OvertureWOFMatchDatabase>
		gaps: UnmatchedPlace[]
	}> {
		const db = DatabaseClient.temp<WOFDatabase & OvertureWOFMatchDatabase>()

		await createUnifiedSchema(db)

		db.prepare(
			`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, is_current) VALUES (?, ?, ?, ?, 'ZW', ?, ?, 1)`
		).run(421_168_573, -1, "Harare", "locality", -17.8292, 31.0522)

		db.prepare(
			`INSERT INTO names (id, name, placetype, country, language, source) VALUES (?, ?, 'locality', 'ZW', 'eng', 'wof')`
		).run(421_168_573, "Harare")

		const division = (id: string, name: string, parent: string | null, wikidata: string | null) => ({
			id,
			name,
			commonJSON: stringifyJSON({ sn: `${name} (sn)`, en: `${name} City` }),
			subtype: "locality",
			country: "ZW",
			latitude: -17.83,
			longitude: 31.05,
			minLatitude: -17.9,
			minLongitude: 31,
			maxLatitude: -17.7,
			maxLongitude: 31.1,
			parentDivisionID: parent,
			population: 1_500_000,
			wikidata,
		})

		const gaps: UnmatchedPlace[] = []
		const index = buildWOFPlaceIndex(db)

		await writeOvertureDivisions(
			db,
			[division(GERS[0]!, "Harare", null, "Q3921"), division(GERS[1]!, "Mabelreign", GERS[0]!, null)],
			OVERTURE_ID_BASE,
			{ index, onGap: (gap) => void gaps.push(gap) }
		)

		index.dispose()

		return { db, gaps }
	}

	test("a matched division writes its own row and its match, and adds nothing to the WOF record", async () => {
		const { db } = await addDivisions()
		using _ = db
		const ids = assignSyntheticIDs(GERS.slice(0, 2))
		const harare = ids.get(GERS[0]!)!

		expect(db.prepare("SELECT name, source FROM names WHERE id = 421168573").all()).toEqual([
			{ name: "Harare", source: "wof" },
		])

		expect(db.prepare("SELECT count(*) AS n FROM concordances WHERE id = 421168573").get()).toEqual({ n: 0 })
		expect(db.prepare("SELECT count(*) AS n FROM place_population WHERE id = 421168573").get()).toEqual({ n: 0 })

		expect(db.prepare("SELECT name FROM spr WHERE id = ?").get(harare)).toEqual({ name: "Harare" })

		expect(db.prepare("SELECT other_id, source FROM concordances WHERE id = ?").get(harare)).toEqual({
			other_id: "Q3921",
			source: "overture",
		})

		expect(db.prepare("SELECT overture_id, wof_id, match_by FROM overture_wof_match").all()).toEqual([
			{ overture_id: harare, wof_id: 421_168_573, match_by: "name" },
		])
	})

	test("a child of a matched division takes the WOF record as parent, and only unmatched divisions are gaps", async () => {
		const { db, gaps } = await addDivisions()
		using _ = db
		const suburb = assignSyntheticIDs(GERS.slice(0, 2)).get(GERS[1]!)!

		expect(db.prepare("SELECT parent_id FROM spr WHERE id = ?").get(suburb)).toEqual({ parent_id: 421_168_573 })
		expect(gaps.map((gap) => gap.id)).toEqual([suburb])
	})

	test("matches a division by its WOF ovtr:id concordance when name and coordinates alone would miss", async () => {
		using db = DatabaseClient.temp<WOFDatabase & OvertureWOFMatchDatabase>()

		await createUnifiedSchema(db)

		db.prepare(
			`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, is_current) VALUES (421168573, -1, 'Harare', 'locality', 'ZW', -17.8292, 31.0522, 1)`
		).run()

		db.prepare(
			`INSERT INTO concordances (id, other_id, other_source, source) VALUES (421168573, ?, 'ovtr:id', 'wof')`
		).run(GERS[0]!)

		const gaps: UnmatchedPlace[] = []
		const index = buildWOFPlaceIndex(db)

		await writeOvertureDivisions(
			db,
			[
				{
					id: GERS[0]!,
					name: "Harare Metropolitan",
					commonJSON: null,
					subtype: "locality",
					country: "ZW",
					latitude: -18.1,
					longitude: 31.3,
					minLatitude: -18.2,
					minLongitude: 31.2,
					maxLatitude: -18,
					maxLongitude: 31.4,
					parentDivisionID: null,
					population: 0,
					wikidata: null,
				},
				{
					id: GERS[1]!,
					name: "Mabelreign",
					commonJSON: null,
					subtype: "locality",
					country: "ZW",
					latitude: -17.8,
					longitude: 31.01,
					minLatitude: -17.85,
					minLongitude: 30.98,
					maxLatitude: -17.75,
					maxLongitude: 31.04,
					parentDivisionID: GERS[0]!,
					population: 0,
					wikidata: null,
				},
			],
			OVERTURE_ID_BASE,
			{ index, onGap: (gap) => void gaps.push(gap) }
		)

		index.dispose()

		const ids = assignSyntheticIDs(GERS.slice(0, 2))
		const harare = ids.get(GERS[0]!)!
		const suburb = ids.get(GERS[1]!)!

		expect(db.prepare("SELECT overture_id, wof_id, match_by FROM overture_wof_match").all()).toEqual([
			{ overture_id: harare, wof_id: 421_168_573, match_by: "overture" },
		])

		expect(db.prepare("SELECT parent_id FROM spr WHERE id = ?").get(suburb)).toEqual({ parent_id: 421_168_573 })
		expect(gaps.map((gap) => gap.id)).toEqual([suburb])
	})
})

describe("placetypeForSubtype", () => {
	test("Singapore's planning areas become boroughs, which a locality query already reaches", () => {
		// `PLACETYPE_FILTER_GROUPS.locality` expands to locality|borough|localadmin and never
		// to `county`, so Singapore's planning areas are unreachable unless written as borough.
		expect(placetypeForSubtype("county", "SG")).toBe("borough")
		expect(placetypeForSubtype("county", "sg")).toBe("borough")
	})

	test("leaves every other country's county alone, including the two that look like Singapore", () => {
		// Kuwait's counties are underscore-joined ASCII names with Arabic on `locality`, and Qatar's are
		// Doha zone numbers, so both clear a count test but would attest surfaces absent from the source.
		expect(placetypeForSubtype("county", "KW")).toBe("county")
		expect(placetypeForSubtype("county", "QA")).toBe("county")
		expect(placetypeForSubtype("county", "US")).toBe("county")
	})

	test("passes every non-county subtype through untouched, Singapore included", () => {
		for (const subtype of ["country", "region", "locality", "localadmin"]) {
			expect(placetypeForSubtype(subtype, "SG")).toBe(subtype)
		}
	})
})
