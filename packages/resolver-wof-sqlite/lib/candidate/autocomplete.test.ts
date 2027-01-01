// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { createCandidateAncestorTable } from "#candidate/ancestors/schema"
import { type CandidateAutocompleteMetadataCache, CandidateDatabaseAutocomplete } from "#candidate/autocomplete"
import { createCandidateDel1 } from "#candidate/del1"
import { createCandidatePrefix } from "#candidate/prefix"
import { type CandidateDatabase, createCandidateStagingTables, createCandidateTable } from "#candidate/schema"

interface RecordedQuery {
	sql: string
	params: readonly (string | number | null)[]
}

function runnerOf(db: DatabaseClient<CandidateDatabase>, recorded?: RecordedQuery[]) {
	return {
		query: async <Row>(sql: string, params: readonly (string | number | null)[] = []) => {
			recorded?.push({ sql, params })

			return db.prepare(sql).all(...params) as Row[]
		},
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

	it("shares metadataCache across instances, skips redundant typo/exact queries, pre-dedupes localadmin twins, and batches parallel ancestor lookups", async () => {
		await using dir = await temporaryDirectory("candidate-ac-perf-")
		const dbPath = dir.path("candidate.db")

		using db = new DatabaseClient<CandidateDatabase>(dbPath)
		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createCandidateAncestorTable(db)

		db.prepare("INSERT INTO country_codes (id, code) VALUES (?, ?)").run(1, "US")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(1, "region")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(4, "locality")
		db.prepare("INSERT INTO placetype_codes (id, placetype) VALUES (?, ?)").run(5, "localadmin")

		const ins = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		)

		const insAnc = db.prepare(
			"INSERT INTO candidate_ancestor (spr_id, depth, parent_spr_id, parent_placetype_id, parent_name, parent_name_key, is_primary) VALUES (?, ?, ?, ?, ?, ?, ?)"
		)

		const states = [
			"New Jersey",
			"Pennsylvania",
			"Illinois",
			"Indiana",
			"Michigan",
			"Minnesota",
			"Ohio",
			"Texas",
			"Florida",
			"California",
			"Oregon",
			"Washington",
		]

		for (const [index, state] of states.entries()) {
			const sprID = 10_000 + index
			const lat = 40 + index * 0.5
			const lon = -74 - index * 0.5

			// Low prominence (rank 2.5 < 4) so typo fallback would previously have fired.
			ins.run("prospect park", 1, 100 + index, 4, -(2.8 - index * 0.05), sprID, "Prospect Park", lat, lon, 3000, 1)
			insAnc.run(sprID, 1, 100 + index, 1, state, state.toLowerCase(), 1)
		}

		// Co-located localadmin twin within 5 km of the first Prospect Park locality.
		ins.run("prospect park", 1, 100, 5, -2.79, 20_001, "Prospect Park", 40.001, -74.001, 3000, 1)
		insAnc.run(20_001, 1, 100, 1, "New Jersey", "new jersey", 1)

		// Add a del1 entry matching "prospect park" so Step 3 exercises key filtering.
		await createCandidateDel1(db)

		db.prepare("INSERT OR IGNORE INTO candidate_del1 (del_key, name_key) VALUES (?, ?)").run(
			"prospect park",
			"prospect park"
		)

		const metadataCache: CandidateAutocompleteMetadataCache = {}
		const firstQueries: RecordedQuery[] = []

		const ac1 = new CandidateDatabaseAutocomplete(runnerOf(db, firstQueries), {
			metadataCache,
			ancestorParallelism: 4,
		})

		const firstHits = await ac1.suggest("Prospect Park", { limit: 4 })

		expect(firstHits).toHaveLength(4)

		expect(firstHits.map((hit) => hit.label)).toEqual([
			"Prospect Park, New Jersey, US (locality)",
			"Prospect Park, Pennsylvania, US (locality)",
			"Prospect Park, Illinois, US (locality)",
			"Prospect Park, Indiana, US (locality)",
		])

		// Step 3 skips re-querying exact `prospect park` in `candidate WHERE name_key IN (...)`.
		const step3InQueries = firstQueries.filter((q) => q.sql.includes("FROM candidate WHERE name_key IN"))

		expect(step3InQueries).toHaveLength(0)

		// Step 5 SymSpell typo lookup skips when exact matches already reach min(limit, 3).
		const typoQueries = firstQueries.filter((q) => q.sql.includes("SELECT DISTINCT name_key FROM candidate_del1"))

		expect(typoQueries).toHaveLength(0)

		// Ancestor batch 1 fetches only `limit + 2 = 6` spr_ids across 4 parallel lanes, excluding the localadmin twin.
		const ancestorQueries = firstQueries.filter((q) => q.sql.includes("FROM candidate_ancestor"))

		expect(ancestorQueries).toHaveLength(4)

		const requestedAncestorIDs = ancestorQueries.flatMap((q) => q.params)

		expect(requestedAncestorIDs).toHaveLength(6)
		expect(requestedAncestorIDs).not.toContain(20_001)

		// Second instance sharing `metadataCache` must skip all 4 metadata queries.
		const secondQueries: RecordedQuery[] = []

		const ac2 = new CandidateDatabaseAutocomplete(runnerOf(db, secondQueries), {
			metadataCache,
			ancestorParallelism: 4,
		})

		await ac2.suggest("Prospect Park", { limit: 4 })

		const metaQueries = secondQueries.filter(
			(q) =>
				q.sql.includes("FROM country_codes") ||
				q.sql.includes("FROM placetype_codes") ||
				q.sql.includes("FROM sqlite_master") ||
				q.sql.includes("pragma_table_info")
		)

		expect(metaQueries).toHaveLength(0)

		// Verify incremental batch 2 runs when render-key deduplication collapses batch 1 below `limit`.
		for (let i = 0; i < 6; i++) {
			const sprID = 30_000 + i

			ins.run("twin ville", 1, 200, 4, -(3 - i * 0.01), sprID, "Twin Ville", 35 + i, -90, 500, 1)
			insAnc.run(sprID, 1, 200, 1, "Texas", "texas", 1)
		}

		for (let i = 0; i < 3; i++) {
			const sprID = 31_000 + i
			const state = ["Kansas", "Iowa", "Maine"][i]!

			ins.run("twin ville", 1, 210 + i, 4, -(2 - i * 0.01), sprID, "Twin Ville", 41 + i, -85, 500, 1)
			insAnc.run(sprID, 1, 210 + i, 1, state, state.toLowerCase(), 1)
		}

		const batchQueries: RecordedQuery[] = []

		const ac3 = new CandidateDatabaseAutocomplete(runnerOf(db, batchQueries), {
			metadataCache,
			ancestorParallelism: 1,
		})

		const twinHits = await ac3.suggest("Twin Ville", { limit: 3 })

		expect(twinHits.map((hit) => hit.label)).toEqual([
			"Twin Ville, Texas, US (locality)",
			"Twin Ville, Kansas, US (locality)",
			"Twin Ville, Iowa, US (locality)",
		])

		const twinAncestorQueries = batchQueries.filter((q) => q.sql.includes("FROM candidate_ancestor"))

		expect(twinAncestorQueries).toHaveLength(2)
		expect(twinAncestorQueries[0]?.params).toHaveLength(5)
		expect(twinAncestorQueries[1]?.params).toHaveLength(4)
	})
})
