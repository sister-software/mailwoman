// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { createCandidateAncestorTable } from "#candidate/ancestors/schema"
import { CANDIDATE_PREFIX_TABLE, createCandidatePrefix } from "#candidate/prefix"
import { type CandidateDatabase, createCandidateStagingTables, createCandidateTable } from "#candidate/schema"

describe("candidate_prefix", () => {
	it("materializes 1..4 char prefixes across scripts and keeps top-k ranked candidates with parent labels", async () => {
		await using dir = await temporaryDirectory("candidate-prefix-")
		const dbPath = dir.path("candidate.db")

		using db = new DatabaseClient<CandidateDatabase>(dbPath)
		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createCandidateAncestorTable(db)

		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(1, "US")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(2, "FR")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(3, "JP")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(0, "country")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(1, "region")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(4, "locality")

		const ins = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		ins.run("san agustin", 1, 0, 4, -2.5, 1001, "San Agustin", 35, -100, 300, 1)
		ins.run("san francisco", 1, 10, 4, -5.9, 85_922_583, "San Francisco", 37.77, -122.42, 808_988, 1)
		ins.run("santiago", 1, 0, 4, -6.7, 102_063_167, "Santiago", -33.45, -70.66, 5_000_000, 1)
		ins.run("paris", 2, 20, 4, -6.3, 101_751_119, "Paris", 48.85, 2.35, 2_100_000, 1)
		ins.run("東京", 3, 30, 4, -7.1, 102_030_443, "Tokyo", 35.69, 139.75, 14_000_000, 1)

		db.prepare(
			"INSERT INTO candidate_ancestor (spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?)"
		).run(85_922_583, 1, 85_688_637, 1, "California", "california", 1)

		const result = await createCandidatePrefix(db, 2)

		expect(result.prefixes).toBeGreaterThan(0)

		const sanRows = db
			.prepare(
				`SELECT spr_id, name, parent_label FROM ${CANDIDATE_PREFIX_TABLE} WHERE prefix = ? ORDER BY neg_rank ASC`
			)
			.all("san") as Array<{ spr_id: number; name: string; parent_label: string }>

		// Top 2 kept in rank order: Santiago and San Francisco.
		// Low-rank San Agustin is evicted.
		expect(sanRows).toEqual([
			{ spr_id: 102_063_167, name: "Santiago", parent_label: "US" },
			{ spr_id: 85_922_583, name: "San Francisco", parent_label: "California, US" },
		])

		const singleCharHan = db
			.prepare(`SELECT spr_id, name FROM ${CANDIDATE_PREFIX_TABLE} WHERE prefix = ? ORDER BY neg_rank ASC`)
			.all("東") as Array<{ spr_id: number; name: string }>

		expect(singleCharHan).toEqual([{ spr_id: 102_030_443, name: "Tokyo" }])
	})
})
