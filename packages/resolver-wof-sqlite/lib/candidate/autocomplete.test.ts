// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { createCandidateAncestorTable } from "#candidate/ancestors/schema"
import { CandidateDatabaseAutocomplete } from "#candidate/autocomplete"
import { createCandidateDel1 } from "#candidate/del1"
import { createCandidatePrefix } from "#candidate/prefix"
import { type CandidateDatabase, createCandidateStagingTables, createCandidateTable } from "#candidate/schema"

function runnerOf(db: DatabaseClient<CandidateDatabase>) {
	return {
		query: async <Row>(sql: string, params: readonly (string | number | null)[] = []) =>
			db.prepare(sql).all(...params) as Row[],
	}
}

describe("CandidateDatabaseAutocomplete", () => {
	it("ranks prominent cities without alphabetical truncation, attaches ancestors, recovers typos, and applies near bias", async () => {
		await using dir = await temporaryDirectory("candidate-ac-")
		const dbPath = dir.path("candidate.db")

		using db = new DatabaseClient<CandidateDatabase>(dbPath)
		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createCandidateAncestorTable(db)

		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(1, "US")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(2, "FR")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(3, "GB")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(4, "KR")
		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(5, "ID")

		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(0, "country")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(1, "region")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(2, "county")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(4, "locality")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(11, "postalcode")

		const ins = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		// 220 low-rank alphabetical entries starting with "san a..." that previously truncated San Francisco.
		for (let i = 0; i < 220; i++) {
			ins.run(`san a${String(i).padStart(3, "0")}`, 1, 0, 4, -1.2, 5000 + i, `San A${i}`, 35, -100, 15, 1)
		}

		ins.run("san francisco", 1, 10, 4, -5.9, 85_922_583, "San Francisco", 37.77, -122.42, 808_988, 1)
		ins.run("lake grove", 1, 11, 4, -4.04, 85_978_479, "Lake Grove", 40.86, -73.12, 11_000, 1)
		ins.run("new york", 1, 11, 1, -7.29, 85_688_543, "New York", 43.41, -74.87, 19_500_000, 1)
		ins.run("new york", 1, 11, 4, -6.92, 85_977_539, "New York", 40.71, -74.01, 8_400_000, 1)
		ins.run("new york", 1, 11, 2, -6.2, 102_082_361, "New York", 40.78, -73.97, 1_600_000, 1)
		ins.run("paris", 2, 20, 4, -6.32, 101_751_119, "Paris", 48.86, 2.34, 2_100_000, 1)
		// Opaque non-primary alias on Bali shouldn't outrank Paris on "Pari".
		ins.run("pari", 5, 0, 1, -6.6, 85_672_099, "Bali", -8.4, 115.18, 4_000_000, 0)
		ins.run("london", 3, 30, 4, -6.95, 101_750_367, "London", 51.51, -0.1, 8_900_000, 1)
		ins.run("11755", 4, 0, 11, 0, 950_000_001, "11755", 37.75, 127.08, 0, 1)
		ins.run("11755", 1, 11, 11, 0, 554_779_907, "11755", 40.86, -73.12, 0, 1)

		const insAnc = db.prepare(
			"INSERT INTO candidate_ancestor (spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?)"
		)

		insAnc.run(85_922_583, 1, 10, 1, "California", "california", 1)
		insAnc.run(85_978_479, 1, 11, 1, "New York", "new york", 1)
		insAnc.run(85_977_539, 1, 11, 1, "New York", "new york", 1)
		insAnc.run(102_082_361, 1, 11, 1, "New York", "new york", 1)
		insAnc.run(101_751_119, 1, 20, 1, "Ile-de-France", "ile de france", 1)

		await createCandidateDel1(db)

		const ac = new CandidateDatabaseAutocomplete(runnerOf(db))

		const san = await ac.suggest("San", { limit: 3 })

		expect(san[0]?.name).toBe("San Francisco")
		expect(san[0]?.label).toBe("San Francisco, California, US")

		const lakeG = await ac.suggest("Lake G", { limit: 3 })

		expect(lakeG[0]?.label).toBe("Lake Grove, New York, US")

		const pari = await ac.suggest("Pari", { limit: 3 })

		expect(pari[0]?.name).toBe("Paris")
		expect(pari[0]?.country).toBe("FR")

		const newY = await ac.suggest("New Y", { limit: 3 })

		expect(new Set(newY.map((item) => item.label)).size).toBe(3)

		const typo = await ac.suggest("Londn", { limit: 3 })

		expect(typo[0]?.name).toBe("London")
		expect(typo[0]?.isTypoFallback).toBe(true)

		const pcNY = await ac.suggest("11755", { limit: 2, near: { lat: 40.86, lon: -73.12 }, zoom: 11 })

		expect(pcNY[0]?.country).toBe("US")

		// Verify `candidate_prefix` fast path also works when materialized.
		await createCandidatePrefix(db, 10)
		const acWithPrefix = new CandidateDatabaseAutocomplete(runnerOf(db))
		const sanFast = await acWithPrefix.suggest("San", { limit: 2 })

		expect(sanFast[0]?.name).toBe("San Francisco")
	})
})
