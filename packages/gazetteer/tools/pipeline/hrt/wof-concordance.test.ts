// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { TextSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { buildHRTWOFConcordance } from "#tools/pipeline/hrt/wof-concordance"

async function createConcordanceAdminDB(path: string): Promise<void> {
	using db = new DatabaseClient<WOFDatabase>(path)

	await db.schema
		.createTable("spr")
		.addColumn("id", "integer", (c) => c.primaryKey())
		.addColumn("placetype", "text")
		.addColumn("is_current", "integer", (c) => c.notNull())
		.addColumn("is_deprecated", "integer", (c) => c.notNull())
		.addColumn("is_superseded", "integer", (c) => c.notNull())
		.addColumn("is_ceased", "integer", (c) => c.notNull())
		.execute()

	await db.schema
		.createTable("concordances")
		.addColumn("id", "integer", (c) => c.notNull())
		.addColumn("other_id", "text", (c) => c.notNull())
		.addColumn("other_source", "text", (c) => c.notNull())
		.execute()

	const insertSpr = db.prepare(
		"INSERT INTO spr (id, placetype, is_current, is_deprecated, is_superseded, is_ceased) VALUES (?, ?, ?, ?, ?, ?)"
	)

	const insertConc = db.prepare("INSERT INTO concordances (id, other_id, other_source) VALUES (?, ?, 'wd:id')")

	// Country beats nested locality sharing one QID.
	insertSpr.run(85_632_615, "country", 1, 0, 0, 0)
	insertConc.run(85_632_615, "Q228")
	insertSpr.run(101_750_000, "locality", 1, 0, 0, 0)
	insertConc.run(101_750_000, "Q228")

	// Distinct neighborhood concordance is retained.
	insertSpr.run(85_865_579, "neighbourhood", 1, 0, 0, 0)
	insertConc.run(85_865_579, "Q12345")

	// Two active localities sharing one QID are ambiguous and must be omitted.
	insertSpr.run(101_111_111, "locality", 1, 0, 0, 0)
	insertConc.run(101_111_111, "Q77777")
	insertSpr.run(101_222_222, "locality", 1, 0, 0, 0)
	insertConc.run(101_222_222, "Q77777")

	// Superseded row is ignored.
	insertSpr.run(101_333_333, "locality", 1, 0, 1, 0)
	insertConc.run(101_333_333, "Q88888")
}

describe("buildHRTWOFConcordance", () => {
	it("writes unambiguous Wikidata-to-WOF rows and omits same-rank ties", async () => {
		await using tmp = await temporaryDirectory("hrt-wof-concordance-")
		const adminDB = tmp.path("admin.db")
		const out = tmp.path("wof-wikidata.csv")

		await createConcordanceAdminDB(adminDB.toString())

		const result = await buildHRTWOFConcordance({ adminDB, out })

		expect(result.total).toBe(2)
		expect(result.byPlacetype).toEqual({ country: 1, neighbourhood: 1 })
		expect(result.resolvedByRank).toBe(1)
		expect(result.droppedAmbiguous).toBe(1)

		const lines = TextSpliterator.from((await readLocalTextFile(out)).trim()).toArray()

		expect(lines).toEqual(["wikidata,wof_id,placetype", "Q12345,85865579,neighbourhood", "Q228,85632615,country"])
	})
})
